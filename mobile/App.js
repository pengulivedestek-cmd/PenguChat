import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { PLATFORMS, cleanChannel, hasLink, isInternalUrl, parseTargets } from './src/links';
import { FIT_POPUPS_JS, PICK_USER_JS } from './src/injected';
import { WS_SNIFF_JS } from './src/wsSniff';
import LiveScreen, { InfoSheet } from './src/LiveScreen';
import { ResmiBaglanView, useResmi } from './src/ResmiBaglan';
import * as KR from './src/kickResmi';
import Kumanda from './src/Kumanda';
import ReportModal, { applyModalTheme, countNew, hasMineNews, loadAdmin, storeAdmin } from './src/ReportModal';
const { themeFrom, PRESETS: THEME_PRESETS, DEFAULT: THEME_DEFAULT } = require('./src/theme');
const EV = require('./src/events');
const { PRO_TEXT } = require('./src/LiveScreen');
// Telefon (App Store / Google Play): ücretli özellik yalnızca mağazanın kendi ödemesiyle açılabilir.
// Mağaza ödemesi eklenene kadar telefonda her şey ücretsiz ve herkese açık, Pro yazısı görünmez.
const IOS_FREE = Platform.OS === 'ios' || Platform.OS === 'android';
const { FROM_PLAY, PLAY_URL, PLAY_MARKET, APP_STORE_URL, APP_STORE_WEB, storeVersion } = require('./src/store');
// Mağazadan kurulan sürüm (iPhone ya da Google Play): güncelleme mağazadan gelir
const FROM_STORE = Platform.OS === 'ios' || (Platform.OS === 'android' && FROM_PLAY);
const openStore = () =>
  Platform.OS === 'ios'
    ? Linking.openURL(APP_STORE_URL).catch(() => Linking.openURL(APP_STORE_WEB))
    : Linking.openURL(PLAY_MARKET).catch(() => Linking.openURL(PLAY_URL));
const EV_KEY = 'penguchat:events';
const SL_KEY = 'penguchat:slToken';
// Gerçek platform logoları
const PLAT_IMG = { twitch: require('./assets/logo-twitch.png'), kick: require('./assets/logo-kick.png'), streamlabs: require('./assets/logo-streamlabs.png') };
import { OWNER_ACCOUNTS, logError, logModAction, reportRpc } from './src/report';

// Cihaz: işletim sistemi + model (hata kaydı ve sorun bildiriminde görünür). Örn: "android 14 · SM-A546B"
// Hata kayıtlarında sadece "Android" ya da "iPhone" yazılır (cihaz modeli gönderilmez)
const DEVICE = Platform.OS === 'ios' ? 'iPhone' : 'Android';

const STORE_KEY = 'dualchat:settings';
const RELEASE_BASE = 'https://github.com/pengulivedestek-cmd/PenguChat/releases/latest/download';
const APP_VERSION = Constants.expoConfig?.version || '0.0.0';

