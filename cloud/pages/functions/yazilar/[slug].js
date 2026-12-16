import { ipHeaders } from '../_ip.js';
import { SEC } from '../_sec.js';
// pengulive.com/yazilar/<adres>: panelden yazılan rehber yazısı. Yazı sunucuda sayfaya yerleştirilir
// (Google ve link önizlemeleri tam metni görür). Yayında olmayan ya da olmayan yazı için 404.
const SERVER = 'https://pengulive.pengulive-destek.workers.dev/rest/v1/rpc/post_get';
const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Basit yazı biçimi: ## başlık, ### ara başlık, - madde, 1. sıralı madde, > alıntı, **kalın**, *eğik*, `kod`, [metin](link)
function inline(t) {
  return esc(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^\s)"<>]+)\)/g, (m, a, u) => '<a href="' + u + '"' + (u.startsWith('/') ? '' : ' target="_blank" rel="noopener nofollow"') + '>' + a + '</a>');
}
export function render(md) {
  const out = [], lines = String(md || '').replace(/\r/g, '').split('\n');
  let list = null, para = [];
  const flushP = () => { if (para.length) { out.push('<p>' + para.map(inline).join('<br>') + '</p>'); para = []; } };
  const flushL = () => { if (list) { out.push('<' + list.t + '>' + list.items.map((x) => '<li>' + inline(x) + '</li>').join('') + '</' + list.t + '>'); list = null; } };
  for (const raw of lines) {
    const l = raw.trimEnd();
    let m;
    if (!l.trim()) { flushP(); flushL(); continue; }
    if ((m = l.match(/^(#{2,3})\s+(.+)/))) { flushP(); flushL(); out.push('<h' + m[1].length + '>' + inline(m[2]) + '</h' + m[1].length + '>'); continue; }
    if ((m = l.match(/^\s*[-*•]\s+(.+)/))) { flushP(); if (!list || list.t !== 'ul') { flushL(); list = { t: 'ul', items: [] }; } list.items.push(m[1]); continue; }
    if ((m = l.match(/^\s*\d+[.)]\s+(.+)/))) { flushP(); if (!list || list.t !== 'ol') { flushL(); list = { t: 'ol', items: [] }; } list.items.push(m[1]); continue; }
    if ((m = l.match(/^>\s?(.*)/))) { flushP(); flushL(); out.push('<blockquote>' + inline(m[1]) + '</blockquote>'); continue; }
    flushL(); para.push(l);
  }
  flushP(); flushL();
  return out.join('\n');
}
async function notFound(request, env) {
  const r = await env.ASSETS.fetch(new URL('/404.html', request.url));
  return new Response(r.body, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', ...SEC } });
}
const AY = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const tarih = (d) => { const t = new Date(d); return isNaN(t) ? '' : t.getUTCDate() + ' ' + AY[t.getUTCMonth()] + ' ' + t.getUTCFullYear(); };
export async function onRequestGet({ request, params, env, waitUntil }) {
  const slug = String(params.slug || '').toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+){0,12}$/.test(slug)) return notFound(request, env);
  const u = new URL(request.url), cache = caches.default, key = new Request(u.origin + '/__yazi/' + slug);
  const hit = await cache.match(key);
  if (hit) return hit;
  let y;
  try {
    const r = await fetch(SERVER, { method: 'POST', headers: { 'content-type': 'application/json', ...ipHeaders(request, env) }, body: JSON.stringify({ p_slug: slug }) });
    if (r.status === 404) return notFound(request, env);
    if (!r.ok) throw 0;
    y = await r.json();
  } catch { return new Response('Yazı şu an yüklenemedi, biraz sonra tekrar dene.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '30' } }); }
  const page = await env.ASSETS.fetch(new URL('/yazilar/sablon/', request.url));
  const canon = 'https://pengulive.com/yazilar/' + y.slug, desc = esc(y.ozet || String(y.metin).replace(/[#*>`\[\]()-]/g, ' ').replace(/\s+/g, ' ').slice(0, 160));
  const ld = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Article', headline: y.baslik, description: y.ozet || '', datePublished: y.at, dateModified: y.guncel || y.at, author: { '@type': 'Organization', name: 'PenguLive' }, publisher: { '@type': 'Organization', name: 'PenguLive', logo: { '@type': 'ImageObject', url: 'https://pengulive.com/media/icon.png' } }, mainEntityOfPage: canon }).replace(/</g, '\\u003c');
  const html = (await page.text())
    .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(y.baslik)} · PenguLive</title>`)
    .replace(/<meta name="robots"[^>]*>\s*/, '')
    .replace(/(<meta name="description" content=")[^"]*/, (m, a) => a + desc)
    .replace(/(<meta property="og:title" content=")[^"]*/, (m, a) => a + esc(y.baslik))
    .replace(/(<meta property="og:description" content=")[^"]*/, (m, a) => a + desc)
    .replace(/(<link rel="canonical" href=")[^"]*/, (m, a) => a + canon)
    .replace(/(<meta property="og:url" content=")[^"]*/, (m, a) => a + canon)
    .replace('</head>', () => `<script type="application/ld+json">${ld}</script>\n</head>`)
    .replace('<!--BASLIK-->', () => esc(y.baslik))
    .replace('<!--YAZI-->', () => '<p class="meta">' + tarih(y.at) + (y.guncel ? ' · güncellendi: ' + tarih(y.guncel) : '') + '</p>' + render(y.metin));
  const res = new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=120', ...SEC } });
  waitUntil(cache.put(key, res.clone()));
  return res;
}
