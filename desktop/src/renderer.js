/* PenguLive — renderer */
(() => {
  const STORE_KEY = 'dualchat:settings';
  const defaults = {
    twitch: '',
    kick: '',
    layout: 'horizontal', // horizontal = yan yana, vertical = alt alta
    swapped: false,
    show: { twitch: true, kick: true },
    timeoutSecs: 0,
    modBarOpen: true,
    zoom: { twitch: 1, kick: 1 },
    pinned: false,
    opacity: 100,
  };

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      return {
        ...defaults,
        ...s,
        show: { ...defaults.show, ...(s.show || {}) },
        zoom: { ...defaults.zoom, ...(s.zoom || {}) },
      };
    } catch {
      return { ...defaults };
    }
  }
  const state = load();
  const save = () => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch {}
  };

  const PLATFORMS = {
    twitch: {
      chatUrl: (c) => `https://www.twitch.tv/popout/${encodeURIComponent(c)}/chat?popout=&darkpopout`, // darkpopout = koyu tema
    },
    kick: {
      chatUrl: (c) => `https://kick.com/popout/${encodeURIComponent(c)}/chat`,
    },
  };

  const $ = (s, r = document) => r.querySelector(s);
  const panesEl = $('#panes');
  const splitter = $('#splitter');

  // Kullanıcı "twitch.tv/kanal" veya "kick.com/kanal" yapıştırsa bile kanal adını çıkar
  function cleanChannel(v) {
    v = (v || '').trim();
    const m = v.match(/(?:twitch\.tv|kick\.com)\/(?:popout\/)?([^/?#\s]+)/i);
    if (m) v = m[1];
    return v.replace(/^@/, '').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase();
  }

  // ---------- Paneller ----------
  const panes = {};
  for (const p of Object.keys(PLATFORMS)) {
    const el = $(`#pane-${p}`);
    panes[p] = {
      el,
      body: $('.pane-body', el),
      placeholder: $('.placeholder', el),
      chan: $('.chan', el),
      status: $('.status', el),
      view: null,
    };
    el.querySelectorAll('[data-act]').forEach((b) =>
      b.addEventListener('click', () => paneAction(p, b.dataset.act))
    );
  }

  function ensureView(p) {
    const pane = panes[p];
    if (pane.view) return pane.view;
    const wv = document.createElement('webview');
    wv.setAttribute('partition', 'persist:dualchat');
    wv.setAttribute('allowpopups', '');
    wv.setAttribute('webpreferences', 'contextIsolation=yes');
    // Panele tıklanınca klavye de panele geçsin (Windows'ta bazen kutu seçili görünüp yazı gitmiyor)
    wv.addEventListener('focus', () => { try { window.dualChat.focusGuest(wv.getWebContentsId()); } catch {} });
    wv.addEventListener('did-start-loading', () => (pane.status.textContent = 'yükleniyor…'));
    wv.addEventListener('did-stop-loading', () => (pane.status.textContent = ''));
    wv.addEventListener('did-fail-load', (e) => {
      if (e.errorCode !== -3) {
        pane.status.textContent = 'bağlantı hatası';
        if (e.isMainFrame !== false) reportError('chat-acilmadi', `${p === 'twitch' ? 'Twitch' : 'Kick'}: ${e.errorDescription || e.errorCode} (${state[p]})`);
      }
    });
    wv.addEventListener('render-process-gone', () => reportError('chat-coktu', `${p === 'twitch' ? 'Twitch' : 'Kick'} paneli çöktü (${state[p]})`));
    wv.addEventListener('console-message', (e) => {
      if (typeof e.message === 'string' && e.message.startsWith('__PENGU_PICK__')) {
        try { onPick(p, JSON.parse(e.message.slice(14))); } catch {}
      }
      // 🔔 Abone, hediye abone, bit, Kicks, takip, baskın
      if (typeof e.message === 'string' && e.message.startsWith('__PENGU_EVENT__')) {
        try { const ev = JSON.parse(e.message.slice(15)); if (ev.p === p) addEvent(ev); } catch {}
      }
      // Twitch / Kick'in kendi mod tuşlarıyla yapılan işlem (çöp kutusu, ban, timeout): mod log'a yaz
      if (typeof e.message === 'string' && e.message.startsWith('__PENGU_MODACT__')) {
        try {
          const a = JSON.parse(e.message.slice(16));
          if (!['timeout', 'ban', 'untimeout', 'unban', 'delete'].includes(a.action) || !canMod(p)) return;
          window.dualChat.modAction({ client: clientId(), twitch: accounts.twitch, kick: accounts.kick, platform: p, action: a.action, target: a.target, secs: a.action === 'timeout' ? Number(a.secs) || null : null, ok: true, source: 'pc-site' }).catch(() => {});
        } catch {}
      }
    });
    wv.addEventListener('dom-ready', () => {
      try { wv.setZoomFactor(state.zoom[p]); } catch {}
      applyComposer(p);
      // Sayfa (ve giriş çerezleri) hazır olunca mod mu diye bak
      setTimeout(() => checkMod(p), 2500);
      setTimeout(() => updateViewers(p), 3000);
    });
    pane.body.appendChild(wv);
    pane.view = wv;
    return wv;
  }

  function openChat(p) {
    const pane = panes[p];
    const channel = state[p];
    pane.chan.textContent = channel ? '· ' + channel : '';
    $('.viewers', pane.el).textContent = '';
    $('.cat', pane.el).textContent = '';
    if (!channel) {
      if (pane.view) { pane.view.remove(); pane.view = null; }
      pane.placeholder.classList.remove('hidden');
      return;
    }
    pane.placeholder.classList.add('hidden');
    if (modStatus[p] !== 'pending' && pane.view && pane.view.getAttribute('src') !== PLATFORMS[p].chatUrl(channel)) {
      modStatus[p] = 'pending'; // yeni kanal: yetki yeniden sorulacak
      applyModUi();
    }
    const url = PLATFORMS[p].chatUrl(channel);
    const wv = ensureView(p);
    if (wv.getAttribute('src') !== url) wv.setAttribute('src', url);
    else wv.reload();
  }

  // ---- ✏️ Mesaj kutusu: normalde kapalı, tüm alan mesajlara kalır ----
  const compose = { twitch: false, kick: false };
  function applyComposer(p) {
    const wv = panes[p].view;
    if (!wv) return;
    const on = compose[p] ? 'true' : 'false';
    // Sayfa betiği henüz yüklenmediyse kısa aralıklarla tekrar dener
    wv.executeJavaScript(`(function t(n){ if (window.__penguComposer) window.__penguComposer(${on}); else if (n < 20) setTimeout(function(){ t(n + 1); }, 250); })(0)`).catch(() => {});
    $('[data-act="compose"]', panes[p].el)?.classList.toggle('on', compose[p]);
  }

  // ---- 🔗 Resmi hesap bağlantısı (Kick / Twitch resmi API) ----
  // Bilgisayarda sadece bağlantı numarası saklanır; kendi kanalında başlık / kategori bununla kaydedilir
  const RES_KEY = 'penguchat:resmiCihaz';
  const RES_OP = { kick: 'kick', twitch: 'tw' };
  const resmi = {
    st: { twitch: null, kick: null },
    async cihaz(create) {
      let c = ''; try { c = localStorage.getItem(RES_KEY) || ''; } catch {}
      if (!c && create) {
        const r = await window.dualChat.resmiRpc('baglan_oturum', {});
        if (!r.ok || !r.data || !r.data.c) throw new Error(r.err || 'Sunucuya ulaşılamadı');
        c = r.data.c; try { localStorage.setItem(RES_KEY, c); } catch {}
      }
      return c;
    },
    async durum(p) {
      const c = await this.cihaz(false);
      if (!c) return (this.st[p] = { bagli: false });
      const r = await window.dualChat.resmiRpc(RES_OP[p] + '_durum', { p_c: c });
      return (this.st[p] = r.ok ? r.data : { bagli: false, hata: true });
    },
    async op(p, name, a = {}) {
      const r = await window.dualChat.resmiRpc(RES_OP[p] + '_' + name, { p_c: await this.cihaz(false), ...a });
      if (!r.ok) { if (/bağlantı yok/.test(r.err || '')) this.st[p] = { bagli: false }; throw new Error(r.err || 'hata'); }
      return r.data;
    },
    async baglan(p) {
      const ok = await window.dualChat.resmiBaglan(p, await this.cihaz(true));
      await this.durum(p);
      return ok && this.st[p] && this.st[p].bagli;
    },
    async cikis(p) { try { await this.op(p, 'cikis'); } catch {} this.st[p] = { bagli: false }; },
  };
  // Açık kanal bağlı hesabın kendi kanalı mı (resmi yol sadece kendi kanalına izin veriyor)
  const resmiOwn = (p) => {
    const r = resmi.st[p];
    if (!r || !r.bagli) return false;
    const ch = String(state[p] || '').toLowerCase().replace(p === 'kick' ? /_/g : /$^/, '-');
    return !ch || ch === String(r.slug || '').toLowerCase();
  };

  // ---- 🏷️ Yayın başlığı / kategori: giriş yapılmış hesabın kendi kanalı (chat sayfası üzerinden) ----
  const info = { p: null, cat: null, timer: null };
  const infoName = { twitch: 'Twitch', kick: 'Kick' };
  const infoMsg = (t, cls) => { const m = $('#infoMsg'); m.textContent = t || ''; m.className = 'dlg-note' + (cls ? ' ' + cls : ''); };
  const infoErr = (e) => (e === 'login' ? `${infoName[info.p]}'e giriş yapılmamış. Önce ${infoName[info.p]} chat'inde hesabına giriş yap.` : e);
  async function infoRun(op, a) {
    const wv = panes[info.p] && panes[info.p].view;
    if (!wv) return { ok: false, err: 'Önce chat\'i aç' };
    return wv.executeJavaScript(`window.__penguInfoRun ? window.__penguInfoRun(${JSON.stringify(op)}, ${JSON.stringify(a || {})}) : { ok: false, err: 'Chat sayfası hazır değil, biraz bekleyip tekrar dene' }`).catch((e) => ({ ok: false, err: String(e.message || e) }));
  }
  function infoSetCat(c) {
    info.cat = c;
    $('#infoCat').classList.toggle('hidden', !c);
    $('#infoQ').classList.toggle('hidden', !!c);
    $('#infoCatName').textContent = c ? '🎮 ' + c.name : '';
    $('#infoHits').innerHTML = '';
  }
  // Yazılan başlık / kategori saklanır: pencere kapanıp açılınca kaybolmasın
  const infoDraftGet = (p) => { try { return JSON.parse(localStorage.getItem('penguchat:liveInfo:' + p) || 'null'); } catch { return null; } };
  const infoKeep = (dirty) => { try { localStorage.setItem('penguchat:liveInfo:' + info.p, JSON.stringify({ title: $('#infoTitleIn').value, cat: info.cat || null, dirty })); } catch {} };
  $('#infoTitleIn').addEventListener('input', () => infoKeep(true));
  async function openInfo(p) {
    info.p = p;
    $('#infoHead').textContent = `🏷️ ${infoName[p]} başlık / kategori`;
    $('#infoSave').textContent = `${infoName[p]}'te kaydet`;
    $('#infoTitleIn').value = '';
    $('#infoQ').value = '';
    $('#infoWho').textContent = 'Giriş yaptığın hesabın kanalını değiştirir.';
    infoSetCat(null);
    infoMsg('Okunuyor…');
    $('#infoDlg').classList.remove('hidden');
    await resmi.durum(p);
    const dr = infoDraftGet(p);
    let r;
    if (resmiOwn(p)) {
      try { const d = await resmi.op(p, 'bilgi'); r = { ok: true, data: { ...d, me: d.ch } }; } catch (e) { r = { ok: false, err: e.message }; }
    } else if (resmi.st[p] && resmi.st[p].bagli) r = await infoRun('get'); // editör: başkasının kanalı
    else {
      if (dr) { $('#infoTitleIn').value = dr.title || ''; infoSetCat(dr.cat || null); }
      $('#infoSave').textContent = `🔗 Önce ${infoName[p]}'e bağlan`;
      return infoMsg(`Başlık / kategori için bir kere ${infoName[p]}'e resmi bağlan (Kaydet'e bas, açılan pencerede "İzin ver").`, '');
    }
    if (!r.ok) {
      if (dr) { $('#infoTitleIn').value = dr.title || ''; infoSetCat(dr.cat || null); }
      return infoMsg(infoErr(r.err), 'err');
    }
    // Kaydedilmemiş yazı varsa o gelir; yoksa platformdaki, o da boşsa son kaydedilen
    if (dr && dr.dirty) { $('#infoTitleIn').value = dr.title || ''; infoSetCat(dr.cat || null); }
    else { $('#infoTitleIn').value = r.data.title || (dr && dr.title) || ''; infoSetCat(r.data.cat || (dr && dr.cat) || null); }
    if (r.data.me) $('#infoWho').textContent = `Kanal: ${r.data.me}`;
    infoMsg('');
  }
  $('#infoCatChange').addEventListener('click', () => { infoSetCat(null); infoKeep(true); $('#infoQ').focus(); });
  $('#infoQ').addEventListener('input', () => {
    clearTimeout(info.timer);
    const q = $('#infoQ').value.trim();
    if (q.length < 2) { $('#infoHits').innerHTML = ''; return; }
    info.timer = setTimeout(async () => {
      let r;
      if (resmi.st[info.p] && resmi.st[info.p].bagli && !resmiOwn(info.p)) r = await infoRun('search', { q });
      else { try { r = { ok: true, data: await resmi.op(info.p, 'ara', { p_q: q }) }; } catch { r = { ok: false }; } }
      const box = $('#infoHits');
      box.innerHTML = '';
      (r.ok ? r.data : []).forEach((h) => {
        const b = document.createElement('button');
        b.textContent = '🎮 ' + h.name;
        b.addEventListener('click', () => { infoSetCat(h); infoKeep(true); });
        box.appendChild(b);
      });
    }, 350);
  });
  $('#infoSave').addEventListener('click', async () => {
    const title = $('#infoTitleIn').value.trim();
    if (!title) return infoMsg('Başlığı yaz.', 'err');
    $('#infoSave').disabled = true;
    const p = info.p;
    if (!resmi.st[p] || !resmi.st[p].bagli) {
      infoKeep(true);
      infoMsg(`${infoName[p]} izin penceresi açıldı…`);
      let ok = false;
      try { ok = await resmi.baglan(p); } catch (e) { infoMsg(String(e.message || e), 'err'); }
      $('#infoSave').disabled = false;
      if (!ok) return infoMsg(`${infoName[p]}'e bağlanılmadı. Tekrar Kaydet'e basıp açılan pencerede "İzin ver" de.`, 'err');
      $('#infoSave').textContent = `${infoName[p]}'te kaydet`;
      return infoMsg(`✓ ${infoName[p]}'e bağlandın. Şimdi Kaydet'e bas.`, 'ok');
    }
    infoMsg('Kaydediliyor…');
    let r;
    if (resmiOwn(p)) {
      try { await resmi.op(p, 'kaydet', { p_title: title, p_cat: info.cat && info.cat.id ? String(info.cat.id) : '' }); r = { ok: true }; }
      catch (e) { r = { ok: false, err: /bağlantı yok/.test(e.message) ? `${infoName[p]} bağlantısı düştü. Kaydet'e tekrar bas, yeniden bağlan.` : e.message }; }
    } else r = await infoRun('save', { title, cat: info.cat }); // editör: başkasının kanalı
    $('#infoSave').disabled = false;
    if (r.ok) { infoKeep(false); infoMsg(`✓ ${infoName[info.p]}'te kaydedildi`, 'ok'); }
    else infoMsg(infoErr(r.err), 'err');
  });

  function paneAction(p, act) {
    const pane = panes[p];
    switch (act) {
      case 'compose':
        compose[p] = !compose[p];
        applyComposer(p);
        $('[data-act="compose"]', pane.el)?.classList.toggle('on', compose[p]);
        break;
      case 'chat':
        openChat(p);
        break;
      case 'info':
        openInfo(p);
        break;
      case 'zoom-in':
      case 'zoom-out': {
        const z = state.zoom[p] + (act === 'zoom-in' ? 0.1 : -0.1);
        state.zoom[p] = Math.round(Math.min(2, Math.max(0.5, z)) * 10) / 10;
        save();
        if (pane.view) try { pane.view.setZoomFactor(state.zoom[p]); } catch {}
        pane.status.textContent = `%${Math.round(state.zoom[p] * 100)}`;
        setTimeout(() => { if (pane.status.textContent.startsWith('%')) pane.status.textContent = ''; }, 1200);
        break;
      }
    }
  }

  // ---------- Link çubuğu ----------
  // Linkten platformu ve kanalı bulur. Düz kanal adı yazılırsa iki platforma birden uygulanır.
  function parseTargets(text) {
    const found = {};
    const re = /(?:https?:\/\/)?(?:www\.|m\.)?(twitch\.tv|kick\.com)\/(?:popout\/)?([A-Za-z0-9_-]+)/gi;
    let m;
    while ((m = re.exec(text))) {
      const p = m[1].toLowerCase().startsWith('twitch') ? 'twitch' : 'kick';
      found[p] = m[2].toLowerCase();
    }
    if (!Object.keys(found).length) {
      const name = cleanChannel(text);
      if (name) { found.twitch = name; found.kick = name; }
    }
    return found;
  }

  const linkInput = $('#linkInput');
  const linkHint = $('#linkHint');
  let hintTimer;
  function hint(msg, cls) {
    linkHint.textContent = msg;
    linkHint.className = 'hint ' + (cls || '');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => (linkHint.textContent = ''), 3000);
  }

  function applyLink() {
    const targets = parseTargets(linkInput.value);
    const keys = Object.keys(targets);
    if (!keys.length) { hint('Link anlaşılamadı', 'err'); return; }
    for (const p of keys) {
      state[p] = targets[p];
      if (!state.show[p]) state.show[p] = true;
      openChat(p);
    }
    save(); applyLayout();
    hint(keys.map((p) => `${p === 'twitch' ? 'Twitch' : 'Kick'}: ${targets[p]}`).join(' · ') + ' açıldı', 'ok');
    linkInput.value = '';
  }

  $('#linkForm').addEventListener('submit', (e) => { e.preventDefault(); applyLink(); });
  // Link yapıştırılınca Enter'a basmadan otomatik aç
  linkInput.addEventListener('paste', () => setTimeout(() => {
    if (/(twitch\.tv|kick\.com)\//i.test(linkInput.value)) applyLink();
  }, 0));

  // ---------- Yerleşim ----------
  function applyLayout() {
    panesEl.classList.toggle('horizontal', state.layout === 'horizontal');
    panesEl.classList.toggle('vertical', state.layout === 'vertical');
    panesEl.classList.toggle('swapped', state.swapped);
    $('#layoutBtn').textContent = state.layout === 'horizontal' ? '⇅ Alt alta yap' : '⇆ Yan yana yap';
    $('#layoutBtn').title = state.layout === 'horizontal' ? 'Şu an: yan yana (alt alta yap)' : 'Şu an: alt alta (yan yana yap)';

    const both = state.show.twitch && state.show.kick;
    panes.twitch.el.classList.toggle('hidden', !state.show.twitch);
    panes.kick.el.classList.toggle('hidden', !state.show.kick);
    splitter.classList.toggle('hidden', !both);
    $('#toggleTwitch').classList.toggle('active', state.show.twitch);
    $('#toggleKick').classList.toggle('active', state.show.kick);
  }

  $('#layoutBtn').addEventListener('click', () => {
    state.layout = state.layout === 'horizontal' ? 'vertical' : 'horizontal';
    save(); applyLayout();
  });
  $('#swapBtn').addEventListener('click', () => {
    state.swapped = !state.swapped;
    save(); applyLayout();
  });
  for (const p of ['twitch', 'kick']) {
    const btn = $(p === 'twitch' ? '#toggleTwitch' : '#toggleKick');
    btn.addEventListener('click', () => {
      const other = p === 'twitch' ? 'kick' : 'twitch';
      // En az bir panel açık kalsın
      if (state.show[p] && !state.show[other]) state.show[other] = true;
      state.show[p] = !state.show[p];
      save(); applyLayout();
    });
  }

  // ---------- Pencere ayarları ----------

  // Saydamlık ayarı kaldırıldı: önceden düşürüldüyse pencereyi tam görünür yap

  // ---------- Menü ----------
  const menu = $('#menu');
  const onMenuAction = async (e) => {
    const action = e.target.closest('button')?.dataset.action;
    if (action === 'reload-all') { openChat('twitch'); openChat('kick'); }
    if (action === 'check-update') { manualCheck = true; window.dualChat.checkUpdates(); }
    if (action === 'privacy') openPrivacy();
    if (action === 'login-twitch') window.dualChat.openLogin('twitch');
    if (action === 'login-kick') window.dualChat.openLogin('kick');
    for (const p of ['twitch', 'kick']) {
      const name = p === 'kick' ? 'Kick' : 'Twitch';
      if (action === 'logout-' + p && confirm(name + ' hesabından (' + (accounts[p] || '') + ') çıkılsın mı?')) {
        await window.dualChat.logoutOne(p); accounts[p] = ''; saveAccounts(); openChat(p);
      }
      if (action === 'switch-' + p) { await window.dualChat.logoutOne(p); accounts[p] = ''; saveAccounts(); window.dualChat.openLogin(p); }
    }
    for (const p of ['twitch', 'kick']) {
      if (action !== 'resmi-' + p) continue;
      const name = p === 'kick' ? 'Kick' : 'Twitch';
      if (resmi.st[p] && resmi.st[p].bagli) {
        if (confirm(name + ' resmi bağlantısı kaldırılsın mı? Başlık / kategori için tekrar bağlanman gerekir.')) await resmi.cikis(p);
      } else {
        try { if (await resmi.baglan(p)) alert('✅ ' + name + ' hesabın resmi olarak bağlandı.'); } catch (err) { alert(String(err.message || err)); }
      }
    }
    if (action === 'logout' && confirm('Twitch ve Kick hesaplarından çıkış yapılsın mı?')) {
      await window.dualChat.logoutAll();
      openChat('twitch'); openChat('kick');
    }
  };
  menu.addEventListener('click', onMenuAction);
  // 🔧 Ayarlar: Renk, Güncelleme, Çıkış tek pencerede
  // ---------- 🔔 Etkinlikler ----------
  const EV = window.PenguEvents;
  const evStore = EV.makeStore(150);
  const EV_KEY = 'penguchat:events';
  try { evStore.load(JSON.parse(localStorage.getItem(EV_KEY) || '[]')); } catch {}
  const feedEl = $('#feed'), feedList = $('#feedList'), feedBadge = $('#feedBadge');
  let feedUnseen = 0;
  const PLAT_HTML = {
    // Gerçek logolar (img/logo-*.png)
    twitch: '<img src="img/logo-twitch.png" alt="" />',
    kick: '<img src="img/logo-kick.png" alt="" />',
    streamlabs: '<img src="img/logo-streamlabs.png" alt="" />',
  };
  const PLAT_NAME = { twitch: 'Twitch', kick: 'Kick', streamlabs: 'Streamlabs' };
  const hhmm = (t) => new Date(t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  function evRow(e, fresh) {
    const row = document.createElement('div');
    row.className = 'ev' + (fresh ? ' new' : '') + (['giftbomb', 'raid', 'donation'].includes(e.type) || (e.type === 'bits' && e.amount >= 500) ? ' big' : '');
    const plat = document.createElement('span');
    plat.className = 'plat ' + e.p;
    plat.title = PLAT_NAME[e.p] || '';
    plat.innerHTML = PLAT_HTML[e.p] || ''; // sabit simge (kullanıcıdan gelen yazı değil)
    const body = document.createElement('div');
    body.className = 'body';
    const line = document.createElement('div');
    line.className = 'line';
    const ico = document.createElement('span'); ico.className = 'ico'; ico.textContent = EV.ICON[e.type] || '•';
    const user = document.createElement('span'); user.className = 'user'; user.textContent = e.user;
    line.append(ico, user, ' ' + EV.describe(e));
    body.appendChild(line);
    if (e.msg) { const m = document.createElement('div'); m.className = 'msg'; m.textContent = '“' + String(e.msg).slice(0, 300) + '”'; body.appendChild(m); }
    const time = document.createElement('span'); time.className = 'time'; time.textContent = hhmm(e.at);
    row.append(plat, body, time);
    return row;
  }
  function renderFeed(freshCount = 0) {
    feedList.textContent = '';
    if (!evStore.list.length) {
      const d = document.createElement('div'); d.className = 'feed-empty';
      d.textContent = 'Henüz etkinlik yok. Abone, hediye abone, bit, Kicks, bağış ve takipler burada görünür.';
      feedList.appendChild(d);
      return;
    }
    evStore.list.forEach((e, i) => feedList.appendChild(evRow(e, i < freshCount)));
  }
  function syncFeedBadge() {
    feedBadge.textContent = feedUnseen > 99 ? '99+' : String(feedUnseen);
    feedBadge.classList.toggle('hidden', !feedUnseen || !feedEl.classList.contains('hidden'));
  }
  let evSaveT = null;
  function addEvent(ev) {
    if (!evStore.add(ev)) return;
    if (feedEl.classList.contains('hidden')) feedUnseen++;
    // Sadece yeni satırı en üste ekle (bütün listeyi baştan çizmek yoğun anlarda takılma yapıyordu)
    if (!feedList.querySelector('.ev')) feedList.textContent = '';
    feedList.prepend(evRow(evStore.list[0], true));
    while (feedList.children.length > evStore.list.length) feedList.lastChild.remove();
    syncFeedBadge();
    clearTimeout(evSaveT);
    evSaveT = setTimeout(() => { try { localStorage.setItem(EV_KEY, JSON.stringify(evStore.list)); } catch {} }, 1000);
  }
  window.__penguAddEvent = addEvent; // test için
  function setFeedOpen(open) {
    feedEl.classList.toggle('hidden', !open);
    $('#feedBtn').classList.toggle('active', open);
    if (open) feedUnseen = 0;
    syncFeedBadge();
    state.feedOpen = open;
    save();
  }
  $('#feedBtn').addEventListener('click', () => setFeedOpen(feedEl.classList.contains('hidden')));
  $('#feedClose').addEventListener('click', () => setFeedOpen(false));
  $('#feedClear').addEventListener('click', () => {
    if (!evStore.list.length || !confirm('Etkinlik listesi temizlensin mi?')) return;
    evStore.clear();
    try { localStorage.removeItem(EV_KEY); } catch {}
    renderFeed();
  });
  renderFeed();
  setFeedOpen(!!state.feedOpen);

  // Streamlabs: bağışlar + Twitch takipleri (token sadece bu bilgisayarda)
  const SL_KEY = 'penguchat:slToken';
  const slState = $('#slState');
  const SL_TEXT = { connecting: 'Streamlabs bağlanıyor…', ok: '● Streamlabs', retry: 'Streamlabs tekrar bağlanıyor…', bad: 'Streamlabs token hatalı', off: '' };
  let slClose = null;
  function startStreamlabs() {
    if (slClose) { slClose(); slClose = null; }
    let tok = '';
    try { tok = localStorage.getItem(SL_KEY) || ''; } catch {}
    if (!tok) { slState.textContent = ''; return; }
    slClose = EV.connectStreamlabs(tok, addEvent, (st) => {
      slState.textContent = SL_TEXT[st] || '';
      slState.className = 'sl-state ' + st;
    });
  }
  $('#feedSetBtn').addEventListener('click', () => {
    const box = $('#feedSet');
    box.classList.toggle('hidden');
    try { $('#slToken').value = localStorage.getItem(SL_KEY) || ''; } catch {}
  });
  $('#slSave').addEventListener('click', () => {
    const v = $('#slToken').value.trim();
    try { v ? localStorage.setItem(SL_KEY, v) : localStorage.removeItem(SL_KEY); } catch {}
    $('#feedSet').classList.add('hidden');
    startStreamlabs();
  });
  $('#slOff').addEventListener('click', () => {
    try { localStorage.removeItem(SL_KEY); } catch {}
    $('#slToken').value = '';
    $('#feedSet').classList.add('hidden');
    startStreamlabs();
  });
  startStreamlabs();

  // 🔒 Gizlilik: uygulamanın içinde bir pencerede gösterilir
  const privacyDlg = $('#privacyDlg');
  function openPrivacy() {
    const body = $('#privacyBody');
    if (!body.childElementCount && window.PenguPrivacy) {
      const P = window.PenguPrivacy;
      const add = (tag, text, parent = body) => { const el = document.createElement(tag); el.textContent = text; parent.appendChild(el); return el; };
      add('p', 'Son güncelleme: ' + P.UPDATED).className = 'dlg-note';
      for (const s of P.SECTIONS) {
        if (s.h) add('h3', s.h);
        for (const t of s.p || []) add('p', t);
        if (s.list) { const ul = add('ul', ''); for (const t of s.list) add('li', t, ul); }
      }
    }
    privacyDlg.classList.remove('hidden');
    body.scrollTop = 0;
  }
  const settingsDlg = $('#settingsDlg');
  // 👤 Hesabım: bağlı hesaplar görünür; giriş penceresi kapanınca o chat yenilenir ve hesap algılanır
  const accLabel = () => {
    $('#accTwitch').textContent = accounts.twitch ? '✓ Bağlı: ' + accounts.twitch : 'Giriş yap (bir kez yeter, her kanalda geçerli)';
    $('#accKick').textContent = accounts.kick ? '✓ Bağlı: ' + accounts.kick : 'Giriş yap (bir kez yeter, her kanalda geçerli)';
    $('#accTwSwitch').classList.toggle('hidden', !accounts.twitch); $('#accTwOut').classList.toggle('hidden', !accounts.twitch);
    $('#accKkSwitch').classList.toggle('hidden', !accounts.kick); $('#accKkOut').classList.toggle('hidden', !accounts.kick);
    for (const [p, id] of [['twitch', 'Tw'], ['kick', 'Kk']]) {
      const r = resmi.st[p], name = p === 'kick' ? 'Kick' : 'Twitch';
      $('#res' + id).querySelector('b').textContent = r && r.bagli ? `✅ ${name}: resmi bağlı` : `🔗 ${name}: resmi bağlan`;
      $('#res' + id + 'S').textContent = r && r.bagli ? `${r.ad || r.slug} · kaldırmak için tıkla` : 'Başlık / kategori için (bir kere)';
    }
  };
  window.dualChat.onLoginClosed((p) => { openChat(p); });
  $('#settingsBtn').addEventListener('click', () => { accLabel(); settingsDlg.classList.remove('hidden'); Promise.all([resmi.durum('twitch'), resmi.durum('kick')]).then(accLabel); });
  settingsDlg.addEventListener('click', (e) => {
    const item = e.target.closest('.set-item');
    if (!item) return;
    settingsDlg.classList.add('hidden'); // seçilen pencere açılırken ayarlar kapansın
    onMenuAction(e);
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'F5' || (e.ctrlKey && e.key.toLowerCase() === 'r')) {
      e.preventDefault();
      openChat('twitch'); openChat('kick');
    }
  });

  // ---------- Sorun bildir ----------
  const ADMIN_KEY = 'penguchat:admin';
  const getAdmin = () => { try { return localStorage.getItem(ADMIN_KEY) || ''; } catch { return ''; } };
  const setAdmin = (v) => {
    try { v ? localStorage.setItem(ADMIN_KEY, v) : localStorage.removeItem(ADMIN_KEY); } catch {}
    refreshInboxBtn();
    if (v) checkNew(); else setBadge(0);
  };
  // 📥 tuşu: yönetici şifresi bu cihazda kayıtlıysa ya da sahibin Twitch/Kick hesabıyla girildiyse görünür.
  const OWNER_ACCOUNTS = { twitch: ['h1raeth0_'], kick: ['h1raeth0'] }; // küçük harfle
  // Uygulama içi yetkiler (📥 ekranındaki 👥 Yetkiler'den verilir; giriş yapılan Twitch/Kick adına göre)
  let roles = { modlog: false, reports: false, stats: false };
  const anyRole = () => roles.modlog || roles.reports || roles.stats;
  let rolesKey = '';
  async function refreshRoles() {
    const key = accounts.twitch + '|' + accounts.kick;
    if (key === rolesKey) return;
    rolesKey = key;
    if (!accounts.twitch && !accounts.kick) { roles = { modlog: false, reports: false, stats: false }; refreshInboxBtn(); return; }
    const r = await window.dualChat.rpc('my_roles', { p_twitch: accounts.twitch, p_kick: accounts.kick });
    if (r.ok && r.data) roles = { modlog: !!r.data.modlog, reports: !!r.data.reports, stats: !!r.data.stats };
    refreshInboxBtn();
  }
  const roleArgs = () => ({ p_twitch: accounts.twitch, p_kick: accounts.kick });
  const ownerOn = { twitch: false, kick: false };
  // Giriş yapılmış Twitch / Kick hesap adları (sorun bildirirken kullanıcı adı buradan gelir)
  // Hesap adları saklanır: uygulama yeniden açılınca "Bağlı değil" görünmesin
  const accounts = (() => { try { const j = JSON.parse(localStorage.getItem('penguchat:accounts') || '{}'); return { twitch: j.twitch || '', kick: j.kick || '' }; } catch { return { twitch: '', kick: '' }; } })();
  const saveAccounts = () => { try { localStorage.setItem('penguchat:accounts', JSON.stringify(accounts)); } catch {} };
  function refreshInboxBtn() {
    $('#inboxBtn').classList.toggle('hidden', !(getAdmin() || ownerOn.twitch || ownerOn.kick || anyRole()));
  }

  // 📥 tuşundaki yeni sorun sayısı: en son görülen sorunun numarasından büyük olanlar.
  const SEEN_KEY = 'penguchat:seenReport';
  const getSeen = () => { try { return Number(localStorage.getItem(SEEN_KEY)) || 0; } catch { return 0; } };
  function setBadge(n) {
    const b = $('#inboxBadge');
    b.textContent = n > 9 ? '9+' : String(n);
    b.classList.toggle('hidden', !n);
  }
  function markSeen(list) {
    const max = Math.max(getSeen(), ...list.map((x) => Number(x.id) || 0));
    try { localStorage.setItem(SEEN_KEY, String(max)); } catch {}
    setBadge(0);
  }
  async function checkNew() {
    const pw = getAdmin();
    if (!pw) return;
    const r = await window.dualChat.listReports(pw);
    if (r.ok) setBadge((r.data || []).filter((x) => Number(x.id) > getSeen()).length);
  }
  $('#inboxBtn').addEventListener('click', () => openInbox());
  setInterval(checkNew, 5 * 60 * 1000);

  const reportDlg = $('#reportDlg');
  const inboxDlg = $('#inboxDlg');
  const themeDlg = $('#themeDlg');
  // ---- 🎨 Renk teması ----
  function applyTheme() {
    const t = window.PenguTheme.themeFrom(state.themeColor);
    const r = document.documentElement.style;
    r.setProperty('--bg', t.bg); r.setProperty('--panel', t.panel); r.setProperty('--panel-2', t.panel2);
    r.setProperty('--input', t.input); r.setProperty('--hover', t.hover); r.setProperty('--border', t.border); r.setProperty('--muted', t.muted); r.setProperty('--text', t.text);
    const cur = String(state.themeColor || window.PenguTheme.DEFAULT).toLowerCase();
    $('#themeSwatches').querySelectorAll('.swatch').forEach((b) => b.classList.toggle('active', b.dataset.color === cur));
    $('#themeCustom').value = cur;
    if (document.activeElement !== $('#themeHex')) $('#themeHex').value = cur;
  }
  function setTheme(color) { state.themeColor = color; save(); applyTheme(); }
  $('#themeSwatches').innerHTML = window.PenguTheme.PRESETS.map(([name, c]) => {
    const t = window.PenguTheme.themeFrom(c);
    return `<button class="swatch" data-color="${c}" title="${name}" style="background:linear-gradient(135deg, ${t.panel}, ${t.bg});color:${t.text};${t.text === '#ffffff' ? '' : 'text-shadow:none;'}">${name}</button>`;
  }).join('');
  $('#themeSwatches').addEventListener('click', (e) => { const b = e.target.closest('.swatch'); if (b) setTheme(b.dataset.color); });
  $('#themeCustom').addEventListener('input', (e) => setTheme(e.target.value));
  $('#themeReset').addEventListener('click', () => setTheme(window.PenguTheme.DEFAULT));
  // Renk kodu yazarak (#ff8800 ya da #f80): doğru yazılınca hemen uygulanır
  const normHex = (v) => {
    let m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(v || '').trim());
    if (!m) return null;
    const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
    return '#' + h.toLowerCase();
  };
  $('#themeHex').addEventListener('input', (e) => {
    const c = normHex(e.target.value);
    e.target.classList.toggle('bad', !!e.target.value && !c);
    if (c && /^#?([0-9a-f]{6})$/i.test(e.target.value.trim())) setTheme(c);
  });
  $('#themeHex').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const c = normHex(e.target.value);
    e.target.classList.toggle('bad', !c);
    if (c) setTheme(c);
  });
  $('#themeBtn').addEventListener('click', () => themeDlg.classList.remove('hidden'));
  applyTheme();
  for (const d of [reportDlg, inboxDlg, themeDlg, $('#settingsDlg'), $('#privacyDlg'), $('#infoDlg')]) {
    d.addEventListener('click', (e) => {
      if (e.target === d || e.target.closest('[data-close]')) d.classList.add('hidden');
    });
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { reportDlg.classList.add('hidden'); inboxDlg.classList.add('hidden'); themeDlg.classList.add('hidden'); $('#settingsDlg').classList.add('hidden'); $('#privacyDlg').classList.add('hidden'); $('#infoDlg').classList.add('hidden'); }
  });

  function reportHint(text, cls) {
    const h = $('#reportHint');
    h.textContent = text || '';
    h.className = 'hint' + (cls ? ' ' + cls : '');
  }
  // Bu cihazın gizli kimliği: kişi kendi gönderdiği sorunların durumunu görebilsin diye.
  const TOKEN_KEY = 'penguchat:reporterToken';
  function myToken(create) {
    let t = '';
    try { t = localStorage.getItem(TOKEN_KEY) || ''; } catch {}
    if (!t && create) {
      t = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, '');
      try { localStorage.setItem(TOKEN_KEY, t); } catch {}
    }
    return t;
  }
  const STATUS = {
    bekliyor: '📨 Gönderildi',
    onaylandi: '📋 Sırada',
    cozuldu: '✅ Çözüldü',
    reddedildi: '❌ Reddedildi',
  };
  // Durumlar sadece ileri gider: çözülen / reddedilen kilitlenir
  const NEXT = {
    bekliyor: ['onaylandi', 'reddedildi'],
    onaylandi: ['cozuldu'],
    cozuldu: [],
    reddedildi: [],
  };
  // Yönetici düğmelerinin yazısı
  const ACTION = { onaylandi: '➡️ Sıraya al', cozuldu: '✅ Çözüldü', reddedildi: '❌ Reddet' };
  const stBadge = (st) => `<span class="st st-${esc(STATUS[st] ? st : 'bekliyor')}">${STATUS[st] || STATUS.bekliyor}</span>`;

  // Cevap / durum değişikliği görüldü mü? (sorun no → son görülen güncelleme zamanı)
  const MINE_SEEN_KEY = 'penguchat:mineSeen';
  const getMineSeen = () => { try { return JSON.parse(localStorage.getItem(MINE_SEEN_KEY) || '{}'); } catch { return {}; } };
  const isNews = (x, seen) => x.status !== 'bekliyor' && seen[x.id] !== x.updated_at;
  function setMineDot(on) {
    for (const id of ['#reportDot', '#mineDot']) $(id).classList.toggle('hidden', !on);
  }
  async function checkMine() {
    const t = myToken(false);
    if (!t) return;
    const r = await window.dualChat.myReports(t);
    if (!r.ok) return;
    const seen = getMineSeen();
    setMineDot((r.data || []).some((x) => isNews(x, seen)));
  }
  setInterval(checkMine, 5 * 60 * 1000);
  setTimeout(checkMine, 4000);

  function showTab(tab) {
    reportDlg.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $('#tabNew').classList.toggle('hidden', tab !== 'new');
    $('#tabMine').classList.toggle('hidden', tab !== 'mine');
    if (tab === 'mine') loadMine();
    else focusField($('#reportText'));
  }
  reportDlg.querySelector('.tabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.tab')?.dataset.tab;
    if (tab) showTab(tab);
  });
  async function loadMine() {
    const box = $('#tabMine');
    const t = myToken(false);
    if (!t) { box.innerHTML = '<div class="empty">Bu cihazdan henüz sorun bildirmedin.</div>'; return; }
    box.innerHTML = '<div class="empty">Yükleniyor…</div>';
    const r = await window.dualChat.myReports(t);
    if (!r.ok) { box.innerHTML = `<div class="empty">Yüklenemedi: ${esc(r.error)}</div>`; return; }
    const list = r.data || [];
    const seen = getMineSeen();
    box.innerHTML = list.length
      ? list.map((x) => `<div class="rep">
          <div class="rep-meta">${stBadge(x.status)}<span>${esc(fmtDate(x.created_at))}</span>${isNews(x, seen) ? '<span class="dot-new"></span>' : ''}</div>
          <div class="rep-msg">${esc(x.message)}</div>
          ${x.status === 'reddedildi' && x.admin_note ? `<div class="rep-note"><b>Red sebebi:</b>${esc(x.admin_note)}</div>` : ''}
        </div>`).join('')
      : '<div class="empty">Bu cihazdan henüz sorun bildirmedin.</div>';
    // Görüldü olarak işaretle
    const next = {};
    for (const x of list) next[x.id] = x.updated_at;
    try { localStorage.setItem(MINE_SEEN_KEY, JSON.stringify(next)); } catch {}
    setMineDot(false);
  }

  // Klavyeyi chat panelinden geri alıp kutuya ver
  async function focusField(el) {
    document.querySelectorAll('webview').forEach((wv) => { try { wv.blur(); } catch {} });
    if (document.activeElement && document.activeElement.tagName === 'WEBVIEW') document.activeElement.blur();
    await window.dualChat.focusHost();
    el.focus();
    // Bazı Windows makinelerinde odak bir an sonra chat'e geri kaçıyor: kısa süre sonra tekrar dene
    setTimeout(() => { if (document.activeElement !== el) { window.dualChat.focusHost().then(() => el.focus()); } }, 120);
  }
  // Bir pencere (sorun bildir, yönetim) açıkken chat panelleri tıklama / klavye almasın
  const dialogs = [...document.querySelectorAll('.dlg-wrap')];
  function syncDialogState() {
    const open = dialogs.some((d) => !d.classList.contains('hidden'));
    document.body.classList.toggle('dialog-open', open);
    if (open) {
      document.querySelectorAll('webview').forEach((wv) => { try { wv.blur(); } catch {} });
      window.dualChat.focusHost();
    } else if (document.activeElement && document.activeElement !== document.body && !document.activeElement.closest('.toolbar, .actionbar, .modbar')) {
      document.activeElement.blur(); // kapanan pencerede kalan kutu klavyeyi tutmasın
    }
  }
  const dlgObserver = new MutationObserver(syncDialogState);
  dialogs.forEach((d) => dlgObserver.observe(d, { attributes: true, attributeFilter: ['class'] }));
  // Pencere içindeki herhangi bir kutuya odaklanılınca (Tab ile de) klavyeyi garantile
  for (const d of dialogs) {
    d.addEventListener('focusin', (e) => {
      const f = e.target.closest && e.target.closest('textarea, input:not([readonly])');
      if (f && !f.__penguFocusing) { f.__penguFocusing = true; window.dualChat.focusHost().finally(() => { f.__penguFocusing = false; }); }
    });
  }
  // Pencerelerdeki bir kutuya tıklanınca da odağı garantile
  for (const d of [reportDlg, inboxDlg]) {
    d.addEventListener('mousedown', (e) => {
      const f = e.target.closest('textarea, input:not([readonly])');
      if (f) { e.preventDefault(); focusField(f); }
    });
  }
  $('#reportBtn').addEventListener('click', () => openReport());
  // Kullanıcı adı elle yazılmaz: giriş yapılan Twitch / Kick hesabından gelir (trollemeyi önler)
  function accountText() {
    return [accounts.twitch && 'Twitch: ' + accounts.twitch, accounts.kick && 'Kick: ' + accounts.kick].filter(Boolean).join(' · ');
  }
  function fillAccounts() {
    const t = accountText();
    $('#reportContact').value = t || 'Giriş yapılmamış';
    $('#reportContact').classList.toggle('bad', !t);
  }
  function openReport() {
    // Her açılışta boş başlasın
    $('#reportText').value = '';
    reportHint('');
    $('#reportSend').disabled = false;
    fillAccounts();
    ['twitch', 'kick'].forEach(checkMod); // hesap adlarını tazele
    reportDlg.classList.remove('hidden');
    // Cevap geldiyse doğrudan "Bildirdiklerim"i aç
    showTab($('#reportDot').classList.contains('hidden') ? 'new' : 'mine');
  }
  $('#reportSend').addEventListener('click', async () => {
    const message = $('#reportText').value.trim();
    if (!message) { reportHint('Önce sorunu yaz.', 'err'); return; }
    const contact = accountText();
    if (!contact) { reportHint('Sorun bildirmek için chat\'ten Twitch ya da Kick\'e giriş yap.', 'err'); return; }
    $('#reportSend').disabled = true;
    reportHint('Gönderiliyor…');
    const r = await window.dualChat.sendReport({ message, contact, token: myToken(true) });
    $('#reportSend').disabled = false;
    if (!r.ok) { reportHint('Gönderilemedi: ' + r.error, 'err'); reportError('sorun-gonderilemedi', r.error); return; }
    $('#reportText').value = '';
    reportHint('Gönderildi! Durumunu "Bildirdiklerim"den takip edebilirsin 🐧', 'ok');
    focusField($('#reportText'));
  });

  // Gizli giriş: 🐧 logosuna 3 saniye içinde 5 kez tıkla.
  let brandClicks = [];
  $('#brand').addEventListener('click', () => {
    const now = Date.now();
    brandClicks = brandClicks.filter((t) => now - t < 3000).concat(now);
    if (brandClicks.length >= 5) { brandClicks = []; openInbox(); }
  });

  const inboxList = $('#inboxList');
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function fmtDate(iso) {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function showLogin(err) {
    $('#inboxCount').textContent = '';
    $('#inboxTabs').classList.add('hidden');
    $('#inboxLogout').classList.add('hidden');
    $('#inboxRefresh').classList.add('hidden');
    inboxList.innerHTML = `<form class="empty" id="adminForm">
        <p>Yönetici şifresini gir.</p>
        <input id="adminPw" type="password" placeholder="Şifre" autocomplete="off" />
        <button class="btn primary" type="submit">Giriş</button>
        <p class="hint ${err ? 'err' : ''}">${esc(err || '')}</p>
      </form>`;
    $('#adminPw').focus();
    $('#adminForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pw = $('#adminPw').value;
      if (!pw) return;
      const r = await window.dualChat.reportIsAdmin(pw);
      if (!r.ok) return showLogin(r.error);
      if (r.data !== true) return showLogin('Şifre yanlış');
      setAdmin(pw);
      loadInbox();
    });
  }
  // Hangi sekmeyi kim görür: yönetici hepsini, yetkili kişi kendine verilenleri
  function tabAllowed(t) {
    if (getAdmin()) return true;
    return { reports: roles.reports, mod: roles.modlog }[t] || false; // log, roles, maint: sadece yönetici
  }
  function showTabs() {
    $('#inboxTabs').querySelectorAll('.tab').forEach((b) => {
      b.classList.toggle('hidden', !tabAllowed(b.dataset.itab));
      b.classList.toggle('active', b.dataset.itab === inboxTab);
    });
  }
  async function loadInbox() {
    const pw = getAdmin();
    if (!pw && !anyRole()) return showLogin();
    if (!tabAllowed(inboxTab)) inboxTab = ['reports', 'mod'].find(tabAllowed) || 'reports';
    showTabs();
    $('#inboxLogout').classList.toggle('hidden', !pw);
    $('#inboxRefresh').classList.remove('hidden');
    $('#inboxTabs').classList.remove('hidden');
    inboxList.innerHTML = '<div class="empty">Yükleniyor…</div>';
    if (inboxTab === 'log') return loadLog(pw);
    if (inboxTab === 'mod') return loadModLog(pw);
    if (inboxTab === 'roles') return loadRoles(pw);
    if (inboxTab === 'pro') return loadPro(pw);
    if (inboxTab === 'maint') return loadMaint();
    if (inboxTab === 'ann') return loadAnn();
    if (inboxTab === 'errors') return loadErrors(pw);
    const r = pw ? await window.dualChat.listReports(pw) : await window.dualChat.rpc('role_reports', roleArgs());
    if (!r.ok) {
      if (r.error === 'Şifre yanlış') return failed(r);
      inboxList.innerHTML = `<div class="empty">Yüklenemedi: ${esc(r.error)}</div>`;
      return;
    }
    const list = r.data || [];
    if (pw) markSeen(list);
    $('#inboxCount').textContent = list.length ? `${list.length} sorun` : '';
    if (!list.length) { inboxList.innerHTML = '<div class="empty">Henüz gelen sorun yok 🎉</div>'; return; }
    inboxList.innerHTML = list.map((x) => `<div class="rep" data-id="${Number(x.id)}" data-status="${esc(x.status || 'bekliyor')}" data-note="${esc(x.admin_note || '')}">
        <div class="rep-meta">${stBadge(x.status)}<b>${esc(x.contact || 'İsimsiz')}</b><span>${esc(fmtDate(x.created_at))}</span>
          <span>${esc(x.platform || '')} · v${esc(x.app_version || '?')}</span><div class="spacer"></div>
          ${pw ? `<button class="btn mini" data-del="${Number(x.id)}" title="Sil">🗑</button>` : ''}</div>
        <div class="rep-msg">${esc(x.message)}</div>
        ${x.status === 'reddedildi' && x.admin_note ? `<div class="rep-note"><b>Red sebebi:</b>${esc(x.admin_note)}</div>` : ''}
        <div class="rep-acts">
          ${(NEXT[x.status] || NEXT.bekliyor).map((st) => `<button class="btn mini" data-st="${st}">${ACTION[st]}</button>`).join('')}
          ${(NEXT[x.status] || NEXT.bekliyor).length ? '' : '<span class="hint">🔒 Kesinleşti</span>'}
          <span class="hint act-hint"></span>
        </div>
        <div class="rep-edit hidden">
          <textarea maxlength="1000" placeholder="Red sebebi — örn: Bu sorun uygulamayla değil, internetinle ilgili."></textarea>
          <div class="row"><span class="hint"></span><div class="spacer"></div><button class="btn mini" data-cancel>Vazgeç</button><button class="btn mini primary" data-save>Reddet</button></div>
        </div>
      </div>`).join('');
  }
  inboxList.addEventListener('click', async (e) => {
    const card = e.target.closest('.rep');
    const delId = e.target.closest('[data-del]')?.dataset.del;
    if (delId) {
      if (!confirm('Bu sorun silinsin mi?')) return;
      const r = await window.dualChat.deleteReport(getAdmin(), delId);
      if (!r.ok) { alert('Silinemedi: ' + r.error); return; }
      return loadInbox();
    }
    if (!card) return;
    const edit = card.querySelector('.rep-edit');
    const stBtn = e.target.closest('[data-st]');
    const save = async (st, note, hintEl) => {
      hintEl.textContent = 'Kaydediliyor…';
      hintEl.className = 'hint';
      const r = getAdmin()
        ? await window.dualChat.setReportStatus(getAdmin(), card.dataset.id, st, note)
        : await window.dualChat.rpc('role_set_status', { ...roleArgs(), p_id: Number(card.dataset.id), p_status: st, p_note: note });
      if (!r.ok) { hintEl.textContent = 'Kaydedilemedi: ' + r.error; hintEl.className = 'hint err'; return; }
      loadInbox();
    };
    if (stBtn) {
      const st = stBtn.dataset.st;
      if (!(NEXT[card.dataset.status] || NEXT.bekliyor).includes(st)) return;
      if (st !== 'reddedildi') return save(st, '', card.querySelector('.act-hint')); // tek tık
      // Reddet: sebep kutusunu aç
      edit.classList.remove('hidden');
      edit.querySelector('.hint').textContent = '';
      edit.querySelector('textarea').focus();
      return;
    }
    if (e.target.closest('[data-cancel]')) { edit.classList.add('hidden'); return; }
    if (e.target.closest('[data-save]')) {
      const note = edit.querySelector('textarea').value.trim();
      const hint = edit.querySelector('.hint');
      if (!note) { hint.textContent = 'Red sebebini yaz.'; hint.className = 'hint err'; return; }
      save('reddedildi', note, hint);
    }
  });
  // ---- 📜 Log ve 📊 İstatistik (sadece yönetici) ----
  let inboxTab = 'reports';
  $('#inboxTabs').addEventListener('click', (e) => {
    const t = e.target.closest('[data-itab]')?.dataset.itab;
    if (!t) return;
    inboxTab = t;
    $('#inboxTabs').querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.itab === t));
    loadInbox();
  });
  const LOG_KIND = {
    gonderildi: '📨 Gönderildi',
    onaylandi: '📋 Sıraya alındı',
    cozuldu: '✅ Çözüldü',
    reddedildi: '❌ Reddedildi',
    silindi: '🗑 Silindi',
  };
  function failed(r) {
    if (r.error === 'Şifre yanlış') {
      if (getAdmin()) { setAdmin(''); showLogin('Şifre değişmiş, yeniden gir.'); return true; }
      inboxList.innerHTML = '<div class="empty">Bu bölüm için yetkin yok.</div>';
      return true;
    }
    const missing = /\(404\)/.test(r.error) ? ' — Supabase\'e log SQL\'i çalıştırılmamış olabilir.' : '';
    inboxList.innerHTML = `<div class="empty">Yüklenemedi: ${esc(r.error)}${missing}</div>`;
    return true;
  }
  async function loadLog(pw) {
    const r = await window.dualChat.reportLog(pw);
    if (!r.ok) return failed(r);
    const list = r.data || [];
    $('#inboxCount').textContent = list.length ? `${list.length} kayıt` : '';
    inboxList.innerHTML = list.length
      ? list.map((x) => `<div class="log-row"><span class="t">${esc(fmtDate(x.at))}</span><span class="k">${LOG_KIND[x.kind] || esc(x.kind)}</span>
          <span class="d"><b>${esc(x.contact || 'İsimsiz')}</b> · ${esc(x.message || '')}${x.note ? `<small>Sebep: ${esc(x.note)}</small>` : ''}</span></div>`).join('')
      : '<div class="empty">Henüz kayıt yok.</div>';
  }
  function fmtDur(secs) {
    if (!secs) return '';
    if (secs % 86400 === 0) return secs / 86400 + ' gün';
    if (secs % 3600 === 0) return secs / 3600 + ' saat';
    if (secs % 60 === 0) return secs / 60 + ' dk';
    return secs + ' sn';
  }
  async function loadModLog(pw) {
    const r = pw ? await window.dualChat.modLog(pw) : await window.dualChat.rpc('role_mod_log', roleArgs());
    if (!r.ok) return failed(r);
    renderModLog(r.data || [], inboxList, $('#inboxCount'));
  }
  // "android 14 · SM-A546B" → "android · SM-A546B"
  const devLabel = (pl) => { const [a, m] = String(pl || '').split(' · '); return a.split(' ')[0] + (m ? ' · ' + m : ''); };
  const SOURCE = { 'pc-app': '💻 PC · uygulama tuşu', 'pc-site': '💻 PC · sitenin kendi tuşu', 'tel-app': '📱 Telefon · uygulama tuşu', 'tel-site': '📱 Telefon · sitenin kendi tuşu' };
  const MOD_KIND = { ban: '⛔ Ban', untimeout: '↩ Timeout kaldırıldı', unban: '↩ Ban kaldırıldı', delete: '🗑 Mesaj silindi' };
  function renderModLog(list, box, countEl) {
    countEl.textContent = list.length ? `${list.length} işlem` : '';
    // Sonradan geri alınmış cezaları bul (liste yeniden eskiye sıralı)
    const undoneAfter = new Set();
    const undone = new Set();
    for (const x of list) {
      const key = x.platform + '|' + String(x.target).toLowerCase();
      if (x.action === 'untimeout' || x.action === 'unban') undoneAfter.add(key + '|' + (x.action === 'unban' ? 'ban' : 'timeout'));
      else if (undoneAfter.has(key + '|' + x.action) || (x.platform === 'kick' && undoneAfter.has(key + '|ban'))) undone.add(x.id);
    }
    box.innerHTML = list.length
      ? list.map((x) => {
          const who = (x.platform === 'twitch' ? x.mod_twitch : x.mod_kick) || x.mod_twitch || x.mod_kick || '?';
          const canUndo = (x.action === 'timeout' || x.action === 'ban') && x.ok !== false && !undone.has(x.id);
          return `<div class="log-row ${undone.has(x.id) ? 'undone' : ''}"><span class="t">${esc(fmtDate(x.at))}</span>
            <span class="k">${MOD_KIND[x.action] || '⏱ Timeout ' + esc(fmtDur(x.secs))}</span>
            <span class="d"><b>${esc(x.target)}</b> · ${x.platform === 'twitch' ? 'Twitch' : 'Kick'}<small>mod: ${esc(who)}${x.source ? ' · ' + esc(SOURCE[x.source] || x.source) : ''}${x.ok === false ? ' · ✗ gönderilemedi' : ''}${undone.has(x.id) ? ' · geri alındı' : ''}</small></span>
            ${canUndo ? `<button class="btn mini undo" data-undo="${esc(x.action)}" data-p="${esc(x.platform)}" data-t="${esc(x.target)}" title="Bu cezayı kaldır">↩ Geri al</button>` : ''}</div>`;
        }).join('')
      : '<div class="empty">Henüz mod işlemi yok. (Uygulamanın içinde yapılan timeout / ban / mesaj silme kaydedilir.)</div>';
  }
  inboxList.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-undo]');
    if (!b) return;
    const p = b.dataset.p, user = b.dataset.t, act = b.dataset.undo;
    const name = p === 'twitch' ? 'Twitch' : 'Kick';
    if (!panes[p].view || !state[p]) { alert(`Geri almak için önce ${name} chat'ini aç (ceza atılan kanalı).`); return; }
    if (!canMod(p)) { alert(`${name} kanalında mod değilsin, ceza kaldırılamaz.`); return; }
    if (!confirm(`${user} için ${act === 'ban' ? 'ban' : 'timeout'} ${name}'te kaldırılsın mı?`)) return;
    // Twitch: /untimeout ya da /unban; Kick: /unban ikisini de kaldırır
    const cmd = p === 'twitch' && act === 'timeout' ? `/untimeout ${user}` : `/unban ${user}`;
    b.disabled = true;
    const err = await sendCommand(p, cmd);
    window.dualChat.modAction({ client: clientId(), twitch: accounts.twitch, kick: accounts.kick, platform: p, action: act === 'ban' ? 'unban' : 'untimeout', target: user, secs: null, ok: !err }).catch(() => {});
    if (err) { alert('Geri alınamadı: ' + err); b.disabled = false; reportError('geri-al', `${name}: ${err}`); return; }
    setTimeout(loadInbox, 600);
  });
  // ---- 👥 Yetkiler (sadece yönetici) ----
  const ROLE_LABEL = { modlog: '🛡️ Mod log', reports: '📥 Sorunlar', stream: '📡 Yayın (telefon)' };
  async function loadRoles(pw) {
    const r = await window.dualChat.rpc('list_roles', { p_password: pw });
    if (!r.ok) return failed(r);
    const list = r.data || [];
    $('#inboxCount').textContent = list.length ? `${list.length} kişi` : '';
    const boxes = (x) => ['modlog', 'reports', 'stream'].map((k) => `<label><input type="checkbox" data-role="${k}" ${x && x['can_' + k] ? 'checked' : ''}/> ${ROLE_LABEL[k]}</label>`).join(' ');
    inboxList.innerHTML = `<div class="role-add" id="roleAdd">
        <select id="roleP"><option value="twitch">Twitch</option><option value="kick">Kick</option></select>
        <input type="text" id="roleU" placeholder="kullanıcı adı" spellcheck="false" />
        ${boxes(null)}
        <button class="btn mini primary" id="roleSave">Yetki ver</button>
        <span class="hint" id="roleHint"></span>
      </div>
      <p class="dlg-note">Kanal modluğu Twitch / Kick'ten otomatik okunur; buradaki yetkiler sadece bu uygulama içindir. Kutuları kaldırınca yetki silinir.</p>
      ${list.length ? `<table class="roles"><tr><th>Platform</th><th>Kullanıcı</th><th>Yetkiler</th></tr>
        ${list.map((x) => `<tr data-p="${esc(x.platform)}" data-u="${esc(x.username)}"><td>${x.platform === 'twitch' ? 'Twitch' : 'Kick'}</td><td><b>${esc(x.username)}</b></td><td>${boxes(x)}</td></tr>`).join('')}</table>`
        : '<div class="empty">Henüz kimseye yetki verilmedi.</div>'}`;
  }
  // ⭐ Pro (sadece yönetici): web paneldeki Pro sekmesinin aynısı
  let proMonths = 0;
  async function loadPro(pw) {
    const r = await window.dualChat.rpc('list_pro', { p_password: pw });
    if (!r.ok) {
      if (/404/.test(r.error)) { inboxList.innerHTML = '<div class="empty">⭐ Pro sunucuda henüz kurulmadı (supabase/pro.sql).</div>'; return; }
      return failed(r);
    }
    const users = (r.data && r.data.users) || [];
    const open = !(r.data && r.data.open === false);
    const now = Date.now();
    const active = users.filter((u) => !u.until || new Date(u.until) > now);
    const soon = active.filter((u) => u.until && new Date(u.until) - now < 7 * 86400000);
    $('#inboxCount').textContent = `${active.length} Pro`;
    const tag = (u) => {
      if (!u.until) return '<span class="pro-tag inf">♾️ Süresiz</span>';
      const left = new Date(u.until) - now;
      if (left <= 0) return '<span class="pro-tag end">⛔ Bitti</span>';
      const days = Math.ceil(left / 86400000);
      return days <= 3 ? `<span class="pro-tag warn">⚠️ ${days} gün kaldı</span>` : `<span class="pro-tag ok">${new Date(u.until).toLocaleDateString('tr-TR')} · ${days} gün</span>`;
    };
    inboxList.innerHTML = `
      <div class="pro-sum"><div><b>${active.length}</b><span>Pro hesap</span></div><div><b>${soon.length}</b><span>bu hafta bitiyor</span></div><div><b>${users.length - active.length}</b><span>süresi bitmiş</span></div></div>
      <div class="pro-card"><label class="pro-open"><input type="checkbox" id="proOpen" ${open ? 'checked' : ''}/> <b>🔓 Herkese açık (test dönemi)</b></label>
        <p class="dlg-note">Açıkken herkes Pro özelliklerini ücretsiz kullanır. Ücreti başlattığın gün kapat; sadece aşağıdakiler Pro kalır.</p></div>
      <div class="role-add" id="proAdd">
        <select id="proP"><option value="twitch">Twitch</option><option value="kick">Kick</option></select>
        <input type="text" id="proU" placeholder="kullanıcı adı" spellcheck="false" />
        <select id="proM">${[[1, '1 ay'], [3, '3 ay'], [6, '6 ay'], [9, '9 ay'], [12, '1 yıl'], [0, '♾️ Süresiz (hediye)']].map(([m, l]) => `<option value="${m}" ${proMonths === m ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <input type="text" id="proNote" placeholder="not" maxlength="80" />
        <button class="btn mini primary" id="proSave">⭐ Pro ver</button>
        <span class="hint" id="proHint"></span>
      </div>
      ${users.length ? `<table class="roles"><tr><th>Platform</th><th>Kullanıcı</th><th>Bitiş</th><th>Not</th><th></th></tr>
        ${users.map((u) => `<tr data-p="${esc(u.platform)}" data-u="${esc(u.username)}"><td>${u.platform === 'twitch' ? 'Twitch' : 'Kick'}</td><td><b>${esc(u.username)}</b></td><td>${tag(u)}</td><td>${esc(u.note || '')}</td>
          <td class="pro-acts"><button class="btn mini" data-pro="1">➕ 1 ay</button><button class="btn mini" data-pro="12">➕ 1 yıl</button><button class="btn mini" data-pro="0">♾️</button><button class="btn mini" data-pro="del" title="Kaldır">🗑️</button></td></tr>`).join('')}</table>`
        : '<div class="empty">Henüz Pro verilen kimse yok.</div>'}`;
  }
  inboxList.addEventListener('change', async (e) => {
    if (e.target.id === 'proM') { proMonths = Number(e.target.value); return; }
    if (e.target.id !== 'proOpen') return;
    const on = e.target.checked;
    if (!on && !confirm('Herkese açık kapatılsın mı? Bundan sonra sadece Pro verdiklerin Pro özellikleri kullanabilir.')) { e.target.checked = true; return; }
    const r = await window.dualChat.rpc('set_pro_open', { p_password: getAdmin(), p_open: on });
    if (!r.ok) { alert('Kaydedilemedi: ' + r.error); e.target.checked = !on; return; }
    loadInbox();
  });
  inboxList.addEventListener('click', async (e) => {
    if (e.target.id === 'proSave') {
      const u = $('#proU').value.trim().replace(/^@/, '').toLowerCase();
      const hint = $('#proHint');
      if (!/^[a-z0-9_]{2,25}$/.test(u)) { hint.textContent = 'Kullanıcı adını doğru yaz.'; hint.className = 'hint err'; return; }
      const r = await window.dualChat.rpc('set_pro', { p_password: getAdmin(), p_platform: $('#proP').value, p_username: u, p_months: Number($('#proM').value), p_note: $('#proNote').value.trim() });
      if (!r.ok) { hint.textContent = 'Kaydedilemedi: ' + r.error; hint.className = 'hint err'; return; }
      loadInbox();
      return;
    }
    const act = e.target.closest('[data-pro]')?.dataset.pro;
    if (!act) return;
    const row = e.target.closest('tr[data-u]');
    const args = { p_password: getAdmin(), p_platform: row.dataset.p, p_username: row.dataset.u };
    let r;
    if (act === 'del') {
      if (!confirm(`${row.dataset.u} için Pro kaldırılsın mı?`)) return;
      r = await window.dualChat.rpc('remove_pro', args);
    } else r = await window.dualChat.rpc('set_pro', { ...args, p_months: Number(act), p_note: '' });
    if (!r.ok) { alert('Kaydedilemedi: ' + r.error); return; }
    loadInbox();
  });

  async function saveRole(platform, username, row, hintEl) {
    const get = (k) => !!row.querySelector(`[data-role="${k}"]`).checked;
    const args = {
      p_password: getAdmin(), p_platform: platform, p_username: username,
      p_modlog: get('modlog'), p_reports: get('reports'), p_stats: get('stats'),
    };
    let r = await window.dualChat.rpc('set_role', { ...args, p_stream: get('stream') });
    if (!r.ok && /404/.test(r.error)) r = await window.dualChat.rpc('set_role', args); // sunucu henüz eski
    if (!r.ok) { if (hintEl) { hintEl.textContent = 'Kaydedilemedi: ' + r.error; hintEl.className = 'hint err'; } else alert('Kaydedilemedi: ' + r.error); return false; }
    return true;
  }
  inboxList.addEventListener('click', async (e) => {
    if (e.target.id !== 'roleSave') return;
    const u = $('#roleU').value.trim().replace(/^@/, '');
    const hint = $('#roleHint');
    if (!u) { hint.textContent = 'Kullanıcı adını yaz.'; hint.className = 'hint err'; return; }
    if (!$('#roleAdd').querySelector('[data-role]:checked')) { hint.textContent = 'En az bir yetki seç.'; hint.className = 'hint err'; return; }
    if (await saveRole($('#roleP').value, u, $('#roleAdd'), hint)) loadInbox();
  });
  inboxList.addEventListener('change', async (e) => {
    const row = e.target.closest('tr[data-u]');
    if (!row || !e.target.dataset.role) return;
    if (await saveRole(row.dataset.p, row.dataset.u, row, null)) loadInbox();
  });

  $('#inboxRefresh').addEventListener('click', loadInbox);
  $('#inboxLogout').addEventListener('click', () => { setAdmin(''); showLogin(); });
  function openInbox() {
    inboxTab = 'reports';
    inboxDlg.classList.remove('hidden');
    loadInbox();
  }
  setAdmin(getAdmin());

  // ---------- Güncelleme ----------
  const updateBtn = $('#updateBtn');
  let manualCheck = false;
  // Beta süresince kullanıcıya sürüm numarası yerine "Beta" gösterilir. Beta bitince BETA = '' yap.
  const BETA = 'Beta';
  const ver = (v) => BETA || 'v' + v;
  function renderUpdate(u) {
    if (u.current) { $('#versionLabel').textContent = ver(u.current); appVersion = u.current; }
    updateBtn.classList.remove('busy');
    updateBtn.disabled = false;
    if (u.state === 'downloading') {
      updateBtn.textContent = `Güncelleme iniyor… %${u.percent || 0}`;
      updateBtn.classList.add('busy');
      updateBtn.disabled = true;
      updateBtn.classList.remove('hidden');
    } else if (u.state === 'ready') {
      updateBtn.textContent = BETA ? '⬆ Güncelle' : `⬆ Güncelle (v${u.version})`;
      updateBtn.title = 'Uygulama kapanıp yeni sürümle yeniden açılır';
      updateBtn.classList.remove('hidden');
    } else if (u.state === 'portable-available') {
      updateBtn.textContent = BETA ? '⬇ Yeni sürüm var' : `⬇ Yeni sürüm var (v${u.version})`;
      updateBtn.title = 'Yeni sürümü indir, eskisinin yerine kullan';
      updateBtn.classList.remove('hidden');
    } else {
      updateBtn.classList.add('hidden');
      if (manualCheck && u.state === 'latest') { manualCheck = false; alert(`PenguLive güncel (${ver(u.current)}).`); }
      if (manualCheck && u.state === 'error') { manualCheck = false; alert('Güncelleme kontrol edilemedi. İnternet bağlantını kontrol et.'); }
    }
  }
  window.dualChat.onUpdate(renderUpdate);
  window.dualChat.getUpdateStatus().then(renderUpdate);
  updateBtn.addEventListener('click', () => window.dualChat.installUpdate());

  // ---------- Hızlı ceza çubuğu ----------
  const modUser = $('#modUser');
  const toSecs = $('#toSecs');
  const modHint = $('#modHint');
  const targets = { twitch: false, kick: false };
  state.timeoutSecs = 0; // her açılışta 0'dan başlar (süreyi mod kendisi yazar)
  toSecs.value = state.timeoutSecs;

  // ---- İzleyici / mod modu ----
  // Her platform için: 'pending' (bakılıyor), 'mod', 'viewer' (normal izleyici), 'unknown' (anlaşılamadı)
  const modStatus = { twitch: 'pending', kick: 'pending' };
  const canMod = (p) => !!state[p] && (modStatus[p] === 'mod' || modStatus[p] === 'unknown');

  async function checkMod(p) {
    const wv = panes[p].view;
    if (!wv || !state[p]) return;
    const res = await wv
      .executeJavaScript(`window.__penguModStatus ? window.__penguModStatus(${JSON.stringify(state[p])}) : 'unknown'`)
      .catch(() => 'unknown');
    modStatus[p] = ['mod', 'viewer', 'unknown'].includes(res) ? res : 'unknown';
    applyModUi();
    const me = await wv.executeJavaScript('window.__penguMe || ""').catch(() => '');
    ownerOn[p] = OWNER_ACCOUNTS[p].includes(String(me).toLowerCase());
    // Ad boş gelirse (sayfa hazır değil) kayıtlı hesabı silme; çıkış sadece "Çıkış yap" ile
    if (me) { accounts[p] = String(me).slice(0, 40); saveAccounts(); }
    refreshInboxBtn();
    refreshRoles();
    if (!reportDlg.classList.contains('hidden')) fillAccounts();
  }
  // Sonradan modluk verilirse / alınırsa en geç 1 dakikada fark et
  setInterval(() => ['twitch', 'kick'].forEach(checkMod), 60 * 1000);

  function applyModUi() {
    const anyAccess = canMod('twitch') || canMod('kick');
    const toggle = $('#modToggle');
    // Normal izleyici: mod araçları hiç görünmez
    toggle.classList.toggle('hidden', !anyAccess);
    toggle.classList.toggle('active', anyAccess && state.modBarOpen);
    $('#modbar').classList.toggle('hidden', !(anyAccess && state.modBarOpen));
    toggle.title =
      'Mod araçları (timeout / ban) aç / kapat' +
      (['twitch', 'kick'].some((p) => modStatus[p] === 'unknown') ? ' · Yetkin otomatik anlaşılamadı' : '');
    for (const p of ['twitch', 'kick']) {
      const chip = $(p === 'twitch' ? '#tgtTwitch' : '#tgtKick');
      chip.disabled = !canMod(p);
      chip.title = canMod(p) ? `${p === 'twitch' ? 'Twitch' : 'Kick'}'te uygula` : 'Bu kanalda moderatör değilsin';
      if (!canMod(p)) targets[p] = false;
    }
    renderTargets();
  }
  $('#modToggle').addEventListener('click', () => {
    state.modBarOpen = !state.modBarOpen;
    save();
    applyModUi();
  });

  function renderTargets() {
    $('#tgtTwitch').classList.toggle('active', targets.twitch);
    $('#tgtKick').classList.toggle('active', targets.kick);
    const ok = !!cleanChannel(modUser.value) && (targets.twitch || targets.kick);
    $('#toBtn').disabled = !ok;
    $('#banBtn').disabled = !ok;
  }
  let modHintTimer;
  function modMsg(text, cls) {
    modHint.textContent = text;
    modHint.className = 'hint ' + (cls || '');
    clearTimeout(modHintTimer);
    modHintTimer = setTimeout(() => (modHint.textContent = ''), 5000);
  }

  // Chat'te bir ada tıklanınca
  function onPick(fromPlatform, { name, restream }) {
    if (!canMod('twitch') && !canMod('kick')) return; // izleyici modunda tıklama bir şey yapmaz
    modUser.value = name;
    // Restream ile Kick'e gelen mesajın sahibi aslında Twitch'te
    const p = restream ? 'twitch' : fromPlatform;
    targets.twitch = p === 'twitch' && canMod('twitch');
    targets.kick = p === 'kick' && canMod('kick');
    renderTargets();
    showRecord(name);
    msgPick = { p: fromPlatform, user: name };
    $('#delBtn').disabled = !canMod(fromPlatform);
  }
  // ---- 🗑 Seçilen mesajı sil (adına tıklanan mesaj, tıklandığı chat'te) ----
  let msgPick = null;
  $('#delBtn').addEventListener('click', async () => {
    if (!msgPick) { modMsg("Önce chat'te silinecek mesajın sahibinin adına tıkla.", 'err'); return; }
    const { p, user } = msgPick;
    const name = p === 'twitch' ? 'Twitch' : 'Kick';
    const wv = panes[p].view;
    if (!wv || !state[p]) { modMsg(`${name} chat'i açık değil.`, 'err'); return; }
    if (!canMod(p)) { modMsg(`${name} kanalında mod değilsin.`, 'err'); return; }
    const r = await wv.executeJavaScript('window.__penguDeleteMsg ? window.__penguDeleteMsg() : { ok: false, err: "sayfa hazır değil" }').catch((e) => ({ ok: false, err: String(e.message || e) }));
    if (r.ok) msgPick = null;
    else reportError('mesaj-silinemedi', `${name}: ${r.err}`);
    window.dualChat.modAction({ client: clientId(), twitch: accounts.twitch, kick: accounts.kick, platform: p, action: 'delete', target: user, secs: null, ok: !!r.ok }).catch(() => {});
    modMsg(r.ok ? `🗑 ${user} mesajı silindi (${name}).` : `🗑 Silinemedi: ${r.err}`, r.ok ? 'ok' : 'err');
  });
  // ---- Kişinin sicili: bu uygulamadan kaç timeout / ban yemiş ----
  let recTimer = null;
  let recFor = '';
  async function showRecord(name) {
    const el = $('#modRecord');
    const user = cleanChannel(name || '');
    recFor = user;
    if (!user) { el.textContent = ''; return; }
    const r = await window.dualChat.rpc('target_record', { p_target: user });
    if (recFor !== user) return; // bu arada başka biri seçildi
    if (!r.ok || !r.data) { el.textContent = ''; return; }
    const t = Number(r.data.timeouts) || 0, b = Number(r.data.bans) || 0;
    el.classList.toggle('bad', !!(t || b));
    el.textContent = t || b
      ? `📋 Sicil: ${t ? t + ' timeout' : ''}${t && b ? ' · ' : ''}${b ? b + ' ban' : ''}${r.data.last_at ? ' (son: ' + fmtDate(r.data.last_at) + ')' : ''}`
      : '📋 Temiz sicil';
  }

  $('#tgtTwitch').addEventListener('click', () => { if (canMod('twitch')) targets.twitch = !targets.twitch; renderTargets(); });
  $('#tgtKick').addEventListener('click', () => { if (canMod('kick')) targets.kick = !targets.kick; renderTargets(); });
  $('#modClear').addEventListener('click', () => { modUser.value = ''; showRecord(''); msgPick = null; targets.twitch = targets.kick = false; renderTargets(); });
  modUser.addEventListener('input', () => {
    clearTimeout(recTimer);
    recTimer = setTimeout(() => showRecord(modUser.value), 600);
    if (!targets.twitch && !targets.kick) { targets.twitch = canMod('twitch'); targets.kick = canMod('kick'); }
    renderTargets();
  });
  toSecs.addEventListener('change', () => {
    const v = Math.round(Number(toSecs.value));
    state.timeoutSecs = v > 0 ? Math.min(1209600, v) : 0;
    toSecs.value = state.timeoutSecs;
    save();
  });

  function buildCommand(p, action, user) {
    if (action === 'ban') return `/ban ${user}`;
    // Twitch saniye, Kick dakika ister
    if (p === 'twitch') return `/timeout ${user} ${state.timeoutSecs}`;
    return `/timeout ${user} ${Math.max(1, Math.ceil(state.timeoutSecs / 60))}`;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function sendCommand(p, cmd) {
    const wv = panes[p].view;
    if (!wv || !state[p]) return 'chat açık değil';
    // Uygulamanın kendi komutu: sayfa bunu "sitenin kendi tuşu" sanıp mod log'a ikinci kez yazmasın
    await wv.executeJavaScript('window.__penguOwnUntil = Date.now() + 8000').catch(() => {});
    // Klavye komutları (tümünü seç / sil / Enter) bu panele gitsin
    if (document.activeElement && document.activeElement !== wv) document.activeElement.blur();
    wv.focus();
    await sleep(120);
    const focused = await wv.executeJavaScript('window.__penguFocusInput ? window.__penguFocusInput() : false').catch(() => false);
    if (!focused) return 'mesaj kutusu bulunamadı (giriş yapılı mı?)';
    const left = () => wv.executeJavaScript('window.__penguInputText ? window.__penguInputText() : ""').catch(() => '');
    // Kutuyu gerçek düzenleme komutlarıyla temizle (Kick'in kutusu sayfa içi silmeyi dinlemiyor)
    async function clearBox() {
      for (let i = 0; i < 3 && (await left()); i++) {
        wv.selectAll();
        await sleep(40);
        wv.delete();
        await sleep(120);
      }
      return !(await left());
    }
    await sleep(60);
    if (!(await clearBox())) return 'mesaj kutusu temizlenemedi';
    await wv.insertText(cmd);
    await sleep(150);
    const enter = () => {
      wv.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
      wv.sendInputEvent({ type: 'char', keyCode: '\r' });
      wv.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    };
    // Önce gönder düğmesi (Kick'te komut ipucu kutusu Enter'ı yutuyor), olmazsa Enter
    const steps = [() => wv.executeJavaScript('window.__penguClickSend && window.__penguClickSend()').catch(() => {}), enter, enter];
    for (const step of steps) {
      await step();
      await sleep(350);
      if (!(await left())) return null;
    }
    // Gönderilemedi: komut kutuda kalıp bir sonrakine eklenmesin
    await clearBox();
    return 'gönderilemedi';
  }

  async function punish(action) {
    const user = cleanChannel(modUser.value);
    const list = ['twitch', 'kick'].filter((p) => targets[p]);
    if (!user || !list.length) return;
    if (action === 'timeout' && !(state.timeoutSecs > 0)) { modMsg('Önce süreyi yaz (saniye).', 'err'); toSecs.focus(); toSecs.select(); return; }
    const names = list.map((p) => (p === 'twitch' ? 'Twitch' : 'Kick')).join(' + ');
    if (action === 'ban' && !confirm(`${user} ${names}'te BANLANSIN mı?`)) return;
    const results = [];
    for (const p of list) {
      const err = await sendCommand(p, buildCommand(p, action, user));
      if (err) reportError('komut-gitmedi', `${p === 'twitch' ? 'Twitch' : 'Kick'} ${action}: ${err}`);
      window.dualChat.modAction({
        client: clientId(), twitch: accounts.twitch, kick: accounts.kick,
        platform: p, action, target: user, secs: action === 'timeout' ? state.timeoutSecs : null, ok: !err,
      }).catch(() => {});
      results.push(`${p === 'twitch' ? 'Twitch' : 'Kick'} ${err ? '✗ ' + err : '✓'}`);
    }
    const failed = results.some((r) => r.includes('✗'));
    modMsg(`${user} ${action === 'ban' ? 'ban' : 'timeout'}: ${results.join(' · ')}`, failed ? 'err' : 'ok');
    setTimeout(() => showRecord(user), 1500);
  }
  $('#toBtn').addEventListener('click', () => punish('timeout'));
  $('#banBtn').addEventListener('click', () => punish('ban'));
  renderTargets();

  // ---------- Yayının izleyici sayısı (herkese açık) ----------
  const fmtNum = (n) => n.toLocaleString('tr-TR');
  async function updateViewers(p) {
    const el = $('.viewers', panes[p].el);
    const wv = panes[p].view;
    if (!wv || !state[p]) { el.textContent = ''; return; }
    const catEl = $('.cat', panes[p].el);
    const r = await wv.executeJavaScript(`window.__penguViewers ? window.__penguViewers(${JSON.stringify(state[p])}).then((n) => ({ n, cat: window.__penguCat || '' })) : { n: -1 }`).catch(() => ({ n: -1 }));
    const n = r.n;
    if (n == null) { el.textContent = '· kapalı'; el.classList.add('off'); catEl.textContent = ''; }
    else if (n >= 0) {
      el.textContent = `👁 ${fmtNum(n)}`; el.classList.remove('off');
      catEl.textContent = r.cat ? `🎮 ${r.cat}` : '';
      catEl.title = r.cat ? 'Yayının şu anki kategorisi: ' + r.cat : '';
    }
  }
  setInterval(() => ['twitch', 'kick'].forEach(updateViewers), 30 * 1000);

  // ---------- Oturum numarası: her açılışta yeni, saklanmaz; cihazı tanımlamaz (sadece sunucudaki kötüye kullanım sınırı için) ----------
  try { localStorage.removeItem('penguchat:clientId'); } catch {} // eski sürümlerin kalıcı numarası silinir
  const SESSION_ID = 's' + crypto.randomUUID().replace(/-/g, '').slice(0, 23);
  function clientId() { return SESSION_ID; }
  // ---------- Otomatik hata kaydı (yöneticinin ⚠️ Hatalar sekmesine düşer) ----------
  let appVersion = '';
  const reported = new Map();
  function reportError(kind, detail) {
    const key = kind + '|' + detail;
    const last = reported.get(key) || 0;
    if (Date.now() - last < 10 * 60 * 1000) return; // aynı hatayı 10 dakikada bir kez
    reported.set(key, Date.now());
    window.dualChat.rpc('log_error', {
      p_client: clientId(), p_platform: 'windows', p_version: appVersion,
      p_account: [accounts.twitch && 'Twitch: ' + accounts.twitch, accounts.kick && 'Kick: ' + accounts.kick].filter(Boolean).join(' · '),
      p_kind: kind, p_detail: String(detail || '').slice(0, 500),
    }).catch(() => {});
  }
  window.addEventListener('error', (e) => reportError('uygulama', `${e.message} @ ${(e.filename || '').split('/').pop()}:${e.lineno}`));
  window.addEventListener('unhandledrejection', (e) => reportError('uygulama', String((e.reason && (e.reason.stack || e.reason.message)) || e.reason).slice(0, 400)));
  async function loadErrors(pw) {
    const r = await window.dualChat.rpc('get_errors', { p_password: pw });
    if (!r.ok) return failed(r);
    const list = r.data || [];
    $('#inboxCount').textContent = list.length ? `${list.length} hata` : '';
    inboxList.innerHTML = (list.length ? '<div class="dlg-foot" style="margin-bottom:6px"><div class="spacer"></div><button class="btn mini" id="errClear">🗑 Hepsini temizle</button></div>' : '')
      + (list.length
        ? list.map((x) => `<div class="log-row"><span class="t">${esc(fmtDate(x.at))}</span><span class="k">⚠️ ${esc(x.kind)}</span>
            <span class="d">${esc(x.detail)}<small>${esc(x.account || 'giriş yok')} · ${esc(devLabel(x.platform))} · v${esc(x.version || '?')}</small></span></div>`).join('')
        : '<div class="empty">Kayıtlı hata yok 🎉</div>');
  }
  inboxList.addEventListener('click', async (e) => {
    if (e.target.id !== 'errClear' || !confirm('Bütün hata kayıtları silinsin mi?')) return;
    const r = await window.dualChat.rpc('clear_errors', { p_password: getAdmin() });
    if (!r.ok) alert('Temizlenemedi: ' + r.error);
    loadInbox();
  });

  // ---------- Bakım modu ----------
  // Bakım açıkken uygulama herkese kapalıdır; yönetici (şifre ya da kendi Twitch/Kick hesabı) kullanmaya devam eder.
  let maintState = { maintenance: false, message: '', eta: '' };
  const maintExempt = () => !!(getAdmin() || ownerOn.twitch || ownerOn.kick);
  function applyMaint() {
    const on = maintState.maintenance && !maintExempt();
    $('#maintScreen').classList.toggle('hidden', !on);
    $('#maintMsg').textContent = maintState.message ? 'Sebep: ' + maintState.message : 'PenguLive kısa bir süre bakımda. Birazdan kendiliğinden açılacak.';
    $('#maintEta').textContent = maintState.eta ? '⏰ Tahmini açılış: ' + maintState.eta : '';
    $('#maintEta').classList.toggle('hidden', !maintState.eta);
  }
  async function checkMaint() {
    const r = await window.dualChat.rpc('app_status', {});
    if (r.ok && r.data) {
      maintState = { maintenance: !!r.data.maintenance, message: r.data.message || '', eta: r.data.eta || '' };
      showAnnouncement(r.data.announcement || '', r.data.announcement_at || '');
    }
    applyMaint(); // sunucuya ulaşılamazsa son bilinen durum kalır
  }
  // ---- 📢 Duyuru: herkesin üst kısmında, kapatılabilir (yeni duyuru gelince yine çıkar) ----
  const ANN_KEY = 'penguchat:annSeen';
  let annNow = { text: '', at: '' };
  function showAnnouncement(text, at) {
    annNow = { text, at };
    let seen = '';
    try { seen = localStorage.getItem(ANN_KEY) || ''; } catch {}
    $('#announceText').textContent = text;
    $('#announce').classList.toggle('hidden', !text || seen === at);
  }
  $('#announceClose').addEventListener('click', () => {
    try { localStorage.setItem(ANN_KEY, annNow.at); } catch {}
    $('#announce').classList.add('hidden');
  });
  checkMaint();
  setInterval(checkMaint, 30 * 1000);
  setInterval(applyMaint, 3000); // hesap adı sonradan okununca yöneticiyi tanı
  async function loadAnn() {
    $('#inboxCount').textContent = '';
    await checkMaint();
    inboxList.innerHTML = `<div class="maint-form">
        <div class="maint-state">📢 Duyuru</div>
        ${annNow.text ? `<div class="log-row"><span class="k">Şu an yayında:</span><span class="d">${esc(annNow.text)}</span></div>` : ''}
        <textarea id="annText" maxlength="300" placeholder="${annNow.text ? 'Yeni duyuru yaz — yayınlayınca eskisinin yerine geçer' : 'Herkesin ekranının üstünde görünecek duyuru — örn: Yeni sürüm geldi, mod log\'u deneyin!'}"></textarea>
        <div class="dlg-foot"><span class="hint" id="annHint"></span><div class="spacer"></div>
          ${annNow.text ? '<button class="btn mini" id="annOff">Duyuruyu kaldır</button>' : ''}<button class="btn primary" id="annOn">📢 Duyuruyu yayınla</button></div>
        <p class="dlg-note">Duyuru uygulamayı kapatmaz; herkes kendi ekranından ✕ ile kapatabilir. Yeni bir duyuru yayınlayınca yine görünür.</p>
      </div>`;
  }
  async function loadMaint() {
    $('#inboxCount').textContent = '';
    await checkMaint();
    const on = maintState.maintenance;
    inboxList.innerHTML = `<div class="maint-form">
        <div class="maint-state">${on ? '🛠️ Bakım modu AÇIK — uygulama sadece sende çalışıyor' : '✅ Uygulama herkese açık'}</div>
        <label>Sebep (zorunlu · kullanıcılar görür)</label>
        <textarea id="maintText" maxlength="300" placeholder="örn: Yeni özellik ekleniyor">${on ? esc(maintState.message) : ''}</textarea>
        <label>⏰ Tahmini açılış (zorunlu · kullanıcılar görür)</label>
        <input id="maintEtaIn" type="time" value="${on && /^([01]\d|2[0-3]):[0-5]\d$/.test(maintState.eta) ? esc(maintState.eta) : ''}" />
        <div class="dlg-foot"><span class="hint" id="maintHint"></span><div class="spacer"></div>
          ${on ? '<button class="btn mini" id="maintSave">Bilgiyi güncelle</button><button class="btn primary" id="maintOff">Bakımı kapat</button>'
               : '<button class="btn mod danger" id="maintOn">🛠️ Bakıma al</button>'}</div>
        <p class="dlg-note">Bakımdayken diğer herkeste uygulama "Bakımdayız" ekranıyla kapanır, sen kullanmaya devam edersin. Kapatınca en geç 30 saniyede herkeste açılır. (Bu özellikten önceki sürümleri kullananlar etkilenmez.)</p>
      </div>`;
  }
  inboxList.addEventListener('click', async (e) => {
    const id = e.target.id;
    if (id === 'annOn' || id === 'annOff') {
      const text = id === 'annOff' ? '' : $('#annText').value.trim();
      if (id === 'annOn' && !text) { $('#annHint').textContent = 'Duyuru metnini yaz.'; $('#annHint').className = 'hint err'; return; }
      const r = await window.dualChat.rpc('set_announcement', { p_password: getAdmin(), p_text: text });
      if (!r.ok) { $('#annHint').textContent = 'Kaydedilemedi: ' + r.error; $('#annHint').className = 'hint err'; return; }
      return loadAnn();
    }
    if (!['maintOn', 'maintOff', 'maintSave'].includes(id)) return;
    if (id !== 'maintOff') {
      // Bakıma alırken / güncellerken sebep ve tahmini açılış zorunlu
      const miss = !$('#maintText').value.trim() ? 'Sebebi yaz.'
        : !/^([01]\d|2[0-3]):[0-5]\d$/.test($('#maintEtaIn').value) ? 'Tahmini açılış saatini seç (örn: 22:30).' : '';
      if (miss) { $('#maintHint').textContent = miss; $('#maintHint').className = 'hint err'; return; }
    }
    if (id === 'maintOn' && !confirm('Uygulama senin dışındaki herkese kapansın mı?')) return;
    const on = id === 'maintOff' ? false : true;
    const r = await window.dualChat.rpc('set_maintenance', { p_password: getAdmin(), p_on: on, p_message: on ? $('#maintText').value : '', p_eta: on ? $('#maintEtaIn').value : '' });
    if (!r.ok) { $('#maintHint').textContent = 'Kaydedilemedi: ' + r.error; $('#maintHint').className = 'hint err'; return; }
    loadMaint();
  });

  // ---------- ▲ Gizle / ▼ Menüyü aç ----------
  function applyCollapsed() {
    const on = !!state.topCollapsed;
    document.body.classList.toggle('top-collapsed', on);
    $('#expandBar').classList.toggle('hidden', !on);
    syncExpandBar();
  }
  function syncExpandBar() {
    if (!state.topCollapsed) return;
    const badge = $('#inboxBadge');
    $('#expandBadge').textContent = badge.textContent;
    $('#expandBadge').classList.toggle('hidden', badge.classList.contains('hidden') || !badge.textContent);
  }
  setInterval(syncExpandBar, 1000);
  $('#collapseBtn').addEventListener('click', () => { state.topCollapsed = true; save(); applyCollapsed(); });
  $('#expandBar').addEventListener('click', () => { state.topCollapsed = false; save(); applyCollapsed(); });
  applyCollapsed();

  // ---------- Başlangıç ----------
  applyLayout();
  applyModUi();
  // "Her zaman üstte" düğmesi kaldırıldı: önceden açık bırakıldıysa kapat
  if (state.pinned) { state.pinned = false; save(); window.dualChat.setAlwaysOnTop(false); }
  if (state.opacity < 100) { state.opacity = 100; save(); window.dualChat.setOpacity(1); }
  openChat('twitch');
  openChat('kick');
  if (!state.twitch && !state.kick) linkInput.focus();
})();
