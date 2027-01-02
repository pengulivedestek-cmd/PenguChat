// PenguLive sunucu testi. TEST_URL verilirse o sunucuda (TEST_PW yönetici şifresiyle), verilmezse
// bilgisayarda Node'un SQLite'ı ile çalışır:  node --no-warnings test/rpc-test.mjs
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const W = new URL('../', import.meta.url).pathname;
const REMOTE = process.env.TEST_URL;
const PW = process.env.TEST_PW || 'test-pw-123';
let call, WORKER, ENV;
if (REMOTE) {
  call = (fn, args) => fetch(REMOTE.replace(/\/$/, '') + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) });
} else {
  const raw = new DatabaseSync(':memory:');
  raw.exec(readFileSync(W + 'schema.sql', 'utf8'));
  class Stmt { constructor(sql){this.sql=sql;this.args=[]} bind(...a){this.args=a;return this}
    _s(){return raw.prepare(this.sql)}
    async all(){return {results:this._s().all(...this.args)}} async first(){return this._s().get(...this.args) ?? null}
    async run(){const r=this._s().run(...this.args);return {meta:{last_row_id:Number(r.lastInsertRowid),changes:Number(r.changes)}}} }
  const DB = { prepare:(s)=>new Stmt(s), batch: async (arr)=>{for(const s of arr) await s.run()} };
  WORKER = (await import(W + 'src/index.js')).default;
  const KVM = new Map();
  const VID = { get: async (k, o) => { const v = KVM.get(k); if (!v) return null; return (o && o.type) === 'arrayBuffer' || o === 'arrayBuffer' ? v.slice(0) : v; }, put: async (k, v) => { KVM.set(k, v instanceof ArrayBuffer ? v.slice(0) : v); }, delete: async (k) => { KVM.delete(k); } };
  ENV = { DB, VID, MAIL_TEST: [], ADMIN_HASH: createHash('sha256').update('pengulive-admin:' + PW).digest('hex') };
  call = (fn, args) => WORKER.fetch(new Request('https://x/rest/v1/rpc/' + fn, { method: 'POST', body: JSON.stringify(args), headers: { 'cf-connecting-ip': '1.2.3.4' } }), ENV);
}
const raw = (path, init) => REMOTE ? fetch(REMOTE.replace(/\/$/, '') + path, init) : WORKER.fetch(new Request('https://x' + path, init), ENV);
const call2 = (path) => REMOTE ? fetch(REMOTE.replace(/\/$/, '') + path) : WORKER.fetch(new Request('https://x' + path), ENV);
async function rpc(fn,args={}){const r=await call(fn,args);const t=await r.text();let b=null;try{b=t?JSON.parse(t):null}catch{b=t}return {s:r.status,b}}
// Testler yarıda çökerse de FAIL yazılsın (yayın akışı FAIL arar)
let TAMAM=false; process.on('exit',()=>{ if(!TAMAM) console.log('FAIL testler yarıda kaldı (çöktü)'); });
const ok=(c,m)=>{if(!c){console.log('FAIL',m);process.exitCode=1}else console.log('ok  ',m)};
let r;
const TOK = 'tok' + Date.now().toString(16) + 'x'.repeat(16);
const U = 'mod' + Math.floor(Math.random()*1e6);
r=await rpc('app_status'); ok(r.s===200&&r.b.maintenance===false,'app_status');
ok((await rpc('is_admin',{p_password:PW})).b===true,'is_admin true');
ok((await rpc('is_admin',{p_password:''})).b===false,'is_admin false');
r=await rpc('get_reports',{p_password:''}); ok(r.s===400&&/yetkisiz/.test(JSON.stringify(r.b)),'get_reports deny');
ok((await rpc('nope')).s===404,'404 unknown');
await rpc('submit_report',{p_message:'merhaba',p_contact:'Twitch: a',p_version:'2.0.1',p_platform:'ios 18',p_token:TOK});
r=await rpc('my_reports',{p_token:TOK}); ok(r.b.length===1&&r.b[0].status==='bekliyor','my_reports');
const id=r.b[0].id;
r=await rpc('set_report_status',{p_password:PW,p_id:id,p_status:'cozuldu'}); ok(r.s===400,'bad transition blocked');
r=await rpc('set_report_status',{p_password:PW,p_id:id,p_status:'onaylandi',p_note:''}); ok(r.s===200,'onaylandi');
r=await rpc('get_reports',{p_password:PW}); ok(r.b[0].status==='onaylandi'&&r.b[0].app_version==='2.0.1','get_reports');
r=await rpc('get_log',{p_password:PW}); ok(r.b.length===2&&r.b[0].kind==='onaylandi','get_log');
ok((await rpc('role_reports',{p_twitch:U})).s===400,'role_reports deny');
await rpc('set_role',{p_password:PW,p_platform:'twitch',p_username:U.toUpperCase(),p_modlog:true,p_reports:true,p_stats:false,p_stream:true});
r=await rpc('my_roles',{p_twitch:U,p_kick:''}); ok(r.b.modlog&&r.b.reports&&r.b.stream&&!r.b.stats,'my_roles');
r=await rpc('list_roles',{p_password:PW}); ok(r.b.some(x=>x.username===U&&x.can_stream===true),'list_roles');
ok((await rpc('role_reports',{p_twitch:U,p_kick:''})).b.length===1,'role_reports ok');
r=await rpc('role_set_status',{p_twitch:U,p_kick:'',p_id:id,p_status:'cozuldu',p_note:''}); ok(r.s===200,'role_set_status');
await rpc('log_mod_action',{p_client:'c1',p_mod_twitch:U,p_mod_kick:'',p_platform:'twitch',p_action:'timeout',p_target:'Kotu',p_secs:600,p_ok:true,p_source:'tel-app'});
await rpc('log_mod_action',{p_client:'c1',p_mod_twitch:U,p_platform:'twitch',p_action:'ban',p_target:'kotu',p_secs:null,p_ok:true});
await rpc('log_mod_action',{p_client:'c1',p_mod_twitch:U,p_platform:'twitch',p_action:'ban',p_target:'kotu',p_ok:false});
r=await rpc('target_record',{p_target:'KOTU'}); ok(r.b.timeouts===1&&r.b.bans===1,'target_record');
r=await rpc('role_mod_log',{p_twitch:U,p_kick:''}); ok(r.b.length===3&&r.b[0].ok===false&&r.b[2].secs===600,'role_mod_log');
r=await rpc('get_mod_log',{p_password:PW}); ok(r.b.length===3,'get_mod_log');
await rpc('log_error',{p_client:'c1',p_platform:'ios',p_version:'1',p_account:'',p_kind:'k',p_detail:'d'});
r=await rpc('get_errors',{p_password:PW}); ok(r.b.length===1&&r.b[0].kind==='k','get_errors');
await rpc('clear_errors',{p_password:PW}); ok((await rpc('get_errors',{p_password:PW})).b.length===0,'clear_errors');
await rpc('set_announcement',{p_password:PW,p_text:'Duyuru!'}); await rpc('set_maintenance',{p_password:PW,p_on:true,p_message:'bakım',p_eta:'1 saat'});
r=await rpc('app_status'); ok(r.b.announcement==='Duyuru!'&&r.b.announcement_at&&r.b.maintenance&&r.b.eta==='1 saat','announce+maint');
await rpc('set_pro',{p_password:PW,p_platform:'kick',p_username:'feyzaskk',p_months:0,p_note:'yayıncı'});
await rpc('set_pro',{p_password:PW,p_platform:'twitch',p_username:'abc',p_months:1,p_note:''});
r=await rpc('my_pro',{p_twitch:'',p_kick:'feyzaskk'}); ok(r.b.pro&&r.b.forever&&r.b.open,'my_pro forever');
r=await rpc('my_pro',{p_twitch:'abc',p_kick:''}); ok(r.b.pro&&!r.b.forever&&r.b.until,'my_pro until');
await rpc('set_pro_open',{p_password:PW,p_open:false});
r=await rpc('list_pro',{p_password:PW}); ok(r.b.open===false&&r.b.users.length===2&&r.b.users[0].until===null,'list_pro');
await rpc('remove_pro',{p_password:PW,p_platform:'twitch',p_username:'abc'}); ok((await rpc('list_pro',{p_password:PW})).b.users.length===1,'remove_pro');
await rpc('delete_report',{p_password:PW,p_id:id}); ok((await rpc('get_reports',{p_password:PW})).b.length===0,'delete_report');
await rpc('set_role',{p_password:PW,p_platform:'twitch',p_username:U}); ok((await rpc('list_roles',{p_password:PW})).b.length===0,'set_role remove');
for(let i=0;i<10;i++) await rpc('submit_report',{p_message:'x'}); r=await rpc('submit_report',{p_message:'x'}); ok(r.s===429,'rate limit');

