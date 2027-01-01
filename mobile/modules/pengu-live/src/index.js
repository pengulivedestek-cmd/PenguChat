// 📡 Telefondan yayın: Android'deki PenguLive görünümü (kamera önizlemesi + Twitch / Kick'e yayın)
import { requireNativeModule, requireNativeView } from 'expo';

export const PenguLiveView = requireNativeView('PenguLive');
const mod = requireNativeModule('PenguLive');
// Galeriden seçilen resmi uygulamanın kendi klasörüne kopyalar → dosya yolu
export const importImage = (uri) => mod.importImage(uri);
export const deleteImage = (path) => mod.deleteImage(path);
// Resim / ses klasörünün bugünkü yolu (iPhone'da güncellemeden sonra değişebilir)
export const overlayDir = () => { try { return mod.overlayDir ? mod.overlayDir() : ''; } catch { return ''; } };
// 🚪 Bir sitenin (twitch.tv / kick.com) oturumunu siler: o hesaptan çıkış
export const logout = (domain) => (mod.logout ? mod.logout(domain) : Promise.resolve(false));
// iPhone: kamera + mikrofon izni (Android'de PermissionsAndroid kullanılır)
export const requestPermissions = () => (mod.requestPermissions ? mod.requestPermissions() : Promise.resolve(true));
