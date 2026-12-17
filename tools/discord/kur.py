"""PenguLive Discord kurulumu. Token GitHub secret DISCORD_BOT_TOKEN ile gelir, ekrana yazilmaz.
Kullanim: python3 kur.py plan   -> sadece ne yapacagini yazar
          python3 kur.py kur    -> eski kanal/rolleri siler, yenisini kurar
"""
import json, sys, time, base64, urllib.request, urllib.error
API='https://discord.com/api/v10'
import os
HDR={'Authorization':'Bot '+os.environ['DISCORD_BOT_TOKEN'],'Content-Type':'application/json','User-Agent':'DiscordBot (setup-script, 1.0)'}
ICON=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','mobile','assets','icon.png')

def req(m,path,body=None,reason='PenguLive kurulum'):
    data=json.dumps(body).encode() if body is not None else None
    for _ in range(8):
        r=urllib.request.Request(API+path,data=data,method=m,headers={**HDR,'X-Audit-Log-Reason':urllib.request.quote(reason)})
        try:
            with urllib.request.urlopen(r,timeout=30) as f:
                t=f.read(); return json.loads(t) if t else None
        except urllib.error.HTTPError as e:
            t=e.read().decode()
            if e.code==429:
                time.sleep(json.loads(t).get('retry_after',1)+0.2); continue
            raise RuntimeError(f'{m} {path} -> {e.code} {t[:300]}')
    raise RuntimeError('rate limit')

B=lambda n:1<<n
VIEW,SEND,REACT,CONNECT,SEND_TH,PUB_TH,PRIV_TH=B(10),B(11),B(6),B(20),B(38),B(35),B(36)
ADMIN=B(3)
MOD=B(1)|B(2)|B(7)|B(13)|B(22)|B(23)|B(24)|B(27)|B(40)|B(34)   # at, yasakla, denetim kaydi, mesaj yonet, sustur/sagirlastir/tasi, takma ad, zaman asimi, konu yonet

ROLLER=[  # ustten alta
  dict(ad='👑 Kurucu',renk=0xFFD43B,izin=ADMIN,ayri=True),
  dict(ad='🛡️ Yetkili',renk=0xE5484D,izin=MOD,ayri=True),
  dict(ad='🎥 Yayıncı',renk=0x9146FF,izin=0,ayri=True),
  dict(ad='🧪 Test Ekibi',renk=0x2DD4BF,izin=0,ayri=False),
]

HOSGELDIN='''🐧 **PenguLive topluluğuna hoş geldin!**

Twitch ve Kick sohbetini tek ekranda gör, modluk yap, telefondan yayın aç.

📥 **İndir:** https://pengulive.com
❓ Sorun mu var? → #yardım
🐞 Hata mı buldun? → #hata-bildir
💡 Fikrin mi var? → #öneriler

Önce **#kurallar** kanalını oku!'''
KURALLAR='''📜 **PenguLive Topluluk Kuralları**

**1.** Herkese saygılı ol. Hakaret, küfür ve ayrımcılık yasak.
**2.** Spam, flood ve izinsiz reklam yasak.
**3.** Yayın linklerini sadece #yayın-paylaş kanalına at.
**4.** Kişisel bilgi (telefon, adres, şifre) paylaşma.
**5.** Yayın anahtarını ve şifreni **kimseyle** paylaşma. Yetkililer bunu asla istemez.
**6.** Hata bildirirken telefon modelini ve ne yaparken olduğunu yaz.
**7.** Yetkililerin uyarılarına uy.

Sunucuya katılarak bu kuralları kabul etmiş sayılırsın.'''
DUYURU='''📢 **Sunucu açıldı!**

PenguLive'ın resmi Discord sunucusuna hoş geldiniz. Yeni sürümler, duyurular ve destek artık burada.

📥 https://pengulive.com'''

