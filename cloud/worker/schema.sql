-- PenguLive sunucusu (Cloudflare D1 / SQLite). Tekrar çalıştırılabilir (IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  message TEXT NOT NULL,
  contact TEXT,
  platform TEXT,
  app_version TEXT,
  status TEXT NOT NULL DEFAULT 'bekliyor',
  admin_note TEXT,
  token TEXT
);
CREATE INDEX IF NOT EXISTS reports_token ON reports(token);

CREATE TABLE IF NOT EXISTS report_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  report_id INTEGER,
  contact TEXT,
  message TEXT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS mod_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  client TEXT,
  platform TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  secs INTEGER,
  ok INTEGER NOT NULL DEFAULT 1,
  source TEXT,
  mod_twitch TEXT,
  mod_kick TEXT
);
CREATE INDEX IF NOT EXISTS mod_log_target ON mod_log(target);

CREATE TABLE IF NOT EXISTS roles (
  platform TEXT NOT NULL,
  username TEXT NOT NULL,
  can_modlog INTEGER NOT NULL DEFAULT 0,
  can_reports INTEGER NOT NULL DEFAULT 0,
  can_stats INTEGER NOT NULL DEFAULT 0,
  can_stream INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (platform, username)
);

CREATE TABLE IF NOT EXISTS errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  client TEXT,
  platform TEXT,
  version TEXT,
  account TEXT,
  kind TEXT,
  detail TEXT
);

CREATE TABLE IF NOT EXISTS app_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  announcement TEXT NOT NULL DEFAULT '',
  announcement_at TEXT,
  maintenance INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  eta TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO app_config (id) VALUES (1);

CREATE TABLE IF NOT EXISTS pro_users (
  platform TEXT NOT NULL,
  username TEXT NOT NULL,
  until TEXT,
  note TEXT,
  source TEXT NOT NULL DEFAULT 'elle',
  added_at TEXT NOT NULL,
  PRIMARY KEY (platform, username)
);
CREATE TABLE IF NOT EXISTS pro_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  open INTEGER NOT NULL DEFAULT 1
);
INSERT OR IGNORE INTO pro_config (id, open) VALUES (1, 1);

-- Kötüye kullanım sınırı (dakikalık sayaç)
CREATE TABLE IF NOT EXISTS hits (
  k TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  until INTEGER NOT NULL
);

-- 🌐 Site (pengulive.com): bakım modu ve yayıncı vitrini (kontrol panelinden yönetilir)
CREATE TABLE IF NOT EXISTS site_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  maintenance INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO site_config (id) VALUES (1);
CREATE TABLE IF NOT EXISTS site_streamers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ad TEXT NOT NULL,
  isim TEXT NOT NULL DEFAULT '',
  twitch TEXT NOT NULL DEFAULT '',
  kick TEXT NOT NULL DEFAULT '',
  foto TEXT NOT NULL DEFAULT '',
  foto_elle INTEGER NOT NULL DEFAULT 0,
  sira INTEGER NOT NULL DEFAULT 0,
  aktif INTEGER NOT NULL DEFAULT 1
);
INSERT INTO site_streamers (ad, twitch, kick, sira)
  SELECT 'feyzask', 'feyzask', 'feyzaskk', 1 WHERE NOT EXISTS (SELECT 1 FROM site_streamers);
UPDATE site_streamers SET foto = 'https://static-cdn.jtvnw.net/jtv_user_pictures/9fb72780-7604-414a-af1b-9c41dadd98cd-profile_image-600x600.png'
  WHERE twitch = 'feyzask' AND foto = '';

-- 🖼️ Ana sayfa görselleri (kontrol panelinden değiştirilir; boşsa sitenin kendi görseli kullanılır)
CREATE TABLE IF NOT EXISTS site_images (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 📊 Site istatistikleri: sadece günlük sayılar (kim olduğu, IP, çerez yok)
CREATE TABLE IF NOT EXISTS site_stats (
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind)
);

-- ⚙️ Site ayarları (anahtar → değer): mağaza durumu, canlı yayın önbelleği
CREATE TABLE IF NOT EXISTS site_kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

-- 🆕 Yenilikler (kontrol panelinden yazılır)
CREATE TABLE IF NOT EXISTS site_news (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  surum TEXT NOT NULL DEFAULT '',
  baslik TEXT NOT NULL,
  metin TEXT NOT NULL DEFAULT '',
  gizli INTEGER NOT NULL DEFAULT 0
);
INSERT INTO site_news (at, surum, baslik, metin)
  SELECT '2026-12-10', '1.0.1', 'iPhone ve Android mağaza sürümleri', 'PenguLive App Store ve Google Play''e gönderildi. Uygulama içinden güncelleme geldiğinde üstte turuncu bir bant çıkar, "Güncelle"ye basınca mağaza açılır.
