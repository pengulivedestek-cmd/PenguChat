// Mevsim / özel gün temaları (panelden seçilir; "oto" tarihe göre kendisi seçer).
//  kis      → kar yağışı + tuşların ve kartların üstünde biriken kar
//  yilbasi  → kış + ışık süsleri, yılbaşı ağacı, logoda Noel Baba şapkası
//  ilkbahar → uçuşan çiçek yaprakları, logoda çiçek
//  yaz      → güneş, yükselen ışık kabarcıkları, logoda güneş gözlüğü
//  sonbahar → düşen yapraklar
// Ziyaretçi sol alttaki tuşla efektleri kapatabilir (bu cihazda hatırlanır). "Hareketi azalt" açıksa yağış olmaz.
(function () {
  var done = false;
  function css(t) { var s = document.createElement('style'); s.textContent = t; document.head.appendChild(s); }
  function svgEl(h) { var d = document.createElement('div'); d.innerHTML = h; return d.firstChild; }

  // Türkiye saatine göre bugünün teması
  function oto() {
    var t = new Date(Date.now() + 3 * 3600 * 1000), m = t.getUTCMonth() + 1, d = t.getUTCDate();
    if ((m === 12 && d >= 15) || (m === 1 && d <= 6)) return 'yilbasi';
    if (m === 12 || m === 1 || m === 2) return 'kis';
    if (m <= 5) return 'ilkbahar';
    if (m <= 8) return 'yaz';
    return 'sonbahar';
  }

  var HAT = '<svg class="sz-logo sz-hat" viewBox="0 0 64 52" aria-hidden="true"><path d="M8 40 C 18 12, 40 2, 56 14 C 50 18, 46 26, 46 40 Z" fill="#e11d2e"/><circle cx="57" cy="14" r="6" fill="#fff"/><rect x="2" y="36" width="50" height="12" rx="6" fill="#fff"/></svg>';
  var GLASSES = '<svg class="sz-logo sz-glass" viewBox="0 0 64 24" aria-hidden="true"><path d="M2 6 H62" stroke="#111" stroke-width="3"/><rect x="6" y="4" width="22" height="16" rx="7" fill="#111"/><rect x="36" y="4" width="22" height="16" rx="7" fill="#111"/><rect x="10" y="7" width="7" height="3" rx="1.5" fill="#fff" opacity=".55"/><rect x="40" y="7" width="7" height="3" rx="1.5" fill="#fff" opacity=".55"/></svg>';
  var FLOWER = '<svg class="sz-logo sz-flower" viewBox="0 0 40 40" aria-hidden="true"><g fill="#f9a8d4"><circle cx="20" cy="9" r="8"/><circle cx="31" cy="17" r="8"/><circle cx="27" cy="30" r="8"/><circle cx="13" cy="30" r="8"/><circle cx="9" cy="17" r="8"/></g><circle cx="20" cy="20" r="6" fill="#facc15"/></svg>';
  var LEAF = '<svg class="sz-logo sz-leaf" viewBox="0 0 40 40" aria-hidden="true"><path d="M6 34 C 4 14, 20 4, 36 4 C 36 22, 24 36, 6 34 Z" fill="#f97316"/><path d="M8 32 L 30 10" stroke="#9a3412" stroke-width="2"/></svg>';
  function tree(cls) {
    var b = '', cols = ['#ef4444', '#facc15', '#3b82f6', '#ec4899', '#f97316', '#fff'], pts = [[50, 40], [38, 62], [62, 66], [30, 92], [52, 96], [72, 90], [24, 122], [44, 128], [66, 126], [80, 118]];
    pts.forEach(function (p, i) { b += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="4.2" fill="' + cols[i % cols.length] + '" style="animation-delay:' + (i % 3) * .7 + 's"/>'; });
    return '<svg class="' + cls + '" viewBox="0 0 100 160" aria-hidden="true"><rect x="42" y="134" width="16" height="22" rx="3" fill="#7c4a2a"/>' +
      '<path d="M50 14 L82 62 L66 62 L90 100 L72 100 L96 140 L4 140 L28 100 L10 100 L34 62 L18 62 Z" fill="#15803d"/>' +
      '<path d="M50 14 L82 62 L66 62 L90 100 L72 100 L96 140 L50 140 Z" fill="#166534" opacity=".55"/>' +
      '<path d="M22 64 Q50 78 80 60 M16 102 Q50 118 86 98 M10 138 Q50 150 92 136" fill="none" stroke="#fde68a" stroke-width="2" opacity=".8"/>' +
      '<g class="sz-bulbs">' + b + '</g><path d="M50 2 L54 12 L64 12 L56 18 L59 28 L50 22 L41 28 L44 18 L36 12 L46 12 Z" fill="#facc15"/></svg>';
  }
  // Tuş / kartların üstüne kar kapağı
  function capSvg() {
    return '<svg viewBox="0 0 100 14" preserveAspectRatio="none" aria-hidden="true"><path d="M0 9 Q3 2 8 4 Q12 0 18 3 Q24 -1 30 3 Q36 0 42 3 Q49 -1 55 3 Q61 0 67 3 Q73 -1 79 3 Q86 0 91 4 Q97 1 100 8 L100 11 Q96 12 94 11 Q92 14 89 11 Q70 12 60 11 Q57 14 54 11 Q35 12 25 11 Q22 14 19 11 Q8 12 0 11 Z" fill="#fff"/></svg>';
  }

  function effects(kind) {
    var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    var EN = document.documentElement.lang === 'en';
    var kar = kind === 'kis' || kind === 'yilbasi';
    css(
      'a.brand{position:relative}.sz-logo{position:absolute;pointer-events:none;z-index:2;filter:drop-shadow(0 2px 2px rgba(0,0,0,.3))}' +
      '.sz-hat{width:30px;height:24px;left:-9px;top:-13px;transform:rotate(-18deg)}' +
      '.sz-glass{width:24px;height:10px;left:5px;top:12px}' +
      '.sz-flower{width:16px;height:16px;left:-4px;top:-5px}.sz-leaf{width:16px;height:16px;left:-5px;top:-6px;transform:rotate(-20deg)}' +
      '#szFx{position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:40}' +
      '.sz-pill{position:fixed;left:14px;bottom:16px;z-index:44;display:flex;align-items:center;gap:8px;padding:6px 6px 6px 14px;border-radius:999px;background:rgba(7,28,27,.86);border:1px solid rgba(255,255,255,.14);color:#f2fbfa;font:700 14px/1.2 Inter,system-ui,sans-serif;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:0 8px 20px rgba(0,0,0,.3)}' +
      '.sz-pill button{width:32px;height:32px;border-radius:50%;border:0;background:rgba(255,255,255,.1);color:inherit;font-size:16px;cursor:pointer}' +
      '.sz-pill button.off{opacity:.45}' +
      ':root[data-theme=light] .sz-pill{background:rgba(255,255,255,.92);color:#0b2422;border-color:rgba(7,40,38,.14)}' +
      'body.in-maint .sz-pill,body.in-maint .sz-tree-f{display:none}' +
      // kar kapakları
      '.sz-cap{position:relative}.sz-snow{position:absolute;left:-4px;right:-4px;top:-11px;height:18px;pointer-events:none;z-index:3;filter:drop-shadow(0 2px 1px rgba(0,0,0,.18))}' +
      '.sz-snow svg{display:block;width:100%;height:100%}' +
      'body.sz-nofx .sz-snow{display:none}' +
      // ışıklar
      '.sz-lights{position:absolute;left:0;right:0;bottom:-11px;height:22px;pointer-events:none;overflow:hidden;z-index:1}.sz-lights svg{display:block;width:100%;height:22px}' +
      '.sz-lights circle,.sz-bulbs circle{animation:szb 2.4s ease-in-out infinite}.sz-lights circle:nth-child(3n){animation-delay:.8s}.sz-lights circle:nth-child(3n+1){animation-delay:1.6s}' +
      '@keyframes szb{0%,100%{opacity:1}50%{opacity:.35}}' +
      // ağaç
      '.sz-tree-f{position:fixed;right:18px;bottom:0;width:96px;height:154px;z-index:43;pointer-events:none;filter:drop-shadow(0 6px 12px rgba(0,0,0,.35))}' +
      '@media (max-width:1100px){.sz-tree-f{display:none}}' +
      '.sz-tree-in{display:block;width:64px;height:102px;margin:0 auto 6px}' +
      '.sz-trees{display:flex;justify-content:center;align-items:flex-end;gap:14px;padding:30px 0 0}.sz-trees svg:nth-child(2){width:84px;height:134px}' +
      // güneş
      '.sz-sun{position:absolute;right:6%;top:30px;width:120px;height:120px;pointer-events:none;z-index:0}' +
      '.sz-sun i{position:absolute;inset:0;border-radius:50%;background:radial-gradient(circle,#fde047 0 38%,rgba(253,224,71,.35) 39%,transparent 70%);animation:szs 6s ease-in-out infinite}' +
      '@keyframes szs{50%{transform:scale(1.08)}}' +
      '@media (max-width:700px){.sz-sun{width:80px;height:80px;top:14px;right:4%}}' +
      '@media (prefers-reduced-motion: reduce){.sz-lights circle,.sz-bulbs circle,.sz-sun i{animation:none}}'
    );
    var logo = { yilbasi: HAT, yaz: GLASSES, ilkbahar: FLOWER, sonbahar: LEAF }[kind];
    if (logo) document.querySelectorAll('a.brand').forEach(function (b) { if (b.querySelector('img') && !b.querySelector('.sz-logo')) b.insertAdjacentHTML('afterbegin', logo); });

    // Yılbaşı: menü altında ışıklar, köşede ağaç, sayfa sonunda ağaçlar
    var nav = document.querySelector('nav.top');
    if (kind === 'yilbasi') {
      if (nav) {
        var cols = ['#ef4444', '#facc15', '#22c55e', '#3b82f6', '#ec4899', '#f97316'], w = Math.max(320, nav.clientWidth || innerWidth), n = Math.max(12, Math.round(w / 28)), g = '', path = '';
        for (var i = 0; i < n; i++) { var x = (i + .5) * w / n, y = 6 + 7 * Math.abs(Math.sin(i * Math.PI / 6)); g += '<circle cx="' + x.toFixed(1) + '" cy="' + (y + 3).toFixed(1) + '" r="3.6" fill="' + cols[i % cols.length] + '"/>'; }
        for (var j = 0; j <= n; j++) { var px = j * w / n, py = 6 + 7 * Math.abs(Math.sin((j - .5) * Math.PI / 6)); path += (j ? ' L' : 'M') + px.toFixed(1) + ' ' + (py - 1).toFixed(1); }
        var d = document.createElement('div'); d.className = 'sz-lights'; d.setAttribute('aria-hidden', 'true');
        d.innerHTML = '<svg viewBox="0 0 ' + w + ' 22" preserveAspectRatio="none"><path d="' + path + '" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.2"/>' + g + '</svg>';
        nav.appendChild(d);
      }
      document.body.appendChild(svgEl(tree('sz-tree-f')));
      var foot = document.querySelector('footer .wrap');
      if (foot) { var tr = document.createElement('div'); tr.className = 'sz-trees'; tr.setAttribute('aria-hidden', 'true'); tr.innerHTML = tree('sz-tree-in') + tree('sz-tree-in') + tree('sz-tree-in'); foot.insertBefore(tr, foot.firstChild); }
    }
    // Yaz: güneş
    if (kind === 'yaz') {
      var top = document.querySelector('.hero, .page-head');
      if (top) { if (getComputedStyle(top).position === 'static') top.style.position = 'relative'; top.insertAdjacentHTML('afterbegin', '<div class="sz-sun" aria-hidden="true"><i></i></div>'); }
    }
    // Kış / yılbaşı: tuşların ve kartların üstünde kar
    if (kar) {
      var sel = 'nav.top .nav-cta, .btn, .card, .go, .gd, .stat, .box, .step4, .dl, .faq details, .p-photo, .feature .shot, footer .foot, .final';
      var list = [].slice.call(document.querySelectorAll(sel)).filter(function (e) { return !e.closest('.maint, #secnav, .sz-pill') && e.offsetWidth > 40; }).slice(0, 60);
      list.forEach(function (e) {
        if (e.querySelector(':scope > .sz-snow')) return;
        if (getComputedStyle(e).position === 'static') e.classList.add('sz-cap');
        var s = document.createElement('span'); s.className = 'sz-snow'; s.setAttribute('aria-hidden', 'true'); s.innerHTML = capSvg();
        if (getComputedStyle(e).overflow === 'hidden') s.style.top = '0';
        e.insertBefore(s, e.firstChild);
      });
      if (nav && !nav.querySelector('.sz-snow')) { var ns = document.createElement('span'); ns.className = 'sz-snow'; ns.style.top = 'auto'; ns.style.bottom = '-6px'; ns.style.height = '10px'; ns.style.opacity = '.9'; ns.innerHTML = capSvg(); if (kind !== 'yilbasi') nav.appendChild(ns); }
    }

    // Yağan parçacıklar
    var KEY = 'plEfekt', on = !reduce;
    try { var sv = localStorage.getItem(KEY); if (sv === '0') on = false; if (sv === '1') on = true; } catch (e) {}
    var TXT = { kis: ['❄️ Kış geldi!', '❄️ Winter is here!'], yilbasi: ['🎄 Mutlu yıllar!', '🎄 Happy New Year!'], ilkbahar: ['🌸 Bahar geldi!', '🌸 Spring is here!'], yaz: ['☀️ İyi yazlar!', '☀️ Happy summer!'], sonbahar: ['🍂 Merhaba sonbahar!', '🍂 Hello autumn!'] }[kind];
    var ICON = { kis: '❄️', yilbasi: '❄️', ilkbahar: '🌸', yaz: '✨', sonbahar: '🍂' }[kind];
    var pill = document.createElement('div'); pill.className = 'sz-pill';
    pill.innerHTML = '<span>' + TXT[EN ? 1 : 0] + '</span><button type="button"></button>';
    document.body.appendChild(pill);
    var btn = pill.querySelector('button'), cv = null, raf = 0, P = [];
    function label() { btn.textContent = ICON; btn.classList.toggle('off', !on); var t = on ? (EN ? 'Turn off effects' : 'Efektleri kapat') : (EN ? 'Turn on effects' : 'Efektleri aç'); btn.title = t; btn.setAttribute('aria-label', t); document.body.classList.toggle('sz-nofx', !on); }
    function size() { if (!cv) return; var r = Math.min(window.devicePixelRatio || 1, 1.5); cv.width = innerWidth * r; cv.height = innerHeight * r; cv.getContext('2d').setTransform(r, 0, 0, r, 0, 0); }
    function rnd(a, b) { return a + Math.random() * (b - a); }
    function make() {
      var base = kar ? 11 : 26, n = Math.round(Math.min(kar ? 140 : 46, Math.max(kar ? 40 : 16, innerWidth / base))); P = [];
      for (var i = 0; i < n; i++) P.push({ x: rnd(0, innerWidth), y: rnd(0, innerHeight), r: kar ? rnd(1, 3.6) : rnd(5, 10), s: kind === 'yaz' ? -rnd(.2, .6) : kar ? rnd(.4, 1.5) : rnd(.5, 1.2), d: rnd(0, 6.28), a: rnd(0, 6.28), va: rnd(-.03, .03), o: rnd(.45, .95), c: Math.floor(rnd(0, 3)) });
    }
    var LEAFC = ['#f97316', '#dc2626', '#facc15'], PETAL = ['#f9a8d4', '#fbcfe8', '#fff'];
    function draw(c, p) {
      if (kar) { c.beginPath(); c.arc(p.x, p.y, p.r, 0, 6.283); c.fillStyle = 'rgba(255,255,255,' + p.o + ')'; c.fill(); return; }
      c.save(); c.translate(p.x, p.y); c.rotate(p.a); c.globalAlpha = p.o;
      if (kind === 'yaz') { var g = c.createRadialGradient(0, 0, 0, 0, 0, p.r); g.addColorStop(0, 'rgba(255,240,170,.9)'); g.addColorStop(1, 'rgba(255,240,170,0)'); c.fillStyle = g; c.beginPath(); c.arc(0, 0, p.r, 0, 6.283); c.fill(); }
      else if (kind === 'ilkbahar') { c.fillStyle = PETAL[p.c]; c.beginPath(); c.ellipse(0, 0, p.r * .9, p.r * .5, 0, 0, 6.283); c.fill(); }
      else { c.fillStyle = LEAFC[p.c]; c.beginPath(); c.moveTo(-p.r, 0); c.quadraticCurveTo(0, -p.r, p.r, 0); c.quadraticCurveTo(0, p.r, -p.r, 0); c.fill(); }
      c.restore();
    }
    function tick() {
      var c = cv.getContext('2d'); c.clearRect(0, 0, innerWidth, innerHeight);
      for (var i = 0; i < P.length; i++) {
        var p = P[i]; p.d += .012; p.y += p.s; p.x += Math.sin(p.d) * (kar ? .45 : .9); p.a += p.va;
        if (p.s > 0 && p.y > innerHeight + 12) { p.y = -12; p.x = rnd(0, innerWidth); }
        if (p.s < 0 && p.y < -12) { p.y = innerHeight + 12; p.x = rnd(0, innerWidth); }
        if (p.x > innerWidth + 12) p.x = -12; if (p.x < -12) p.x = innerWidth + 12;
        draw(c, p);
      }
      raf = requestAnimationFrame(tick);
    }
    function start() { if (cv || reduce && !on) return; cv = document.createElement('canvas'); cv.id = 'szFx'; cv.setAttribute('aria-hidden', 'true'); document.body.appendChild(cv); size(); make(); raf = requestAnimationFrame(tick); }
    function stop() { cancelAnimationFrame(raf); raf = 0; if (cv) { cv.remove(); cv = null; } }
    btn.onclick = function () { on = !on; try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) {} label(); if (on) start(); else stop(); };
    window.addEventListener('resize', function () { if (cv) { size(); make(); } });
    document.addEventListener('visibilitychange', function () { if (!cv) return; if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else if (!raf) raf = requestAnimationFrame(tick); });
    label(); if (on) start();
  }

  window.PLSezon = function (s) {
    if (done || !s) return; done = true;
    var kind = s === 'oto' ? oto() : s;
    if (['kis', 'yilbasi', 'ilkbahar', 'yaz', 'sonbahar'].indexOf(kind) < 0) return;
    // Sayfadaki kartlar (vitrin, SSS…) sonradan yüklendiği için biraz bekle
    var go = function () { setTimeout(function () { effects(kind); }, 700); };
    if (document.readyState !== 'loading') go(); else document.addEventListener('DOMContentLoaded', go);
  };
  window.PLSezon.oto = oto;
})();