// Site: bakım ve vitrin
r=await rpc('site_status'); ok(r.s===200&&Array.isArray(r.b.streamers),'site_status');
ok(r.b.faq.some(x=>/internet harcar/.test(x.soru)&&/480p/.test(x.cevap)&&/mobile data/.test(x.soru_en)),'SSS: internet sorusu eklendi');
ok((await rpc('site_set_sezon',{p_password:'',p_sezon:'yilbasi'})).s>=400,'özel gün teması sadece yönetici');
ok((await rpc('site_set_sezon',{p_password:PW,p_sezon:'kotu'})).s===400,'olmayan tema reddedilir');
ok((await rpc('site_set_sezon',{p_password:PW,p_sezon:'oto'})).s===200,'otomatik mevsim teması kabul edilir');
ok((await rpc('site_set_sezon',{p_password:PW,p_sezon:'29ekim'})).s===200,'bayram teması kabul edilir');
ok((await rpc('site_set_sezon',{p_password:PW,p_sezon:'yilbasi'})).s===200,'yılbaşı teması açıldı');
r=await rpc('site_status'); ok(r.b.sezon==='yilbasi','site yılbaşı temasını görüyor');
await rpc('site_set_sezon',{p_password:PW,p_sezon:''}); r=await rpc('site_status'); ok(r.b.sezon==='','tema kapandı');
ok((await rpc('site_admin_list',{p_password:''})).s>=400,'site_admin deny');
ok((await rpc('site_set_maintenance',{p_password:PW,p_on:true,p_message:'x',p_eta:'25:99'})).s===400,'site bakım saati hatalı reddedilir');
await rpc('site_set_maintenance',{p_password:PW,p_on:true,p_message:'Bakımdayız',p_eta:'22:30'});
r=await rpc('site_status'); ok(r.b.maintenance===true&&r.b.message==='Bakımdayız'&&r.b.eta==='22:30','site maintenance on + açılış saati');
await rpc('site_set_maintenance',{p_password:PW,p_on:false,p_message:''});
r=await rpc('site_status'); ok(r.b.maintenance===false&&r.b.eta==='','site açılınca saat silinir');
const SN='tst'+Math.floor(Math.random()*1e6);
r=await rpc('site_save_streamer',{p_password:PW,p_ad:SN,p_twitch:SN,p_kick:'',p_foto:'data:image/jpeg;base64,AAAA'}); ok(r.s===200,'site_save_streamer');
r=await rpc('site_admin_list',{p_password:PW}); const it=r.b.streamers.find(x=>x.ad===SN); ok(it&&it.foto_elle&&it.aktif,'site_admin_list');
ok((await rpc('site_save_streamer',{p_password:PW,p_ad:'x',p_twitch:'bad name!'})).s===400,'site_save bad name');
ok((await rpc('site_save_streamer',{p_password:PW,p_ad:SN,p_twitch:SN,p_foto:'javascript:alert(1)'})).s===400,'site_save bad foto');
await rpc('site_save_streamer',{p_password:PW,p_id:it.id,p_ad:SN,p_twitch:SN,p_foto:'https://example.com/a.png',p_aktif:false});
r=await rpc('site_status'); ok(!r.b.streamers.some(x=>x.ad===SN),'site hidden when inactive');
ok((await rpc('site_move_streamer',{p_password:PW,p_id:it.id,p_dir:-1})).s===200,'site_move');
await rpc('site_delete_streamer',{p_password:PW,p_id:it.id}); r=await rpc('site_admin_list',{p_password:PW}); ok(!r.b.streamers.some(x=>x.ad===SN),'site_delete');

