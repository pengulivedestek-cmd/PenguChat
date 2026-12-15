import { ipHeaders } from '../_ip.js';
// pengulive.com/api/<işlem> → PenguLive sunucusu (Cloudflare Workers). Site ve kontrol paneli bunu kullanır.
// Korumalar: sadece POST, boyut sınırı, herkese açık okuma işlemleri kenar önbellekte kısa süre tutulur
// (yoğun trafik / saldırı anında sunucu ve veritabanı yorulmaz).
const SERVER = 'https://pengulive.pengulive-destek.workers.dev/rest/v1/rpc/';
const BOT = /bot|crawl|spider|slurp|headless|preview|curl|wget|python|go-http|java\/|okhttp|httpclient|axios|node-fetch|facebookexternalhit|whatsapp|telegram|discord|lighthouse|pingdom|uptime|monitor|scan/i;
// Herkese açık, sadece okuyan işlemler → saniye cinsinden önbellek süresi
const CACHE = { site_status: 10, site_news: 30, site_live: 30, site_health: 30, site_stores: 30, idea_list: 15 };
// Yönetici işlemleri büyük olabilir (fotoğraf yükleme); diğerleri küçüktür
const BIG = /^(site_set_image|site_save_streamer)$/;
const json = (b, s = 200, h = {}) => new Response(typeof b === 'string' ? b : JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h } });

export async function onRequestPost({ request, params, waitUntil, env }) {
  const op = String(params.op || '');
  if (!/^[a-z_]{2,40}$/.test(op)) return json({ message: 'bulunamadı' }, 404);
  const max = BIG.test(op) ? 4 * 1024 * 1024 : 64 * 1024;
  const len = Number(request.headers.get('content-length') || 0);
  if (len > max) return json({ message: 'istek çok büyük' }, 413);
  let body = await request.text();
  if (body.length > max) return json({ message: 'istek çok büyük' }, 413);
  const ua = request.headers.get('user-agent') || '';
  // Botlar (Google, link önizlemeleri, tarama araçları) sayılmaz
  if (op === 'site_hit' && BOT.test(ua)) return json('null');
  if (op === 'site_hit') {
    // Ülke Cloudflare'den gelir (sadece 2 harf, ör. TR); başka hiçbir bilgi eklenmez
    try {
      const a = JSON.parse(body || '{}');
      a.p_country = (request.cf && request.cf.country) || '';
      body = JSON.stringify(a);
    } catch {
      body = '{}';
    }
  }
  const ttl = CACHE[op];
  const cache = caches.default;
  const key = ttl ? new Request(new URL(request.url).origin + '/__api_cache/' + op) : null;
  // Kontrol paneli her zaman en güncelini ister (x-nocache)
  if (key && !request.headers.get('x-nocache')) {
    const hit = await cache.match(key);
    if (hit) return hit;
  }
  const r = await fetch(SERVER + op, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...ipHeaders(request, env) },
    body: ttl ? '{}' : body,
  });
  const text = await r.text();
  const res = json(text, r.status);
  if (key && r.ok) {
    const c = json(text, 200, { 'cache-control': 'public, max-age=' + ttl });
    waitUntil(cache.put(key, c));
  }
  return res;
}
export async function onRequest() {
  return json({ message: 'sadece POST' }, 405, { allow: 'POST' });
}
