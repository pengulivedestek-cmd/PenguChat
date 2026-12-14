// pengulive.com/api/<işlem> → PenguLive sunucusu (Cloudflare Workers). Site ve kontrol paneli bunu kullanır.
const SERVER = 'https://pengulive.pengulive-destek.workers.dev/rest/v1/rpc/';
export async function onRequestPost({ request, params }) {
  const op = String(params.op || '');
  if (!/^[a-z_]+$/.test(op)) return new Response('bulunamadı', { status: 404 });
  const r = await fetch(SERVER + op, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': request.headers.get('cf-connecting-ip') || '' },
    body: await request.text(),
  });
  return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
