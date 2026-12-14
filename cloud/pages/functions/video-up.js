// pengulive.com/video-up: kontrol panelinden tanıtım videosu parçası yükleme (yönetici şifresi gerekir)
const SERVER = 'https://pengulive.pengulive-destek.workers.dev/video-up';
export async function onRequestPost({ request }) {
  const u = new URL(request.url);
  const r = await fetch(SERVER + u.search, {
    method: 'POST',
    headers: { 'x-pw': request.headers.get('x-pw') || '', 'cf-connecting-ip': request.headers.get('cf-connecting-ip') || '', 'content-type': 'application/octet-stream' },
    body: request.body,
  });
  return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
