// PenguLive sunucusu (Cloudflare Workers + D1).
// Eski Supabase sunucusuyla aynı adresi ve cevapları verir: POST /rest/v1/rpc/<işlem> { p_... }
// Böylece uygulamada sadece sunucu adresi değişir.
// Yönetici şifresi sunucuda düz yazı olarak tutulmaz: ADMIN_HASH = sha256("pengulive-admin:" + şifre) (Cloudflare gizli ayarı).

const STATUSES = ['bekliyor', 'onaylandi', 'cozuldu', 'reddedildi'];
const NEXT = { bekliyor: ['onaylandi', 'reddedildi'], onaylandi: ['cozuldu'], cozuldu: [], reddedildi: [] };
const MOD_ACTIONS = ['timeout', 'ban', 'untimeout', 'unban', 'delete'];
const PLATFORMS = ['twitch', 'kick'];

class Fail extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const deny = () => new Fail('yetkisiz');

const now = () => new Date().toISOString();
const str = (v, max = 200) => String(v ?? '').slice(0, max);
const low = (v, max = 60) => str(v, max).trim().toLowerCase().replace(/^@/, '');
const bool = (v) => v === true || v === 1 || v === '1' || v === 'true';
const NAME_RE = /^[a-z0-9_-]{2,30}$/;

