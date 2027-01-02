// 🔗 Kick resmi hesap bağlantısı (Kick'in resmi API'si, pengulive.com sunucusu üzerinden).
// Telefonda sadece bir "bağlantı numarası" saklanır; Kick anahtarları sunucuda şifreli durur, telefona gelmez.
// Kick sitesinin iç yolları değişse de başlık / kategori kaydetme bozulmaz. Bağlı değilse eski yol kullanılır.
import AsyncStorage from '@react-native-async-storage/async-storage';

const API = 'https://pengulive.com/api/';
const KEY = 'penguchat:kickResmi';
export const KICK_TAMAM = 'https://pengulive.com/baglan/kick/tamam';

async function rpc(op, args) {
  let r;
  try {
    r = await fetch(API + op, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args || {}) });
  } catch {
    throw new Error('İnternet bağlantısı yok');
  }
  const t = await r.text();
  let j = null;
  try { j = t ? JSON.parse(t) : null; } catch {}
  if (!r.ok) {
    const e = new Error((j && j.message) || 'Sunucu hatası (' + r.status + ')');
    e.status = r.status;
    throw e;
  }
  return j;
}
// Bağlantı numarası (yoksa ve isteniyorsa yeni alınır)
export async function kickCihaz(create) {
  let c = await AsyncStorage.getItem(KEY).catch(() => null);
  if (!c && create) {
    c = (await rpc('baglan_oturum')).c;
    await AsyncStorage.setItem(KEY, c).catch(() => {});
  }
  return c || '';
}
export const kickBaglanUrl = (c) => 'https://pengulive.com/baglan/kick/basla?c=' + encodeURIComponent(c);
export async function kickDurum() {
  const c = await kickCihaz(false);
  if (!c) return { bagli: false };
  try { return await rpc('kick_durum', { p_c: c }); } catch { return { bagli: false, hata: true }; }
}
export const baglantiYok = (e) => /bağlantı yok/.test(String((e && e.message) || ''));
export async function kickBilgi() {
  return rpc('kick_bilgi', { p_c: await kickCihaz(false) });
}
export async function kickKaydet(title, cat) {
  return rpc('kick_kaydet', { p_c: await kickCihaz(false), p_title: title, p_cat: cat && cat.id ? Number(cat.id) : 0 });
}
export async function kickCikis() {
  const c = await kickCihaz(false);
  if (c) await rpc('kick_cikis', { p_c: c }).catch(() => {});
  await AsyncStorage.removeItem(KEY).catch(() => {});
}
