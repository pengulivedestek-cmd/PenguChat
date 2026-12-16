try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch (e) {}
// PenguLive alt sayfaları için ortak işler: mobil menü, yönetici cihazı, bakım modu, ziyaret sayacı
(function () {
  // ☀️/🌙 Tema düğmesi (seçim bu cihazda hatırlanır)
  var tb = document.getElementById('themeBtn'), root = document.documentElement;
  function setTheme(t) { if (t === 'light') root.dataset.theme = 'light'; else delete root.dataset.theme; if (tb) tb.textContent = t === 'light' ? '🌙' : '☀️'; }
  setTheme(root.dataset.theme === 'light' ? 'light' : 'dark');
  if (tb) tb.onclick = function () { var t = root.dataset.theme === 'light' ? 'dark' : 'light'; setTheme(t); try { localStorage.setItem('plTheme', t); } catch (e) {} };
  var burger = document.getElementById('burger'), links = document.getElementById('navLinks');
  if (burger && links) burger.onclick = function () { links.classList.toggle('open'); };

  var ADMIN = false;
  try { ADMIN = localStorage.getItem('penguAdminDevice') === '1'; } catch (e) {}
  window.PL_ADMIN = ADMIN;
  if (ADMIN) {
    document.documentElement.classList.add('is-admin');
    var na = document.getElementById('navAdmin'); if (na) na.style.display = 'inline-block';
    document.querySelectorAll('a[href*="/indir/"]').forEach(function (a) { a.href += (a.href.indexOf('?') < 0 ? '?' : '&') + 'ben=1'; });
  }

  function maint(msg, eta) {
    if (ADMIN) {
      var b = document.createElement('a'); b.className = 'admin-bar'; b.href = '/panel/';
      b.textContent = '🛠️ Site bakımda · ziyaretçiler "' + (msg || 'Bakımdayız') + '" görüyor · Panele git';
      document.body.appendChild(b); return;
    }
    var d = document.createElement('div'); d.className = 'maint';
    d.innerHTML = '<div><img src="/media/icon.png" alt=""><h2>Kısa bir bakımdayız 🛠️</h2><p></p><p class="m2">Uygulama çalışmaya devam ediyor. Biraz sonra tekrar bak.</p></div>';
    d.querySelector('p').textContent = msg || 'Sitemizi güncelliyoruz.';
    if (eta) { var e = document.createElement('p'); e.className = 'eta'; e.innerHTML = '<b>⏰ Tahmini açılış:</b> <span></span>'; e.querySelector('span').textContent = eta; d.firstChild.insertBefore(e, d.querySelector('.m2')); }
    document.body.appendChild(d); document.body.classList.add('in-maint'); window.scrollTo(0, 0);
  }
  window.PL_STATUS = fetch('/api/site_status', { method: 'POST', body: '{}' }).then(function (r) { if (!r.ok) throw 0; return r.json(); })
    .then(function (d) { if (d.maintenance) maint(d.message, d.eta); if (d.sezon && !window.PLSezon) { var sz = document.createElement('script'); sz.src = '/sezon.js?v=1'; sz.onload = function () { window.PLSezon(d.sezon); }; document.head.appendChild(sz); } return d; }).catch(function () { return null; });
  // Vitrindeki bir yayıncı canlıysa menüde "Şu an yayında" tuşu
  window.PL_STATUS.then(function (st) {
    if (!st || !st.streamers || !st.streamers.length) return;
    return fetch('/api/site_live', { method: 'POST', body: '{}' }).then(function (r) { return r.ok ? r.json() : {}; }).then(function (d) {
      var y = null; st.streamers.some(function (x) { if (d[x.id]) { y = x; return true; } return false; });
      if (!y) return;
      var v = d[y.id], tw = v.twitch !== null && y.twitch, a = document.createElement('a');
      a.className = 'nav-live'; a.target = '_blank'; a.rel = 'noopener'; a.style.display = 'inline-flex';
      a.href = tw ? 'https://www.twitch.tv/' + y.twitch : 'https://kick.com/' + y.kick;
      a.innerHTML = '<i></i><span></span>'; a.querySelector('span').textContent = y.ad + ' yayında';
      var na = document.getElementById('navAdmin'); if (na) na.parentNode.insertBefore(a, na);
    });
  }).catch(function () {});

  // Ziyaret sayacı (sadece sayı; kim olduğun, IP ya da çerez kaydedilmez). Yönetici cihazı sayılmaz.
  if (!ADMIN && !navigator.webdriver) {
    var today = new Date().toISOString().slice(0, 10), first = true;
    try { first = localStorage.getItem('plDay') !== today; localStorage.setItem('plDay', today); } catch (e) {}
    fetch('/api/site_hit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ p_kind: 'view', p_new: first }), keepalive: true }).catch(function () {});
  }
  window.PL_ESC = function (t) { return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
})();
