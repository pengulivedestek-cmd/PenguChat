// 🔗 Resmi hesap bağlantısı (Kick ve Twitch'in resmi API'si, pengulive.com sunucusu üzerinden).
// Telefonda sadece bir "bağlantı numarası" saklanır; Kick / Twitch anahtarları sunucuda şifreli durur, telefona gelmez.
// Platformların site içi yolları değişse de başlık / kategori kaydetme bozulmaz. Bağlı değilse eski yol kullanılır.
import AsyncStorage from '@react-native-async-storage/async-storage';

const API = 'https://pengulive.com/api/';
const KEY = 'penguchat:kickResmi'; // aynı numara iki platform için de kullanılır
const OP = { kick: 'kick', twitch: 'tw' };
export const TAMAM = (p) => 'https://pengulive.com/baglan/' + p + '/tamam';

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
export async function cihaz(create) {
  let c = await AsyncStorage.getItem(KEY).catch(() => null);
  if (!c && create) {
    c = (await rpc('baglan_oturum')).c;
    await AsyncStorage.setItem(KEY, c).catch(() => {});
  }
  return c || '';
}
export const baglanUrl = (p, c) => 'https://pengulive.com/baglan/' + p + '/basla?c=' + encodeURIComponent(c);
export async function durum(p) {
  if (!OP[p]) return { bagli: false };
  const c = await cihaz(false);
  if (!c) return { bagli: false };
  try { return await rpc(OP[p] + '_durum', { p_c: c }); } catch { return { bagli: false, hata: true }; }
}
export const baglantiYok = (e) => /bağlantı yok/.test(String((e && e.message) || ''));
export async function bilgi(p) {
  return rpc(OP[p] + '_bilgi', { p_c: await cihaz(false) });
}
export async function kaydet(p, title, cat) {
  return rpc(OP[p] + '_kaydet', { p_c: await cihaz(false), p_title: title, p_cat: cat && cat.id ? String(cat.id) : '' });
}
export async function ara(p, q) {
  return rpc(OP[p] + '_ara', p === 'twitch' ? { p_c: await cihaz(false), p_q: q } : { p_q: q });
}
export async function cikis(p) {
  const c = await cihaz(false);
  if (c) await rpc(OP[p] + '_cikis', { p_c: c }).catch(() => {});
}

// ---- 🎛️ Yayın kumandası (aynı hesaba resmi bağlı başka telefon yayını yönetir) ----
export async function kumandaYayinda(state) {
  const c = await cihaz(false);
  if (!c) return { cmds: [] };
  return rpc('kumanda_yayinda', state === undefined ? { p_c: c } : { p_c: c, p_state: state });
}
export async function kumandaKapat() {
  const c = await cihaz(false);
  if (c) await rpc('kumanda_kapat', { p_c: c }).catch(() => {});
}
export async function kumandaDurum() {
  const c = await cihaz(false);
  if (!c) return { bagli: false };
  return rpc('kumanda_durum', { p_c: c });
}
export async function kumandaKomut(cmd) {
  return rpc('kumanda_komut', { p_c: await cihaz(false), p_cmd: cmd });
}
// Eşleştirme kodu (annesinin kendi hesabı olsa da kodla kumanda edebilir)
export async function kumandaKod() {
  return rpc('kumanda_kod', { p_c: await cihaz(true) });
}
export async function kumandaEslestir(kod, ad) {
  return rpc('kumanda_eslestir', { p_c: await cihaz(true), p_kod: kod, p_ad: ad });
}
export async function kumandaEslesmeler() {
  const c = await cihaz(false);
  return c ? rpc('kumanda_eslesmeler', { p_c: c }) : [];
}
export async function kumandaEslesmeSil(id) {
  return rpc('kumanda_eslesme_sil', { p_c: await cihaz(false), p_id: id });
}
export async function kumandaAyril() {
  const c = await cihaz(false);
  if (c) await rpc('kumanda_ayril', { p_c: c });
}
