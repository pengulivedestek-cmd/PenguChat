// PenguLive alt sayfaları için ortak işler: mobil menü, yönetici cihazı, bakım modu, ziyaret sayacı
(function () {
  var burger = document.getElementById('burger'), links = document.getElementById('navLinks');
  if (burger && links) burger.onclick = function () { links.classList.toggle('open'); };

  var ADMIN = false;
  try { ADMIN = localStorage.getItem('penguAdminDevice') === '1'; } catch (e) {}
  window.PL_ADMIN = ADMIN;
  if (ADMIN) {
    var na = document.getElementById('navAdmin'); if (na) na.style.display = 'inline-block';
    document.querySelectorAll('a[href*="/indir/"]').forEach(function (a) { a.href += (a.href.indexOf('?') < 0 ? '?' : '&') + 'ben=1'; });
  }

  function maint(msg) {
    if (ADMIN) {
      var b = document.createElement('a'); b.className = 'admin-bar'; b.href = '/panel/';
      b.textContent = '🛠️ Site bakımda · ziyaretçiler "' + (msg || 'Bakımdayız') + '" görüyor · Panele git';
      document.body.appendChild(b); return;
    }
    var d = document.createElement('div'); d.className = 'maint';
    d.innerHTML = '<div><img src="/media/icon.png" alt=""><h2>Kısa bir bakımdayız 🛠️</h2><p></p><p class="m2">Uygulama çalışmaya devam ediyor. Biraz sonra tekrar bak.</p></div>';
    d.querySelector('p').textContent = msg || 'Sitemizi güncelliyoruz.';
    document.body.appendChild(d); document.body.style.overflow = 'hidden';
  }
  window.PL_STATUS = fetch('/api/site_status', { method: 'POST', body: '{}' }).then(function (r) { if (!r.ok) throw 0; return r.json(); })
    .then(function (d) { if (d.maintenance) maint(d.message); return d; }).catch(function () { return null; });

  // Ziyaret sayacı (sadece sayı; kim olduğun, IP ya da çerez kaydedilmez). Yönetici cihazı sayılmaz.
  if (!ADMIN && !navigator.webdriver) {
    var today = new Date().toISOString().slice(0, 10), first = true;
    try { first = localStorage.getItem('plDay') !== today; localStorage.setItem('plDay', today); } catch (e) {}
    fetch('/api/site_hit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ p_kind: 'view', p_new: first }), keepalive: true }).catch(function () {});
  }
  window.PL_ESC = function (t) { return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
})();
