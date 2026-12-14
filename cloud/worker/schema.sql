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
