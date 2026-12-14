// pengulive.com/api/<işlem> → PenguLive sunucusu (Cloudflare Workers). Site ve kontrol paneli bunu kullanır.
const BOT = /bot|crawl|spider|slurp|headless|preview|curl|wget|python|go-http|java\/|okhttp|httpclient|axios|node-fetch|facebookexternalhit|whatsapp|telegram|discord|lighthouse|pingdom|uptime|monitor|scan/i;
const SERVER = 'https://pengulive.pengulive-destek.workers.dev/rest/v1/rpc/';
export async function onRequestPost({ request, params }) {
  const op = String(params.op || '');
  if (!/^[a-z_]+$/.test(op)) return new Response('bulunamadı', { status: 404 });
  let body = await request.text();
  // Botlar (Google, link önizlemeleri, tarama araçları) sayılmaz
  if (op === 'site_hit' && BOT.test(request.headers.get('user-agent') || '')) return new Response('null', { headers: { 'content-type': 'application/json' } });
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
  const r = await fetch(SERVER + op, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': request.headers.get('cf-connecting-ip') || '' },
    body,
  });
  return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
