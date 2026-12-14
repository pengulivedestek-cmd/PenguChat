import AsyncStorage from '@react-native-async-storage/async-storage';

// Sorun bildir — Supabase ayarları (desktop/src/main.js içindeki REPORT_API ile aynı olmalı).
// Anahtar herkese açık "anon" anahtarı; gelen sorunlar yalnızca yönetici şifresiyle okunabilir.
export const REPORT_API = {
  url: 'https://squocugdzebbfovvibmq.supabase.co',
  key: 'sb_publishable_vn8KFF_4jSrzvIa9jPNUIw_YC4dtKjq',
};

// Sahibin hesapları (küçük harfle): bu hesaplarla girilince 📥 tuşu kendiliğinden çıkar.
export const OWNER_ACCOUNTS = { twitch: ['h1raeth0_'], kick: ['h1raeth0'] };

export async function reportRpc(fn, args) {
  if (!/^https?:\/\//.test(REPORT_API.url)) throw new Error('Sorun bildirme henüz ayarlanmadı');
  let res;
  try {
    res = await fetch(`${REPORT_API.url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        apikey: REPORT_API.key,
        Authorization: `Bearer ${REPORT_API.key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
    });
  } catch {
    throw new Error('İnternet bağlantısı yok');
  }
  const text = await res.text();
  if (!res.ok) {
    if (/yetkisiz/.test(text)) throw new Error('Şifre yanlış');
    throw new Error(`Sunucu hatası (${res.status})`);
  }
  return text ? JSON.parse(text) : null;
}

// Mod işlemleri (yalnızca yöneticinin ekranında görünür)
// Oturum numarası: uygulama her açıldığında yeniden üretilir, cihazda saklanmaz; cihazı tanımlamaz,
// sadece sunucudaki kötüye kullanım sınırı için. (Eski sürümlerin sakladığı kalıcı numara silinir.)
AsyncStorage.removeItem('penguchat:clientId').catch(() => {});
let cachedId = '';
export async function clientId() {
  if (!cachedId) {
    const hex = () => Math.random().toString(16).slice(2).padEnd(13, '0');
    cachedId = ('s' + hex() + hex()).slice(0, 24);
  }
  return cachedId;
}
// p_source: tel-app (uygulamanın tuşu) / tel-site (Twitch'in, Kick'in kendi tuşu)
export async function logModAction(info) {
  const { p_source = 'tel-app', ...rest } = info;
  const args = { p_client: await clientId(), ...rest };
  try {
    await reportRpc('log_mod_action', { ...args, p_source });
  } catch (e) {
    if (/\(404\)/.test(String(e && e.message))) reportRpc('log_mod_action', args).catch(() => {}); // sunucu henüz eski
  }
}

const reportedErrors = new Map();
// Otomatik hata kaydı: aynı hata 10 dakikada bir kez gönderilir (yöneticinin ⚠️ Hatalar sekmesine düşer)
export async function logError(info) {
  const key = info.p_kind + '|' + info.p_detail;
  if (Date.now() - (reportedErrors.get(key) || 0) < 10 * 60 * 1000) return;
  reportedErrors.set(key, Date.now());
  try {
    await reportRpc('log_error', { p_client: await clientId(), ...info, p_detail: String(info.p_detail || '').slice(0, 500) });
  } catch {}
}