Yayın ekranında başlık ve kategori artık açık olan kanaldan okunuyor.
Eski Kick mesajlarının yayın ekranına tekrar düşmesi düzeltildi.'
  WHERE NOT EXISTS (SELECT 1 FROM site_news);

-- ✉️ Siteden gelen mesajlar (iletişim formu)
CREATE TABLE IF NOT EXISTS site_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  ad TEXT NOT NULL DEFAULT '',
  iletisim TEXT NOT NULL DEFAULT '',
  konu TEXT NOT NULL DEFAULT '',
  mesaj TEXT NOT NULL,
  okundu INTEGER NOT NULL DEFAULT 0
);

-- ↩️ Panelden gönderilen cevaplar (pengulive.destek@gmail.com adresinden mail olarak gider)
CREATE TABLE IF NOT EXISTS site_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  msg_id INTEGER NOT NULL,
  at TEXT NOT NULL,
  metin TEXT NOT NULL
);

-- 🎬 Tanıtım videosu dosyası: parçaların kaydı (videonun kendisi Cloudflare KV'de, 5 MB'lık parçalar halinde)
CREATE TABLE IF NOT EXISTS site_video_parts (
  vid TEXT NOT NULL,
  i INTEGER NOT NULL,
  len INTEGER NOT NULL,
  PRIMARY KEY (vid, i)
);

-- ❓ Sık sorulanlar (kontrol panelinden düzenlenir; _en alanları İngilizce sürüm için)
CREATE TABLE IF NOT EXISTS site_faq (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sira INTEGER NOT NULL DEFAULT 0,
  soru TEXT NOT NULL,
  cevap TEXT NOT NULL,
  soru_en TEXT NOT NULL DEFAULT '',
  cevap_en TEXT NOT NULL DEFAULT '',
  gizli INTEGER NOT NULL DEFAULT 0
);
INSERT INTO site_faq (sira, soru, cevap, soru_en, cevap_en)
  SELECT * FROM (VALUES
  (1, 'Ücretli mi?', 'PenguLive''ı indirmek ücretsiz ve uygulamada reklam yok.', 'Is it paid?', 'Downloading PenguLive is free and there are no ads in the app.'),
  (2, 'Şifremi uygulama görüyor mu?', 'Hayır. Girişi Twitch ve Kick''in kendi sayfalarında yaparsın; şifren PenguLive''a hiç gelmez.', 'Can the app see my password?', 'No. You sign in on Twitch''s and Kick''s own pages; your password never reaches PenguLive.'),
  (3, 'Hesap açmam gerekiyor mu?', 'Hayır. Sadece izlemek için giriş bile gerekmez. Mesaj yazmak ve modlamak için Twitch / Kick hesabınla girersin.', 'Do I need to create an account?', 'No. You don''t even need to sign in just to watch. To chat and moderate, you sign in with your Twitch / Kick account.'),
  (4, 'Mod değilim, işime yarar mı?', 'Evet. İki sohbeti aynı anda takip etmek ve telefondan yayın açmak için. Mod araçları sadece mod hesaplarında çıkar.', 'I''m not a moderator. Is it useful for me?', 'Yes. Follow both chats at once and go live from your phone. Mod tools only appear on moderator accounts.'),
  (5, 'Twitch ya da Kick''in resmi uygulaması mı?', 'Hayır, PenguLive bağımsız bir uygulamadır; Twitch ve Kick''in kendi sayfalarını kullanır.', 'Is it an official Twitch or Kick app?', 'No, PenguLive is an independent app; it uses Twitch''s and Kick''s own pages.'),
  (6, 'Bir sorun buldum, ne yapayım?', 'Uygulamadaki 🐞 Sorun bildir tuşundan yaz; durumunu "Bildirdiklerim"den takip edebilirsin. Ya da https://pengulive.com/iletisim/ sayfasından bize yaz.', 'I found a problem. What should I do?', 'Use the 🐞 Report a problem button in the app; you can follow its status under "My reports". Or write to us at https://pengulive.com/iletisim/')
  ) WHERE NOT EXISTS (SELECT 1 FROM site_faq);
UPDATE site_faq SET cevap = 'PenguLive''ı indirmek ücretsiz ve uygulamada reklam yok.', cevap_en = 'Downloading PenguLive is free and there are no ads in the app.'
  WHERE cevap = 'Hayır, PenguLive tamamen ücretsiz ve reklam yok.';

