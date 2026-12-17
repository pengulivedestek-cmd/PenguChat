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
    try { const c = JSON.parse((await D.kvGet(env.DB, 'dc_info')) || 'null'); if (c && c.t > Date.now() - 86400000) return c; } catch {}
  }
  const app = await dc(env, 'GET', '/applications/@me');
  const gs = await dc(env, 'GET', '/users/@me/guilds');
  if (!gs.length) throw new Error('bot hiçbir sunucuda değil');
  const gid = gs[0].id;
  const ch = {};
  for (const c of await dc(env, 'GET', `/guilds/${gid}/channels`)) ch[c.name] = { id: c.id, type: c.type };
  const x = { t: Date.now(), app: app.id, pub: app.verify_key, gid, sunucu: gs[0].name, ch };
  await D.kvSet(env.DB, 'dc_info', JSON.stringify(x));
  return x;
}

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
  return cevap({ content: 'Bu komutu tanımıyorum.' }, true);
}

async function form(i, env, D) {
  if (i.data.custom_id !== 'hata') return cevap({ content: 'Bilinmeyen form.' }, true);
  const v = {};
  for (const row of i.data.components || []) for (const c of row.components || []) v[c.custom_id] = String(c.value || '').trim();
  const u = i.member?.user || i.user || {};
  const msg = '[Discord] ' + v.mesaj + (v.cihaz ? '\n\nCihaz: ' + v.cihaz : '');
  try {
    await D.OPS.submit_report(env.DB, { p_message: msg, p_contact: 'Discord: @' + kisalt(u.username, 40), p_platform: 'discord', p_version: kisalt(v.cihaz, 20) }, env, 'dc:' + u.id);
  } catch (e) {
    return cevap({ content: '⚠️ ' + (e && e.message ? e.message : 'Bildirim gönderilemedi, biraz sonra tekrar dene.') }, true);
  }
  return cevap({ content: '✅ Teşekkürler, bildirimin bize ulaştı! İnceleyip düzelteceğiz. Gelişmeleri <#' + ((await bilgi(env, D)).ch['güncellemeler']?.id || '') + '> kanalından takip edebilirsin.' }, true);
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
  const yeni = rows.filter((r) => !seen.includes(r.id)).sort((a, b) => a.id - b.id);
  for (const r of yeni.slice(0, 3)) {
    try { await gonderFn(r); } catch { continue; }
    seen.push(r.id);
  }
  if (yeni.length) await D.kvSet(env.DB, key, JSON.stringify(seen.slice(-300)));
}

export async function discordCron(env, D) {
  if (!env.DISCORD_BOT_TOKEN || env.ORTAM === 'dev') return;
  const db = env.DB;
  const news = (await db.prepare('SELECT id, at, surum, baslik, metin FROM site_news WHERE gizli = 0 ORDER BY id DESC LIMIT 30').all()).results;
  await yeniler(env, D, 'dc_seen_news', news, (n) => gonder(env, D, 'güncellemeler', {
    content: '📢 **Yeni güncelleme!**',
    embeds: [kutu({ title: (n.surum ? '🎉 Sürüm ' + n.surum + ' · ' : '') + n.baslik, description: kisalt(n.metin, 1800), url: SITE + '/yenilikler/', footer: { text: 'PenguLive · ' + n.at } })],
  }));
  const posts = (await db.prepare('SELECT id, slug, baslik, ozet FROM site_posts WHERE gizli = 0 ORDER BY id DESC LIMIT 30').all()).results;
  await yeniler(env, D, 'dc_seen_posts', posts, (p) => gonder(env, D, 'duyurular', {
    content: '📝 **Yeni rehber yazısı!**',
    embeds: [kutu({ title: p.baslik, description: kisalt(p.ozet, 400), url: SITE + '/yazilar/' + p.slug + '/' })],
  }));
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
      await gonder(env, D, 'yayın-paylaş', {
        content: '🔴 **' + s.ad + '** şu an **CANLI!**',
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
    try { await dc(env, 'PATCH', '/applications/@me', { interactions_endpoint_url: url, description: 'PenguLive resmi botu: /indir /sss /durum /surum /hata-bildir' }); out.adres = 'ayarlandı'; }
    catch (e) { out.adres = 'ayarlanamadı: ' + String(e.message).slice(0, 160); }
  }
  return out;
}
