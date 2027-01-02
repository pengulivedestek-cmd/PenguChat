// 🔗 Resmi hesap bağlantısı penceresi (Kick / Twitch'in kendi giriş + izin sayfası).
// "Bağlandı" sayfası gelince kendiliğinden kapanır ve yeni durumu bildirir. Hesabım'da ve ilk açılıştaki
// tek seferlik "resmi bağlan" ekranında kullanılır.
import { useEffect, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import * as KR from './kickResmi';

const LABEL = { twitch: 'Twitch', kick: 'Kick' };
const LOGO = { twitch: require('../assets/logo-twitch.png'), kick: require('../assets/logo-kick.png') };

export function ResmiBaglanView({ C, platform, userAgent, onDone, onClose }) {
  const [url, setUrl] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    KR.cihaz(true).then((c) => live && setUrl(KR.baglanUrl(platform, c))).catch((e) => live && setErr(String((e && e.message) || e)));
    return () => { live = false; };
  }, [platform]);
  return (
    <View style={{ flex: 1, backgroundColor: C.panel }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 8, gap: 8, borderBottomWidth: 1, borderBottomColor: C.border }}>
        <Image source={LOGO[platform]} style={{ width: 20, height: 20, borderRadius: 5 }} />
        <Text style={{ color: C.text, fontWeight: '700', flex: 1 }}>{LABEL[platform]}'e resmi bağlan</Text>
        <Pressable onPress={onClose} hitSlop={10} style={{ paddingHorizontal: 12, height: 32, borderRadius: 8, justifyContent: 'center', borderWidth: 1, borderColor: C.border }}>
          <Text style={{ color: C.text, fontWeight: '700' }}>Kapat</Text>
        </Pressable>
      </View>
      {err ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 }}><Text style={{ color: '#dc2626', textAlign: 'center' }}>{err}</Text></View>
      ) : url ? (
        <WebView
          source={{ uri: url }}
          style={{ flex: 1 }}
          userAgent={userAgent}
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          domStorageEnabled
          javaScriptEnabled
          onNavigationStateChange={(n) => {
            if (!String(n.url || '').startsWith(KR.TAMAM(platform))) return;
            KR.durum(platform).then((d) => setTimeout(() => onDone && onDone(d), 1000));
          }}
        />
      ) : null}
    </View>
  );
}

// Bağlı mı bakılır (ikisi birden)
export function useResmi(deps = []) {
  const [st, setSt] = useState({ twitch: null, kick: null });
  const refresh = () => Promise.all([KR.durum('twitch'), KR.durum('kick')]).then(([t, k]) => setSt({ twitch: t, kick: k })).catch(() => {});
  useEffect(() => { refresh(); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return [st, refresh, setSt];
}
