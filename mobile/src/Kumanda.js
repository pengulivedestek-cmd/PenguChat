// 🎛️ Yayın kumandası: aynı Kick / Twitch hesabına resmi bağlı başka bir telefondaki yayını buradan yönet
// (ör. yayıncı kendi telefonundan yayın yapar, annesi kendi telefonundan chat'i okur ve yayını yönetir).
// Logo / resim göster-gizle, alert aç-kapa, test alerti, alert yazıları, mikrofon, kamera.
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import * as KR from './kickResmi';
import { ResmiBaglanView } from './ResmiBaglan';

const fmt = (s) => { s = Math.max(0, s | 0); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };

export default function Kumanda({ C, userAgent, onClose }) {
  const [d, setD] = useState(null); // sunucudan gelen durum
  const [err, setErr] = useState('');
  const [baglan, setBaglan] = useState(null); // 'twitch' | 'kick'
  // Gönderilen komut yayına yansıyana kadar ekranda hemen değişmiş görünsün (4 sn)
  const pend = useRef({});
  const [, force] = useState(0);
  const [texts, setTexts] = useState({});

  const load = async () => {
    try { setD(await KR.kumandaDurum()); setErr(''); } catch (e) { setErr(String(e.message || e)); }
  };
  useEffect(() => {
    load();
    const iv = setInterval(load, 2000);
    return () => clearInterval(iv);
  }, []);

  const send = async (cmd, key, val) => {
    if (key) { pend.current[key] = { v: val, at: Date.now() }; force((n) => n + 1); }
    try { await KR.kumandaKomut(cmd); setErr(''); } catch (e) { if (key) delete pend.current[key]; setErr(String(e.message || e)); force((n) => n + 1); }
  };
  const val = (key, real) => { const p = pend.current[key]; return p && Date.now() - p.at < 4000 ? p.v : real; };

  const st = d && d.acik ? d.state || {} : null;
  const card = { backgroundColor: C.panel, borderRadius: 12, borderWidth: 1, borderColor: C.border, padding: 12, gap: 8 };
  const btn = (bg) => ({ paddingHorizontal: 12, height: 36, borderRadius: 8, justifyContent: 'center', alignItems: 'center', backgroundColor: bg });
  const sw = (on) => ({ paddingHorizontal: 12, height: 32, borderRadius: 16, justifyContent: 'center', backgroundColor: on ? '#16a34a' : 'rgba(127,127,127,.35)' });
  const t = { color: C.text };

  if (baglan)
    return <ResmiBaglanView C={C} platform={baglan} userAgent={userAgent} onClose={() => setBaglan(null)} onDone={() => { setBaglan(null); load(); }} />;

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, gap: 8, borderBottomWidth: 1, borderBottomColor: C.border }}>
        <Text style={{ color: C.text, fontSize: 18, fontWeight: '800', flex: 1 }}>🎛️ Yayın kumandası</Text>
        <Pressable onPress={onClose} hitSlop={10} style={btn(C.input)}><Text style={{ ...t, fontWeight: '700' }}>Kapat</Text></Pressable>
      </View>
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12 }} keyboardShouldPersistTaps="handled">
        {!d ? (
          <Text style={{ color: C.muted }}>Bakılıyor…</Text>
        ) : !d.bagli ? (
          <View style={card}>
            <Text style={{ ...t, fontWeight: '700' }}>Önce yayın yapılan hesaba resmi bağlan</Text>
            <Text style={{ color: C.muted, fontSize: 13 }}>Kumanda, yayın yapan telefonla aynı Kick ya da Twitch hesabına resmi bağlı telefonlarda çalışır. Başka hesaplar yayına karışamaz.</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pressable onPress={() => setBaglan('twitch')} style={btn('#9146ff')}><Text style={{ color: '#fff', fontWeight: '700' }}>🔗 Twitch'e bağlan</Text></Pressable>
              <Pressable onPress={() => setBaglan('kick')} style={btn('#16a34a')}><Text style={{ color: '#fff', fontWeight: '700' }}>🔗 Kick'e bağlan</Text></Pressable>
            </View>
          </View>
        ) : !st ? (
          <View style={card}>
            <Text style={{ ...t, fontWeight: '700' }}>Yayın telefonu bulunamadı</Text>
            <Text style={{ color: C.muted, fontSize: 13 }}>Yayın yapacak telefonda PenguLive'da 📡 Yayın ekranını aç. O telefonun da aynı hesaba resmi bağlı olması gerekiyor (👤 Hesabım → 🔗 Resmi bağlan). Açılınca burası kendiliğinden dolar.</Text>
          </View>
        ) : (
          <>
            {/* Durum */}
            <View style={card}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Text style={{ color: '#fff', fontWeight: '800', backgroundColor: st.canli ? '#dc2626' : 'rgba(0,0,0,.5)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, overflow: 'hidden' }}>
                  {st.canli ? `● CANLI ${fmt(st.bas ? (Date.now() - st.bas) / 1000 : 0)}` : st.basladi ? 'Bağlanıyor…' : 'Yayında değil'}
                </Text>
                {st.canli && <Text style={t}>📶 {st.kbps || '—'} kbps</Text>}
                {st.izleyici && (st.izleyici.twitch != null || st.izleyici.kick != null) && (
                  <Text style={t}>👁 {[st.izleyici.twitch != null && 'Twitch ' + st.izleyici.twitch, st.izleyici.kick != null && 'Kick ' + st.izleyici.kick].filter(Boolean).join(' · ')}</Text>
                )}
              </View>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Pressable onPress={() => send({ t: 'mic', on: !val('mic', st.mic) }, 'mic', !val('mic', st.mic))} style={btn(val('mic', st.mic) ? '#16a34a' : '#dc2626')}>
                  <Text style={{ color: '#fff', fontWeight: '700' }}>{val('mic', st.mic) ? '🎤 Mikrofon açık' : '🔇 Mikrofon kapalı'}</Text>
                </Pressable>
                <Pressable onPress={() => send({ t: 'cam' })} style={btn(C.input)}><Text style={{ ...t, fontWeight: '700' }}>🔄 Kamerayı çevir</Text></Pressable>
                {st.cam != null && (
                  <Pressable onPress={() => send({ t: 'ov', id: 'cam', on: !val('ov:cam', st.cam) }, 'ov:cam', !val('ov:cam', st.cam))} style={btn(val('ov:cam', st.cam) ? '#0e8f8a' : C.input)}>
                    <Text style={{ color: val('ov:cam', st.cam) ? '#fff' : C.text, fontWeight: '700' }}>🤳 İkinci kamera {val('ov:cam', st.cam) ? 'açık' : 'kapalı'}</Text>
                  </Pressable>
                )}
              </View>
            </View>

            {/* Ekrandakiler */}
            {!!(st.ov && st.ov.length) && (
              <View style={card}>
                <Text style={{ ...t, fontWeight: '800' }}>🖼️ Ekrandakiler</Text>
                {st.ov.map((o) => {
                  const on = val('ov:' + o.id, o.on);
                  return (
                    <View key={o.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={{ ...t, flex: 1 }} numberOfLines={1}>{o.ad}</Text>
                      <Pressable onPress={() => send({ t: 'ov', id: o.id, on: !on }, 'ov:' + o.id, !on)} style={sw(on)}>
                        <Text style={{ color: '#fff', fontWeight: '700' }}>{on ? '👁️ Görünüyor' : '🙈 Gizli'}</Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}

            {/* Alertler */}
            {!!st.alert && (
              <View style={card}>
                <Text style={{ ...t, fontWeight: '800' }}>🔔 Alertler</Text>
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                  <Pressable onPress={() => send({ t: 'alertOn', on: !val('alertOn', st.alert.on) }, 'alertOn', !val('alertOn', st.alert.on))} style={sw(val('alertOn', st.alert.on))}>
                    <Text style={{ color: '#fff', fontWeight: '700' }}>{val('alertOn', st.alert.on) ? 'Alertler açık' : 'Alertler kapalı'}</Text>
                  </Pressable>
                  <Pressable onPress={() => send({ t: 'sound', on: !val('ses', st.alert.ses) }, 'ses', !val('ses', st.alert.ses))} style={sw(val('ses', st.alert.ses))}>
                    <Text style={{ color: '#fff', fontWeight: '700' }}>{val('ses', st.alert.ses) ? '🔊 Ses açık' : '🔇 Ses kapalı'}</Text>
                  </Pressable>
                </View>
                {(st.alert.tur || []).map((a) => {
                  const off = val('off:' + a.k, a.off);
                  const txt = texts[a.k] ?? a.yazi;
                  return (
                    <View key={a.k} style={{ borderTopWidth: 1, borderTopColor: C.border, paddingTop: 8, gap: 6 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text style={{ ...t, fontWeight: '700', flex: 1 }}>{a.ad}</Text>
                        <Pressable onPress={() => send({ t: 'alertType', k: a.k, off: !off }, 'off:' + a.k, !off)} style={sw(!off)}>
                          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>{off ? 'Kapalı' : 'Açık'}</Text>
                        </Pressable>
                        <Pressable onPress={() => send({ t: 'test', k: a.k })} style={btn('#9146ff')}>
                          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>▶️ Test</Text>
                        </Pressable>
                      </View>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <TextInput
                          value={txt}
                          onChangeText={(v) => setTexts((x) => ({ ...x, [a.k]: v.slice(0, 100) }))}
                          style={{ flex: 1, height: 38, borderRadius: 8, borderWidth: 1, borderColor: C.border, backgroundColor: C.input, color: C.text, paddingHorizontal: 10 }}
                        />
                        {texts[a.k] != null && texts[a.k] !== a.yazi && (
                          <Pressable onPress={() => { send({ t: 'alertText', k: a.k, text: texts[a.k] }); setTimeout(() => setTexts((x) => { const n = { ...x }; delete n[a.k]; return n; }), 2500); }} style={btn('#16a34a')}>
                            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>Kaydet</Text>
                          </Pressable>
                        )}
                      </View>
                    </View>
                  );
                })}
                <Text style={{ color: C.muted, fontSize: 11 }}>{'{isim}'} yerine kişinin adı, {'{miktar}'} yerine miktar yazılır. Test alerti yayındaysa izleyicilerde de görünür.</Text>
              </View>
            )}
          </>
        )}
        {!!err && <Text style={{ color: '#dc2626' }}>{err}</Text>}
      </ScrollView>
    </View>
  );
}
