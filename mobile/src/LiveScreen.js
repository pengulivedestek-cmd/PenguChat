// 📡 Telefondan yayın: aynı anda Twitch + Kick. Kamera + mikrofon görüntüsü RTMP / RTMPS ile gönderilir.
// - Bağlantı koparsa yayın "Bitir"e basılana kadar kendiliğinden tekrar bağlanır.
// - Bitrate çok düşerse yayına "Bitrate düşük, lütfen bekleyiniz" yazısı gider, düzelince kameraya döner.
// - 🤳 Dual cam: ön ve arka kamera aynı anda (ikinci kamera sürüklenebilir bir kutuda; telefon desteklemiyorsa uyarı çıkar).
// - 🖼️ Ekran öğeleri: PenguLive logosu, kendi resimlerin ve 🔔 alertler (uygulama kendisi çizer) yayına eklenir; sürükle, büyüt / küçült, aç / kapat.
//   Donate sayfasının abone / bağış sesleri de yayına karışır (🔊 / 🔇).
// Yayın anahtarları ve donate linkleri sadece bu telefonda saklanır; sadece Twitch'e / Kick'e / donate sitesine gider.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, FlatList, Image, Linking, Modal, PanResponder, PermissionsAndroid, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PLATFORMS, isInternalUrl } from './links';
import { PICK_USER_JS } from './injected';
import { WS_SNIFF_JS } from './wsSniff';
const { describe: evDescribe, ICON: EV_ICON } = require('./events');
const KR = require('./kickResmi');

const HAS_LIVE = Platform.OS === 'android' || Platform.OS === 'ios';
const live = HAS_LIVE ? require('../modules/pengu-live/src') : null;
const PenguLiveView = live?.PenguLiveView || null;
const keepAwake = HAS_LIVE ? require('expo-keep-awake') : null;
const SO = HAS_LIVE ? require('expo-screen-orientation') : null;

const KEY_STORE = 'penguchat:liveKeys';
const CHAT_STORE = 'penguchat:liveChat';
const CYCLE_STORE = 'penguchat:liveCycleSec'; // 🔁 sıralı logoların değişme süresi
const CYCLE_ANIM_STORE = 'penguchat:liveCycleAnim'; // ✨ sıralı logoların geçiş animasyonu
const CYCLE_ANIMS = { none: 'Geçiş yok', slide: 'Kayarak gel', zoom: 'Büyüyerek gel', bounce: 'Zıplayarak gel' };
const EV_POS_STORE = 'penguchat:liveEvPos'; // 🔔 etkinlik tuşunun yeri (chat kapalıyken)
const SET_STORE = 'penguchat:liveSettings';
const OV_STORE = 'penguchat:liveOverlays';
// Yer ve boyut: görüntünün yüzdesi (x, y = sol üst köşe, w = genişlik)
const CAM_OV = { id: 'cam', type: 'cam', name: '🤳 İkinci kamera', on: false, x: 66, y: 60, w: 30, rot: 0, mirror: false };
// 🔔 Alertler: uygulama kendisi çizer (link / sayfa yok): logo ya da GIF + "isim abone oldu!" yazısı
const ALERT_OV = { id: 'alert', type: 'alert', name: '🔔 Alertler', on: true, x: 30, y: 6, w: 40 };
const DEFAULT_OV = [{ id: 'logo', type: 'logo', name: '🐧 PenguLive logosu', on: true, x: 84, y: 3, w: 13 }, CAM_OV, ALERT_OV];
const ALERT_STORE = 'penguchat:liveAlerts';
const ALERT_SOUND = 'https://pengulive.com/media/alert.wav';
const ALERT_TYPES = [
  { k: 'sub', label: '⭐ Abone', def: '{isim} abone oldu!', amt: '' },
  { k: 'gift', label: '🎁 Hediye abone', def: '{isim} {miktar} abonelik hediye etti!', amt: '5' },
  { k: 'bits', label: '💎 Bit', def: '{isim} {miktar} bit attı!', amt: '100' },
  { k: 'kicks', label: '🟩 Kicks', def: '{isim} {miktar} Kicks attı!', amt: '50' },
  { k: 'donation', label: '💰 Bağış', def: '{isim} {miktar} bağış yaptı!', amt: '50 ₺' },
];
const ALERT_SECS = [4, 6, 8, 10];
const ALERT_LOCAL = { hp: '🎧 Sende: sadece kulaklıkta', all: '📱 Sende: her zaman', off: '🔕 Sende: kapalı' };
const ALERT_DEF = { sound: true, local: 'hp', sec: 6, t: {} }; // t[k] = { off, text, src, aspect }
// iPhone'da uygulama güncellenince klasör yolu değişebiliyor: kayıtlı dosya yolunu bugünkü klasöre çevir
const fixPath = (p) => {
  if (!p || typeof p !== 'string') return p;
  const i = p.indexOf('/pengu_overlays/');
  const d = i >= 0 ? live?.overlayDir?.() : '';
  return d ? d + p.slice(i + '/pengu_overlays'.length) : p;
};
const alertKey = (e) => (e.type === 'giftbomb' ? 'gift' : e.type);
const alertAmt = (e) => {
  switch (e.type) {
    case 'gift': return String(e.count || 1);
    case 'giftbomb': return String(e.count || '');
    case 'bits': case 'kicks': return String(e.amount || '');
    case 'donation': return String(e.amountText || e.amount || '');
    case 'raid': return String(e.count || '');
    case 'sub': return String(e.months || '');
    default: return '';
  }
};
// Şablonu doldur: {isim} → kişinin adı (sarı yazılsın diye işaretli), {miktar} → miktar
const alertText = (tpl, user, amt) =>
  String(tpl || '').replace(/\{isim\}/gi, () => '\u0001' + String(user || '').replace(/[\u0001\u0002]/g, '').slice(0, 30) + '\u0002').replace(/\{miktar\}/gi, () => String(amt || '').slice(0, 20)).replace(/\s+/g, ' ').trim().slice(0, 120);
const SHAPE = { bar: { label: 'Bar (geniş)', aspect: 0.25, w: 40 }, box: { label: 'Kutu (uyarı)', aspect: 0.75, w: 30 } };
const ovAspect = (o, camAspect) => (o.type === 'alert' ? 0.7 : o.type === 'logo' ? 1 : o.type === 'cam' ? camAspect || 0.5625 : o.type === 'web' ? (SHAPE[o.shape] || SHAPE.bar).aspect : o.aspect || 1);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// ⭐ Pro'ya özel: Twitch + Kick aynı anda, logo kaldırma, kendi resim / donate bar, dual cam, 1080p
export const PRO_TEXT = 'Bu özellik PenguLive Pro\'da: Twitch + Kick aynı anda yayın, Restream ve Özel RTMP ile yayın, logoyu kaldırma, kendi logo / resim, donate bar ve uyarılar, dual cam ve 1080p.\n\nPro için uygulamanın yöneticisiyle iletişime geç.';
const proAlert = () => Alert.alert('⭐ PenguLive Pro', PRO_TEXT);
const TWITCH_INGEST = 'rtmp://live.twitch.tv/app/';
const RESTREAM_INGEST = 'rtmp://live.restream.io/live';
// Tek çıkışlı yollar: Restream (Twitch / Kick'e kendisi dağıtır) ya da özel RTMP (PC'deki OBS, kendi sunucun…)
const VIA = { restream: 'Restream', custom: '🖥️ Özel RTMP' };
// Gerçek platform logoları
const LOGO = { twitch: require('../assets/logo-twitch.png'), kick: require('../assets/logo-kick.png'), restream: require('../assets/logo-restream.png'), streamlabs: require('../assets/logo-streamlabs.png') };
const Logo = ({ k, size = 16, style }) => <Image source={LOGO[k]} style={[{ width: size, height: size, borderRadius: size / 4 }, style]} />;
const QUALITY = { low: 'Düşük (480p)', mid: 'Orta (720p)', high: 'Yüksek (1080p)' };
const LABEL = { twitch: 'Twitch', kick: 'Kick' };
// ✏️ Başlık / kategori: Twitch'in ve Kick'in kendi "yayın bilgisi" sayfaları (uygulamadaki girişle açılır)
const EDIT_URL = { twitch: 'https://dashboard.twitch.tv/stream-manager', kick: 'https://kick.com/dashboard/stream' };
const STATE = { idle: 'kapalı', connecting: 'bağlanıyor…', live: 'CANLI', reconnecting: 'tekrar bağlanıyor…', error: 'hata' };

const fmtTime = (s) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ':' : '') + String(m).padStart(h ? 2 : 1, '0') + ':' + String(x).padStart(2, '0');
};
const mbps = (b) => (b > 0 ? (b / 1e6).toFixed(1) + ' Mbps' : '—');
const kbpsTxt = (b) => (b > 0 ? Math.round(b / 1000) + ' kbps' : '—');
const DEF_KBPS = { low: 1500, mid: 3000, high: 6000 }; // kaliteye göre varsayılan (native ile aynı)
// Kick "Stream URL" + "Stream Key" → tek adres
const joinUrl = (url, key) => (url && key ? url.replace(/\/+$/, '') + '/' + key : '');

