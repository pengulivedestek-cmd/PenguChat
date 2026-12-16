// Özel gün temaları (panelden açılıp kapanır). Şimdilik: yılbaşı → kar yağışı, ışık süsleri, logoda Noel Baba şapkası.
// Ziyaretçi karı sol alttaki tuşla kapatabilir (bu cihazda hatırlanır). "Hareketi azalt" ayarı açık cihazlarda kar yağmaz.
(function () {
  var done = false;
  function css(t) { var s = document.createElement('style'); s.textContent = t; document.head.appendChild(s); }
  var HAT = '<svg class="sz-hat" viewBox="0 0 64 52" aria-hidden="true"><path d="M8 40 C 18 12, 40 2, 56 14 C 50 18, 46 26, 46 40 Z" fill="#e11d2e"/><path d="M8 40 C 18 12, 40 2, 56 14" fill="none" stroke="#b3121f" stroke-width="2" opacity=".5"/><circle cx="57" cy="14" r="6" fill="#fff"/><rect x="2" y="36" width="50" height="12" rx="6" fill="#fff"/></svg>';

  function yilbasi() {
    var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    css(
      '.sz-hat{position:absolute;width:30px;height:24px;left:-9px;top:-13px;transform:rotate(-18deg);pointer-events:none;filter:drop-shadow(0 2px 2px rgba(0,0,0,.3));z-index:2}' +
      'a.brand{position:relative}' +
      '.sz-lights{position:absolute;left:0;right:0;bottom:-11px;height:22px;pointer-events:none;overflow:hidden;z-index:1}' +
      '.sz-lights svg{display:block;width:100%;height:22px}' +
      '.sz-lights circle{animation:szb 2.4s ease-in-out infinite}' +
      '.sz-lights circle:nth-child(3n){animation-delay:.8s}.sz-lights circle:nth-child(3n+1){animation-delay:1.6s}' +
      '@keyframes szb{0%,100%{opacity:1}50%{opacity:.35}}' +
      '#szSnow{position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:40}' +
      '.sz-pill{position:fixed;left:14px;bottom:16px;z-index:44;display:flex;align-items:center;gap:8px;padding:6px 6px 6px 14px;border-radius:999px;background:rgba(7,28,27,.85);border:1px solid rgba(255,255,255,.14);color:#f2fbfa;font:700 14px/1.2 Inter,system-ui,sans-serif;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:0 8px 20px rgba(0,0,0,.3)}' +
      '.sz-pill button{width:32px;height:32px;border-radius:50%;border:0;background:rgba(255,255,255,.1);color:inherit;font-size:16px;cursor:pointer}' +
      '.sz-pill button.off{opacity:.5;text-decoration:line-through}' +
      ':root[data-theme=light] .sz-pill{background:rgba(255,255,255,.9);color:#0b2422;border-color:rgba(7,40,38,.14)}' +
      'body.in-maint .sz-pill{display:none}' +
      '@media (prefers-reduced-motion: reduce){.sz-lights circle{animation:none}}'
    );
    // Logodaki penguene şapka
    document.querySelectorAll('a.brand').forEach(function (b) { if (b.querySelector('img') && !b.querySelector('.sz-hat')) b.insertAdjacentHTML('afterbegin', HAT); });
    // Menünün altında yanıp sönen ışıklar
    var nav = document.querySelector('nav.top');
    if (nav) {
      var cols = ['#ef4444', '#facc15', '#22c55e', '#3b82f6', '#ec4899', '#f97316'], w = Math.max(320, nav.clientWidth || innerWidth), n = Math.max(12, Math.round(w / 28)), g = '';
      for (var i = 0; i < n; i++) { var x = (i + .5) * w / n, y = 6 + 7 * Math.abs(Math.sin(i * Math.PI / 6)); g += '<circle cx="' + x.toFixed(1) + '" cy="' + (y + 3).toFixed(1) + '" r="3.6" fill="' + cols[i % cols.length] + '"/>'; }
      var path = ''; for (var j = 0; j <= n; j++) { var px = j * w / n, py = 6 + 7 * Math.abs(Math.sin((j - .5) * Math.PI / 6)); path += (j ? ' L' : 'M') + px.toFixed(1) + ' ' + (py - 1).toFixed(1); }
      var d = document.createElement('div'); d.className = 'sz-lights'; d.setAttribute('aria-hidden', 'true');
      d.innerHTML = '<svg viewBox="0 0 ' + w + ' 22" preserveAspectRatio="none"><path d="' + path + '" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.2"/>' + g + '</svg>';
      nav.appendChild(d);
    }
    // Kar
    var EN = document.documentElement.lang === 'en';
    var on = !reduce; try { if (localStorage.getItem('plKar') === '0') on = false; if (localStorage.getItem('plKar') === '1') on = true; } catch (e) {}
    var pill = document.createElement('div'); pill.className = 'sz-pill';
    pill.innerHTML = '<span>🎄 ' + (EN ? 'Happy New Year!' : 'Mutlu yıllar!') + '</span><button type="button"></button>';
    document.body.appendChild(pill);
    var btn = pill.querySelector('button'), cv = null, raf = 0, flakes = [];
    function label() { btn.textContent = '❄️'; btn.classList.toggle('off', !on); btn.title = btn.ariaLabel = on ? (EN ? 'Turn off snow' : 'Kar yağışını kapat') : (EN ? 'Turn on snow' : 'Kar yağışını aç'); btn.setAttribute('aria-label', btn.title); }
    function size() { if (!cv) return; var r = Math.min(window.devicePixelRatio || 1, 1.5); cv.width = innerWidth * r; cv.height = innerHeight * r; cv.getContext('2d').setTransform(r, 0, 0, r, 0, 0); }
    function make() { var n = Math.round(Math.min(140, Math.max(40, innerWidth / 11))); flakes = []; for (var i = 0; i < n; i++) flakes.push({ x: Math.random() * innerWidth, y: Math.random() * innerHeight, r: 1 + Math.random() * 2.6, s: .4 + Math.random() * 1.1, d: Math.random() * 6.28, o: .45 + Math.random() * .5 }); }
    function tick() {
      var c = cv.getContext('2d'); c.clearRect(0, 0, innerWidth, innerHeight);
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i]; f.d += .012; f.y += f.s; f.x += Math.sin(f.d) * .45;
        if (f.y > innerHeight + 5) { f.y = -5; f.x = Math.random() * innerWidth; }
        if (f.x > innerWidth + 5) f.x = -5; if (f.x < -5) f.x = innerWidth + 5;
        c.beginPath(); c.arc(f.x, f.y, f.r, 0, 6.283); c.fillStyle = 'rgba(255,255,255,' + f.o + ')'; c.fill();
      }
      raf = requestAnimationFrame(tick);
    }
    function start() {
      if (cv) return; cv = document.createElement('canvas'); cv.id = 'szSnow'; cv.setAttribute('aria-hidden', 'true'); document.body.appendChild(cv);
      size(); make(); raf = requestAnimationFrame(tick);
    }
    function stop() { cancelAnimationFrame(raf); raf = 0; if (cv) { cv.remove(); cv = null; } }
    btn.onclick = function () { on = !on; try { localStorage.setItem('plKar', on ? '1' : '0'); } catch (e) {} label(); if (on) start(); else stop(); };
    window.addEventListener('resize', function () { if (cv) { size(); make(); } });
    document.addEventListener('visibilitychange', function () { if (!cv) return; if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else if (!raf) raf = requestAnimationFrame(tick); });
    label(); if (on) start();
  }

  window.PLSezon = function (s) {
    if (done || !s) return; done = true;
    var go = function () { if (s === 'yilbasi') yilbasi(); };
    if (document.body) go(); else document.addEventListener('DOMContentLoaded', go);
  };
})();
