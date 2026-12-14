// pengulive.com/video/<id>: tanıtım videosu dosyası (sunucudan parça parça gelir; ileri sarma desteklenir)
const SERVER = 'https://pengulive.pengulive-destek.workers.dev/video/';
export async function onRequest({ request, params }) {
  const id = String(params.id || '');
  if (!/^[a-f0-9]{16}$/.test(id) || !['GET', 'HEAD'].includes(request.method)) return new Response('bulunamadı', { status: 404 });
  const h = {};
  const range = request.headers.get('range');
  if (range) h.range = range;
  const r = await fetch(SERVER + id, { method: request.method, headers: h });
  const out = new Headers();
  for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control']) { const v = r.headers.get(k); if (v) out.set(k, v); }
  return new Response(r.body, { status: r.status, headers: out });
}