export default function LiveScreen({ C, onClose, userAgent, unlocked = true, chatChannels = {}, liveChat, viewers = {}, events = [], evNew = null, slToken = '', slState = 'off', onSaveToken }) {
  const ref = useRef(null);
  // Yayın ekranı tam ekran açılır: telefonun saat / pil çubuğu, çentik / kamera deliği ve alttaki çizgiyle çakışmasın
  // (yeni Android sürümleri de uygulamayı bu çubukların altına kadar çiziyor)
  const ins = useSafeAreaInsets();
  const [keys, setKeys] = useState({ twitch: '', kickUrl: '', kick: '', useTwitch: true, useKick: true, via: '', restreamUrl: RESTREAM_INGEST, restreamKey: '', customUrl: '', customKey: '', customFor: 'kick', restreamFor: 'both' });
  const [quality, setQuality] = useState('mid');
  const [kbps, setKbps] = useState(0); // elle bitrate (0 = kaliteye göre)
  const [kbpsText, setKbpsText] = useState('');
  const [muted, setMuted] = useState(false);
  const [micToast, setMicToast] = useState(null);
  const levelSink = useRef(null);
  // 💬 Chat mesajları burada saklanır: chat paneli kapanıp açılınca (⚙️, 🖼️, dönme) mesajlar kaybolmasın
  const chatStore = useRef({ list: [], seen: new Set() });
  const [ownViewers, setOwnViewers] = useState({}); // 🎙️ ses dalgası (yeniden çizim yok, doğrudan animasyon)
  const micTimer = useRef(null);
  const toggleMic = () => {
    const m = !muted;
    setMuted(m);
    ref.current?.setMuted(m);
    setMicToast(m ? { t: '🔇 Mikrofon kapatıldı', bg: 'rgba(220,38,38,.92)' } : { t: '🎤 Mikrofon açıldı', bg: 'rgba(22,163,74,.92)' });
    clearTimeout(micTimer.current);
    micTimer.current = setTimeout(() => setMicToast(null), 1500);
  };
  useEffect(() => () => clearTimeout(micTimer.current), []);
  // 📱 Ekran yönü tuşu: telefonda otomatik döndürme kapalı olsa bile yan / dik çevirir
  const [rot, setRot] = useState('auto');
  const showToast = (t) => {
    setMicToast({ t, bg: 'rgba(0,0,0,.8)' });
    clearTimeout(micTimer.current);
    micTimer.current = setTimeout(() => setMicToast(null), 1500);
  };
  const setRotation = async (next) => {
    setRot(next);
    showToast(next === 'land' ? '📱 Yan ekran (basılı tut: otomatik)' : next === 'port' ? '📱 Dik ekran (basılı tut: otomatik)' : '📱 Otomatik döndürme');
    try {
      if (!SO) return;
      if (next === 'auto') await SO.unlockAsync();
      else await SO.lockAsync(next === 'land' ? SO.OrientationLock.LANDSCAPE : SO.OrientationLock.PORTRAIT_UP);
    } catch {}
  };
  useEffect(() => () => { SO?.unlockAsync().catch(() => {}); }, []); // yayın ekranı kapanınca serbest bırak
  const [running, setRunning] = useState(false); // yayıncı "Yayına başla"ya bastı
  const [status, setStatus] = useState({ twitch: 'idle', kick: 'idle' });
  const [stats, setStats] = useState({ twitch: 0, kick: 0, lowMode: false });
  // 📶 Gönderilen bitrate: saniyelik ölçüm zıplamasın diye yumuşatılır (yayın kopunca sıfırlanır)
  const smoothRef = useRef({ twitch: 0, kick: 0 });
  const [error, setError] = useState('');
  const [setup, setSetup] = useState(false);
  const [edit, setEdit] = useState(null); // null | 'twitch' | 'kick'
  const [editWeb, setEditWeb] = useState(false); // yedek: platformun kendi sayfası
  const [startedAt, setStartedAt] = useState(0);
  const [overlays, setOverlays] = useState(DEFAULT_OV);
  const [ovLoaded, setOvLoaded] = useState(false);
  const [layoutMode, setLayoutMode] = useState(false); // 🖼️ ekran öğelerini düzenleme
  const [sel, setSel] = useState('logo');
  const [alertCfg, setAlertCfg] = useState(ALERT_DEF);
  const [alertOpen, setAlertOpen] = useState(false); // 🔔 alert ayarları penceresi
  const [alertCur, setAlertCur] = useState(null); // şu an gösterilen alert { seq, text, src, aspect }
  const [alertQN, setAlertQN] = useState(0); // sıraya yeni alert girdi
  const [alertT, setAlertT] = useState(1); // 0 → 1: giriş animasyonu
  const alertQ = useRef([]);
  const alertSeq = useRef(0);
  const alertSeen = useRef(null);
  // 🎛️ Kumanda eşleştirme (⚙️ içinde): kod ve eşleşen telefonlar
  const [kmKod, setKmKod] = useState(null); // { kod, until }
  const [kmList, setKmList] = useState([]);
  const [kmErr, setKmErr] = useState('');
  const kmLoad = () => KR.kumandaEslesmeler().then((l) => setKmList(Array.isArray(l) ? l : [])).catch(() => {});
  useEffect(() => { if (setup) kmLoad(); }, [setup]); // eslint-disable-line react-hooks/exhaustive-deps
  const [box, setBox] = useState({ w: 0, h: 0 });
  // 💬 Ekran yarı görüntü yarı chat (sadece yayıncının ekranında; yayına gitmez)
  const [chatOn, setChatOn] = useState(false);
  const [evBig, setEvBig] = useState(false); // 🔔 etkinlikler: dokununca son 10 etkinlik
  const [slOpen, setSlOpen] = useState(false); // 💰 Streamlabs token penceresi
  const [slTok, setSlTok] = useState('');
  // 🔔 Chat kapalıyken etkinlik tuşu ekranda serbest: parmakla sürüklenir, yeri hatırlanır (ekranın % kaçında)
  const [evPos, setEvPos] = useState(null);
  const evPosRef = useRef(null);
  evPosRef.current = evPos;
  const evDrag = useRef({ x: 0, y: 0 });
  const boxRef = useRef({ w: 1, h: 1 });
  boxRef.current = { w: Math.max(1, box.w), h: Math.max(1, box.h) };
  useEffect(() => {
    AsyncStorage.getItem(EV_POS_STORE).then((v) => { try { const p = JSON.parse(v || 'null'); if (p && p.x >= 0 && p.y >= 0) setEvPos(p); } catch {} }).catch(() => {});
  }, []);
  const evPan = useRef(
    PanResponder.create({
      // Dokunmak tuşu açar / kapatır; parmak biraz kayınca sürükleme başlar
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6,
      onPanResponderGrant: () => {
        const p = evPosRef.current || { x: 2, y: 14 };
        evDrag.current = p;
      },
      onPanResponderMove: (_, g) => {
        const b = boxRef.current;
        const x = Math.min(85, Math.max(0, evDrag.current.x + (g.dx / b.w) * 100));
        const y = Math.min(85, Math.max(0, evDrag.current.y + (g.dy / b.h) * 100));
        setEvPos({ x, y });
      },
      onPanResponderRelease: () => {
        const p = evPosRef.current;
        if (p) AsyncStorage.setItem(EV_POS_STORE, JSON.stringify(p)).catch(() => {});
      },
    }),
  ).current;
  useEffect(() => {
    AsyncStorage.getItem(CHAT_STORE).then((v) => v === '1' && setChatOn(true)).catch(() => {});
  }, []);
  const toggleChat = () => {
    const v = !chatOn;
    setChatOn(v);
    AsyncStorage.setItem(CHAT_STORE, v ? '1' : '0').catch(() => {});
  };
  const [, tick] = useState(0);

  useEffect(() => {
    AsyncStorage.getItem(OV_STORE).then((v) => {
      try {
        const list = JSON.parse(v || 'null');
        if (Array.isArray(list) && list.length) {
          let l = list.filter((o) => o && o.type !== 'web') // link ile alert kaldırıldı: artık uygulama kendisi çiziyor
            .map((o) => (o.type === 'image' && o.src ? { ...o, src: fixPath(o.src) } : o));
          l = l.some((o) => o.id === 'cam') ? l.map((o) => (o.id === 'cam' ? { ...o, on: false } : o)) : [...l, CAM_OV];
          if (!l.some((o) => o.id === 'alert')) l = [...l, ALERT_OV];
          setOverlays(l);
        }
      } catch {}
      setOvLoaded(true);
    }).catch(() => setOvLoaded(true));
    AsyncStorage.getItem(ALERT_STORE).then((v) => {
      try { const j = JSON.parse(v || 'null'); if (j && typeof j === 'object') {
        const t = {};
        for (const [k, v] of Object.entries(j.t || {})) t[k] = { ...v, ...(v && v.src ? { src: fixPath(v.src) } : {}), ...(v && v.snd ? { snd: fixPath(v.snd) } : {}) };
        setAlertCfg({ ...ALERT_DEF, ...j, t });
      } } catch {}
    }).catch(() => {});
    AsyncStorage.multiGet([KEY_STORE, SET_STORE]).then((r) => {
      try { const k = JSON.parse(r[0][1] || '{}'); setKeys((o) => ({ ...o, ...k })); if (!k.twitch && !k.kick && !k.restreamKey && !k.customUrl) setSetup(true); } catch { setSetup(true); }
      try {
        const st = JSON.parse(r[1][1] || '{}');
        if (QUALITY[st.quality]) setQuality(st.quality);
        if (st.kbps > 0) { setKbps(st.kbps); setKbpsText(String(st.kbps)); }
      } catch {}
    });
    // Kamera + mikrofon izni
    if (Platform.OS === 'android') {
      PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]).then((res) => {
        if (Object.values(res).some((v) => v !== PermissionsAndroid.RESULTS.GRANTED)) setError('Kamera ve mikrofon izni gerekli. Telefon Ayarları → Uygulamalar → PenguLive → İzinler.');
      });
    } else if (Platform.OS === 'ios') {
      live?.requestPermissions?.().then((ok) => {
        if (!ok) setError('Kamera ve mikrofon izni gerekli. iPhone Ayarlar → PenguLive → Kamera / Mikrofon.');
      }).catch(() => {});
    }
  }, []);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [running]);
  // Yayın sürerken ekran kapanmasın
  useEffect(() => {
    if (!keepAwake) return;
    if (running) keepAwake.activateKeepAwakeAsync('pengu-live').catch(() => {});
    else keepAwake.deactivateKeepAwake('pengu-live');
    return () => keepAwake.deactivateKeepAwake('pengu-live');
  }, [running]);

  // Ekran öğeleri: değişince kısa bir süre sonra kaydet (sürüklerken her harekette değil)
  useEffect(() => {
    if (!ovLoaded) return;
    const t = setTimeout(() => AsyncStorage.setItem(OV_STORE, JSON.stringify(overlays)).catch(() => {}), 500);
    return () => clearTimeout(t);
  }, [overlays, ovLoaded]);
  // 🔁 Sırayla gösterilen resimler (ör. 2 sponsor logosu): aynı anda biri görünür, belli aralıkla sıradaki gelir
  const [cycleIdx, setCycleIdx] = useState(0);
  const [cycleSec, setCycleSec] = useState(10);
  useEffect(() => {
    AsyncStorage.getItem(CYCLE_STORE).then((v) => { const n = Number(v); if ([5, 10, 20, 30, 60].includes(n)) setCycleSec(n); }).catch(() => {});
  }, []);
  const cycleIds = overlays.filter((o) => o.type === 'image' && o.cycle && o.on).map((o) => o.id);
  const cycleKey = cycleIds.join(',');
  useEffect(() => {
    if (cycleIds.length < 2) return;
    const t = setInterval(() => setCycleIdx((i) => i + 1), cycleSec * 1000);
    return () => clearInterval(t);
  }, [cycleKey, cycleSec]); // eslint-disable-line react-hooks/exhaustive-deps
  // Düzenlerken seçili sıralı resim görünsün (yerini ayarlayabilmek için), yoksa sıradaki
  const cycleShow = cycleIds.length < 2 ? null : layoutMode && cycleIds.includes(sel) ? sel : cycleIds[cycleIdx % cycleIds.length];
  // ✨ Sıradaki logo gelirken geçiş animasyonu: yok / kayma / büyüme / zıplama (0,6 sn)
  const [cycleAnim, setCycleAnim] = useState('zoom');
  const [animT, setAnimT] = useState(1); // 0 → 1: animasyonun ilerlemesi
  useEffect(() => {
    AsyncStorage.getItem(CYCLE_ANIM_STORE).then((v) => { if (CYCLE_ANIMS[v]) setCycleAnim(v); }).catch(() => {});
  }, []);
  useEffect(() => {
    if (!cycleShow || cycleAnim === 'none' || layoutMode) { setAnimT(1); return; }
    const t0 = Date.now();
    setAnimT(0);
    const iv = setInterval(() => {
      const t = Math.min(1, (Date.now() - t0) / 600);
      setAnimT(t);
      if (t >= 1) clearInterval(iv);
    }, 50);
    return () => clearInterval(iv);
  }, [cycleShow, cycleAnim, layoutMode]);
  const animOv = (o) => {
    if (animT >= 1 || o.id !== cycleShow) return o;
    const t = animT;
    const out = 1 - Math.pow(1 - t, 3); // yumuşak duruş
    const w = o.w || 18;
    if (cycleAnim === 'slide') {
      // Yakın kenarından kısa bir kaymayla yerine oturur (ekranı boydan boya geçmez)
      const d = Math.min(12, Math.max(4, w * 0.6));
      const from = o.x + w / 2 <= 50 ? o.x + d : o.x - d;
      return { ...o, x: from + (o.x - from) * out };
    }
    // Büyüme / zıplama: ortasından büyüyerek gelir (zıplamada biraz taşıp geri oturur)
    const k = cycleAnim === 'bounce' ? 1 + 2.7 * Math.pow(t - 1, 3) + 1.7 * Math.pow(t - 1, 2) : out;
    const nw = Math.max(2, w * Math.max(0.05, k));
    const hPct = (h) => h * (ovAspect(o) || 1) * (box.w && box.h ? box.w / box.h : 1);
    return { ...o, w: nw, x: o.x + (w - nw) / 2, y: o.y + (hPct(w) - hPct(nw)) / 2 };
  };
  // ---- 🔔 Alertler ----
  const saveAlertCfg = (c) => { setAlertCfg(c); AsyncStorage.setItem(ALERT_STORE, JSON.stringify(c)).catch(() => {}); };
  // Art arda gelen değişiklikler (kumandadan) birbirini ezmesin: her zaman en son ayarın üstüne yazılır
  const updAlertCfg = (fn) => setAlertCfg((prev) => { const n = fn(prev); AsyncStorage.setItem(ALERT_STORE, JSON.stringify(n)).catch(() => {}); return n; });
  const alertOf = (k, user, amt, preview) => {
    const tp = ALERT_TYPES.find((x) => x.k === k);
    const t = alertCfg.t[k] || {};
    if (!tp) return null;
    return { seq: preview ? 'p' : String(++alertSeq.current), k, preview: !!preview, text: alertText(t.text || tp.def, user, amt), src: t.src || '', aspect: t.aspect || 1, snd: t.snd || '' };
  };
  const pushAlert = (a) => {
    if (!a || !a.text) return;
    if (alertQ.current.length >= 15) alertQ.current.shift(); // çok birikirse eskiler atlanır
    alertQ.current.push(a);
    setAlertQN((n) => n + 1);
  };
  const testAlert = (k) => {
    const tp = ALERT_TYPES.find((x) => x.k === k);
    pushAlert(alertOf(k, 'PenguLive', tp?.amt || ''));
  };
  // Yeni etkinlik → sıraya. Twitch / Kick: yayın yapılan hesabın kanalından (chat sayfası dinler).
  // Bağış: Streamlabs'ten. Ekran açıldığında listede olanlar eski sayılır.
  const evKey = (e) => e.id || `${e.p}|${e.type}|${e.user}|${e.at || ''}`;
  const takeEvent = (e) => {
    if (!e || !e.type || !e.user) return;
    if (!alertSeen.current) alertSeen.current = new Set();
    const id = evKey(e);
    if (alertSeen.current.has(id)) return;
    alertSeen.current.add(id);
    if (alertSeen.current.size > 600) alertSeen.current = new Set([...alertSeen.current].slice(-300));
    const ao = overlays.find((o) => o.id === 'alert');
    const k = alertKey(e);
    if (!ao || !ao.on || !ALERT_TYPES.some((x) => x.k === k) || (alertCfg.t[k] || {}).off) return;
    pushAlert(alertOf(k, e.user, alertAmt(e)));
  };
  const slSeen = useRef(null);
  useEffect(() => {
    const sl = events.filter((e) => e.p === 'streamlabs');
    if (!slSeen.current) { slSeen.current = new Set(sl.map(evKey)); return; }
    for (const e of [...sl].reverse()) {
      if (slSeen.current.has(evKey(e))) continue;
      slSeen.current.add(evKey(e));
      takeEvent(e);
    }
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sıradaki alert: biri bitince yarım saniye ara, sonra diğeri (üst üste binmez)
  useEffect(() => {
    if (alertCur) {
      const t = setTimeout(() => setAlertCur(null), (alertCfg.sec || 6) * 1000);
      return () => clearTimeout(t);
    }
    if (!alertQ.current.length) return;
    const t = setTimeout(() => { const n = alertQ.current.shift(); if (n) setAlertCur(n); }, 500);
    return () => clearTimeout(t);
  }, [alertCur, alertQN]); // eslint-disable-line react-hooks/exhaustive-deps
  // Giriş: yukarıdan kısa bir kayma (0,35 sn). Sadece yeri değişir, resim yeniden çizilmez: takılmaz.
  useEffect(() => {
    if (!alertCur) return;
    const st = Date.now();
    setAlertT(0);
    const iv = setInterval(() => {
      const t = Math.min(1, (Date.now() - st) / 350);
      setAlertT(t);
      if (t >= 1) clearInterval(iv);
    }, 40);
    return () => clearInterval(iv);
  }, [alertCur]);
  // Yayına giden alert: üstte logo / GIF, altında yazı. Düzenlerken (yayında değilsen) örneği görünür.
  const alertNative = (() => {
    const ao = overlays.find((o) => o.id === 'alert');
    if (!ao || !ao.on) return [];
    const cur = alertCur || (layoutMode && !running ? alertOf('sub', 'PenguLive', '', true) : null);
    if (!cur) return [];
    const Af = box.h > box.w ? 9 / 16 : 16 / 9;
    const ma = cur.src ? clamp(cur.aspect || 1, 0.2, 3) : 1;
    const mw = ao.w * Math.min(0.5, 0.6 / ma);
    const mh = mw * ma * Af;
    const out = 1 - Math.pow(1 - (cur.preview ? 1 : alertT), 3);
    const y = ao.y - (1 - out) * 4;
    return [
      { id: 'alm' + cur.seq, type: cur.src ? 'image' : 'logo', on: true, x: ao.x + (ao.w - mw) / 2, y, w: mw, src: cur.src },
      { id: 'alt' + cur.seq, type: 'text', on: true, x: ao.x, y: y + mh + 0.5, w: ao.w, src: cur.text, snd: cur.preview || !alertCfg.sound ? '' : cur.snd || ALERT_SOUND, sl: ALERT_LOCAL[alertCfg.local] ? alertCfg.local : 'hp' },
    ];
  })();
  const alertNativeKey = JSON.stringify(alertNative);

  // ---- 🎛️ Yayın kumandası: aynı hesaba resmi bağlı başka bir telefon bu yayını yönetebilir ----
  // 2 sn'de bir durum sunucuya bildirilir, gelen komutlar uygulanır (sadece aynı hesap; başkası göremez)
  const kumandaRef = useRef({});
  kumandaRef.current = {
    state: () => {
      const ao = overlays.find((o) => o.id === 'alert') || {};
      const cam = overlays.find((o) => o.id === 'cam');
      const sent = platforms.filter((p) => status[p] === 'live').map((p) => (stats.sm || {})[p] || 0).filter((v) => v > 0);
      return {
        basladi: running, canli: running && anyLive, bas: running && startedAt ? startedAt : 0,
        kbps: sent.length ? Math.round(Math.min(...sent) / 1000) : 0,
        izleyici: { twitch: ownViewers.twitch ?? viewers.twitch ?? null, kick: ownViewers.kick ?? viewers.kick ?? null },
        mic: !muted, cam: cam ? !!cam.on : null,
        ov: overlays.filter((o) => o.type === 'logo' || o.type === 'image').slice(0, 20).map((o) => ({ id: o.id, ad: String(o.name || '').slice(0, 40), on: !!o.on })),
        alert: { on: !!ao.on, ses: alertCfg.sound !== false, tur: ALERT_TYPES.map((t) => ({ k: t.k, ad: t.label, off: !!(alertCfg.t[t.k] || {}).off, yazi: (alertCfg.t[t.k] || {}).text ?? t.def })) },
      };
    },
    run: (c) => {
      const say = (t) => showToast('🎛️ Kumanda: ' + t);
      switch (c.t) {
        case 'ov': if (c.id === 'cam' || overlays.some((o) => o.id === c.id)) { updOv(String(c.id), { on: !!c.on }); say((c.on ? 'gösterildi: ' : 'gizlendi: ') + ((overlays.find((o) => o.id === c.id) || {}).name || '')); } break;
        case 'test': if (ALERT_TYPES.some((x) => x.k === c.k)) { testAlert(c.k); say('test alerti'); } break;
        case 'alertOn': updOv('alert', { on: !!c.on }); say(c.on ? 'alertler açıldı' : 'alertler kapatıldı'); break;
        case 'sound': updAlertCfg((p) => ({ ...p, sound: !!c.on })); say(c.on ? 'alert sesi açıldı' : 'alert sesi kapatıldı'); break;
        case 'alertType': if (ALERT_TYPES.some((x) => x.k === c.k)) updAlertCfg((p) => ({ ...p, t: { ...p.t, [c.k]: { ...(p.t[c.k] || {}), off: !!c.off } } })); break;
        case 'alertText': if (ALERT_TYPES.some((x) => x.k === c.k)) { updAlertCfg((p) => ({ ...p, t: { ...p.t, [c.k]: { ...(p.t[c.k] || {}), text: String(c.text || '').slice(0, 100) || undefined } } })); say('alert yazısı değişti'); } break;
        case 'mic': if (!!c.on === muted) toggleMic(); break;
        case 'cam': ref.current?.switchCamera(); say('kamera çevrildi'); break;
        default: break;
      }
    },
  };
  useEffect(() => {
    let stop = false, busyK = false, last = '', lastAt = 0;
    const tick = async () => {
      if (stop || busyK) return;
      busyK = true;
      try {
        // Durum değiştiyse ya da 8 sn geçtiyse gönderilir; yoksa sadece komut var mı diye bakılır
        const st = kumandaRef.current.state();
        const js = JSON.stringify({ ...st, kbps: 0, izleyici: 0 }); // bitrate / izleyici en geç 8 sn'de bir
        const send = js !== last || Date.now() - lastAt > 8000;
        if (send) { last = js; lastAt = Date.now(); }
        const r = await KR.kumandaYayinda(send ? st : undefined);
        for (const c of (r && r.cmds) || []) kumandaRef.current.run(c);
      } catch {}
      busyK = false;
    };
    tick();
    const iv = setInterval(tick, 2000);
    return () => { stop = true; clearInterval(iv); KR.kumandaKapat(); };
  }, []);

  const ovJson = useMemo(() => JSON.stringify(overlays
    .filter((o) => o.type !== 'alert' && o.type !== 'web')
    .map((o) => (unlocked ? o : o.type === 'logo' ? { ...o, on: true } : { ...o, on: false })) // Pro değilse sadece logo
    .map((o) => (cycleShow && o.cycle && o.type === 'image' && o.id !== cycleShow ? { ...o, on: false } : o))
    .map(animOv)
    .concat(alertNative)
    .map(({ id, type, on, x, y, w, src, shape, sound, rot, mirror, snd, sl }) => ({ id, type, on, x, y, w, src: src || '', shape: shape || 'bar', sound: sound !== false, rot: rot || 0, mirror: !!mirror, render: 'gpu', snd: snd || '', sl: sl || 'hp' }))), [overlays, unlocked, cycleShow, animT, cycleAnim, alertNativeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Önizlemede görüntünün kapladığı alan (yan tutunca 16:9, dik tutunca 9:16; kalanı siyah)
  const portrait = box.h > box.w;
  const A = portrait ? 9 / 16 : 16 / 9;
  const rect = (() => {
    let w = box.w, h = box.w / A;
    if (h > box.h) { h = box.h; w = box.h * A; }
    return { x: (box.w - w) / 2, y: (box.h - h) / 2, w, h };
  })();
  const hPct = (o) => clamp(o.w * ovAspect(o, stats.camAspect) * A, 1, 100);
  const camOv = overlays.find((o) => o.id === 'cam');
  const toggleCam = () => { if (!unlocked) return proAlert(); if (camOv) { updOv('cam', { on: !camOv.on }); if (!camOv.on) setSel('cam'); } };
  const updOv = (id, patch) => setOverlays((list) => list.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  const resize = (id, d) =>
    setOverlays((list) => list.map((o) => {
      if (o.id !== id) return o;
      const w = clamp(o.w + d, 4, 100);
      const n = { ...o, w };
      return { ...n, x: clamp(o.x, 0, 100 - w), y: clamp(o.y, 0, 100 - hPct(n)) };
    }));
  const removeOv = (o) =>
    Alert.alert('Kaldır', `"${o.name}" yayından kaldırılsın mı?`, [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Kaldır', style: 'destructive', onPress: () => {
        setOverlays((list) => list.filter((x) => x.id !== o.id));
        if (o.type === 'image' && o.src) live?.deleteImage(o.src).catch(() => {});
        setSel('logo');
      } },
    ]);
  const pickImage = async () => {
    if (!unlocked) return proAlert();
    try {
      const ImagePicker = require('expo-image-picker');
      // GIF'ler hareketli kalsın: iPhone'da dosya olduğu gibi alınır (JPEG'e çevrilmez)
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: false, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode?.Current ?? 'current' });
      if (r.canceled || !r.assets?.[0]) return;
      const a = r.assets[0];
      const src = live ? await live.importImage(a.uri) : a.uri;
      const n = overlays.filter((o) => o.type === 'image').length + 1;
      const o = { id: 'img' + Date.now(), type: 'image', name: '🖼️ Resim ' + n, on: true, x: 3, y: 3, w: 18, src, aspect: a.width && a.height ? a.height / a.width : 1 };
      setOverlays((list) => [...list, o]);
      setSel(o.id);
    } catch (e) {
      setError('Resim eklenemedi: ' + String(e?.message || e));
    }
  };
  // 🔔 Alert için GIF / resim seç (her etkinlik türüne ayrı)
  // from: 'gallery' (fotoğraflar) ya da 'files' (Dosyalar / İndirilenler: internetten indirilen GIF'ler burada)
  const pickAlertMedia = async (k, from = 'gallery') => {
    try {
      let a;
      if (from === 'files') {
        const DocumentPicker = require('expo-document-picker');
        const r = await DocumentPicker.getDocumentAsync({ type: ['image/gif', 'image/png', 'image/jpeg', 'image/webp'], copyToCacheDirectory: true, multiple: false });
        if (r.canceled || !r.assets?.[0]) return;
        const d = r.assets[0];
        if (d.size && d.size > 15 * 1024 * 1024) { setError('Dosya çok büyük (en fazla 15 MB).'); return; }
        const dim = await new Promise((ok) => Image.getSize(d.uri, (w, h) => ok({ w, h }), () => ok({ w: 0, h: 0 })));
        // Android: dosya yolu (boşluk vb. kodlanmış gelir, çözülmüş yol gerekir); iPhone: adres olduğu gibi
        let uri = d.uri;
        if (Platform.OS === 'android' && uri.startsWith('file://')) { try { uri = decodeURI(uri); } catch {} }
        a = { uri, width: dim.w, height: dim.h };
      } else {
        const ImagePicker = require('expo-image-picker');
        const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: false, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode?.Current ?? 'current' });
        if (r.canceled || !r.assets?.[0]) return;
        a = r.assets[0];
      }
      const src = live ? await live.importImage(a.uri) : a.uri;
      const old = (alertCfg.t[k] || {}).src;
      if (old && old !== src) live?.deleteImage(old).catch(() => {});
      saveAlertCfg({ ...alertCfg, t: { ...alertCfg.t, [k]: { ...(alertCfg.t[k] || {}), src, aspect: a.width && a.height ? a.height / a.width : 1 } } });
    } catch (e) {
      setError('Resim eklenemedi: ' + String(e?.message || e));
    }
  };
  // 🎵 Alert sesi seç (Dosyalar / İndirilenler: MP3, WAV, M4A…); en fazla 10 saniyesi çalar
  const pickAlertSound = async (k) => {
    try {
      const DocumentPicker = require('expo-document-picker');
      const r = await DocumentPicker.getDocumentAsync({ type: ['audio/*'], copyToCacheDirectory: true, multiple: false });
      if (r.canceled || !r.assets?.[0]) return;
      const d = r.assets[0];
      if (d.size && d.size > 10 * 1024 * 1024) { setError('Ses dosyası çok büyük (en fazla 10 MB).'); return; }
      let uri = d.uri;
      if (Platform.OS === 'android' && uri.startsWith('file://')) { try { uri = decodeURI(uri); } catch {} }
      const snd = live ? await live.importImage(uri) : uri;
      const old = (alertCfg.t[k] || {}).snd;
      if (old && old !== snd) live?.deleteImage(old).catch(() => {});
      saveAlertCfg({ ...alertCfg, t: { ...alertCfg.t, [k]: { ...(alertCfg.t[k] || {}), snd, sndName: String(d.name || 'ses').slice(0, 40) } } });
    } catch (e) {
      setError('Ses eklenemedi: ' + String(e?.message || e));
    }
  };
  const resetAlertSound = (k) => {
    const old = (alertCfg.t[k] || {}).snd;
    if (old) live?.deleteImage(old).catch(() => {});
    const { snd, sndName, ...rest } = alertCfg.t[k] || {}; // eslint-disable-line no-unused-vars
    saveAlertCfg({ ...alertCfg, t: { ...alertCfg.t, [k]: rest } });
  };
  const resetAlertMedia = (k) => {
    const old = (alertCfg.t[k] || {}).src;
    if (old) live?.deleteImage(old).catch(() => {});
    const { src, aspect, ...rest } = alertCfg.t[k] || {}; // eslint-disable-line no-unused-vars
    saveAlertCfg({ ...alertCfg, t: { ...alertCfg.t, [k]: rest } });
  };
  const selOv = overlays.find((o) => o.id === sel);
  const panelTop = !!selOv && selOv.on && selOv.y + hPct(selOv) / 2 > 50;

  const saveKeys = (k) => { setKeys(k); AsyncStorage.setItem(KEY_STORE, JSON.stringify(k)).catch(() => {}); };
  const saveQuality = (q, k = kbps) => { setQuality(q); setKbps(k); AsyncStorage.setItem(SET_STORE, JSON.stringify({ quality: q, kbps: k })).catch(() => {}); };
  const applyKbps = () => {
    const v = Math.round(Number(kbpsText));
    if (!kbpsText.trim()) return saveQuality(quality, 0);
    if (!(v >= 300 && v <= 20000)) { setError('Bitrate 300 ile 20000 kbps arasında olmalı (örn: 4500).'); return; }
    setError('');
    saveQuality(quality, v);
  };

  const targets = () => {
    if (keys.via === 'restream') return [joinUrl((keys.restreamUrl || RESTREAM_INGEST).trim(), (keys.restreamKey || '').trim()), ''];
    if (keys.via === 'custom') {
      const u = (keys.customUrl || '').trim(), k = (keys.customKey || '').trim();
      return [/^rtmps?:\/\//i.test(u) ? (k ? joinUrl(u, k) : u) : '', ''];
    }
    return [
      keys.useTwitch && keys.twitch.trim() ? TWITCH_INGEST + keys.twitch.trim() : '',
      keys.useKick ? joinUrl(keys.kickUrl.trim(), keys.kick.trim()) : '',
    ];
  };
  const start = async (only) => {
    if (keys.via && !unlocked) return proAlert(); // Restream / Özel RTMP Pro'da
    let t = targets();
    if (!t[0] && !t[1]) { setSetup(true); return; }
    if (only === 'twitch') t = [t[0], ''];
    if (only === 'kick') t = ['', t[1]];
    // Pro değilse aynı anda iki platform yok: hangisine başlasın?
    if (!unlocked && t[0] && t[1]) {
      Alert.alert('⭐ Twitch + Kick aynı anda Pro\'da', 'Şimdilik tek platforma yayın açabilirsin. Hangisi?', [
        { text: 'Twitch', onPress: () => start('twitch') },
        { text: 'Kick', onPress: () => start('kick') },
        { text: 'Vazgeç', style: 'cancel' },
      ]);
      return;
    }
    setError('');
    try {
      await ref.current?.start(t);
      setRunning(true);
      setStartedAt(Date.now());
    } catch (e) {
      setError('Başlatılamadı: ' + String(e?.message || e));
    }
  };
  const stop = async () => {
    try { await ref.current?.stop(); } catch {}
    setRunning(false);
    setStatus({ twitch: 'idle', kick: 'idle' });
  };
  const askStop = () =>
    Alert.alert('Yayını bitir', 'Yayın kapatılsın mı?', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Bitir', style: 'destructive', onPress: stop },
    ]);
  const close = () => {
    if (running) {
      Alert.alert('Yayın sürüyor', 'Ekrandan çıkarsan yayın biter. Bitirilsin mi?', [
        { text: 'Vazgeç', style: 'cancel' },
        { text: 'Yayını bitir', style: 'destructive', onPress: async () => { await stop(); onClose(); } },
      ]);
    } else onClose();
  };

  // 🔋 Şarj / ısı uyarısı: dakikada bir birkaç saniye görünür, sonra kaybolur (ekranı sürekli kaplamasın)
  const pw = stats.power || {};
  const powerMsgs = [];
  if (pw.battery > 0 && pw.battery <= 20 && !pw.charging) powerMsgs.push(`🔋 Şarj %${Math.round(pw.battery)}: telefon yavaşlar, şarja tak`);
  if (pw.save) powerMsgs.push('🔋 Pil tasarrufu açık: kapatırsan görüntü daha akıcı olur');
  if (pw.thermal >= 2) powerMsgs.push(pw.thermal >= 3 ? '🌡️ Telefon çok ısındı: kare hızı 20\'ye düşürüldü' : '🌡️ Telefon ısındı: kare hızı 24\'e sabitlendi');
  else if (pw.thermal === 1) powerMsgs.push('🌡️ Telefon ısınmaya başladı: kılıfı çıkar, güneşte bırakma');
  const powerMsg = powerMsgs.join('  ·  ');
  const powerKey = powerMsg.replace(/%\d+/, '%'); // şarj yüzdesi her düştüğünde yeniden göstermesin
  const [powerShow, setPowerShow] = useState(false);
  useEffect(() => {
    if (!powerKey) return setPowerShow(false);
    let hide;
    const show = () => {
      setPowerShow(true);
      clearTimeout(hide);
      hide = setTimeout(() => setPowerShow(false), 6000);
    };
    show();
    const every = setInterval(show, 60 * 1000);
    return () => {
      clearInterval(every);
      clearTimeout(hide);
    };
  }, [powerKey]);

  const pill = { borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5, overflow: 'hidden' };
  const btn = (bg) => ({ paddingHorizontal: 12, minWidth: 46, height: 46, borderRadius: 23, justifyContent: 'center', alignItems: 'center', backgroundColor: bg });
  const txt = { color: '#fff', fontWeight: '700', fontSize: 15 };
  const sbtn = (bg) => ({ paddingHorizontal: 12, height: 36, borderRadius: 18, justifyContent: 'center', alignItems: 'center', backgroundColor: bg });
  const stxt = { color: '#fff', fontWeight: '700', fontSize: 14 };
  // Ekrandaki durum yazıları: Restream / özel RTMP'de tek çıkış (1. yuva) kullanılır
  const platforms = keys.via ? ['twitch'] : ['twitch', 'kick'].filter((p) => (p === 'twitch' ? keys.useTwitch && keys.twitch : keys.useKick && keys.kick && keys.kickUrl));
  const RS_FOR = { both: 'Twitch + Kick', twitch: 'Twitch', kick: 'Kick' };
  const outLabel = (p) =>
    keys.via === 'custom' ? `${VIA.custom} → ${LABEL[keys.customFor || 'kick']}` : keys.via === 'restream' ? `${VIA.restream} → ${RS_FOR[keys.restreamFor || 'both']}` : LABEL[p];
  // Durum yazısının başındaki logolar
  const outLogos = (p) =>
    keys.via === 'custom' ? [keys.customFor || 'kick'] : keys.via === 'restream' ? ['restream'] : [p];
  // 💬 Chat'i gösterilecek platformlar: yayının gittiği yerler (kanal: girişli hesap ya da chat ekranındaki kanal)
  const chatPlats = (() => {
    const want = keys.via === 'custom' ? [keys.customFor || 'kick'] : keys.via === 'restream' ? ((keys.restreamFor || 'both') === 'both' ? ['twitch', 'kick'] : [keys.restreamFor]) : platforms.length ? platforms : ['twitch', 'kick'];
    return want.filter((p) => chatChannels[p]);
  })();
  const split = chatOn && !layoutMode;
  const wide = box.w > box.h;
  // Bölünmüş ekranda üst yazılar ve alt tuşlar sadece görüntü yarısında kalsın (chat'in üstüne binmesin)
  const chatW = split && wide ? Math.round(box.w * 0.4) : 0;
  const chatH = split && !wide ? Math.round(box.h / 2) : 0;
  // ✏️ Başlık / Kategori hangi platformla açılsın
  const editFirst = () =>
    keys.via === 'custom' ? keys.customFor || 'kick' : keys.via === 'restream' ? (keys.restreamFor === 'kick' ? 'kick' : 'twitch') : keys.useTwitch || !keys.useKick ? 'twitch' : 'kick';
  const anyLive = platforms.some((p) => status[p] === 'live');

  return (
    <Modal animationType="slide" onRequestClose={close} supportedOrientations={['portrait', 'landscape', 'landscape-left', 'landscape-right']}>
      <View style={{ flex: 1, backgroundColor: C.bg }} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        <View style={{ flex: 1, flexDirection: wide ? 'row' : 'column' }}>
        <View style={{ flex: split && wide ? 3 : 1, minHeight: 80, minWidth: 80 }}>
        {PenguLiveView ? (
          <PenguLiveView
            ref={ref}
            style={{ flex: 1 }}
            overlays={ovJson}
            quality={!unlocked && quality === 'high' ? 'mid' : quality}
            bitrateKbps={kbps}
            onStatus={(e) => {
              const { platform, state, message } = e.nativeEvent;
              setStatus((s) => ({ ...s, [platform]: state }));
              if (state === 'error' && message) setError(`${keys.via ? VIA[keys.via] : LABEL[platform]}: ${message}`);
            }}
            onStats={(e) => {
              const n = e.nativeEvent || {};
              const sm = smoothRef.current;
              for (const p of ['twitch', 'kick']) {
                const v = n[p] > 0 ? n[p] : 0;
                sm[p] = v > 0 ? (sm[p] > 0 ? sm[p] * 0.6 + v * 0.4 : v) : 0;
              }
              setStats({ ...n, sm: { twitch: sm.twitch, kick: sm.kick } });
            }}
            onLevel={(e) => levelSink.current?.(e.nativeEvent?.v || 0)}
            onNotice={(e) => {
              const m = String(e.nativeEvent?.message || '');
              if (m) setError(m);
              if (/kamera/i.test(m)) updOv('cam', { on: false }); // ikinci kamera açılamadıysa kapat
            }}
          />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff' }}>Yayın sadece telefonda.</Text></View>
        )}
        </View>
        {chatPlats.length > 0 && (
          // Chat kapalıyken de açık kalır (görünmez, dokunmayı engellemez): abone / bit / Kicks alertleri yayın yapılan kanaldan gelsin.
          // zIndex kullanılmaz: sıra değişince iPhone kamera görüntüsünü bir an pencereden çıkarıp donduruyordu.
          <View pointerEvents={split ? 'auto' : 'none'} style={split ? (wide ? { flex: 2 } : { flex: 1 }) : { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, opacity: 0 }}>
          <ChatPanel
            C={C}
            store={chatStore}
            onViewers={(p, n) => setOwnViewers((v) => (v[p] === n ? v : { ...v, [p]: n }))}
            liveChat={liveChat}
            onEvent={takeEvent}
            plats={chatPlats}
            channels={chatChannels}
            userAgent={userAgent}
            evButton={<EvButton C={C} events={events} evNew={evNew} open={evBig} onToggle={() => setEvBig((v) => !v)} />}
            evList={evBig ? <EvList C={C} events={events} slState={slState} onToken={() => { setSlTok(slToken); setSlOpen(true); }} /> : null}
            // Oranla (sabit piksel değil): dönerken eski ölçü kalsa bile kamera alanı hiç sıfıra inmesin
            style={wide ? { flex: 1, paddingTop: ins.top, paddingRight: ins.right, paddingBottom: ins.bottom } : { flex: 1, paddingBottom: ins.bottom, paddingLeft: ins.left, paddingRight: ins.right }}
          />
          </View>
        )}
        </View>

        {/* 🖼️ Düzenleme: her öğenin kutusu; sürükleyerek taşı */}
        {layoutMode && box.w > 0 && overlays.filter((o) => o.on).map((o) => (
          <DragBox key={o.id} o={o} rect={rect} hp={hPct(o)} selected={sel === o.id} onSelect={setSel} onMove={updOv} />
        ))}

        {/* Üst: süre + her platformun durumu ve bitrate'i */}
        {!layoutMode && (
        <View style={{ position: 'absolute', top: ins.top + 10, left: ins.left + 12, right: ins.right + 12 + chatW, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={[pill, { color: '#fff', fontWeight: '700', backgroundColor: running && anyLive ? '#dc2626' : 'rgba(0,0,0,.6)' }]}>
              {running ? (anyLive ? `● CANLI ${fmtTime(Math.floor((Date.now() - startedAt) / 1000))}` : 'Bağlanıyor…') : 'Yayında değil'}
            </Text>
            {(() => {
              // Yayında değilken: seçilen kalite + hedef bitrate. Yayında: gerçekte gönderilen (en zayıf platform) / hedef
              const target = running && stats.target > 0 ? stats.target : (kbps || DEF_KBPS[quality]) * 1000;
              const sent = platforms.filter((p) => status[p] === 'live').map((p) => (stats.sm || {})[p] || 0).filter((v) => v > 0);
              const low = sent.length ? Math.min(...sent) : 0;
              if (!running || !anyLive) return <Text style={[pill, { color: '#fff', backgroundColor: 'rgba(0,0,0,.6)' }]}>{QUALITY[quality]} · {Math.round(target / 1000)} kbps</Text>;
              // Sadece gerçekte giden bitrate; renk hedefe göre (yeşil iyi, sarı zorlanıyor, kırmızı yetmiyor)
              const r = target >= 300000 ? low / target : 1;
              const bg = !low ? 'rgba(0,0,0,.6)' : r >= 0.8 ? '#15803d' : r >= 0.5 ? '#ca8a04' : '#dc2626';
              return <Text style={[pill, { color: '#fff', fontWeight: '700', backgroundColor: bg }]}>📶 {low ? Math.round(low / 1000) + ' kbps' : '—'}</Text>;
            })()}
            {/* 👁 İzleyici sayısı (Twitch / Kick) */}
            {chatPlats.some((p) => (ownViewers[p] ?? viewers[p]) != null) && (
              <View style={[pill, { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(0,0,0,.6)' }]}>
                <Text style={{ color: '#fff' }}>👁</Text>
                {chatPlats.filter((p) => (ownViewers[p] ?? viewers[p]) != null).map((p) => (
                  <View key={p} style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                    <Logo k={p} size={14} />
                    <Text style={{ color: '#fff', fontWeight: '700' }}>{ownViewers[p] ?? viewers[p]}</Text>
                  </View>
                ))}
              </View>
            )}
            <View style={{ flex: 1 }} />
            <Pressable onPress={close} hitSlop={10} style={{ backgroundColor: 'rgba(0,0,0,.6)', borderRadius: 18, width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#fff', fontSize: 18 }}>✕</Text>
            </Pressable>
          </View>
          {/* Platform satırı: iki platforma ayrı yayında her biri durum + kbps; tek çıkışta (Restream / Özel RTMP) sadece
              küçük "Restream" yazısı, sorun varsa yanında durum (Bağlanıyor… vb.) */}
          {running && (
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              {platforms.map((p) => (
                <View key={p} style={[pill, { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: status[p] === 'live' ? (keys.via ? '#0e7490' : p === 'twitch' ? '#9146ff' : '#16a34a') : 'rgba(0,0,0,.6)' }]}>
                  {outLogos(p).map((l) => <Logo key={l} k={l} />)}
                  <Text style={{ color: '#fff' }}>
                    {platforms.length > 1
                      ? `${outLabel(p)} · ${STATE[status[p]] || status[p]} · 📶 ${kbpsTxt((stats.sm || {})[p] || 0)}`
                      : `${keys.via ? String(VIA[keys.via] || '').replace(/^\S*\s/, (m) => (/[A-Za-z]/.test(m) ? m : '')) : LABEL[p]}${status[p] === 'live' ? '' : ' · ' + (STATE[status[p]] || status[p])}`}
                  </Text>
                </View>
              ))}
            </View>
          )}
          {/* 🔇 Mikrofon kapalıyken hep görünür */}
          {muted && (
            <Pressable onPress={toggleMic}>
              <Text style={[pill, { color: '#fff', backgroundColor: '#dc2626', fontWeight: '700' }]}>🔇 Mikrofon KAPALI — izleyiciler sesini duymuyor (açmak için dokun)</Text>
            </Pressable>
          )}
          {/* 🔋 Şarj / ısı uyarısı (uygulama bu durumda kare hızını kendiliğinden sabitler); dokununca hemen kapanır */}
          {powerShow && !!powerMsg && (
            <Pressable onPress={() => setPowerShow(false)}>
              <Text style={[pill, { color: '#111', backgroundColor: '#fdba74' }]}>{powerMsg}</Text>
            </Pressable>
          )}
          {running && !stats.lowMode && stats.current > 0 && stats.target > 0 && stats.current < stats.target * 0.9 && (
            <Text style={[pill, { color: '#111', backgroundColor: '#fde68a' }]}>📉 İnternet yetişmiyor: görüntü kalitesi {mbps(stats.current)}'e düşürüldü (takılmasın diye). Bağlantı rahatlayınca kendiliğinden geri çıkar.</Text>
          )}
          {running && stats.lowMode && (
            <Text style={[pill, { color: '#111', backgroundColor: '#fbbf24', fontWeight: '700' }]}>⚠️ Bitrate düşük — izleyiciler "Bitrate düşük, lütfen bekleyiniz" yazısını görüyor (bağlantı düzelince kameraya döner)</Text>
          )}
          {!!error && (
            <Pressable onPress={() => setError('')} style={{ backgroundColor: 'rgba(220,38,38,.92)', borderRadius: 10, padding: 10 }}>
              <Text style={{ color: '#fff' }}>{error}</Text>
            </Pressable>
          )}
        </View>
        )}

        {/* 💰 Streamlabs token: bağışlar ve Twitch takipleri etkinliklere gelsin (ana ekrandaki ayarla aynı) */}
        {slOpen && (
          <Modal transparent animationType="fade" onRequestClose={() => setSlOpen(false)} supportedOrientations={['portrait', 'landscape']}>
            <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,.6)', justifyContent: 'center', alignItems: 'center', padding: 14 }}>
              <ScrollView style={{ width: '100%', maxWidth: 520, flexGrow: 0 }} contentContainerStyle={{ backgroundColor: '#1b1b20', borderRadius: 12, padding: 14, gap: 8 }} keyboardShouldPersistTaps="handled">
                <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>💰 Bağışlar ve Twitch takipleri (Streamlabs)</Text>
                <Text style={{ color: '#bbb', fontSize: 13 }}>Abone, hediye, bit, Kicks ve kanal puanı chat'ten kendiliğinden gelir. Bağışlar ve Twitch takipleri chat'te görünmediği için Streamlabs'ten alınır.</Text>
                <Text style={{ color: '#bbb', fontSize: 13 }}>1) Aşağıdaki tuşla Streamlabs'i aç{'\n'}2) API Tokens bölümünde "Your Socket API Token"ı kopyala{'\n'}3) Buraya yapıştırıp Kaydet'e bas</Text>
                <Pressable onPress={() => Linking.openURL('https://streamlabs.com/dashboard#/settings/api-settings')} style={{ alignSelf: 'flex-start', paddingHorizontal: 12, height: 34, borderRadius: 8, backgroundColor: '#26262c', justifyContent: 'center' }}>
                  <Text style={{ color: '#fff', fontWeight: '600' }}>🔗 Streamlabs API ayarlarını aç</Text>
                </Pressable>
                <Text style={{ color: '#f59e0b', fontSize: 12 }}>Token sadece bu telefonda saklanır. Kimseyle paylaşma, yayında ekranda gösterme.</Text>
                <TextInput value={slTok} onChangeText={setSlTok} placeholder="Socket API Token" placeholderTextColor="#777" secureTextEntry autoCapitalize="none" autoCorrect={false}
                  style={{ height: 42, borderRadius: 8, borderWidth: 1, borderColor: '#3a3a42', backgroundColor: '#0e0e10', color: '#fff', paddingHorizontal: 10 }} />
                {!!SL_TEXT[slState] && <Text style={{ color: slState === 'ok' ? '#22c55e' : slState === 'bad' ? '#ef4444' : '#aaa', fontSize: 12 }}>{SL_TEXT[slState]}</Text>}
                <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  {!!slToken && (
                    <Pressable onPress={() => { onSaveToken?.(''); setSlTok(''); setSlOpen(false); showToast('Streamlabs bağlantısı kaldırıldı'); }} style={{ paddingHorizontal: 12, height: 38, borderRadius: 8, borderWidth: 1, borderColor: '#3a3a42', justifyContent: 'center' }}>
                      <Text style={{ color: '#fff', fontWeight: '600' }}>Bağlantıyı kaldır</Text>
                    </Pressable>
                  )}
                  <Pressable onPress={() => setSlOpen(false)} style={{ paddingHorizontal: 12, height: 38, borderRadius: 8, borderWidth: 1, borderColor: '#3a3a42', justifyContent: 'center' }}>
                    <Text style={{ color: '#fff', fontWeight: '600' }}>Vazgeç</Text>
                  </Pressable>
                  <Pressable onPress={() => { const t = slTok.trim(); onSaveToken?.(t); setSlOpen(false); if (t) showToast('💰 Streamlabs bağlanıyor…'); }} style={{ paddingHorizontal: 16, height: 38, borderRadius: 8, backgroundColor: '#9146ff', justifyContent: 'center' }}>
                    <Text style={{ color: '#fff', fontWeight: '700' }}>Kaydet</Text>
                  </Pressable>
                </View>
              </ScrollView>
            </View>
          </Modal>
        )}

        {/* 🔔 Etkinlikler (chat kapalıyken): sürüklenebilir tuş; chat açıkken chat'in başlığında */}
        {!split && !layoutMode && (
          <View
            {...evPan.panHandlers}
            style={{ position: 'absolute', left: `${(evPos || { x: 2 }).x}%`, top: `${(evPos || { y: 14 }).y}%`, maxWidth: '70%', gap: 4 }}
          >
            <EvButton C={C} events={events} evNew={evNew} open={evBig} onToggle={() => setEvBig((v) => !v)} float />
            {evBig && <EvList C={C} events={events} float slState={slState} onToken={() => { setSlTok(slToken); setSlOpen(true); }} />}
          </View>
        )}

        {/* 🖼️ Ekran öğeleri paneli: seçili öğe alttaysa panel üste geçer (öğeyi kapatmasın) */}
        {layoutMode && (
          <View style={[{ position: 'absolute', left: ins.left + 8, right: ins.right + 8, backgroundColor: 'rgba(0,0,0,.8)', borderRadius: 12, padding: 6, gap: 6 }, panelTop ? { top: ins.top + 8 } : { bottom: ins.bottom + 8 }]}>
            {!!error && (
              <Pressable onPress={() => setError('')} style={{ backgroundColor: 'rgba(220,38,38,.92)', borderRadius: 8, padding: 8 }}>
                <Text style={{ color: '#fff' }}>{error}</Text>
              </Pressable>
            )}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} keyboardShouldPersistTaps="handled">
              {overlays.map((o) => (
                <Pressable key={o.id} onPress={() => setSel(o.id)} style={{ paddingHorizontal: 10, height: 32, borderRadius: 16, justifyContent: 'center', borderWidth: 1, borderColor: sel === o.id ? '#fbbf24' : 'rgba(255,255,255,.3)', backgroundColor: sel === o.id ? 'rgba(251,191,36,.2)' : 'transparent', opacity: o.on ? 1 : 0.55 }}>
                  <Text style={{ color: '#fff', fontWeight: '600' }}>{o.name}{o.on ? '' : ' (kapalı)'}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ gap: 6, alignItems: 'center' }}>
                {selOv && (
                  <>
                    <Pressable style={sbtn(selOv.on ? 'rgba(255,255,255,.15)' : '#16a34a')} onPress={() => (!unlocked && selOv.type === 'logo' ? proAlert() : updOv(selOv.id, { on: !selOv.on }))}>
                      <Text style={stxt}>{selOv.on ? '🙈 Gizle' : '👁️ Göster'}</Text>
                    </Pressable>
                    <Pressable style={sbtn('rgba(255,255,255,.15)')} onPress={() => resize(selOv.id, -2)} disabled={!selOv.on}><Text style={stxt}>➖ Küçült</Text></Pressable>
                    <Pressable style={sbtn('rgba(255,255,255,.15)')} onPress={() => resize(selOv.id, 2)} disabled={!selOv.on}><Text style={stxt}>➕ Büyüt</Text></Pressable>
                    {selOv.type === 'cam' && selOv.on && (
                      <>
                        {Platform.OS === 'android' && <Pressable style={sbtn('rgba(255,255,255,.15)')} onPress={() => updOv('cam', { rot: ((selOv.rot || 0) + 1) % 4 })}><Text style={stxt}>↻ Döndür</Text></Pressable>}
                        <Pressable style={sbtn(selOv.mirror ? '#0e8f8a' : 'rgba(255,255,255,.15)')} onPress={() => updOv('cam', { mirror: !selOv.mirror })}><Text style={stxt}>⇋ Ayna</Text></Pressable>
                      </>
                    )}
                    {selOv.type === 'web' && (
                      <Pressable style={sbtn(selOv.sound === false ? 'rgba(220,38,38,.85)' : 'rgba(255,255,255,.15)')} onPress={() => updOv(selOv.id, { sound: selOv.sound === false })}>
                        <Text style={stxt}>{selOv.sound === false ? '🔇 Ses kapalı' : '🔊 Ses açık'}</Text>
                      </Pressable>
                    )}
                    {selOv.type === 'image' && (
                      <Pressable
                        style={sbtn(selOv.cycle ? '#0e8f8a' : 'rgba(255,255,255,.15)')}
                        onPress={() => {
                          if (selOv.cycle) { updOv(selOv.id, { cycle: false }); showToast('🔁 Sıradan çıkarıldı: hep görünür'); return; }
                          // Sıradaki ilk resmin yerine ve boyutuna koy: logolar aynı yerde dönüşümlü görünsün
                          const first = overlays.find((o) => o.type === 'image' && o.cycle && o.id !== selOv.id);
                          updOv(selOv.id, first ? { cycle: true, x: first.x, y: first.y, w: first.w } : { cycle: true });
                          showToast(first ? '🔁 Sıraya eklendi: logolar aynı yerde dönüşümlü görünecek' : '🔁 Sıraya eklendi: bir resim daha ekle, sırayla görünsünler');
                        }}
                      >
                        <Text style={stxt}>{selOv.cycle ? '🔁 Sırayla: açık' : '🔁 Sırayla göster'}</Text>
                      </Pressable>
                    )}
                    {selOv.type === 'image' && selOv.cycle && (
                      <Pressable
                        style={sbtn('rgba(255,255,255,.15)')}
                        onPress={() => {
                          const all = [5, 10, 20, 30, 60];
                          const n = all[(all.indexOf(cycleSec) + 1) % all.length];
                          setCycleSec(n);
                          AsyncStorage.setItem(CYCLE_STORE, String(n)).catch(() => {});
                        }}
                      >
                        <Text style={stxt}>⏱️ {cycleSec} sn'de bir</Text>
                      </Pressable>
                    )}
                    {selOv.type === 'image' && selOv.cycle && (
                      <Pressable
                        style={sbtn('rgba(255,255,255,.15)')}
                        onPress={() => {
                          const keys = Object.keys(CYCLE_ANIMS);
                          const n = keys[(keys.indexOf(cycleAnim) + 1) % keys.length];
                          setCycleAnim(n);
                          AsyncStorage.setItem(CYCLE_ANIM_STORE, n).catch(() => {});
                          showToast('✨ Geçiş: ' + CYCLE_ANIMS[n]);
                        }}
                      >
                        <Text style={stxt}>✨ {CYCLE_ANIMS[cycleAnim]}</Text>
                      </Pressable>
                    )}
                    {selOv.type === 'alert' && selOv.on && (
                      <Pressable style={sbtn('#16a34a')} onPress={() => testAlert('sub')}><Text style={stxt}>▶️ Test</Text></Pressable>
                    )}
                    {selOv.type !== 'logo' && selOv.type !== 'cam' && selOv.type !== 'alert' && (
                      <Pressable style={sbtn('rgba(220,38,38,.85)')} onPress={() => removeOv(selOv)}><Text style={stxt}>🗑️</Text></Pressable>
                    )}
                    <View style={{ width: 1, height: 24, backgroundColor: 'rgba(255,255,255,.3)' }} />
                  </>
                )}
                <Pressable style={sbtn('#f59e0b')} onPress={() => { setSel('alert'); setAlertOpen(true); }}><Text style={stxt}>🔔 Alert ayarları</Text></Pressable>
                <Pressable style={sbtn('#0e8f8a')} onPress={pickImage}><Text style={stxt}>＋ Resim / logo</Text></Pressable>
              </ScrollView>
              <Pressable style={sbtn('#9146ff')} onPress={() => { setLayoutMode(false); setError(''); }}><Text style={stxt}>Bitti</Text></Pressable>
            </View>
            {portrait && <Text style={{ color: 'rgba(255,255,255,.7)', fontSize: 11 }}>Kutuyu parmağınla sürükleyerek taşı. Burada gördüğün gibi yayına gider{running ? ' (şu an yayındasın)' : ''}.</Text>}
          </View>
        )}

        {/* 🎤 Mikrofon açıldı / kapandı: ortada kısa yazı */}
        {!!micToast && (
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: chatH, left: 0, right: chatW, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: '#fff', fontSize: 22, fontWeight: '800', textAlign: 'center', backgroundColor: micToast.bg, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 14, overflow: 'hidden' }}>
              {micToast.t}
            </Text>
          </View>
        )}

        {/* Alt tuşlar */}
        {!layoutMode && (
        <View style={{ position: 'absolute', bottom: Math.max(18, ins.bottom + 6) + chatH, left: ins.left + 8, right: ins.right + 8 + chatW, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
          <Pressable style={btn('rgba(0,0,0,.6)')} onPress={() => ref.current?.switchCamera()}>
            <Text style={txt}>🔄</Text>
          </Pressable>
          <Pressable style={btn(muted ? '#dc2626' : 'rgba(0,0,0,.6)')} onPress={toggleMic}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={txt}>{muted ? '🔇' : '🎤'}</Text>
              <MicWave sink={levelSink} muted={muted} />
            </View>
          </Pressable>
          <Pressable style={btn(chatOn ? '#9146ff' : 'rgba(0,0,0,.6)')} onPress={toggleChat}>
            <Text style={txt}>💬</Text>
          </Pressable>
          {running ? (
            <Pressable style={[btn('#dc2626'), { paddingHorizontal: 22 }]} onPress={askStop}><Text style={txt}>■ Bitir</Text></Pressable>
          ) : (
            <Pressable style={[btn('#9146ff'), { paddingHorizontal: 22 }]} onPress={() => start()}><Text style={txt}>● Yayına başla</Text></Pressable>
          )}
          <Pressable style={btn('rgba(0,0,0,.6)')} onPress={() => { setEditWeb(false); setEdit(editFirst()); }}>
            <Text style={txt}>✏️</Text>
          </Pressable>
          {/* 🔔 Alertler: ayarlar + test */}
          <Pressable style={btn('rgba(0,0,0,.6)')} onPress={() => { setError(''); setAlertOpen(true); }} accessibilityLabel="Alertler">
            <Text style={txt}>🔔</Text>
          </Pressable>
          <Pressable style={btn(camOv?.on ? '#0e8f8a' : 'rgba(0,0,0,.6)')} onPress={toggleCam}>
            <Text style={txt}>🤳</Text>
          </Pressable>
          <Pressable style={btn('rgba(0,0,0,.6)')} onPress={() => { setError(''); setLayoutMode(true); }}>
            <Text style={txt}>🖼️</Text>
          </Pressable>
          <Pressable
            style={btn(rot === 'auto' ? 'rgba(0,0,0,.6)' : '#0e8f8a')}
            onPress={() => setRotation(portrait ? 'land' : 'port')} // her dokunuşta çevirir
            onLongPress={() => setRotation('auto')} // basılı tut: otomatik döndürmeye dön
            delayLongPress={600}
            accessibilityLabel="Ekranı döndür"
          >
            <Text style={txt}>{rot === 'auto' ? '📱↻' : rot === 'land' ? '📱⇆' : '📱⇅'}</Text>
          </Pressable>
          <Pressable style={btn('rgba(0,0,0,.6)')} onPress={() => setSetup(true)}>
            <Text style={txt}>⚙️</Text>
          </Pressable>
        </View>
        )}

        {/* 🔔 Alert ayarları: her etkinlik için yazı + GIF, test */}
        {alertOpen && (
          <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,.7)', justifyContent: 'center', paddingTop: ins.top + 8, paddingBottom: ins.bottom + 8, paddingLeft: ins.left + 10, paddingRight: ins.right + 10 }}>
            <ScrollView style={{ flexGrow: 0, width: '100%', maxWidth: 560, alignSelf: 'center' }} contentContainerStyle={{ backgroundColor: C.panel, borderRadius: 12, borderWidth: 1, borderColor: C.border, padding: 14, gap: 8 }} keyboardShouldPersistTaps="handled">
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ color: C.text, fontSize: 16, fontWeight: '700', flex: 1 }}>🔔 Alertler</Text>
                <Pressable onPress={() => setAlertOpen(false)} hitSlop={10} style={{ paddingHorizontal: 16, height: 36, borderRadius: 8, backgroundColor: '#9146ff', justifyContent: 'center' }}>
                  <Text style={{ color: '#fff', fontWeight: '700' }}>Bitti</Text>
                </Pressable>
              </View>
              <Text style={{ color: C.muted, fontSize: 12 }}>Abone, hediye abone, bit, Kicks ve bağış gelince yayında PenguLive logosu (ya da seçtiğin GIF) ve yazı çıkar. Link gerekmez. Yerini ve boyutunu 🖼️ düzenleme ekranında "🔔 Alertler" kutusunu sürükleyerek ayarlarsın.</Text>
              <Text style={{ color: C.muted, fontSize: 12 }}>Ses: "🎵 Ses seç" ile Dosyalar'dan MP3 / WAV / M4A seç (en fazla 10 saniyesi çalar). GIF / resim: internetten indirdiğini "📁 Dosyalardan" (İndirilenler), fotoğraflarındakini "🖼️ Galeriden" seç. Yazıda {'{isim}'} yerine kişinin adı (sarı), {'{miktar}'} yerine miktar yazılır. Bağışlar için Streamlabs bağlı olmalı (🔔 Etkinlikler).</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                <Pressable onPress={() => saveAlertCfg({ ...alertCfg, sound: !alertCfg.sound })} style={{ paddingHorizontal: 12, height: 36, borderRadius: 8, justifyContent: 'center', backgroundColor: alertCfg.sound ? '#16a34a' : '#dc2626' }}>
                  <Text style={{ color: '#fff', fontWeight: '700' }}>{alertCfg.sound ? '🔊 Ses açık' : '🔇 Ses kapalı'}</Text>
                </Pressable>
                <Pressable onPress={() => saveAlertCfg({ ...alertCfg, sec: ALERT_SECS[(ALERT_SECS.indexOf(alertCfg.sec) + 1) % ALERT_SECS.length] })} style={{ paddingHorizontal: 12, height: 36, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: C.border, backgroundColor: C.input }}>
                  <Text style={{ color: C.text, fontWeight: '700' }}>⏱️ Ekranda {alertCfg.sec} sn</Text>
                </Pressable>
                {alertCfg.sound && (
                  <Pressable
                    onPress={() => {
                      const ks = Object.keys(ALERT_LOCAL);
                      const n = ks[(ks.indexOf(alertCfg.local) + 1) % ks.length];
                      saveAlertCfg({ ...alertCfg, local: n });
                      if (n === 'all') Alert.alert('📱 Her zaman', 'Kulaklık yokken ses telefonun hoparlöründen çalar. Mikrofon bu sesi de duyar, izleyiciler sesi iki kez (yankılı) duyabilir. Yankısız duymak için kulaklık tak ve "sadece kulaklıkta" seç.');
                    }}
                    style={{ paddingHorizontal: 12, height: 36, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: C.border, backgroundColor: C.input }}
                  >
                    <Text style={{ color: C.text, fontWeight: '700' }}>{ALERT_LOCAL[alertCfg.local] || ALERT_LOCAL.hp}</Text>
                  </Pressable>
                )}
                <Pressable onPress={() => { setAlertOpen(false); setSel('alert'); setLayoutMode(true); }} style={{ paddingHorizontal: 12, height: 36, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: C.border, backgroundColor: C.input }}>
                  <Text style={{ color: C.text, fontWeight: '700' }}>📍 Yerini / boyutunu ayarla</Text>
                </Pressable>
              </View>
              {ALERT_TYPES.map((tp) => {
                const t = alertCfg.t[tp.k] || {};
                const setT = (patch) => saveAlertCfg({ ...alertCfg, t: { ...alertCfg.t, [tp.k]: { ...t, ...patch } } });
                return (
                  <View key={tp.k} style={{ borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 10, gap: 6, opacity: t.off ? 0.6 : 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={{ color: C.text, fontWeight: '700', flex: 1 }}>{tp.label}</Text>
                      <Pressable onPress={() => setT({ off: !t.off })} style={{ paddingHorizontal: 10, height: 30, borderRadius: 8, justifyContent: 'center', backgroundColor: t.off ? 'rgba(127,127,127,.35)' : '#16a34a' }}>
                        <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>{t.off ? 'Kapalı' : 'Açık'}</Text>
                      </Pressable>
                    </View>
                    <TextInput
                      value={t.text ?? tp.def}
                      onChangeText={(v) => setT({ text: v.slice(0, 100) })}
                      placeholder={tp.def}
                      placeholderTextColor={C.ph}
                      style={{ height: 40, borderRadius: 8, borderWidth: 1, borderColor: C.border, backgroundColor: C.input, color: C.text, paddingHorizontal: 10 }}
                    />
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      {t.src ? <Image source={{ uri: (t.src.startsWith('/') ? 'file://' : '') + t.src }} style={{ width: 36, height: 36, borderRadius: 6 }} resizeMode="contain" /> : <Image source={require('../assets/icon.png')} style={{ width: 36, height: 36, borderRadius: 6 }} />}
                      <Pressable onPress={() => pickAlertMedia(tp.k, 'files')} style={{ paddingHorizontal: 10, height: 32, borderRadius: 8, justifyContent: 'center', backgroundColor: '#0e8f8a' }}>
                        <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>📁 Dosyalardan</Text>
                      </Pressable>
                      <Pressable onPress={() => pickAlertMedia(tp.k, 'gallery')} style={{ paddingHorizontal: 10, height: 32, borderRadius: 8, justifyContent: 'center', backgroundColor: '#0e8f8a' }}>
                        <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>🖼️ Galeriden</Text>
                      </Pressable>
                      {!!t.src && (
                        <Pressable onPress={() => resetAlertMedia(tp.k)} style={{ paddingHorizontal: 10, height: 32, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: C.border }}>
                          <Text style={{ color: C.text, fontWeight: '700', fontSize: 12 }}>🐧 Logoya dön</Text>
                        </Pressable>
                      )}
                      {t.text != null && t.text !== tp.def && (
                        <Pressable onPress={() => setT({ text: undefined })} style={{ paddingHorizontal: 10, height: 32, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: C.border }}>
                          <Text style={{ color: C.text, fontWeight: '700', fontSize: 12 }}>↺ Yazıyı sıfırla</Text>
                        </Pressable>
                      )}
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      <Text style={{ color: C.muted, fontSize: 12, maxWidth: 150 }} numberOfLines={1}>🔊 {t.snd ? t.sndName || 'Özel ses' : 'Varsayılan ses'}</Text>
                      <Pressable onPress={() => pickAlertSound(tp.k)} style={{ paddingHorizontal: 10, height: 32, borderRadius: 8, justifyContent: 'center', backgroundColor: '#0e8f8a' }}>
                        <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>🎵 {t.snd ? 'Sesi değiştir' : 'Ses seç'}</Text>
                      </Pressable>
                      {!!t.snd && (
                        <Pressable onPress={() => resetAlertSound(tp.k)} style={{ paddingHorizontal: 10, height: 32, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: C.border }}>
                          <Text style={{ color: C.text, fontWeight: '700', fontSize: 12 }}>🔔 Varsayılan ses</Text>
                        </Pressable>
                      )}
                      <View style={{ flex: 1 }} />
                      <Pressable onPress={() => { setAlertOpen(false); setLayoutMode(false); testAlert(tp.k); }} style={{ paddingHorizontal: 12, height: 32, borderRadius: 8, justifyContent: 'center', backgroundColor: '#9146ff' }}>
                        <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>▶️ Test</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
              <Text style={{ color: C.muted, fontSize: 11 }}>Test alerti sadece senin önizlemende değil, yayındaysan izleyicilerde de görünür. Alert sesini telefondan duymazsın, yayına gider.</Text>
            </ScrollView>
          </View>
        )}

        {/* ✏️ Başlık / kategori: sade pencere (yayın anahtarı ekranı gibi) */}
        {edit && !editWeb && (
          <InfoSheet C={C} ins={ins} platform={edit} setPlatform={setEdit} userAgent={userAgent} onClose={() => setEdit(null)} onWeb={() => setEditWeb(true)} />
        )}

        {/* ✏️ Yedek: platformun kendi sayfası */}
        {edit && editWeb && (
          <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: C.panel, paddingTop: ins.top, paddingBottom: ins.bottom, paddingLeft: ins.left, paddingRight: ins.right }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8, borderBottomWidth: 1, borderBottomColor: C.border }}>
              <Text style={{ color: C.text, fontWeight: '700', fontSize: 15, marginRight: 4 }}>✏️ Başlık / Kategori</Text>
              {['twitch', 'kick'].map((p) => (
                <Pressable key={p} onPress={() => setEdit(p)} style={{ paddingHorizontal: 12, height: 34, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: edit === p ? (p === 'twitch' ? '#9146ff' : '#16a34a') : C.border, backgroundColor: edit === p ? (p === 'twitch' ? '#9146ff' : '#16a34a') : C.input }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Logo k={p} /><Text style={{ color: edit === p ? '#fff' : C.text, fontWeight: '700' }}>{LABEL[p]}</Text></View>
                </Pressable>
              ))}
              <View style={{ flex: 1 }} />
              <Pressable onPress={() => setEdit(null)} hitSlop={10} style={{ paddingHorizontal: 12, height: 34, borderRadius: 8, justifyContent: 'center', backgroundColor: '#9146ff' }}>
                <Text style={{ color: '#fff', fontWeight: '700' }}>Bitti</Text>
              </Pressable>
            </View>
            <Text style={{ color: C.muted, fontSize: 12, paddingHorizontal: 10, paddingVertical: 4 }}>
              {edit === 'twitch' ? 'Twitch: "Yayın bilgisini düzenle" ile başlığı ve kategoriyi değiştirip kaydet.' : 'Kick: başlığı ve kategoriyi yazıp kaydet.'} Giriş istenirse uygulamadaki gibi giriş yap.
            </Text>
            <WebView
              key={edit}
              source={{ uri: EDIT_URL[edit] }}
              style={{ flex: 1 }}
              userAgent={userAgent}
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              domStorageEnabled
              javaScriptEnabled
              setSupportMultipleWindows={false}
              mixedContentMode="never"
              allowFileAccess={false}
              onShouldStartLoadWithRequest={(req) => {
                if (req.isTopFrame === false || isInternalUrl(req.url)) return true;
                // iPhone: sayfanın kendi yönlendirmeleri (giriş, yeniden yükleme) içeride kalsın; sadece dokunulan dış link tarayıcıda açılsın
                if (Platform.OS === 'ios' && req.navigationType && req.navigationType !== 'click') return true;
                Linking.openURL(req.url).catch(() => {});
                return false;
              }}
            />
          </View>
        )}

        {/* Ayarlar: Twitch + Kick anahtarları, kalite */}
        {setup && (
          <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,.7)', justifyContent: 'center', padding: 14 }}>
            <ScrollView contentContainerStyle={{ backgroundColor: C.panel, borderRadius: 12, borderWidth: 1, borderColor: C.border, padding: 14, gap: 8 }} keyboardShouldPersistTaps="handled">
              <Text style={{ color: C.text, fontSize: 16, fontWeight: '700' }}>📡 Yayın ayarları</Text>
              <Text style={{ color: C.muted, fontSize: 12 }}>Anahtarlar sadece bu telefonda saklanır. Kimseyle paylaşma.</Text>

              {/* 🎛️ Kumanda: başka bir telefon (ör. annen) kodu girip bu yayını yönetebilir */}
              <View style={{ borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 10, gap: 6 }}>
                <Text style={{ color: C.text, fontWeight: '700' }}>🎛️ Kumanda: başka telefondan yönet</Text>
                <Text style={{ color: C.muted, fontSize: 12 }}>Diğer telefonda PenguLive → 👤 Hesabım → 🎛️ Yayın kumandası → bu kodu gir. O telefon logo, alert, test, mikrofon ve kamerayı yönetebilir (kendi hesabıyla chat okumaya devam eder). En fazla 2 kumanda.</Text>
                {kmKod && kmKod.until > Date.now() ? (
                  <Text selectable style={{ color: C.text, fontSize: 30, fontWeight: '800', letterSpacing: 4, textAlign: 'center' }}>{kmKod.kod.slice(0, 3)} {kmKod.kod.slice(3)}</Text>
                ) : null}
                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                  <Pressable
                    onPress={() => { setKmErr(''); KR.kumandaKod().then((r) => { setKmKod({ kod: r.kod, until: Date.now() + (r.sure || 600) * 1000 }); kmLoad(); }).catch((e) => { setKmKod(null); setKmErr(String(e.message || e)); kmLoad(); }); }}
                    style={{ paddingHorizontal: 12, height: 34, borderRadius: 8, justifyContent: 'center', backgroundColor: '#9146ff' }}
                  >
                    <Text style={{ color: '#fff', fontWeight: '700' }}>{kmKod && kmKod.until > Date.now() ? '🔄 Yeni kod' : '🔢 Kod al'}</Text>
                  </Pressable>
                  <Pressable onPress={kmLoad} style={{ paddingHorizontal: 12, height: 34, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: C.border }}>
                    <Text style={{ color: C.text, fontWeight: '700' }}>Bağlı kumandalar</Text>
                  </Pressable>
                </View>
                {kmKod && kmKod.until > Date.now() && <Text style={{ color: C.muted, fontSize: 11 }}>Kod 10 dakika geçerli ve tek kullanımlık.</Text>}
                {!!kmErr && <Text style={{ color: '#dc2626', fontSize: 12 }}>{kmErr}</Text>}
                {kmList.map((k) => (
                  <View key={k.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={{ color: C.text, flex: 1 }}>📱 {k.ad}</Text>
                    <Pressable onPress={() => Alert.alert('Kumandayı kaldır', `"${k.ad}" artık bu yayını yönetemesin mi?`, [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Kaldır', style: 'destructive', onPress: () => KR.kumandaEslesmeSil(k.id).then(kmLoad) }])} hitSlop={8}>
                      <Text style={{ color: '#dc2626', fontWeight: '700' }}>Kaldır</Text>
                    </Pressable>
                  </View>
                ))}
              </View>

              <View style={{ opacity: keys.via ? 0.4 : 1, gap: 8 }} pointerEvents={keys.via ? 'none' : 'auto'}>
              <Toggle C={C} on={!keys.via && keys.useTwitch} logo="twitch" label="Twitch'e yayın" onPress={() => saveKeys({ ...keys, useTwitch: !keys.useTwitch })} />
              <Field C={C} value={keys.twitch} onChange={(v) => saveKeys({ ...keys, twitch: v.trim() })} placeholder="Twitch yayın anahtarı (live_…)" secure />
              <Text style={{ color: C.muted, fontSize: 11 }}>Twitch → Creator Dashboard → Ayarlar → Yayın → Birincil yayın anahtarı</Text>

              <Toggle C={C} on={!keys.via && keys.useKick} logo="kick" label="Kick'e yayın" onPress={() => saveKeys({ ...keys, useKick: !keys.useKick })} />
              <Field C={C} value={keys.kickUrl} onChange={(v) => saveKeys({ ...keys, kickUrl: v.trim() })} placeholder="Kick Stream URL (rtmps://…)" />
              <Field C={C} value={keys.kick} onChange={(v) => saveKeys({ ...keys, kick: v.trim() })} placeholder="Kick Stream Key" secure />
              <Text style={{ color: C.muted, fontSize: 11 }}>Kick → Creator Dashboard → Ayarlar → Yayın anahtarı: "Stream URL" ve "Stream Key"</Text>
              </View>

              {/* 🔁 Restream: telefon tek yayın gönderir, Restream Twitch / Kick'e kendisi dağıtır (internet yarıya iner) */}
              <Toggle C={C} on={keys.via === 'restream'} logo="restream" label={`Restream üzerinden (tek yayın)${unlocked ? '' : ' ⭐'}`} onPress={() => (!unlocked && keys.via !== 'restream' ? proAlert() : saveKeys({ ...keys, via: keys.via === 'restream' ? '' : 'restream' }))} />
              {keys.via === 'restream' && (
                <>
                  <Text style={{ color: C.muted, fontSize: 12 }}>Restream yayını nereye dağıtıyor?</Text>
                  <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                    {[['both', 'Twitch + Kick', '#0e7490', ['twitch', 'kick']], ['kick', 'Kick', '#16a34a', ['kick']], ['twitch', 'Twitch', '#9146ff', ['twitch']]].map(([v, l, col, lg]) => {
                      const on = (keys.restreamFor || 'both') === v;
                      return (
                        <Pressable key={v} onPress={() => saveKeys({ ...keys, restreamFor: v })} style={{ paddingHorizontal: 14, height: 36, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: on ? col : C.border, backgroundColor: on ? col : C.input }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>{lg.map((x) => <Logo key={x} k={x} />)}<Text style={{ color: on ? '#fff' : C.text, fontWeight: '700' }}>{l}</Text></View>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Field C={C} value={keys.restreamUrl || RESTREAM_INGEST} onChange={(v) => saveKeys({ ...keys, restreamUrl: v.trim() })} placeholder={RESTREAM_INGEST} />
                  <Field C={C} value={keys.restreamKey || ''} onChange={(v) => saveKeys({ ...keys, restreamKey: v.trim() })} placeholder="Restream yayın anahtarı (Stream Key)" secure />
                  <Text style={{ color: C.muted, fontSize: 11 }}>Restream → Kaynak / OBS ayarları → RTMP URL ve Stream Key. Telefon tek yayın gönderir, platformlara Restream dağıtır; internet yarıya iner. Seçtiğin platform ekranda yazar ve ✏️ Başlık / Kategori onu açar. Açıkken yukarıdaki Twitch / Kick kullanılmaz.</Text>
                </>
              )}

              {/* 🖥️ Özel RTMP: PC'deki OBS'e, kendi sunucuna ya da başka bir servise */}
              <Toggle C={C} on={keys.via === 'custom'} label={`🖥️ Özel RTMP (PC / OBS / kendi sunucun)${unlocked ? '' : ' ⭐'}`} onPress={() => (!unlocked && keys.via !== 'custom' ? proAlert() : saveKeys({ ...keys, via: keys.via === 'custom' ? '' : 'custom' }))} />
              {keys.via === 'custom' && (
                <>
                  <Text style={{ color: C.muted, fontSize: 12 }}>Bu yayın hangi platformda açılıyor?</Text>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {['kick', 'twitch'].map((p) => {
                      const on = (keys.customFor || 'kick') === p;
                      const col = p === 'twitch' ? '#9146ff' : '#16a34a';
                      return (
                        <Pressable key={p} onPress={() => saveKeys({ ...keys, customFor: p })} style={{ paddingHorizontal: 16, height: 36, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: on ? col : C.border, backgroundColor: on ? col : C.input }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Logo k={p} /><Text style={{ color: on ? '#fff' : C.text, fontWeight: '700' }}>{LABEL[p]}</Text></View>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Field C={C} value={keys.customUrl || ''} onChange={(v) => saveKeys({ ...keys, customUrl: v.trim() })} placeholder="rtmp://… ya da rtmps://… adresi" />
                  <Field C={C} value={keys.customKey || ''} onChange={(v) => saveKeys({ ...keys, customKey: v.trim() })} placeholder="Anahtar (varsa)" secure />
                  <Text style={{ color: C.muted, fontSize: 11 }}>PC'deki yayın programının (OBS vb.) ya da sunucunun verdiği RTMP adresi. Anahtar adresin içindeyse anahtar kutusunu boş bırak. Seçtiğin platform ekranda yazar ve ✏️ Başlık / Kategori onu açar. Açıkken yukarıdaki Twitch / Kick kutuları kullanılmaz.</Text>
                </>
              )}

              <Text style={{ color: C.muted, fontSize: 12, marginTop: 4 }}>Kalite (iki platforma birden gider; yayın sırasında değişmez)</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {Object.entries(QUALITY).map(([k, v]) => (
                  <Pressable key={k} onPress={() => (running ? (k !== quality && Alert.alert('Yayın sırasında değişmez', 'Çözünürlük (480p / 720p / 1080p) yayın açıkken değiştirilemez, değişirse yayın kopar. ■ Bitir → kaliteyi seç → ● Yayına başla.\n\nYayın sırasında aşağıdaki bitrate değiştirilebilir.')) : !unlocked && k === 'high' ? proAlert() : saveQuality(k))} style={{ opacity: running && quality !== k ? 0.4 : 1, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: quality === k ? '#9146ff' : C.border, backgroundColor: quality === k ? '#9146ff' : C.input }}>
                    <Text style={{ color: quality === k ? '#fff' : C.text, fontWeight: '600' }}>{v}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={{ color: C.muted, fontSize: 12, marginTop: 4 }}>Bitrate (kbps) — boş bırakırsan kaliteye göre: 480p 1500, 720p 3000, 1080p 6000</Text>
              <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                <TextInput
                  value={kbpsText}
                  onChangeText={(v) => setKbpsText(v.replace(/[^0-9]/g, '').slice(0, 5))}
                  onEndEditing={applyKbps}
                  onSubmitEditing={applyKbps}
                  placeholder="örn: 4500"
                  placeholderTextColor={C.ph}
                  keyboardType="number-pad"
                  style={{ flex: 1, height: 42, borderRadius: 8, borderWidth: 1, borderColor: C.border, backgroundColor: C.input, color: C.text, paddingHorizontal: 10 }}
                />
                <Text style={{ color: C.text, fontWeight: '600' }}>kbps</Text>
              </View>
              <Text style={{ color: C.muted, fontSize: 11 }}>İki platforma birden gittiği için internetin yükleme hızı bunun en az 2,5 katı olmalı (ör. 3000 kbps için 7,5 Mbps). İnternet yetmezse uygulama bitrate'i kendiliğinden düşürür. Yayın sırasında da değiştirilebilir.</Text>
              <Text style={{ color: C.muted, fontSize: 11 }}>Öneri: çift yayında Orta (720p) + 2500–3500 kbps. 1080p telefonu ısıtıp kare hızını düşürebilir.</Text>
              <Pressable onPress={() => { applyKbps(); setSetup(false); }} style={{ alignSelf: 'flex-end', paddingHorizontal: 18, height: 40, borderRadius: 8, backgroundColor: '#9146ff', justifyContent: 'center', marginTop: 6 }}>
                <Text style={{ color: '#fff', fontWeight: '700' }}>Tamam</Text>
              </Pressable>
            </ScrollView>
          </View>
        )}
      </View>
    </Modal>
  );
}

// 🎙️ Ses dalgası: yayına giden sesin seviyesi (yeşil çubuklar oynuyorsa ses gidiyor).
// Seviye saniyede 8 kez gelir; çubuklar ekranı yeniden çizmeden, doğrudan animasyonla oynar.
const WAVE_N = 5;
function MicWave({ sink, muted }) {
  const vals = useRef([...Array(WAVE_N)].map(() => new Animated.Value(0.15))).current;
  const hist = useRef(Array(WAVE_N).fill(0));
  useEffect(() => {
    sink.current = (v) => {
      hist.current = [...hist.current.slice(1), v];
      hist.current.forEach((x, i) => Animated.timing(vals[i], { toValue: Math.max(0.15, x), duration: 110, useNativeDriver: true }).start());
    };
    return () => {
      sink.current = null;
    };
  }, [sink, vals]);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, height: 22 }}>
      {vals.map((v, i) => (
        <Animated.View key={i} style={{ width: 3, height: 22, borderRadius: 2, backgroundColor: muted ? '#9ca3af' : '#22c55e', transform: [{ scaleY: v }] }} />
      ))}
    </View>
  );
}

// 🔔 Etkinlikler (abone, hediye, bit, Kicks, bağış, kanal puanı…): ana ekrandakiyle aynı liste.
// Sadece yayıncının ekranında görünür, yayına gitmez. Yer kaplamasın diye küçük bir tuş: yeni etkinlik gelince
// turuncu yanar ve birkaç saniye ne olduğunu yazar; dokununca son 10 etkinlik açılır, tekrar dokununca kapanır.
function EvButton({ C, events, evNew, open, onToggle, float }) {
  return (
    <Pressable
      onPress={onToggle}
      hitSlop={6}
      accessibilityLabel="Etkinlikler"
      style={[
        { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, height: float ? 32 : 26, borderRadius: float ? 16 : 6, flexShrink: 1 },
        { backgroundColor: evNew ? '#f59e0b' : open ? '#9146ff' : float ? 'rgba(0,0,0,.6)' : C.input },
        float ? { alignSelf: 'flex-start', maxWidth: '100%' } : { maxWidth: '60%' },
      ]}
    >
      {evNew ? (
        <>
          {LOGO[evNew.p] ? <Logo k={evNew.p} size={14} /> : null}
          <Text style={{ color: '#111', fontSize: 12, fontWeight: '700', flexShrink: 1 }} numberOfLines={1}>
            {EV_ICON[evNew.type] || '🔔'} {evNew.user} {evDescribe(evNew)}
          </Text>
        </>
      ) : (
        <Text style={{ color: open || float ? '#fff' : C.text, fontSize: 12, fontWeight: '700' }}>🔔 Etkinlikler{events.length ? ` (${events.length})` : ''} {open ? '▲' : '▼'}</Text>
      )}
    </Pressable>
  );
}
// Etkinlik satırının rengi: ödülün kendi rengi varsa o (Twitch / Kick'te ödüle verilen renk), yoksa platformun rengi
const EV_EDGE = { twitch: '#9146ff', kick: '#53fc18', streamlabs: '#f59e0b' };
const EV_TINT = { twitch: 'rgba(145,70,255,.28)', kick: 'rgba(83,252,24,.2)', streamlabs: 'rgba(245,158,11,.25)' };
const evBg = (e) => (/^#[0-9a-f]{6}$/i.test(e.color || '') ? e.color + '55' : EV_TINT[e.p] || 'rgba(245,158,11,.22)');
const SL_TEXT = { connecting: 'Streamlabs bağlanıyor…', ok: '● Streamlabs bağlı', retry: 'Streamlabs tekrar bağlanıyor…', bad: '⚠️ Streamlabs token hatalı', off: '' };
function EvList({ C, events, float, slState, onToken }) {
  return (
    <View style={[{ backgroundColor: float ? 'rgba(0,0,0,.8)' : C.panel2, paddingHorizontal: 10, paddingVertical: 6, gap: 4 }, float ? { borderRadius: 10, alignSelf: 'flex-start', maxWidth: '100%' } : { borderBottomWidth: 1, borderBottomColor: C.border }]}>
      {events.length ? (
        events.slice(0, 10).map((e, i) => (
          <View key={(e.id || '') + i} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: evBg(e), borderLeftWidth: 4, borderLeftColor: EV_EDGE[e.p] || '#f59e0b', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3 }}>
            {LOGO[e.p] ? <Logo k={e.p} size={14} /> : null}
            <Text style={{ color: float ? '#fff' : C.text, fontSize: 13, flexShrink: 1 }} numberOfLines={3}>
              {EV_ICON[e.type] || '•'} <Text style={{ fontWeight: '700' }}>{e.user}</Text> {evDescribe(e)}
            </Text>
          </View>
        ))
      ) : (
        <Text style={{ color: float ? 'rgba(255,255,255,.6)' : C.muted, fontSize: 12 }}>Henüz etkinlik yok. Abone, bit, Kicks, bağış ve kanal puanı burada görünür.</Text>
      )}
      {/* 💰 Bağışlar ve Twitch takipleri chat'te görünmez: Streamlabs token ile gelir */}
      {!!onToken && (
        <Pressable onPress={onToken} hitSlop={6} style={{ marginTop: 2, paddingVertical: 4, paddingHorizontal: 8, borderRadius: 6, alignSelf: 'flex-start', backgroundColor: slState === 'ok' ? 'rgba(22,163,74,.25)' : slState === 'bad' ? 'rgba(220,38,38,.35)' : 'rgba(145,70,255,.45)' }}>
          <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>
            {slState && slState !== 'off' ? `${SL_TEXT[slState] || ''} · ⚙ Ayarla` : '💰 Bağışlar için Streamlabs bağla ›'}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

// 💬 Yayın ekranındaki chat: görünmez Twitch / Kick chat sayfalarından mesajlar ve etkinlikler.
// Sadece yayıncının ekranında görünür, yayına gitmez.
const CHAT_MAX = 150;
// Rozetler (Twitch / Kick): yayıncı, mod, vip, abone…
const BADGE = { broadcaster: '🎥', moderator: '🗡️', vip: '👑', subscriber: '⭐', founder: '🏅', og: 'OG', verified: '✔️', partner: '✔️', staff: '🛠️', sub_gifter: '🎁' };
const HIDDEN_WV = { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, opacity: 0, flex: 0, zIndex: -1, pointerEvents: 'none' };
const TINY_WV = { position: 'absolute', left: 0, top: 0, width: 1, height: 1, opacity: 0, flex: 0 };
function ChatPanel({ C, plats, channels, userAgent, style, liveChat, store, onViewers, onEvent, evButton, evList }) {
  // Mesajlar üstteki ekranda saklanır: panel kapanıp açılınca kaybolmaz
  const [list, setListState] = useState(() => store?.current.list || []);
  const setList = (fn) =>
    setListState((l) => {
      const n = fn(l);
      if (store) store.current.list = n;
      return n;
    });
  const [size, setSize] = useState(15);
  const [kickSt, setKickSt] = useState('Kick: sayfa açılıyor…'); // Kick bağlantı durumu (sorun olursa sebebi görünsün)
  const seen = useRef(store?.current.seen || new Set());
  // Aynı mesaj iki yoldan gelirse (Kick sunucusu + Kick sayfası) birini at: kişi + yazı 20 sn içinde aynıysa
  const recent = useRef(new Map());
  const add = (m) => {
    // Restream'in öbür platformdan aktardığı mesajlar ("@Restream: [Twitch: ali] selam") gösterilmez:
    // o mesajlar zaten kendi platformundan geliyor, iki kez görünmesin
    if (m.kind === 'msg' && /^@?restream(bot)?$/i.test(String(m.user || '').trim())) return;
    if (seen.current.has(m.id)) return;
    seen.current.add(m.id);
    if (m.kind === 'msg') {
      const sig = m.p + '|' + String(m.user).toLowerCase() + '|' + String(m.text).trim();
      const now = Date.now();
      const last = recent.current.get(sig);
      if (last && now - last < 20000 && !String(m.id).startsWith(String(recent.current.get(sig + '#id') || '').slice(0, 3))) return;
      recent.current.set(sig, now);
      recent.current.set(sig + '#id', String(m.id));
      if (recent.current.size > 400) recent.current = new Map([...recent.current].slice(-200));
    }
    if (seen.current.size > 600) {
      seen.current = new Set([...seen.current].slice(-300));
      if (store) store.current.seen = seen.current;
    }
    setList((l) => [m, ...l].slice(0, CHAT_MAX));
  };
  // 🗑️ Silinen mesaj / TO / ban: mesaj yerinde kalır ama "silindi" diye görünür
  const del = (d) => {
    const u = String(d.user || '').toLowerCase();
    const tag = d.ban === 'to' ? '⏱️ zaman aşımı' : d.ban === 'ban' ? '🚫 banlandı' : '🗑️ silindi';
    setList((l) =>
      l.map((m) =>
        m.kind === 'msg' && m.p === d.p && !m.del && (d.all || (d.id && m.id === d.id) || (u && String(m.user).toLowerCase() === u)) ? { ...m, del: d.all ? '🧹 chat temizlendi' : tag } : m,
      ),
    );
  };
  const onMsg = (data, from) => {
    if (typeof data !== 'string') return;
    try {
      if (data.startsWith('__PENGU_MSG__')) {
        const m = JSON.parse(data.slice(13));
        if (m && m.p) gotFrom.current[m.p] = true;
        if (m && m.p === 'kick') setKickSt('');
        if (m && m.text) add({ ...m, kind: 'msg' });
      } else if (data.startsWith('__PENGU_KST__')) {
        setKickSt(data.slice(13).slice(0, 140));
      } else if (data.startsWith('__PENGU_DEL__')) {
        const d = JSON.parse(data.slice(13));
        if (d && d.p) del(d);
      } else if (data.startsWith('__PENGU_VIEW__')) {
        const v = JSON.parse(data.slice(14));
        if (from && v && v.n !== -1) onViewers?.(from, v.n);
      } else if (data.startsWith('__PENGU_EVENT__')) {
        const e = JSON.parse(data.slice(15));
        if (e && e.p && plats.includes(e.p)) onEvent?.(e); // 🔔 alertler: sadece yayın yapılan kanalların etkinlikleri
        if (e && e.id && !['follow', 'raid', 'reward'].includes(e.type)) add({ id: 'ev:' + e.id, p: e.p, kind: 'ev', color: e.color || '', user: e.user || '', text: `${EV_ICON[e.type] || '•'} ${evDescribe(e)}` });
      }
    } catch {}
  };
  // ⚡ Uygulamada aynı kanalın chat'i zaten açıksa onu kullan (ikinci sayfa açma: daha az internet ve pil)
  // Uygulamanın chat'inden 60 sn'de hiç mesaj gelmeyen platform için kendi sayfamızı aç (yedek)
  const [forceOwn, setForceOwn] = useState([]);
  const gotFrom = useRef({});
  const shared = plats.filter((p) => !forceOwn.includes(p) && liveChat?.current?.open(p) && liveChat.current.open(p) === String(channels[p]).toLowerCase());
  const own = plats.filter((p) => !shared.includes(p));
  const onMsgRef = useRef(onMsg);
  onMsgRef.current = onMsg;
  const sharedKey = shared.join(',');
  useEffect(() => {
    if (!sharedKey) return;
    const t = setTimeout(() => {
      const silent = sharedKey.split(',').filter((p) => !gotFrom.current[p]);
      if (silent.length) setForceOwn((f) => [...new Set([...f, ...silent])]);
    }, 20000);
    return () => clearTimeout(t);
  }, [sharedKey]);
  useEffect(() => {
    const lc = liveChat?.current;
    if (!lc) return;
    const ks = sharedKey ? sharedKey.split(',') : [];
    ks.forEach((k) => lc.start(k, (d) => onMsgRef.current(d)));
    return () => ks.forEach((k) => lc.stop(k));
  }, [sharedKey, liveChat]);
  // ⚡ Görünmez chat sayfalarını 1,5 sn sonra aç: 💬 açılınca kamera görüntüsü takılmasın
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setReady(true), 1500);
    return () => clearTimeout(t);
  }, []);
  // 👁 Kendi açtığımız chat sayfalarından izleyici sayısını 30 saniyede bir sor
  const wvs = useRef({});
  const ownKey = own.join(',');
  useEffect(() => {
    if (!ready || !ownKey) return;
    const ask = () =>
      ownKey.split(',').forEach((p) => wvs.current[p]?.injectJavaScript(`window.__penguViewers && window.__penguViewers(${JSON.stringify(String(channels[p]).toLowerCase())}); true;`));
    const t0 = setTimeout(ask, 6000);
    const t = setInterval(ask, 30000);
    return () => { clearTimeout(t0); clearInterval(t); };
  }, [ready, ownKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = list;
  const cleanColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : null);
  return (
    <View style={[{ backgroundColor: C.panel }, style]}>
      {ready && own.map((p) => (
        <WebView
          key={p + channels[p]}
          ref={(w) => (wvs.current[p] = w)}
          source={{ uri: PLATFORMS[p].chatUrl(String(channels[p]).toLowerCase()) }}
          style={HIDDEN_WV}
          containerStyle={HIDDEN_WV} // görünmez: panelin arkasında, panel boyutunda (Kick chat'i ekranda görünmeyen küçük sayfada bağlanmıyor)
          userAgent={userAgent}
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          domStorageEnabled
          javaScriptEnabled
          injectedJavaScriptBeforeContentLoaded={WS_SNIFF_JS + '\nwindow.__penguChatOn = 1; true;'}
          injectedJavaScript={'window.__penguChatOn = 1;\n' + PICK_USER_JS + '\ntrue;'}
          onMessage={(e) => onMsg(e.nativeEvent.data, p)}
          onShouldStartLoadWithRequest={(req) => req.isTopFrame === false || isInternalUrl(req.url)}
        />
      ))}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: C.border }}>
        <Text style={{ color: '#fff', fontWeight: '700' }}>💬</Text>
        {plats.map((p) => <Logo key={p} k={p} />)}
        <Text style={{ color: C.muted, fontSize: 12, flex: 1 }} numberOfLines={1}>
          {plats.map((p) => channels[p]).join(' · ')}
        </Text>
        {evButton}
        <Pressable onPress={() => setSize((v) => Math.max(11, v - 1))} hitSlop={6} style={{ paddingHorizontal: 8, height: 26, borderRadius: 6, justifyContent: 'center', backgroundColor: C.input }}>
          <Text style={{ color: C.text, fontSize: 12 }}>A–</Text>
        </Pressable>
        <Pressable onPress={() => setSize((v) => Math.min(22, v + 1))} hitSlop={6} style={{ paddingHorizontal: 8, height: 26, borderRadius: 6, justifyContent: 'center', backgroundColor: C.input }}>
          <Text style={{ color: C.text, fontSize: 12 }}>A+</Text>
        </Pressable>
      </View>
      {evList}
      {plats.includes('kick') && !!kickSt && (
        <Text style={{ color: C.muted, fontSize: 11, paddingHorizontal: 10, paddingVertical: 3, backgroundColor: C.panel2 }} numberOfLines={2}>
          🟩 {kickSt}
        </Text>
      )}
      {!plats.length ? (
        <Text style={{ color: C.muted, padding: 14 }}>Chat için önce Twitch / Kick hesabına giriş yap ya da chat ekranında kanalını aç.</Text>
      ) : (
        <FlatList
          inverted
          data={shown}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ paddingHorizontal: 10, paddingVertical: 6 }}
          ListEmptyComponent={<Text style={{ color: C.muted, paddingVertical: 10 }}>Mesajlar burada görünecek…</Text>}
          renderItem={({ item: m }) => (
            <View style={[{ flexDirection: 'row', gap: 6, paddingVertical: 3 }, m.kind === 'ev' && { backgroundColor: evBg(m), borderLeftWidth: 4, borderLeftColor: EV_EDGE[m.p] || '#f59e0b', borderRadius: 6, paddingHorizontal: 6, marginVertical: 2 }]}>
              <Logo k={m.p} size={Math.round(size * 1.1)} style={{ marginTop: 2 }} />
              <Text style={{ color: C.text, fontSize: size, flex: 1, lineHeight: Math.round(size * 1.35) }}>
                {m.kind === 'msg' ? (
                  <>
                    {(m.b || []).map((b, i) => {
                      // Yeni biçim { n, u } (resim), eski biçim sadece isim
                      const n = typeof b === 'string' ? b : b && b.n;
                      const u = typeof b === 'object' && b && (/^https:\/\/(static-cdn\.jtvnw\.net|files\.kick\.com)\//.test(b.u || '') || (/^data:image\/png;base64,/.test(b.u || '') && b.u.length < 60000)) ? b.u : '';
                      if (u) return <Image key={i} source={{ uri: u }} style={{ width: Math.round(size * 1.15), height: Math.round(size * 1.15) }} accessibilityLabel={n} />;
                      if (n === 'og') return <Text key={i} style={{ color: '#38bdf8', fontWeight: '900' }}>OG </Text>; // Kick'teki gibi mavi OG
                      return BADGE[n] ? <Text key={i}>{BADGE[n]}</Text> : null;
                    })}
                    {!!(m.b && m.b.length) && ' '}
                    <Text style={{ fontWeight: '700', color: cleanColor(m.color) || (m.p === 'twitch' ? '#bf94ff' : '#53fc18') }}>{m.user}</Text>
                    {'  '}
                    {m.del ? (
                      <Text style={{ color: '#888', fontStyle: 'italic' }}>
                        <Text style={{ textDecorationLine: 'line-through' }}>{m.text}</Text> ({m.del})
                      </Text>
                    ) : Array.isArray(m.parts) ? (
                      m.parts.map((x, i) =>
                        x.e && /^https:\/\/(static-cdn\.jtvnw\.net|files\.kick\.com)\//.test(x.e) ? (
                          <Image key={i} source={{ uri: x.e }} style={{ width: Math.round(size * 1.6), height: Math.round(size * 1.6) }} accessibilityLabel={x.n} />
                        ) : (
                          <Text key={i}>{x.t ?? x.n ?? ''}</Text>
                        ),
                      )
                    ) : (
                      m.text
                    )}
                  </>
                ) : (
                  <>
                    <Text style={{ fontWeight: '700' }}>{m.user}</Text> {m.text}
                  </>
                )}
              </Text>
            </View>
          )}
        />
      )}
    </View>
  );
}

// ✏️ Başlık / kategori penceresi. Kaydetme, platformun kendi sitesinin kullandığı yolla, telefondaki
// girişle yapılır (görünmez bir Twitch / Kick sayfasının içinden). Giriş bilgisi telefondan çıkmaz.
const INFO_URL = { twitch: 'https://www.twitch.tv/robots.txt', kick: 'https://kick.com/robots.txt' };
const INFO_JS = `(function(){
if (window.__penguInfo) return;
function ck(n){var m=document.cookie.match(new RegExp('(?:^|; )'+n+'=([^;]*)'));return m?decodeURIComponent(m[1]):'';}
function send(o){window.ReactNativeWebView.postMessage(JSON.stringify(o));}
var TW=/twitch\.tv$/.test(location.hostname);
async function gql(q,v){var t=ck('auth-token'); if(!t) throw new Error('login');
  var r=await fetch('https://gql.twitch.tv/gql',{method:'POST',headers:{'Client-Id':'kimne78kx3ncx6brgo4mv6wki5h1ko',Authorization:'OAuth '+t},body:JSON.stringify({query:q,variables:v||{}})});
  if(r.status===401) throw new Error('login');
  var j=await r.json(); if(j.errors&&j.errors.length) throw new Error(j.errors[0].message||'Twitch hatası'); return j.data||{};}
async function kk(path,method,body){var t=ck('session_token'); if(!t) throw new Error('login');
  var x=ck('XSRF-TOKEN');
  function go(auth){ var h={Accept:'application/json',Authorization:'Bearer '+auth}; if(x) h['X-XSRF-TOKEN']=x; if(body) h['Content-Type']='application/json';
    return fetch(path,{method:method||'GET',credentials:'include',headers:h,body:body?JSON.stringify(body):undefined}); }
  var r=await go(x||t);
  if((r.status===401||r.status===403)&&x&&x!==t) r=await go(t);
  if(r.status===401) throw new Error('login'); if(!r.ok) throw new Error('Kick kabul etmedi ('+r.status+')');
  var tx=await r.text(); return tx?JSON.parse(tx):{};}
var me=null;
function noPerm(ch){return new Error(ch+' kanalının başlığını değiştirme yetkin yok. Yayıncı seni '+(TW?"Twitch'te":"Kick'te")+' "Editör" yapmalı.');}
async function twMe(){ if(me) return me; var d=await gql('query{currentUser{id login}}'); if(!d.currentUser) throw new Error('login'); me=d.currentUser; return me; }
async function kkMe(){ if(me) return me; var u=await kk('/api/v1/user'); if(!u||!u.username) throw new Error('login'); me={slug:String(u.username).toLowerCase().replace(/_/g,'-')}; return me; }
var ops={
  get: async function(a){
    if(TW){ var l=a.ch||(await twMe()).login; var d=await gql('query($l:String!){user(login:$l){id login broadcastSettings{title game{id displayName}}}}',{l:l}); if(!d.user) throw new Error('Kanal bulunamadı: '+l); var b=d.user.broadcastSettings||{}; return {title:b.title||'',cat:b.game?{id:b.game.id,name:b.game.displayName}:null,ch:d.user.login}; }
    var sl=a.ch||(await kkMe()).slug;
    try{ var i=await kk('/api/v2/channels/'+sl+'/stream-info'); return {title:i.stream_title||'',cat:i.category?{id:i.category.id,name:i.category.name}:null,ch:sl}; }
    catch(e){ if(e.message==='login') throw e; var r=await fetch('/api/v2/channels/'+sl,{credentials:'include',headers:{Accept:'application/json'}}); var j=r.ok?await r.json():null; if(!j) throw e;
      var ls=j.livestream||{}; var c=(ls.categories||[])[0]||(j.recent_categories||[])[0]; return {title:ls.session_title||'',cat:c?{id:c.id,name:c.name}:null,ch:sl}; } },
  search: async function(a){
    if(TW){ var d=await gql('query($q:String!){searchCategories(query:$q,first:8){edges{node{id displayName}}}}',{q:a.q}); return ((d.searchCategories&&d.searchCategories.edges)||[]).map(function(e){return {id:e.node.id,name:e.node.displayName};}); }
    var r=await fetch('https://search.kick.com/collections/subcategory_index/documents/search?q='+encodeURIComponent(a.q)+'&query_by=name',{headers:{Accept:'application/json','X-Typesense-Api-Key':'nXIMW0iEN6sMujFYjFuhdrSwVow3pDQu'}});
    var j=await r.json(); return (j.hits||[]).slice(0,8).map(function(h){return {id:h.document.id,name:h.document.name};}); },
  save: async function(a){
    if(TW){ var u=await twMe(); var l=a.ch||u.login; var d0=await gql('query($l:String!){user(login:$l){id login}}',{l:l}); if(!d0.user) throw new Error('Kanal bulunamadı: '+l);
      var inp={userID:d0.user.id,status:a.title}; if(a.cat){inp.categoryID=String(a.cat.id); inp.game=a.cat.name;}
      var e=null; try{ var d=await gql('mutation($input:UpdateBroadcastSettingsInput!){updateBroadcastSettings(input:$input){error}}',{input:inp}); e=d.updateBroadcastSettings&&d.updateBroadcastSettings.error; }catch(er){ if(er.message==='login') throw er; e=er.message; }
      if(e) throw (d0.user.id!==u.id?noPerm(d0.user.login):new Error(String(e))); return true; }
    var sl=a.ch||(await kkMe()).slug; var body={stream_title:a.title}; if(a.cat) body.category_id=Number(a.cat.id);
    try{ await kk('/api/v2/channels/'+sl+'/stream-info','PATCH',body); }catch(er){ if(/\\((401|403)\\)/.test(er.message)){ var mine=''; try{ mine=(await kkMe()).slug; }catch(_){} throw (mine&&mine===sl)?new Error('Kick kaydetmedi. Kick hesabından çıkış yapıp tekrar giriş yap, sonra yeniden dene.'):noPerm(sl); } throw er; }
    return true; }
};
window.__penguInfo=function(id,op,a){ ops[op](a||{}).then(function(r){send({id:id,ok:true,data:r});},function(e){send({id:id,ok:false,err:String((e&&e.message)||e)});}); };
send({ready:true});
})(); true;`;

export function InfoSheet({ C, ins, platform, setPlatform, userAgent, onClose, onWeb, channels }) {
  const ch = String((channels && channels[platform]) || '').trim().toLowerCase();
  const view = useRef(null);
  const ready = useRef(false);
  const queue = useRef([]);
  const pend = useRef({});
  const [title, setTitle] = useState('');
  const [cat, setCat] = useState(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState([]);
  const [busy, setBusy] = useState(true);
  const [msg, setMsg] = useState(null); // { t, ok }
  // 🔗 Resmi bağlantı (Kick / Twitch): bağlıysa ve kendi kanalıysa başlık / kategori platformun resmi yoluyla kaydedilir
  const [resmi, setResmi] = useState(null); // null (bakılıyor) | { bagli, ad, slug }
  const [baglan, setBaglan] = useState(''); // açık bağlantı sayfasının adresi
  const resmiOk = (r) => r && r.bagli && (!ch || ch === String(r.slug || '').toLowerCase());
  // Yazılan başlık / kategori telefonda saklanır: pencere kapanıp açılınca kaybolmasın
  const draftKey = 'penguchat:liveInfo:' + platform;
  const keep = (t, c, dirty) => AsyncStorage.setItem(draftKey, JSON.stringify({ title: t, cat: c, dirty })).catch(() => {});
  const editTitle = (t) => { setTitle(t); keep(t, cat, true); };
  const editCat = (c) => { setCat(c); keep(title, c, true); };

  const call = (op, a) =>
    new Promise((res, rej) => {
      const id = String(Date.now()) + Math.random().toString(36).slice(2, 7);
      pend.current[id] = { res, rej };
      const run = () => view.current?.injectJavaScript(`window.__penguInfo && window.__penguInfo(${JSON.stringify(id)}, ${JSON.stringify(op)}, ${JSON.stringify(a || {})}); true;`);
      if (ready.current) run();
      else queue.current.push(run);
      setTimeout(() => {
        if (pend.current[id]) {
          delete pend.current[id];
          rej(new Error('Cevap gelmedi, internetini kontrol et'));
        }
      }, 15000);
    });
  const errText = (e) =>
    e.message === 'login' ? `${LABEL[platform]}'e giriş yapılmamış. Önce chat ekranında ${LABEL[platform]} hesabına giriş yap.` : e.message;

  // Platform değişince sayfa baştan yüklenir, mevcut başlık / kategori okunur
  useEffect(() => {
    ready.current = false;
    queue.current = [];
    setTitle('');
    setCat(null);
    setQ('');
    setHits([]);
    setMsg(null);
    setBusy(true);
    const draft = AsyncStorage.getItem(draftKey).then((v) => (v ? JSON.parse(v) : null)).catch(() => null);
    setResmi(null);
    (async () => {
      const r = await KR.durum(platform);
      setResmi(r);
      if (resmiOk(r)) {
        try { return await KR.bilgi(platform); } catch (e) { if (KR.baglantiYok(e)) { setResmi({ bagli: false }); return {}; } throw e; }
      }
      // Başkasının kanalı (editör olarak): resmi yol sadece kendi kanalına izin veriyor, o zaman sitenin yolu
      if (r && r.bagli) return call('get', { ch });
      return {}; // bağlı değil: önce resmi bağlanmalı (taslak gösterilir)
    })()
      .then(async (d) => {
        const dr = await draft;
        // Kaydedilmemiş yazı varsa o gelir; yoksa platformdaki, o da boşsa son kaydedilen
        if (dr && dr.dirty) { setTitle(dr.title || ''); setCat(dr.cat || null); return; }
        setTitle(d.title || (dr && dr.title) || '');
        setCat(d.cat || (dr && dr.cat) || null);
      })
      .catch(async (e) => {
        const dr = await draft;
        if (dr) { setTitle(dr.title || ''); setCat(dr.cat || null); }
        setMsg({ t: errText(e), ok: false });
      })
      .finally(() => setBusy(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platform]);

  // Kategori arama (yazmayı bırakınca)
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) return setHits([]);
    const t = setTimeout(() => {
      (resmi && resmi.bagli && !resmiOk(resmi) ? call('search', { q: text }) : KR.ara(platform, text)).then(setHits).catch(() => setHits([]));
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, platform, resmi]);

  // 🔗 Resmi bağlantı sayfasını aç (Kick / Twitch girişi + izin)
  const startConnect = async () => {
    try { setBaglan(KR.baglanUrl(platform, await KR.cihaz(true))); }
    catch (e) { setMsg({ t: String(e.message || e), ok: false }); }
  };
  const save = async () => {
    if (!title.trim()) return setMsg({ t: 'Başlığı yaz.', ok: false });
    setBusy(true);
    setMsg(null);
    try {
      if (!resmi || !resmi.bagli) {
        // Bağlı değil: yazılanlar saklanır, bağlantı sayfası açılır; bağlanınca tekrar Kaydet'e basılır
        keep(title.trim(), cat, true);
        setMsg({ t: `Bir kere ${LABEL[platform]}'e bağlan, sonra tekrar Kaydet'e bas.`, ok: false });
        startConnect();
        return;
      }
      if (resmiOk(resmi)) {
        try { await KR.kaydet(platform, title.trim(), cat); }
        catch (e) {
          if (KR.baglantiYok(e)) { setResmi({ bagli: false }); throw new Error(`${LABEL[platform]} bağlantısı düştü. "🔗 Resmi bağlan" ile tekrar bağlan.`); }
          throw e;
        }
      } else await call('save', { title: title.trim(), cat, ch }); // editör: başkasının kanalı
      keep(title.trim(), cat, false);
      setMsg({ t: `✓ ${LABEL[platform]}'te kaydedildi`, ok: true });
    } catch (e) {
      setMsg({ t: errText(e), ok: false });
    } finally {
      setBusy(false);
    }
  };

  const color = platform === 'twitch' ? '#9146ff' : '#16a34a';
  const input = { backgroundColor: C.input, borderWidth: 1, borderColor: C.border, borderRadius: 8, color: C.text, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15 };
  return (
    <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,.7)', justifyContent: 'center', padding: 14, paddingTop: ins.top + 14, paddingBottom: ins.bottom + 14, paddingLeft: ins.left + 14, paddingRight: ins.right + 14 }}>
      <WebView
        key={platform}
        ref={view}
        source={{ uri: INFO_URL[platform] }}
        style={TINY_WV}
          containerStyle={TINY_WV} // görünmez sayfa yer kaplamasın (sarmalayıcısı da)
        userAgent={userAgent}
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        domStorageEnabled
        javaScriptEnabled
        injectedJavaScript={INFO_JS}
        onLoadEnd={() => view.current?.injectJavaScript(INFO_JS)} // yedek: düz metin sayfasında betik çalışmadıysa
        onMessage={(e) => {
          let m;
          try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
          if (m.ready) {
            ready.current = true;
            queue.current.splice(0).forEach((f) => f());
            return;
          }
          const p = pend.current[m.id];
          if (!p) return;
          delete pend.current[m.id];
          m.ok ? p.res(m.data) : p.rej(new Error(m.err || 'hata'));
        }}
      />
      <ScrollView contentContainerStyle={{ backgroundColor: C.panel, borderRadius: 12, borderWidth: 1, borderColor: C.border, padding: 14, gap: 8 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ color: C.text, fontSize: 16, fontWeight: '700', flex: 1 }}>✏️ Başlık / Kategori</Text>
          {['twitch', 'kick'].map((p) => (
            <Pressable key={p} onPress={() => setPlatform(p)} style={{ paddingHorizontal: 12, height: 32, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: platform === p ? (p === 'twitch' ? '#9146ff' : '#16a34a') : C.border, backgroundColor: platform === p ? (p === 'twitch' ? '#9146ff' : '#16a34a') : C.input }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Logo k={p} /><Text style={{ color: platform === p ? '#fff' : C.text, fontWeight: '700' }}>{LABEL[p]}</Text></View>
            </Pressable>
          ))}
        </View>

        {!!ch && <Text style={{ color: C.muted, fontSize: 12 }}>Kanal: {ch}</Text>}
        {!!resmi && (resmi.bagli ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text style={{ color: '#22c55e', fontSize: 12, fontWeight: '700', flexShrink: 1 }}>✅ Resmi {LABEL[platform]} bağlantısı: {resmi.ad || resmi.slug}{resmiOk(resmi) ? '' : ' (bu kanal senin değil: eski yol kullanılır)'}</Text>
            <Pressable onPress={() => Alert.alert('Bağlantıyı kaldır', `Resmi ${LABEL[platform]} bağlantısı kaldırılsın mı? Başlık yine eski yolla kaydedilir.`, [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Kaldır', style: 'destructive', onPress: () => KR.cikis(platform).then(() => setResmi({ bagli: false })) }])} hitSlop={8}>
              <Text style={{ color: C.muted, fontSize: 12, textDecorationLine: 'underline' }}>Kaldır</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            onPress={startConnect}
            style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: color, alignSelf: 'flex-start' }}
          >
            <Text style={{ color: '#fff', fontWeight: '700' }}>🔗 {LABEL[platform]}'e resmi bağlan (önerilen)</Text>
            <Text style={{ color: '#f1f5f9', fontSize: 11 }}>{LABEL[platform]} güncellense de başlık kaydetme bozulmaz</Text>
          </Pressable>
        ))}
        <Text style={{ color: C.muted, fontSize: 13 }}>Başlık</Text>
        <TextInput style={input} value={title} onChangeText={editTitle} placeholder="Yayın başlığı" placeholderTextColor={C.muted} maxLength={140} editable={!busy} />

        <Text style={{ color: C.muted, fontSize: 13 }}>Kategori</Text>
        {cat ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: C.text, fontSize: 15, fontWeight: '700', flex: 1 }}>🎮 {cat.name}</Text>
            <Pressable onPress={() => editCat(null)} hitSlop={8} style={{ paddingHorizontal: 10, height: 30, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: C.border }}>
              <Text style={{ color: C.text }}>Değiştir</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <TextInput style={input} value={q} onChangeText={setQ} placeholder="Kategori ara (örn: Just Chatting)" placeholderTextColor={C.muted} autoCorrect={false} />
            {hits.map((h) => (
              <Pressable key={String(h.id)} onPress={() => { editCat(h); setQ(''); setHits([]); }} style={{ paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, backgroundColor: C.input }}>
                <Text style={{ color: C.text }}>🎮 {h.name}</Text>
              </Pressable>
            ))}
          </>
        )}

        {!!msg && <Text style={{ color: msg.ok ? '#16a34a' : '#dc2626' }}>{msg.t}</Text>}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
          <Pressable onPress={onClose} style={{ flex: 1, height: 42, borderRadius: 10, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: C.border }}>
            <Text style={{ color: C.text, fontWeight: '700' }}>Kapat</Text>
          </Pressable>
          <Pressable onPress={save} disabled={busy} style={{ flex: 2, height: 42, borderRadius: 10, justifyContent: 'center', alignItems: 'center', backgroundColor: color, opacity: busy ? 0.6 : 1 }}>
            <Text style={{ color: '#fff', fontWeight: '700' }}>{busy ? 'Bekle…' : resmi && !resmi.bagli ? `🔗 Önce ${LABEL[platform]}'e bağlan` : `${LABEL[platform]}'te kaydet`}</Text>
          </Pressable>
        </View>
        {!!onWeb && (
          <Pressable onPress={onWeb} hitSlop={8} style={{ alignSelf: 'center', paddingVertical: 6 }}>
            <Text style={{ color: C.muted, fontSize: 12, textDecorationLine: 'underline' }}>Olmazsa: 🌐 sitenin kendi sayfasından düzenle</Text>
          </Pressable>
        )}
      </ScrollView>
      {/* 🔗 Resmi bağlantı sayfası: Kick / Twitch girişi + izin → "bağlandı" sayfası gelince kendiliğinden kapanır */}
      {!!baglan && (
        <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: C.panel, paddingTop: ins.top, paddingBottom: ins.bottom, paddingLeft: ins.left, paddingRight: ins.right }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', padding: 8, gap: 8, borderBottomWidth: 1, borderBottomColor: C.border }}>
            <Logo k={platform} />
            <Text style={{ color: C.text, fontWeight: '700', flex: 1 }}>{LABEL[platform]}'e resmi bağlan</Text>
            <Pressable onPress={() => setBaglan('')} hitSlop={10} style={{ paddingHorizontal: 12, height: 32, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: C.border }}>
              <Text style={{ color: C.text, fontWeight: '700' }}>Kapat</Text>
            </Pressable>
          </View>
          <WebView
            source={{ uri: baglan }}
            style={{ flex: 1 }}
            userAgent={userAgent}
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            domStorageEnabled
            javaScriptEnabled
            onNavigationStateChange={(n) => {
              if (!String(n.url || '').startsWith(KR.TAMAM(platform))) return;
              setTimeout(() => setBaglan(''), 1200);
              KR.durum(platform).then((r) => {
                setResmi(r);
                if (r.bagli) setMsg({ t: `✓ ${LABEL[platform]} hesabın resmi olarak bağlandı` + (r.ad ? ': ' + r.ad : ''), ok: true });
              });
            }}
          />
        </View>
      )}
    </View>
  );
}

// 🖼️ Sürüklenebilir kutu (bir ekran öğesinin yayındaki yeri)
function DragBox({ o, rect, hp, selected, onSelect, onMove }) {
  const cb = useRef(null);
  cb.current = { o, rect, hp, onSelect, onMove };
  const start = useRef({ x: 0, y: 0 });
  const pr = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        const c = cb.current;
        start.current = { x: c.o.x, y: c.o.y };
        c.onSelect(c.o.id);
      },
      onPanResponderMove: (_, g) => {
        const c = cb.current;
        if (!c.rect.w || !c.rect.h) return;
        c.onMove(c.o.id, {
          x: clamp(start.current.x + (g.dx / c.rect.w) * 100, 0, 100 - c.o.w),
          y: clamp(start.current.y + (g.dy / c.rect.h) * 100, 0, 100 - c.hp),
        });
      },
    })
  ).current;
  return (
    <View
      {...pr.panHandlers}
      style={{
        position: 'absolute',
        left: rect.x + (o.x / 100) * rect.w,
        top: rect.y + (o.y / 100) * rect.h,
        width: (o.w / 100) * rect.w,
        height: (hp / 100) * rect.h,
        borderWidth: 2,
        borderStyle: 'dashed',
        borderColor: selected ? '#fbbf24' : 'rgba(255,255,255,.85)',
        backgroundColor: selected ? 'rgba(251,191,36,.12)' : 'rgba(255,255,255,.05)',
        alignItems: 'center',
        justifyContent: 'flex-end',
      }}
    >
      {o.type === 'alert' && <Text pointerEvents="none" style={{ color: '#fff', fontWeight: '700', fontSize: 12, backgroundColor: 'rgba(0,0,0,.55)', paddingHorizontal: 6, borderRadius: 4, marginBottom: 2 }}>🔔 Alert burada çıkar</Text>}
    </View>
  );
}

function Field({ C, value, onChange, placeholder, secure }) {
  return (
    <TextInput
      value={value}
      onChangeText={onChange}
      placeholder={placeholder}
      placeholderTextColor={C.ph}
      secureTextEntry={!!secure}
      autoCapitalize="none"
      autoCorrect={false}
      style={{ height: 42, borderRadius: 8, borderWidth: 1, borderColor: C.border, backgroundColor: C.input, color: C.text, paddingHorizontal: 10 }}
    />
  );
}

function Toggle({ C, on, label, logo, onPress }) {
  return (
    <Pressable onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
      <View style={{ width: 22, height: 22, borderRadius: 5, borderWidth: 2, borderColor: on ? '#9146ff' : C.border, backgroundColor: on ? '#9146ff' : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        {on && <Text style={{ color: '#fff', fontSize: 13, fontWeight: '700' }}>✓</Text>}
      </View>
      {!!logo && <Logo k={logo} size={20} />}
      <Text style={{ color: C.text, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}