KUFUR=['amk','aq','a.q','*orospu*','*oruspu*','*piç*','*siktir*','*sikerim*','*sikeyim*','*yarrak*','*yarak*','*amına*','*amina*','götveren*','*ibne*','*pezevenk*','*kahpe*','*gavat*','*şerefsiz*','*serefsiz*','*mal mısın*','*salak*','*gerizekalı*','*geri zekalı*','*dalyarak*','*yavşak*','*yavsak*','*puşt*','*pust*','*kancık*','*sürtük*','*fahişe*','*ananı*','*anani*','*bacını*']
# kanal: (ad, tur, mod)  tur: t=yazi s=ses ; mod: oku=sadece okuma, None=normal
YAPI=[
 ('📌 BAŞLANGIÇ',None,[('hoş-geldin','t','oku','PenguLive topluluğuna hoş geldin!'),('kurallar','t','oku','Sunucu kuralları'),('duyurular','t','oku','Önemli duyurular'),('güncellemeler','t','oku','Yeni sürüm notları')]),
 ('💬 SOHBET',None,[('genel-sohbet','t',None,'Her konuda sohbet'),('yayın-paylaş','t',None,'Yayın linklerini buraya at'),('medya','t',None,'Klip ve ekran görüntüsü')]),
 ('🛠️ DESTEK',None,[('yardım','t',None,'Uygulamayla ilgili soruların'),('hata-bildir','t',None,'Telefon modeli + ne yaparken oldu?'),('öneriler','t',None,'Yeni özellik fikirleri')]),
 ('🎥 YAYINCILAR','🎥 Yayıncı',[('yayıncı-sohbet','t',None,'Yayıncılara özel'),('iş-birliği','t',None,'İş birliği konuşmaları')]),
 ('🧪 TEST','🧪 Test Ekibi',[('beta-sürümler','t','oku','Deneme sürümleri'),('test-geri-bildirim','t',None,'Test sonuçları')]),
 ('🔊 SES',None,[('Genel Sohbet','s',None,''),('Yayın Odası','s',None,''),('AFK','s',None,'')]),
 ('🔒 YETKİLİ','🛡️ Yetkili',[('yetkili-sohbet','t',None,'Yetkililere özel'),('mod-log','t','oku','Moderasyon kayıtları')]),
]

