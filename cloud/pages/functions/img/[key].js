import { ipHeaders } from '../_ip.js';
// pengulive.com/img/<ad>: kontrol panelinden yüklenen ana sayfa görseli (sunucudan gelir, kenar önbellekte tutulur)
export async function onRequestGet({ params, request, waitUntil, env }) {
  const key = String(params.key || '');
  if (!/^[a-z_0-9]{1,30}$/.test(key)) return new Response('yok', { status: 404 });
  const u = new URL(request.url), v = (u.searchParams.get('v') || '').slice(0, 60);
  const ck = new Request(u.origin + '/img/' + key + '?v=' + encodeURIComponent(v));
  const hit = await caches.default.match(ck);
  if (hit) return hit;
  const r = await fetch('https://pengulive.pengulive-destek.workers.dev/img/' + key, { headers: ipHeaders(request, env) });
  const res = new Response(r.body, { status: r.status, headers: { 'content-type': r.headers.get('content-type') || 'image/jpeg', 'cache-control': v ? 'public, max-age=31536000, immutable' : 'public, max-age=300' } });
  if (r.ok) waitUntil(caches.default.put(ck, res.clone()));
  return res;
}
