// pengulive.com/img/<ad>: kontrol panelinden yüklenen ana sayfa görseli (sunucudan gelir)
export async function onRequestGet({ params, request }) {
  const key = String(params.key || '');
  if (!/^[a-z_0-9]+$/.test(key)) return new Response('yok', { status: 404 });
  const r = await fetch('https://pengulive.pengulive-destek.workers.dev/img/' + key, { cf: { cacheTtl: 300 } });
  return new Response(r.body, { status: r.status, headers: { 'content-type': r.headers.get('content-type') || 'image/jpeg', 'cache-control': new URL(request.url).searchParams.get('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=300' } });
}