def main(mode):
    gs=req('GET','/users/@me/guilds')
    if len(gs)!=1: sys.exit(f'Bot {len(gs)} sunucuda; tam 1 olmali: '+', '.join(g["name"] for g in gs))
    g=gs[0]; gid=g['id']; print('Sunucu:',g['name'])
    me=req('GET','/users/@me'); chans=req('GET',f'/guilds/{gid}/channels'); roles=req('GET',f'/guilds/{gid}/roles')
    guild=req('GET',f'/guilds/{gid}')
    mem=req('GET',f'/guilds/{gid}/members/{me["id"]}')
    rpos={r['id']:r['position'] for r in roles}; top=max([rpos[r] for r in mem['roles']] or [0])
    sil_r=[r for r in roles if r['id']!=gid and not r.get('managed') and r['position']<top]
    kal_r=[r for r in roles if r['id']!=gid and r not in sil_r]
    print(f'Silinecek kanal: {len(chans)}  | silinecek rol: {len(sil_r)}  | dokunulmayan rol: {[r["name"] for r in kal_r]}')
    if mode!='kur': return
    # topluluk ozelligi acikken kurallar/guncelleme kanali silinemez -> once bosalt
    if 'COMMUNITY' in guild.get('features',[]):
        print('Topluluk acik: kurallar kanallari yenisiyle degistirilecek')
    keep=set()
    for c in chans:
        try: req('DELETE',f'/channels/{c["id"]}')
        except RuntimeError as e: keep.add(c['id']); print('  silinemedi:',c['name'],str(e)[:120])
    for r in sil_r:
        try: req('DELETE',f'/guilds/{gid}/roles/{r["id"]}')
        except RuntimeError as e: print('  rol silinemedi:',r['name'],str(e)[:120])
    # roller (alttan uste olustur, sonra sirala)
    ids={}
    for r in reversed(ROLLER):
        x=req('POST',f'/guilds/{gid}/roles',{'name':r['ad'],'color':r['renk'],'permissions':str(r['izin']),'hoist':r['ayri'],'mentionable':True})
        ids[r['ad']]=x['id']; print('rol:',r['ad'])
    roles=req('GET',f'/guilds/{gid}/roles'); rpos={r['id']:r['position'] for r in roles}
    mem=req('GET',f'/guilds/{gid}/members/{me["id"]}'); top=max([rpos[r] for r in mem['roles']] or [0])
    req('PATCH',f'/guilds/{gid}/roles',[{'id':ids[r['ad']],'position':max(1,top-1-i)} for i,r in enumerate(ROLLER)])
    try: req('PUT',f'/guilds/{gid}/members/{guild["owner_id"]}/roles/{ids["👑 Kurucu"]}')
    except RuntimeError as e: print('  kurucu rolu verilemedi:',str(e)[:120])
    made={}
    pos=0
    for kat,gizli_rol,kanallar in YAPI:
        ow=[]
        if gizli_rol:
            ow=[{'id':gid,'type':0,'allow':'0','deny':str(VIEW|CONNECT)},{'id':ids[gizli_rol],'type':0,'allow':str(VIEW|CONNECT),'deny':'0'}]
            if gizli_rol!='🛡️ Yetkili': ow.append({'id':ids['🛡️ Yetkili'],'type':0,'allow':str(VIEW|CONNECT),'deny':'0'})
        k=req('POST',f'/guilds/{gid}/channels',{'name':kat,'type':4,'permission_overwrites':ow,'position':pos}); pos+=1
        for ad,tur,mod,konu in kanallar:
            cow=[dict(o) for o in ow]
            if mod=='oku':
                base=next((o for o in cow if o['id']==gid),None)
                if base: base['deny']=str(int(base['deny'])|SEND|SEND_TH|PUB_TH|PRIV_TH)
                else: cow.append({'id':gid,'type':0,'allow':'0','deny':str(SEND|SEND_TH|PUB_TH|PRIV_TH)})
                cow.append({'id':ids['🛡️ Yetkili'],'type':0,'allow':str(SEND|VIEW),'deny':'0'})
            body={'name':ad,'type':0 if tur=='t' else 2,'parent_id':k['id'],'permission_overwrites':cow}
            if tur=='t' and konu: body['topic']=konu
            if ad=='genel-sohbet' or ad=='yayın-paylaş': body['rate_limit_per_user']=3
            c=req('POST',f'/guilds/{gid}/channels',body); made[ad]=c['id']; print('  kanal:',kat,'/',ad)
    # mesajlar
    for ad,txt in [('hoş-geldin',HOSGELDIN),('kurallar',KURALLAR),('duyurular',DUYURU)]:
        req('POST',f'/channels/{made[ad]}/messages',{'content':txt,'allowed_mentions':{'parse':[]}})
    # sunucu ayarlari
    patch={'name':'PenguLive','verification_level':3,'explicit_content_filter':2,'default_message_notifications':1,
           'system_channel_id':made['hoş-geldin'],'afk_channel_id':made['AFK'],'afk_timeout':900}
    try:
        patch['icon']='data:image/png;base64,'+base64.b64encode(open(ICON,'rb').read()).decode()
    except OSError: pass
    if 'COMMUNITY' in guild.get('features',[]):
        patch['rules_channel_id']=made['kurallar']; patch['public_updates_channel_id']=made['mod-log']
    req('PATCH',f'/guilds/{gid}',patch)
    # ---- koruma (AutoMod) ----
    for r in req('GET',f'/guilds/{gid}/auto-moderation/rules'):
        try: req('DELETE',f'/guilds/{gid}/auto-moderation/rules/{r["id"]}')
        except RuntimeError: pass
    log=made['mod-log']; muaf=[ids['👑 Kurucu'],ids['🛡️ Yetkili']]
    alert={'type':2,'metadata':{'channel_id':log}}
    block=lambda msg:{'type':1,'metadata':{'custom_message':msg}}
    KURAL=[
      dict(name='Küfür / hakaret filtresi',trigger_type=1,trigger_metadata={'keyword_filter':KUFUR,'allow_list':[]},
           actions=[block('Mesajın uygunsuz kelime içerdiği için engellendi.'),alert]),
      dict(name='Discord hazır filtreler',trigger_type=4,trigger_metadata={'presets':[1,2,3]},
           actions=[block('Mesajın uygunsuz içerik nedeniyle engellendi.'),alert]),
      dict(name='Spam koruması',trigger_type=3,trigger_metadata={},actions=[block('Mesajın spam olarak algılandı.'),alert]),
      dict(name='Toplu etiket / raid koruması',trigger_type=5,trigger_metadata={'mention_total_limit':5,'mention_raid_protection_enabled':True},
           actions=[block('Bir mesajda çok fazla kişi etiketlenemez.'),alert,{'type':3,'metadata':{'duration_seconds':600}}]),
      dict(name='Reklam / davet linki engeli',trigger_type=1,trigger_metadata={'regex_patterns':[r'(discord\.gg|discord(app)?\.com/invite)/[a-zA-Z0-9-]+'],'allow_list':[]},
           actions=[block('Başka sunucuların davet linkini paylaşmak yasak.'),alert]),
    ]
    for k in KURAL:
        k.update(event_type=1,enabled=True,exempt_roles=muaf)
        try: req('POST',f'/guilds/{gid}/auto-moderation/rules',k); print('koruma:',k['name'])
        except RuntimeError as e: print('  koruma kurulamadi:',k['name'],str(e)[:160])
    # kalici davet
    inv=req('POST',f'/channels/{made["hoş-geldin"]}/invites',{'max_age':0,'max_uses':0,'unique':False})
    print('DAVET: https://discord.gg/'+inv['code'])
    if keep: print('Silinemeyen eski kanal sayisi:',len(keep))
    print('BITTI')

