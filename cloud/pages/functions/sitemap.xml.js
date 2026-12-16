// pengulive.com/sitemap.xml: sabit sayfalar + panelden yazılan yazılar + vitrindeki yayıncıların profil sayfaları (Google için)
const API = 'https://pengulive.pengulive-destek.workers.dev/rest/v1/rpc/';
const post = (op) => fetch(API + op, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const x = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
export async function onRequestGet({ request, env, waitUntil }) {
  const cache = caches.default, key = new Request(new URL(request.url).origin + '/__sitemap');
  const hit = await cache.match(key);
  if (hit) return hit;
  let xml = await (await env.ASSETS.fetch(new URL('/sitemap.xml', request.url))).text();
  const [posts, st] = await Promise.all([post('post_list'), post('site_status')]);
  const have = new Set([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]));
  let add = '';
  for (const p of posts || []) { const u = 'https://pengulive.com/yazilar/' + p.slug; if (!have.has(u)) { have.add(u); add += `  <url><loc>${x(u)}</loc><lastmod>${x(String(p.guncel || p.at).slice(0, 10))}</lastmod><changefreq>monthly</changefreq><priority>0.6</priority></url>\n`; } }
  for (const s of (st && st.streamers) || []) { const k = s.twitch || s.kick; if (!k) continue; const u = 'https://pengulive.com/y/' + k; if (!have.has(u)) { have.add(u); add += `  <url><loc>${x(u)}</loc><changefreq>weekly</changefreq><priority>0.5</priority></url>\n`; } }
  xml = xml.replace('</urlset>', add + '</urlset>');
  const res = new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
  waitUntil(cache.put(key, res.clone()));
  return res;
}