function isNewer(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

// En son sürümü Releases sayfasındaki latest.yml'den okur
async function fetchLatestVersion() {
  const res = await fetch(`${RELEASE_BASE}/latest.yml?t=${Date.now()}`);
  if (!res.ok) return null;
  const text = await res.text();
  return (text.match(/^version:\s*['"]?([\d.]+)/m) || [])[1] || null;
}
const KEYS = ['twitch', 'kick'];

const DEFAULTS = {
  twitch: '',
  kick: '',
  layout: 'split', // split = iki chat aynı ekranda, tabs = sekmeli
  themeColor: '#ffffff', // 🎨 renk teması (varsayılan beyaz)
  topCollapsed: false, // üstteki link kutusu + tuşlar gizli mi (chat'lere daha çok yer)
  tab: 'twitch',
  zoom: { twitch: 1, kick: 1 },
  timeoutSecs: 0,
};

// Chat sayfalarının telefonda mobil siteye yönlenmemesi için masaüstü tarayıcı kimliği.
// (Kendi motoruyla uyumlu olsun diye iOS'ta Safari, Android'de Chrome.)
// Android'de Chrome sürümü telefonun gerçek WebView sürümünden alınır: sabit eski bir sürüm yazmak
// Twitch / Kick'in bot korumasına takılıyor ("çok fazla giriş denemesi", "veri yüklenemedi").
const desktopChromeUa = (ver) => `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${ver} Safari/537.36`;
let USER_AGENT =
  Platform.OS === 'ios'
    ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
    : desktopChromeUa('130.0.0.0');
// Telefonun WebView kimliğini okuyan görünmez sayfa
const UA_PROBE_HTML = '<html><body><script>window.ReactNativeWebView.postMessage(navigator.userAgent)</script></body></html>';

// Masaüstü sayfası telefon ekranına sığsın (aksi halde yazılar minicik görünür)
const VIEWPORT_JS = `
(function () {
  function fix() {
    var m = document.querySelector('meta[name=viewport]');
    if (!m) { m = document.createElement('meta'); m.name = 'viewport'; (document.head || document.documentElement).appendChild(m); }
    m.content = 'width=device-width, initial-scale=1, maximum-scale=1';
  }
  fix();
  document.addEventListener('DOMContentLoaded', fix);
})();
true;
`;
const zoomJs = (z) =>
  `document.documentElement.style.zoom = '${z}'; true;`;

export default function App() {
  // Açılış ekranı en dıştaki düz kutunun içinde: bütün ekranı (saat çubuğu dahil) kaplasın
  return (
    <View style={{ flex: 1, backgroundColor: '#0e1726' }}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        <SafeAreaView style={styles.root} edges={['top', 'bottom', 'left', 'right']}>
          <PenguChat />
        </SafeAreaView>
      </SafeAreaProvider>
      <Splash />
    </View>
  );
}

// 🐧 Açılış ekranı: uygulama açılınca logo kısa süre görünür, sonra yavaşça kaybolur (arkada chat'ler yüklenir)
function Splash() {
  const [show, setShow] = useState(true);
  const fade = useRef(new Animated.Value(1)).current;
  const pop = useRef(new Animated.Value(0.85)).current;
  useEffect(() => {
    Animated.spring(pop, { toValue: 1, friction: 5, useNativeDriver: true }).start();
    const t = setTimeout(() => {
      Animated.timing(fade, { toValue: 0, duration: 450, useNativeDriver: true }).start(() => setShow(false));
    }, 1400);
    return () => clearTimeout(t);
  }, [fade, pop]);
  if (!show) return null;
  return (
    <Animated.View pointerEvents="none" style={[SPLASH.wrap, { opacity: fade }]}>
      <Animated.Image source={require('./assets/icon.png')} style={[SPLASH.logo, { transform: [{ scale: pop }] }]} />
      <Text style={SPLASH.name}>PenguLive</Text>
    </Animated.View>
  );
}
const SPLASH = StyleSheet.create({
  wrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#0e1726', alignItems: 'center', justifyContent: 'center', zIndex: 999, elevation: 999 },
  logo: { width: 168, height: 168, borderRadius: 38 },
  name: { color: '#fff', fontSize: 30, fontWeight: '800', marginTop: 18, letterSpacing: 0.5 },
});

function PenguChat() {
  const [s, setS] = useState(DEFAULTS);
  // 🎨 Renk teması: renk değişince stiller çizimden önce yenilenir
  const themeApplied = useRef(null);
  if (themeApplied.current !== s.themeColor) {
    applyThemeColors(s.themeColor);
    themeApplied.current = s.themeColor;
  }
  const [themeOpen, setThemeOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 📖 Ekran rehberi: gerçek ekranın üstünde tuşları tek tek gösterir (ilk açılışta ve Hesabım → Nasıl kullanılır?)
  const [coachOpen, setCoachOpen] = useState(false);
  const [accOpen, setAccOpen] = useState(false); // 🔑 Hesaplarım: Twitch / Kick'e uygulamadan bir kez giriş
  const coachRefs = useRef({});
  const actX = useRef({});
  const actScroll = useRef(null);
  const reg = (key) => ({ cref: (r) => { coachRefs.current[key] = r; }, onLay: (e) => { actX.current[key] = e.nativeEvent.layout.x; } });
  // 🔔 Etkinlikler (abone, hediye abone, bit, Kicks, bağış, takip, baskın)
  const evStore = useRef(EV.makeStore(150)).current;
  const [events, setEvents] = useState([]);
  const [evOpen, setEvOpen] = useState(false);
  const [evToast, setEvToast] = useState(null);
  const [slToken, setSlToken] = useState('');
  const [slState, setSlState] = useState('off');
  const evOpenRef = useRef(false);
  evOpenRef.current = evOpen;
  const evSaveT = useRef(null);
  const evToastT = useRef(null);
  useEffect(() => {
    AsyncStorage.multiGet([EV_KEY, SL_KEY]).then((r) => {
      try { evStore.load(JSON.parse(r[0][1] || '[]')); setEvents(evStore.list); } catch {}
      setSlToken(r[1][1] || '');
    }).catch(() => {});
  }, []);
  const addEvent = useCallback((ev) => {
    if (!evStore.add(ev)) return;
    setEvents(evStore.list);
    // Yeni gelen etkinlik birkaç saniye vurgulu görünür
    setEvToast(evStore.list[0]);
    clearTimeout(evToastT.current);
    evToastT.current = setTimeout(() => setEvToast(null), 8000);
    clearTimeout(evSaveT.current);
    evSaveT.current = setTimeout(() => AsyncStorage.setItem(EV_KEY, JSON.stringify(evStore.list)).catch(() => {}), 1000);
  }, []);
  // Streamlabs: bağışlar + Twitch takipleri (token sadece bu telefonda)
  useEffect(() => {
    if (!slToken) { setSlState('off'); return; }
    return EV.connectStreamlabs(slToken, addEvent, setSlState);
  }, [slToken, addEvent]);
  const saveSlToken = (t) => { setSlToken(t); (t ? AsyncStorage.setItem(SL_KEY, t) : AsyncStorage.removeItem(SL_KEY)).catch(() => {}); };
  const clearEvents = () => { evStore.clear(); setEvents([]); setEvToast(null); AsyncStorage.removeItem(EV_KEY).catch(() => {}); };
  const [liveOpen, setLiveOpen] = useState(false); // 📡 telefondan yayın // ⚙️ Ayarlar: Yönetim, Renk, Güncelleme
  const [ready, setReady] = useState(false);
  // Android: chat'ler, telefonun gerçek Chrome sürümü öğrenildikten sonra açılır (en fazla 2,5 sn beklenir)
  const [uaReady, setUaReady] = useState(Platform.OS !== 'android');
  useEffect(() => {
    if (uaReady) return;
    const t = setTimeout(() => setUaReady(true), 2500);
    return () => clearTimeout(t);
  }, [uaReady]);
  const uaProbe = !uaReady && (
    <View style={{ width: 1, height: 1, position: 'absolute', opacity: 0 }} pointerEvents="none">
      <WebView
        source={{ html: UA_PROBE_HTML }}
        onMessage={(e) => {
          const m = String(e.nativeEvent.data || '').match(/Chrome\/(\d+\.\d+\.\d+\.\d+)/);
          if (m) USER_AGENT = desktopChromeUa(m[1]);
          setUaReady(true);
        }}
      />
    </View>
  );
  const [link, setLink] = useState('');
  const [hint, setHint] = useState(null);
  const hintTimer = useRef(null);
  // Her panelin o an açık adresi (chat veya giriş sayfası)
  const [urls, setUrls] = useState({ twitch: null, kick: null });
  const views = useRef({ twitch: null, kick: null });

  const { width, height } = useWindowDimensions();
  const landscape = width > height;

  // ---- Güncelleme kontrolü (Android: yeni APK indirilir) ----
  const [newVersion, setNewVersion] = useState(null);
  const [reportMode, setReportMode] = useState(null); // null | 'report' | 'inbox'
  const [admin, setAdmin] = useState(''); // yönetici şifresi (yalnızca senin cihazında dolu)
  const [newReports, setNewReports] = useState(0);
  const [mineNews, setMineNews] = useState(false); // gönderdiğim soruna cevap geldi mi
  useEffect(() => {
    const check = () => hasMineNews().then(setMineNews);
    const first = setTimeout(check, 4000);
    const t = setInterval(check, 5 * 60 * 1000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  const [ownerOn, setOwnerOn] = useState({ twitch: false, kick: false }); // sahibin hesabıyla girilmiş mi
  const [accounts, setAccounts] = useState({ twitch: '', kick: '' }); // giriş yapılmış hesap adları
  // 🔗 Güncellemeden sonra tek seferlik: "Kick / Twitch'e resmi bağlan" ekranı (hesabına giriş yapmış olanlara)
  const accRef = useRef(accounts);
  accRef.current = accounts;
  const [resmiIntro, setResmiIntro] = useState(null); // null | { twitch, kick, need }
  const [introFor, setIntroFor] = useState(null);
  const [kumandaOpen, setKumandaOpen] = useState(false); // 🎛️ başka telefondaki yayını yönet
  const closeIntro = () => { setIntroFor(null); setResmiIntro(null); AsyncStorage.setItem('penguchat:resmiTanitim', '1').catch(() => {}); };
  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        if ((await AsyncStorage.getItem('penguchat:resmiTanitim')) === '1') return;
        const acc = accRef.current;
        if (!acc.twitch && !acc.kick) return; // giriş yapmamış: giriş yapınca Hesabım'da zaten sorulur
        const [tw, kk] = await Promise.all([KR.durum('twitch'), KR.durum('kick')]);
        if (tw.hata || kk.hata) return; // sunucuya ulaşılamadı: sonraki açılışta tekrar bakılır
        const need = { twitch: !!acc.twitch && !tw.bagli, kick: !!acc.kick && !kk.bagli };
        if (need.twitch || need.kick) setResmiIntro({ twitch: tw, kick: kk, need });
        else AsyncStorage.setItem('penguchat:resmiTanitim', '1').catch(() => {});
      } catch {}
    }, 6000);
    return () => clearTimeout(t);
  }, []);
  // Hesap adları telefonda saklanır: uygulama kapanıp açılınca "Bağlı değil" görünmesin
  const accLoaded = useRef(false);
  useEffect(() => {
    AsyncStorage.getItem('penguchat:accounts')
      .then((v) => { const j = v && JSON.parse(v); if (j) setAccounts((a) => ({ twitch: a.twitch || j.twitch || '', kick: a.kick || j.kick || '' })); })
      .catch(() => {})
      .finally(() => { accLoaded.current = true; });
  }, []);
  useEffect(() => {
    if (accLoaded.current) AsyncStorage.setItem('penguchat:accounts', JSON.stringify(accounts)).catch(() => {});
  }, [accounts.twitch, accounts.kick]);
  const [infoFor, setInfoFor] = useState(null); // 🏷️ başlık / kategori penceresi (twitch | kick)
  // Uygulama içi yetkiler (📥 → 👥 Yetkiler'den verilir; giriş yapılan Twitch/Kick adına göre)
  const [roles, setRoles] = useState({ modlog: false, reports: false, stats: false, stream: false });
  const anyRole = roles.modlog || roles.reports || roles.stats;
  // Bakım modu: açıkken uygulama herkese kapalı; yönetici (şifre ya da kendi hesabı) kullanmaya devam eder
  // ---- Otomatik hata kaydı ----
  const reportErrorRef = useRef(null);
  reportErrorRef.current = (kind, detail) =>
    logError({
      p_platform: DEVICE,
      p_version: APP_VERSION,
      p_account: [accounts.twitch && 'Twitch: ' + accounts.twitch, accounts.kick && 'Kick: ' + accounts.kick].filter(Boolean).join(' · '),
      p_kind: kind,
      p_detail: detail,
    });
  const reportError = (kind, detail) => reportErrorRef.current(kind, detail);
  useEffect(() => {
    const EU = global.ErrorUtils;
    if (!EU || !EU.setGlobalHandler) return;
    const prev = EU.getGlobalHandler && EU.getGlobalHandler();
    EU.setGlobalHandler((err, fatal) => {
      reportErrorRef.current(fatal ? 'uygulama-coktu' : 'uygulama', String((err && (err.stack || err.message)) || err).slice(0, 400));
      prev && prev(err, fatal);
    });
  }, []);
  // ---- 📢 Duyuru ----
  const [ann, setAnn] = useState({ text: '', at: '', seen: '' });
  useEffect(() => {
    AsyncStorage.getItem('penguchat:annSeen').then((v) => v && setAnn((a) => ({ ...a, seen: v }))).catch(() => {});
  }, []);
  const [maint, setMaint] = useState({ maintenance: false, message: '', eta: '' });
  useEffect(() => {
    const check = () =>
      reportRpc('app_status', {})
        .then((r) => {
          if (!r) return;
          setMaint({ maintenance: !!r.maintenance, message: r.message || '', eta: r.eta || '' });
          setAnn((a) => ({ ...a, text: r.announcement || '', at: r.announcement_at || '' }));
        })
        .catch(() => {}); // sunucuya ulaşılamazsa son bilinen durum kalır
    check();
    const t = setInterval(check, 30 * 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!accounts.twitch && !accounts.kick) return setRoles({ modlog: false, reports: false, stats: false, stream: false });
    reportRpc('my_roles', { p_twitch: accounts.twitch, p_kick: accounts.kick })
      .then((r) => r && setRoles({ modlog: !!r.modlog, reports: !!r.reports, stats: !!r.stats, stream: !!r.stream }))
      .catch(() => {});
  }, [accounts.twitch, accounts.kick]);
  // ⭐ Pro: "herkese açık" iken (test dönemi) herkes her şeyi kullanır; kapanınca sadece Pro verilenler
  const [pro, setPro] = useState({ open: true, pro: false, forever: false, until: null });
  useEffect(() => {
    const check = () =>
      reportRpc('my_pro', { p_twitch: accounts.twitch || '', p_kick: accounts.kick || '' })
        .then((r) => r && setPro({ open: r.open !== false, pro: !!r.pro, forever: !!r.forever, until: r.until || null }))
        .catch(() => {}); // sunucuda Pro henüz kurulmadıysa her şey açık kalır
    check();
    const t = setInterval(check, 10 * 60 * 1000);
    return () => clearInterval(t);
  }, [accounts.twitch, accounts.kick]);
  const proLabel = pro.pro
    ? (pro.forever ? '⭐ Pro: süresiz' : `⭐ Pro: ${new Date(pro.until).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })}'e kadar`)
    : pro.open ? '⭐ Pro: test döneminde herkese açık' : '⭐ Pro değil';
  const [viewers, setViewers] = useState({ twitch: undefined, kick: undefined }); // yayın izleyici sayısı (null = kapalı)
  const [cats, setCats] = useState({ twitch: '', kick: '' }); // yayının şu anki kategorisi (oyun / Just Chatting)
  useEffect(() => {
    loadAdmin().then(setAdmin);
  }, []);
  useEffect(() => {
    if (!admin) return setNewReports(0);
    const check = () => countNew(admin).then(setNewReports);
    check();
    const t = setInterval(check, 5 * 60 * 1000);
    return () => clearInterval(t);
  }, [admin]);
  const changeAdmin = (v) => {
    storeAdmin(v);
    setAdmin(v);
  };
  // Güncelleme sadece "⬆ Güncelleme" tuşuna basınca: yeni sürüm varsa sorar, onaylanınca indirir
  // (kendiliğinden çıkan güncelleme yazısı yok). Yeni sürüm varsa tuşta küçük bir nokta görünür.
  useEffect(() => {
    if (Platform.OS !== 'android' || FROM_PLAY) return; // Play'den kurulduysa güncellemeyi Play Store yapar
    const check = () =>
      fetchLatestVersion()
        .then((v) => setNewVersion(v && isNewer(v, APP_VERSION) ? v : null))
        .catch(() => {});
    check();
    const t = setInterval(check, 30 * 60 * 1000);
    return () => clearInterval(t);
  }, []);
  // Mağaza sürümü: telefondakinden yeniyse üstte "Güncelle" bandı (Trendyol'daki gibi). "Sonra" denirse o sürüm için bir daha sorulmaz.
  const [storeNew, setStoreNew] = useState(null);
  useEffect(() => {
    if (!FROM_STORE) return;
    const check = async () => {
      const v = await storeVersion(Platform.OS);
      if (!v || !isNewer(v, APP_VERSION)) return setStoreNew(null);
      let skipped = '';
      try {
        skipped = (await AsyncStorage.getItem('penguchat:storeSkip')) || '';
      } catch {}
      setStoreNew(skipped === v ? null : v);
    };
    check();
    const t = setInterval(check, 6 * 60 * 60 * 1000);
    return () => clearInterval(t);
  }, []);
  const [checking, setChecking] = useState(false);
  const checkUpdateNow = async () => {
    if (FROM_STORE) return openStore();
    // APK dağıtımı bitti: Android'de güncellemeler artık sadece Google Play'den gelir
    if (Platform.OS === 'android') {
      return Alert.alert('Güncelleme', "PenguLive artık Google Play'de. Yeni sürümler Play Store'dan gelir.\n\nBu sürümü silip Play Store'dan kurabilirsin (girişlerini tekrar yapman gerekebilir).", [
        { text: 'Vazgeç', style: 'cancel' },
        { text: "Play Store'u aç", onPress: openStore },
      ]);
    }
    if (checking) return;
    setChecking(true);
    let v = null;
    try {
      v = await fetchLatestVersion();
    } catch {}
    setChecking(false);
    if (!v) return Alert.alert('Güncelleme', 'Kontrol edilemedi. İnternet bağlantını kontrol edip tekrar dene.');
    if (!isNewer(v, APP_VERSION)) {
      setNewVersion(null);
      return Alert.alert('Güncelleme', 'Uygulama güncel ✓');
    }
    setNewVersion(v);
    Alert.alert('Yeni sürüm var', 'İndirilsin mi? İnince dosyaya dokunup "Güncelle" de. Uygulamayı silme; girişlerin ve ayarların korunur.', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'İndir', onPress: installUpdate },
    ]);
  };
  // Yeni sürüm tarayıcıdan indirilir, sonra Android'in kurulum ekranı açılır.
  // (Uygulamanın içinden kurma izni Google Play Protect'e takıldığı için kaldırıldı.)
  const installUpdate = () => Linking.openURL(`${RELEASE_BASE}/PenguChat.apk`);


  // ---- Ayarları yükle / kaydet ----
  useEffect(() => {
    AsyncStorage.getItem(STORE_KEY)
      .then((raw) => {
        const saved = raw ? JSON.parse(raw) : {};
        // Timeout süresi her açılışta 0'dan başlar (süreyi mod kendisi yazar)
        const next = { ...DEFAULTS, ...saved, timeoutSecs: 0, zoom: { ...DEFAULTS.zoom, ...(saved.zoom || {}) } };
        setS(next);
        setUrls({
          twitch: next.twitch ? PLATFORMS.twitch.chatUrl(next.twitch) : null,
          kick: next.kick ? PLATFORMS.kick.chatUrl(next.kick) : null,
        });
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const update = useCallback((patch) => {
    setS((prev) => {
      const next = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch };
      AsyncStorage.setItem(STORE_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const showHint = (text, ok = true) => {
    setHint({ text, ok });
    clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setHint(null), 3000);
  };

  // ---- Link çubuğu ----
  const applyText = (text) => {
    const targets = parseTargets(text);
    const keys = Object.keys(targets);
    if (!keys.length) {
      showHint('Link anlaşılamadı', false);
      return;
    }
    update((prev) => {
      const next = { ...prev };
      keys.forEach((k) => (next[k] = targets[k]));
      if (prev.layout === 'tabs' && keys.length === 1) next.tab = keys[0];
      return next;
    });
    const nextUrls = { ...urls };
    keys.forEach((k) => {
      const url = PLATFORMS[k].chatUrl(targets[k]);
      // Aynı kanal tekrar yapıştırıldıysa sadece yenile
      if (urls[k] === url) views.current[k]?.reload();
      nextUrls[k] = url;
    });
    setUrls(nextUrls);
    showHint(keys.map((k) => `${PLATFORMS[k].label}: ${targets[k]}`).join(' · ') + ' açıldı');
    setLink('');
  };

  const onChangeLink = (text) => {
    setLink(text);
    // Link yapıştırılınca Enter'a basmadan otomatik aç
    if (hasLink(text) && text.length - link.length > 3) applyText(text);
  };

  const pasteFromClipboard = async () => {
    const text = await Clipboard.getStringAsync().catch(() => '');
    if (!text) return showHint('Panoda link yok', false);
    applyText(text);
  };

  // ---- ✏️ Mesaj kutusu: normalde kapalı, tüm alan mesajlara kalır ----
  const [compose, setCompose] = useState({ twitch: false, kick: false });
  const composeRef = useRef(compose);
  composeRef.current = compose;
  // Sayfa betiği henüz yüklenmediyse kısa aralıklarla tekrar dener
  const composerJs = (on) => `(function t(n){ if (window.__penguComposer) window.__penguComposer(${on ? 'true' : 'false'}); else if (n < 20) setTimeout(function(){ t(n + 1); }, 250); })(0); true;`;

  // ---- Panel işlemleri ----
  const paneAction = (k, act) => {
    const wv = views.current[k];
    if (act === 'info') return setInfoFor(k); // 🏷️ yayın başlığı / kategori
    if (act === 'compose') {
      const on = !composeRef.current[k];
      setCompose((p) => ({ ...p, [k]: on }));
      wv?.injectJavaScript(composerJs(on));
      return;
    }
    if (act === 'chat') {
      if (!s[k]) return;
      const url = PLATFORMS[k].chatUrl(s[k]);
      if (urls[k] === url) wv?.reload();
      else setUrls((p) => ({ ...p, [k]: url }));
    } else if (act === 'zoom-in' || act === 'zoom-out') {
      const z = Math.round(Math.min(2, Math.max(0.6, s.zoom[k] + (act === 'zoom-in' ? 0.1 : -0.1))) * 10) / 10;
      update((prev) => ({ ...prev, zoom: { ...prev.zoom, [k]: z } }));
      wv?.injectJavaScript(zoomJs(z));
      showHint(`${PLATFORMS[k].label} yazı boyutu %${Math.round(z * 100)}`);
    }
  };

  // ---- Hızlı ceza çubuğu ----
  // Chat'te bir ada dokununca kullanıcı seçilir, ⏱ / ⛔ ile komut o chat'e yazılıp gönderilir
  const [mod, setMod] = useState({ open: false, user: '', twitch: false, kick: false });
  const [secsText, setSecsText] = useState(null);
  // ---- Kişinin sicili: bu uygulamadan kaç timeout / ban yemiş ----
  const [record, setRecord] = useState(null);
  const recTimer = useRef(null);
  const recFor = useRef('');
  const loadRecord = (name) => {
    const user = cleanChannel(name || '');
    recFor.current = user;
    if (!user) return setRecord(null);
    reportRpc('target_record', { p_target: user })
      .then((r) => recFor.current === user && setRecord(r || null))
      .catch(() => setRecord(null));
  };
  const pending = useRef({});

  // ---- İzleyici / mod modu ----
  // 'pending' (bakılıyor), 'mod', 'viewer' (normal izleyici), 'unknown' (anlaşılamadı)
  const [modStatus, setModStatus] = useState({ twitch: 'pending', kick: 'pending' });
  const canMod = (k) => !!s[k] && (modStatus[k] === 'mod' || modStatus[k] === 'unknown');
  const anyModAccess = canMod('twitch') || canMod('kick');


  const checkMod = (k) => {
    if (!s[k]) return;
    views.current[k]?.injectJavaScript(
      `window.__penguModStatus ? window.__penguModStatus(${JSON.stringify(s[k])}) : window.ReactNativeWebView.postMessage('__PENGU_MOD__{"status":"unknown"}'); true;`
    );
  };
  // Kanal değişince yetkiyi yeniden sor
  useEffect(() => {
    setModStatus((m) => ({ ...m, twitch: 'pending' }));
  }, [urls.twitch]);
  useEffect(() => {
    setModStatus((m) => ({ ...m, kick: 'pending' }));
  }, [urls.kick]);
  // Sonradan modluk verilirse / alınırsa en geç 1 dakikada fark et
  const checkModRef = useRef(checkMod);
  checkModRef.current = checkMod;
  useEffect(() => {
    const t = setInterval(() => KEYS.forEach((k) => checkModRef.current(k)), 60 * 1000);
    return () => clearInterval(t);
  }, []);

  // ---- Yayının izleyici sayısı (herkese açık) ----
  const askViewers = (k) => {
    if (!s[k]) return;
    views.current[k]?.injectJavaScript(`window.__penguViewers && window.__penguViewers(${JSON.stringify(s[k])}); true;`);
  };
  const askViewersRef = useRef(askViewers);
  askViewersRef.current = askViewers;
  useEffect(() => {
    const t = setInterval(() => KEYS.forEach((k) => askViewersRef.current(k)), 30 * 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    setViewers((v) => ({ ...v, twitch: undefined }));
  }, [urls.twitch]);
  useEffect(() => {
    setViewers((v) => ({ ...v, kick: undefined }));
  }, [urls.kick]);

  // 💬 Yayın ekranındaki chat: açık chat sayfaları mesajları buraya da verir (aynı sayfayı ikinci kez açmamak için)
  const liveSink = useRef(null);
  const liveChatOn = useRef({ twitch: false, kick: false });
  const chatFlagJs = (on) => `window.__penguChatOn = ${on ? 1 : 0}; true;`;
  const liveChat = useRef(null);
  liveChat.current = {
    // Bu platformun chat'i uygulamada açık mı (açıksa yayın ekranı onu kullanır)
    open: (k) => (urls[k] && s[k] ? String(s[k]).toLowerCase() : ''),
    start: (k, sink) => {
      liveSink.current = sink;
      liveChatOn.current[k] = true;
      views.current[k]?.injectJavaScript(chatFlagJs(true));
    },
    stop: (k) => {
      liveChatOn.current[k] = false;
      views.current[k]?.injectJavaScript(chatFlagJs(false));
    },
  };
  const onWebMessage = (k, data) => {
    if (typeof data !== 'string') return;
    if (data.startsWith('__PENGU_MSG__') || data.startsWith('__PENGU_DEL__') || data.startsWith('__PENGU_KST__')) {
      if (liveChatOn.current[k]) liveSink.current?.(data);
      return;
    }
    if (data.startsWith('__PENGU_VIEW__')) {
      try {
        const { n, cat } = JSON.parse(data.slice(14));
        if (n !== -1) {
          setViewers((v) => ({ ...v, [k]: n }));
          setCats((c) => ({ ...c, [k]: n == null ? '' : String(cat || '').slice(0, 40) }));
        }
      } catch {}
      return;
    }
    if (data.startsWith('__PENGU_EVENT__')) {
      try { const ev = JSON.parse(data.slice(15)); if (ev.p === k) addEvent(ev); } catch {}
      if (liveChatOn.current[k]) liveSink.current?.(data);
      return;
    }
    if (data.startsWith('__PENGU_MOD__')) {
      try {
        const { status, me } = JSON.parse(data.slice(13));
        const isOwner = OWNER_ACCOUNTS[k].includes(String(me || '').toLowerCase());
        setOwnerOn((o) => (o[k] === isOwner ? o : { ...o, [k]: isOwner }));
        const name = String(me || '').slice(0, 40);
        // Ad boş gelirse (sayfa henüz hazır değil) kayıtlı hesabı silme; çıkış sadece "Çıkış yap" ile
        if (name) setAccounts((a) => (a[k] === name ? a : { ...a, [k]: name }));
        setModStatus((m) => ({ ...m, [k]: ['mod', 'viewer', 'unknown'].includes(status) ? status : 'unknown' }));
      } catch {}
    } else if (data.startsWith('__PENGU_MODACT__')) {
      // Twitch / Kick'in kendi mod tuşlarıyla yapılan işlem: mod log'a yaz
      try {
        const a = JSON.parse(data.slice(16));
        if (!['timeout', 'ban', 'untimeout', 'unban', 'delete'].includes(a.action) || !canMod(k)) return;
        logModAction({ p_mod_twitch: accounts.twitch, p_mod_kick: accounts.kick, p_platform: k, p_action: a.action, p_target: String(a.target || '?').slice(0, 40), p_secs: a.action === 'timeout' ? Number(a.secs) || null : null, p_ok: true, p_source: 'tel-site' });
      } catch {}
    } else if (data.startsWith('__PENGU_PICK__')) {
      if (!anyModAccess) return; // izleyici modunda dokunma bir şey yapmaz
      try {
        const { name, restream } = JSON.parse(data.slice(14));
        const p = restream ? 'twitch' : k; // Restream mesajının sahibi Twitch'te
        // Ada dokununca mod çubuğu kendiliğinden açılmaz (bilgisayardaki gibi); açıksa seçilen kişi oraya gelir
        setMod((m) => ({ ...m, user: name, twitch: p === 'twitch' && canMod('twitch'), kick: p === 'kick' && canMod('kick'), msgFrom: k }));
        loadRecord(name);
      } catch {}
    } else if (data.startsWith('__PENGU_DEL__')) {
      try {
        const r = JSON.parse(data.slice(13));
        pending.current[r.id]?.(r);
        delete pending.current[r.id];
      } catch {}
    } else if (data.startsWith('__PENGU_SENT__')) {
      try {
        const r = JSON.parse(data.slice(14));
        pending.current[r.id]?.(r);
        delete pending.current[r.id];
      } catch {}
    }
  };

  const sendCommand = (k, cmd) =>
    new Promise((resolve) => {
      const wv = views.current[k];
      if (!wv || !s[k]) return resolve({ ok: false, err: 'chat açık değil' });
      const id = `${k}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      pending.current[id] = resolve;
      setTimeout(() => {
        if (pending.current[id]) {
          delete pending.current[id];
          resolve({ ok: false, err: 'yanıt yok' });
        }
      }, 5000);
      wv.injectJavaScript(
        `window.__penguSendCommand ? window.__penguSendCommand(${JSON.stringify(cmd)}, ${JSON.stringify(id)}) : window.ReactNativeWebView.postMessage('__PENGU_SENT__' + JSON.stringify({ id: ${JSON.stringify(id)}, ok: false, err: 'sayfa hazır değil' })); true;`
      );
    });

  const buildCommand = (k, action, user, secs) => {
    if (action === 'ban') return `/ban ${user}`;
    // Twitch saniye, Kick dakika ister
    if (k === 'twitch') return `/timeout ${user} ${secs}`;
    return `/timeout ${user} ${Math.max(1, Math.ceil(secs / 60))}`;
  };

  const runPunish = async (action, user, list, secs) => {
    const results = [];
    for (const k of list) {
      const r = await sendCommand(k, buildCommand(k, action, user, secs));
      logModAction({
        p_mod_twitch: accounts.twitch,
        p_mod_kick: accounts.kick,
        p_platform: k,
        p_action: action,
        p_target: user,
        p_secs: action === 'timeout' ? secs : null,
        p_ok: !!r.ok,
      });
      if (!r.ok) reportError('komut-gitmedi', `${PLATFORMS[k].label} ${action}: ${r.err}`);
      results.push(`${PLATFORMS[k].label} ${r.ok ? '✓' : '✗ ' + r.err}`);
    }
    showHint(`${user} ${action === 'ban' ? 'ban' : 'timeout'}: ${results.join(' · ')}`, !results.some((x) => x.includes('✗')));
    setTimeout(() => loadRecord(user), 1500);
  };

  // ---- Cezayı geri al (mod log'dan) ----
  const undoAction = (x) =>
    new Promise((resolve) => {
      const k = x.platform;
      const name = PLATFORMS[k].label;
      if (!views.current[k] || !s[k]) {
        Alert.alert('Geri al', `Geri almak için önce ${name} chat'ini aç (ceza atılan kanalı).`);
        return resolve(false);
      }
      if (!canMod(k)) {
        Alert.alert('Geri al', `${name} kanalında mod değilsin, ceza kaldırılamaz.`);
        return resolve(false);
      }
      Alert.alert('Geri al', `${x.target} için ${x.action === 'ban' ? 'ban' : 'timeout'} ${name}'te kaldırılsın mı?`, [
        { text: 'Vazgeç', style: 'cancel', onPress: () => resolve(false) },
        {
          text: 'Kaldır',
          onPress: async () => {
            // Twitch: /untimeout ya da /unban; Kick: /unban ikisini de kaldırır
            const cmd = k === 'twitch' && x.action === 'timeout' ? `/untimeout ${x.target}` : `/unban ${x.target}`;
            const r = await sendCommand(k, cmd);
            logModAction({ p_mod_twitch: accounts.twitch, p_mod_kick: accounts.kick, p_platform: k, p_action: x.action === 'ban' ? 'unban' : 'untimeout', p_target: x.target, p_secs: null, p_ok: !!r.ok });
            if (!r.ok) {
              reportError('geri-al', `${name}: ${r.err}`);
              Alert.alert('Geri alınamadı', r.err);
            }
            resolve(!!r.ok);
          },
        },
      ]);
    });

  // 🗑 Adına dokunulan mesajı, dokunulduğu chat'te siler
  const deleteMsg = () => {
    const k = mod.msgFrom;
    const user = cleanChannel(mod.user);
    if (!k || !user) return showHint("Önce chat'te silinecek mesajın sahibinin adına dokun.", false);
    if (!canMod(k)) return showHint(`${PLATFORMS[k].label} kanalında mod değilsin.`, false);
    const wv = views.current[k];
    if (!wv || !s[k]) return showHint(`${PLATFORMS[k].label} chat'i açık değil.`, false);
    const id = `del-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    new Promise((resolve) => {
      pending.current[id] = resolve;
      setTimeout(() => {
        if (pending.current[id]) {
          delete pending.current[id];
          resolve({ ok: false, err: 'yanıt yok' });
        }
      }, 8000);
      wv.injectJavaScript(
        `window.__penguDeleteMsg ? window.__penguDeleteMsg(${JSON.stringify(id)}) : window.ReactNativeWebView.postMessage('__PENGU_DEL__' + JSON.stringify({ id: ${JSON.stringify(id)}, ok: false, err: 'sayfa hazır değil' })); true;`
      );
    }).then((r) => {
      if (r.ok) setMod((m) => ({ ...m, msgFrom: null }));
      else reportErrorRef.current?.('mesaj-silinemedi', `${PLATFORMS[k].label}: ${r.err}`);
      logModAction({ p_mod_twitch: accounts.twitch, p_mod_kick: accounts.kick, p_platform: k, p_action: 'delete', p_target: user, p_secs: null, p_ok: !!r.ok });
      showHint(r.ok ? `🗑 ${user} mesajı silindi (${PLATFORMS[k].label}).` : `🗑 Silinemedi: ${r.err}`, !!r.ok);
    });
  };

  const punish = (action) => {
    const user = cleanChannel(mod.user);
    const list = KEYS.filter((k) => mod[k] && canMod(k));
    if (!user || !list.length) return;
    if (action === 'ban') {
      const names = list.map((k) => PLATFORMS[k].label).join(' + ');
      Alert.alert('Ban', `${user} ${names}'te banlansın mı?`, [
        { text: 'Vazgeç', style: 'cancel' },
        { text: 'Banla', style: 'destructive', onPress: () => runPunish('ban', user, list) },
      ]);
    } else {
      // Kutuya yazılıp henüz onaylanmamış süreyi de kullan
      const typed = secsText != null ? Math.round(Number(secsText)) : s.timeoutSecs;
      const secs = typed > 0 ? Math.min(1209600, typed) : 0;
      if (secsText != null) {
        update({ timeoutSecs: secs });
        setSecsText(null);
      }
      if (!secs) return showHint('Önce süreyi yaz (saniye).', false);
      runPunish('timeout', user, list, secs);
    }
  };

  const horizontal = landscape; // yatay telefon = yan yana, dikey = alt alta

  if (!ready || !uaReady) return <View style={styles.root}>{uaProbe}</View>;
  // 👋 İlk açılış: kanal girilmemişse boş sohbet ekranı yerine öğretici + kanal sorma ekranı
  if (!s.twitch && !s.kick && !s.welcomed)
    return (
      <Welcome
        onDone={(tw, kk, me) => {
          if (me && (me.twitch || me.kick)) setAccounts((a) => ({ twitch: me.twitch || a.twitch, kick: me.kick || a.kick }));
          const parts = [tw && 'twitch.tv/' + tw, kk && 'kick.com/' + kk].filter(Boolean);
          update({ welcomed: true });
          if (parts.length) applyText(parts.join(' '));
          setTimeout(() => setCoachOpen(true), 900); // sohbet ekranı açılınca tuşları tanıt
        }}
      />
    );

  const tabs = s.layout === 'tabs';
  const collapsed = !!s.topCollapsed;
  const canInbox = !!admin || ownerOn.twitch || ownerOn.kick || anyRole;

  return (
    <View style={styles.root}>
      {/* ---- Üst çubuk ---- */}
      <View style={[styles.bar, collapsed && { display: 'none' }]}>
        <View style={styles.linkBox} ref={(r) => (coachRefs.current.link = r)} collapsable={false}>
          <Image source={PLAT_IMG.twitch} style={styles.linkLogo} />
          <Image source={PLAT_IMG.kick} style={styles.linkLogo} />
          <TextInput
            style={styles.linkInput}
            value={link}
            onChangeText={onChangeLink}
            onSubmitEditing={() => link.trim() && applyText(link)}
            placeholder="Twitch / Kick linki ya da kanal adı"
            placeholderTextColor={C.ph}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
          />
          <Pressable style={styles.pasteBtn} onPress={pasteFromClipboard} accessibilityLabel="Yapıştır">
            <Text style={styles.pasteText}>📋</Text>
          </Pressable>
        </View>
      </View>
      {/* ---- Yazılı düğme sırası: bütün işlevler görünür (gizli menü yok) ---- */}
      <ScrollView ref={actScroll} horizontal showsHorizontalScrollIndicator={false} style={[styles.actScroll, collapsed && { display: 'none' }]} contentContainerStyle={styles.actBar}>
        {anyModAccess && (
          <Act
            {...reg('mod')}
            label="👤 Mod"
            on={mod.open}
            onPress={() => setMod((m) => ({ ...m, open: !m.open }))}
          />
        )}
        <Act
          {...reg('report')}
          label="🐞 Sorun bildir"
          dot={mineNews}
          onPress={() => {
            KEYS.forEach((k) => checkModRef.current(k)); // hesap adlarını tazele
            setReportMode('report');
          }}
          onLongPress={() => setReportMode('inbox')}
        />
        <Act {...reg('tabs')} label={tabs ? '▤ Alt alta' : '⇆ Sekmeli'} onPress={() => update({ layout: tabs ? 'split' : 'tabs' })} />
        {canInbox && (
          <Act
            label="⚙️ Yönetim"
            count={newReports}
            onPress={() => {
              setNewReports(0);
              setReportMode('inbox');
            }}
          />
        )}
        {/* 📡 Yayın: sadece Yetkiler'den "Yayın" yetkisi verilenler (ve sahip) görür */}
        <Act {...reg('accounts')} label={accounts.twitch || accounts.kick ? '👤 Hesabım ✓' : '👤 Hesabım'} dot={!!(newVersion || storeNew)} onPress={() => setAccOpen(true)} />
        <Act {...reg('hide')} label="▲ Gizle" onPress={() => update({ topCollapsed: true })} />
      </ScrollView>
      {/* 🔔 Etkinlikler: üstte hep açık (son 2 etkinlik), dokununca büyür */}
      <Pressable ref={(r) => (coachRefs.current.events = r)} collapsable={false} style={[styles.evStrip, !!evToast && styles.evStripNew]} onPress={() => { setEvToast(null); setEvOpen(true); }} accessibilityLabel="Etkinlikler">
        {events.length ? (
          events.slice(0, 2).map((e, i) => <EvLine key={(e.id || '') + i} e={e} compact />)
        ) : (
          <Text style={{ color: C.muted, fontSize: 12 }} numberOfLines={1}>🔔 Etkinlikler (abone, bit, Kicks, bağış…) burada görünür</Text>
        )}
      </Pressable>
      {/* Üst kısım gizliyken: ince şerit, dokununca geri açılır */}
      {collapsed && (
        <Pressable style={styles.expandBar} onPress={() => update({ topCollapsed: false })} accessibilityLabel="Menüyü aç">
          <Text style={styles.expandText}>▼ Menüyü aç</Text>
          {!!newReports && <Text style={styles.expandBadge}>{newReports}</Text>}
        </Pressable>
      )}
      {maint.maintenance && !(admin || ownerOn.twitch || ownerOn.kick) && (
        <View style={styles.maint}>
          <Text style={{ fontSize: 64 }}>🛠️</Text>
          <Text style={styles.maintTitle}>Bakımdayız</Text>
          <Text style={styles.maintMsg}>{maint.message ? 'Sebep: ' + maint.message : 'PenguLive kısa bir süre bakımda. Birazdan kendiliğinden açılacak.'}</Text>
          {!!maint.eta && <Text style={[styles.maintMsg, { fontWeight: '700', fontSize: 17 }]}>⏰ Tahmini açılış: {maint.eta}</Text>}
          <Text style={styles.maintSmall}>Her 30 saniyede bir kontrol ediliyor…</Text>
        </View>
      )}
      {liveOpen && <LiveScreen C={C} userAgent={USER_AGENT} unlocked={IOS_FREE || pro.open || pro.pro} chatChannels={{ twitch: accounts.twitch || s.twitch || '', kick: String(accounts.kick || s.kick || '').toLowerCase().replace(/_/g, '-') }} liveChat={liveChat} viewers={viewers} events={events} evNew={evToast} slToken={slToken} slState={slState} onSaveToken={saveSlToken} onClose={() => setLiveOpen(false)} />}
      {kumandaOpen && (
        <Modal animationType="slide" onRequestClose={() => setKumandaOpen(false)} supportedOrientations={['portrait', 'landscape']}>
          <SafeAreaProvider>
            <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top', 'bottom', 'left', 'right']}>
              <Kumanda C={C} userAgent={USER_AGENT} onClose={() => setKumandaOpen(false)} />
            </SafeAreaView>
          </SafeAreaProvider>
        </Modal>
      )}
      {/* 🔗 Tek seferlik: güncellemeden sonra Kick / Twitch'e resmi bağlan */}
      {!!resmiIntro && (
        <Modal animationType="fade" transparent={!introFor} onRequestClose={() => (introFor ? setIntroFor(null) : closeIntro())} supportedOrientations={['portrait', 'landscape']}>
          {introFor ? (
            <SafeAreaProvider>
              <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top', 'bottom', 'left', 'right']}>
                <ResmiBaglanView
                  C={C}
                  platform={introFor}
                  userAgent={USER_AGENT}
                  onClose={() => setIntroFor(null)}
                  onDone={(d) => {
                    const n = { ...resmiIntro, [introFor]: d || resmiIntro[introFor] };
                    setIntroFor(null);
                    if (KEYS.every((k) => !n.need[k] || (n[k] && n[k].bagli))) closeIntro();
                    else setResmiIntro(n);
                  }}
                />
              </SafeAreaView>
            </SafeAreaProvider>
          ) : (
            <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,.6)', justifyContent: 'center', padding: 20 }}>
              <View style={{ backgroundColor: C.panel, borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 18, gap: 10, maxWidth: 480, width: '100%', alignSelf: 'center' }}>
                <Text style={{ color: C.text, fontSize: 18, fontWeight: '800' }}>PenguLive güncellendi 🎉</Text>
                <Text style={{ color: C.muted, fontSize: 14 }}>Yayın başlığı ve kategori artık Kick ve Twitch'in resmi bağlantısıyla kaydediliyor. Platformlar güncellense de bozulmaz. Bir kere bağlanman yeterli: çoğu zaman sadece "İzin ver" demen gerekir.</Text>
                {KEYS.filter((k) => resmiIntro.need[k]).map((k) =>
                  resmiIntro[k] && resmiIntro[k].bagli ? (
                    <Text key={k} style={{ color: '#16a34a', fontWeight: '700' }}>✅ {PLATFORMS[k].label} bağlandı</Text>
                  ) : (
                    <Pressable key={k} onPress={() => setIntroFor(k)} style={{ height: 44, borderRadius: 10, justifyContent: 'center', alignItems: 'center', backgroundColor: PLATFORMS[k].color }}>
                      <Text style={{ color: k === 'kick' ? '#111' : '#fff', fontWeight: '800' }}>🔗 {PLATFORMS[k].label}'e resmi bağlan</Text>
                    </Pressable>
                  ),
                )}
                <Pressable onPress={closeIntro} style={{ alignSelf: 'center', paddingVertical: 8, paddingHorizontal: 16 }}>
                  <Text style={{ color: C.muted, fontWeight: '700' }}>Sonra (👤 Hesabım'dan da bağlanabilirsin)</Text>
                </Pressable>
              </View>
            </View>
          )}
        </Modal>
      )}
      {/* 👤 Hesabım: Twitch / Kick girişi + eski Ayarlar (renk, rehber, gizlilik, şikayet, güncelleme) */}
      {accOpen && (
        <AccountsSheet
          accounts={accounts}
          onClose={() => setAccOpen(false)}
          onLoggedIn={(k, name) => {
            // Giriş yapılınca sohbetler yenilenir: yeni oturumla açılır, hesap adı algılanır
            if (name) setAccounts((a) => ({ ...a, [k]: name }));
            views.current[k]?.reload();
            setTimeout(() => checkModRef.current(k), 3500);
          }}
          onLogout={async (k) => {
            try { await require('./modules/pengu-live/src').logout(k === 'kick' ? 'kick.com' : 'twitch.tv'); } catch {}
            setAccounts((a) => ({ ...a, [k]: '' }));
            views.current[k]?.reload();
          }}
          items={[
            // 🎛️ Aynı hesaptaki yayın telefonunu buradan yönet (ör. yayıncının annesi / modu)
            { label: '🎛️ Yayın kumandası', sub: 'Başka telefondaki yayını buradan yönet (kodla eşleştir): logo, alert, test, mikrofon', onPress: () => setKumandaOpen(true) },
            // 📡 Telefondan yayın (yayıncılar için): üst sıradan buraya taşındı
            (Platform.OS === 'android' || Platform.OS === 'ios') && (IOS_FREE || roles.stream || !!admin || ownerOn.twitch || ownerOn.kick) && { label: '📡 Yayın', sub: "Telefondan Twitch ve Kick'e yayın aç", onPress: () => setLiveOpen(true) },
            { label: '🎨 Renk', sub: 'Uygulamanın rengini değiştir', onPress: () => setThemeOpen(true) },
            { label: '📖 Nasıl kullanılır?', sub: 'Ekrandaki tuşları tek tek tanıtan rehber', onPress: () => setTimeout(() => setCoachOpen(true), 300) },
            { label: '🔒 Gizlilik', sub: 'Hangi verilerin neden toplandığı', onPress: () => setPrivacyOpen(true) },
            { label: '🚩 Şikayet et / engelle', sub: 'Kötü mesaj yazan kişiyi bildir ya da engelle', onPress: () => Alert.alert('🚩 Şikayet et / engelle', "Chat'te mesaj yazan kişinin adına dokun. Açılan Twitch / Kick kartında:\n\n• Şikayet Et (Report): kişiyi platforma bildirir\n• Engelle (Block): o kişinin mesajlarını artık görmezsin\n\nModeratörsen mod araçlarıyla mesajı silebilir, kişiyi susturabilir ya da banlayabilirsin.\n\nUygulamayla ilgili bir sorunu 🐞 Sorun bildir ile bize iletebilirsin.") },
            !IOS_FREE && { label: proLabel, sub: pro.pro || pro.open ? 'Bütün özellikler açık' : 'Twitch + Kick aynı anda yayın, logo, dual cam… Pro\'da', onPress: () => Alert.alert('⭐ PenguLive Pro', pro.pro ? proLabel.replace('⭐ Pro: ', 'Pro hesabın: ') : pro.open ? 'Test döneminde bütün özellikler herkese ücretsiz açık.' : PRO_TEXT) },
            (Platform.OS === 'android' || Platform.OS === 'ios') && { label: checking ? '⬆ Bakılıyor…' : '⬆ Güncelleme', sub: FROM_STORE ? (storeNew ? 'Yeni sürüm var!' : Platform.OS === 'ios' ? 'App Store\'da aç' : 'Google Play Store\'da aç') : newVersion ? 'Yeni sürüm var!' : 'Yeni sürüm var mı bak', dot: !!(newVersion || storeNew), onPress: checkUpdateNow },
          ].filter(Boolean)}
        />
      )}
      {evOpen && (
        <EventsSheet
          events={events}
          slToken={slToken}
          slState={slState}
          onSaveToken={saveSlToken}
          onClear={clearEvents}
          onClose={() => setEvOpen(false)}
        />
      )}
      {privacyOpen && <PrivacySheet onClose={() => setPrivacyOpen(false)} />}
      {themeOpen && <ThemePicker current={s.themeColor} onPick={(c) => update({ themeColor: c })} onClose={() => setThemeOpen(false)} />}
      {reportMode && <ReportModal accounts={accounts} roles={roles} onUndo={undoAction} annNow={ann} mode={reportMode} onClose={() => setReportMode(null)} appVersion={APP_VERSION} admin={admin} onAdminChange={changeAdmin} startTab={mineNews ? 'mine' : 'new'} onMineSeen={() => setMineNews(false)} />}
      {!!storeNew && (
        <View style={styles.storeBar}>
          <Text style={styles.storeIcon}>📲</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.storeSmall}>Mevcut sürüm: {APP_VERSION}</Text>
            <Text style={styles.storeTitle}>Uygulamanın yeni bir sürümü var!</Text>
          </View>
          <Pressable style={styles.storeBtn} onPress={openStore}>
            <Text style={styles.storeBtnText}>Güncelle</Text>
          </Pressable>
          <Pressable
            hitSlop={10}
            onPress={() => {
              AsyncStorage.setItem('penguchat:storeSkip', storeNew).catch(() => {});
              setStoreNew(null);
            }}
          >
            <Text style={[styles.updateClose, { color: '#6b7280' }]}>✕</Text>
          </Pressable>
        </View>
      )}
      {!!ann.text && ann.seen !== ann.at && (
        <View style={styles.annBar}>
          <Text style={styles.annText}>📢 {ann.text}</Text>
          <Pressable
            hitSlop={10}
            onPress={() => {
              AsyncStorage.setItem('penguchat:annSeen', ann.at).catch(() => {});
              setAnn((a) => ({ ...a, seen: a.at }));
            }}
          >
            <Text style={styles.updateClose}>✕</Text>
          </Pressable>
        </View>
      )}
      {mod.open && anyModAccess && !collapsed && (
        <View style={styles.modBar}>
          <View style={styles.modRow}>
            <TextInput
              style={[styles.modInput, { flex: 1 }]}
              value={mod.user}
              onChangeText={(t) => {
                setMod((m) => ({
                  ...m,
                  user: t,
                  ...(!m.twitch && !m.kick ? { twitch: canMod('twitch'), kick: canMod('kick') } : {}),
                }));
                clearTimeout(recTimer.current);
                recTimer.current = setTimeout(() => loadRecord(t), 600);
              }}
              placeholder="Chat'te bir ada dokun"
              placeholderTextColor={C.ph}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {KEYS.map((k) => (
              <Pressable
                key={k}
                style={[styles.chip, { borderColor: PLATFORMS[k].color }, mod[k] && { backgroundColor: PLATFORMS[k].color }, !canMod(k) && styles.disabled]}
                disabled={!canMod(k)}
                onPress={() => setMod((m) => ({ ...m, [k]: !m[k] }))}
              >
                <Text style={[styles.chipText, mod[k] && k === 'kick' && { color: '#062f2d' }]}>{PLATFORMS[k].label}</Text>
              </Pressable>
            ))}
          </View>
          {!!record && !!mod.user && (
            <Text style={[styles.modUnit, { marginLeft: 0, fontWeight: '700', color: record.timeouts || record.bans ? '#ffb84d' : C.muted }]}>
              {Number(record.timeouts) || Number(record.bans)
                ? `📋 Sicil: ${[record.timeouts ? record.timeouts + ' timeout' : '', record.bans ? record.bans + ' ban' : ''].filter(Boolean).join(' · ')}`
                : '📋 Temiz sicil'}
            </Text>
          )}
          <View style={styles.modRow}>
            <Pressable style={[styles.modBtn, !(mod.user && (mod.twitch || mod.kick)) && styles.disabled]} onPress={() => punish('timeout')}>
              <Text style={styles.modBtnText}>⏱ Timeout</Text>
            </Pressable>
            <TextInput
              style={[styles.modInput, { width: 84 }]}
              value={secsText ?? String(s.timeoutSecs)}
              onChangeText={setSecsText}
              onEndEditing={() => {
                const v = Math.round(Number(secsText));
                if (secsText != null) update({ timeoutSecs: v > 0 ? Math.min(1209600, v) : 0 });
                setSecsText(null);
              }}
              keyboardType="number-pad"
            />
            <Text style={styles.modUnit}>sn</Text>
            <View style={{ flex: 1 }} />
            <Pressable style={[styles.modBtn, styles.banBtn, !(mod.user && (mod.twitch || mod.kick)) && styles.disabled]} onPress={() => punish('ban')}>
              <Text style={styles.modBtnText}>⛔ Ban</Text>
            </Pressable>
          </View>
          <Pressable style={[styles.modBtn, { alignSelf: 'flex-start' }, !mod.msgFrom && styles.disabled]} onPress={deleteMsg}>
            <Text style={styles.modBtnText}>🗑 Mesajı sil</Text>
          </Pressable>
        </View>
      )}
      {hint && (
        <Text style={[styles.hint, { color: hint.ok ? (C.text === '#ffffff' ? PLATFORMS.kick.color : '#16a34a') : (C.text === '#ffffff' ? '#ff6b6b' : '#dc2626') }]} numberOfLines={1}>
          {hint.text}
        </Text>
      )}

      {/* ---- Sekmeler ---- */}
      {tabs && (
        <View style={styles.tabBar}>
          {KEYS.map((k) => (
            <Pressable
              key={k}
              style={[styles.tab, s.tab === k && { borderBottomColor: PLATFORMS[k].color }]}
              onPress={() => update({ tab: k })}
            >
              <Text style={[styles.tabText, s.tab === k && styles.tabTextActive]}>
                {PLATFORMS[k].label}
                {s[k] ? ` · ${s[k]}` : ''}
                {viewerText(viewers[k])}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {/* ---- Paneller ---- */}
      <View
        style={[styles.panes, { flexDirection: horizontal ? 'row' : 'column' }]}
      >
        {KEYS.map((k, i) => {
          const visible = !tabs || s.tab === k;
          return [
            i === 1 && !tabs ? (
              <View key="divider" style={[styles.divider, horizontal ? styles.dividerH : styles.dividerV]} />
            ) : null,
            <View key={k} style={[styles.pane, !visible && styles.hidden]}>
              {!tabs && (
                <PaneHeader k={k} channel={s[k]} viewers={viewers[k]} cat={cats[k]} compose={compose[k]} onAction={paneAction} bref={i === 0 ? (r) => (coachRefs.current.pane = r) : undefined} />
              )}
              {tabs && <PaneToolbar k={k} cat={s[k] && viewers[k] != null ? cats[k] : ''} compose={compose[k]} onAction={paneAction} bref={visible ? (r) => (coachRefs.current.pane = r) : undefined} />}
              <View style={styles.paneBody}>
                {urls[k] ? (
                  <ChatView
                    k={k}
                    url={urls[k]}
                    zoom={s.zoom[k]}
                    onMessage={(data) => onWebMessage(k, data)}
                    onFail={(d) => reportError('chat-acilmadi', `${d} (${s[k]})`)}
                    onLoaded={() => {
                      views.current[k]?.injectJavaScript(composerJs(composeRef.current[k]));
                      if (liveChatOn.current[k]) views.current[k]?.injectJavaScript(chatFlagJs(true)); // sayfa yenilendiyse

                      setTimeout(() => checkModRef.current(k), 2500);
                      setTimeout(() => askViewersRef.current(k), 3000);
                    }}
                    onRef={(r) => {
                      views.current[k] = r;
                    }}
                  />
                ) : (
                  <View style={styles.placeholder}>
                    <Text style={styles.placeholderText}>
                      {PLATFORMS[k].label} için yukarıya yayın linkini yapıştır.
                    </Text>
                  </View>
                )}
              </View>
            </View>,
          ];
        })}
      </View>
      {/* 📖 Ekran rehberi */}
      {coachOpen && (
        <Coach
          steps={COACH.filter((c) => coachRefs.current[c.key])}
          getRef={(key) => coachRefs.current[key]}
          prepare={async (key) => {
            if (collapsed) update({ topCollapsed: false });
            if (actX.current[key] != null) actScroll.current?.scrollTo({ x: Math.max(0, actX.current[key] - 24), animated: false });
          }}
          onClose={() => { setCoachOpen(false); actScroll.current?.scrollTo({ x: 0, animated: true }); }}
        />
      )}
      {/* 🏷️ Yayın başlığı / kategori (en üstte, chat'lerin üstünde) */}
      {!!infoFor && <InfoSheet C={C} ins={{ top: 0, bottom: 0, left: 0, right: 0 }} platform={infoFor} setPlatform={setInfoFor} userAgent={USER_AGENT} onClose={() => setInfoFor(null)} channels={{ twitch: s.twitch || '', kick: String(s.kick || '').replace(/_/g, '-') }} />}
    </View>
  );
}

// 👋 Karşılama + öğretici: birkaç sayfada uygulamayı tanıtır, sonunda Twitch / Kick kanal adını sorar.
// Kanal girilince bir daha çıkmaz; Hesabım → 📖 Nasıl kullanılır? ile ekran rehberi tekrar açılır.
const TOUR = [
  { icon: '🐧', title: "PenguLive'a hoş geldin!", text: 'Twitch ve Kick sohbetini tek ekranda, yan yana takip et. Önce hesabına giriş yap ve izlediğin kanalı seç, sonra sana ekrandaki tuşları tek tek göstereceğim.' },
];
// Giriş sayfası: Twitch / Kick'in kendi sayfası, chat'lerle aynı oturum. Giriş yapılınca hesap adı sayfadan okunur
// (Twitch: "login" çerezi, Kick: kendi hesap bilgisi) ve ekran kendiliğinden kapanır; Bitti ile de kapatılabilir.
const LOGIN_DETECT_JS = `(function(){
  if (window.__penguLoginWatch) return; window.__penguLoginWatch = 1;
  function post(v){ try { window.ReactNativeWebView.postMessage(JSON.stringify({ penguLogin: v })); } catch (e) {} }
  function ck(n){ var m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; }
  function check(){
    if (location.hostname.indexOf('twitch.tv') >= 0) { var l = ck('login'); if (l && ck('auth-token')) post(l); return; }
    var t = ck('session_token');
    if (t) fetch('/api/v1/user', { credentials: 'include', headers: { Accept: 'application/json', Authorization: 'Bearer ' + t } })
      .then(function(r){ return r.ok ? r.json() : null; }).then(function(u){ if (u && u.username) post(u.username); }).catch(function(){});
  }
  check(); setInterval(check, 2000);
  // Kick'in /login adresi ana sayfayı açıyor: giriş penceresini kendimiz açalım (açılınca bir daha dokunma)
  if (location.hostname.indexOf('kick.com') >= 0 && !ck('session_token')) {
    var n = 0, t = setInterval(function(){
      if (document.querySelector('input[type=password]') || ++n > 30) return clearInterval(t);
      var b = document.querySelector('[data-testid="login"]'); if (b) b.click();
    }, 700);
    // Giriş sırasında bir yayın açılırsa durdur ve sesini kapat
    setInterval(function(){ if (ck('session_token')) return; document.querySelectorAll('video').forEach(function(v){ v.muted = true; if (!v.paused) v.pause(); }); }, 500);
  }
})(); true;`;
function LoginView({ platform, onDone }) {
  const sent = useRef(false);
  const finish = (name) => { if (sent.current) return; sent.current = true; onDone(name || ''); };
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderBottomWidth: 1, borderBottomColor: C.border, backgroundColor: C.panel }}>
        <Image source={PLAT_IMG[platform]} style={{ width: 22, height: 22, borderRadius: 5 }} />
        <Text style={{ color: C.text, fontWeight: '700', flex: 1 }} numberOfLines={2}>{PLATFORMS[platform].label} girişi · giriş yapınca ekran kendiliğinden kapanır</Text>
        <Pressable onPress={() => finish('')} style={{ paddingHorizontal: 14, height: 36, borderRadius: 8, backgroundColor: '#9146ff', justifyContent: 'center' }}>
          <Text style={{ color: '#fff', fontWeight: '800' }}>Bitti ✓</Text>
        </Pressable>
      </View>
      <WebView
        source={{ uri: LOGIN_URL[platform] }}
        userAgent={USER_AGENT}
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        domStorageEnabled
        javaScriptEnabled
        setSupportMultipleWindows={false}
        injectedJavaScript={LOGIN_DETECT_JS}
        onMessage={(e) => { try { const m = JSON.parse(e.nativeEvent.data); if (m && m.penguLogin) setTimeout(() => finish(String(m.penguLogin)), 600); } catch {} }}
        onShouldStartLoadWithRequest={(req) => req.isTopFrame === false || isInternalUrl(req.url) || (Linking.openURL(req.url).catch(() => {}), false)}
        style={{ flex: 1 }}
      />
    </View>
  );
}

// 🔑 Hesaplarım: Twitch / Kick'e tam ekran giriş. Sohbet sayfaları aynı oturumu (çerezleri) kullandığı için bir kez
// giriş yapınca bütün kanallarda giriş yapılmış olur. Şifre uygulamaya gelmez; giriş doğrudan Twitch / Kick sayfasında yapılır.
// Kick: ana sayfa/login arkada yayın oynatıyor; videosuz bir sayfada giriş penceresini açıyoruz
const LOGIN_URL = { twitch: 'https://www.twitch.tv/login', kick: 'https://kick.com/terms-of-service' };
function AccountsSheet({ accounts, onClose, onLoggedIn, onLogout, items = [] }) {
  const [login, setLogin] = useState(null); // 'twitch' | 'kick'
  // 🔗 Resmi bağlantı (başlık / kategori ve ileride alertler için): Hesabım'da durumu ve tuşu
  const [resmi, refreshResmi] = useResmi();
  const [resmiFor, setResmiFor] = useState(null);
  const done = (k, name) => {
    setLogin(null);
    onLoggedIn(k, name);
    // Giriş yapılınca resmi bağlantı da hemen arkasından istenir (zaten bağlıysa sorulmaz)
    if (name && !(resmi[k] && resmi[k].bagli)) setTimeout(() => setResmiFor(k), 400);
  };
  return (
    <Modal animationType="slide" onRequestClose={() => (resmiFor ? setResmiFor(null) : login ? setLogin(null) : onClose())} supportedOrientations={['portrait', 'landscape']}>
      <SafeAreaProvider>
        <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top', 'bottom', 'left', 'right']}>
          {resmiFor ? (
            <ResmiBaglanView C={C} platform={resmiFor} userAgent={USER_AGENT} onClose={() => { setResmiFor(null); refreshResmi(); }} onDone={() => { setResmiFor(null); refreshResmi(); }} />
          ) : login ? (
            <LoginView platform={login} onDone={(name) => done(login, name)} />
          ) : (
            <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ color: C.text, fontSize: 20, fontWeight: '800', flex: 1 }}>👤 Hesabım</Text>
                <Pressable onPress={onClose} hitSlop={10}><Text style={{ color: C.text, fontSize: 20 }}>✕</Text></Pressable>
              </View>
              <Text style={{ color: C.muted, fontSize: 14 }}>Bir kez giriş yap, hangi kanalı açarsan aç sohbete yazabilirsin. Şifren uygulamaya gelmez, giriş doğrudan Twitch / Kick'in kendi sayfasında yapılır.</Text>
              {KEYS.map((k) => (
                <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: C.border, backgroundColor: C.panel }}>
                  <Image source={PLAT_IMG[k]} style={{ width: 34, height: 34, borderRadius: 8 }} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: C.text, fontWeight: '800', fontSize: 16 }}>{PLATFORMS[k].label}</Text>
                    <Text style={{ color: accounts[k] ? '#16a34a' : C.muted, fontSize: 13 }}>{accounts[k] ? `✓ Bağlı: ${accounts[k]}` : 'Bağlı değil'}</Text>
                    {resmi[k] && (resmi[k].bagli ? (
                      <Pressable
                        onPress={() => Alert.alert('Resmi bağlantı', `${PLATFORMS[k].label} resmi bağlantısı kaldırılsın mı? Başlık / kategori kaydetmek için tekrar bağlanman gerekir.`, [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Kaldır', style: 'destructive', onPress: () => KR.cikis(k).then(refreshResmi) }])}
                        hitSlop={6}
                      >
                        <Text style={{ color: '#16a34a', fontSize: 12, marginTop: 2 }}>✅ Resmi bağlı: {resmi[k].ad || resmi[k].slug}</Text>
                      </Pressable>
                    ) : (
                      <Pressable onPress={() => setResmiFor(k)} hitSlop={6} style={{ marginTop: 6, alignSelf: 'flex-start', paddingHorizontal: 10, height: 30, borderRadius: 8, justifyContent: 'center', backgroundColor: PLATFORMS[k].color }}>
                        <Text style={{ color: k === 'kick' ? '#111' : '#fff', fontWeight: '700', fontSize: 12 }}>🔗 Resmi bağlan</Text>
                      </Pressable>
                    ))}
                  </View>
                  {accounts[k] ? (
                    <View style={{ gap: 6 }}>
                      <Pressable onPress={async () => { await onLogout(k); setLogin(k); }} style={{ paddingHorizontal: 12, height: 34, borderRadius: 8, backgroundColor: C.input, justifyContent: 'center' }}>
                        <Text style={{ color: C.text, fontWeight: '700', fontSize: 13 }}>🔄 Hesap değiştir</Text>
                      </Pressable>
                      <Pressable
                        onPress={() =>
                          Alert.alert('Çıkış yap', `${PLATFORMS[k].label} hesabından (${accounts[k]}) çıkılsın mı?`, [
                            { text: 'Vazgeç', style: 'cancel' },
                            { text: 'Çıkış yap', style: 'destructive', onPress: () => onLogout(k) },
                          ])
                        }
                        style={{ paddingHorizontal: 12, height: 34, borderRadius: 8, borderWidth: 1, borderColor: '#dc2626', justifyContent: 'center' }}
                      >
                        <Text style={{ color: '#dc2626', fontWeight: '700', fontSize: 13 }}>🚪 Çıkış yap</Text>
                      </Pressable>
                    </View>
                  ) : (
                    <Pressable onPress={() => setLogin(k)} style={{ paddingHorizontal: 14, height: 38, borderRadius: 9, backgroundColor: PLATFORMS[k].color, justifyContent: 'center' }}>
                      <Text style={{ color: k === 'kick' ? '#111' : '#fff', fontWeight: '800' }}>Giriş yap</Text>
                    </Pressable>
                  )}
                </View>
              ))}
              {/* Eski Ayarlar: seçilince bu pencere kapanır, seçilen açılır */}
              {items.map((it) => (
                <Pressable key={it.label} onPress={() => { onClose(); setTimeout(it.onPress, 350); }} style={{ padding: 14, borderRadius: 12, borderWidth: 1, borderColor: C.border, backgroundColor: C.input }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={{ color: C.text, fontWeight: '800', fontSize: 16 }}>{it.label}</Text>
                    {!!it.dot && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#dc2626' }} />}
                  </View>
                  {!!it.sub && <Text style={{ color: C.muted, fontSize: 13, marginTop: 2 }}>{it.sub}</Text>}
                </Pressable>
              ))}
              <Text style={{ color: C.muted, fontSize: 12 }}>• Twitch'te Google ile giriş çalışmaz: kullanıcı adı ve şifre kullan.{'\n'}• "Bağlı" yazısı, bir sohbet açıkken hesabın algılanınca görünür.{'\n'}• 🔗 Resmi bağlan: Kick / Twitch'in resmi izniyle bağlanır; yayın başlığı ve kategori bununla kaydedilir, platform güncellense de bozulmaz. Bir kere yapılır.</Text>
            </ScrollView>
          )}
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

// 📖 Ekran rehberinin adımları (ekranda olmayan tuş atlanır, ör. Mod sadece mod yetkisi olana görünür)
const COACH = [
  { key: 'link', title: '🔗 Kanal kutusu', text: 'Twitch ya da Kick linkini veya kanal adını buraya yaz. 📋 tuşu kopyaladığın linki tek dokunuşla yapıştırır.' },
  { key: 'events', title: '🔔 Etkinlikler', text: 'Abone, bit, Kicks, bağış ve kanal puanı ödülleri burada görünür. Dokununca hepsini görürsün.' },
  { key: 'pane', title: '💬 Sohbet tuşları', text: '🏷️ yayın başlığı ve kategori · ✏️ mesaj yazma kutusu · ⟳ sohbeti yenile · A− / A+ yazı boyutu.' },
  { key: 'mod', title: '👤 Mod', text: 'Moderatörsen hızlı zaman aşımı, ban ve mesaj silme çubuğunu açar. Sohbette bir kişinin adına dokunman yeter.' },
  { key: 'report', title: '🐞 Sorun bildir', text: 'Bir sorun görürsen buradan bize yaz, en kısa sürede bakarız.' },
  { key: 'tabs', title: '⇆ Görünüm', text: 'Sohbetleri alt alta ya da sekmeli göster.' },
  { key: 'accounts', title: '👤 Hesabım', text: "Twitch ve Kick hesabına buradan bir kez giriş yap: hangi kanalı açarsan aç sohbete yazabilirsin. 📡 Yayın, renk, gizlilik, güncelleme ve bu rehber de burada." },
  { key: 'hide', title: '▲ Gizle', text: 'Üst kısmı gizleyip sohbete daha çok yer aç. İnce şeride dokununca geri gelir.' },
];
// Rehber: ekran kararır, anlatılan tuş parlak kalır, yanında açıklama çıkar
function Coach({ steps, getRef, prepare, onClose }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState(null);
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const rootRef = useRef(null);
  const { width: W, height: H } = useWindowDimensions();
  const st = steps[i];
  useEffect(() => {
    if (!st) { onClose(); return; }
    let dead = false;
    setRect(null);
    (async () => {
      try { await prepare(st.key); } catch {}
      await new Promise((r) => setTimeout(r, 300));
      const r = getRef(st.key);
      if (!r || !r.measureInWindow) { if (!dead) setRect({ x: W / 2, y: H / 3, w: 0, h: 0 }); return; }
      r.measureInWindow((x, y, w, h) => { if (!dead) setRect({ x, y, w, h }); });
    })();
    return () => { dead = true; };
  }, [i]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!st) return null;
  const P = 6;
  const hx = rect ? Math.max(0, rect.x - origin.x - P) : 0;
  const hy = rect ? Math.max(0, rect.y - origin.y - P) : 0;
  const hw = rect ? Math.min(W - hx, rect.w + P * 2) : 0;
  const hh = rect ? rect.h + P * 2 : 0;
  const below = hy + hh + 230 < H;
  const dim = 'rgba(0,0,0,.72)';
  const last = i === steps.length - 1;
  return (
    <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <View ref={rootRef} style={{ flex: 1 }} onLayout={() => rootRef.current?.measureInWindow((x, y) => setOrigin({ x, y }))}>
        {rect ? (
          <>
            <View style={{ position: 'absolute', left: 0, right: 0, top: 0, height: hy, backgroundColor: dim }} />
            <View style={{ position: 'absolute', left: 0, right: 0, top: hy + hh, bottom: 0, backgroundColor: dim }} />
            <View style={{ position: 'absolute', left: 0, width: hx, top: hy, height: hh, backgroundColor: dim }} />
            <View style={{ position: 'absolute', left: hx + hw, right: 0, top: hy, height: hh, backgroundColor: dim }} />
            <View pointerEvents="none" style={{ position: 'absolute', left: hx, top: hy, width: hw, height: hh, borderRadius: 10, borderWidth: 3, borderColor: '#fbbf24' }} />
            <View style={[{ position: 'absolute', left: 14, right: 14, backgroundColor: C.panel, borderRadius: 14, padding: 16, gap: 8, borderWidth: 1, borderColor: C.border }, below ? { top: hy + hh + 12 } : { bottom: H - hy + 12 }]}>
              <Text style={{ color: C.text, fontSize: 18, fontWeight: '800' }}>{st.title}</Text>
              <Text style={{ color: C.text, fontSize: 15, lineHeight: 21 }}>{st.text}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                <Text style={{ color: C.muted, fontSize: 13, flex: 1 }}>{i + 1} / {steps.length}</Text>
                {!last && (
                  <Pressable onPress={onClose} hitSlop={8} style={{ paddingHorizontal: 10, height: 38, justifyContent: 'center' }}>
                    <Text style={{ color: C.muted, fontWeight: '700' }}>Atla</Text>
                  </Pressable>
                )}
                {i > 0 && (
                  <Pressable onPress={() => setI(i - 1)} style={{ paddingHorizontal: 14, height: 38, borderRadius: 9, borderWidth: 1, borderColor: C.border, justifyContent: 'center' }}>
                    <Text style={{ color: C.text, fontWeight: '700' }}>‹ Geri</Text>
                  </Pressable>
                )}
                <Pressable onPress={() => (last ? onClose() : setI(i + 1))} style={{ paddingHorizontal: 18, height: 38, borderRadius: 9, backgroundColor: '#9146ff', justifyContent: 'center' }}>
                  <Text style={{ color: '#fff', fontWeight: '800' }}>{last ? 'Bitir ✓' : 'İleri ›'}</Text>
                </Pressable>
              </View>
            </View>
          </>
        ) : (
          <View style={{ flex: 1, backgroundColor: dim }} />
        )}
      </View>
    </Modal>
  );
}
function Welcome({ onDone }) {
  const tourOnly = false, onClose = () => {};
  const [step, setStep] = useState(0);
  const [login, setLogin] = useState(null); // giriş sayfası açık: 'twitch' | 'kick'
  const [me, setMe] = useState({ twitch: '', kick: '' }); // giriş yapılan hesap adları
  const [tw, setTw] = useState('');
  const [kk, setKk] = useState('');
  const [err, setErr] = useState('');
  // Sayfalar: hoş geldin → giriş yap (Twitch / Kick, isteğe bağlı) → kanal sorma
  const LOGIN_STEP = TOUR.length;
  const last = TOUR.length + 1;
  const go = (n) => { setErr(''); setStep(Math.max(0, Math.min(last, n))); };
  const start = () => {
    const t = cleanChannel(tw), k = cleanChannel(kk);
    if (!t && !k) { setErr('Önce en az bir kanal adı gir 👆'); return; }
    onDone(t, k, me);
  };
  // Giriş ekranı açıkken tam ekran Twitch / Kick sayfası
  if (login)
    return (
      <View style={{ flex: 1, backgroundColor: C.bg }}>
        <LoginView
          platform={login}
          onDone={(name) => {
            const k = login;
            setLogin(null);
            if (!name) return;
            setMe((m) => ({ ...m, [k]: name }));
            // Kendi kanalını kanal kutusuna yaz (Kick adresinde _ yerine -)
            if (k === 'twitch') setTw((v) => v || name.toLowerCase());
            else setKk((v) => v || name.toLowerCase().replace(/_/g, '-'));
          }}
        />
      </View>
    );
  const box = { backgroundColor: C.panel, borderRadius: 16, borderWidth: 1, borderColor: C.border, padding: 22, gap: 12, width: '100%', maxWidth: 460 };
  const input = { height: 46, borderRadius: 10, borderWidth: 1, borderColor: C.border, backgroundColor: C.input, color: C.text, paddingHorizontal: 12, fontSize: 16, flex: 1 };
  const dots = (
    <View style={{ flexDirection: 'row', gap: 6, justifyContent: 'center' }}>
      {Array.from({ length: last + 1 }, (_, i) => (
        <View key={i} style={{ width: i === step ? 18 : 7, height: 7, borderRadius: 4, backgroundColor: i === step ? '#9146ff' : C.border }} />
      ))}
    </View>
  );
  const page = TOUR[step];
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 18 }} keyboardShouldPersistTaps="handled">
      <View style={box}>
        {step === LOGIN_STEP ? (
          <>
            <Text style={{ fontSize: 48, textAlign: 'center' }}>🔑</Text>
            <Text style={{ color: C.text, fontSize: 22, fontWeight: '800', textAlign: 'center' }}>Hesabına giriş yap</Text>
            <Text style={{ color: C.muted, fontSize: 15, textAlign: 'center' }}>Sohbete yazmak için bir kez giriş yap, her kanalda geçerli olur. Şifren uygulamaya gelmez, giriş Twitch / Kick'in kendi sayfasında yapılır.</Text>
            {KEYS.map((k) => (
              <Pressable key={k} onPress={() => !me[k] && setLogin(k)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, height: 52, borderRadius: 12, paddingHorizontal: 14, backgroundColor: me[k] ? C.input : PLATFORMS[k].color }}>
                <Image source={PLAT_IMG[k]} style={{ width: 28, height: 28, borderRadius: 6 }} />
                <Text style={{ color: me[k] ? C.text : k === 'kick' ? '#111' : '#fff', fontWeight: '800', fontSize: 16, flex: 1 }}>
                  {me[k] ? `✓ ${PLATFORMS[k].label}: ${me[k]}` : `${PLATFORMS[k].label} ile giriş yap`}
                </Text>
              </Pressable>
            ))}
            <Text style={{ color: C.muted, fontSize: 12, textAlign: 'center' }}>İstemiyorsan geçebilirsin, sonra 👤 Hesabım'dan da giriş yapılır. Twitch'te Google ile giriş çalışmaz.</Text>
          </>
        ) : page ? (
          <>
            <Text style={{ fontSize: 56, textAlign: 'center' }}>{page.icon}</Text>
            <Text style={{ color: C.text, fontSize: 22, fontWeight: '800', textAlign: 'center' }}>{page.title}</Text>
            <Text style={{ color: C.muted, fontSize: 16, textAlign: 'center', lineHeight: 23 }}>{page.text}</Text>
          </>
        ) : (
          <>
            <Text style={{ fontSize: 48, textAlign: 'center' }}>📺</Text>
            <Text style={{ color: C.text, fontSize: 22, fontWeight: '800', textAlign: 'center' }}>Hangi kanalı izliyorsun?</Text>
            <Text style={{ color: C.muted, fontSize: 15, textAlign: 'center' }}>Kanal adını yaz. Sadece birini de yazabilirsin, sonra en üstteki kutudan değiştirebilirsin.</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Image source={PLAT_IMG.twitch} style={{ width: 26, height: 26, borderRadius: 6 }} />
              <TextInput value={tw} onChangeText={(v) => { setTw(v); setErr(''); }} placeholder="Twitch kanal adı" placeholderTextColor={C.ph} autoCapitalize="none" autoCorrect={false} style={input} returnKeyType="next" />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Image source={PLAT_IMG.kick} style={{ width: 26, height: 26, borderRadius: 6 }} />
              <TextInput value={kk} onChangeText={(v) => { setKk(v); setErr(''); }} placeholder="Kick kanal adı" placeholderTextColor={C.ph} autoCapitalize="none" autoCorrect={false} style={input} returnKeyType="done" onSubmitEditing={start} />
            </View>
            {!!err && <Text style={{ color: '#dc2626', fontWeight: '700', textAlign: 'center' }}>{err}</Text>}
          </>
        )}
        {dots}
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
          {step > 0 && (
            <Pressable onPress={() => go(step - 1)} style={{ flex: 1, height: 46, borderRadius: 10, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: C.text, fontWeight: '700' }}>‹ Geri</Text>
            </Pressable>
          )}
          <Pressable
            onPress={() => (step < last ? go(step + 1) : tourOnly ? onClose() : start())}
            style={{ flex: 2, height: 46, borderRadius: 10, backgroundColor: '#9146ff', alignItems: 'center', justifyContent: 'center' }}
          >
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>{step === LOGIN_STEP && !me.twitch && !me.kick ? 'Şimdilik geç ›' : step < last ? 'İleri ›' : tourOnly ? 'Tamam' : 'Başla 🚀'}</Text>
          </Pressable>
        </View>
        {step < LOGIN_STEP && (
          <Pressable onPress={() => (tourOnly ? onClose() : go(LOGIN_STEP))} hitSlop={8}>
            <Text style={{ color: C.muted, textAlign: 'center', fontSize: 13 }}>{tourOnly ? 'Kapat' : 'Tanıtımı atla'}</Text>
          </Pressable>
        )}
      </View>
    </ScrollView>
  );
}

// 🎨 Renk seçici: hazır renkler + bütün tonlar (36 renk) + gri tonları
const HUES = Array.from({ length: 36 }, (_, i) => {
  const h = i * 10;
  const f = (n) => { const k = (n + h / 30) % 12; return Math.round((0.5 - 0.45 * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, '0'); };
  return '#' + f(0) + f(8) + f(4);
});
// ⚙️ Ayarlar penceresi: seçilen satır açılırken pencere kapanır
function SettingsSheet({ items, onClose }) {
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,.55)', justifyContent: 'center', padding: 16 }} onPress={onClose}>
        <Pressable style={{ backgroundColor: C.panel, borderRadius: 12, borderWidth: 1, borderColor: C.border, padding: 14, gap: 8 }} onPress={() => {}}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
            <Text style={{ color: C.text, fontSize: 16, fontWeight: '700', flex: 1 }}>🔧 Ayarlar</Text>
            <Pressable onPress={onClose} hitSlop={10}><Text style={{ color: C.text, fontSize: 18 }}>✕</Text></Pressable>
          </View>
          {items.map((it) => (
            <Pressable
              key={it.label}
              onPress={() => { onClose(); it.onPress(); }}
              style={{ borderWidth: 1, borderColor: C.border, backgroundColor: C.input, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ color: C.text, fontSize: 15, fontWeight: '700' }}>{it.label}</Text>
                {!!it.count && <Text style={{ color: '#fff', backgroundColor: '#e5484d', borderRadius: 9, minWidth: 18, textAlign: 'center', fontSize: 11, fontWeight: '700', paddingHorizontal: 5, overflow: 'hidden' }}>{it.count}</Text>}
                {!!it.dot && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#e5484d' }} />}
              </View>
              <Text style={{ color: C.muted, fontSize: 12, marginTop: 2 }}>{it.sub}</Text>
            </Pressable>
          ))}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// 🔔 Tek etkinlik satırı: platform logosu + simge + kim + ne yaptı (+ mesajı)
function EvLine({ e, compact }) {
  const big = ['giftbomb', 'raid', 'donation'].includes(e.type) || (e.type === 'bits' && e.amount >= 500);
  const time = new Date(e.at || Date.now()).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start', paddingVertical: compact ? 2 : 7, paddingHorizontal: compact ? 0 : 6, backgroundColor: !compact && big ? 'rgba(251,191,36,.12)' : 'transparent', borderRadius: 6 }}>
      <Image source={PLAT_IMG[e.p]} style={{ width: 18, height: 18, borderRadius: 4, marginTop: 1 }} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: C.text, fontSize: 14 }} numberOfLines={compact ? 1 : undefined}>
          {EV.ICON[e.type] || '•'} <Text style={{ fontWeight: '700' }}>{e.user}</Text> {EV.describe(e)}
        </Text>
        {!!e.msg && !compact && <Text style={{ color: C.muted, fontSize: 12, marginTop: 2 }} numberOfLines={4}>“{String(e.msg).slice(0, 300)}”</Text>}
      </View>
      <Text style={{ color: C.muted, fontSize: 11 }}>{time}</Text>
    </View>
  );
}

const SL_TEXT = { connecting: 'Streamlabs bağlanıyor…', ok: '● Streamlabs bağlı', retry: 'Streamlabs tekrar bağlanıyor…', bad: 'Streamlabs token hatalı', off: '' };
function EventsSheet({ events, slToken, slState, onSaveToken, onClear, onClose }) {
  const [setOpen, setSetOpen] = useState(false);
  const [tok, setTok] = useState(slToken);
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,.55)', justifyContent: 'center', padding: 12 }}>
        <View style={{ flex: 1, maxHeight: '94%', backgroundColor: C.panel, borderRadius: 12, borderWidth: 1, borderColor: C.border, padding: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <Text style={{ color: C.text, fontSize: 16, fontWeight: '700' }}>🔔 Etkinlikler</Text>
            {!!SL_TEXT[slState] && <Text style={{ color: slState === 'ok' ? '#16a34a' : slState === 'bad' ? '#dc2626' : C.muted, fontSize: 11 }}>{SL_TEXT[slState]}</Text>}
            <View style={{ flex: 1 }} />
            <Pressable onPress={() => { setTok(slToken); setSetOpen(!setOpen); }} hitSlop={8}><Text style={{ color: C.text, fontSize: 17 }}>⚙</Text></Pressable>
            <Pressable onPress={() => events.length && Alert.alert('Temizle', 'Etkinlik listesi temizlensin mi?', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Temizle', style: 'destructive', onPress: onClear }])} hitSlop={8}><Text style={{ color: C.text, fontSize: 17 }}>🗑</Text></Pressable>
            <Pressable onPress={onClose} hitSlop={10}><Text style={{ color: C.text, fontSize: 18 }}>✕</Text></Pressable>
          </View>
          {setOpen && (
            <View style={{ borderWidth: 1, borderColor: C.border, borderRadius: 8, padding: 10, gap: 6, marginBottom: 8 }}>
              <Text style={{ color: C.text, fontWeight: '700' }}>💰 Bağışlar ve Twitch takipleri (Streamlabs)</Text>
              <Text style={{ color: C.muted, fontSize: 12 }}>Abone, hediye abone, bit, Kicks ve Kick takipleri chat'ten kendiliğinden gelir. Bağışlar ve Twitch takipleri chat'te görünmediği için Streamlabs'ten alınır.</Text>
              <Text style={{ color: C.muted, fontSize: 12 }}>streamlabs.com → Settings → API Settings → API Tokens → "Your Socket API Token"ı kopyalayıp yapıştır. Sadece bu telefonda saklanır, kimseyle paylaşma.</Text>
              <TextInput value={tok} onChangeText={setTok} placeholder="Socket API Token" placeholderTextColor={C.ph} secureTextEntry autoCapitalize="none" autoCorrect={false}
                style={{ height: 40, borderRadius: 8, borderWidth: 1, borderColor: C.border, backgroundColor: C.input, color: C.text, paddingHorizontal: 10 }} />
              <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
                {!!slToken && (
                  <Pressable onPress={() => { onSaveToken(''); setTok(''); setSetOpen(false); }} style={{ paddingHorizontal: 12, height: 36, borderRadius: 8, borderWidth: 1, borderColor: C.border, justifyContent: 'center' }}>
                    <Text style={{ color: C.text, fontWeight: '600' }}>Bağlantıyı kaldır</Text>
                  </Pressable>
                )}
                <Pressable onPress={() => { onSaveToken(tok.trim()); setSetOpen(false); }} style={{ paddingHorizontal: 16, height: 36, borderRadius: 8, backgroundColor: '#9146ff', justifyContent: 'center' }}>
                  <Text style={{ color: '#fff', fontWeight: '700' }}>Kaydet</Text>
                </Pressable>
              </View>
            </View>
          )}
          <ScrollView contentContainerStyle={{ gap: 2, paddingBottom: 8 }}>
            {events.length ? events.map((e, i) => <EvLine key={(e.id || '') + i} e={e} />) : (
              <Text style={{ color: C.muted, textAlign: 'center', marginTop: 20 }}>Henüz etkinlik yok. Abone, hediye abone, bit, Kicks, bağış ve takipler burada görünür.</Text>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// 🔒 Gizlilik metni: uygulamanın içinde gösterilir (src/privacy.js, PC ile aynı içerik)
function PrivacySheet({ onClose }) {
  const P = require('./src/privacy');
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,.55)', justifyContent: 'center', padding: 12 }}>
        <View style={{ flex: 1, maxHeight: '94%', backgroundColor: C.panel, borderRadius: 12, borderWidth: 1, borderColor: C.border, padding: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
            <Text style={{ color: C.text, fontSize: 16, fontWeight: '700', flex: 1 }}>🔒 Gizlilik</Text>
            <Pressable onPress={onClose} hitSlop={10}><Text style={{ color: C.text, fontSize: 18 }}>✕</Text></Pressable>
          </View>
          <ScrollView contentContainerStyle={{ paddingBottom: 8 }}>
            <Text style={{ color: C.muted, fontSize: 12, marginBottom: 4 }}>Son güncelleme: {P.UPDATED}</Text>
            {P.SECTIONS.map((sec, i) => (
              <View key={i} style={{ marginTop: sec.h ? 12 : 4 }}>
                {!!sec.h && <Text style={{ color: C.text, fontSize: 15, fontWeight: '700', marginBottom: 4 }}>{sec.h}</Text>}
                {(sec.p || []).map((t, j) => <Text key={j} style={{ color: C.text, fontSize: 13, lineHeight: 19, marginBottom: 4 }}>{t}</Text>)}
                {(sec.list || []).map((t, j) => (
                  <View key={j} style={{ flexDirection: 'row', gap: 6, marginBottom: 4 }}>
                    <Text style={{ color: C.text, fontSize: 13, lineHeight: 19 }}>•</Text>
                    <Text style={{ color: C.text, fontSize: 13, lineHeight: 19, flex: 1 }}>{t}</Text>
                  </View>
                ))}
              </View>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// "#ff8800", "ff8800" ya da kısa "#f80" → "#ff8800"; hatalıysa null
function normHex(v) {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(v || '').trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return '#' + h.toLowerCase();
}
function ThemePicker({ current, onPick, onClose }) {
  const cur = String(current || THEME_DEFAULT).toLowerCase();
  const [hexText, setHexText] = useState(cur);
  const [hexBad, setHexBad] = useState(false);
  const applyHex = () => {
    const c = normHex(hexText);
    if (!c) return setHexBad(true);
    setHexText(c);
    onPick(c);
  };
  const Sw = ({ c, label, size = 44 }) => {
    const t = themeFrom(c);
    return (
      <Pressable onPress={() => { setHexText(c); onPick(c); }} style={{ width: size, height: size, borderRadius: 8, backgroundColor: t.panel, borderWidth: cur === c.toLowerCase() ? 3 : 1, borderColor: cur === c.toLowerCase() ? '#fff' : 'rgba(255,255,255,.3)', alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 2 }}>
        {!!label && <Text style={{ color: t.text, fontSize: 9, fontWeight: '700' }}>{label}</Text>}
      </Pressable>
    );
  };
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,.55)', justifyContent: 'center', padding: 16 }} onPress={onClose}>
        <Pressable style={{ backgroundColor: C.panel, borderRadius: 12, borderWidth: 1, borderColor: C.border, padding: 14, gap: 10 }} onPress={() => {}}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={{ color: C.text, fontSize: 16, fontWeight: '700', flex: 1 }}>🎨 Renk teması</Text>
            <Pressable onPress={onClose} hitSlop={10}><Text style={{ color: C.text, fontSize: 18 }}>✕</Text></Pressable>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {THEME_PRESETS.map(([name, c]) => <Sw key={c} c={c} label={name} size={58} />)}
          </View>
          <Text style={{ color: C.muted, fontSize: 12 }}>Tüm renkler</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
            {HUES.map((c) => <Sw key={c} c={c} size={30} />)}
          </View>
          <Text style={{ color: C.muted, fontSize: 12 }}>Renk kodu</Text>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TextInput
              value={hexText}
              onChangeText={(v) => { setHexText(v); setHexBad(false); }}
              onSubmitEditing={applyHex}
              placeholder="#ff8800"
              placeholderTextColor={C.ph}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={7}
              style={{ flex: 1, height: 40, borderRadius: 8, borderWidth: 1, borderColor: hexBad ? '#dc2626' : C.border, backgroundColor: C.input, color: C.text, paddingHorizontal: 10 }}
            />
            <View style={{ width: 40, height: 40, borderRadius: 8, borderWidth: 1, borderColor: C.border, backgroundColor: normHex(hexText) || 'transparent' }} />
            <Pressable onPress={applyHex} style={{ height: 40, paddingHorizontal: 14, borderRadius: 8, backgroundColor: '#9146ff', justifyContent: 'center' }}>
              <Text style={{ color: '#fff', fontWeight: '700' }}>Uygula</Text>
            </Pressable>
          </View>
          <Pressable onPress={() => { setHexText(THEME_DEFAULT); onPick(THEME_DEFAULT); }} style={{ alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: C.border, backgroundColor: C.input }}>
            <Text style={{ color: C.text, fontWeight: '600' }}>↺ Varsayılan (Beyaz)</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Act({ label, on, dot, count, onPress, onLongPress, cref, onLay }) {
  return (
    <Pressable
      ref={cref}
      collapsable={false}
      onLayout={onLay}
      style={[styles.act, on && styles.iconBtnActive]}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={1500}
      accessibilityLabel={label.replace(/^\S+\s/, '')}
    >
      <Text style={styles.actText}>{label}</Text>
      {count > 0 && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{count > 9 ? '9+' : count}</Text>
        </View>
      )}
      {!!dot && <View style={[styles.badge, { minWidth: 12, height: 12, top: -3, right: -3 }]} />}
    </Pressable>
  );
}

function viewerText(n) {
  if (n === undefined) return '';
  if (n === null) return ' · kapalı';
  return ` · 👁 ${n.toLocaleString('tr-TR')}`;
}

function PaneHeader({ k, channel, viewers, cat, compose, onAction, bref }) {
  return (
    <View style={[styles.paneHead, { borderBottomColor: PLATFORMS[k].color }]}>
      <Image source={PLAT_IMG[k]} style={styles.platLogo} />
      {/* Kanal yoksa platform adı; varsa logo yeter, yer kanal + izleyici + kategoriye kalsın (hepsi tek satır, kesilmez) */}
      {!channel && <Text style={styles.paneTitle}>{PLATFORMS[k].label}</Text>}
      <View style={{ flex: 1, minWidth: 0 }}>
        {!!channel && (
          <Text style={styles.paneChan} numberOfLines={1}>
            {channel}
            {viewerText(viewers)}
          </Text>
        )}
        {!!(channel && cat && viewers != null) && <Text style={styles.paneCat} numberOfLines={1}>🎮 {cat}</Text>}
      </View>
      <PaneButtons k={k} compose={compose} onAction={onAction} bref={bref} />
    </View>
  );
}

function PaneToolbar({ k, cat, compose, onAction, bref }) {
  return (
    <View style={[styles.paneHead, { borderBottomColor: PLATFORMS[k].color, justifyContent: 'flex-end' }]}>
      <Text style={[styles.paneCat, { flex: 1 }]} numberOfLines={1}>{cat ? `🎮 ${cat}` : ''}</Text>
      <PaneButtons k={k} compose={compose} onAction={onAction} bref={bref} />
    </View>
  );
}

function PaneButtons({ k, compose, onAction, bref }) {
  const btn = (act, label, on) => (
    <Pressable key={act} style={[styles.mini, on && styles.miniOn]} onPress={() => onAction(k, act)} hitSlop={4}>
      <Text style={styles.miniText}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={styles.row} ref={bref} collapsable={false}>
      {btn('info', '🏷️')}
      {btn('compose', '✏️', compose)}
      {btn('chat', '⟳')}
      {btn('zoom-out', 'A−')}
      {btn('zoom-in', 'A+')}
    </View>
  );
}

function ChatView({ k, url, zoom, onRef, onMessage, onLoaded, onFail }) {
  const inner = useRef(null);
  const setRef = useCallback(
    (r) => {
      inner.current = r;
      onRef(r);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const onShouldStart = (req) => {
    // iOS: alt çerçeveler (reklam, emote vb.) serbest
    if (req.isTopFrame === false) return true;
    if (isInternalUrl(req.url)) return true;
    // Chat'teki dış linkler telefonun tarayıcısında açılır
    Linking.openURL(req.url).catch(() => {});
    return false;
  };

  return (
    <WebView
      ref={setRef}
      source={{ uri: url }}
      style={styles.webview}
      containerStyle={styles.webview}
      userAgent={USER_AGENT}
      injectedJavaScriptBeforeContentLoaded={VIEWPORT_JS + WS_SNIFF_JS}
      injectedJavaScript={zoomJs(zoom) + FIT_POPUPS_JS + PICK_USER_JS + '\ntrue;'}
      onMessage={(e) => onMessage(e.nativeEvent.data)}
      onLoadEnd={() => onLoaded?.()}
      onShouldStartLoadWithRequest={onShouldStart}
      // Girişlerin kalıcı olması için
      sharedCookiesEnabled
      thirdPartyCookiesEnabled
      domStorageEnabled
      javaScriptEnabled
      // Açılır pencereler (giriş vb.) aynı panelde açılsın
      setSupportMultipleWindows={false}
      // 🔒 Şifresiz içerik ve telefon dosyalarına erişim kapalı
      mixedContentMode="never"
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      javaScriptCanOpenWindowsAutomatically
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction
      allowsBackForwardNavigationGestures
      pullToRefreshEnabled={false}
      overScrollMode="never"
      // Arka planda sistem WebView'i kapatırsa paneli yeniden yükle
      onContentProcessDidTerminate={() => inner.current?.reload()}
      onRenderProcessGone={() => inner.current?.reload()}
      onError={(e) => onFail?.(`${PLATFORMS[k].label}: ${e.nativeEvent?.description || e.nativeEvent?.code || 'yüklenemedi'}`)}
      onHttpError={(e) => {
        if (e.nativeEvent.statusCode === 404) {
          Alert.alert(PLATFORMS[k].label, 'Kanal bulunamadı. Linki kontrol et.');
        }
      }}
    />
  );
}

// 🎨 Renk teması: C değiştirilir ve stiller yeniden üretilir (ayarlardan themeColor)
function applyThemeColors(color) {
  Object.assign(C, themeFrom(color));
  styles = makeStyles();
  applyModalTheme(C);
}
const C = {
  // Varsayılan: beyaz (açık) tema — 🎨 Renk'ten değiştirilir (src/theme.js)
  ...themeFrom('#ffffff'),
};

let styles = makeStyles();
function makeStyles() {
  return StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  hidden: { display: 'none' },

  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: C.panel,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  linkBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingLeft: 8,
    backgroundColor: C.input,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 8,
    overflow: 'hidden',
  },
  linkInput: { flex: 1, minWidth: 0, color: C.text, fontSize: 13, paddingVertical: 0 },
  pasteBtn: {
    flexShrink: 0,
    height: '100%',
    paddingHorizontal: 10,
    justifyContent: 'center',
    backgroundColor: PLATFORMS.twitch.color,
  },
  pasteText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panel2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconText: { color: C.text, fontSize: 18 },
  iconBtnActive: { backgroundColor: C.border },
  annBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#2563eb' },
  annText: { flex: 1, color: '#fff', fontWeight: '700', fontSize: 13 },
  storeBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#fff7ed', borderBottomWidth: 2, borderBottomColor: '#f27a1a' },
  storeIcon: { fontSize: 26 },
  storeSmall: { color: '#6b7280', fontSize: 12 },
  storeTitle: { color: '#111827', fontWeight: '800', fontSize: 14 },
  storeBtn: { backgroundColor: '#f27a1a', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 },
  storeBtnText: { color: '#fff', fontWeight: '800' },
  maint: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 200,
    elevation: 20,
    backgroundColor: C.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  maintTitle: { color: C.text, fontSize: 30, fontWeight: '800', marginTop: 8 },
  maintMsg: { color: C.text, fontSize: 16, textAlign: 'center', marginTop: 10 },
  maintSmall: { color: C.muted, fontSize: 12, marginTop: 14 },
  // Sığmazsa alt satıra geçer; hiçbir düğme ekran dışında kalmaz
  expandBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: C.panel2, borderBottomWidth: 1, borderBottomColor: C.border },
  expandText: { color: C.text, fontSize: 13, fontWeight: '700', flexShrink: 1 },
  expandBadge: { color: '#fff', backgroundColor: '#e5484d', borderRadius: 9, minWidth: 18, textAlign: 'center', fontSize: 11, fontWeight: '700', paddingHorizontal: 5, overflow: 'hidden' },
  evStrip: { paddingHorizontal: 10, paddingVertical: 3, gap: 1, minHeight: 24, justifyContent: 'center', backgroundColor: C.panel2, borderBottomWidth: 1, borderBottomColor: C.border },
  evStripNew: { backgroundColor: 'rgba(251,191,36,.18)' },
  actScroll: { flexGrow: 0, backgroundColor: C.panel2, borderBottomWidth: 1, borderBottomColor: C.border },
  actBar: { flexDirection: 'row', gap: 6, paddingHorizontal: 8, paddingVertical: 4 },
  act: { height: 28, paddingHorizontal: 9, borderRadius: 8, borderWidth: 1, borderColor: C.border, backgroundColor: C.panel, justifyContent: 'center' },
  actText: { color: C.text, fontSize: 12, fontWeight: '600' },
  menuBackdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 50 },
  menu: {
    position: 'absolute',
    top: 52,
    right: 8,
    minWidth: 220,
    backgroundColor: C.panel2,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingVertical: 4,
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 12,
  },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  menuIcon: { fontSize: 18, width: 24, textAlign: 'center', color: C.text },
  menuLabel: { flex: 1, color: C.text, fontSize: 15 },
  menuFoot: { color: C.muted, fontSize: 11, paddingHorizontal: 14, paddingTop: 6, paddingBottom: 8 },
  badge: {
    position: 'absolute',
    top: -5,
    right: -5,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: '#e0463d',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  modBar: { backgroundColor: C.panel2, paddingHorizontal: 8, paddingVertical: 6, gap: 6, borderBottomWidth: 1, borderBottomColor: C.border },
  modRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  modInput: {
    height: 34,
    paddingHorizontal: 10,
    paddingVertical: 0,
    color: C.text,
    fontWeight: '600',
    backgroundColor: C.input,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 6,
  },
  chip: { height: 34, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 6, borderWidth: 1 },
  chipText: { color: C.text, fontWeight: '600', fontSize: 13 },
  modBtn: { height: 34, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 6, backgroundColor: C.border },
  banBtn: { backgroundColor: '#b3261e' },
  modBtnText: { color: C.text, fontWeight: '700' },
  modUnit: { color: C.muted, fontSize: 12 },
  disabled: { opacity: 0.45 },
  updateBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: '#1f8f3a',
  },
  updateText: { color: '#fff', fontWeight: '700', flex: 1 },
  updateClose: { color: '#fff', fontSize: 16, paddingLeft: 12 },
  hint: { paddingHorizontal: 10, paddingVertical: 3, fontSize: 12, backgroundColor: C.panel },
  dot: { width: 8, height: 8, borderRadius: 4 },
  platLogo: { width: 18, height: 18, borderRadius: 4 },
  linkLogo: { width: 15, height: 15, borderRadius: 3 },

  tabBar: { flexDirection: 'row', backgroundColor: C.panel2 },
  tab: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderBottomWidth: 3,
    borderBottomColor: 'transparent',
  },
  tabText: { color: C.muted, fontWeight: '600' },
  tabTextActive: { color: C.text },

  panes: { flex: 1 },
  pane: { flex: 1, backgroundColor: C.panel, overflow: 'hidden' },
  paneHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 8,
    backgroundColor: C.panel2,
    borderBottomWidth: 2,
  },
  paneTitle: { color: C.text, fontWeight: '700' },
  paneChan: { color: C.muted, fontSize: 12 },
  paneCat: { color: C.text, fontSize: 11, fontWeight: '600' },
  mini: {
    paddingHorizontal: 9,
    height: 26,
    justifyContent: 'center',
    borderRadius: 5,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panel,
  },
  miniText: { color: C.text, fontSize: 12 },
  miniOn: { backgroundColor: '#ffe9a8', borderColor: '#e0a800' },
  paneBody: { flex: 1 },
  webview: { flex: 1, backgroundColor: C.panel },
  placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  placeholderText: { color: C.muted, textAlign: 'center' },

  divider: { backgroundColor: C.border },
  dividerV: { height: 2 },
  dividerH: { width: 2 },
  });
}