def ayar():
    """Oda ayarlari + topluluk ozelligi + karsilama ekrani + koruma kontrolu. Bir seyi silmez."""
    gs=req('GET','/users/@me/guilds'); gid=gs[0]['id']; guild=req('GET',f'/guilds/{gid}')
    ch={c['name']:c for c in req('GET',f'/guilds/{gid}/channels')}
    roles={r['name']:r for r in req('GET',f'/guilds/{gid}/roles')}
    print('Sunucu:',guild['name'])
    ev=roles.get('@everyone') or next(r for r in roles.values() if r['id']==gid)
    TEMEL=B(0)|B(6)|B(9)|VIEW|SEND|B(14)|B(15)|B(16)|B(18)|CONNECT|B(21)|B(25)|B(26)|B(31)|SEND_TH|PUB_TH|B(37)
    eski=int(ev['permissions'])
    print('@everyone kanalları görebiliyor mu:', 'EVET' if eski&VIEW else 'HAYIR')
    if eski&TEMEL!=TEMEL:
        req('PATCH',f'/guilds/{gid}/roles/{gid}',{'permissions':str(eski|TEMEL)}); print('@everyone temel izinleri açıldı (görme, yazma, ses, tepki...)')
    # topluluk ozelligi (kurallar + duyuru kanali sart)
    feats=set(guild.get('features',[]))
    if 'COMMUNITY' not in feats:
        try:
            req('PATCH',f'/guilds/{gid}',{'features':sorted(feats|{'COMMUNITY'}),'rules_channel_id':ch['kurallar']['id'],
                'public_updates_channel_id':ch['mod-log']['id'],'preferred_locale':'tr','verification_level':3,'explicit_content_filter':2,
                'description':'PenguLive resmi topluluğu: destek, duyurular ve sohbet.'})
            print('topluluk özelliği: açıldı')
        except RuntimeError as e: print('topluluk özelliği açılamadı:',str(e)[:160])
    else: print('topluluk özelliği: zaten açık')
    guild=req('GET',f'/guilds/{gid}')
    if 'COMMUNITY' in guild.get('features',[]):
        for ad in ('duyurular','güncellemeler'):
            if ch[ad]['type']!=5:
                try: req('PATCH',f'/channels/{ch[ad]["id"]}',{'type':5}); print('duyuru kanalı yapıldı:',ad)
                except RuntimeError as e: print('  duyuru kanalı yapılamadı:',ad,str(e)[:120])
        try:
            req('PATCH',f'/guilds/{gid}/welcome-screen',{'enabled':True,'description':'Twitch ve Kick sohbeti tek ekranda. Soruların, hataların ve fikirlerin için buradayız!',
                'welcome_channels':[
                  {'channel_id':ch['duyurular']['id'],'description':'Duyuruları takip et','emoji_name':'📢'},
                  {'channel_id':ch['yardım']['id'],'description':'Uygulamayla ilgili soru sor','emoji_name':'❓'},
                  {'channel_id':ch['hata-bildir']['id'],'description':'Bir hata mı buldun?','emoji_name':'🐞'},
                  {'channel_id':ch['genel-sohbet']['id'],'description':'Sohbete katıl','emoji_name':'💬'}]})
            print('karşılama ekranı: kuruldu')
        except RuntimeError as e: print('karşılama ekranı kurulamadı:',str(e)[-260:])
    # yavas mod ve konu arsivi
    YAVAS={'genel-sohbet':3,'yayın-paylaş':30,'medya':5,'yardım':5,'hata-bildir':10,'öneriler':30,'test-geri-bildirim':5}
    for ad,c in ch.items():
        if c['type'] in (0,5):
            body={'default_auto_archive_duration':1440}
            if c['type']==0 and ad in YAVAS: body['rate_limit_per_user']=YAVAS[ad]
            try: req('PATCH',f'/channels/{c["id"]}',body)
            except RuntimeError as e: print('  ayar yapılamadı:',ad,str(e)[:100])
    print('yavaş mod: ayarlandı',YAVAS)
    # ses odalari
    SES={'Genel Sohbet':dict(bitrate=64000,user_limit=0),'Yayın Odası':dict(bitrate=64000,user_limit=10),'AFK':dict(bitrate=8000,user_limit=0)}
    for ad,b in SES.items():
        if ad in ch:
            if ad=='AFK':
                ow=[o for o in ch[ad].get('permission_overwrites',[]) if o['id']!=gid]+[{'id':gid,'type':0,'allow':'0','deny':str(B(21)|B(9))}]
                b=dict(b,permission_overwrites=ow)
            try: req('PATCH',f'/channels/{ch[ad]["id"]}',b); print('ses odası:',ad,b.get('user_limit') or 'sınırsız')
            except RuntimeError as e: print('  ses odası ayarlanamadı:',ad,str(e)[:100])
    # kurallar ve hos geldin mesajini sabitle
    for ad in ('kurallar','hoş-geldin'):
        try:
            ms=req('GET',f'/channels/{ch[ad]["id"]}/messages?limit=5')
            for m in ms:
                if not m.get('pinned'): req('PUT',f'/channels/{ch[ad]["id"]}/pins/{m["id"]}')
            print('sabitlendi:',ad)
        except RuntimeError as e: print('  sabitlenemedi:',ad,str(e)[:100])
    # koruma kontrolu
    print('--- KORUMA (AutoMod) ---')
    for r in req('GET',f'/guilds/{gid}/auto-moderation/rules'):
        acts=[{1:'mesajı engelle',2:'mod-log bildirimi',3:'susturma'}.get(a['type'],a['type']) for a in r['actions']]
        print(('AÇIK  ' if r['enabled'] else 'KAPALI'),r['name'],'->',', '.join(map(str,acts)))
    print('BITTI')

