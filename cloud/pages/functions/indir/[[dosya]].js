import { ipHeaders } from '../_ip.js';
// pengulive.pages.dev/indir/<dosya>: indirme dosyalarını (PC, Android, güncelleme bilgisi) kullanıcıya verir.
// Dosyalar şimdilik derleme sisteminin yayın deposunda duruyor; kullanıcı sadece pengulive adresini görür.
const SRC = 'https://github.com/pengulivedestek-cmd/PenguChat/releases/latest/download/';
const IPA = 'https://github.com/pengulivedestek-cmd/PenguChat/releases/download/iphone-adhoc/PenguLive.ipa';
const FILES = {
  'PenguChat-Setup.exe': 'application/vnd.microsoft.portable-executable',
  'PenguChat-Setup.exe.blockmap': 'application/octet-stream',
  // PenguChat.apk: APK dağıtımı bitti, Android sadece Google Play'den
  'latest.yml': 'text/yaml; charset=utf-8',
  'PenguLive.ipa': 'application/octet-stream',
};

const BOT = /bot|crawl|spider|slurp|headless|preview|curl|wget|python|go-http|java\/|okhttp|httpclient|axios|node-fetch|facebookexternalhit|whatsapp|telegram|discord|lighthouse|pingdom|uptime|monitor|scan/i;
const COUNT = { 'PenguChat.apk': 'dl_apk', 'PenguChat-Setup.exe': 'dl_exe', 'PenguLive.ipa': 'dl_ipa' };

export async function onRequest({ request, params, waitUntil, env }) {
  const name = [].concat(params.dosya || []).join('/');
  const type = FILES[name];
  if (!type) return new Response('Dosya bulunamadı', { status: 404 });
  const url = name === 'PenguLive.ipa' ? IPA : SRC + name;
  const up = await fetch(url, { method: request.method === 'HEAD' ? 'HEAD' : 'GET', redirect: 'follow', cf: { cacheTtl: name === 'latest.yml' ? 60 : 600 } });
  if (!up.ok) return new Response('Dosya şu an alınamadı, biraz sonra tekrar dene', { status: 502 });
  // İndirme sayacı (sadece sayı; güncelleme kontrolleri ve HEAD istekleri ve yönetici cihazı (?ben=1) sayılmaz)
  if (COUNT[name] && request.method === 'GET' && !request.headers.get('range') && !new URL(request.url).searchParams.has('ben') && !BOT.test(request.headers.get('user-agent') || '')) {
    waitUntil(fetch('https://pengulive.pengulive-destek.workers.dev/rest/v1/rpc/site_hit', {
      method: 'POST', headers: { 'content-type': 'application/json', ...ipHeaders(request, env) },
      body: JSON.stringify({ p_kind: COUNT[name] }),
    }).catch(() => {}));
  }
  const h = new Headers();
  h.set('content-type', type);
  const len = up.headers.get('content-length');
  if (len) h.set('content-length', len);
  if (name !== 'latest.yml') h.set('content-disposition', `attachment; filename="${name}"`);
  h.set('cache-control', name === 'latest.yml' ? 'no-cache' : 'public, max-age=300');
  h.set('access-control-allow-origin', '*');
  return new Response(request.method === 'HEAD' ? null : up.body, { status: 200, headers: h });
}
