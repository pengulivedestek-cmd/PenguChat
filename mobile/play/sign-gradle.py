# Play Store derlemesi: android/app/build.gradle içinde "release" imzasını yükleme anahtarına (upload key) çevirir.
# Anahtar yolu ve şifresi ortam değişkenlerinden gelir (UPLOAD_KS, UPLOAD_PASS); dosyada sır yok.
import re, sys
p = sys.argv[1]
s = open(p).read()
block = '''signingConfigs {
        upload {
            storeFile file(System.getenv("UPLOAD_KS"))
            storePassword System.getenv("UPLOAD_PASS")
            keyAlias "upload"
            keyPassword System.getenv("UPLOAD_PASS")
        }'''
if 'signingConfigs {' not in s:
    sys.exit('signingConfigs bulunamadı')
s = s.replace('signingConfigs {', block, 1)
m = re.search(r'release\s*\{[^}]*?signingConfig\s+signingConfigs\.debug', s, re.S)
if not m:
    sys.exit('release imza satırı bulunamadı')
seg = m.group(0).replace('signingConfigs.debug', 'signingConfigs.upload')
s = s[:m.start()] + seg + s[m.end():]
open(p, 'w').write(s)
print('release imzası: upload')