def botrol():
    """'🤖 Bot' rolunu kur, bota ver; botun yetkisini ve korumayi kontrol et."""
    gs=req('GET','/users/@me/guilds'); gid=gs[0]['id']
    me=req('GET','/users/@me'); mem=req('GET',f'/guilds/{gid}/members/{me["id"]}')
    roles={r['id']:r for r in req('GET',f'/guilds/{gid}/roles')}
    izin=0
    for rid in mem['roles']+[gid]: izin|=int(roles[rid]['permissions'])
    AD={3:'Yönetici',4:'Kanalları yönet',5:'Sunucuyu yönet',28:'Rolleri yönet',10:'Kanalları görüntüle',11:'Mesaj gönder',13:'Mesajları yönet',14:'Bağlantı yerleştir',16:'Mesaj geçmişini oku'}
    print('Bot:',me['username'],'| rolleri:',[roles[r]['name'] for r in mem['roles']])
    print('Botun yetkileri:',', '.join(v for k,v in AD.items() if izin&B(k)) or 'yok')
    GEREK=VIEW|SEND|B(14)|B(16)|B(13)
    print('Bot görevleri için yeterli mi:','EVET' if (izin&B(3)) or (izin&GEREK)==GEREK else 'HAYIR')
    BOT_IZIN=VIEW|SEND|B(14)|B(15)|B(16)|B(13)|REACT|B(18)|SEND_TH
    br=next((r for r in roles.values() if r['name']=='🤖 Bot'),None)
    if not (izin&(B(3)|B(28))):
        print('🤖 Bot rolü kurulamadı: botun "Rolleri yönet" yetkisi yok (elle eklenmeli)')
    else:
        try:
            if not br: br=req('POST',f'/guilds/{gid}/roles',{'name':'🤖 Bot','color':0x5865F2,'permissions':str(BOT_IZIN),'hoist':True,'mentionable':False}); print('🤖 Bot rolü oluşturuldu')
            else: req('PATCH',f'/guilds/{gid}/roles/{br["id"]}',{'permissions':str(BOT_IZIN),'hoist':True}); print('🤖 Bot rolü güncellendi')
            if br['id'] not in mem['roles']: req('PUT',f'/guilds/{gid}/members/{me["id"]}/roles/{br["id"]}'); print('🤖 Bot rolü bota verildi')
            else: print('🤖 Bot rolü botta zaten var')
            # rolu Yetkili'nin altina, Yayinci'nin ustune koy
            roles={r['id']:r for r in req('GET',f'/guilds/{gid}/roles')}
            yay=next((r for r in roles.values() if r['name']=='🎥 Yayıncı'),None)
            if yay: 
                try: req('PATCH',f'/guilds/{gid}/roles',[{'id':br['id'],'position':yay['position']+1}])
                except RuntimeError as e: print('  sıralama yapılamadı:',str(e)[:100])
        except RuntimeError as e: print('🤖 Bot rolü kurulamadı:',str(e)[-200:])
    print('--- KORUMA (AutoMod) ---')
    try:
        for r in req('GET',f'/guilds/{gid}/auto-moderation/rules'):
            acts=[{1:'mesajı engelle',2:'mod-log bildirimi',3:'susturma'}.get(a['type'],a['type']) for a in r['actions']]
            print(('AÇIK  ' if r['enabled'] else 'KAPALI'),r['name'],'->',', '.join(map(str,acts)))
    except RuntimeError as e: print('koruma okunamadı (bot "Sunucuyu yönet" yetkisi istiyor):',str(e)[:80])
    g=req('GET',f'/guilds/{gid}')
    print('Doğrulama seviyesi:',{0:'yok',1:'düşük',2:'orta',3:'yüksek',4:'en yüksek'}.get(g['verification_level']),'| uygunsuz medya filtresi:',{0:'kapalı',1:'rolsüzler',2:'herkes'}.get(g['explicit_content_filter']))
    print('BITTI')

