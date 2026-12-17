// PenguLive Discord botu (Cloudflare Worker içinde, sürekli açık sunucu gerektirmez)
// - Komutlar: /indir /sss /durum /surum /hata-bildir  (Discord → POST /discord, imza Ed25519 ile doğrulanır)
// - Otomatik: yeni "Yenilikler" kaydı → #güncellemeler, yeni rehber yazısı → #duyurular,
//   vitrindeki yayıncı yayına girince → #yayın-paylaş   (5 dakikada bir, scheduled)
// Bot token'ı: Cloudflare gizli ayarı DISCORD_BOT_TOKEN (GitHub secret'tan kurulur). Token hiçbir yere yazılmaz.
const API = 'https://discord.com/api/v10';
const SITE = 'https://pengulive.com';
const RENK = 0x2dd4bf;
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
const kisalt = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const SESSIZ = { parse: [] }; // kimseyi etiketleme

async function dc(env, method, path, body) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(API + path, {
      method,
      headers: { Authorization: 'Bot ' + env.DISCORD_BOT_TOKEN, 'content-type': 'application/json', 'User-Agent': 'DiscordBot (https://pengulive.com, 1.0)' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (r.status === 429) { const j = await r.json().catch(() => ({})); await new Promise((ok) => setTimeout(ok, Math.min(5, Number(j.retry_after) || 1) * 1000)); continue; }
    const t = await r.text();
    if (!r.ok) throw new Error(method + ' ' + path.replace(/\d{15,}/g, '#') + ' → ' + r.status + ' ' + t.slice(0, 200));
    return t ? JSON.parse(t) : null;
  }
  throw new Error('Discord hız sınırı');
}

// Uygulama + sunucu + kanal bilgisi (1 gün önbellek)
async function bilgi(env, D, taze = false) {
  if (!taze) {
    try { const c = JSON.parse((await D.kvGet(env.DB, 'dc_info')) || 'null'); if (c && c.t > Date.now() - 3600000) return c; } catch {}
  }
  const app = await dc(env, 'GET', '/applications/@me');
  const gs = await dc(env, 'GET', '/users/@me/guilds');
  if (!gs.length) throw new Error('bot hiçbir sunucuda değil');
  const gid = gs[0].id;
  const ch = {};
  for (const c of await dc(env, 'GET', `/guilds/${gid}/channels`)) ch[c.name] = { id: c.id, type: c.type };
  const rol = {};
  try { for (const r of await dc(env, 'GET', `/guilds/${gid}/roles`)) rol[r.name] = r.id; } catch {}
  const x = { t: Date.now(), app: app.id, pub: app.verify_key, gid, sunucu: gs[0].name, ch, rol };
  await D.kvSet(env.DB, 'dc_info', JSON.stringify(x));
  return x;
}

// Bildirim rolünü etiketle (sadece o rol; @everyone asla)
async function etiket(env, D, rolAd) {
  const id = (await bilgi(env, D)).rol?.[rolAd];
  return id ? { pre: '<@&' + id + '> ', allowed_mentions: { parse: [], roles: [id] } } : { pre: '', allowed_mentions: SESSIZ };
}
export const ROL = { canli: '🔴 Canlı Bildirim', guncel: '📢 Güncelleme Bildirimi', test: '🧪 Test Ekibi' };

async function gonder(env, D, kanal, mesaj) {
  let b = await bilgi(env, D);
  if (!b.ch[kanal]) b = await bilgi(env, D, true);
  const c = b.ch[kanal];
  if (!c) throw new Error('kanal yok: ' + kanal);
  const m = await dc(env, 'POST', `/channels/${c.id}/messages`, { allowed_mentions: SESSIZ, ...mesaj });
  if (c.type === 5) { try { await dc(env, 'POST', `/channels/${c.id}/messages/${m.id}/crosspost`); } catch {} }
  return m;
}

// ---- imza doğrulama ----
const hex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
async function imzaDogru(pub, sig, ts, body) {
  if (!/^[0-9a-f]{64}$/i.test(pub || '') || !/^[0-9a-f]{128}$/i.test(sig) || !/^\d{1,13}$/.test(ts)) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  try {
    const k = await crypto.subtle.importKey('raw', hex(pub), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, k, hex(sig), new TextEncoder().encode(ts + body));
  } catch { return false; }
}

const KOMUTLAR = [
  { name: 'indir', description: 'PenguLive indirme linkleri' },
  { name: 'sss', description: 'Sık sorulan sorular', options: [{ type: 3, name: 'ara', description: 'Aradığın kelime (örn: internet, yayın)', required: false, max_length: 50 }] },
  { name: 'durum', description: 'PenguLive şu an çalışıyor mu?' },
  { name: 'surum', description: 'En son sürüm ve yenilikler' },
  { name: 'hata-bildir', description: 'Uygulamadaki bir hatayı bize bildir' },
  { name: 'oneri', description: 'Yeni bir özellik öner (onaylanınca sitedeki Öneriler sayfasında görünür)' },
];

const cevap = (data, gizli = false) => J({ type: 4, data: { allowed_mentions: SESSIZ, ...(gizli ? { flags: 64 } : {}), ...data } });
const kutu = (o) => ({ color: RENK, ...o });

async function komut(i, env, D) {
  const db = env.DB, ad = i.data.name;
  if (ad === 'indir') {
    return cevap({
      embeds: [kutu({ title: '📥 PenguLive\'ı indir', description: 'Twitch ve Kick sohbeti tek ekranda.\nAndroid, iPhone ve bilgisayar için ücretsiz indir, reklam yok.', url: SITE + '/#indir' })],
      components: [{ type: 1, components: [
        { type: 2, style: 5, label: 'İndir', url: SITE + '/#indir' },
        { type: 2, style: 5, label: 'Tarayıcıdan dene', url: SITE + '/izle/' },
        { type: 2, style: 5, label: 'Nasıl kullanılır?', url: SITE + '/rehber/' },
      ] }],
    });
  }
  if (ad === 'sss') {
    const ara = String(i.data.options?.find((o) => o.name === 'ara')?.value || '').toLocaleLowerCase('tr').trim();
    const rows = (await db.prepare('SELECT soru, cevap FROM site_faq WHERE gizli = 0 ORDER BY sira, id').all()).results;
    const bul = ara ? rows.filter((r) => (r.soru + ' ' + r.cevap).toLocaleLowerCase('tr').includes(ara)) : rows;
    if (!bul.length) return cevap({ content: `"${kisalt(ara, 50)}" ile ilgili bir soru bulamadım. <#${(await bilgi(env, D)).ch['yardım']?.id || ''}> kanalına sorabilirsin.` }, true);
    if (!ara) return cevap({ embeds: [kutu({ title: '❓ Sık sorulan sorular', description: bul.slice(0, 15).map((r, n) => `**${n + 1}.** ${r.soru}`).join('\n') + '\n\nCevabı görmek için: `/sss ara:kelime`', url: SITE + '/#sss' })] }, true);
    return cevap({ embeds: [kutu({ title: '❓ Sık sorulan sorular', url: SITE + '/#sss', fields: bul.slice(0, 4).map((r) => ({ name: kisalt(r.soru, 250), value: kisalt(r.cevap, 1000) })) })] }, true);
  }
  if (ad === 'durum') {
    const s = await D.OPS.site_status(db);
    if (s.maintenance) return cevap({ embeds: [kutu({ color: 0xf59e0b, title: '🛠️ Şu an bakımdayız', description: (s.message || 'Kısa bir bakım yapıyoruz.') + (s.eta ? `\n\n⏰ Tahmini açılış: **${s.eta}**` : ''), url: SITE + '/durum/' })] }, true);
    return cevap({ embeds: [kutu({ title: '✅ Her şey çalışıyor', description: 'Bir sorun yaşıyorsan `/hata-bildir` ile bize yaz.', url: SITE + '/durum/' })] }, true);
  }
  if (ad === 'surum') {
    const n = await db.prepare("SELECT surum, at, baslik, metin FROM site_news WHERE gizli = 0 ORDER BY CASE WHEN surum != '' THEN 0 ELSE 1 END, at DESC, id DESC LIMIT 1").first();
    if (!n) return cevap({ content: 'Henüz yayınlanmış bir sürüm notu yok. ' + SITE + '/yenilikler/' }, true);
    return cevap({ embeds: [kutu({ title: (n.surum ? '🎉 Sürüm ' + n.surum + ' · ' : '📢 ') + n.baslik, description: kisalt(n.metin, 1500), url: SITE + '/yenilikler/', footer: { text: n.at } })] }, true);
  }
  if (ad === 'hata-bildir') {
    return J({ type: 9, data: { custom_id: 'hata', title: 'Hata bildir', components: [
      { type: 1, components: [{ type: 4, custom_id: 'mesaj', label: 'Ne oldu? Ne yaparken oldu?', style: 2, min_length: 10, max_length: 1500, required: true, placeholder: 'Örn: Kick sohbeti açılmıyor, siyah ekran kalıyor…' }] },
      { type: 1, components: [{ type: 4, custom_id: 'cihaz', label: 'Cihaz ve uygulama sürümü (isteğe bağlı)', style: 1, max_length: 100, required: false, placeholder: 'Örn: iPhone 13, sürüm 1.0.1' }] },
    ] } });
  }
  if (ad === 'oneri') {
    return J({ type: 9, data: { custom_id: 'oneri', title: 'Özellik öner', components: [
      { type: 1, components: [{ type: 4, custom_id: 'metin', label: 'Ne olsun istersin?', style: 2, min_length: 10, max_length: 400, required: true, placeholder: 'Örn: Sohbette kelime filtresi olsun' }] },
    ] } });
  }
  return cevap({ content: 'Bu komutu tanımıyorum.' }, true);
}

async function form(i, env, D) {
  const v = {};
  for (const row of i.data.components || []) for (const c of row.components || []) v[c.custom_id] = String(c.value || '').trim();
  const u = i.member?.user || i.user || {};
  if (i.data.custom_id === 'oneri') {
    try { await D.OPS.idea_add(env.DB, { p_metin: v.metin }, env, 'dc:' + u.id, null); }
    catch (e) { return cevap({ content: '⚠️ ' + (e && e.message ? e.message : 'Öneri gönderilemedi, biraz sonra tekrar dene.') }, true); }
    return cevap({ content: '💡 Teşekkürler! Önerin bize ulaştı. Onaylanınca https://pengulive.com/oneriler/ sayfasında görünecek, herkes oy verebilecek.' }, true);
  }
  if (i.data.custom_id !== 'hata') return cevap({ content: 'Bilinmeyen form.' }, true);
  const msg = '[Discord] ' + v.mesaj + (v.cihaz ? '\n\nCihaz: ' + v.cihaz : '');
  try {
    await D.OPS.submit_report(env.DB, { p_message: msg, p_contact: 'Discord: @' + kisalt(u.username, 40) + ' #' + u.id, p_platform: 'discord', p_version: kisalt(v.cihaz, 20) }, env, 'dc:' + u.id);
  } catch (e) {
    return cevap({ content: '⚠️ ' + (e && e.message ? e.message : 'Bildirim gönderilemedi, biraz sonra tekrar dene.') }, true);
  }
  return cevap({ content: '✅ Teşekkürler, bildirimin bize ulaştı! İnceleyip düzelteceğiz. Cevabımız olursa sana buradan **özel mesaj** atacağız (sunucudan özel mesajlara izin verdiğinden emin ol).' }, true);
}

export async function discordInteraction(req, env, D) {
  if (!env.DISCORD_BOT_TOKEN) return J({ message: 'bulunamadı' }, 404);
  const sig = req.headers.get('x-signature-ed25519') || '', ts = req.headers.get('x-signature-timestamp') || '';
  const body = await req.text();
  let b;
  try { b = await bilgi(env, D); } catch { return J({ message: 'hazır değil' }, 503); }
  if (!(await imzaDogru(b.pub, sig, ts, body))) return J({ message: 'imza hatalı' }, 401);
  let i;
  try { i = JSON.parse(body); } catch { return J({ message: 'okunamadı' }, 400); }
  if (i.type === 1) return J({ type: 1 });
  if (i.guild_id && i.guild_id !== b.gid) return cevap({ content: 'Bu bot sadece PenguLive sunucusunda çalışır.' }, true);
  try {
    if (i.type === 2) return await komut(i, env, D);
    if (i.type === 5) return await form(i, env, D);
  } catch {
    return cevap({ content: '⚠️ Bir şeyler ters gitti, biraz sonra tekrar dene.' }, true);
  }
  return cevap({ content: 'Anlamadım.' }, true);
}

// ---- 5 dakikada bir: duyurular + canlı bildirimi ----
async function yeniler(env, D, key, rows, gonderFn) {
  let seen = null;
  try { seen = JSON.parse((await D.kvGet(env.DB, key)) || 'null'); } catch {}
  if (!Array.isArray(seen)) { await D.kvSet(env.DB, key, JSON.stringify(rows.map((r) => r.id))); return; } // ilk çalışma: eskileri duyurma
  const yeni = rows.filter((r) => !seen.includes(r.id)).sort((a, b) => (typeof a.id === 'number' ? a.id - b.id : 0));
  for (const r of yeni.slice(0, 3)) {
    try { await gonderFn(r); } catch { continue; }
    seen.push(r.id);
  }
  if (yeni.length) await D.kvSet(env.DB, key, JSON.stringify(seen.slice(-300)));
}

export async function discordCron(env, D) {
  if (!env.DISCORD_BOT_TOKEN || env.ORTAM === 'dev') return;
  const db = env.DB;
  let b0 = null;
  try { b0 = await bilgi(env, D); } catch { return; }
  const news = (await db.prepare('SELECT id, at, surum, baslik, metin FROM site_news WHERE gizli = 0 ORDER BY id DESC LIMIT 30').all()).results;
  const eg = await etiket(env, D, ROL.guncel);
  await yeniler(env, D, 'dc_seen_news', news, (n) => gonder(env, D, 'güncellemeler', {
    content: eg.pre + '📢 **Yeni güncelleme!**', allowed_mentions: eg.allowed_mentions,
    embeds: [kutu({ title: (n.surum ? '🎉 Sürüm ' + n.surum + ' · ' : '') + n.baslik, description: kisalt(n.metin, 1800), url: SITE + '/yenilikler/', footer: { text: 'PenguLive · ' + n.at } })],
  }));
  const posts = (await db.prepare('SELECT id, slug, baslik, ozet FROM site_posts WHERE gizli = 0 ORDER BY id DESC LIMIT 30').all()).results;
  await yeniler(env, D, 'dc_seen_posts', posts, (p) => gonder(env, D, 'duyurular', {
    content: eg.pre + '📝 **Yeni rehber yazısı!**', allowed_mentions: eg.allowed_mentions,
    embeds: [kutu({ title: p.baslik, description: kisalt(p.ozet, 400), url: SITE + '/yazilar/' + p.slug + '/' })],
  }));
  // yeni deneme sürümü (GitHub sürümleri) → #beta-sürümler
  try {
    const r = await fetch('https://github.com/pengulivedestek-cmd/PenguChat/releases.atom', { headers: { 'User-Agent': 'PenguLive' } });
    if (r.ok) {
      const xml = await r.text(), rel = [];
      for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
        const e = m[1], id = (e.match(/<id>([^<]+)<\/id>/) || [])[1], title = (e.match(/<title>([^<]*)<\/title>/) || [])[1], link = (e.match(/<link[^>]*href="([^"]+)"/) || [])[1];
        if (id && /^https:\/\/github\.com\//.test(link || '')) rel.push({ id: id.trim().slice(0, 200), title: (title || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"), link });
      }
      const et = await etiket(env, D, ROL.test);
      await yeniler(env, D, 'dc_seen_rel', rel.slice(0, 10).reverse(), (x) => gonder(env, D, 'beta-sürümler', {
        content: et.pre + '🧪 **Yeni deneme sürümü!**', allowed_mentions: et.allowed_mentions,
        embeds: [kutu({ title: kisalt(x.title, 200), description: 'Deneyip sonucu <#' + ((b0 && b0.ch['test-geri-bildirim']?.id) || '') + '> kanalına yazar mısın? 🙏', url: x.link })],
      }));
    }
  } catch {}
  // üye sayacı + site için sayılar (15 dakikada bir)
  try {
    const st = JSON.parse((await D.kvGet(db, 'dc_stats')) || '{}');
    if (!st.t || Date.now() - st.t > 14 * 60000) {
      const g = await dc(env, 'GET', `/guilds/${b0.gid}?with_counts=true`);
      const yeni = { t: Date.now(), uye: g.approximate_member_count || 0, online: g.approximate_presence_count || 0 };
      await D.kvSet(db, 'dc_stats', JSON.stringify(yeni));
      const sayac = Object.entries(b0.ch).find(([n, c]) => n.startsWith('👥') && c.type === 2);
      if (sayac && yeni.uye && sayac[0] !== '👥 Üye: ' + yeni.uye) {
        await dc(env, 'PATCH', `/channels/${sayac[1].id}`, { name: '👥 Üye: ' + yeni.uye });
        await bilgi(env, D, true);
      }
    }
  } catch {}
  // canlı bildirimi: en az 30 dakika kapalı kaldıktan sonra yayına giren yayıncı için tek bildirim
  const live = await D.OPS.site_live(db, {}, env);
  const ham = await D.kvGet(db, 'dc_live'), ilk = !ham;
  let son = {};
  try { son = JSON.parse(ham || '{}') || {}; } catch {}
  const t = Date.now();
  const { results } = await db.prepare('SELECT id, ad, twitch, kick FROM site_streamers WHERE aktif = 1').all();
  for (const s of results) {
    const v = live[s.id];
    const acik = v && (v.twitch !== null || v.kick !== null);
    if (!acik) continue;
    const once = Number(son[s.id]) || 0;
    son[s.id] = t;
    if (ilk || t - once < 30 * 60000) continue;
    const link = [];
    if (s.twitch && v.twitch !== null) link.push({ type: 2, style: 5, label: 'Twitch\'te izle', url: 'https://twitch.tv/' + s.twitch });
    if (s.kick && v.kick !== null) link.push({ type: 2, style: 5, label: 'Kick\'te izle', url: 'https://kick.com/' + s.kick });
    const prof = s.twitch || s.kick;
    try {
      const ec = await etiket(env, D, ROL.canli);
      await gonder(env, D, 'yayın-paylaş', {
        content: ec.pre + '🔴 **' + s.ad + '** şu an **CANLI!**', allowed_mentions: ec.allowed_mentions,
        embeds: [kutu({ color: 0xef4444, title: s.ad + ' yayında', description: [v.twitch !== null ? '🟣 Twitch' : '', v.kick !== null ? '🟢 Kick' : ''].filter(Boolean).join('  •  '), url: SITE + '/y/' + prof })],
        components: link.length ? [{ type: 1, components: link }] : [],
      });
    } catch {}
  }
  await D.kvSet(db, 'dc_live', JSON.stringify(son));
}

// ---- Kurulum (yönetici, her deploy sonrası): komutları kaydet + Discord'a bizim adresi bildir ----
export async function discordSetup(env, D, url) {
  if (!env.DISCORD_BOT_TOKEN) return { ok: false, neden: 'DISCORD_BOT_TOKEN yok' };
  const b = await bilgi(env, D, true);
  const out = { ok: true, sunucu: b.sunucu, kanal: Object.keys(b.ch).length };
  const k = await dc(env, 'PUT', `/applications/${b.app}/guilds/${b.gid}/commands`, KOMUTLAR);
  out.komut = k.map((x) => '/' + x.name).join(' ');
  if (url) {
    try { await dc(env, 'PATCH', '/applications/@me', { interactions_endpoint_url: url, description: 'PenguLive resmi botu: /indir /sss /durum /surum /hata-bildir /oneri' }); out.adres = 'ayarlandı'; }
    catch (e) { out.adres = 'ayarlanamadı: ' + String(e.message).slice(0, 160); }
  }
  return out;
}

// ---- Panel (yönetici) ----
export async function discordDM(env, D, userId, metin) {
  if (!env.DISCORD_BOT_TOKEN || !/^\d{15,22}$/.test(String(userId))) return false;
  const k = await dc(env, 'POST', '/users/@me/channels', { recipient_id: String(userId) });
  await dc(env, 'POST', `/channels/${k.id}/messages`, { content: kisalt(metin, 1900), allowed_mentions: SESSIZ });
  return true;
}
const DUYURU_KANAL = { 'duyurular': ROL.guncel, 'güncellemeler': ROL.guncel, 'genel-sohbet': null, 'beta-sürümler': ROL.test, 'yayın-paylaş': ROL.canli };
export async function discordAdmin(env, D, a) {
  if (!env.DISCORD_BOT_TOKEN) return { bagli: false };
  const b = await bilgi(env, D, a.taze);
  let st = {};
  try { st = JSON.parse((await D.kvGet(env.DB, 'dc_stats')) || '{}'); } catch {}
  let ev = [];
  try { ev = (await dc(env, 'GET', `/guilds/${b.gid}/scheduled-events?with_user_count=true`)).map((e) => ({ id: e.id, ad: e.name, bas: e.scheduled_start_time, bit: e.scheduled_end_time, yer: e.entity_metadata?.location || '', kisi: e.user_count || 0 })); } catch {}
  return { bagli: true, sunucu: b.sunucu, uye: st.uye || 0, online: st.online || 0, kanallar: Object.keys(DUYURU_KANAL).filter((k) => b.ch[k]), etkinlik: ev };
}
export async function discordPost(env, D, kanal, metin, ping) {
  if (!(kanal in DUYURU_KANAL)) throw new Error('kanal hatalı');
  metin = String(metin || '').trim();
  if (metin.length < 2 || metin.length > 1900) throw new Error('mesaj 2–1900 harf olmalı');
  const e = ping && DUYURU_KANAL[kanal] ? await etiket(env, D, DUYURU_KANAL[kanal]) : { pre: '', allowed_mentions: SESSIZ };
  await gonder(env, D, kanal, { content: e.pre + metin, allowed_mentions: e.allowed_mentions });
  return true;
}
export async function discordEvent(env, D, a) {
  const b = await bilgi(env, D);
  if (a.sil) { await dc(env, 'DELETE', `/guilds/${b.gid}/scheduled-events/${String(a.sil).replace(/\D/g, '')}`); return true; }
  const ad = String(a.ad || '').trim().slice(0, 100), yer = String(a.yer || '').trim().slice(0, 100);
  const bas = new Date(a.bas), saat = Math.min(24, Math.max(0.5, Number(a.saat) || 2));
  if (ad.length < 3) throw new Error('başlık çok kısa');
  if (!/^https:\/\/(www\.)?(twitch\.tv|kick\.com)\/[A-Za-z0-9_-]+\/?$/.test(yer)) throw new Error('link twitch.tv/... ya da kick.com/... olmalı');
  if (!(bas.getTime() > Date.now() + 60000)) throw new Error('zaman gelecekte olmalı');
  await dc(env, 'POST', `/guilds/${b.gid}/scheduled-events`, { name: ad, privacy_level: 2, entity_type: 3, entity_metadata: { location: yer },
    scheduled_start_time: bas.toISOString(), scheduled_end_time: new Date(bas.getTime() + saat * 3600000).toISOString(), description: String(a.aciklama || '').slice(0, 500) });
  return true;
}
export async function discordStats(env, D) {
  try { const st = JSON.parse((await D.kvGet(env.DB, 'dc_stats')) || 'null'); return st && st.uye ? { uye: st.uye, online: st.online } : null; } catch { return null; }
}
