// Vitrindeki yayıncıların profil fotoğrafını Twitch'ten (yoksa Kick'ten) indirir:
// docs/media/yayinci/<ad>.jpg ve docs/yayincilar.json içindeki "foto" alanı güncellenir.
// "foto_elle": true olan yayıncının fotoğrafına dokunulmaz (elle konmuş fotoğraf).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const LIST = 'docs/yayincilar.json';
const DIR = 'docs/media/yayinci';
mkdirSync(DIR, { recursive: true });
const list = JSON.parse(readFileSync(LIST, 'utf8'));
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36' };

async function twitchPic(login) {
  const r = await fetch('https://gql.twitch.tv/gql', {
    method: 'POST',
    headers: { 'Client-Id': 'kimne78kx3ncx6brgo4mv6wki5h1ko', 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'query($l:String!){user(login:$l){profileImageURL(width:600)}}', variables: { l: login } }),
  });
  const j = await r.json();
  return j?.data?.user?.profileImageURL || null;
}
async function decapiPic(login) {
  const r = await fetch('https://decapi.me/twitch/avatar/' + encodeURIComponent(login), { headers: UA });
  const t = (await r.text()).trim();
  return /^https:\/\//.test(t) ? t : null;
}
async function kickPic(slug) {
  const r = await fetch('https://kick.com/api/v2/channels/' + encodeURIComponent(slug), { headers: { ...UA, Accept: 'application/json' } });
  if (!r.ok) return null;
  const j = await r.json();
  return j?.user?.profile_pic || null;
}
let changed = false;
for (const y of list) {
  if (y.foto_elle) continue;
  const name = String(y.ad || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!name) continue;
  let url = null;
  try { if (y.twitch) url = await twitchPic(y.twitch); } catch (e) { console.log(y.ad, 'twitch:', e.message); }
  try { if (!url && y.twitch) url = await decapiPic(y.twitch); } catch (e) { console.log(y.ad, 'decapi:', e.message); }
  try { if (!url && y.kick) url = await kickPic(y.kick); } catch (e) { console.log(y.ad, 'kick:', e.message); }
  if (!url) { console.log(y.ad, ': fotoğraf bulunamadı'); continue; }
  let img;
  try { img = await fetch(url, { headers: UA }); } catch (e) { console.log(y.ad, ': indirilemedi', e.message); continue; }
  if (!img.ok) { console.log(y.ad, ': indirilemedi', img.status); continue; }
  const buf = Buffer.from(await img.arrayBuffer());
  const ext = /png/i.test(img.headers.get('content-type') || '') ? 'png' : 'jpg';
  const file = `${DIR}/${name}.${ext}`;
  let old = null;
  try { old = readFileSync(file); } catch {}
  if (!old || !old.equals(buf)) { writeFileSync(file, buf); changed = true; }
  const rel = `media/yayinci/${name}.${ext}`;
  if (y.foto !== rel) { y.foto = rel; changed = true; }
  console.log(y.ad, ': tamam', url);
}
if (changed) writeFileSync(LIST, JSON.stringify(list, null, 2) + '\n');
console.log(changed ? 'değişti' : 'değişiklik yok');