r=await rpc('site_set_image',{p_password:PW,p_key:'hero1',p_data:'data:image/png;base64,iVBORw0KGgo='}); ok(r.s===200,'site_set_image');
ok((await rpc('site_set_image',{p_password:PW,p_key:'kotu',p_data:'data:image/png;base64,AA=='})).s===400,'site_set_image bad key');
r=await rpc('site_status'); ok(r.b.images&&r.b.images.hero1,'site images listed');
if (!REMOTE) { const g=await call2('/img/hero1'); ok(g.status===200&&g.headers.get('content-type')==='image/png','img get'); }
await rpc('site_set_image',{p_password:PW,p_key:'hero1',p_data:''}); r=await rpc('site_status'); ok(!r.b.images.hero1,'site_set_image reset');

await rpc('site_hit',{p_kind:'view',p_new:true,p_country:'TR'}); await rpc('site_hit',{p_kind:'view',p_new:false}); await rpc('site_hit',{p_kind:'dl_apk'});
ok((await rpc('site_hit',{p_kind:'kotu'})).s===400,'site_hit bad kind');
r=await rpc('site_stats',{p_password:PW}); const today=new Date().toISOString().slice(0,10); const g=(k)=>(r.b.find(x=>x.day===today&&x.kind===k)||{}).n||0;
ok(g('view')>=2&&g('visitor')>=1&&g('dl_apk')>=1&&g('country:TR')>=1,'site_stats');
ok((await rpc('site_stats',{p_password:''})).s>=400,'site_stats deny');
// Mağaza, yenilikler, iletişim, canlı
r=await rpc('site_status'); ok(r.b.stores&&r.b.stores.ios===false,'stores default kapalı');
ok((await rpc('site_set_store',{p_password:'',p_ios:true})).s>=400,'site_set_store deny');
await rpc('site_set_store',{p_password:PW,p_ios:true,p_android:false}); r=await rpc('site_stores'); ok(r.b.ios===true&&r.b.android===false,'site_set_store');
r=await rpc('site_status'); ok(r.b.stores.apk===false&&r.b.stores.exe===false,'apk/exe varsayılan kapalı');
await rpc('site_set_store',{p_password:PW,p_ios:false,p_android:false,p_apk:true,p_exe:false}); r=await rpc('site_stores'); ok(r.b.apk===true&&r.b.exe===false,'apk aç');
await rpc('site_set_store',{p_password:PW,p_ios:false,p_android:false,p_apk:false,p_exe:false});
r=await rpc('site_stores'); ok(r.b.ios_card===true&&r.b.play_card===true,'kartlar varsayılan görünür');
await rpc('site_set_store',{p_password:PW,p_ios:false,p_android:false,p_ios_card:false,p_play_card:true}); r=await rpc('site_stores'); ok(r.b.ios_card===false&&r.b.play_card===true,'iphone kartı gizle');
await rpc('site_set_store',{p_password:PW,p_ios:false,p_android:false,p_ios_card:true,p_play_card:true});
const NB='Test yenilik '+Date.now();
ok((await rpc('site_save_news',{p_password:PW,p_baslik:''})).s===400,'news boş başlık');
ok((await rpc('site_save_news',{p_password:'',p_baslik:NB})).s>=400,'news deny');
ok((await rpc('site_save_news',{p_password:PW,p_baslik:NB,p_metin:'a\nb',p_surum:'9.9',p_at:'2026-12-01'})).s===200,'site_save_news');
r=await rpc('site_news'); const nw=r.b.find(x=>x.baslik===NB); ok(nw&&nw.surum==='9.9'&&nw.at==='2026-12-01','site_news');
await rpc('site_save_news',{p_password:PW,p_id:nw.id,p_baslik:NB,p_gizli:true}); r=await rpc('site_news'); ok(!r.b.some(x=>x.baslik===NB),'news gizli');
r=await rpc('site_admin_list',{p_password:PW}); ok(r.b.news.some(x=>x.baslik===NB)&&typeof r.b.unread==='number','admin news+unread');
await rpc('site_delete_news',{p_password:PW,p_id:nw.id}); r=await rpc('site_admin_list',{p_password:PW}); ok(!r.b.news.some(x=>x.id===nw.id),'site_delete_news');
const MB='Merhaba test '+Date.now();
ok((await rpc('site_contact',{p_mesaj:'hi'})).s===400,'contact kısa');
ok((await rpc('site_contact',{p_mesaj:MB+' bot',p_web:'http://spam'})).s===200,'contact bot tuzağı');
ok((await rpc('site_contact',{p_mesaj:MB+' hizli',p_t:300})).s===200,'contact çok hızlı (bot)');
ok((await rpc('site_contact',{p_ad:'Ali',p_iletisim:'ali@ornek.com',p_konu:'soru',p_mesaj:MB})).s===200,'site_contact');
r=await rpc('site_messages',{p_password:PW}); const mm=r.b.find(x=>x.mesaj===MB); ok(mm&&mm.konu==='soru'&&!mm.okundu,'site_messages');
ok(!r.b.some(x=>x.mesaj===MB+' bot')&&!r.b.some(x=>x.mesaj===MB+' hizli'),'bot mesajı kaydedilmedi');
ok((await rpc('site_messages',{p_password:''})).s>=400,'site_messages deny');
await rpc('site_message_set',{p_password:PW,p_id:mm.id,p_okundu:true}); r=await rpc('site_messages',{p_password:PW}); ok(r.b.find(x=>x.id===mm.id).okundu===1,'site_message_set');
ok((await rpc('site_message_reply',{p_password:'',p_id:mm.id,p_metin:'Merhaba'})).s>=400,'reply deny');
if (!REMOTE) {
  r=await rpc('site_message_reply',{p_password:PW,p_id:mm.id,p_metin:'Merhaba Ali, teşekkürler!'}); if(r.s!==200)console.log(r); ok(r.s===200,'site_message_reply');
  const ml=ENV.MAIL_TEST.at(-1); ok(ml&&ml.to==='ali@ornek.com'&&ml.text.includes('teşekkürler')&&ml.raw.includes('From: "PenguLive" <pengulive.destek@gmail.com>')&&!/\r\n\r\n.*[\u0080-\uffff]/.test(ml.raw),'reply mail içeriği');
  r=await rpc('site_messages',{p_password:PW}); ok(r.b.find(x=>x.id===mm.id).cevap==='Merhaba Ali, teşekkürler!','cevap kaydedildi');
  ok((await rpc('site_message_reply',{p_password:PW,p_id:mm.id,p_metin:'ikinci cevap'})).s===400,'ikinci cevap engellendi');
}
await rpc('site_message_delete',{p_password:PW,p_id:mm.id}); r=await rpc('site_messages',{p_password:PW}); ok(!r.b.some(x=>x.id===mm.id),'site_message_delete');
await rpc('site_contact',{p_mesaj:MB+'2'}); await rpc('site_contact',{p_mesaj:MB+'3'});
ok((await rpc('site_contact',{p_mesaj:MB+'4'})).s===429,'contact sınırı');
r=await rpc('site_live'); ok(r.s===200&&r.b&&typeof r.b==='object','site_live');
ok((await rpc('site_hit',{p_kind:'qr'})).s===200,'site_hit qr');
await rpc('site_hit',{p_kind:'qr',p_y:'FeyzAsk'}); await rpc('site_hit',{p_kind:'qr',p_y:'<kotu ad>'});
r=await rpc('site_stats',{p_password:PW}); ok(r.b.some(x=>x.kind==='qry:feyzask')&&!r.b.some(x=>/kotu/.test(x.kind)),'yayıncıya özel QR sayacı');
ok((await rpc('site_stats_reset',{p_password:''})).s>=400,'stats reset deny');
await rpc('site_stats_reset',{p_password:PW}); r=await rpc('site_stats',{p_password:PW}); ok(r.b.length===0,'site_stats_reset');
ok((await rpc('site_set_video',{p_password:'',p_url:'https://youtu.be/abcdefghijk'})).s>=400,'video deny');
ok((await rpc('site_set_video',{p_password:PW,p_url:'https://example.com/x'})).s===400,'video kötü link');
await rpc('site_set_video',{p_password:PW,p_url:'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3'}); r=await rpc('site_status'); ok(r.b.video==='dQw4w9WgXcQ','site_set_video');
await rpc('site_set_video',{p_password:PW,p_url:'https://youtube.com/shorts/abcdefghijk'}); r=await rpc('site_status'); ok(r.b.video==='abcdefghijk','video shorts');
await rpc('site_set_video',{p_password:PW,p_url:''}); r=await rpc('site_status'); ok(r.b.video==='','video kaldır');
// Video dosyası: başla → 2 parça yükle → bitir → oynat (ileri sarma / Range)
{
  const SIZE = 5 * 1024 * 1024 + 1234, data = new Uint8Array(SIZE); for (let i = 0; i < SIZE; i++) data[i] = (i * 7 + 3) % 251;
  ok((await rpc('site_video_begin',{p_password:'',p_size:SIZE,p_type:'video/mp4'})).s>=400,'video begin deny');
  ok((await rpc('site_video_begin',{p_password:PW,p_size:SIZE,p_type:'image/png'})).s===400,'video tür hatalı');
  ok((await rpc('site_video_begin',{p_password:PW,p_size:300*1024*1024,p_type:'video/mp4'})).s===400,'video çok büyük');
  r=await rpc('site_video_begin',{p_password:PW,p_size:SIZE,p_type:'video/mp4'}); const up=r.b; ok(r.s===200&&up.id&&up.cs===5*1024*1024,'site_video_begin');
  let q=await raw('/video-up?id='+up.id+'&i=0',{method:'POST',headers:{'x-pw':'yanlis'},body:data.slice(0,up.cs)}); ok(q.status>=400,'video-up deny');
  ok((await rpc('site_video_finish',{p_password:PW,p_id:up.id})).s===400,'video eksik');
  q=await raw('/video-up?id='+up.id+'&i=0',{method:'POST',headers:{'x-pw':PW},body:data.slice(0,up.cs)}); ok(q.status===200,'video-up 0');
  q=await raw('/video-up?id='+up.id+'&i=1',{method:'POST',headers:{'x-pw':PW},body:data.slice(up.cs)}); ok(q.status===200,'video-up 1');
  r=await rpc('site_video_finish',{p_password:PW,p_id:up.id}); ok(r.s===200&&r.b==='file:'+up.id,'site_video_finish');
  r=await rpc('site_status'); ok(r.b.video==='file:'+up.id,'status video file');
  q=await raw('/video/'+up.id,{headers:{range:'bytes='+(up.cs-10)+'-'+(up.cs+9)}}); const part=new Uint8Array(await q.arrayBuffer());
  ok(q.status===206&&q.headers.get('content-range')==='bytes '+(up.cs-10)+'-'+(up.cs+9)+'/'+SIZE&&part.length===20&&part.every((v,k)=>v===data[up.cs-10+k]),'video range (iki parça arası)');
  q=await raw('/video/'+up.id); const all=new Uint8Array(await q.arrayBuffer()); ok(q.status===200&&all.length===SIZE&&all[SIZE-1]===data[SIZE-1],'video tamamı');
  q=await raw('/video/'+up.id,{headers:{range:'bytes=0-1'}}); ok(q.status===206&&(await q.arrayBuffer()).byteLength===2,'video range 0-1 (Safari)');
  await rpc('site_set_video',{p_password:PW,p_url:''}); q=await raw('/video/'+up.id); ok(q.status===404,'video kaldırılınca silindi');
}
r=await rpc('site_status'); ok(Array.isArray(r.b.faq)&&r.b.faq.length>=6&&r.b.faq[0].soru_en,'faq listesi');
ok((await rpc('site_save_faq',{p_password:'',p_soru:'a',p_cevap:'b'})).s>=400,'faq deny');
ok((await rpc('site_save_faq',{p_password:PW,p_soru:'',p_cevap:'b'})).s===400,'faq boş');
const FQ='Test soru '+Date.now(); await rpc('site_save_faq',{p_password:PW,p_soru:FQ,p_cevap:'Test cevap',p_soru_en:'Q',p_cevap_en:'A'});
r=await rpc('site_admin_list',{p_password:PW}); const fq=r.b.faq.find(x=>x.soru===FQ); ok(fq&&fq.cevap_en==='A','site_save_faq');
ok((await rpc('site_move_faq',{p_password:PW,p_id:fq.id,p_dir:-1})).s===200,'site_move_faq');
await rpc('site_save_faq',{p_password:PW,p_id:fq.id,p_soru:FQ,p_cevap:'x',p_gizli:true}); r=await rpc('site_status'); ok(!r.b.faq.some(x=>x.soru===FQ),'faq gizli');
await rpc('site_delete_faq',{p_password:PW,p_id:fq.id}); r=await rpc('site_admin_list',{p_password:PW}); ok(!r.b.faq.some(x=>x.id===fq.id),'site_delete_faq');
r=await rpc('site_health'); ok(r.s===200&&r.b.server==='ok'&&'twitch' in r.b&&'downloads' in r.b,'site_health');
ok((await rpc('site_avatar',{p_twitch:'bad name!'})).s===400,'avatar hatalı ad');
r=await rpc('site_avatar',{p_twitch:'feyzask'}); ok(r.s===200&&typeof r.b==='string','site_avatar');
// Yayıncı iş birliği
{
  ok((await rpc('collab_list',{p_password:''})).s>=400,'collab deny');
  r=await rpc('collab_list',{p_password:PW}); ok(r.s===200&&r.b.tpl.length>=5&&r.b.sinir===20,'collab_list + şablonlar');
  const CM='yayinci'+Date.now()+'@ornek.com';
  ok((await rpc('collab_apply',{p_ad:'',p_mail:CM,p_twitch:'abc'})).s===400,'başvuru ad boş');
  ok((await rpc('collab_apply',{p_ad:'Ali',p_mail:'kotu',p_twitch:'abc'})).s===400,'başvuru mail hatalı');
  ok((await rpc('collab_apply',{p_ad:'Ali',p_mail:CM,p_twitch:'',p_kick:''})).s===400,'başvuru kanal yok');
  ok((await rpc('collab_apply',{p_ad:'Bot',p_mail:'b'+CM,p_twitch:'abc',p_t:200})).s===200,'başvuru bot (hızlı)');
  const nb=(ENV&&ENV.MAIL_TEST||[]).length;
  ok((await rpc('collab_apply',{p_ad:'Ali Yayinci',p_mail:CM,p_twitch:'aliyayinci',p_mesaj:'Merhaba'})).s===200,'collab_apply');
  if (!REMOTE) { const nm=ENV.MAIL_TEST.at(-1); ok(ENV.MAIL_TEST.length===nb+1&&nm.to==='pengulive.destek@gmail.com'&&/iş birliği başvurusu/.test(nm.subject)&&nm.text.includes('aliyayinci'),'başvuru bildirimi sahibe gitti'); }
  r=await rpc('collab_list',{p_password:PW}); const cc=r.b.list.find(x=>x.mail===CM); ok(cc&&cc.durum==='basvuru'&&cc.kaynak==='basvuru'&&!r.b.list.some(x=>x.mail==='b'+CM),'başvuru listede');
  ok((await rpc('collab_set',{p_password:PW,p_id:cc.id,p_durum:'gorusuluyor'})).s===400,'collab_set adım atlanamaz');
  ok((await rpc('collab_set',{p_password:PW,p_id:cc.id,p_durum:'sirada',p_not:'pazartesi ara'})).s===200,'collab_set sıraya al');
  ok((await rpc('collab_set',{p_password:PW,p_id:cc.id,p_durum:'sirada'})).s===400,'collab_set aynı durum 2. kez olmaz');
  ok((await rpc('collab_set',{p_password:PW,p_id:cc.id,p_durum:'onaylandi'})).s===200,'collab_set onayla');
  ok((await rpc('collab_set',{p_password:PW,p_id:cc.id,p_durum:'sirada'})).s===400,'collab_set geri alınamaz');
  ok((await rpc('collab_set',{p_password:PW,p_id:cc.id,p_durum:'gorusuluyor'})).s===200,'collab_set görüşülüyor');
  ok((await rpc('collab_set',{p_password:PW,p_id:cc.id,p_durum:'kotu'})).s===400,'collab_set kötü durum');
  r=await rpc('collab_stats',{p_password:PW,p_twitch:'feyzask'}); ok(r.s===200&&typeof r.b.ay==='number','collab_stats');
  ok((await rpc('collab_send',{p_password:PW,p_mail:CM,p_konu:'Merhaba {ad}',p_metin:'Bu bir deneme metni'})).s===400,'doldurulmamış boşluk');
  if (!REMOTE) {
    r=await rpc('collab_send',{p_password:PW,p_ad:'Veli',p_twitch:'veli',p_mail:'veli'+CM,p_sablon:'Davet: iş birliği teklifi',p_konu:'PenguLive x veli',p_metin:'Merhaba Veli, iş birliği yapalım.'}); ok(r.s===200,'collab_send davet');
    const ml=ENV.MAIL_TEST.at(-1); ok(ml.to==='veli'+CM&&ml.raw.includes('Reply-To: <destek@pengulive.com>')&&ml.text.includes('PenguLive · https://pengulive.com')&&!ml.text.includes('istemiyor'),'davet maili + cevap adresi + alt satır (istemiyorum yok)');
    ok((await rpc('collab_send',{p_password:PW,p_mail:'veli'+CM,p_sablon:'Davet: iş birliği teklifi',p_konu:'Tekrar',p_metin:'Merhaba tekrar davet.'})).s===400,'30 gün içinde ikinci davet engellendi');
    r=await rpc('collab_list',{p_password:PW}); const vv=r.b.list.find(x=>x.mail==='veli'+CM); ok(vv&&vv.durum==='davet'&&vv.mail_sayi===1&&r.b.bugun>=1,'davet listede');
    ok((await rpc('collab_set',{p_password:PW,p_id:vv.id,p_durum:'sirada'})).s===400,'davette sıraya al yok');
    // Yayıncı davete cevap yazdı → destek@ maili sunucuya gelir → durum kendiliğinden "cevap"
    let fw=null; const rr='From: "Veli" <Veli'+CM+'>\r\nMessage-ID: <abc123@mail.gmail.com>\r\nSubject: Re: PenguLive x veli\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n'+Buffer.from('Kabul ediyorum, konuşalım!\r\n\r\nOn Tue wrote:\r\n> eski\r\n','utf8').toString('latin1');
    await WORKER.email({from:'veli'+CM,to:'destek@pengulive.com',raw:new Blob([Buffer.from(rr,'latin1')]).stream(),forward:async(t)=>{fw=t}},ENV,{waitUntil(){}});
    r=await rpc('collab_list',{p_password:PW}); const v2=r.b.list.find(x=>x.mail==='veli'+CM);
    ok(fw==='pengulive.destek@gmail.com'&&v2.durum==='cevap'&&v2.cevap==='Kabul ediyorum, konuşalım!'&&v2.mail_sayi===1,'cevap maili gelince durum kendiliğinden "Cevap geldi" + Gmail\'e iletildi');
    ok((await rpc('collab_set',{p_password:PW,p_id:vv.id,p_durum:'cevap'})).s===400,'cevap geldi iki kez olmaz');
    r=await rpc('collab_send',{p_password:PW,p_id:vv.id,p_mail:'veli'+CM,p_sablon:'Cevap',p_konu:'Re: PenguLive x veli',p_metin:'Harika, yarın konuşalım!',p_cevap:true});
    const ml2=ENV.MAIL_TEST.at(-1); ok(r.s===200&&ml2.raw.includes('In-Reply-To: <abc123@mail.gmail.com>')&&ml2.raw.includes('References: <abc123@mail.gmail.com>'),'panelden cevap aynı mail zincirine gider');
    r=await rpc('collab_list',{p_password:PW}); ok(r.b.list.find(x=>x.mail==='veli'+CM).durum==='cevap'&&r.b.list.find(x=>x.mail==='veli'+CM).cevap_konu==='Re: PenguLive x veli','cevap verince durum değişmez');
    // Sahte: başkası yayıncı adına yazmış (gönderen uyuşmuyor) ya da doğrulama başarısız → durum/cevap değişmez ama Gmail'e gider
    let fw3=0; const sahte=(env,extra)=>WORKER.email({from:env,raw:new Blob(['From: <veli'+CM+'>\r\n'+extra+'Subject: Re: x\r\n\r\nSahte cevap metni']).stream(),forward:async()=>{fw3++}},ENV,{waitUntil(){}});
    await sahte('kotu@saldirgan.com',''); await sahte('veli'+CM,'Authentication-Results: mx.cloudflare.net; dkim=fail; spf=fail; dmarc=fail\r\n');
    r=await rpc('collab_list',{p_password:PW}); ok(fw3===2&&r.b.list.find(x=>x.mail==='veli'+CM).cevap==='Kabul ediyorum, konuşalım!','sahte gönderen cevap/durum değiştiremez');
    let fw2=null; await WORKER.email({from:'yabanci@ornek.com',raw:new Blob(['From: yabanci@ornek.com\r\nSubject: Merhaba\r\n\r\nSelam']).stream(),forward:async(t)=>{fw2=t}},ENV,{waitUntil(){}});
    ok(fw2==='pengulive.destek@gmail.com','tanımadığımız kişinin maili de Gmail\'e gider');
    ok((await rpc('collab_set',{p_password:PW,p_id:vv.id,p_durum:'istemiyor'})).s===400,'mail istemiyor tuşu yok');
    r=await rpc('collab_mails',{p_password:PW,p_id:vv.id}); ok(r.b.length===3&&r.b[1].sablon==='gelen','collab_mails (giden + gelen + cevap)');
    ok((await rpc('collab_kit',{p_password:'',p_id:vv.id})).s>=400,'kit linki sadece yönetici');
    r=await rpc('collab_kit',{p_password:PW,p_id:vv.id}); const kc=r.b&&r.b.code; ok(r.s===200&&/^[a-z0-9]{9}$/.test(kc)&&r.b.link.endsWith('/kit/?k='+kc),'kit linki oluştu');
    ok((await rpc('collab_kit',{p_password:PW,p_id:vv.id})).b.code===kc,'kit linki hep aynı');
    r=await rpc('kit_check',{p_k:kc}); ok(r.s===200&&r.b.twitch==='veli'&&r.b.ad==='Veli','kit linki açılıyor (kanal sabit)');
    ok((await rpc('kit_check',{p_k:'yanliskod123'})).s===404,'yanlış kit linki açılmaz');
    await rpc('collab_delete',{p_password:PW,p_id:vv.id});
    ok((await rpc('kit_check',{p_k:kc})).s===404,'silinen yayıncının kit linki kapanır');
  }
  // ✏️ Ana sayfa yazıları
  ok((await rpc('site_set_texts',{p_password:'',p_tr:{'top-2':'x'}})).s>=400,'yazılar sadece yönetici');
  r=await rpc('site_set_texts',{p_password:PW,p_tr:{'top-2':'Yeni **başlık**','kötü anahtar':'x','top-3':'  '},p_en:{'top-2':'New title'}});
  ok(r.s===200&&r.b.tr['top-2']==='Yeni **başlık**'&&!r.b.tr['kötü anahtar']&&r.b.tr['top-3']===''&&r.b.en['top-2']==='New title','yazılar kaydedildi (hatalı anahtar atıldı, boş yazı = gizle)');
  r=await rpc('site_status'); ok(r.b.metinler&&r.b.metinler.tr['top-2']==='Yeni **başlık**','site yeni yazıyı görüyor');
  await rpc('site_set_texts',{p_password:PW,p_tr:{},p_en:{}}); r=await rpc('site_status'); ok(Object.keys(r.b.metinler.tr).length===0,'yazılar varsayılana döndü');
  // 🔔 Çıkınca haber ver
  ok((await rpc('notify_join',{p_mail:'kotu',p_ios:true})).s===400,'haber: mail hatalı');
  ok((await rpc('notify_join',{p_mail:'a@b.co'})).s===400,'haber: cihaz seçilmedi');
  if (!REMOTE) {
    const NM='haber'+Date.now()+'@ornek.com';
    r=await rpc('notify_join',{p_mail:NM,p_ios:true,p_pc:true}); const om=ENV.MAIL_TEST.at(-1);
    ok(r.s===200&&r.b==='onay'&&om.to===NM&&/haber\/\?t=[a-z0-9]{24}/.test(om.text),'haber: onay maili gitti');
    const tk=om.text.match(/t=([a-z0-9]{24})/)[1];
    let st=(await rpc('notify_stats',{p_password:PW})).b; ok(st.ios===0&&st.bekleyen>=1,'haber: onaylanmadan listede sayılmaz');
    r=await rpc('notify_confirm',{p_t:tk}); ok(r.s===200&&r.b.join()==='ios,pc','haber: onaylandı');
    ok((await rpc('notify_confirm',{p_t:'yanlis'+'x'.repeat(20)})).s===404,'haber: yanlış onay linki');
    st=(await rpc('notify_stats',{p_password:PW})).b; ok(st.ios>=1&&st.ios_kalan>=1&&st.android===0,'haber: sayılar');
    ok((await rpc('notify_send',{p_password:'',p_plat:'ios',p_konu:'K',p_metin:'Merhaba çıktı!'})).s>=400,'haber gönder sadece yönetici');
    const N1=ENV.MAIL_TEST.length; r=await rpc('notify_send',{p_password:PW,p_plat:'ios',p_konu:'PenguLive App Store\'da!',p_metin:'Merhaba, PenguLive çıktı!'});
    ok(r.s===200&&r.b.kalan===0&&ENV.MAIL_TEST.length>N1&&/cik=/.test(ENV.MAIL_TEST.at(-1).text),'haber: çıktı maili (çıkma linkiyle)');
    r=await rpc('notify_send',{p_password:PW,p_plat:'ios',p_konu:'K2',p_metin:'Merhaba tekrar çıktı!'}); ok(r.b.gonderilen===0,'haber: aynı kişiye ikinci kez gitmez');
    ok((await rpc('notify_leave',{p_t:tk})).s===200,'haber: listeden çıktı');
    st=(await rpc('notify_stats',{p_password:PW})).b; ok(st.pc_kalan===0,'haber: çıkınca listede yok');
  }
  // 🎮 Oyun skorları
  ok((await rpc('game_score',{p_ad:'a',p_skor:10,p_sure:5000})).s===400,'oyun: takma ad kısa');
  ok((await rpc('game_score',{p_ad:'amk123',p_skor:10,p_sure:5000})).s===400,'oyun: kaba ad engellendi');
  ok((await rpc('game_score',{p_ad:'Hileci',p_skor:5000,p_sure:3000})).s===400,'oyun: imkânsız skor reddedildi');
  if (!REMOTE) {
    r=await rpc('game_score',{p_ad:'Pengu Usta',p_skor:42,p_sure:8000}); ok(r.s===200&&r.b.sira>=1,'oyun: skor kaydedildi');
    ok((await rpc('game_score',{p_ad:'picnic',p_skor:5,p_sure:2000})).s===200,'oyun: masum ad engellenmez');
    r=await rpc('game_top'); ok(r.b.some(x=>x.ad==='Pengu Usta'&&x.skor===42),'oyun: tabloda');
    r=await rpc('game_admin',{p_password:PW,p_sil:'Pengu Usta'}); ok(!r.b.some(x=>x.ad==='Pengu Usta'),'oyun: panelden silindi');
    await rpc('game_admin',{p_password:PW,p_sil:'picnic'});
  }
  // 📰 Rehber yazıları
  ok((await rpc('post_save',{p_password:'',p_baslik:'Deneme başlığı',p_metin:'x'.repeat(60)})).s>=400,'yazı sadece yönetici');
  ok((await rpc('post_save',{p_password:PW,p_baslik:'Kısa',p_metin:'x'.repeat(60)})).s===400,'yazı başlığı kısa');
  r=await rpc('post_save',{p_password:PW,p_baslik:'Twitch ve Kick\'te aynı anda yayın nasıl yapılır?',p_ozet:'Özet',p_metin:'## Giriş\n\nBu bir deneme yazısıdır ve en az elli harf uzunluğundadır, değil mi?',p_gizli:true});
  ok(r.s===200&&r.b==='twitch-ve-kickte-ayni-anda-yayin-nasil-yapilir','yazı kaydedildi (Türkçe harfler adrese çevrildi)');
  const PS=r.b; ok((await rpc('post_get',{p_slug:PS})).s===404,'taslak yazı sitede görünmez');
  r=await rpc('post_admin_list',{p_password:PW}); const pp=r.b.find(x=>x.slug===PS); ok(pp&&pp.gizli===1,'yazı panelde taslak');
  ok((await rpc('post_save',{p_password:PW,p_id:pp.id,p_baslik:pp.baslik,p_metin:pp.metin,p_slug:PS,p_gizli:false})).s===200,'yazı yayınlandı');
  r=await rpc('post_get',{p_slug:PS}); ok(r.s===200&&/Giriş/.test(r.b.metin),'yazı sitede');
  r=await rpc('post_list'); ok(r.b.some(x=>x.slug===PS)&&!('metin' in r.b[0]),'yazı listede (metinsiz)');
  ok((await rpc('post_save',{p_password:PW,p_baslik:'Başka bir başlık burada',p_metin:'y'.repeat(60),p_slug:PS})).s===400,'aynı adres iki kez olmaz');
  ok((await rpc('post_save',{p_password:PW,p_baslik:'Başka bir başlık burada',p_metin:'y'.repeat(60),p_slug:'../kotu'})).s===400,'hatalı adres reddedilir');
  await rpc('post_delete',{p_password:PW,p_id:pp.id}); ok((await rpc('post_get',{p_slug:PS})).s===404,'yazı silindi');
  // 💾 Yedek + 📬 haftalık özet
  ok((await rpc('backup_now',{p_password:''})).s>=400,'yedek sadece yönetici');
  if (!REMOTE) {
    r=await rpc('backup_now',{p_password:PW}); ok(r.s===200&&r.b.satir>0,'yedek alındı');
    const bl=(await rpc('backup_list',{p_password:PW})).b; ok(bl.length>=1&&bl[0].id===r.b.id,'yedek listede');
    r=await rpc('backup_get',{p_password:PW,p_id:bl[0].id}); ok(r.s===200&&Array.isArray(r.b.tablolar.site_streamers)&&r.b.tablolar.site_faq.length>0,'yedek indirildi (tablolar içinde)');
    ok((await rpc('backup_get',{p_password:PW,p_id:'../x'})).s===404,'hatalı yedek adı');
    r=await rpc('site_weekly_test',{p_password:PW}); ok(r.s===200&&/Ziyaret/.test(r.b)&&/İndirme/.test(r.b),'haftalık özet metni');
    let sch=0; const N0=ENV.MAIL_TEST.length; await WORKER.scheduled({cron:'0 6 * * 1'},ENV,{waitUntil(p){sch++;return p}}); await new Promise(r=>setTimeout(r,300));
    ok(sch===1&&ENV.MAIL_TEST.length===N0+1&&/haftalık özet/.test(ENV.MAIL_TEST.at(-1).subject),'pazartesi görevi: yedek + özet maili');
  }
  // 👤 Yayıncı profil sayfası
  r=await rpc('site_streamer',{p_slug:'feyzask'}); ok(r.s===200&&r.b.twitch==='feyzask'||r.s===404,'profil: vitrindeki yayıncı');
  ok((await rpc('site_streamer',{p_slug:'yok-boyle-biri-123'})).s===404,'profil: olmayan yayıncı 404');
  ok((await rpc('site_streamer',{p_slug:'../x'})).s===404,'profil: hatalı ad 404');
  // 💡 Öneriler
  ok((await rpc('idea_add',{p_metin:'kısa'})).s===400,'öneri çok kısa');
  ok((await rpc('idea_add',{p_metin:'şuraya bak https://spam.com çok güzel'})).s===400,'öneride link olmaz');
  ok((await rpc('idea_vote',{p_id:999999})).s===400,'olmayan öneriye oy olmaz');
  if (!REMOTE) {
    ok((await rpc('idea_add',{p_metin:'Sohbette emoji büyütme olsun lütfen'})).s===200,'öneri gönderildi');
    r=await rpc('idea_list'); ok(r.s===200&&!r.b.some(x=>/emoji büyütme/.test(x.metin)),'onaysız öneri sitede görünmez');
    ok((await rpc('idea_admin_list',{p_password:''})).s>=400,'öneri paneli sadece yönetici');
    r=await rpc('idea_admin_list',{p_password:PW}); const id=r.b.find(x=>/emoji büyütme/.test(x.metin)); ok(id&&id.durum==='bekliyor','öneri panelde bekliyor');
    ok((await rpc('idea_vote',{p_id:id.id})).s===400,'onaysız öneriye oy olmaz');
    ok((await rpc('idea_set',{p_password:PW,p_id:id.id,p_durum:'acik',p_cevap:'Güzel fikir!'})).s===200,'öneri yayınlandı');
    r=await rpc('idea_vote',{p_id:id.id}); ok(r.s===200&&r.b.oy===1&&r.b.yeni,'oy verildi');
    r=await rpc('idea_vote',{p_id:id.id}); ok(r.s===200&&r.b.oy===1&&!r.b.yeni,'aynı kişi iki kez oy veremez');
    r=await rpc('idea_list'); const pub=r.b.find(x=>x.id===id.id); ok(pub&&pub.oy===1&&pub.cevap==='Güzel fikir!','öneri sitede görünüyor');
    ok((await rpc('idea_set',{p_password:PW,p_id:id.id,p_durum:'kotu'})).s===400,'öneri kötü durum');
    await rpc('idea_delete',{p_password:PW,p_id:id.id}); r=await rpc('idea_list'); ok(!r.b.some(x=>x.id===id.id),'öneri silindi');
  }
  ok((await rpc('tpl_save',{p_password:PW,p_ad:'Test şablon',p_konu:'K',p_metin:'Merhaba {ad}'})).s===200,'tpl_save');
  r=await rpc('collab_list',{p_password:PW}); const tt=r.b.tpl.find(x=>x.ad==='Test şablon'); ok(!!tt,'şablon eklendi');
  await rpc('tpl_delete',{p_password:PW,p_id:tt.id}); await rpc('collab_delete',{p_password:PW,p_id:cc.id});
  r=await rpc('collab_list',{p_password:PW}); ok(!r.b.tpl.some(x=>x.ad==='Test şablon')&&!r.b.list.some(x=>x.id===cc.id),'şablon / kişi silindi');
}
ok((await rpc('ping',{})).s===200,'ping');
if (!REMOTE) { for(let i=0;i<20;i++) await rpc('is_admin',{p_password:'yanlis'+i}); r=await rpc('is_admin',{p_password:PW}); ok(r.s===429,'şifre deneme kilidi'); }
// 🔗 Resmi hesap bağlantısı (Kick)
r=await rpc('baglan_oturum'); ok(r.s===200&&/^[A-Za-z0-9_-]{43}$/.test(r.b.c),'baglan_oturum');
const CIH=r.b.c;
r=await rpc('kick_durum',{p_c:CIH}); ok(r.s===200&&r.b.bagli===false,'kick_durum bağlı değil');
r=await rpc('kick_durum',{p_c:'kisa'}); ok(r.s===200&&r.b.bagli===false,'kick_durum hatalı numara');
r=await rpc('kick_kaydet',{p_c:CIH,p_title:'x'}); ok(r.s===400&&/bağlantı yok/.test(JSON.stringify(r.b)),'kick_kaydet bağlantısız reddedilir');
r=await rpc('kick_cikis',{p_c:CIH}); ok(r.s===200&&r.b===true,'kick_cikis');
{ const p=await raw('/baglan/kick/basla?c=kisa'); const t=await p.text(); ok(p.status>=400&&/<html/.test(t),'baglan/kick/basla hatalı numara'); }
{ const p=await raw('/baglan/kick/donus?state=yok&code=x'); ok(p.status>=400,'baglan/kick/donus bilinmeyen state'); }
{ const p=await raw('/baglan/kick/olay',{method:'POST',body:'{}'}); ok(p.status===200,'baglan/kick/olay'); }
r=await rpc('kick_ara',{p_q:'a'}); ok(r.s===200&&Array.isArray(r.b)&&r.b.length===0,'kick_ara kısa arama');
r=await rpc('tw_ara',{p_c:CIH,p_q:'just'}); ok(r.s===400,'tw_ara bağlantısız');
r=await rpc('kumanda_durum',{p_c:CIH}); ok(r.s===200&&r.b.bagli===false,'kumanda_durum bağlantısız');
r=await rpc('kumanda_yayinda',{p_c:CIH,p_state:{a:1}}); ok(r.s===200&&Array.isArray(r.b.cmds)&&r.b.cmds.length===0,'kumanda_yayinda bağlantısız');
r=await rpc('kumanda_komut',{p_c:CIH,p_cmd:{t:'test',k:'sub'}}); ok(r.s===400,'kumanda_komut bağlantısız');
r=await rpc('tw_durum',{p_c:CIH}); ok(r.s===200&&r.b.bagli===false,'tw_durum bağlı değil');
r=await rpc('tw_kaydet',{p_c:CIH,p_title:'x'}); ok(r.s===400&&/bağlantı yok/.test(JSON.stringify(r.b)),'tw_kaydet bağlantısız reddedilir');
r=await rpc('tw_cikis',{p_c:CIH}); ok(r.s===200&&r.b===true,'tw_cikis');
{ const p=await raw('/baglan/twitch/basla?c=kisa'); ok(p.status>=400,'baglan/twitch/basla hatalı numara'); }
TAMAM=true;