async function sha256Hex(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
// Ziyaretçinin IP'si: site (Pages) üzerinden gelen isteklerde x-pl-ip (sadece gizli anahtar x-pl-key doğruysa güvenilir)
function clientIp(req, env) {
  const key = String(env.PROXY_KEY || '');
  const k = req.headers.get('x-pl-key') || '', fwd = req.headers.get('x-pl-ip') || '';
  if (key && fwd && sameText(k, key)) return fwd.slice(0, 64);
  return req.headers.get('cf-connecting-ip') || 'x';
}
// Cloudflare'in kendi sunucularından gelen (anahtarsız) istekler: herkes aynı adresten görünür, kişi başı sınır uygulanmaz
const CF_EGRESS = /^2a06:98c0:3600:/i;
async function isAdmin(env, pw) {
  const want = String(env.ADMIN_HASH || '').trim().toLowerCase();
  if (!want || !pw) return false;
  return sameText(await sha256Hex('pengulive-admin:' + String(pw)), want);
}
// Şifre deneme sınırı: aynı yerden saatte en fazla 20 yanlış şifre, sonra 1 saat kilit
async function adminCheck(db, env, a, ip) {
  const key = 'adm:' + ip;
  const t = Math.floor(Date.now() / 1000);
  const row = await db.prepare('SELECT n, until FROM hits WHERE k = ?').bind(key).first();
  if (row && row.until >= t && row.n >= 20) throw new Fail('çok fazla yanlış şifre, 1 saat sonra tekrar dene', 429);
  if (await isAdmin(env, a.p_password)) return true;
  if (a.p_password) await limit(db, key, 1000, 3600);
  return false;
}
async function needAdmin(db, env, a, ip) {
  if (!(await adminCheck(db, env, a, ip))) throw deny();
}

// Twitch / Kick adına verilen uygulama içi yetkiler
async function rolesOf(db, a) {
  const tw = low(a.p_twitch);
  const kk = low(a.p_kick);
  const r = { modlog: false, reports: false, stats: false, stream: false };
  if (!tw && !kk) return r;
  const { results } = await db
    .prepare('SELECT * FROM roles WHERE (platform = ? AND username = ?) OR (platform = ? AND username = ?)')
    .bind('twitch', tw, 'kick', kk)
    .all();
  for (const x of results) {
    r.modlog ||= !!x.can_modlog;
    r.reports ||= !!x.can_reports;
    r.stats ||= !!x.can_stats;
    r.stream ||= !!x.can_stream;
  }
  return r;
}
async function needRole(db, a, key) {
  if (!(await rolesOf(db, a))[key]) throw deny();
}

// Basit kötüye kullanım sınırı: aynı anahtar için pencere başına en fazla max istek
async function limit(db, key, max, windowSecs) {
  const t = Math.floor(Date.now() / 1000);
  const row = await db.prepare('SELECT n, until FROM hits WHERE k = ?').bind(key).first();
  if (!row || row.until < t) {
    await db.prepare('INSERT OR REPLACE INTO hits (k, n, until) VALUES (?, 1, ?)').bind(key, t + windowSecs).run();
    if (Math.random() < 0.02) await db.prepare('DELETE FROM hits WHERE until < ?').bind(t).run();
    return;
  }
  if (row.n >= max) throw new Fail('çok fazla istek, biraz sonra tekrar dene', 429);
  await db.prepare('UPDATE hits SET n = n + 1 WHERE k = ?').bind(key).run();
}

const REPORT_COLS = 'id, created_at, updated_at, message, contact, platform, app_version, status, admin_note';
const MOD_COLS = 'id, at, platform, action, target, secs, ok, source, mod_twitch, mod_kick';
const fixMod = (rows) => rows.map((x) => ({ ...x, ok: !!x.ok }));

async function changeStatus(db, a) {
  const id = Number(a.p_id);
  const st = str(a.p_status, 20);
  const note = str(a.p_note, 1000).trim();
  if (!STATUSES.includes(st)) throw new Fail('durum hatalı');
  const r = await db.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first();
  if (!r) throw new Fail('sorun bulunamadı');
  if (!(NEXT[r.status] || []).includes(st)) throw new Fail('bu durum değiştirilemez');
  const t = now();
  await db.batch([
    db.prepare('UPDATE reports SET status = ?, admin_note = ?, updated_at = ? WHERE id = ?').bind(st, note || null, t, id),
    db.prepare('INSERT INTO report_log (at, kind, report_id, contact, message, note) VALUES (?, ?, ?, ?, ?, ?)').bind(t, st, id, r.contact, r.message, note || null),
  ]);
  return null;
}


// ---- Site (pengulive.com) ----
const SLUG_RE = /^[a-z0-9_-]{2,30}$/;
async function twitchAvatar(login) {
  try {
    const r = await fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      headers: { 'Client-Id': 'kimne78kx3ncx6brgo4mv6wki5h1ko', 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'query($l:String!){user(login:$l){profileImageURL(width:600)}}', variables: { l: login } }),
    });
    const j = await r.json();
    return j?.data?.user?.profileImageURL || '';
  } catch {
    return '';
  }
}
async function kickAvatar(slug) {
  try {
    const r = await fetch('https://kick.com/api/v2/channels/' + encodeURIComponent(slug), { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' } });
    if (!r.ok) return '';
    return (await r.json())?.user?.profile_pic || '';
  } catch {
    return '';
  }
}
const HIT_KINDS = ['view', 'visitor', 'dl_apk', 'dl_exe', 'dl_ipa', 'qr'];
async function bump(db, kind, by = 1) {
  const day = new Date().toISOString().slice(0, 10);
  await db.prepare('INSERT INTO site_stats (day, kind, n) VALUES (?, ?, ?) ON CONFLICT(day, kind) DO UPDATE SET n = n + excluded.n').bind(day, kind, by).run();
}
async function kvGet(db, k) {
  const r = await db.prepare('SELECT v FROM site_kv WHERE k = ?').bind(k).first();
  return r ? r.v : '';
}
async function kvSet(db, k, v) {
  await db.prepare('INSERT OR REPLACE INTO site_kv (k, v) VALUES (?, ?)').bind(k, String(v)).run();
}
async function storesOf(db) {
  return {
    ios: (await kvGet(db, 'store_ios')) === '1', android: (await kvGet(db, 'store_android')) === '1',
    // Sitede APK / Windows indirme kartları (kapalıyken gizli; indirme adresleri güncellemeler için çalışmaya devam eder)
    apk: (await kvGet(db, 'store_apk')) === '1', exe: (await kvGet(db, 'store_exe')) === '1',
    // iPhone / Google Play kartları sitede görünsün mü (varsayılan: görünür)
    ios_card: (await kvGet(db, 'card_ios')) !== '0', play_card: (await kvGet(db, 'card_play')) !== '0',
  };
}
// Canlı yayın durumu: Twitch'ten toplu, Kick'ten tek tek (Kick cevap vermezse "bilinmiyor" sayılır)
async function twitchLive(logins) {
  const out = {};
  if (!logins.length) return out;
  try {
    const r = await fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      headers: { 'Client-Id': 'kimne78kx3ncx6brgo4mv6wki5h1ko', 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'query($l:[String!]){users(logins:$l){login stream{viewersCount}}}', variables: { l: logins } }),
    });
    const j = await r.json();
    for (const u of j?.data?.users || []) if (u && u.stream) out[u.login.toLowerCase()] = u.stream.viewersCount || 0;
  } catch {}
  return out;
}
// Kick'in resmi API'si (geliştirici uygulaması: KICK_CLIENT_ID / KICK_CLIENT_SECRET). Sadece herkese açık kanal bilgisi okunur.
async function kickToken(db, env) {
  if (!env.KICK_CLIENT_ID || !env.KICK_CLIENT_SECRET) return '';
  const t = Math.floor(Date.now() / 1000);
  try { const c = JSON.parse((await kvGet(db, 'kick_tok')) || 'null'); if (c && c.e > t + 60) return c.v; } catch {}
  try {
    const r = await fetch('https://id.kick.com/oauth/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env.KICK_CLIENT_ID, client_secret: env.KICK_CLIENT_SECRET }).toString(),
    });
    const j = await r.json();
    if (!j.access_token) return '';
    await kvSet(db, 'kick_tok', JSON.stringify({ v: j.access_token, e: t + (Number(j.expires_in) || 3600) }));
    return j.access_token;
  } catch { return ''; }
}
// slug listesi → { slug: izleyici sayısı } (sadece canlı olanlar); anahtar yoksa ya da cevap gelmezse null
async function kickLiveMany(db, env, slugs) {
  if (!slugs.length) return {};
  const tok = await kickToken(db, env);
  if (!tok) return null;
  try {
    const q = slugs.map((s) => 'slug=' + encodeURIComponent(s)).join('&');
    const r = await fetch('https://api.kick.com/public/v1/channels?' + q, { headers: { Authorization: 'Bearer ' + tok, Accept: 'application/json' } });
    if (!r.ok) return null;
    const out = {};
    for (const c of (await r.json())?.data || []) if (c && c.stream && c.stream.is_live) out[String(c.slug).toLowerCase()] = Number(c.stream.viewer_count) || 0;
    return out;
  } catch { return null; }
}
// ---- 🔗 Resmi hesap bağlantısı: Kick (OAuth 2.1 + PKCE) ----
// Akış: uygulama bir "bağlantı numarası" alır (baglan_oturum) → /baglan/kick/basla?c=… → Kick izin ekranı →
// /baglan/kick/donus → sunucu anahtarları alır ve şifreli saklar → /baglan/kick/tamam. Kick anahtarları
// telefona hiç gitmez; uygulama sadece bağlantı numarasıyla "başlığı kaydet" gibi işleri ister.
const KICK_REDIRECT = 'https://pengulive.com/baglan/kick/donus';
const KICK_SCOPES = 'user:read channel:read channel:write chat:write streamkey:read events:subscribe moderation:ban moderation:chat_message:manage';
const KICK_API = 'https://api.kick.com/public/v1';
const b64url = (buf) => { let s = ''; for (const x of new Uint8Array(buf)) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const oauthTok = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const CIHAZ_RE = /^[A-Za-z0-9_-]{40,64}$/;
// Anahtarlar veritabanında AES-GCM ile şifreli durur (şifre: sunucunun gizli ayarından türetilir)
async function oauthKey(env) {
  const base = String(env.OAUTH_KEY || env.PROXY_KEY || env.KICK_CLIENT_SECRET || 'pengulive-dev');
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('pl-oauth:' + base));
  return crypto.subtle.importKey('raw', h, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function seal(env, text) {
  if (!text) return '';
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await oauthKey(env), new TextEncoder().encode(String(text)));
  return b64url(iv) + '.' + b64url(ct);
}
async function unseal(env, v) {
  try {
    const [a, b] = String(v || '').split('.');
    if (!a || !b) return '';
    const dec = (x) => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((x.length + 3) % 4)), (c) => c.charCodeAt(0));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: dec(a) }, await oauthKey(env), dec(b));
    return new TextDecoder().decode(pt);
  } catch { return ''; }
}
async function kickTokenReq(env, params) {
  const r = await fetch('https://id.kick.com/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.KICK_CLIENT_ID, client_secret: env.KICK_CLIENT_SECRET, ...params }).toString(),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Fail('Kick girişi kabul etmedi' + (j.error ? ' (' + j.error + ')' : ''), 400);
  return j;
}
async function saveLink(db, env, cihaz, platform, j, extra = {}) {
  const t = Math.floor(Date.now() / 1000);
  const old = await db.prepare('SELECT uid, ad, slug, refresh FROM oauth_link WHERE cihaz = ? AND platform = ?').bind(cihaz, platform).first();
  const refresh = j.refresh_token ? await seal(env, j.refresh_token) : (old && old.refresh) || '';
  await db.prepare('INSERT OR REPLACE INTO oauth_link (cihaz, platform, uid, ad, slug, access, refresh, exp, scope, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(cihaz, platform, String(extra.uid ?? (old && old.uid) ?? ''), String(extra.ad ?? (old && old.ad) ?? ''), String(extra.slug ?? (old && old.slug) ?? ''),
      await seal(env, j.access_token), refresh, t + (Number(j.expires_in) || 3600), String(j.scope || ''), t).run();
}
// Bağlı hesabın geçerli Kick anahtarı (süresi dolmak üzereyse yenilenir)
async function kickUserToken(db, env, cihaz) {
  if (!CIHAZ_RE.test(String(cihaz || ''))) throw new Fail('bağlantı yok', 400);
  const row = await db.prepare("SELECT * FROM oauth_link WHERE cihaz = ? AND platform = 'kick'").bind(cihaz).first();
  if (!row) throw new Fail('bağlantı yok', 400);
  const t = Math.floor(Date.now() / 1000);
  if (row.exp > t + 60) { const a = await unseal(env, row.access); if (a) return { tok: a, row }; }
  const rt = await unseal(env, row.refresh);
  if (!rt) throw new Fail('bağlantı yok', 400);
  let j;
  try { j = await kickTokenReq(env, { grant_type: 'refresh_token', refresh_token: rt }); }
  catch (e) { await db.prepare("DELETE FROM oauth_link WHERE cihaz = ? AND platform = 'kick'").bind(cihaz).run(); throw new Fail('bağlantı yok', 400); }
  await saveLink(db, env, cihaz, 'kick', j);
  return { tok: j.access_token, row };
}
async function kickApi(db, env, cihaz, path, init = {}) {
  let { tok } = await kickUserToken(db, env, cihaz);
  const go = (t) => fetch(KICK_API + path, { ...init, headers: { Authorization: 'Bearer ' + t, Accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers || {}) } });
  let r = await go(tok);
  if (r.status === 401) {
    // Anahtar erken geçersiz olduysa bir kez yenileyip tekrar dene
    await env.DB.prepare("UPDATE oauth_link SET exp = 0 WHERE cihaz = ? AND platform = 'kick'").bind(cihaz).run();
    ({ tok } = await kickUserToken(db, env, cihaz));
    r = await go(tok);
  }
  const text = await r.text();
  let j = null; try { j = text ? JSON.parse(text) : null; } catch {}
  if (!r.ok) throw new Fail('Kick kabul etmedi (' + r.status + ')' + (j && j.message ? ': ' + String(j.message).slice(0, 120) : ''), r.status === 403 ? 403 : 400);
  return j;
}
const htmlPage = (title, body, status = 200) => new Response(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font-family:system-ui,sans-serif;background:#0f1115;color:#fff;display:flex;min-height:90vh;align-items:center;justify-content:center;text-align:center;padding:20px}h1{font-size:22px}p{color:#cbd5e1}</style></head><body><div><div style="font-size:54px">🐧</div><h1>${title}</h1><p>${body}</p></div></body></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } });
const escHtml = (t) => String(t || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function kickLinkRoute(url, env) {
  const db = env.DB;
  const step = url.pathname.split('/')[3];
  if (!env.KICK_CLIENT_ID || !env.KICK_CLIENT_SECRET) return htmlPage('Şu an bağlanılamıyor', 'Kick bağlantısı henüz açılmadı. Biraz sonra tekrar dene.', 503);
  if (step === 'basla') {
    const c = url.searchParams.get('c') || '';
    if (!CIHAZ_RE.test(c)) return htmlPage('Bağlantı hatalı', 'Uygulamadan tekrar "Kick\'e bağlan" tuşuna bas.', 400);
    const state = oauthTok(24), verifier = oauthTok(48);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const t = Math.floor(Date.now() / 1000);
    await db.prepare('DELETE FROM oauth_state WHERE at < ?').bind(t - 900).run();
    await db.prepare('INSERT INTO oauth_state (state, platform, verifier, cihaz, at) VALUES (?, ?, ?, ?, ?)').bind(state, 'kick', verifier, c, t).run();
    const q = new URLSearchParams({ response_type: 'code', client_id: env.KICK_CLIENT_ID, redirect_uri: KICK_REDIRECT, scope: KICK_SCOPES, code_challenge: challenge, code_challenge_method: 'S256', state });
    return Response.redirect('https://id.kick.com/oauth/authorize?' + q.toString(), 302);
  }
  if (step === 'donus') {
    const state = url.searchParams.get('state') || '', code = url.searchParams.get('code') || '';
    const st = state ? await db.prepare("SELECT * FROM oauth_state WHERE state = ? AND platform = 'kick'").bind(state).first() : null;
    if (st) await db.prepare('DELETE FROM oauth_state WHERE state = ?').bind(state).run();
    if (url.searchParams.get('error')) return htmlPage('Bağlantı iptal edildi', 'İzin verilmedi. İstersen uygulamadan tekrar deneyebilirsin.', 400);
    if (!st || !code || st.at < Math.floor(Date.now() / 1000) - 900) return htmlPage('Bağlantı süresi doldu', 'Uygulamadan tekrar "Kick\'e bağlan" tuşuna bas.', 400);
    let j;
    try { j = await kickTokenReq(env, { grant_type: 'authorization_code', code, redirect_uri: KICK_REDIRECT, code_verifier: st.verifier }); }
    catch { return htmlPage('Bağlanamadı', 'Kick girişi kabul etmedi. Uygulamadan tekrar dene.', 400); }
    let uid = '', ad = '', slug = '';
    try {
      const h = { Authorization: 'Bearer ' + j.access_token, Accept: 'application/json' };
      const u = await (await fetch(KICK_API + '/users', { headers: h })).json();
      const me = (u && u.data && u.data[0]) || {};
      uid = String(me.user_id || ''); ad = String(me.name || '');
      const ch = await (await fetch(KICK_API + '/channels', { headers: h })).json();
      slug = String(((ch && ch.data && ch.data[0]) || {}).slug || '').toLowerCase();
    } catch {}
    await saveLink(db, env, st.cihaz, 'kick', j, { uid, ad, slug });
    return Response.redirect('https://pengulive.com/baglan/kick/tamam', 302);
  }
  if (step === 'tamam') return htmlPage('Kick hesabın bağlandı ✅', 'PenguLive\'a geri dönebilirsin.');
  return htmlPage('Bulunamadı', '', 404);
}

// ---- 🔗 Resmi hesap bağlantısı: Twitch (OAuth, gizli anahtar sunucuda) ----
const TW_REDIRECT = 'https://pengulive.com/baglan/twitch/donus';
// Başlık / kategori; ileride resmi alertler (abone, bit) ve mod işlemleri için gereken izinler de şimdiden istenir
const TW_SCOPES = 'channel:manage:broadcast user:write:chat moderator:manage:banned_users moderator:manage:chat_messages channel:read:subscriptions bits:read moderator:read:followers';
const HELIX = 'https://api.twitch.tv/helix';
async function twTokenReq(env, params) {
  const r = await fetch('https://id.twitch.tv/oauth2/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.TWITCH_CLIENT_ID, client_secret: env.TWITCH_CLIENT_SECRET, ...params }).toString(),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Fail('Twitch girişi kabul etmedi' + (j.message ? ' (' + j.message + ')' : ''), 400);
  if (Array.isArray(j.scope)) j.scope = j.scope.join(' ');
  return j;
}
async function twUserToken(db, env, cihaz) {
  if (!CIHAZ_RE.test(String(cihaz || ''))) throw new Fail('bağlantı yok', 400);
  const row = await db.prepare("SELECT * FROM oauth_link WHERE cihaz = ? AND platform = 'twitch'").bind(cihaz).first();
  if (!row) throw new Fail('bağlantı yok', 400);
  const t = Math.floor(Date.now() / 1000);
  if (row.exp > t + 60) { const a = await unseal(env, row.access); if (a) return { tok: a, row }; }
  const rt = await unseal(env, row.refresh);
  if (!rt) throw new Fail('bağlantı yok', 400);
  let j;
  try { j = await twTokenReq(env, { grant_type: 'refresh_token', refresh_token: rt }); }
  catch { await db.prepare("DELETE FROM oauth_link WHERE cihaz = ? AND platform = 'twitch'").bind(cihaz).run(); throw new Fail('bağlantı yok', 400); }
  await saveLink(db, env, cihaz, 'twitch', j);
  return { tok: j.access_token, row };
}
async function twApi(db, env, cihaz, path, init = {}) {
  let { tok, row } = await twUserToken(db, env, cihaz);
  const go = (t) => fetch(HELIX + path.replace('{uid}', encodeURIComponent(row.uid)), { ...init, headers: { Authorization: 'Bearer ' + t, 'Client-Id': env.TWITCH_CLIENT_ID, Accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) } });
  let r = await go(tok);
  if (r.status === 401) {
    await db.prepare("UPDATE oauth_link SET exp = 0 WHERE cihaz = ? AND platform = 'twitch'").bind(cihaz).run();
    ({ tok, row } = await twUserToken(db, env, cihaz));
    r = await go(tok);
  }
  const text = await r.text();
  let j = null; try { j = text ? JSON.parse(text) : null; } catch {}
  if (!r.ok) throw new Fail('Twitch kabul etmedi (' + r.status + ')' + (j && j.message ? ': ' + String(j.message).slice(0, 120) : ''), r.status === 403 ? 403 : 400);
  return j;
}
async function twLinkRoute(url, env) {
  const db = env.DB;
  const step = url.pathname.split('/')[3];
  if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) return htmlPage('Şu an bağlanılamıyor', 'Twitch bağlantısı henüz açılmadı. Biraz sonra tekrar dene.', 503);
  if (step === 'basla') {
    const c = url.searchParams.get('c') || '';
    if (!CIHAZ_RE.test(c)) return htmlPage('Bağlantı hatalı', 'Uygulamadan tekrar "Twitch\'e bağlan" tuşuna bas.', 400);
    const state = oauthTok(24), t = Math.floor(Date.now() / 1000);
    await db.prepare('DELETE FROM oauth_state WHERE at < ?').bind(t - 900).run();
    await db.prepare('INSERT INTO oauth_state (state, platform, verifier, cihaz, at) VALUES (?, ?, ?, ?, ?)').bind(state, 'twitch', '', c, t).run();
    const q = new URLSearchParams({ response_type: 'code', client_id: env.TWITCH_CLIENT_ID, redirect_uri: TW_REDIRECT, scope: TW_SCOPES, state, force_verify: 'true' });
    return Response.redirect('https://id.twitch.tv/oauth2/authorize?' + q.toString(), 302);
  }
  if (step === 'donus') {
    const state = url.searchParams.get('state') || '', code = url.searchParams.get('code') || '';
    const st = state ? await db.prepare("SELECT * FROM oauth_state WHERE state = ? AND platform = 'twitch'").bind(state).first() : null;
    if (st) await db.prepare('DELETE FROM oauth_state WHERE state = ?').bind(state).run();
    if (url.searchParams.get('error')) return htmlPage('Bağlantı iptal edildi', 'İzin verilmedi. İstersen uygulamadan tekrar deneyebilirsin.', 400);
    if (!st || !code || st.at < Math.floor(Date.now() / 1000) - 900) return htmlPage('Bağlantı süresi doldu', 'Uygulamadan tekrar "Twitch\'e bağlan" tuşuna bas.', 400);
    let j;
    try { j = await twTokenReq(env, { grant_type: 'authorization_code', code, redirect_uri: TW_REDIRECT }); }
    catch { return htmlPage('Bağlanamadı', 'Twitch girişi kabul etmedi. Uygulamadan tekrar dene.', 400); }
    let uid = '', ad = '', slug = '';
    try {
      const u = await (await fetch(HELIX + '/users', { headers: { Authorization: 'Bearer ' + j.access_token, 'Client-Id': env.TWITCH_CLIENT_ID } })).json();
      const me = (u && u.data && u.data[0]) || {};
      uid = String(me.id || ''); ad = String(me.display_name || me.login || ''); slug = String(me.login || '').toLowerCase();
    } catch {}
    if (!uid) return htmlPage('Bağlanamadı', 'Twitch hesabı okunamadı. Uygulamadan tekrar dene.', 400);
    await saveLink(db, env, st.cihaz, 'twitch', j, { uid, ad, slug });
    return Response.redirect('https://pengulive.com/baglan/twitch/tamam', 302);
  }
  if (step === 'tamam') return htmlPage('Twitch hesabın bağlandı ✅', 'PenguLive\'a geri dönebilirsin.');
  return htmlPage('Bulunamadı', '', 404);
}

// ---- 🎛️ Yayın kumandası: aynı Kick / Twitch hesabına resmi bağlı başka bir telefon yayını yönetir ----
// Yayın telefonu 2 sn'de bir durumunu bildirir ve bekleyen komutları alır; kumanda telefonu durumu okur, komut gönderir.
// Kimlik: resmi bağlantıdaki platform + hesap numarası (uid). Aynı hesaba bağlı olmayan kimse kumanda edemez.
const KUMANDA_CMD = /^(ov|test|alertOn|alertType|alertText|sound|mic|cam)$/;
// Kimlikler: yayın telefonu kendi numarası ('c:…') + resmi bağlı hesapları; kumanda telefonu resmi hesapları +
// eşleştirme koduyla bağlandığı yayın telefonları. (Annesinin kendi hesabı olsa da kodla kumanda edebilir.)
async function kimlikler(db, cihaz, kumanda) {
  if (!CIHAZ_RE.test(String(cihaz || ''))) return [];
  const { results } = await db.prepare("SELECT platform, uid FROM oauth_link WHERE cihaz = ? AND uid != ''").bind(cihaz).all();
  const ids = results.map((r) => r.platform + ':' + r.uid);
  if (kumanda) {
    const pr = await db.prepare('SELECT yayin FROM remote_pair WHERE kumanda = ?').bind(cihaz).all();
    for (const r of pr.results) ids.push('c:' + r.yayin);
  } else ids.push('c:' + cihaz);
  return ids;
}

async function kickLive(slug) {
  try {
    const r = await fetch('https://kick.com/api/v2/channels/' + encodeURIComponent(slug), { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' } });
    if (!r.ok) return null;
    const ls = (await r.json())?.livestream;
    return ls && ls.is_live !== false ? ls.viewer_count || 0 : null;
  } catch {
    return null;
  }
}
// ---- Mail gönderme: pengulive.destek@gmail.com hesabından, Gmail'in SMTP sunucusu ile ----
// Şifre: Gmail "uygulama şifresi" (GitHub gizli ayarı GMAIL_APP_PASSWORD → sunucunun gizli ayarı). Kodda ya da veritabanında durmaz.
const MAIL_FROM = 'pengulive.destek@gmail.com';
const MAIL_RE = /^[^\s@<>"',;:\\]+@[^\s@<>"',;:\\]+\.[A-Za-z]{2,}$/;
const b64 = (t) => btoa(String.fromCharCode(...new TextEncoder().encode(t)));
function b64Lines(t) {
  const bytes = new TextEncoder().encode(t);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/.{1,76}/g, '$&\r\n');
}
function buildMail(to, subject, text, extra = []) {
  return [
    `From: "PenguLive" <${MAIL_FROM}>`,
    `Reply-To: <destek@pengulive.com>`,
    `To: <${to}>`,
    `Subject: =?UTF-8?B?${b64(subject)}?=`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@pengulive.com>`,
    ...extra,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64Lines(text),
  ].join('\r\n');
}
async function sendMail(env, to, subject, text, extra = []) {
  if (!MAIL_RE.test(to)) throw new Fail('e-posta adresi hatalı');
  const raw = buildMail(to, subject, text, extra);
  if (env.MAIL_TEST) { env.MAIL_TEST.push({ to, subject, text, raw }); return; } // bilgisayardaki testler
  const pass = String(env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  if (!pass) throw new Fail('mail ayarlı değil (GMAIL_APP_PASSWORD eksik)');
  const connect = env.SMTP_CONNECT || (await import('cloudflare:sockets')).connect; // SMTP_CONNECT: sadece testte
  const sock = connect({ hostname: 'smtp.gmail.com', port: 465 }, { secureTransport: 'on' });
  const w = sock.writable.getWriter(), r = sock.readable.getReader(), dec = new TextDecoder();
  let buf = '';
  async function read(want) {
    for (;;) {
      const lines = buf.split('\r\n');
      const i = lines.findIndex((l) => /^\d{3} /.test(l));
      if (i >= 0) {
        const code = Number(lines[i].slice(0, 3)), msg = lines.slice(0, i + 1).join(' ');
        buf = lines.slice(i + 1).join('\r\n');
        if (code !== want) throw new Fail(code === 535 ? 'Gmail uygulama şifresi yanlış' : 'mail gönderilemedi (' + msg.slice(0, 120) + ')');
        return;
      }
      const { value, done } = await r.read();
      if (done) throw new Fail('mail sunucusu bağlantıyı kapattı');
      buf += dec.decode(value, { stream: true });
    }
  }
  const send = (t) => w.write(new TextEncoder().encode(t + '\r\n'));
  try {
    await read(220);
    await send('EHLO pengulive.com'); await read(250);
    await send('AUTH LOGIN'); await read(334);
    await send(btoa(MAIL_FROM)); await read(334);
    await send(btoa(pass)); await read(235);
    await send(`MAIL FROM:<${MAIL_FROM}>`); await read(250);
    await send(`RCPT TO:<${to}>`); await read(250);
    await send('DATA'); await read(354);
    await send(raw.replace(/\r\n\./g, '\r\n..') + '\r\n.'); await read(250);
    await send('QUIT');
  } finally {
    try { await sock.close(); } catch {}
  }
}
// ---- Tanıtım videosu dosyası ----
const VID_CHUNK = 5 * 1024 * 1024; // 5 MB'lık parçalar (KV'de)
const VID_MAX = 200 * 1024 * 1024; // en fazla 200 MB
const VID_TYPES = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'];
async function vidMeta(db) {
  try { return JSON.parse((await kvGet(db, 'video_meta')) || 'null'); } catch { return null; }
}
async function vidDrop(db, env, keep) {
  const { results } = await db.prepare('SELECT vid, i FROM site_video_parts WHERE vid != ?').bind(keep || '').all();
  for (const r of results) { try { await env.VID.delete(`v:${r.vid}:${r.i}`); } catch {} }
  await db.prepare('DELETE FROM site_video_parts WHERE vid != ?').bind(keep || '').run();
}
async function serveVideo(req, env, id) {
  const m = await vidMeta(env.DB);
  if (!m || m.id !== id || !env.VID) return new Response('yok', { status: 404, headers: CORS });
  const size = m.size, cs = m.cs;
  let start = 0, end = size - 1, partial = false;
  const rg = (req.headers.get('range') || '').match(/^bytes=(\d*)-(\d*)$/);
  if (rg && (rg[1] || rg[2])) {
    if (rg[1]) { start = Number(rg[1]); end = rg[2] ? Math.min(Number(rg[2]), size - 1) : size - 1; }
    else { start = Math.max(0, size - Number(rg[2])); }
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}`, ...CORS } });
    partial = true;
  }
  const h = { 'content-type': m.type, 'accept-ranges': 'bytes', 'content-length': String(end - start + 1), 'cache-control': 'public, max-age=31536000, immutable', ...CORS };
  if (partial) h['content-range'] = `bytes ${start}-${end}/${size}`;
  if (req.method === 'HEAD') return new Response(null, { status: partial ? 206 : 200, headers: h });
  let i = Math.floor(start / cs);
  const last = Math.floor(end / cs);
  const body = new ReadableStream({
    async pull(c) {
      if (i > last) return c.close();
      const buf = await env.VID.get(`v:${id}:${i}`, { type: 'arrayBuffer', cacheTtl: 86400 });
      if (!buf) return c.error(new Error('parça yok'));
      const a = i === Math.floor(start / cs) ? start - i * cs : 0;
      const b = i === last ? end - i * cs + 1 : buf.byteLength;
      c.enqueue(new Uint8Array(buf, a, b - a));
      i++;
    },
  });
  return new Response(body, { status: partial ? 206 : 200, headers: h });
}
// ---- Sahibe bildirim maili (yeni başvuru / mesaj) ----
// Cloudflare Email Routing'in "send_email" bağlantısıyla bildirim@pengulive.com'dan doğrulanmış Gmail adresine gider
// (Gmail'e dışarıdan gelen bir mail olarak düşer, telefona bildirim gelir). Bağlantı yoksa Gmail'in kendisiyle gönderilir.
const NOTIFY_TO = 'pengulive.destek@gmail.com';
async function notifyOwner(env, ctx, subject, text) {
  const job = (async () => {
    try {
      if (env.NOTIFY) {
        const { EmailMessage } = await import('cloudflare:email');
        const raw = buildMail(NOTIFY_TO, subject, text).replace(`From: "PenguLive" <${MAIL_FROM}>`, 'From: "PenguLive Bildirim" <bildirim@pengulive.com>');
        await env.NOTIFY.send(new EmailMessage('bildirim@pengulive.com', NOTIFY_TO, raw));
      } else if (env.MAIL_TEST || env.GMAIL_APP_PASSWORD) {
        await sendMail(env, NOTIFY_TO, subject, text);
      }
    } catch (e) {}
  })();
  if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
}
const COLLAB_DAY = 20; // günde en fazla 20 iş birliği maili
const COLLAB_DURUM = ['yeni', 'basvuru', 'davet', 'cevap', 'sirada', 'onaylandi', 'gorusuluyor', 'basladi', 'olmadi', 'istemiyor'];
// Durum tek yönlü ilerler, son durumlar kilitli.
// Başvuru: Sıraya al → Onayla / Reddet → Görüşülüyor → Başladı / Olmadı
// Bizim davetimiz: Davet gönderildi → Cevap geldi / Olmadı → Görüşülüyor → Başladı / Olmadı
// "yeni" (henüz mail gitmedi): davet maili gönderilince "davet" olur.
const COLLAB_NEXT = {
  yeni: [],
  basvuru: ['sirada', 'onaylandi', 'olmadi'],
  sirada: ['onaylandi', 'olmadi'],
  onaylandi: ['gorusuluyor', 'olmadi'],
  davet: ['cevap', 'olmadi'],
  cevap: ['gorusuluyor', 'olmadi'],
  gorusuluyor: ['basladi', 'olmadi'],
};
const NEWS_COLS = 'id, at, surum, baslik, metin, gizli';
const KONULAR = ['soru', 'sorun', 'oneri', 'yayinci', 'diger'];
const SITE_IMAGE_KEYS = ['hero1', 'hero2', 'f_sohbet', 'f_mod', 'f_yayin'];
const POST_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+){0,12}$/;
function slugify(t) {
  return String(t || '').toLocaleLowerCase('tr').replace(/[çğıöşüâîû]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' }[c]))
    .replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').slice(0, 10).join('-').slice(0, 70).replace(/-+$/, '');
}
// ---- 💾 Yedek: bütün tablolar JSON olarak KV'ye (son 8 yedek tutulur) ----
const BACKUP_SKIP = ['site_video_parts', 'sqlite_sequence', '_cf_KV', 'd1_migrations', 'oauth_state', 'oauth_link', 'remote_state', 'remote_cmd', 'remote_code', 'remote_pair']; // giriş anahtarları yedeğe girmez
async function makeBackup(env) {
  const db = env.DB, t = new Date().toISOString();
  const tabs = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).results.map((x) => x.name).filter((n) => !BACKUP_SKIP.includes(n) && !n.startsWith('_cf'));
  const data = {};
  for (const n of tabs) data[n] = (await db.prepare(`SELECT * FROM "${n.replace(/"/g, '')}"`).all()).results;
  const body = JSON.stringify({ at: t, tablolar: data });
  if (!env.VID) throw new Fail('yedek alanı yok');
  await env.VID.put('yedek:' + t, body, { expirationTtl: 70 * 86400 });
  let list = [];
  try { list = JSON.parse((await kvGet(db, 'yedekler')) || '[]'); } catch {}
  list.unshift({ id: t, boyut: body.length, satir: Object.values(data).reduce((a, b) => a + b.length, 0) });
  for (const old of list.slice(8)) { try { await env.VID.delete('yedek:' + old.id); } catch {} }
  list = list.slice(0, 8);
  await kvSet(db, 'yedekler', JSON.stringify(list));
  return list[0];
}
// ---- 🚨 Site izleme: 15 dakikada bir; bozulunca ve düzelince sahibe mail ----
const MON_URLS = [['Site', 'https://pengulive.pages.dev/'], ['Site API', 'https://pengulive.pages.dev/api/site_status'], ['Bilgisayar indirmesi', 'https://github.com/pengulivedestek-cmd/PenguChat/releases/latest']];
async function checkSite(env, test) {
  const sonuc = [];
  for (const [ad, u] of MON_URLS) {
    let ok = false, kod = 0;
    for (let i = 0; i < 2 && !ok; i++) {
      try {
        const r = await fetch(u, { method: ad === 'Site API' ? 'POST' : 'GET', body: ad === 'Site API' ? '{}' : undefined, redirect: 'manual', signal: AbortSignal.timeout(12000), headers: { 'user-agent': 'PenguLive-izleme', 'x-nocache': '1' } });
        kod = r.status; ok = r.status < 400;
      } catch { kod = 0; }
    }
    sonuc.push({ ad, ok, kod });
  }
  const bozuk = sonuc.filter((x) => !x.ok).map((x) => x.ad);
  const once = (await kvGet(env.DB, 'izleme')) || '';
  const simdi = bozuk.join(',');
  if (!test && simdi !== once) {
    await kvSet(env.DB, 'izleme', simdi);
    if (simdi) await notifyOwner(env, null, '🚨 PenguLive sitesinde sorun var: ' + bozuk.join(', '), 'Otomatik kontrol bir sorun buldu:\n\n' + sonuc.map((x) => (x.ok ? '✅ ' : '❌ ') + x.ad + ' (' + (x.kod || 'cevap yok') + ')').join('\n') + '\n\nDüzelince ayrıca haber vereceğim.\nSistem durumu: https://pengulive.com/durum/');
    else if (once) await notifyOwner(env, null, '✅ PenguLive sitesi düzeldi', 'Az önce bildirdiğim sorun düzeldi, her şey çalışıyor.\n\n' + sonuc.map((x) => '✅ ' + x.ad).join('\n'));
  }
  return sonuc;
}
// ---- 📬 Haftalık özet: her pazartesi sabah sahibe mail ----
async function weeklyReport(env, test) {
  const db = env.DB, son = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10), bugun = new Date().toISOString().slice(0, 10);
  const rows = (await db.prepare('SELECT kind, SUM(n) AS n FROM site_stats WHERE day >= ? AND day < ? GROUP BY kind').bind(son, bugun).all()).results;
  const g = (k) => (rows.find((x) => x.kind === k) || {}).n || 0;
  const ulke = rows.filter((x) => x.kind.startsWith('country:')).sort((a, b) => b.n - a.n).slice(0, 3).map((x) => x.kind.slice(8) + ' ' + x.n).join(', ');
  const qr = rows.filter((x) => x.kind.startsWith('qry:')).sort((a, b) => b.n - a.n).slice(0, 3).map((x) => x.kind.slice(4) + ' ' + x.n).join(', ');
  const say = async (sql) => ((await db.prepare(sql).bind(son + 'T00:00:00').first()) || {}).n || 0;
  const mesaj = await say('SELECT COUNT(*) AS n FROM site_messages WHERE at >= ?');
  const basvuru = await say("SELECT COUNT(*) AS n FROM collab WHERE kaynak = 'basvuru' AND at >= ?");
  const cevap = await say("SELECT COUNT(*) AS n FROM collab_mails WHERE sablon = 'gelen' AND at >= ?");
  const oneri = await say('SELECT COUNT(*) AS n FROM site_ideas WHERE at >= ?');
  const okunmamis = ((await db.prepare('SELECT COUNT(*) AS n FROM site_messages WHERE okundu = 0').first()) || {}).n || 0;
  const bekleyen = ((await db.prepare("SELECT COUNT(*) AS n FROM site_ideas WHERE durum = 'bekliyor'").first()) || {}).n || 0;
  const text = 'Merhaba! Geçen haftanın PenguLive özeti (' + son + ' → ' + bugun + '):\n\n' +
    '👀 Ziyaret: ' + g('view') + ' (' + g('visitor') + ' farklı ziyaretçi)\n' +
    '⬇️ İndirme: Android ' + g('dl_apk') + ' · iPhone ' + g('dl_ipa') + ' · Windows ' + g('dl_exe') + '\n' +
    '📱 QR okutma: ' + g('qr') + (qr ? ' (en çok: ' + qr + ')' : '') + '\n' +
    (ulke ? '🌍 En çok ülke: ' + ulke + '\n' : '') +
    '\n✉️ Yeni mesaj: ' + mesaj + (okunmamis ? ' · okunmamış: ' + okunmamis : '') + '\n' +
    '🤝 İş birliği başvurusu: ' + basvuru + ' · gelen cevap: ' + cevap + '\n' +
    '💡 Yeni öneri: ' + oneri + (bekleyen ? ' · onay bekleyen: ' + bekleyen : '') + '\n\n' +
    'Panel: https://pengulive.com/panel/';
  if (!test) await notifyOwner(env, null, '📬 PenguLive haftalık özet', text);
  return text;
}
// ✏️ Ana sayfa yazıları: panelden değiştirilen yazılar { tr: {anahtar: yazı}, en: {...} }
async function metinler(db) { try { return JSON.parse((await kvGet(db, 'metinler')) || 'null') || { tr: {}, en: {} }; } catch { return { tr: {}, en: {} }; } }
const SEZONLAR = ['oto', 'kis', 'yilbasi', 'ilkbahar', 'yaz', 'sonbahar', '23nisan', '19mayis', '30agustos', '29ekim', '10kasim', 'ramazan', 'kurban', 'ramazanayi', 'kandil'];
const PLATS = ['ios', 'android', 'pc'];
const PLAT_AD = { ios: 'iPhone (App Store)', android: 'Android (Google Play)', pc: 'Windows (bilgisayar)' };
function randTok(n = 24) { return Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join(''); }
// Oyun takma adı: kısa, harf/rakam; kaba kelimeler yasak
const KOTU = /(amk|yarra|orospu|ibne|kahpe|pezevenk|siktir|sikerim|ananı|anani|fuck|shit|bitch|nigg|pussy|porn)/i;
const KOTU_KISA = /^(aq|oç|oc|piç|pic|göt|got|sik|s1k|sex|seks|dick|amına|amina)$/i;
function nick(t) {
  const v = String(t || '').normalize('NFC').replace(/[^\p{L}\p{N}_ .-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16);
  if (v.length < 2) throw new Fail('takma ad en az 2 harf olmalı');
  if (KOTU.test(v.replace(/[\s._-]/g, '')) || v.split(/[\s._-]+/).some((w) => KOTU_KISA.test(w))) throw new Fail('bu takma ad kullanılamaz');
  return v;
}
const STREAMER_COLS = 'id, ad, isim, twitch, kick, foto, foto_elle, sira, aktif';
const fixStreamer = (x) => ({ ...x, foto_elle: !!x.foto_elle, aktif: !!x.aktif });

const OPS = {
  // ---- Herkes ----
  async app_status(db) {
    const c = await db.prepare('SELECT * FROM app_config WHERE id = 1').first();
    return {
      maintenance: !!c?.maintenance,
      message: c?.message || '',
      eta: c?.eta || '',
      announcement: c?.announcement || '',
      announcement_at: c?.announcement_at || null,
    };
  },
  async ping() {
    return null; // eski sürümler: istatistik artık tutulmuyor
  },
  async submit_report(db, a, env, ip) {
    const message = str(a.p_message, 2000).trim();
    if (!message) throw new Fail('mesaj boş');
    await limit(db, 'rep:' + ip, 10, 3600);
    const t = now();
    const ins = await db
      .prepare('INSERT INTO reports (created_at, updated_at, message, contact, platform, app_version, token) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(t, t, message, str(a.p_contact, 100), str(a.p_platform, 30), str(a.p_version, 20), str(a.p_token, 64) || null)
      .run();
    await db
      .prepare('INSERT INTO report_log (at, kind, report_id, contact, message) VALUES (?, ?, ?, ?, ?)')
      .bind(t, 'gonderildi', ins.meta.last_row_id, str(a.p_contact, 100), message)
      .run();
    return null;
  },
  async my_reports(db, a) {
    const tok = str(a.p_token, 64);
    if (tok.length < 16) return [];
    const { results } = await db
      .prepare('SELECT id, created_at, updated_at, message, status, admin_note FROM reports WHERE token = ? ORDER BY id DESC LIMIT 50')
      .bind(tok)
      .all();
    return results;
  },
  async log_mod_action(db, a, env, ip) {
    const platform = str(a.p_platform, 10);
    const action = str(a.p_action, 20);
    if (!PLATFORMS.includes(platform) || !MOD_ACTIONS.includes(action)) throw new Fail('işlem hatalı');
    await limit(db, 'mod:' + (str(a.p_client, 64) || ip), 600, 3600);
    await db
      .prepare('INSERT INTO mod_log (at, client, platform, action, target, secs, ok, source, mod_twitch, mod_kick) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(now(), str(a.p_client, 64), platform, action, low(a.p_target, 40) || '?', a.p_secs == null ? null : Number(a.p_secs) || null,
        a.p_ok === false ? 0 : 1, str(a.p_source, 20) || null, low(a.p_mod_twitch) || null, low(a.p_mod_kick) || null)
      .run();
    return null;
  },
  async target_record(db, a) {
    const tg = low(a.p_target, 40);
    if (!tg) return { timeouts: 0, bans: 0 };
    const r = await db
      .prepare("SELECT SUM(action = 'timeout') AS timeouts, SUM(action = 'ban') AS bans FROM mod_log WHERE target = ? AND ok = 1")
      .bind(tg)
      .first();
    return { timeouts: Number(r?.timeouts) || 0, bans: Number(r?.bans) || 0 };
  },
  async log_error(db, a, env, ip) {
    await limit(db, 'err:' + (str(a.p_client, 64) || ip), 120, 3600);
    await db
      .prepare('INSERT INTO errors (at, client, platform, version, account, kind, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(now(), str(a.p_client, 64), str(a.p_platform, 40), str(a.p_version, 20), str(a.p_account, 100), str(a.p_kind, 40), str(a.p_detail, 500))
      .run();
    if (Math.random() < 0.05) await db.prepare('DELETE FROM errors WHERE id NOT IN (SELECT id FROM errors ORDER BY id DESC LIMIT 1000)').run();
    return null;
  },
  async my_roles(db, a) {
    return rolesOf(db, a);
  },
  async my_pro(db, a) {
    const t = now();
    const { results } = await db
      .prepare('SELECT until FROM pro_users WHERE ((platform = ? AND username = ?) OR (platform = ? AND username = ?)) AND (until IS NULL OR until > ?)')
      .bind('twitch', low(a.p_twitch), 'kick', low(a.p_kick), t)
      .all();
    const cfg = await db.prepare('SELECT open FROM pro_config WHERE id = 1').first();
    const dates = results.map((x) => x.until).filter(Boolean).sort();
    return {
      open: cfg ? !!cfg.open : true,
      pro: results.length > 0,
      forever: results.some((x) => !x.until),
      until: dates.length ? dates[dates.length - 1] : null,
    };
  },

  // ---- Yetkili (Twitch / Kick adına verilen yetkiler) ----
  async role_reports(db, a) {
    await needRole(db, a, 'reports');
    return (await db.prepare(`SELECT ${REPORT_COLS} FROM reports ORDER BY id DESC LIMIT 300`).all()).results;
  },
  async role_set_status(db, a) {
    await needRole(db, a, 'reports');
    return changeStatus(db, a);
  },
  async role_mod_log(db, a) {
    await needRole(db, a, 'modlog');
    return fixMod((await db.prepare(`SELECT ${MOD_COLS} FROM mod_log ORDER BY id DESC LIMIT 500`).all()).results);
  },

  // ---- Yönetici ----
  async is_admin(db, a, env, ip) {
    return adminCheck(db, env, a, ip);
  },
  async get_reports(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    return (await db.prepare(`SELECT ${REPORT_COLS} FROM reports ORDER BY id DESC LIMIT 500`).all()).results;
  },
  async set_report_status(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    return changeStatus(db, a);
  },
  async delete_report(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const id = Number(a.p_id);
    const r = await db.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first();
    if (!r) return null;
    await db.batch([
      db.prepare('DELETE FROM reports WHERE id = ?').bind(id),
      db.prepare('INSERT INTO report_log (at, kind, report_id, contact, message) VALUES (?, ?, ?, ?, ?)').bind(now(), 'silindi', id, r.contact, r.message),
    ]);
    return null;
  },
  async get_log(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    return (await db.prepare('SELECT id, at, kind, contact, message, note FROM report_log ORDER BY id DESC LIMIT 300').all()).results;
  },
  async get_mod_log(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    return fixMod((await db.prepare(`SELECT ${MOD_COLS} FROM mod_log ORDER BY id DESC LIMIT 1000`).all()).results);
  },
  async list_roles(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const { results } = await db.prepare('SELECT * FROM roles ORDER BY platform, username').all();
    return results.map((x) => ({
      platform: x.platform,
      username: x.username,
      can_modlog: !!x.can_modlog,
      can_reports: !!x.can_reports,
      can_stats: !!x.can_stats,
      can_stream: !!x.can_stream,
    }));
  },
  async set_role(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const p = str(a.p_platform, 10);
    const u = low(a.p_username, 30);
    if (!PLATFORMS.includes(p) || !NAME_RE.test(u)) throw new Fail('kullanıcı adı hatalı');
    const r = [bool(a.p_modlog), bool(a.p_reports), bool(a.p_stats), bool(a.p_stream)];
    if (!r.some(Boolean)) {
      await db.prepare('DELETE FROM roles WHERE platform = ? AND username = ?').bind(p, u).run();
      return null;
    }
    await db
      .prepare('INSERT OR REPLACE INTO roles (platform, username, can_modlog, can_reports, can_stats, can_stream) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(p, u, ...r.map(Number))
      .run();
    return null;
  },
  async get_errors(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    return (await db.prepare('SELECT id, at, kind, detail, account, platform, version FROM errors ORDER BY id DESC LIMIT 300').all()).results;
  },
  async clear_errors(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await db.prepare('DELETE FROM errors').run();
    return null;
  },
  async set_announcement(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const text = str(a.p_text, 500).trim();
    await db.prepare('UPDATE app_config SET announcement = ?, announcement_at = ? WHERE id = 1').bind(text, text ? now() : null).run();
    return null;
  },
  async set_maintenance(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const on = bool(a.p_on);
    await db
      .prepare('UPDATE app_config SET maintenance = ?, message = ?, eta = ? WHERE id = 1')
      .bind(on ? 1 : 0, on ? str(a.p_message, 500) : '', on ? str(a.p_eta, 100) : '')
      .run();
    return null;
  },
  async list_pro(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const cfg = await db.prepare('SELECT open FROM pro_config WHERE id = 1').first();
    const { results } = await db
      .prepare('SELECT platform, username, until, note, source, added_at FROM pro_users ORDER BY until IS NOT NULL, until, username')
      .all();
    return { open: cfg ? !!cfg.open : true, users: results };
  },
  async set_pro(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const p = str(a.p_platform, 10);
    const u = low(a.p_username, 30);
    if (!PLATFORMS.includes(p) || !NAME_RE.test(u)) throw new Fail('kullanıcı adı hatalı');
    const months = Math.max(0, Math.floor(Number(a.p_months) || 0));
    const cur = await db.prepare('SELECT until, note FROM pro_users WHERE platform = ? AND username = ?').bind(p, u).first();
    let until = null;
    if (months > 0) {
      const base = new Date(Math.max(Date.now(), cur?.until ? Date.parse(cur.until) : 0));
      base.setUTCMonth(base.getUTCMonth() + months);
      until = base.toISOString();
    }
    const note = str(a.p_note, 200).trim() || cur?.note || null;
    await db
      .prepare('INSERT OR REPLACE INTO pro_users (platform, username, until, note, source, added_at) VALUES (?, ?, ?, ?, ?, COALESCE((SELECT added_at FROM pro_users WHERE platform = ? AND username = ?), ?))')
      .bind(p, u, until, note, 'elle', p, u, now())
      .run();
    return null;
  },
  async remove_pro(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await db.prepare('DELETE FROM pro_users WHERE platform = ? AND username = ?').bind(str(a.p_platform, 10), low(a.p_username, 30)).run();
    return null;
  },
  async set_pro_open(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await db.prepare('UPDATE pro_config SET open = ? WHERE id = 1').bind(a.p_open === false ? 0 : 1).run();
    return null;
  },

  // ---- Site: herkese açık durum (bakım + vitrin) ----
  async site_status(db) {
    const c = await db.prepare('SELECT maintenance, message FROM site_config WHERE id = 1').first();
    const { results } = await db.prepare(`SELECT ${STREAMER_COLS} FROM site_streamers WHERE aktif = 1 ORDER BY sira, id`).all();
    const imgs = (await db.prepare('SELECT key, updated_at FROM site_images').all()).results;
    return {
      maintenance: !!c?.maintenance,
      message: c?.message || '',
      eta: c?.maintenance ? (await kvGet(db, 'site_eta')) || '' : '',
      sezon: (await kvGet(db, 'sezon')) || '',
      metinler: await metinler(db),
      streamers: results.map((x) => ({ id: x.id, ad: x.ad, isim: x.isim, twitch: x.twitch, kick: x.kick, foto: x.foto })),
      images: Object.fromEntries(imgs.map((x) => [x.key, x.updated_at])),
      stores: await storesOf(db),
      video: await kvGet(db, 'video'),
      faq: (await db.prepare('SELECT id, soru, cevap, soru_en, cevap_en FROM site_faq WHERE gizli = 0 ORDER BY sira, id').all()).results,
    };
  },
  // ---- Site: kontrol paneli (yönetici) ----
  async site_admin_list(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const c = await db.prepare('SELECT maintenance, message FROM site_config WHERE id = 1').first();
    const { results } = await db.prepare(`SELECT ${STREAMER_COLS} FROM site_streamers ORDER BY sira, id`).all();
    const unread = await db.prepare('SELECT COUNT(*) AS n FROM site_messages WHERE okundu = 0').first();
    const news = (await db.prepare(`SELECT ${NEWS_COLS} FROM site_news ORDER BY at DESC, id DESC`).all()).results;
    const faq = (await db.prepare('SELECT id, sira, soru, cevap, soru_en, cevap_en, gizli FROM site_faq ORDER BY sira, id').all()).results;
    return { maintenance: !!c?.maintenance, message: c?.message || '', eta: (await kvGet(db, 'site_eta')) || '', sezon: (await kvGet(db, 'sezon')) || '', streamers: results.map(fixStreamer), stores: await storesOf(db), news, unread: unread?.n || 0, faq };
  },
  // Özel gün teması (yılbaşı karı, süsler…): panelden açılıp kapanır
  async site_set_sezon(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const v = str(a.p_sezon, 20);
    if (v && !SEZONLAR.includes(v)) throw new Fail('tema bulunamadı');
    await kvSet(db, 'sezon', v);
    return null;
  },
  async site_set_maintenance(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const eta = str(a.p_eta, 5);
    if (eta && !/^([01]\d|2[0-3]):[0-5]\d$/.test(eta)) throw new Fail('saat hatalı (örn: 22:30)');
    await db.prepare('UPDATE site_config SET maintenance = ?, message = ? WHERE id = 1').bind(bool(a.p_on) ? 1 : 0, str(a.p_message, 300)).run();
    await kvSet(db, 'site_eta', bool(a.p_on) ? eta : '');
    return null;
  },
  async site_save_streamer(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const ad = str(a.p_ad, 40).trim();
    const tw = low(a.p_twitch, 30);
    const kk = low(a.p_kick, 30).replace(/_/g, '-');
    if (!ad) throw new Fail('yayıncı adı boş');
    if ((tw && !SLUG_RE.test(tw)) || (kk && !SLUG_RE.test(kk))) throw new Fail('kanal adı hatalı');
    if (!tw && !kk) throw new Fail('Twitch ya da Kick kanalı gerekli');
    let foto = str(a.p_foto, 400000);
    let elle = 0;
    if (foto) {
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(foto) && !/^https:\/\/[^\s"'<>]+$/.test(foto)) throw new Fail('fotoğraf hatalı');
      elle = 1;
    } else {
      foto = (tw && (await twitchAvatar(tw))) || (kk && (await kickAvatar(kk))) || '';
    }
    const id = Number(a.p_id) || 0;
    const row = [ad, str(a.p_isim, 60).trim(), tw, kk, foto, elle, bool(a.p_aktif === undefined ? true : a.p_aktif) ? 1 : 0];
    if (id) {
      await db.prepare('UPDATE site_streamers SET ad = ?, isim = ?, twitch = ?, kick = ?, foto = ?, foto_elle = ?, aktif = ? WHERE id = ?').bind(...row, id).run();
    } else {
      const m = await db.prepare('SELECT COALESCE(MAX(sira), 0) + 1 AS n FROM site_streamers').first();
      await db.prepare('INSERT INTO site_streamers (ad, isim, twitch, kick, foto, foto_elle, aktif, sira) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(...row, m.n).run();
    }
    return null;
  },
  async site_delete_streamer(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await db.prepare('DELETE FROM site_streamers WHERE id = ?').bind(Number(a.p_id) || 0).run();
    return null;
  },
  async site_move_streamer(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const { results } = await db.prepare('SELECT id FROM site_streamers ORDER BY sira, id').all();
    const ids = results.map((x) => x.id);
    const i = ids.indexOf(Number(a.p_id));
    const j = i + (Number(a.p_dir) < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= ids.length) return null;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await db.batch(ids.map((id, k) => db.prepare('UPDATE site_streamers SET sira = ? WHERE id = ?').bind(k + 1, id)));
    return null;
  },
  async site_set_image(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const key = str(a.p_key, 20);
    if (!SITE_IMAGE_KEYS.includes(key)) throw new Fail('görsel adı hatalı');
    const data = str(a.p_data, 3000000);
    if (!data) {
      await db.prepare('DELETE FROM site_images WHERE key = ?').bind(key).run();
      return null;
    }
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) throw new Fail('görsel hatalı');
    await db.prepare('INSERT OR REPLACE INTO site_images (key, data, updated_at) VALUES (?, ?, ?)').bind(key, data, now()).run();
    return null;
  },
  // Site ziyareti / indirme sayacı (herkese açık; sadece sayı tutulur)
  async site_hit(db, a, env, ip) {
    const kind = str(a.p_kind, 20);
    if (!HIT_KINDS.includes(kind)) throw new Fail('tür hatalı');
    const who = (await sha256Hex('pl-hit:' + ip)).slice(0, 24); // IP saklanmaz, sadece özeti
    await limit(db, 'hit:' + who, 200, 3600);
    if (kind.startsWith('dl_')) {
      // Aynı kişi aynı dosyayı gün içinde tekrar indirirse (tarayıcı iki kere isterse vs.) bir kez sayılır
      const k = 'dl:' + kind + ':' + who, t = Math.floor(Date.now() / 1000);
      const row = await db.prepare('SELECT until FROM hits WHERE k = ?').bind(k).first();
      if (row && row.until >= t) return null;
      await db.prepare('INSERT OR REPLACE INTO hits (k, n, until) VALUES (?, 1, ?)').bind(k, t + 86400).run();
    }
    await bump(db, kind);
    // Yayıncıya özel QR: kimin QR'ıyla gelindiği (sadece kanal adı; okutan kişi hakkında bilgi yok)
    if (kind === 'qr') {
      const y = low(a.p_y, 30);
      if (y && /^[a-z0-9_-]{2,30}$/.test(y)) await bump(db, 'qry:' + y);
    }
    if (kind === 'view' && bool(a.p_new)) {
      await bump(db, 'visitor');
      const c = String(a.p_country || '').toUpperCase();
      if (/^[A-Z]{2}$/.test(c)) await bump(db, 'country:' + c);
    }
    return null;
  },
  async site_stats(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const since = new Date(Date.now() - 89 * 86400000).toISOString().slice(0, 10);
    const { results } = await db.prepare('SELECT day, kind, n FROM site_stats WHERE day >= ? ORDER BY day').bind(since).all();
    return results;
  },
  // ---- Mağaza durumu (uygulamalar mağazada yayınlanınca panelden açılır) ----
  async site_set_store(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await kvSet(db, 'store_ios', bool(a.p_ios) ? '1' : '0');
    await kvSet(db, 'store_android', bool(a.p_android) ? '1' : '0');
    if (a.p_apk !== undefined) await kvSet(db, 'store_apk', bool(a.p_apk) ? '1' : '0');
    if (a.p_exe !== undefined) await kvSet(db, 'store_exe', bool(a.p_exe) ? '1' : '0');
    if (a.p_ios_card !== undefined) await kvSet(db, 'card_ios', bool(a.p_ios_card) ? '1' : '0');
    if (a.p_play_card !== undefined) await kvSet(db, 'card_play', bool(a.p_play_card) ? '1' : '0');
    return null;
  },
  // Tanıtım videosu: YouTube linki verilir, sadece video kimliği saklanır ('' = kaldır)
  async site_set_video(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const u = str(a.p_url, 300).trim();
    let id = '';
    if (u) {
      const m = u.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([A-Za-z0-9_-]{11})/) || u.match(/^([A-Za-z0-9_-]{11})$/);
      if (!m) throw new Fail('YouTube linki anlaşılamadı');
      id = m[1];
    }
    await kvSet(db, 'video', id);
    await kvSet(db, 'video_meta', '');
    if (env.VID) await vidDrop(db, env, '');
    return id;
  },
  // Video dosyası yükleme: 1) başla  2) parçalar POST /video-up  3) bitir
  async site_video_begin(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    if (!env.VID) throw new Fail('video deposu yok');
    const size = Number(a.p_size) || 0, type = String(a.p_type || '').toLowerCase();
    if (!VID_TYPES.includes(type)) throw new Fail('bu video türü desteklenmiyor (mp4, mov ya da webm olmalı)');
    if (size < 1000) throw new Fail('video dosyası boş');
    if (size > VID_MAX) throw new Fail('video çok büyük (en fazla 200 MB)');
    const id = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    await kvSet(db, 'video_up', JSON.stringify({ id, size, type, cs: VID_CHUNK }));
    return { id, cs: VID_CHUNK };
  },
  async site_video_finish(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    let up = null;
    try { up = JSON.parse((await kvGet(db, 'video_up')) || 'null'); } catch {}
    if (!up || up.id !== a.p_id) throw new Fail('yükleme bulunamadı, baştan dene');
    const n = Math.ceil(up.size / up.cs);
    const r = await db.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(len), 0) AS t FROM site_video_parts WHERE vid = ?').bind(up.id).first();
    if (r.c !== n || r.t !== up.size) throw new Fail('video eksik yüklendi, baştan dene');
    await kvSet(db, 'video_meta', JSON.stringify({ ...up, n }));
    await kvSet(db, 'video', 'file:' + up.id);
    await kvSet(db, 'video_up', '');
    await vidDrop(db, env, up.id);
    return 'file:' + up.id;
  },
  async site_stores(db) {
    return storesOf(db);
  },
  // ---- Yenilikler ----
  async site_news(db) {
    return (await db.prepare(`SELECT id, at, surum, baslik, metin FROM site_news WHERE gizli = 0 ORDER BY at DESC, id DESC LIMIT 100`).all()).results;
  },
  async site_save_news(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const baslik = str(a.p_baslik, 120).trim();
    const metin = str(a.p_metin, 4000).trim();
    const at = /^\d{4}-\d{2}-\d{2}$/.test(String(a.p_at || '')) ? String(a.p_at) : now().slice(0, 10);
    if (!baslik) throw new Fail('başlık boş');
    const row = [at, str(a.p_surum, 20).trim(), baslik, metin, bool(a.p_gizli) ? 1 : 0];
    const id = Number(a.p_id) || 0;
    if (id) await db.prepare('UPDATE site_news SET at = ?, surum = ?, baslik = ?, metin = ?, gizli = ? WHERE id = ?').bind(...row, id).run();
    else await db.prepare('INSERT INTO site_news (at, surum, baslik, metin, gizli) VALUES (?, ?, ?, ?, ?)').bind(...row).run();
    return null;
  },
  async site_delete_news(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await db.prepare('DELETE FROM site_news WHERE id = ?').bind(Number(a.p_id) || 0).run();
    return null;
  },
  // ---- İletişim formu (herkese açık; kişi başı saatte 3, toplamda günde 300 mesaj) ----
  async site_contact(db, a, env, ip, ctx) {
    if (str(a.p_web, 200)) return null; // bot tuzağı: gizli alan doluysa sessizce yok say
    if (a.p_t !== undefined && Number(a.p_t) < 2500) return null; // insan bu kadar hızlı yazamaz
    const mesaj = str(a.p_mesaj, 2000).trim();
    if (mesaj.length < 5) throw new Fail('mesaj çok kısa');
    const konu = KONULAR.includes(a.p_konu) ? a.p_konu : 'diger';
    const who = (await sha256Hex('pl-msg:' + ip)).slice(0, 24);
    await limit(db, 'msg:' + who, 3, 3600);
    await limit(db, 'msg:all', 300, 86400);
    await db.prepare('INSERT INTO site_messages (at, ad, iletisim, konu, mesaj) VALUES (?, ?, ?, ?, ?)')
      .bind(now(), str(a.p_ad, 60).trim(), str(a.p_iletisim, 120).trim(), konu, mesaj).run();
    await db.prepare('DELETE FROM site_messages WHERE id NOT IN (SELECT id FROM site_messages ORDER BY id DESC LIMIT 2000)').run();
    await notifyOwner(env, ctx, '✉️ Siteden yeni mesaj (' + konu + '): ' + (str(a.p_ad, 60).trim() || 'İsimsiz'),
      'Siteden yeni bir mesaj geldi.\n\nAd: ' + (str(a.p_ad, 60).trim() || '-') + '\nE-posta: ' + (str(a.p_iletisim, 120).trim() || '-') + '\nKonu: ' + konu + '\n\n' + mesaj +
      '\n\nPanelden cevapla: https://pengulive.com/panel/');
    return null;
  },
  async site_messages(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    return (await db.prepare(`SELECT m.id, m.at, m.ad, m.iletisim, m.konu, m.mesaj, m.okundu,
      (SELECT metin FROM site_replies WHERE msg_id = m.id ORDER BY id DESC LIMIT 1) AS cevap,
      (SELECT at FROM site_replies WHERE msg_id = m.id ORDER BY id DESC LIMIT 1) AS cevap_at
      FROM site_messages m ORDER BY m.id DESC LIMIT 300`).all()).results;
  },
  // Mesaja cevap: pengulive.destek@gmail.com adresinden mail olarak gider, cevap panelde saklanır
  async site_message_reply(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const m = await db.prepare('SELECT id, ad, iletisim, mesaj FROM site_messages WHERE id = ?').bind(Number(a.p_id) || 0).first();
    if (!m) throw new Fail('mesaj bulunamadı');
    const metin = str(a.p_metin, 5000).trim();
    if (metin.length < 2) throw new Fail('cevap boş');
    const to = String(m.iletisim || '').trim();
    if (!MAIL_RE.test(to)) throw new Fail('bu mesajda e-posta adresi yok');
    if (await db.prepare('SELECT 1 FROM site_replies WHERE msg_id = ?').bind(m.id).first()) throw new Fail('bu mesaja zaten cevap verildi');
    const alinti = String(m.mesaj).split('\n').map((l) => '> ' + l).join('\n');
    await sendMail(env, to, 'PenguLive · mesajına cevap', metin + '\n\n--\nPenguLive Destek\nhttps://pengulive.com\n\nSenin mesajın:\n' + alinti);
    await db.batch([
      db.prepare('INSERT INTO site_replies (msg_id, at, metin) VALUES (?, ?, ?)').bind(m.id, now(), metin),
      db.prepare('UPDATE site_messages SET okundu = 1 WHERE id = ?').bind(m.id),
    ]);
    return null;
  },
  async site_message_set(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await db.prepare('UPDATE site_messages SET okundu = ? WHERE id = ?').bind(bool(a.p_okundu) ? 1 : 0, Number(a.p_id) || 0).run();
    return null;
  },
  async site_message_delete(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await db.batch([db.prepare('DELETE FROM site_messages WHERE id = ?').bind(Number(a.p_id) || 0), db.prepare('DELETE FROM site_replies WHERE msg_id = ?').bind(Number(a.p_id) || 0)]);
    return null;
  },
  // ---- Vitrin: şu an yayında olanlar (90 saniye önbellekli) ----
  async site_live(db, a, env) {
    const t = Math.floor(Date.now() / 1000);
    try {
      const c = JSON.parse((await kvGet(db, 'live')) || 'null');
      if (c && c.t > t - 90) return c.d;
    } catch {}
    const { results } = await db.prepare('SELECT id, twitch, kick FROM site_streamers WHERE aktif = 1').all();
    const tw = await twitchLive(results.map((x) => x.twitch).filter(Boolean));
    const kk = await kickLiveMany(db, env, results.map((x) => x.kick).filter(Boolean));
    const d = {};
    for (const x of results) {
      const v = { twitch: x.twitch && tw[x.twitch] !== undefined ? tw[x.twitch] : null, kick: !x.kick ? null : kk ? (kk[x.kick] !== undefined ? kk[x.kick] : null) : await kickLive(x.kick) };
      if (v.twitch !== null || v.kick !== null) d[x.id] = v;
    }
    await kvSet(db, 'live', JSON.stringify({ t, d }));
    return d;
  },
  // Bildirim mailini dener (yönetici)
  async site_notify_test(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await notifyOwner(env, null, '🔔 PenguLive bildirim denemesi', 'Bu bir deneme bildirimidir. Yeni iş birliği başvurusu ya da siteden mesaj gelince böyle bir mail alacaksın.\n\nPanel: https://pengulive.com/panel/');
    return env.NOTIFY ? 'bildirim@pengulive.com ile gönderildi' : 'Gmail ile gönderildi';
  },
  // Mail ayarını dener: pengulive.destek@gmail.com'a kendine bir deneme maili gönderir
  async site_mail_test(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await sendMail(env, MAIL_FROM, 'PenguLive · mail denemesi', 'Bu bir deneme mailidir. Panelden mesajlara cevap gönderme çalışıyor ✓\n\nhttps://pengulive.com/panel');
    return 'ok';
  },
  async site_stats_reset(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await db.prepare('DELETE FROM site_stats').run();
    return null;
  },
  // ---- Sık sorulanlar (panelden) ----
  async site_save_faq(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const soru = str(a.p_soru, 200).trim(), cevap = str(a.p_cevap, 2000).trim();
    if (!soru || !cevap) throw new Fail('soru ve cevap boş olamaz');
    const row = [soru, cevap, str(a.p_soru_en, 200).trim(), str(a.p_cevap_en, 2000).trim(), bool(a.p_gizli) ? 1 : 0];
    const id = Number(a.p_id) || 0;
    if (id) await db.prepare('UPDATE site_faq SET soru = ?, cevap = ?, soru_en = ?, cevap_en = ?, gizli = ? WHERE id = ?').bind(...row, id).run();
    else {
      const m = await db.prepare('SELECT COALESCE(MAX(sira), 0) + 1 AS n FROM site_faq').first();
      await db.prepare('INSERT INTO site_faq (soru, cevap, soru_en, cevap_en, gizli, sira) VALUES (?, ?, ?, ?, ?, ?)').bind(...row, m.n).run();
    }
    return null;
  },
  async site_delete_faq(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await db.prepare('DELETE FROM site_faq WHERE id = ?').bind(Number(a.p_id) || 0).run();
    return null;
  },
  async site_move_faq(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const ids = (await db.prepare('SELECT id FROM site_faq ORDER BY sira, id').all()).results.map((x) => x.id);
    const i = ids.indexOf(Number(a.p_id)), j = i + (Number(a.p_dir) < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= ids.length) return null;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await db.batch(ids.map((id, k) => db.prepare('UPDATE site_faq SET sira = ? WHERE id = ?').bind(k + 1, id)));
    return null;
  },
  // ---- 🔗 Resmi hesap bağlantısı (uygulama) ----
  // Yeni bir bağlantı numarası (telefonda saklanır; Kick / Twitch anahtarı değildir)
  async baglan_oturum() {
    return { c: oauthTok(32) };
  },
  async kick_durum(db, a) {
    if (!CIHAZ_RE.test(String(a.p_c || ''))) return { bagli: false };
    const row = await db.prepare("SELECT ad, slug FROM oauth_link WHERE cihaz = ? AND platform = 'kick'").bind(a.p_c).first();
    return row ? { bagli: true, ad: row.ad, slug: row.slug } : { bagli: false };
  },
  async kick_bilgi(db, a, env) {
    const j = await kickApi(db, env, a.p_c, '/channels');
    const c = (j && j.data && j.data[0]) || {};
    return { title: String(c.stream_title || ''), cat: c.category && c.category.id ? { id: c.category.id, name: c.category.name || '' } : null, ch: String(c.slug || '').toLowerCase() };
  },
  async kick_kaydet(db, a, env) {
    const body = { stream_title: String(a.p_title || '').slice(0, 140) };
    const cat = Number(a.p_cat);
    if (Number.isInteger(cat) && cat > 0) body.category_id = cat;
    await kickApi(db, env, a.p_c, '/channels', { method: 'PATCH', body: JSON.stringify(body) });
    return true;
  },
  async kick_cikis(db, a, env) {
    if (!CIHAZ_RE.test(String(a.p_c || ''))) return true;
    const row = await db.prepare("SELECT access, refresh FROM oauth_link WHERE cihaz = ? AND platform = 'kick'").bind(a.p_c).first();
    await db.prepare("DELETE FROM oauth_link WHERE cihaz = ? AND platform = 'kick'").bind(a.p_c).run();
    if (row && env.KICK_CLIENT_ID) {
      const tok = (await unseal(env, row.refresh)) || (await unseal(env, row.access));
      if (tok) {
        try {
          await fetch('https://id.kick.com/oauth/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', Authorization: 'Basic ' + btoa(env.KICK_CLIENT_ID + ':' + env.KICK_CLIENT_SECRET) }, body: new URLSearchParams({ token: tok }).toString() });
        } catch {}
      }
    }
    return true;
  },
  // Kategori arama (resmi API)
  async kick_ara(db, a, env) {
    const q = String(a.p_q || '').trim().slice(0, 50);
    if (q.length < 2) return [];
    const tok = await kickToken(db, env);
    if (!tok) throw new Fail('Kick şu an cevap vermiyor', 503);
    const r = await fetch(KICK_API + '/categories?q=' + encodeURIComponent(q), { headers: { Authorization: 'Bearer ' + tok, Accept: 'application/json' } });
    if (!r.ok) throw new Fail('Kick kabul etmedi (' + r.status + ')', 400);
    const j = await r.json().catch(() => ({}));
    return ((j && j.data) || []).slice(0, 8).map((c) => ({ id: c.id, name: String(c.name || '') }));
  },
  async tw_ara(db, a, env) {
    const q = String(a.p_q || '').trim().slice(0, 50);
    if (q.length < 2) return [];
    const j = await twApi(db, env, a.p_c, '/search/categories?first=8&query=' + encodeURIComponent(q));
    return ((j && j.data) || []).map((c) => ({ id: String(c.id), name: String(c.name || '') }));
  },
  async tw_durum(db, a) {
    if (!CIHAZ_RE.test(String(a.p_c || ''))) return { bagli: false };
    const row = await db.prepare("SELECT ad, slug FROM oauth_link WHERE cihaz = ? AND platform = 'twitch'").bind(a.p_c).first();
    return row ? { bagli: true, ad: row.ad, slug: row.slug } : { bagli: false };
  },
  async tw_bilgi(db, a, env) {
    const j = await twApi(db, env, a.p_c, '/channels?broadcaster_id={uid}');
    const c = (j && j.data && j.data[0]) || {};
    return { title: String(c.title || ''), cat: c.game_id ? { id: String(c.game_id), name: c.game_name || '' } : null, ch: String(c.broadcaster_login || '').toLowerCase() };
  },
  async tw_kaydet(db, a, env) {
    const body = { title: String(a.p_title || '').slice(0, 140) };
    const cat = String(a.p_cat || '');
    if (/^\d{1,12}$/.test(cat)) body.game_id = cat;
    await twApi(db, env, a.p_c, '/channels?broadcaster_id={uid}', { method: 'PATCH', body: JSON.stringify(body) });
    return true;
  },
  async tw_cikis(db, a, env) {
    if (!CIHAZ_RE.test(String(a.p_c || ''))) return true;
    const row = await db.prepare("SELECT access FROM oauth_link WHERE cihaz = ? AND platform = 'twitch'").bind(a.p_c).first();
    await db.prepare("DELETE FROM oauth_link WHERE cihaz = ? AND platform = 'twitch'").bind(a.p_c).run();
    const tok = row ? await unseal(env, row.access) : '';
    if (tok && env.TWITCH_CLIENT_ID) {
      try { await fetch('https://id.twitch.tv/oauth2/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.TWITCH_CLIENT_ID, token: tok }).toString() }); } catch {}
    }
    return true;
  },
  // 🎛️ Yayın telefonu: durumunu bildirir, bekleyen komutları alır (komutlar alınınca silinir)
  async kumanda_yayinda(db, a) {
    const ids = await kimlikler(db, a.p_c);
    if (!ids.length) return { cmds: [] };
    const t = Math.floor(Date.now() / 1000);
    const q = ids.map(() => '?').join(',');
    // Durum sadece değişince ya da birkaç saniyede bir gelir (veritabanı her 2 sn'de yazılmasın)
    if (a.p_state !== undefined) {
      let st = '';
      try { st = JSON.stringify(a.p_state || {}); } catch {}
      if (st.length > 8000) st = '{}';
      await db.batch(ids.map((k) => db.prepare('INSERT OR REPLACE INTO remote_state (kim, cihaz, state, at) VALUES (?, ?, ?, ?)').bind(k, a.p_c, st, t)));
    }
    const { results } = await db.prepare(`SELECT id, cmd FROM remote_cmd WHERE kim IN (${q}) AND at >= ? ORDER BY id`).bind(...ids, t - 30).all();
    const maxId = results.length ? results[results.length - 1].id : 0;
    await db.prepare(`DELETE FROM remote_cmd WHERE (kim IN (${q}) AND id <= ?) OR at < ?`).bind(...ids, maxId, t - 60).run();
    const cmds = [];
    for (const r of results) { try { cmds.push(JSON.parse(r.cmd)); } catch {} }
    return { cmds };
  },
  // 🔢 Eşleştirme kodu (yayın telefonu alır, 10 dk geçerli, tek kullanımlık)
  async kumanda_kod(db, a) {
    if (!CIHAZ_RE.test(String(a.p_c || ''))) throw new Fail('bağlantı yok', 400);
    const say = await db.prepare('SELECT COUNT(*) AS n FROM remote_pair WHERE yayin = ?').bind(a.p_c).first();
    if (say && say.n >= 2) throw new Fail('En fazla 2 kumanda bağlanabilir. Yeni kumanda için önce aşağıdan birini kaldır.', 400);
    const t = Math.floor(Date.now() / 1000);
    await db.prepare('DELETE FROM remote_code WHERE at < ? OR yayin = ?').bind(t - 600, a.p_c).run();
    let kod = '';
    for (let i = 0; i < 5 && !kod; i++) {
      const k = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
      if (!(await db.prepare('SELECT 1 FROM remote_code WHERE kod = ?').bind(k).first())) kod = k;
    }
    if (!kod) throw new Fail('kod alınamadı, tekrar dene', 503);
    await db.prepare('INSERT INTO remote_code (kod, yayin, at) VALUES (?, ?, ?)').bind(kod, a.p_c, t).run();
    return { kod, sure: 600 };
  },
  // Kumanda telefonu kodu girer → eşleşir (en fazla 5 deneme / 10 dk, kaba kuvvete karşı)
  async kumanda_eslestir(db, a, env, ip) {
    if (!CIHAZ_RE.test(String(a.p_c || ''))) throw new Fail('bağlantı yok', 400);
    const t = Math.floor(Date.now() / 1000);
    const dk = 'kmd_dene:' + a.p_c;
    let n = 0; try { const v = JSON.parse((await kvGet(db, dk)) || 'null'); if (v && v.at > t - 600) n = v.n; } catch {}
    if (n >= 5) throw new Fail('Çok fazla yanlış deneme. 10 dakika sonra tekrar dene.', 429);
    const kod = String(a.p_kod || '').replace(/\D/g, '');
    const row = /^\d{6}$/.test(kod) ? await db.prepare('SELECT yayin, at FROM remote_code WHERE kod = ?').bind(kod).first() : null;
    if (!row || row.at < t - 600) { await kvSet(db, dk, JSON.stringify({ n: n + 1, at: t })); throw new Fail('Kod yanlış ya da süresi dolmuş', 400); }
    if (row.yayin === a.p_c) throw new Fail('Bu kod bu telefona ait: kodu diğer telefona gir', 400);
    // Bir yayına en fazla 2 kumanda (bu telefon zaten bağlıysa sayılmaz)
    const say = await db.prepare('SELECT COUNT(*) AS n FROM remote_pair WHERE yayin = ? AND kumanda != ?').bind(row.yayin, a.p_c).first();
    if (say && say.n >= 2) throw new Fail('Bu yayına zaten 2 kumanda bağlı. Yayın telefonunda ⚙️ → Bağlı kumandalar\'dan birini kaldır, sonra tekrar dene.', 400);
    await db.prepare('DELETE FROM remote_code WHERE kod = ?').bind(kod).run();
    const ad = String(a.p_ad || '').trim().slice(0, 30) || 'Kumanda';
    await db.prepare('INSERT OR REPLACE INTO remote_pair (kumanda, yayin, ad, at) VALUES (?, ?, ?, ?)').bind(a.p_c, row.yayin, ad, t).run();
    return true;
  },
  // Yayın telefonu: eşleşen kumandalar ve silme
  async kumanda_eslesmeler(db, a) {
    if (!CIHAZ_RE.test(String(a.p_c || ''))) return [];
    const { results } = await db.prepare('SELECT rowid AS id, ad, at FROM remote_pair WHERE yayin = ? ORDER BY at').bind(a.p_c).all();
    return results;
  },
  async kumanda_eslesme_sil(db, a) {
    if (!CIHAZ_RE.test(String(a.p_c || ''))) return true;
    await db.prepare('DELETE FROM remote_pair WHERE yayin = ? AND rowid = ?').bind(a.p_c, Number(a.p_id) || 0).run();
    return true;
  },
  // Kumanda telefonu: eşleşmeden çık
  async kumanda_ayril(db, a) {
    if (!CIHAZ_RE.test(String(a.p_c || ''))) return true;
    await db.prepare('DELETE FROM remote_pair WHERE kumanda = ?').bind(a.p_c).run();
    return true;
  },
  // Yayın ekranı kapanınca: kumandada "yayın ekranı kapalı" görünsün
  async kumanda_kapat(db, a) {
    if (!CIHAZ_RE.test(String(a.p_c || ''))) return true;
    await db.prepare('DELETE FROM remote_state WHERE cihaz = ?').bind(a.p_c).run();
    return true;
  },
  // 🎛️ Kumanda telefonu: aynı hesaba bağlı yayın telefonunun durumu (son 15 sn içinde haber verdiyse açık)
  async kumanda_durum(db, a) {
    const ids = await kimlikler(db, a.p_c, true);
    if (!ids.length) return { bagli: false };
    const es = await db.prepare('SELECT COUNT(*) AS n FROM remote_pair WHERE kumanda = ?').bind(a.p_c).first();
    const q = ids.map(() => '?').join(',');
    const row = await db.prepare(`SELECT state, at, cihaz FROM remote_state WHERE kim IN (${q}) AND cihaz != ? ORDER BY at DESC LIMIT 1`).bind(...ids, a.p_c).first();
    const t = Math.floor(Date.now() / 1000);
    if (!row || row.at < t - 15) return { bagli: true, acik: false, eslesme: !!(es && es.n) };
    let state = {};
    try { state = JSON.parse(row.state || '{}'); } catch {}
    return { bagli: true, acik: true, state, once: t - row.at, eslesme: !!(es && es.n) };
  },
  async kumanda_komut(db, a) {
    const ids = await kimlikler(db, a.p_c, true);
    if (!ids.length) throw new Fail('bağlantı yok', 400);
    const c = a.p_cmd && typeof a.p_cmd === 'object' ? a.p_cmd : null;
    if (!c || !KUMANDA_CMD.test(String(c.t || ''))) throw new Fail('komut hatalı', 400);
    const cmd = JSON.stringify(c);
    if (cmd.length > 1000) throw new Fail('komut çok büyük', 400);
    const t = Math.floor(Date.now() / 1000);
    const q = ids.map(() => '?').join(',');
    const on = await db.prepare(`SELECT kim FROM remote_state WHERE kim IN (${q}) AND cihaz != ? AND at >= ?`).bind(...ids, a.p_c, t - 15).all();
    if (!on.results.length) throw new Fail('Yayın telefonunda yayın ekranı açık değil', 400);
    const n = await db.prepare('SELECT COUNT(*) AS n FROM remote_cmd WHERE kim = ?').bind(on.results[0].kim).first();
    if (n && n.n > 30) throw new Fail('çok fazla komut, biraz bekle', 429);
    await db.prepare('INSERT INTO remote_cmd (kim, cmd, at) VALUES (?, ?, ?)').bind(on.results[0].kim, cmd, t).run();
    return true;
  },
  // Yönetici: Kick resmi API bağlantısını dener
  async site_kick_check(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    if (!env.KICK_CLIENT_ID || !env.KICK_CLIENT_SECRET) return { anahtar: false };
    await kvSet(db, 'kick_tok', '');
    const tok = await kickToken(db, env);
    const { results } = await db.prepare("SELECT kick FROM site_streamers WHERE aktif = 1 AND kick != ''").all();
    const live = tok ? await kickLiveMany(db, env, results.map((x) => x.kick)) : null;
    await kvSet(db, 'live', '');
    return { anahtar: true, token: !!tok, kanallar: results.map((x) => x.kick), canli: live };
  },
  // ---- Sistem durumu (herkese açık; 60 saniye önbellekli) ----
  async site_health(db, a, env) {
    const t = Math.floor(Date.now() / 1000);
    try {
      const c = JSON.parse((await kvGet(db, 'health')) || 'null');
      if (c && c.t > t - 60) return c;
    } catch {}
    const timed = (p, ms = 8000) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
    const [twitch, kick, dl] = await Promise.all([
      // Twitch: resmi durum sayfası (none = sorun yok)
      timed(fetch('https://status.twitch.com/api/v2/status.json').then((r) => (r.ok ? r.json() : null)).then((j) => (j && j.status ? (j.status.indicator === 'none' ? 'ok' : j.status.indicator === 'minor' ? 'slow' : 'down') : 'unknown')).catch(() => 'unknown')),
      // Kick: kanal bilgisi cevap veriyor mu (Kick bot korumasıyla engellerse "bilinmiyor")
      timed(fetch('https://kick.com/api/v2/channels/kick', { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' } }).then((r) => (r.ok ? 'ok' : r.status >= 500 ? 'down' : 'unknown')).catch(() => 'unknown')),
      // İndirme dosyaları
      timed(fetch('https://github.com/pengulivedestek-cmd/PenguChat/releases/latest/download/latest.yml', { method: 'HEAD', redirect: 'follow' }).then((r) => (r.ok ? 'ok' : 'down')).catch(() => 'down'), 12000),
    ]);
    const out = { t, server: 'ok', twitch: twitch || 'unknown', kick: kick || 'unknown', downloads: dl || 'unknown' };
    await kvSet(db, 'health', JSON.stringify(out));
    return out;
  },
  // ---- Yayıncı kiti: Twitch / Kick profil fotoğrafı (herkese açık; 1 gün önbellekli) ----
  async site_avatar(db, a, env, ip) {
    const tw = low(a.p_twitch, 30), kk = low(a.p_kick, 30);
    if ((tw && !SLUG_RE.test(tw)) || (kk && !SLUG_RE.test(kk)) || (!tw && !kk)) throw new Fail('kanal adı hatalı');
    const key = 'av:' + (tw ? 't:' + tw : 'k:' + kk), t = Math.floor(Date.now() / 1000);
    try {
      const c = JSON.parse((await kvGet(db, key)) || 'null');
      if (c && c.t > t - 86400) return c.u;
    } catch {}
    await limit(db, 'av:' + (await sha256Hex('pl-av:' + ip)).slice(0, 24), 30, 3600);
    const u = (tw && (await twitchAvatar(tw))) || (kk && (await kickAvatar(kk))) || '';
    await kvSet(db, key, JSON.stringify({ t, u }));
    return u;
  },
  // ---- 🤝 Yayıncı iş birliği ----
  async collab_list(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const list = (await db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM collab_mails m WHERE m.collab_id = c.id AND m.sablon != 'gelen') AS mail_sayi,
      (SELECT metin FROM collab_mails m WHERE m.collab_id = c.id AND m.sablon = 'gelen' ORDER BY m.id DESC LIMIT 1) AS cevap,
      (SELECT at FROM collab_mails m WHERE m.collab_id = c.id AND m.sablon = 'gelen' ORDER BY m.id DESC LIMIT 1) AS cevap_at,
      (SELECT konu FROM collab_mails m WHERE m.collab_id = c.id AND m.sablon = 'gelen' ORDER BY m.id DESC LIMIT 1) AS cevap_konu FROM collab c ORDER BY c.id DESC LIMIT 500`).all()).results;
    const tpl = (await db.prepare('SELECT id, sira, ad, konu, metin FROM mail_templates ORDER BY sira, id').all()).results;
    const day = now().slice(0, 10);
    const today = await db.prepare("SELECT COUNT(*) AS n FROM collab_mails WHERE substr(at, 1, 10) = ? AND sablon != 'gelen'").bind(day).first();
    return { list, tpl, bugun: today?.n || 0, sinir: COLLAB_DAY };
  },
  // Yayıncının QR sayısı (rapor şablonu için): son 30 gün ve bu ay
  async collab_stats(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const ks = [low(a.p_twitch, 30), low(a.p_kick, 30)].filter((x) => x && SLUG_RE.test(x)).map((x) => 'qry:' + x);
    if (!ks.length) return { ay: 0, otuz: 0 };
    const ph = ks.map(() => '?').join(',');
    const month = now().slice(0, 7), since = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
    const ay = await db.prepare(`SELECT COALESCE(SUM(n), 0) AS n FROM site_stats WHERE kind IN (${ph}) AND substr(day, 1, 7) = ?`).bind(...ks, month).first();
    const ot = await db.prepare(`SELECT COALESCE(SUM(n), 0) AS n FROM site_stats WHERE kind IN (${ph}) AND day >= ?`).bind(...ks, since).first();
    return { ay: ay?.n || 0, otuz: ot?.n || 0 };
  },
  // Mail gönder (şablondan doldurulmuş hali gelir). Kişi listede yoksa eklenir.
  async collab_send(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const mail = str(a.p_mail, 120).trim().toLowerCase();
    if (!MAIL_RE.test(mail)) throw new Fail('e-posta adresi hatalı');
    const konu = str(a.p_konu, 160).trim(), metin = str(a.p_metin, 8000).trim();
    if (!konu || metin.length < 10) throw new Fail('konu ya da mail metni boş');
    if (/\{[a-z_]+\}/.test(konu + metin)) throw new Fail('doldurulmamış boşluk var: ' + (konu + metin).match(/\{[a-z_]+\}/)[0]);
    const today = await db.prepare("SELECT COUNT(*) AS n FROM collab_mails WHERE substr(at, 1, 10) = ? AND sablon != 'gelen'").bind(now().slice(0, 10)).first();
    if ((today?.n || 0) >= COLLAB_DAY) throw new Fail('bugünlük mail sınırı doldu (' + COLLAB_DAY + '), yarın tekrar dene');
    let c = Number(a.p_id) ? await db.prepare('SELECT * FROM collab WHERE id = ?').bind(Number(a.p_id)).first() : await db.prepare('SELECT * FROM collab WHERE mail = ?').bind(mail).first();
    if (c && c.durum === 'istemiyor') throw new Fail('bu kişi mail almak istemediğini söyledi');
    const davet = /davet/i.test(str(a.p_sablon, 60));
    if (c && davet && c.durum === 'davet' && c.son_mail && Date.now() - Date.parse(c.son_mail) < 30 * 86400000) throw new Fail('bu kişiye son 30 gün içinde davet gitti; "Takip" şablonunu kullan');
    const t = now();
    if (!c) {
      const r = await db.prepare('INSERT INTO collab (at, ad, twitch, kick, mail, durum, kaynak) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(t, str(a.p_ad, 60).trim() || mail, low(a.p_twitch, 30), low(a.p_kick, 30).replace(/_/g, '-'), mail, davet ? 'davet' : 'yeni', 'davet').run();
      c = { id: r.meta?.last_row_id || (await db.prepare('SELECT id FROM collab WHERE mail = ?').bind(mail).first()).id, durum: davet ? 'davet' : 'yeni' };
    }
    const alt = '\n\n--\nPenguLive · https://pengulive.com';
    // Gelen cevaba yanıt: yayıncının mail kutusunda aynı konuşmanın altına düşer
    const mid = a.p_cevap ? await kvGet(db, 'mid:' + c.id) : '';
    await sendMail(env, mail, konu, metin + alt, mid ? [`In-Reply-To: ${mid}`, `References: ${mid}`] : []);
    await db.batch([
      db.prepare('INSERT INTO collab_mails (collab_id, at, sablon, konu, metin) VALUES (?, ?, ?, ?, ?)').bind(c.id, t, str(a.p_sablon, 60), konu, metin),
      db.prepare("UPDATE collab SET son_mail = ?, mail = ?, durum = CASE WHEN durum IN ('yeni', 'basvuru') AND ? = 1 THEN 'davet' ELSE durum END WHERE id = ?").bind(t, mail, davet ? 1 : 0, c.id),
    ]);
    return c.id;
  },
  async collab_set(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const durum = str(a.p_durum, 20);
    if (durum && !COLLAB_DURUM.includes(durum)) throw new Fail('durum hatalı');
    const id = Number(a.p_id) || 0;
    if (durum) {
      const c = await db.prepare('SELECT durum FROM collab WHERE id = ?').bind(id).first();
      if (!c) throw new Fail('kayıt bulunamadı');
      if (!(COLLAB_NEXT[c.durum] || []).includes(durum)) throw new Fail('bu durum artık değiştirilemez');
      const r = await db.prepare('UPDATE collab SET durum = ? WHERE id = ? AND durum = ?').bind(durum, id, c.durum).run();
      if (!r.meta || !r.meta.changes) throw new Fail('durum az önce değişti, sayfayı yenile');
    }
    if (a.p_not !== undefined) await db.prepare('UPDATE collab SET notu = ? WHERE id = ?').bind(str(a.p_not, 1000), id).run();
    if (a.p_ad !== undefined) await db.prepare('UPDATE collab SET ad = ?, twitch = ?, kick = ?, mail = ? WHERE id = ?')
      .bind(str(a.p_ad, 60).trim(), low(a.p_twitch, 30), low(a.p_kick, 30).replace(/_/g, '-'), str(a.p_mail, 120).trim().toLowerCase(), id).run();
    return null;
  },
  async collab_mails(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    return (await db.prepare('SELECT id, at, sablon, konu, metin FROM collab_mails WHERE collab_id = ? ORDER BY id DESC LIMIT 50').bind(Number(a.p_id) || 0).all()).results;
  },
  // Yayıncı kiti (QR kartı tasarımı) sadece iş birliği yapılan yayıncılara: kişiye özel link pengulive.com/kit/?k=<kod>
  async collab_kit(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const id = Number(a.p_id) || 0;
    if (!(await db.prepare('SELECT id FROM collab WHERE id = ?').bind(id).first())) throw new Fail('kayıt bulunamadı');
    let code = await kvGet(db, 'kitc:' + id);
    if (!code) {
      const r = crypto.getRandomValues(new Uint8Array(9));
      code = Array.from(r, (x) => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join('');
      await kvSet(db, 'kitc:' + id, code);
      await kvSet(db, 'kit:' + code, String(id));
    }
    return { code, link: 'https://pengulive.com/kit/?k=' + code };
  },
  async kit_check(db, a) {
    const k = str(a.p_k, 20).toLowerCase();
    if (!/^[a-z0-9]{6,20}$/.test(k)) throw new Fail('link geçersiz', 404);
    const id = Number(await kvGet(db, 'kit:' + k)) || 0;
    const c = id && (await db.prepare('SELECT ad, twitch, kick, durum FROM collab WHERE id = ?').bind(id).first());
    if (!c || c.durum === 'olmadi') throw new Fail('link geçersiz', 404);
    return { ad: c.ad, twitch: c.twitch, kick: c.kick };
  },
  async collab_delete(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const id = Number(a.p_id) || 0;
    const kc = await kvGet(db, 'kitc:' + id);
    if (kc) await db.batch([db.prepare('DELETE FROM site_kv WHERE k = ?').bind('kit:' + kc), db.prepare('DELETE FROM site_kv WHERE k = ?').bind('kitc:' + id)]);
    await db.batch([db.prepare('DELETE FROM collab WHERE id = ?').bind(id), db.prepare('DELETE FROM collab_mails WHERE collab_id = ?').bind(id), db.prepare('DELETE FROM site_kv WHERE k = ?').bind('mid:' + id)]);
    return null;
  },
  async tpl_save(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const ad = str(a.p_ad, 60).trim(), konu = str(a.p_konu, 160).trim(), metin = str(a.p_metin, 8000).trim();
    if (!ad || !konu || !metin) throw new Fail('şablon adı, konusu ve metni dolu olmalı');
    const id = Number(a.p_id) || 0;
    if (id) await db.prepare('UPDATE mail_templates SET ad = ?, konu = ?, metin = ? WHERE id = ?').bind(ad, konu, metin, id).run();
    else {
      const m = await db.prepare('SELECT COALESCE(MAX(sira), 0) + 1 AS n FROM mail_templates').first();
      await db.prepare('INSERT INTO mail_templates (sira, ad, konu, metin) VALUES (?, ?, ?, ?)').bind(m.n, ad, konu, metin).run();
    }
    return null;
  },
  async tpl_delete(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await db.prepare('DELETE FROM mail_templates WHERE id = ?').bind(Number(a.p_id) || 0).run();
    return null;
  },
  // Sitedeki iş birliği başvuru formu (herkese açık; kişi başı saatte 3, günde toplam 100)
  async collab_apply(db, a, env, ip, ctx) {
    if (str(a.p_web, 200)) return null;
    if (a.p_t !== undefined && Number(a.p_t) < 3000) return null;
    const mail = str(a.p_mail, 120).trim().toLowerCase(), ad = str(a.p_ad, 60).trim();
    const tw = low(a.p_twitch, 30), kk = low(a.p_kick, 30).replace(/_/g, '-');
    if (!ad) throw new Fail('adını yaz');
    if (!MAIL_RE.test(mail)) throw new Fail('e-posta adresi hatalı');
    if ((!tw && !kk) || (tw && !SLUG_RE.test(tw)) || (kk && !SLUG_RE.test(kk))) throw new Fail('Twitch ya da Kick kanal adını doğru yaz');
    const who = (await sha256Hex('pl-col:' + ip)).slice(0, 24);
    await limit(db, 'col:' + who, 3, 3600);
    await limit(db, 'col:all', 100, 86400);
    const old = await db.prepare('SELECT id FROM collab WHERE mail = ?').bind(mail).first();
    if (old) await db.prepare("UPDATE collab SET mesaj = ?, twitch = CASE WHEN twitch = '' THEN ? ELSE twitch END, kick = CASE WHEN kick = '' THEN ? ELSE kick END, durum = CASE WHEN durum IN ('yeni', 'olmadi') THEN 'basvuru' ELSE durum END WHERE id = ?").bind(str(a.p_mesaj, 1500).trim(), tw, kk, old.id).run();
    else await db.prepare('INSERT INTO collab (at, ad, twitch, kick, mail, durum, kaynak, mesaj) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(now(), ad, tw, kk, mail, 'basvuru', 'basvuru', str(a.p_mesaj, 1500).trim()).run();
    await notifyOwner(env, ctx, '🤝 Yeni iş birliği başvurusu: ' + ad,
      'Bir yayıncı iş birliği başvurusu yaptı, hemen kontrol et!\n\n' +
      'Ad: ' + ad + '\n' + (tw ? 'Twitch: https://www.twitch.tv/' + tw + '\n' : '') + (kk ? 'Kick: https://kick.com/' + kk + '\n' : '') + 'E-posta: ' + mail + '\n' +
      (str(a.p_mesaj, 1500).trim() ? '\nMesajı:\n' + str(a.p_mesaj, 1500).trim() + '\n' : '') +
      '\nPanelden cevapla: https://pengulive.com/panel/');
    return null;
  },
  // ---- 🔔 Çıkınca haber ver ----
  async notify_join(db, a, env, ip) {
    if (str(a.p_web, 200)) return null;
    if (a.p_t !== undefined && Number(a.p_t) < 2000) return null;
    const mail = str(a.p_mail, 120).trim().toLowerCase();
    if (!MAIL_RE.test(mail)) throw new Fail('e-posta adresi hatalı');
    const pl = PLATS.filter((k) => bool(a['p_' + k]));
    if (!pl.length) throw new Fail('en az bir cihaz seç');
    const who = (await sha256Hex('pl-ntf:' + ip)).slice(0, 24);
    await limit(db, 'ntf:' + who, 5, 3600);
    await limit(db, 'ntf:all', 300, 86400);
    const old = await db.prepare('SELECT id, token, onay FROM notify_list WHERE mail = ?').bind(mail).first();
    const tok = old ? old.token : randTok();
    const v = PLATS.map((k) => (pl.includes(k) ? 1 : 0));
    if (old) await db.prepare('UPDATE notify_list SET ios = MAX(ios, ?), android = MAX(android, ?), pc = MAX(pc, ?) WHERE id = ?').bind(...v, old.id).run();
    else await db.prepare('INSERT INTO notify_list (mail, ios, android, pc, token, at) VALUES (?, ?, ?, ?, ?, ?)').bind(mail, ...v, tok, now()).run();
    if (old && old.onay) return 'zaten';
    await sendMail(env, mail, 'PenguLive · listeye katılmayı onayla',
      'Merhaba!\n\nPenguLive ' + pl.map((k) => PLAT_AD[k]).join(', ') + ' için çıkınca haber vermemizi istedin.\n\nOnaylamak için bu linke tıkla:\nhttps://pengulive.com/haber/?t=' + tok + '\n\nSen istemediysen bu maili görmezden gel; onaylamazsan sana başka mail gelmez.\n\n--\nPenguLive · https://pengulive.com');
    return 'onay';
  },
  async notify_confirm(db, a) {
    const t = str(a.p_t, 40);
    if (!/^[a-z0-9]{20,40}$/.test(t)) throw new Fail('link geçersiz', 404);
    const r = await db.prepare('UPDATE notify_list SET onay = 1 WHERE token = ?').bind(t).run();
    if (!r.meta || !r.meta.changes) throw new Fail('link geçersiz ya da kayıt silinmiş', 404);
    const x = await db.prepare('SELECT ios, android, pc FROM notify_list WHERE token = ?').bind(t).first();
    return PLATS.filter((k) => x[k]);
  },
  async notify_leave(db, a) {
    const t = str(a.p_t, 40);
    if (!/^[a-z0-9]{20,40}$/.test(t)) throw new Fail('link geçersiz', 404);
    await db.prepare('DELETE FROM notify_list WHERE token = ?').bind(t).run();
    return null;
  },
  async notify_stats(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const q = async (sql) => ((await db.prepare(sql).first()) || {}).n || 0;
    const out = { bekleyen: await q('SELECT COUNT(*) AS n FROM notify_list WHERE onay = 0') };
    for (const k of PLATS) {
      out[k] = await q(`SELECT COUNT(*) AS n FROM notify_list WHERE onay = 1 AND ${k} = 1`);
      out[k + '_kalan'] = await q(`SELECT COUNT(*) AS n FROM notify_list WHERE onay = 1 AND ${k} = 1 AND instr(gitti, '${k};') = 0`);
    }
    return out;
  },
  // "Çıktı" maili: her çağrıda en fazla 15 kişiye gönderir (panel bitene kadar tekrar çağırır)
  async notify_send(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const k = str(a.p_plat, 10);
    if (!PLATS.includes(k)) throw new Fail('cihaz hatalı');
    const konu = str(a.p_konu, 160).trim(), metin = str(a.p_metin, 5000).trim();
    if (!konu || metin.length < 10) throw new Fail('konu ya da metin boş');
    const l = (await db.prepare(`SELECT id, mail, token FROM notify_list WHERE onay = 1 AND ${k} = 1 AND instr(gitti, '${k};') = 0 LIMIT 15`).all()).results;
    let ok = 0;
    for (const x of l) {
      try { await sendMail(env, x.mail, konu, metin + '\n\n--\nPenguLive · https://pengulive.com\nBu listeden çıkmak için: https://pengulive.com/haber/?cik=' + x.token); ok++; } catch {}
      await db.prepare("UPDATE notify_list SET gitti = gitti || ? WHERE id = ?").bind(k + ';', x.id).run();
    }
    const kalan = ((await db.prepare(`SELECT COUNT(*) AS n FROM notify_list WHERE onay = 1 AND ${k} = 1 AND instr(gitti, '${k};') = 0`).first()) || {}).n || 0;
    return { gonderilen: ok, kalan };
  },
  // ---- 🎮 Oyun skor tablosu ----
  async game_top(db) {
    return (await db.prepare('SELECT ad, MAX(skor) AS skor FROM game_scores GROUP BY lower(ad) ORDER BY skor DESC LIMIT 10').all()).results;
  },
  async game_score(db, a, env, ip) {
    const ad = nick(a.p_ad), skor = Math.floor(Number(a.p_skor) || 0), sure = Number(a.p_sure) || 0;
    if (skor < 1 || skor > 100000) throw new Fail('skor hatalı');
    // Hile kontrolü: oyunda saniyede en fazla ~18 puan kazanılabilir
    if (sure < 300 || skor > (sure / 1000) * 18 + 5) throw new Fail('skor kabul edilmedi');
    const who = (await sha256Hex('pl-game:' + ip)).slice(0, 24);
    await limit(db, 'game:' + who, 12, 3600);
    await limit(db, 'game:all', 2000, 86400);
    await db.prepare('INSERT INTO game_scores (ad, skor, at) VALUES (?, ?, ?)').bind(ad, skor, now()).run();
    await db.prepare('DELETE FROM game_scores WHERE id NOT IN (SELECT id FROM game_scores ORDER BY skor DESC LIMIT 500)').run();
    const sira = ((await db.prepare('SELECT COUNT(*) AS n FROM (SELECT lower(ad) AS a, MAX(skor) AS s FROM game_scores GROUP BY lower(ad)) WHERE s > ?').bind(skor).first()) || {}).n || 0;
    return { sira: sira + 1 };
  },
  async game_admin(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    if (a.p_sil) { await db.prepare('DELETE FROM game_scores WHERE lower(ad) = lower(?)').bind(str(a.p_sil, 20)).run(); }
    return (await db.prepare('SELECT ad, MAX(skor) AS skor, COUNT(*) AS n, MAX(at) AS at FROM game_scores GROUP BY lower(ad) ORDER BY skor DESC LIMIT 50').all()).results;
  },
  // ---- ✏️ Ana sayfa yazıları ----
  async site_set_texts(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    // Boş yazı = o yazı sitede gizlenir (sadece Türkçe tarafta; İngilizcede boş = eski çeviri)
    const temiz = (o, bosOlur) => {
      const out = {};
      if (!o || typeof o !== 'object') return out;
      for (const [k, v] of Object.entries(o).slice(0, 400)) {
        if (!/^[a-z0-9]{2,20}-[0-9]{1,3}$/.test(k)) continue;
        const t = str(v, 600).replace(/\r/g, '');
        if (t.trim()) out[k] = t; else if (bosOlur) out[k] = '';
      }
      return out;
    };
    const m = { tr: temiz(a.p_tr, true), en: temiz(a.p_en, false) };
    const j = JSON.stringify(m);
    if (j.length > 60000) throw new Fail('yazılar çok uzun');
    await kvSet(db, 'metinler', j);
    return m;
  },
  // ---- 📰 Rehber yazıları ----
  async post_list(db) {
    return (await db.prepare('SELECT slug, baslik, ozet, at, guncel FROM site_posts WHERE gizli = 0 ORDER BY at DESC, id DESC LIMIT 200').all()).results;
  },
  async post_get(db, a) {
    const slug = str(a.p_slug, 80).toLowerCase();
    const x = POST_SLUG.test(slug) && (await db.prepare('SELECT slug, baslik, ozet, metin, at, guncel FROM site_posts WHERE slug = ? AND gizli = 0').bind(slug).first());
    if (!x) throw new Fail('yazı bulunamadı', 404);
    return x;
  },
  async post_admin_list(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    return (await db.prepare('SELECT id, slug, baslik, ozet, metin, at, guncel, gizli FROM site_posts ORDER BY at DESC, id DESC').all()).results;
  },
  async post_save(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const id = Number(a.p_id) || 0, baslik = str(a.p_baslik, 140).trim(), metin = str(a.p_metin, 30000).trim(), ozet = str(a.p_ozet, 300).trim();
    let slug = str(a.p_slug, 80).trim().toLowerCase() || slugify(baslik);
    if (baslik.length < 5) throw new Fail('başlık çok kısa');
    if (metin.length < 50) throw new Fail('yazı çok kısa');
    if (!POST_SLUG.test(slug)) throw new Fail('adres sadece küçük harf, rakam ve tire olabilir');
    const dup = await db.prepare('SELECT id FROM site_posts WHERE slug = ? AND id != ?').bind(slug, id).first();
    if (dup) throw new Fail('bu adreste başka bir yazı var');
    const gizli = bool(a.p_gizli) ? 1 : 0, t = now();
    if (id) await db.prepare('UPDATE site_posts SET slug = ?, baslik = ?, ozet = ?, metin = ?, gizli = ?, guncel = ? WHERE id = ?').bind(slug, baslik, ozet, metin, gizli, t, id).run();
    else await db.prepare('INSERT INTO site_posts (slug, baslik, ozet, metin, at, gizli) VALUES (?, ?, ?, ?, ?, ?)').bind(slug, baslik, ozet, metin, t, gizli).run();
    return slug;
  },
  async post_delete(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    await db.prepare('DELETE FROM site_posts WHERE id = ?').bind(Number(a.p_id) || 0).run();
    return null;
  },
  // ---- 💾 Yedekler (her pazartesi otomatik; panelden indirilebilir) ----
  async backup_list(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    try { return JSON.parse((await kvGet(db, 'yedekler')) || '[]'); } catch { return []; }
  },
  async backup_now(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    return await makeBackup(env);
  },
  async backup_get(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const id = str(a.p_id, 40);
    if (!/^[0-9TZ:.-]{10,30}$/.test(id) || !env.VID) throw new Fail('yedek bulunamadı', 404);
    const v = await env.VID.get('yedek:' + id);
    if (!v) throw new Fail('yedek bulunamadı', 404);
    return JSON.parse(v);
  },
  async site_monitor_test(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    return await checkSite(env, true);
  },
  async site_weekly_test(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    return await weeklyReport(env, true);
  },
  // ---- Yayıncı profil sayfası: pengulive.com/y/<kanal> ----
  async site_streamer(db, a) {
    const slug = low(a.p_slug, 30);
    if (!SLUG_RE.test(slug)) throw new Fail('bulunamadı', 404);
    const x = await db.prepare(`SELECT ${STREAMER_COLS} FROM site_streamers WHERE aktif = 1 AND (twitch = ? OR kick = ?) ORDER BY sira LIMIT 1`).bind(slug, slug.replace(/_/g, '-')).first();
    if (!x) throw new Fail('bulunamadı', 404);
    return { id: x.id, ad: x.ad, isim: x.isim, twitch: x.twitch, kick: x.kick, foto: x.foto };
  },
  // ---- 💡 Özellik önerileri ----
  async idea_list(db) {
    return (await db.prepare("SELECT id, at, metin, durum, oy, cevap FROM site_ideas WHERE durum IN ('acik', 'yapiliyor', 'yapildi') ORDER BY CASE durum WHEN 'yapiliyor' THEN 0 WHEN 'acik' THEN 1 ELSE 2 END, oy DESC, id DESC LIMIT 200").all()).results;
  },
  async idea_add(db, a, env, ip, ctx) {
    if (str(a.p_web, 200)) return null;
    if (a.p_t !== undefined && Number(a.p_t) < 3000) return null;
    const metin = str(a.p_metin, 400).trim().replace(/\s+/g, ' ');
    if (metin.length < 10) throw new Fail('önerini biraz daha açık yaz (en az 10 harf)');
    if (/https?:\/\/|www\./i.test(metin)) throw new Fail('öneride link olmasın');
    const who = (await sha256Hex('pl-idea:' + ip)).slice(0, 24);
    await limit(db, 'idea:' + who, 3, 3600);
    await limit(db, 'idea:all', 60, 86400);
    await db.prepare("INSERT INTO site_ideas (at, metin, durum) VALUES (?, ?, 'bekliyor')").bind(now(), metin).run();
    await notifyOwner(env, ctx, '💡 Yeni özellik önerisi', 'Siteden yeni bir özellik önerisi geldi:\n\n' + metin + '\n\nPanelden yayınla ya da sil: https://pengulive.com/panel/');
    return null;
  },
  async idea_vote(db, a, env, ip) {
    const id = Number(a.p_id) || 0;
    const x = await db.prepare("SELECT id FROM site_ideas WHERE id = ? AND durum IN ('acik', 'yapiliyor')").bind(id).first();
    if (!x) throw new Fail('bu öneri oylamaya kapalı');
    const who = (await sha256Hex('pl-vote:' + ip)).slice(0, 24);
    await limit(db, 'vote:' + who, 60, 3600);
    const h = (await sha256Hex('pl-vote:' + id + ':' + ip + ':' + (env.ADMIN_HASH || ''))).slice(0, 32);
    const r = await db.prepare('INSERT OR IGNORE INTO site_idea_votes (idea_id, h) VALUES (?, ?)').bind(id, h).run();
    const yeni = !!(r.meta && r.meta.changes);
    if (yeni) await db.prepare('UPDATE site_ideas SET oy = oy + 1 WHERE id = ?').bind(id).run();
    const o = await db.prepare('SELECT oy FROM site_ideas WHERE id = ?').bind(id).first();
    return { oy: o ? o.oy : 0, yeni };
  },
  async idea_admin_list(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    return (await db.prepare("SELECT id, at, metin, durum, oy, cevap FROM site_ideas ORDER BY CASE durum WHEN 'bekliyor' THEN 0 ELSE 1 END, oy DESC, id DESC LIMIT 300").all()).results;
  },
  async idea_set(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const id = Number(a.p_id) || 0, d = str(a.p_durum, 20);
    if (d && !['acik', 'yapiliyor', 'yapildi', 'gizli'].includes(d)) throw new Fail('durum hatalı');
    if (d) await db.prepare('UPDATE site_ideas SET durum = ? WHERE id = ?').bind(d, id).run();
    if (a.p_metin !== undefined) { const m = str(a.p_metin, 400).trim(); if (m.length < 3) throw new Fail('metin boş'); await db.prepare('UPDATE site_ideas SET metin = ? WHERE id = ?').bind(m, id).run(); }
    if (a.p_cevap !== undefined) await db.prepare('UPDATE site_ideas SET cevap = ? WHERE id = ?').bind(str(a.p_cevap, 300).trim(), id).run();
    return null;
  },
  async idea_delete(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const id = Number(a.p_id) || 0;
    await db.batch([db.prepare('DELETE FROM site_ideas WHERE id = ?').bind(id), db.prepare('DELETE FROM site_idea_votes WHERE idea_id = ?').bind(id)]);
    return null;
  },
  async site_refresh_photos(db, a, env, ip) {
    await needAdmin(db, env, a, ip);
    const { results } = await db.prepare('SELECT id, twitch, kick FROM site_streamers WHERE foto_elle = 0').all();
    for (const x of results) {
      const foto = (x.twitch && (await twitchAvatar(x.twitch))) || (x.kick && (await kickAvatar(x.kick))) || '';
      if (foto) await db.prepare('UPDATE site_streamers SET foto = ? WHERE id = ?').bind(foto, x.id).run();
    }
    return null;
  },
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-pw, range',
  'Access-Control-Expose-Headers': 'content-range, content-length, accept-ranges',
};
const json = (body, status = 200) =>
  new Response(body === undefined ? 'null' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...CORS } });

// ---- Gelen mail (destek@pengulive.com → bu sunucu → Gmail) ----
// Yayıncı davet mailine cevap yazınca durumu kendiliğinden "Cevap geldi" olur, cevabı panelde görünür.
// Mail her durumda Gmail'e de iletilir (hiçbir mail kaybolmaz).
function decodeWords(s) {
  return String(s || '').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, cs, enc, t) => {
    try {
      const bytes = /b/i.test(enc) ? Uint8Array.from(atob(t), (c) => c.charCodeAt(0))
        : Uint8Array.from(t.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))), (c) => c.charCodeAt(0));
      return new TextDecoder(cs).decode(bytes);
    } catch { return t; }
  }).replace(/\?=\s+=\?/g, '');
}
function splitPart(s) {
  const i = s.search(/\r?\n\r?\n/);
  const head = (i < 0 ? s : s.slice(0, i)).replace(/\r?\n[ \t]+/g, ' ');
  const body = i < 0 ? '' : s.slice(i).replace(/^\r?\n\r?\n/, '');
  const h = {};
  for (const l of head.split(/\r?\n/)) { const k = l.indexOf(':'); if (k > 0) h[l.slice(0, k).trim().toLowerCase()] = l.slice(k + 1).trim(); }
  return { h, body };
}
function partText(p) {
  const enc = (p.h['content-transfer-encoding'] || '').toLowerCase();
  const cs = ((p.h['content-type'] || '').match(/charset="?([^";]+)"?/i) || [])[1] || 'utf-8';
  let bytes;
  if (enc === 'base64') { try { bytes = Uint8Array.from(atob(p.body.replace(/\s+/g, '')), (c) => c.charCodeAt(0)); } catch { return ''; } }
  else if (enc === 'quoted-printable') bytes = Uint8Array.from(p.body.replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (m, x) => String.fromCharCode(parseInt(x, 16))), (c) => c.charCodeAt(0));
  else bytes = Uint8Array.from(p.body, (c) => c.charCodeAt(0));
  try { return new TextDecoder(cs).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}
function findText(p, depth = 0) {
  const ct = (p.h['content-type'] || 'text/plain').toLowerCase();
  const b = (p.h['content-type'] || '').match(/boundary="?([^";]+)"?/i);
  if (ct.startsWith('multipart/') && b && depth < 5) {
    const parts = p.body.split('--' + b[1]).slice(1).filter((x) => !x.startsWith('--')).map((x) => splitPart(x.replace(/^\r?\n/, '')));
    for (const want of ['text/plain', 'text/html', 'multipart/']) for (const q of parts) if ((q.h['content-type'] || 'text/plain').toLowerCase().startsWith(want)) { const t = findText(q, depth + 1); if (t) return t; }
    return '';
  }
  let t = partText(p);
  if (ct.startsWith('text/html')) t = t.replace(/<(br|\/p|\/div)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  return t;
}
// Sadece yazdığı kısım: alıntılanan eski mail ("> ..." ve "... tarihinde şunu yazdı:" sonrası) atılır
function replyOnly(t) {
  const out = [];
  for (const l of String(t).replace(/\r/g, '').split('\n')) {
    if (/^\s*>/.test(l) || /^(On .+wrote:|.+tarihinde .+yazdı:|-{2,}\s*(Original|Orijinal|Özgün)|From:\s|Kimden:\s)/i.test(l.trim())) break;
    out.push(l);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1500);
}
async function parseMail(raw) {
  let s = '';
  for (let i = 0; i < raw.length; i += 8192) s += String.fromCharCode.apply(null, raw.subarray(i, i + 8192));
  const p = splitPart(s);
  const from = ((p.h.from || '').match(/<([^>]+)>/) || [null, p.h.from || ''])[1].trim().toLowerCase();
  const mid = ((p.h['message-id'] || '').match(/<[^<>\s]{3,250}>/) || [''])[0];
  // Sahte gönderen kontrolü: Cloudflare'in doğrulama sonucu "başarısız" diyorsa durumu değiştirme
  const auth = ((p.h['arc-authentication-results'] || '') + ' ' + (p.h['authentication-results'] || '')).toLowerCase();
  const fake = /dmarc=fail/.test(auth) || (/spf=/.test(auth) && /dkim=/.test(auth) && !/spf=pass/.test(auth) && !/dkim=pass/.test(auth));
  return { from, mid, fake, dmarc: /dmarc=pass/.test(auth), subject: decodeWords(p.h.subject || '').slice(0, 160), text: replyOnly(findText(p)) };
}
async function inboundMail(message, env) {
  try {
    const raw = await new Response(message.raw).arrayBuffer();
    const m = await parseMail(new Uint8Array(raw));
    if (m.fake) return null;
    // Mailin üstündeki gönderen ile gerçek gönderen aynı olmalı (başkası adına yazılmış mail sayılmaz)
    const env_from = String(message.from || '').toLowerCase();
    // (DMARC "pass" ise üstteki adres doğrulanmıştır, bazı servislerin farklı gönderen adresi kullanmasına izin verilir)
    const who = (m.from && env_from && m.from !== env_from && !m.dmarc ? [] : [m.from || env_from]).filter((x) => MAIL_RE.test(x));
    for (const addr of who) {
      const c = await env.DB.prepare('SELECT id, durum FROM collab WHERE mail = ?').bind(addr).first();
      if (!c) continue;
      await env.DB.batch([
        env.DB.prepare("INSERT INTO collab_mails (collab_id, at, sablon, konu, metin) VALUES (?, ?, 'gelen', ?, ?)").bind(c.id, now(), m.subject || '(konusuz)', m.text || '(boş)'),
        env.DB.prepare("UPDATE collab SET durum = 'cevap' WHERE id = ? AND durum IN ('yeni', 'davet')").bind(c.id),
      ]);
      if (m.mid) await kvSet(env.DB, 'mid:' + c.id, m.mid); // panelden cevap verince aynı mail zincirine düşsün
      return c.id;
    }
  } catch (e) {}
  return null;
}

export default {
  // Zamanlanmış görevler: 15 dakikada bir site kontrolü; pazartesi sabah yedek + haftalık özet
  async scheduled(event, env, ctx) {
    if (env.ORTAM === 'dev') return;
    if (event.cron === '0 6 * * 1') {
      ctx.waitUntil((async () => { try { await makeBackup(env); } catch {} try { await weeklyReport(env, false); } catch {} })());
    } else {
      ctx.waitUntil(checkSite(env, false).catch(() => {}));
    }
  },
  async email(message, env, ctx) {
    await inboundMail(message, env);
    await message.forward(NOTIFY_TO);
  },
  async fetch(req, env, ctx) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url);
    if (url.pathname === '/' || url.pathname === '/health') return json({ ok: true, name: 'pengulive' });
    // Hız sınırı (Cloudflare'in kendi sınırlayıcısı; veritabanına dokunmaz): kişi başı dakikada en fazla 300 istek
    const rip = clientIp(req, env);
    if (env.RL && !CF_EGRESS.test(rip)) {
      try {
        const { success } = await env.RL.limit({ key: (url.pathname.startsWith('/video') ? 'v:' : 'a:') + rip });
        if (!success) return json({ code: 'P0001', message: 'çok fazla istek, biraz sonra tekrar dene' }, 429);
      } catch {}
    }
    // Ana sayfa görseli: /img/<ad> (kontrol panelinden yüklenen)
    const im = url.pathname.match(/^\/img\/([a-z_0-9]+)$/);
    if (im && (req.method === 'GET' || req.method === 'HEAD')) {
      const row = await env.DB.prepare('SELECT data FROM site_images WHERE key = ?').bind(im[1]).first();
      const m = row && String(row.data).match(/^data:(image\/[a-z]+);base64,(.+)$/);
      if (!m) return new Response('yok', { status: 404, headers: CORS });
      const bin = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      return new Response(req.method === 'HEAD' ? null : bin, { headers: { 'content-type': m[1], 'cache-control': 'public, max-age=86400', ...CORS } });
    }
    // Tanıtım videosu: /video/<id> (parça parça, ileri sarma destekli)
    const vm = url.pathname.match(/^\/video\/([a-f0-9]{16})$/);
    if (vm && (req.method === 'GET' || req.method === 'HEAD')) return serveVideo(req, env, vm[1]);
    // Video parçası yükleme (yönetici): POST /video-up?id=..&i=..  gövde: dosyanın o parçası
    if (url.pathname === '/video-up' && req.method === 'POST') {
      const ip = clientIp(req, env);
      try {
        await needAdmin(env.DB, env, { p_password: req.headers.get('x-pw') || '' }, ip);
        let up = null;
        try { up = JSON.parse((await kvGet(env.DB, 'video_up')) || 'null'); } catch {}
        const id = url.searchParams.get('id'), i = Number(url.searchParams.get('i'));
        if (!up || up.id !== id || !Number.isInteger(i) || i < 0 || i >= Math.ceil(up.size / up.cs)) throw new Fail('yükleme bulunamadı');
        const buf = await req.arrayBuffer();
        const want = i === Math.ceil(up.size / up.cs) - 1 ? up.size - i * up.cs : up.cs;
        if (buf.byteLength !== want) throw new Fail('parça boyutu hatalı');
        await env.VID.put(`v:${id}:${i}`, buf);
        await env.DB.prepare('INSERT OR REPLACE INTO site_video_parts (vid, i, len) VALUES (?, ?, ?)').bind(id, i, buf.byteLength).run();
        return json(null);
      } catch (e) {
        if (e instanceof Fail) return json({ code: 'P0001', message: e.message }, e.status);
        return json({ message: 'sunucu hatası' }, 500);
      }
    }
    // 🔗 Resmi hesap bağlantısı sayfaları (pengulive.com/baglan/… buraya yönlenir)
    if (/^\/baglan\/kick\/(basla|donus|tamam)$/.test(url.pathname) && req.method === 'GET') {
      try { return await kickLinkRoute(url, env); } catch { return htmlPage('Bir sorun oldu', 'Biraz sonra uygulamadan tekrar dene.', 500); }
    }
    if (/^\/baglan\/twitch\/(basla|donus|tamam)$/.test(url.pathname) && req.method === 'GET') {
      try { return await twLinkRoute(url, env); } catch { return htmlPage('Bir sorun oldu', 'Biraz sonra uygulamadan tekrar dene.', 500); }
    }
    // Kick bildirimleri (webhook): şimdilik sadece alındı denir (alertler sonraki adımda)
    if (url.pathname === '/baglan/kick/olay' && req.method === 'POST') return json({ ok: true });
    const m = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/);
    if (!m || req.method !== 'POST') return json({ message: 'bulunamadı' }, 404);
    const op = OPS[m[1]];
    if (!op) return json({ code: 'PGRST202', message: 'işlem bulunamadı: ' + m[1] }, 404);
    let args = {};
    try {
      const text = await req.text();
      args = text ? JSON.parse(text) : {};
      if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
    } catch {
      return json({ message: 'istek okunamadı' }, 400);
    }
    const ip = clientIp(req, env);
    try {
      return json(await op(env.DB, args, env, ip, ctx));
    } catch (e) {
      if (e instanceof Fail) return json({ code: 'P0001', message: e.message }, e.status);
      return json({ message: 'sunucu hatası' }, 500);
    }
  },
};