-- 🤝 Yayıncı iş birliği: yayıncılar (davet edilen ya da başvuran), gönderilen mailler ve mail şablonları
CREATE TABLE IF NOT EXISTS collab (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  ad TEXT NOT NULL,
  twitch TEXT NOT NULL DEFAULT '',
  kick TEXT NOT NULL DEFAULT '',
  mail TEXT NOT NULL,
  durum TEXT NOT NULL DEFAULT 'yeni',
  kaynak TEXT NOT NULL DEFAULT 'davet',
  mesaj TEXT NOT NULL DEFAULT '',
  notu TEXT NOT NULL DEFAULT '',
  son_mail TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS collab_mails (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collab_id INTEGER NOT NULL,
  at TEXT NOT NULL,
  sablon TEXT NOT NULL DEFAULT '',
  konu TEXT NOT NULL,
  metin TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mail_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sira INTEGER NOT NULL DEFAULT 0,
  ad TEXT NOT NULL,
  konu TEXT NOT NULL,
  metin TEXT NOT NULL
);
INSERT INTO mail_templates (sira, ad, konu, metin)
  SELECT * FROM (VALUES
  (1, 'Davet: iş birliği teklifi', 'PenguLive x {kanal} iş birliği', 'Merhaba {ad},

Yayınlarını takip ediyoruz ve PenguLive olarak seninle iş birliği yapmak istiyoruz.

PenguLive, Twitch ve Kick sohbetini tek ekranda toplayan, tek dokunuşla mod araçları ve telefondan yayın sunan bir uygulama.

İş birliği yaparsak:
- pengulive.com''daki yayıncı vitrinimizde yer alırsın
- Sana özel bir QR kartı tasarlarsın, kaç kişinin senin QR''ınla geldiğini ayda bir rapor olarak gönderiyoruz
- Yeni özellikleri herkesten önce denersin, önerilerin önceliklidir

{ek_not}

İlgilenirsen bu maile cevap yazman yeterli. Uygun bir zamanda kısaca konuşalım.

Sevgiler,
{imza}'),
  (2, 'Takip: hatırlatma', 'PenguLive iş birliği hakkında', 'Merhaba {ad},

Birkaç gün önce PenguLive iş birliği için sana yazmıştık. Gözünden kaçmış olabilir diye tekrar yazıyorum.

Kısaca: vitrinde yer, sana özel QR kartı ve aylık rapor. Uygulamayı denemek istersen: pengulive.com

Uygun değilsen de sorun değil, bir cevap yazarsan bir daha rahatsız etmeyiz.

Sevgiler,
{imza}'),
  (3, 'Aylık rapor', '{ay} raporun: senin QR''ınla {qr_sayi} kişi geldi 🎉', 'Merhaba {ad},

{ay} ayında PenguLive için yaptıkların:
- Senin QR kodunla gelen kişi: {qr_sayi}

{ek_not}

QR kartını güncellemek ya da yeni bir tasarım yapmak istersen: pengulive.com/kit/

Desteğin için teşekkürler!
{imza}'),
  (4, 'Başvuruya cevap: kabul', 'PenguLive iş birliği başvurun kabul edildi 🎉', 'Merhaba {ad},

İş birliği başvurun için teşekkürler, seninle çalışmaktan mutluluk duyarız!

Sıradaki adımlar:
1. pengulive.com/kit/ adresinden kanal adını yazarak sana özel QR kartını oluştur
2. Kartı OBS''e ekle (sayfada adım adım anlatıyor)
3. Birkaç gün içinde vitrinimize ekliyoruz

{ek_not}

Sevgiler,
{imza}'),
  (5, 'Başvuruya cevap: şimdilik olmadı', 'PenguLive iş birliği başvurun hakkında', 'Merhaba {ad},

İş birliği başvurun için çok teşekkürler. Şu an için yeni iş birliği alamıyoruz, ama bilgilerini sakladık; yer açıldığında ilk sana yazacağız.

Bu arada PenguLive''ı kullanmaya devam edebilirsin, önerilerin her zaman başımızın üstünde.

{ek_not}

Sevgiler,
{imza}')
  ) WHERE NOT EXISTS (SELECT 1 FROM mail_templates);

-- 💡 Özellik önerileri: ziyaretçi önerir, sahibi panelden onaylayınca sitede görünür, herkes 👍 verir
CREATE TABLE IF NOT EXISTS site_ideas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  metin TEXT NOT NULL,
  durum TEXT NOT NULL DEFAULT 'bekliyor',
  oy INTEGER NOT NULL DEFAULT 0,
  cevap TEXT NOT NULL DEFAULT ''
);
-- Aynı kişi aynı öneriye iki kez oy veremesin diye: IP değil, geri çevrilemeyen tek yönlü özet tutulur
CREATE TABLE IF NOT EXISTS site_idea_votes (
  idea_id INTEGER NOT NULL,
  h TEXT NOT NULL,
  PRIMARY KEY (idea_id, h)
);

-- 📰 Rehber yazıları (panelden yazılır; pengulive.com/yazilar/<adres>)
CREATE TABLE IF NOT EXISTS site_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  baslik TEXT NOT NULL,
  ozet TEXT NOT NULL DEFAULT '',
  metin TEXT NOT NULL,
  at TEXT NOT NULL,
  guncel TEXT NOT NULL DEFAULT '',
  gizli INTEGER NOT NULL DEFAULT 1
);

-- 🔔 "Çıkınca haber ver" listesi: mail adresi onay linkine tıklanınca listeye girer; her mailde çıkma linki var
CREATE TABLE IF NOT EXISTS notify_list (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mail TEXT NOT NULL UNIQUE,
  ios INTEGER NOT NULL DEFAULT 0,
  android INTEGER NOT NULL DEFAULT 0,
  pc INTEGER NOT NULL DEFAULT 0,
  token TEXT NOT NULL,
  onay INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL,
  gitti TEXT NOT NULL DEFAULT ''
);
-- 🎮 404 oyunu skor tablosu (sadece takma ad ve skor)
CREATE TABLE IF NOT EXISTS game_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ad TEXT NOT NULL,
  skor INTEGER NOT NULL,
  at TEXT NOT NULL
);

-- SSS: "Uygulama ne kadar internet harcar?" (bir kez eklenir; panelden silinirse geri gelmez)
INSERT INTO site_faq (sira, soru, cevap, soru_en, cevap_en)
  SELECT (SELECT COALESCE(MAX(sira), 0) + 1 FROM site_faq), 'Uygulama ne kadar internet harcar?', 'Sohbet takibi ve modlama çok az harcar: saatte yaklaşık 10–50 MB (çok hızlı, bol emote''lu sohbette 100 MB''a kadar). Günde 3 saat kullanırsan ayda 2–4 GB eder.
Telefondan canlı yayın daha çok harcar: 480p saatte yaklaşık 0,7 GB, 720p 1,4 GB, 1080p 2,8 GB. Twitch ve Kick''e aynı anda yayında bu iki katına çıkar; Restream ile yayın yaparsan tek platform kadar harcar.
Mobil veriyle yayın yapacaksan Düşük (480p) kaliteyi seç; uzun yayınlar için Wi-Fi kullan. (Değerler tahminidir; telefonunun ayarlarındaki veri kullanımı bölümünden PenguLive''ın gerçek kullanımını görebilirsin.)', 'How much mobile data does the app use?', 'Following chat and moderating uses very little: about 10–50 MB per hour (up to 100 MB in very fast, emote-heavy chats). Using it 3 hours a day adds up to about 2–4 GB per month.
Going live from your phone uses more: about 0.7 GB per hour at 480p, 1.4 GB at 720p and 2.8 GB at 1080p. Streaming to Twitch and Kick at the same time doubles this; with Restream it uses as much as one platform.
If you stream on mobile data, pick Low (480p); use Wi-Fi for long streams. (These are estimates; your phone''s data usage settings show PenguLive''s real usage.)'
  WHERE NOT EXISTS (SELECT 1 FROM site_kv WHERE k = 'faq_internet');
INSERT OR IGNORE INTO site_kv (k, v) VALUES ('faq_internet', '1');

-- 🔗 Resmi hesap bağlantısı (Kick / Twitch OAuth). Anahtarlar şifreli durur, yedeğe girmez.
CREATE TABLE IF NOT EXISTS oauth_state (
  state TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  verifier TEXT NOT NULL,
  cihaz TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_link (
  cihaz TEXT NOT NULL,
  platform TEXT NOT NULL,
  uid TEXT NOT NULL DEFAULT '',
  ad TEXT NOT NULL DEFAULT '',
  slug TEXT NOT NULL DEFAULT '',
  access TEXT NOT NULL,
  refresh TEXT NOT NULL DEFAULT '',
  exp INTEGER NOT NULL DEFAULT 0,
  scope TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL,
  PRIMARY KEY (cihaz, platform)
);

-- 🎛️ Yayın kumandası: yayın telefonunun son durumu ve bekleyen komutlar (kim = platform:hesap numarası)
CREATE TABLE IF NOT EXISTS remote_state (
  kim TEXT NOT NULL,
  cihaz TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT '{}',
  at INTEGER NOT NULL,
  PRIMARY KEY (kim, cihaz)
);
CREATE TABLE IF NOT EXISTS remote_cmd (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kim TEXT NOT NULL,
  cmd TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS remote_code (
  kod TEXT PRIMARY KEY,
  yayin TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS remote_pair (
  kumanda TEXT NOT NULL,
  yayin TEXT NOT NULL,
  ad TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL,
  PRIMARY KEY (kumanda, yayin)
);