def ch_by_id(ch,i):
    return next((c for c in ch.values() if c['id']==i),None) if i else None

def v2():
    """Bildirim/kimlik rolleri, 🤖 Bot rolu, yardim forumu, uye sayaci, rol secme ekrani, karsilama ekrani. Siler: sadece eski #yardım yazi kanali."""
    gs=req('GET','/users/@me/guilds'); gid=gs[0]['id']; me=req('GET','/users/@me')
    print('Uygulama no (davet linki icin):',me['id'])
    def kanallar(): return {c['name']:c for c in req('GET',f'/guilds/{gid}/channels')}
    def roller(): return {r['name']:r for r in req('GET',f'/guilds/{gid}/roles')}
    ch=kanallar(); ro=roller()
    # --- roller ---
    YENI=[('🔴 Canlı Bildirim',0xEF4444),('📢 Güncelleme Bildirimi',0xF59E0B),('📺 Yayın yapıyorum',0x9146FF),('🔨 Mod yapıyorum',0x22C55E),('👀 İzleyici',0x94A3B8)]
    for ad,renk in YENI:
        if ad not in ro: req('POST',f'/guilds/{gid}/roles',{'name':ad,'color':renk,'permissions':'0','hoist':False,'mentionable':False}); print('rol:',ad)
    BOT_IZIN=VIEW|SEND|B(14)|B(15)|B(16)|B(13)|REACT|B(18)|SEND_TH|B(17)|B(33)|B(44)
    ro=roller()
    if '🤖 Bot' in ro: req('PATCH',f'/guilds/{gid}/roles/{ro["🤖 Bot"]["id"]}',{'permissions':str(BOT_IZIN),'hoist':True,'color':0x5865F2})
    else: req('POST',f'/guilds/{gid}/roles',{'name':'🤖 Bot','color':0x5865F2,'permissions':str(BOT_IZIN),'hoist':True,'mentionable':False})
    ro=roller(); mem=req('GET',f'/guilds/{gid}/members/{me["id"]}')
    if ro['🤖 Bot']['id'] not in mem['roles']: req('PUT',f'/guilds/{gid}/members/{me["id"]}/roles/{ro["🤖 Bot"]["id"]}')
    print('🤖 Bot rolü: hazır ve bota verildi (yönetici kapatılınca bu yetkilerle çalışır)')
    try:
        top=max(ro[n]['position'] for n in ro if ro[n].get('managed') and ro[n]['tags'].get('bot_id')==me['id'])
        req('PATCH',f'/guilds/{gid}/roles',[{'id':ro['🤖 Bot']['id'],'position':max(1,top-1)}])
    except Exception as e: print('  sıralama:',str(e)[:80])
    # --- yardım forumu ---
    if ch.get('yardım',{}).get('type')==0:
        eski=ch['yardım']
        f=req('POST',f'/guilds/{gid}/channels',{'name':'yardım','type':15,'parent_id':eski['parent_id'],'position':eski['position'],
            'topic':'Her soru ayrı bir başlık olsun. Başlığa sorunu kısaca yaz, etiketten cihazını seç. Çözülünce yetkililer ✅ Çözüldü etiketini ekler.',
            'rate_limit_per_user':10,'default_auto_archive_duration':4320,'default_reaction_emoji':{'emoji_name':'👍'},'default_sort_order':0,'default_forum_layout':1,
            'available_tags':[{'name':'Android','emoji_name':'🤖'},{'name':'iPhone','emoji_name':'🍎'},{'name':'Bilgisayar','emoji_name':'💻'},{'name':'Yayın','emoji_name':'📡'},{'name':'Çözüldü','emoji_name':'✅','moderated':True}]})
        t=req('POST',f'/channels/{f["id"]}/threads',{'name':'📌 Soru sormadan önce oku','message':{'content':'👋 **Yardım kanalına hoş geldin!**\n\n1. Önce `/sss` komutunu dene, cevabın orada olabilir.\n2. Yeni soru için **Yeni Gönderi**ye bas, başlığa sorunu kısaca yaz.\n3. Cihazını etiketten seç (Android / iPhone / Bilgisayar).\n4. Uygulama sürümünü ve ne yaparken olduğunu yaz, ekran görüntüsü ekle.\n\nHata bildirmek için `/hata-bildir` da kullanabilirsin.','allowed_mentions':{'parse':[]}}})
        try: req('PATCH',f'/channels/{t["id"]}',{'flags':2})
        except RuntimeError as e: print('  sabitleme:',str(e)[:80])
        req('DELETE',f'/channels/{eski["id"]}'); print('yardım: forum kanalına çevrildi')
    else: print('yardım: zaten forum')
    # --- üye sayacı ---
    ch=kanallar()
    if not any(n.startswith('👥') for n in ch):
        g=req('GET',f'/guilds/{gid}?with_counts=true')
        req('POST',f'/guilds/{gid}/channels',{'name':'👥 Üye: '+str(g.get('approximate_member_count',0)),'type':2,'position':0,
            'permission_overwrites':[{'id':gid,'type':0,'allow':str(VIEW),'deny':str(CONNECT)},{'id':me['id'],'type':1,'allow':str(VIEW|CONNECT|B(4)),'deny':'0'}]})
        print('üye sayacı: eklendi')
    else: print('üye sayacı: zaten var')
    # --- rol seçme ekranı (Onboarding) ---
    ch=kanallar(); ro=roller()
    ev=int(next(r for r in ro.values() if r['id']==gid)['permissions'])
    print('@everyone rol izni görme:', 'EVET' if ev&VIEW else 'HAYIR')
    if not ev&VIEW:
        req('PATCH',f'/guilds/{gid}/roles/{gid}',{'permissions':str(ev|VIEW|SEND|B(16)|CONNECT|B(21)|REACT|B(14)|B(15))}); print('  @everyone görme izni açıldı')
    for n in ['hoş-geldin','kurallar','duyurular','güncellemeler','genel-sohbet','yayın-paylaş','medya','yardım','hata-bildir','öneriler']:
        c=ch.get(n)
        if not c: continue
        par=ch_by_id(ch,c.get('parent_id'))
        for kim,x in (('kanal',c),('kategori',par)):
            if not x: continue
            for o in x.get('permission_overwrites',[]):
                if o['id']==gid and int(o['deny'])&VIEW:
                    print('  @everyone kapalı:',n,'(',kim,')','-> açılıyor')
                    req('PUT',f'/channels/{x["id"]}/permissions/{gid}',{'type':0,'allow':o['allow'],'deny':str(int(o['deny'])&~VIEW)})
    acik=[ch[n]['id'] for n in ['hoş-geldin','kurallar','duyurular','güncellemeler','genel-sohbet','yayın-paylaş','medya','yardım','hata-bildir','öneriler'] if n in ch]
    sayac=[100]
    def sec(ad,acik_,emoji,rol):
        sayac[0]+=1; return {'id':str(sayac[0]),'title':ad,'description':acik_,'emoji':{'name':emoji},'role_ids':[ro[rol]['id']],'channel_ids':[]}
    try:
        req('PUT',f'/guilds/{gid}/onboarding',{'enabled':True,'mode':0,'default_channel_ids':acik,'prompts':[
            {'id':'1','type':0,'title':'Seni en iyi ne anlatıyor?','single_select':False,'required':False,'in_onboarding':True,'options':[
                sec('Yayın yapıyorum','Twitch ya da Kick yayıncısıyım','📺','📺 Yayın yapıyorum'),
                sec('Mod yapıyorum','Bir yayında moderatörüm','🔨','🔨 Mod yapıyorum'),
                sec('İzliyorum','Yayın izlemeyi seviyorum','👀','👀 İzleyici')]},
            {'id':'2','type':0,'title':'Hangi bildirimleri almak istersin?','single_select':False,'required':False,'in_onboarding':True,'options':[
                sec('Canlı yayın bildirimi','Yayıncılarımız yayına girince haber ver','🔴','🔴 Canlı Bildirim'),
                sec('Güncelleme bildirimi','Yeni sürüm ve duyurularda haber ver','📢','📢 Güncelleme Bildirimi'),
                sec('Test ekibine katıl','Deneme sürümlerini ilk sen dene','🧪','🧪 Test Ekibi')]}]})
        print('rol seçme ekranı: kuruldu')
    except RuntimeError as e: print('rol seçme ekranı kurulamadı:',str(e)[-300:])
    # --- karşılama ekranı (yeni yardım kanalı) ---
    try:
        req('PATCH',f'/guilds/{gid}/welcome-screen',{'enabled':True,'description':'Twitch ve Kick sohbeti tek ekranda. Soruların, hataların ve fikirlerin için buradayız!',
            'welcome_channels':[{'channel_id':ch['duyurular']['id'],'description':'Duyuruları takip et','emoji_name':'📢'},
                {'channel_id':ch['öneriler']['id'],'description':'Fikrini paylaş','emoji_name':'💡'},
                {'channel_id':ch['hata-bildir']['id'],'description':'Bir hata mı buldun?','emoji_name':'🐞'},
                {'channel_id':ch['genel-sohbet']['id'],'description':'Sohbete katıl','emoji_name':'💬'}]})
        print('karşılama ekranı: güncellendi')
    except RuntimeError as e: print('karşılama ekranı:',str(e)[-200:])
    # hata-bildir kanalına komut ipucu
    try:
        req('PATCH',f'/channels/{ch["hata-bildir"]["id"]}',{'topic':'En kolayı: /hata-bildir yaz, açılan forma doldur. Cevabımız Discord\'dan özel mesajla gelir.'})
        req('PATCH',f'/channels/{ch["öneriler"]["id"]}',{'topic':'/oneri yazarak öner: onaylanınca pengulive.com/oneriler sayfasında herkes oy verebilir.'})
    except RuntimeError: pass
    print('BITTI')

if __name__=='__main__':
    m=sys.argv[1] if len(sys.argv)>1 else 'plan'
    ayar() if m=='ayar' else botrol() if m=='botrol' else v2() if m=='v2' else main(m)
