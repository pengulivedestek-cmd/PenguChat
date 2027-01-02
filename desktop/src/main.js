const { app, BrowserWindow, ipcMain, shell, session, net, webContents } = require('electron');

// 🔒 Uygulamanın iç komutlarını (ipc) sadece uygulamanın kendi sayfası çağırabilsin; chat sayfaları
// (Twitch / Kick) ya da başka bir pencere çağıramaz.
{
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, fn) =>
    handle(channel, (e, ...args) => {
      const url = (e.senderFrame && e.senderFrame.url) || '';
      if (!url.startsWith('file://') || !mainWindow || e.sender !== mainWindow.webContents) throw new Error('izinsiz');
      return fn(e, ...args);
    });
}
const path = require('path');
const fs = require('fs');

const FIT_POPUPS_JS = fs.readFileSync(path.join(__dirname, 'fit-popups.js'), 'utf8');
const PICK_USER_JS = fs.readFileSync(path.join(__dirname, 'pick-user.js'), 'utf8');

// Twitch / Kick bazen "Electron" içeren tarayıcıları engelleyebiliyor,
// bu yüzden normal bir Chrome kimliği kullanıyoruz.
const CHROME_UA = `Mozilla/5.0 (${
  process.platform === 'darwin'
    ? 'Macintosh; Intel Mac OS X 10_15_7'
    : process.platform === 'win32'
      ? 'Windows NT 10.0; Win64; x64'
      : 'X11; Linux x86_64'
}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
app.userAgentFallback = CHROME_UA;

// Uygulamanın adı "Dual Chat"ten "PenguChat"e değişti: girişler ve ayarlar
// kaybolmasın diye eski veri klasörünü kullanmaya devam et.
app.setPath('userData', path.join(app.getPath('appData'), 'Dual Chat'));

// Giriş yapılan oturumlar (Twitch + Kick) bu partition'da kalıcı olarak saklanır.
const PARTITION = 'persist:dualchat';

// Uygulama içinde açılmasına izin verilen alan adları (giriş pencereleri vb.)
const INTERNAL_HOSTS = [
  'twitch.tv',
  'kick.com',
  'id.twitch.tv',
  'passport.twitch.tv',
  'accounts.google.com',
  'appleid.apple.com',
  'challenges.cloudflare.com',
];

function isInternal(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false; // şifresiz bağlantıda giriş yapılmasın
    const host = u.hostname;
    return INTERNAL_HOSTS.some((h) => host === h || host.endsWith('.' + h));
  } catch {
    return false;
  }
}

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 480,
    minHeight: 360,
    backgroundColor: '#f0f0f0',
    title: 'PenguLive',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true, // 🔒 sayfa bilgisayara doğrudan erişemez
      webviewTag: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

// Webview'ler (chat panelleri) için güvenlik + pencere açma davranışı
app.on('web-contents-created', (_e, contents) => {
  if (contents.getType() === 'webview') {
    contents.setUserAgent(CHROME_UA);
    // Kullanıcı kartı gibi pencereler dar panelde taşmasın
    contents.on('dom-ready', () => {
      contents.executeJavaScript(FIT_POPUPS_JS).catch(() => {});
      contents.executeJavaScript(PICK_USER_JS).catch(() => {});
    });

    guardNavigation(contents);
    contents.setWindowOpenHandler(({ url }) => {
      if (isInternal(url)) {
        // Giriş / kullanıcı kartı gibi pencereler aynı oturumla uygulama içinde açılır
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 520,
            height: 720,
            autoHideMenuBar: true,
            backgroundColor: '#f0f0f0',
            webPreferences: { partition: PARTITION },
          },
        };
      }
      shell.openExternal(url);
      return { action: 'deny' };
    });
  }
});

// 🔒 Hesap güvenliği: chat panelleri ve giriş pencereleri (adres çubuğu yok) sadece Twitch / Kick /
// giriş sayfalarını açabilir. Başka bir siteye gidilmek istenirse uygulamada değil tarayıcıda açılır;
// böylece uygulamanın içinde sahte bir "giriş yap" sayfası gösterilemez.
// Resmi hesap bağlantısının dönüş sayfaları (kendi sitemiz, sadece /baglan/…)
const isLinkPage = (url) => /^https:\/\/pengulive\.com\/baglan\/(kick|twitch)\/(basla|donus|tamam)(\?|$)/.test(String(url));
function guardNavigation(contents) {
  const block = (e, url) => {
    if (isInternal(url) || isLinkPage(url) || /^(about:blank|data:|blob:)/.test(url)) return;
    e.preventDefault();
    if (/^https?:/.test(url)) shell.openExternal(url);
  };
  contents.on('will-navigate', block);
  contents.on('will-redirect', (e, url, _inPlace, isMainFrame) => { if (isMainFrame) block(e, url); });
}
app.on('web-contents-created', (_e, contents) => {
  // Uygulama içi giriş pencereleri (webview'den açılan) de aynı korumayı alsın
  if (contents.getType() === 'window' && contents.session === session.fromPartition(PARTITION)) guardNavigation(contents);
});
app.whenReady().then(() => {
  // Chat sayfaları kamera / mikrofon / konum / bildirim isteyemesin
  session.fromPartition(PARTITION).setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'));
});

// Webview'lerin güvenli ayarlarla oluşturulmasını garanti et
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (_ev, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    params.partition = PARTITION;
  });
});

// 🔗 Resmi hesap bağlantısı (Kick / Twitch resmi API, pengulive.com sunucusu üzerinden).
// Bilgisayarda sadece bir "bağlantı numarası" saklanır; platform anahtarları sunucuda şifreli durur.
const PL_API = 'https://pengulive.com/api/';
ipcMain.handle('resmi-rpc', async (_e, { op, args } = {}) => {
  if (!/^(baglan_oturum|(kick|tw)_(durum|bilgi|kaydet|ara|cikis))$/.test(String(op))) return { ok: false, err: 'izin yok' };
  try {
    const r = await fetch(PL_API + op, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args || {}) });
    const t = await r.text();
    let j = null;
    try { j = t ? JSON.parse(t) : null; } catch {}
    return r.ok ? { ok: true, data: j } : { ok: false, err: (j && j.message) || 'Sunucu hatası (' + r.status + ')' };
  } catch {
    return { ok: false, err: 'İnternet bağlantısı yok' };
  }
});
// Kick / Twitch izin sayfası küçük bir pencerede (aynı oturum: girişliyse sadece "İzin ver"); "bağlandı" gelince kapanır
ipcMain.handle('resmi-baglan', (_e, { p, c } = {}) => new Promise((resolve) => {
  if (!['kick', 'twitch'].includes(p) || !/^[A-Za-z0-9_-]{40,64}$/.test(String(c || '')) || !mainWindow) return resolve(false);
  const w = new BrowserWindow({ width: 520, height: 760, parent: mainWindow, autoHideMenuBar: true, backgroundColor: '#f0f0f0', title: (p === 'kick' ? 'Kick' : 'Twitch') + ' resmi bağlantı', webPreferences: { partition: PARTITION } });
  let ok = false;
  const chk = (_ev, u) => {
    if (!ok && String(u).startsWith('https://pengulive.com/baglan/' + p + '/tamam')) { ok = true; setTimeout(() => !w.isDestroyed() && w.close(), 1200); }
  };
  w.webContents.on('did-navigate', chk);
  w.webContents.on('did-redirect-navigation', chk);
  w.on('closed', () => resolve(ok));
  w.loadURL('https://pengulive.com/baglan/' + p + '/basla?c=' + encodeURIComponent(c));
}));

ipcMain.handle('set-always-on-top', (_e, value) => {
  if (!mainWindow) return false;
  mainWindow.setAlwaysOnTop(!!value, 'floating');
  return mainWindow.isAlwaysOnTop();
});

ipcMain.handle('set-opacity', (_e, value) => {
  if (!mainWindow) return;
  const v = Math.min(1, Math.max(0.3, Number(value) || 1));
  mainWindow.setOpacity(v);
});

ipcMain.handle('open-external', (_e, url) => {
  if (typeof url === 'string' && /^https:\/\//.test(url)) shell.openExternal(url);
});

// Pencere içi kutulara (sorun bildir vb.) klavye odağını geri ver: Windows'ta bir chat paneli
// odaktayken açılan kutulara yazılamayabiliyor.
ipcMain.handle('focus-host', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  // Windows'ta odak bazen chat panelinde (webview) takılı kalıyor: pencereyi ve ana sayfayı yeniden odakla
  if (!mainWindow.isFocused()) mainWindow.focus();
  mainWindow.webContents.focus();
});

// Chat paneline tıklanınca klavyeyi gerçekten o panele ver. Windows'ta kutu seçili görünüp
// yazılanlar gitmeyebiliyor (özellikle bir pencere açılıp kapandıktan sonra).
let lastGuestFocus = 0;
ipcMain.handle('focus-guest', (_e, id) => {
  if (Date.now() - lastGuestFocus < 300) return; // odak olayları birbirini tetiklemesin
  lastGuestFocus = Date.now();
  const wc = webContents.fromId(id);
  if (!wc || wc.isDestroyed() || !mainWindow || wc.hostWebContents !== mainWindow.webContents) return;
  if (!mainWindow.isFocused()) mainWindow.focus();
  wc.focus();
});

// 🔑 Hesabım: Twitch / Kick giriş sayfası ayrı pencerede, chat'lerle aynı oturumda (bir kez giriş, her kanalda geçerli)
const LOGIN_URLS = { twitch: 'https://www.twitch.tv/login', kick: 'https://kick.com/terms-of-service' };
ipcMain.handle('open-login', (_e, p) => {
  const url = LOGIN_URLS[p];
  if (!url || !mainWindow) return false;
  const w = new BrowserWindow({ width: 520, height: 760, parent: mainWindow, autoHideMenuBar: true, backgroundColor: '#f0f0f0', title: (p === 'kick' ? 'Kick' : 'Twitch') + ' girişi', webPreferences: { partition: PARTITION } });
  w.loadURL(url);
  // Twitch: giriş tamamlanıp ana sayfaya geçince pencere kendiliğinden kapanır
  w.webContents.on('did-navigate', (_ev, u) => { if (p === 'twitch' && /^https:\/\/www\.twitch\.tv\/?(\?|$)/.test(u)) setTimeout(() => !w.isDestroyed() && w.close(), 800); });
  // Kick: /login adresi ana sayfayı açıyor, giriş penceresini biz açarız; giriş yapılınca pencere kapanır
  if (p === 'kick') {
    w.webContents.on('did-finish-load', () => {
      w.webContents.executeJavaScript(`(function(){ var n = 0, t = setInterval(function(){
        if (document.querySelector('input[type=password]') || ++n > 30) return clearInterval(t);
        var b = document.querySelector('[data-testid="login"]'); if (b) b.click(); }, 700);
        setInterval(function(){ document.querySelectorAll('video').forEach(function(v){ v.muted = true; if (!v.paused) v.pause(); }); }, 500); })()`).catch(() => {});
    });
    const iv = setInterval(async () => {
      if (w.isDestroyed()) return clearInterval(iv);
      const c = await w.webContents.session.cookies.get({ url: 'https://kick.com', name: 'session_token' }).catch(() => []);
      if (c.length) { clearInterval(iv); setTimeout(() => !w.isDestroyed() && w.close(), 1500); }
    }, 2000);
    w.on('closed', () => clearInterval(iv));
  }
  w.on('closed', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('login-closed', p); });
  return true;
});

// 🚪 Tek siteden çık (twitch.tv ya da kick.com): o sitenin çerezleri ve sayfa verileri silinir, diğeri kalır
ipcMain.handle('logout-one', async (_e, p) => {
  const domain = p === 'kick' ? 'kick.com' : 'twitch.tv';
  const ses = session.fromPartition(PARTITION);
  const cookies = await ses.cookies.get({});
  for (const c of cookies.filter((c) => (c.domain || '').replace(/^\./, '').endsWith(domain))) {
    const host = (c.domain || '').replace(/^\./, '');
    await ses.cookies.remove((c.secure ? 'https://' : 'http://') + host + (c.path || '/'), c.name).catch(() => {});
  }
  for (const o of ['https://' + domain, 'https://www.' + domain]) await ses.clearStorageData({ origin: o }).catch(() => {});
  return true;
});

ipcMain.handle('logout-all', async () => {
  await session.fromPartition(PARTITION).clearStorageData();
});

// ---------- Güncelleme ----------
const RELEASE_BASE = 'https://github.com/pengulivedestek-cmd/PenguChat/releases/latest/download';
const IS_PORTABLE = !!process.env.PORTABLE_EXECUTABLE_DIR;
let updateState = { state: 'idle', current: app.getVersion() };

function sendUpdate(patch) {
  updateState = { ...updateState, ...patch };
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-status', updateState);
}

function newer(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

let autoUpdater = null;
function setupAutoUpdater() {
  if (IS_PORTABLE || !app.isPackaged) return;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch {
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => sendUpdate({ state: 'checking' }));
  autoUpdater.on('update-available', (i) => sendUpdate({ state: 'downloading', version: i.version, percent: 0 }));
  autoUpdater.on('update-not-available', () => sendUpdate({ state: 'latest' }));
  autoUpdater.on('download-progress', (p) => sendUpdate({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => sendUpdate({ state: 'ready', version: i.version }));
  autoUpdater.on('error', (e) => sendUpdate({ state: 'error', message: String(e?.message || e) }));
}

async function checkForUpdates() {
  if (!app.isPackaged) return sendUpdate({ state: 'latest' });
  if (autoUpdater) {
    if (updateState.state === 'downloading' || updateState.state === 'ready') return;
    return autoUpdater.checkForUpdates().catch((e) => sendUpdate({ state: 'error', message: String(e?.message || e) }));
  }
  // Kurulumsuz (portable) sürüm kendini değiştiremez: yeni sürüm varsa indirme linki gösterilir
  try {
    sendUpdate({ state: 'checking' });
    const res = await net.fetch(`${RELEASE_BASE}/latest.yml`, { cache: 'no-store' });
    const text = await res.text();
    const version = (text.match(/^version:\s*['"]?([\d.]+)/m) || [])[1];
    if (version && newer(version, app.getVersion())) sendUpdate({ state: 'portable-available', version });
    else sendUpdate({ state: 'latest' });
  } catch (e) {
    sendUpdate({ state: 'error', message: String(e?.message || e) });
  }
}

// ---------- Sorun bildir ----------
// Supabase projesi. Anahtar herkese açık "anon" anahtarı; gelen sorunlar
// yalnızca yönetici şifresiyle okunabilir (şifre sunucuda kontrol edilir).
const REPORT_API = {
  url: process.env.PENGU_REPORT_URL || 'https://squocugdzebbfovvibmq.supabase.co',
  key: process.env.PENGU_REPORT_KEY || 'sb_publishable_vn8KFF_4jSrzvIa9jPNUIw_YC4dtKjq',
};

async function reportRpc(fn, args) {
  if (!/^https?:\/\//.test(REPORT_API.url)) throw new Error('Sorun bildirme henüz ayarlanmadı');
  const res = await net.fetch(`${REPORT_API.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: REPORT_API.key,
      Authorization: `Bearer ${REPORT_API.key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  if (!res.ok) {
    if (/yetkisiz/.test(text)) throw new Error('Şifre yanlış');
    throw new Error(`Sunucu hatası (${res.status})`);
  }
  return text ? JSON.parse(text) : null;
}

function reportHandler(fn) {
  return async (...a) => {
    try {
      return { ok: true, data: await fn(...a) };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  };
}

// Cihaz: Windows 10 / 11 + sürüm (hata kaydı ve sorun bildiriminde görünür). Windows 11'in iç sürümü de 10.0 başlar; 22000 ve sonrası 11'dir.
// Sorun bildiriminde sadece işletim sistemi adı yazılır (sürüm / cihaz bilgisi gönderilmez)
function deviceName() {
  return process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'Mac' : 'Linux';
}

ipcMain.handle('report-send', reportHandler(async (_e, { message, contact, token }) => {
  const args = {
    p_message: String(message || '').slice(0, 2000),
    p_contact: String(contact || '').slice(0, 100),
    p_version: app.getVersion(),
    p_platform: deviceName(),
  };
  try {
    return await reportRpc('submit_report', { ...args, p_token: String(token || '') });
  } catch (e) {
    // Sunucu eski kurulumdaysa (durum takibi yok) tokensız gönder
    if (/\(404\)/.test(String(e.message))) return reportRpc('submit_report', args);
    throw e;
  }
}));
ipcMain.handle('report-mine', reportHandler((_e, token) => reportRpc('my_reports', { p_token: String(token || '') })));
ipcMain.handle('report-set-status', reportHandler((_e, { password, id, status, note }) =>
  reportRpc('set_report_status', { p_password: String(password || ''), p_id: Number(id), p_status: String(status), p_note: String(note || '').slice(0, 1000) })));
ipcMain.handle('report-log', reportHandler((_e, password) => reportRpc('get_log', { p_password: String(password || '') })));
// Yetki sistemi: yalnızca bu fonksiyonlar çağrılabilir
const ROLE_FNS = ['app_status', 'set_maintenance', 'set_announcement', 'target_record', 'log_error', 'get_errors', 'clear_errors', 'my_roles', 'list_roles', 'set_role', 'role_mod_log', 'role_reports', 'role_set_status', 'list_pro', 'set_pro', 'remove_pro', 'set_pro_open'];
ipcMain.handle('rpc', reportHandler((_e, { fn, args }) => {
  if (!ROLE_FNS.includes(fn)) throw new Error('izin yok');
  return reportRpc(fn, args || {});
}));
ipcMain.handle('report-modlog', reportHandler((_e, password) => reportRpc('get_mod_log', { p_password: String(password || '') })));
ipcMain.handle('mod-action', reportHandler(async (_e, a) => {
  const args = {
    p_client: String(a.client || ''),
    p_mod_twitch: String(a.twitch || '').slice(0, 40),
    p_mod_kick: String(a.kick || '').slice(0, 40),
    p_platform: String(a.platform),
    p_action: String(a.action),
    p_target: String(a.target || '').slice(0, 40),
    p_secs: a.secs ? Number(a.secs) : null,
    p_ok: !!a.ok,
  };
  // Nereden yapıldı: pc-app (uygulamanın tuşu) / pc-site (Twitch'in, Kick'in kendi tuşu)
  try {
    return await reportRpc('log_mod_action', { ...args, p_source: String(a.source || 'pc-app').slice(0, 20) });
  } catch (e) {
    if (/\(404\)/.test(String(e.message))) return reportRpc('log_mod_action', args); // sunucu henüz eski
    throw e;
  }
}));
ipcMain.handle('report-is-admin', reportHandler((_e, password) => reportRpc('is_admin', { p_password: String(password || '') })));
ipcMain.handle('report-list', reportHandler((_e, password) => reportRpc('get_reports', { p_password: String(password || '') })));
ipcMain.handle('report-delete', reportHandler((_e, { password, id }) =>
  reportRpc('delete_report', { p_password: String(password || ''), p_id: Number(id) })));

// Sonuç (autoUpdater'ın döndürdüğü nesne) pencereye gönderilemiyor: sadece başlat, durum ayrıca bildirilir
ipcMain.handle('update-check', () => {
  Promise.resolve().then(checkForUpdates).catch(() => {});
});
ipcMain.handle('update-status', () => updateState);
ipcMain.handle('update-install', () => {
  if (updateState.state === 'ready' && autoUpdater) {
    autoUpdater.quitAndInstall(true, true);
  } else if (updateState.state === 'portable-available') {
    shell.openExternal(`${RELEASE_BASE}/PenguChat-Setup.exe`);
  }
});

app.whenReady().then(() => {
  createWindow();
  setupAutoUpdater();
  mainWindow.webContents.once('did-finish-load', () => {
    setTimeout(checkForUpdates, 3000);
  });
  setInterval(checkForUpdates, 30 * 60 * 1000);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
