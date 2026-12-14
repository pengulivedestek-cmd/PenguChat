import { ipHeaders } from '../_ip.js';
// pengulive.com/qr: QR kodu okutan kişiyi telefonuna göre doğru yere gönderir.
// iPhone → App Store, Android → Google Play (mağazada yayınlandıysa; panelden açılır), diğerleri → sitenin indirme bölümü.
const SERVER = 'https://pengulive.pengulive-destek.workers.dev/rest/v1/rpc/';
const APP_STORE = 'https://apps.apple.com/app/id6837653168';
const PLAY = 'https://play.google.com/store/apps/details?id=com.dualchat.mobile';

export async function onRequest({ request, waitUntil, env }) {
  const ua = request.headers.get('user-agent') || '';
  let stores = { ios: false, android: false };
  try {
    const r = await fetch(SERVER + 'site_stores', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    if (r.ok) stores = await r.json();
  } catch {}
  // Sayaç: sadece sayı (kim olduğu tutulmaz)
  const bot = /bot|crawl|spider|preview|curl|wget|python|headless|facebookexternalhit|whatsapp|telegram|discord/i.test(ua) || new URL(request.url).searchParams.has('ben');
  if (!bot) waitUntil(fetch(SERVER + 'site_hit', { method: 'POST', headers: { 'content-type': 'application/json', ...ipHeaders(request, env) }, body: JSON.stringify({ p_kind: 'qr', p_y: (new URL(request.url).searchParams.get('y') || '').toLowerCase().slice(0, 30) }) }).catch(() => {}));
  const origin = new URL(request.url).origin;
  let to = origin + '/#indir';
  if (/iPhone|iPad|iPod/i.test(ua) && stores.ios) to = APP_STORE;
  else if (/Android/i.test(ua) && stores.android) to = PLAY;
  return new Response(null, { status: 302, headers: { location: to, 'cache-control': 'no-store' } });
}
