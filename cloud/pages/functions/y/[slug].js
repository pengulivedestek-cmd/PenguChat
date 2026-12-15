import { ipHeaders } from '../_ip.js';
// pengulive.com/y/<kanal>: vitrindeki yayıncının profil sayfası. Sayfa aynı (/y/index.html), sadece başlık ve
// paylaşım önizlemesi (Google, WhatsApp) yayıncının adıyla doldurulur. Vitrinde olmayan kanal için 404.
const SERVER = 'https://pengulive.pengulive-destek.workers.dev/rest/v1/rpc/site_streamer';
// Fonksiyon cevaplarına _headers dosyası uygulanmaz; güvenlik başlıkları burada da verilir
const SEC = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'cross-origin-opener-policy': 'same-origin',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://static-cdn.jtvnw.net https://*.kick.com; media-src 'self' blob:; connect-src 'self'; frame-src https://player.twitch.tv https://www.twitch.tv https://player.kick.com https://kick.com https://www.youtube-nocookie.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests",
};
const esc = (t) => String(t || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function notFound(request, env) {
  const r = await env.ASSETS.fetch(new URL('/404.html', request.url));
  return new Response(r.body, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', ...SEC } });
}
export async function onRequestGet({ request, params, env, waitUntil }) {
  const slug = String(params.slug || '').toLowerCase();
  if (!/^[a-z0-9_-]{2,30}$/.test(slug)) return notFound(request, env);
  const u = new URL(request.url);
  const cache = caches.default, key = new Request(u.origin + '/__y/' + slug);
  const hit = await cache.match(key);
  if (hit) return hit;
  let y = null;
  try {
    const r = await fetch(SERVER, { method: 'POST', headers: { 'content-type': 'application/json', ...ipHeaders(request, env) }, body: JSON.stringify({ p_slug: slug }) });
    if (r.status === 404) return notFound(request, env);
    if (r.ok) y = await r.json();
  } catch {}
  const page = await env.ASSETS.fetch(new URL('/y/', request.url));
  let html = await page.text();
  if (y) {
    const ad = esc(y.ad), canon = 'https://pengulive.com/y/' + esc(y.twitch || y.kick || slug);
    const desc = esc(y.ad + ' PenguLive ile yayında. Twitch ve Kick kanalları, canlı yayın durumu ve QR kodu.');
    html = html
      .replace(/<title>[^<]*<\/title>/, `<title>${ad} · PenguLive</title>`)
      .replace(/(<meta name="description" content=")[^"]*/, `$1${desc}`)
      .replace(/(<meta property="og:title" content=")[^"]*/, `$1${ad} · PenguLive`)
      .replace(/(<meta property="og:description" content=")[^"]*/, `$1${desc}`)
      .replace(/(<link rel="canonical" href=")[^"]*/, `$1${canon}`)
      .replace(/(<meta property="og:url" content=")[^"]*/, `$1${canon}`)
      .replace(/<meta name="robots"[^>]*>/, '');
  }
  const res = new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=120', ...SEC } });
  if (y) waitUntil(cache.put(key, res.clone()));
  return res;
}
