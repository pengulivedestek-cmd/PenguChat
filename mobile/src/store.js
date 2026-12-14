// Bu sürüm nereden kuruldu? Google Play derlemesinde (.github/workflows/play-aab.yml) true yapılır.
// Play'den kurulan uygulama kendi kendini güncelleyemez (Google kuralı): güncelleme Play Store'dan gelir.
export const FROM_PLAY = false;
export const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.dualchat.mobile';

// Mağaza sürümünü kontrol: mağazadaki sürüm telefondakinden yeniyse "Güncelle" bandı çıkar, dokununca mağaza açılır.
// iPhone: App Store'daki sürüm Apple'ın herkese açık arama servisinden okunur (onaylanınca kendiliğinden güncellenir).
// Android (Play): sürüm docs/surum.json dosyasından okunur (Play'e yeni sürüm çıkınca bu dosya güncellenir).
export const APP_STORE_ID = '6837653168';
export const SURUM_URL = 'https://pengulivedestek-cmd.github.io/PenguChat/surum.json';
export const APP_STORE_URL = `itms-apps://apps.apple.com/app/id${APP_STORE_ID}`;
export const APP_STORE_WEB = `https://apps.apple.com/app/id${APP_STORE_ID}`;
export const PLAY_MARKET = 'market://details?id=com.dualchat.mobile';

export async function storeVersion(os) {
  if (os === 'ios') {
    try {
      const r = await fetch(`https://itunes.apple.com/lookup?id=${APP_STORE_ID}&country=tr&t=${Date.now()}`);
      const j = await r.json();
      const v = j && j.results && j.results[0] && j.results[0].version;
      if (v) return String(v);
    } catch {}
    return null; // App Store'da henüz yoksa band çıkmaz
  }
  try {
    const r = await fetch(`${SURUM_URL}?t=${Date.now()}`);
    const j = await r.json();
    return j && j.play ? String(j.play) : null;
  } catch {
    return null;
  }
}
