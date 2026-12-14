import { ipHeaders } from './_ip.js';
// pengulive.com/avatar?tw=<kanal> ya da ?kk=<kanal>: yayıncı kiti için Twitch / Kick profil fotoğrafı
// (siteden gelir; böylece tasarım aracı PNG olarak indirebilir ve OBS kartında görünür)
const SERVER = 'https://pengulive.pengulive-destek.workers.dev/rest/v1/rpc/site_avatar';
const OK_HOST = /^(static-cdn\.jtvnw\.net|files\.kick\.com|[a-z0-9-]+\.kick\.com)$/;
export async function onRequestGet({ request, waitUntil, env }) {
  const u = new URL(request.url), tw = u.searchParams.get('tw') || '', kk = u.searchParams.get('kk') || '';
  if (!/^[a-z0-9_-]{2,30}$/i.test(tw || kk)) return new Response('kanal adı hatalı', { status: 400 });
  const cache = caches.default, key = new Request(u.origin + '/avatar?' + (tw ? 'tw=' + tw.toLowerCase() : 'kk=' + kk.toLowerCase()));
  const hit = await cache.match(key);
  if (hit) return hit;
  const r = await fetch(SERVER, { method: 'POST', headers: { 'content-type': 'application/json', ...ipHeaders(request, env) }, body: JSON.stringify(tw ? { p_twitch: tw } : { p_kick: kk }) });
  const url = r.ok ? await r.json() : '';
  let host = '';
  try { host = new URL(url).hostname; } catch {}
  if (!url || !OK_HOST.test(host)) return new Response('fotoğraf yok', { status: 404, headers: { 'cache-control': 'max-age=300' } });
  const img = await fetch(url);
  if (!img.ok || !/^image\//.test(img.headers.get('content-type') || '')) return new Response('fotoğraf yok', { status: 404 });
  const res = new Response(img.body, { headers: { 'content-type': img.headers.get('content-type'), 'cache-control': 'public, max-age=86400' } });
  waitUntil(cache.put(key, res.clone()));
  return res;
}
