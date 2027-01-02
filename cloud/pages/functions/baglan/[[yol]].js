import { ipHeaders } from '../_ip.js';
// pengulive.com/baglan/… → PenguLive sunucusu: Kick / Twitch resmi hesap bağlantısı
// (izin ekranına yönlendirme, dönüş, "bağlandı" sayfası) ve Kick bildirimleri (webhook).
const SERVER = 'https://pengulive.pengulive-destek.workers.dev';
const YOL = /^\/baglan\/(kick|twitch)\/(basla|donus|tamam|olay)$/;
// Kick bildirimlerinin imza başlıkları sunucuya aynen iletilir
const PASS = ['content-type', 'kick-event-message-id', 'kick-event-subscription-id', 'kick-event-signature', 'kick-event-message-timestamp', 'kick-event-type', 'kick-event-version'];

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  if (!YOL.test(url.pathname) || !['GET', 'POST'].includes(request.method)) return new Response('bulunamadı', { status: 404 });
  const headers = { ...ipHeaders(request, env) };
  for (const h of PASS) { const v = request.headers.get(h); if (v) headers[h] = v; }
  const init = { method: request.method, headers, redirect: 'manual' };
  if (request.method === 'POST') {
    const body = await request.text();
    if (body.length > 256 * 1024) return new Response('istek çok büyük', { status: 413 });
    init.body = body;
  }
  const r = await fetch(SERVER + url.pathname + url.search, init);
  const out = new Headers();
  for (const h of ['content-type', 'location', 'cache-control', 'content-security-policy', 'x-frame-options', 'referrer-policy']) { const v = r.headers.get(h); if (v) out.set(h, v); }
  out.set('x-content-type-options', 'nosniff');
  return new Response(r.body, { status: r.status, headers: out });
}
