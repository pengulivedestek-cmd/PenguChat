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
  var MILLI = { '23nisan': [4, 23], '19mayis': [5, 19], '30agustos': [8, 30], '29ekim': [10, 29] }, DINI = ['ramazan', 'kurban', 'ramazanayi', 'kandil'];
  // Hicri takvime göre dini günler: Ramazan Bayramı (Şevval 1-3), Kurban Bayramı (Zilhicce 10-13), Ramazan ayı,
  // kandiller (Regaib: Recep'in ilk perşembesi, Miraç: 26-27 Recep, Berat: 14-15 Şaban, Kadir: 26-27 Ramazan, Mevlid: 11-12 Rebiülevvel)
  function dini(dt) {
    try {
      var p = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { month: 'numeric', day: 'numeric', timeZone: 'Europe/Istanbul' }).formatToParts(dt);
      var m = +p.filter(function (x) { return x.type === 'month'; })[0].value, d = +p.filter(function (x) { return x.type === 'day'; })[0].value;
      var gun = new Date(dt.getTime() + 3 * 3600 * 1000).getUTCDay();
      if (m === 10 && d <= 3) return 'ramazan';
      if (m === 12 && d >= 10 && d <= 13) return 'kurban';
      if ((m === 7 && d <= 7 && gun === 4) || (m === 7 && (d === 26 || d === 27)) || (m === 8 && (d === 14 || d === 15)) || (m === 3 && (d === 11 || d === 12)) || (m === 9 && (d === 26 || d === 27))) return 'kandil';
      if (m === 9) return 'ramazanayi';
    } catch (e) {}
    return '';
  }
  function oto() {
    var t = new Date(Date.now() + 3 * 3600 * 1000), m = t.getUTCMonth() + 1, d = t.getUTCDate();
    for (var k in MILLI) if (MILLI[k][0] === m && MILLI[k][1] === d) return k;
    if (m === 11 && d === 10) return '10kasim';
    var dn = dini(new Date()); if (dn) return dn;
    if ((m === 12 && d >= 15) || (m === 1 && d <= 6)) return 'yilbasi';
    if (m === 12 || m === 1 || m === 2) return 'kis';
    if (m <= 5) return 'ilkbahar';
    if (m <= 8) return 'yaz';
    return 'sonbahar';
  }

  var FLAG = '<svg class="sz-logo sz-flag" viewBox="0 0 30 20" aria-hidden="true"><rect width="30" height="20" rx="2" fill="#e30a17"/><circle cx="11" cy="10" r="5" fill="#fff"/><circle cx="12.3" cy="10" r="4" fill="#e30a17"/><path d="M17.2 10 L20.9 8.8 L18.6 11.9 L18.6 8.1 L20.9 11.2 Z" fill="#fff"/></svg>';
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
  var SNOWMAN = '<svg class="sz-tree-in sz-man" viewBox="0 0 100 160" aria-hidden="true"><ellipse cx="50" cy="128" rx="34" ry="28" fill="#f8fafc"/><ellipse cx="50" cy="82" rx="25" ry="22" fill="#f1f5f9"/><circle cx="50" cy="44" r="19" fill="#f8fafc"/>' +
    '<rect x="32" y="16" width="36" height="8" rx="2" fill="#111827"/><rect x="38" y="-4" width="24" height="22" rx="3" fill="#111827"/><rect x="38" y="12" width="24" height="4" fill="#dc2626"/>' +
    '<circle cx="43" cy="40" r="2.6" fill="#111827"/><circle cx="57" cy="40" r="2.6" fill="#111827"/><path d="M50 46 L66 50 L50 51 Z" fill="#f97316"/>' +
    '<path d="M34 60 Q50 70 66 60 L68 66 Q50 76 32 66 Z" fill="#dc2626"/><rect x="60" y="62" width="8" height="20" rx="3" fill="#dc2626"/>' +
    '<circle cx="50" cy="78" r="2.6" fill="#111827"/><circle cx="50" cy="90" r="2.6" fill="#111827"/><circle cx="50" cy="118" r="2.8" fill="#111827"/>' +
    '<path d="M26 80 L6 64 M10 67 L4 70 M10 67 L9 60" stroke="#7c4a2a" stroke-width="3" stroke-linecap="round" fill="none"/><path d="M74 80 L94 66 M90 69 L96 72 M90 69 L92 62" stroke="#7c4a2a" stroke-width="3" stroke-linecap="round" fill="none"/></svg>';
  function icicles(w) {
    var p = '', x = 0, i = 0;
    while (x < w) { var bw = 10 + (i * 7) % 9, h = 8 + (i * 13) % 20; p += 'M' + x + ' 0 L' + (x + bw / 2) + ' ' + h + ' L' + (x + bw) + ' 0 Z '; x += bw + 2 + (i * 5) % 7; i++; }
    return '<svg viewBox="0 0 ' + w + ' 30" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="szIce" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#bae6fd" stop-opacity=".35"/></linearGradient></defs><rect width="' + w + '" height="3" fill="#fff"/><path d="' + p + '" fill="url(#szIce)"/></svg>';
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
      '.sz-flag{width:20px;height:14px;left:-6px;top:-6px;transform:rotate(-10deg);border-radius:2px}' +
      '.sz-bunting{position:absolute;left:0;right:0;bottom:-18px;height:20px;pointer-events:none;z-index:1}.sz-bunting svg{display:block;width:100%;height:100%}' +
      '.sz-lanterns{position:absolute;left:0;right:0;top:100%;height:70px;pointer-events:none;z-index:1;overflow:visible}' +
      '.sz-lanterns svg{position:absolute;top:0;width:26px;height:60px;transform-origin:50% 0;animation:szsw 3.4s ease-in-out infinite;filter:drop-shadow(0 0 8px rgba(251,191,36,.55))}' +
      '@keyframes szsw{0%,100%{transform:rotate(-5deg)}50%{transform:rotate(5deg)}}' +
      '@media (max-width:700px){.sz-lanterns svg{width:20px;height:46px}}' +
      '.sz-pill span{max-width:calc(100vw - 110px)}' +
      '.sz-flower{width:16px;height:16px;left:-4px;top:-5px}.sz-leaf{width:16px;height:16px;left:-5px;top:-6px;transform:rotate(-20deg)}' +
      '#szFx{position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:40}' +
      '.sz-pill{position:fixed;left:14px;bottom:16px;z-index:44;display:flex;align-items:center;gap:8px;padding:6px 6px 6px 14px;border-radius:999px;background:rgba(7,28,27,.86);border:1px solid rgba(255,255,255,.14);color:#f2fbfa;font:700 14px/1.2 Inter,system-ui,sans-serif;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:0 8px 20px rgba(0,0,0,.3)}' +
      '.sz-pill button{width:32px;height:32px;border-radius:50%;border:0;background:rgba(255,255,255,.1);color:inherit;font-size:16px;cursor:pointer}' +
      '.sz-pill button.off{opacity:.45}' +
      ':root[data-theme=light] .sz-pill{background:rgba(255,255,255,.92);color:#0b2422;border-color:rgba(7,40,38,.14)}' +
      'body.in-maint .sz-pill,body.in-maint .sz-tree-f{display:none}' +
      // kar kapakları
      '.sz-cap{position:relative}.sz-snow{position:absolute;left:-4px;right:-4px;top:-11px;height:18px;pointer-events:none;z-index:3;filter:drop-shadow(0 2px 1px rgba(0,0,0,.18))}' +
      '.sz-snow{transform-origin:50% 100%;animation:szgrow 40s ease-out both}.sz-snow svg{display:block;width:100%;height:100%;transform-origin:50% 100%}' +
      '@keyframes szgrow{from{transform:scaleY(.25);opacity:.55}to{transform:none;opacity:1}}' +
      '.sz-host:hover>.sz-snow svg{animation:szshake .5s ease}' +
      '@keyframes szshake{0%,100%{transform:none}20%{transform:translateX(-3px) rotate(-1.2deg)}40%{transform:translateX(3px) rotate(1deg)}60%{transform:translateX(-2px)}80%{transform:translateX(1px)}}' +
      '.sz-ice{position:absolute;left:0;right:0;bottom:-24px;height:26px;pointer-events:none;z-index:0;opacity:.9}.sz-ice svg{display:block;width:100%;height:100%}' +
      'footer{position:relative}.sz-drift{position:absolute;left:0;right:0;top:-34px;height:40px;pointer-events:none;z-index:2}.sz-drift svg{display:block;width:100%;height:100%}' +
      '.sz-man{width:70px!important;height:112px!important}' +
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
      '@media (prefers-reduced-motion: reduce){.sz-lanterns svg,.sz-lights circle,.sz-bulbs circle,.sz-sun i,.sz-snow,.sz-host:hover>.sz-snow svg{animation:none}}'
    );
    var milli = !!MILLI[kind], din = DINI.indexOf(kind) >= 0;
    var logo = milli ? FLAG : { yilbasi: HAT, yaz: GLASSES, ilkbahar: FLOWER, sonbahar: LEAF }[kind];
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
    // Milli bayram: menünün altında kırmızı-beyaz flama
    if (milli && nav) {
      var bw = Math.max(320, nav.clientWidth || innerWidth), bn = Math.max(10, Math.round(bw / 34)), bp = '';
      for (var bi = 0; bi < bn; bi++) { var bx = bi * bw / bn, bs = bw / bn; bp += '<path d="M' + bx.toFixed(1) + ' 2 L' + (bx + bs).toFixed(1) + ' 2 L' + (bx + bs / 2).toFixed(1) + ' 18 Z" fill="' + (bi % 2 ? '#fff' : '#e30a17') + '"/>'; }
      var bu = document.createElement('div'); bu.className = 'sz-bunting'; bu.setAttribute('aria-hidden', 'true');
      bu.innerHTML = '<svg viewBox="0 0 ' + bw + ' 20" preserveAspectRatio="none"><path d="M0 2 H' + bw + '" stroke="rgba(255,255,255,.6)" stroke-width="1.5"/>' + bp + '</svg>';
      nav.appendChild(bu);
    }
    // Dini bayram: menüden sarkan fenerler
    if (din && nav) {
      var ln = document.createElement('div'); ln.className = 'sz-lanterns'; ln.setAttribute('aria-hidden', 'true');
      var LC = ['#f59e0b', '#ef4444', '#10b981', '#3b82f6', '#a855f7'], lh = '', cnt = innerWidth < 700 ? 5 : 9;
      for (var li = 0; li < cnt; li++) {
        var c1 = LC[li % LC.length], len = 10 + (li % 3) * 8;
        lh += '<svg viewBox="0 0 26 70" style="left:' + ((li + .5) / cnt * 100).toFixed(1) + '%;animation-delay:' + (li % 4) * .4 + 's;height:' + (40 + len) + 'px"><line x1="13" y1="0" x2="13" y2="' + len + '" stroke="#fde68a" stroke-width="1"/>' +
          '<g transform="translate(0 ' + len + ')"><rect x="9" y="0" width="8" height="4" rx="1" fill="#b45309"/><path d="M5 6 Q13 2 21 6 L23 26 Q13 32 3 26 Z" fill="' + c1 + '"/><path d="M8 8 L8 25 M13 6 L13 28 M18 8 L18 25" stroke="rgba(255,255,255,.35)" stroke-width="1"/><ellipse cx="13" cy="17" rx="4" ry="6" fill="#fde68a" opacity=".85"/><path d="M10 28 L16 28 L13 34 Z" fill="#b45309"/></g></svg>';
      }
      ln.innerHTML = lh; nav.appendChild(ln);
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
        e.classList.add('sz-host');
        var s = document.createElement('span'); s.className = 'sz-snow'; s.setAttribute('aria-hidden', 'true'); s.innerHTML = capSvg();
        if (getComputedStyle(e).overflow === 'hidden') s.style.top = '0';
        e.insertBefore(s, e.firstChild);
      });
      // Menünün altında buz sarkıtları
      if (nav && !nav.querySelector('.sz-ice')) { var ic = document.createElement('div'); ic.className = 'sz-ice'; ic.innerHTML = icicles(Math.max(320, nav.clientWidth || innerWidth)); nav.appendChild(ic); }
      // Sayfanın en altında kar yığını + kardan adam
      var ft = document.querySelector('footer');
      if (ft && !ft.querySelector('.sz-drift')) {
        var dr = document.createElement('div'); dr.className = 'sz-drift'; dr.setAttribute('aria-hidden', 'true');
        dr.innerHTML = '<svg viewBox="0 0 1000 40" preserveAspectRatio="none"><path d="M0 40 L0 26 Q40 8 90 20 Q140 4 200 18 Q260 2 330 16 Q390 6 450 20 Q520 0 590 16 Q650 6 710 18 Q780 2 850 16 Q920 6 1000 22 L1000 40 Z" fill="#fff" opacity=".95"/><path d="M0 40 L0 32 Q60 20 120 30 Q200 18 280 30 Q380 16 470 30 Q560 18 650 30 Q740 18 830 30 Q920 20 1000 30 L1000 40 Z" fill="#e0f2fe" opacity=".8"/></svg>';
        ft.insertBefore(dr, ft.firstChild);
        var row = ft.querySelector('.sz-trees');
        if (!row) { var fw = ft.querySelector('.wrap'); if (fw) { row = document.createElement('div'); row.className = 'sz-trees'; row.setAttribute('aria-hidden', 'true'); fw.insertBefore(row, fw.firstChild); } }
        if (row) row.insertAdjacentHTML(kind === 'yilbasi' ? 'beforeend' : 'afterbegin', SNOWMAN);
      }
    }

    // Yağan parçacıklar
    var KEY = 'plEfekt', on = !reduce;
    try { var sv = localStorage.getItem(KEY); if (sv === '0') on = false; if (sv === '1') on = true; } catch (e) {}
    var TXT = { '10kasim': ['Ulu Önder Atatürk\'ü saygı, minnet ve özlemle anıyoruz.', 'We remember Atatürk with respect, gratitude and longing.'],
      ramazanayi: ['🌙 Hayırlı Ramazanlar!', '🌙 Ramadan Mubarak!'], kandil: ['✨ Kandiliniz mübarek olsun!', '✨ Blessed holy night!'],
      '23nisan': ['🇹🇷 23 Nisan Ulusal Egemenlik ve Çocuk Bayramı kutlu olsun!', '🇹🇷 Happy National Sovereignty and Children\'s Day!'],
      '19mayis': ['🇹🇷 19 Mayıs Atatürk\'ü Anma, Gençlik ve Spor Bayramı kutlu olsun!', '🇹🇷 Happy Commemoration of Atatürk, Youth and Sports Day!'],
      '30agustos': ['🇹🇷 30 Ağustos Zafer Bayramı kutlu olsun!', '🇹🇷 Happy Victory Day!'], '29ekim': ['🇹🇷 29 Ekim Cumhuriyet Bayramı kutlu olsun!', '🇹🇷 Happy Republic Day!'],
      ramazan: ['🌙 Ramazan Bayramınız mübarek olsun!', '🌙 Happy Eid al-Fitr!'], kurban: ['🌙 Kurban Bayramınız mübarek olsun!', '🌙 Happy Eid al-Adha!'],
      kis: ['❄️ Kış geldi!', '❄️ Winter is here!'], yilbasi: ['🎄 Mutlu yıllar!', '🎄 Happy New Year!'], ilkbahar: ['🌸 Bahar geldi!', '🌸 Spring is here!'], yaz: ['☀️ İyi yazlar!', '☀️ Happy summer!'], sonbahar: ['🍂 Merhaba sonbahar!', '🍂 Hello autumn!'] }[kind];
    var ICON = { '10kasim': '', ramazanayi: '✨', kandil: '✨', '23nisan': '🎉', '19mayis': '🎉', '30agustos': '🎉', '29ekim': '🎉', ramazan: '✨', kurban: '✨', kis: '❄️', yilbasi: '❄️', ilkbahar: '🌸', yaz: '✨', sonbahar: '🍂' }[kind];
    var pill = document.createElement('div'); pill.className = 'sz-pill';
    var yazi = TXT[EN ? 1 : 0];
    // Bayrak emojisi Windows'ta "TR" diye görünür; her cihazda görünsün diye çizim bayrak
    var flag = '<svg viewBox="0 0 30 20" width="22" height="15" aria-hidden="true" style="vertical-align:-2px;border-radius:2px;margin-right:4px"><rect width="30" height="20" fill="#e30a17"/><circle cx="11" cy="10" r="5" fill="#fff"/><circle cx="12.3" cy="10" r="4" fill="#e30a17"/><path d="M17.2 10 L20.9 8.8 L18.6 11.9 L18.6 8.1 L20.9 11.2 Z" fill="#fff"/></svg>';
    var ribbon = '<svg viewBox="0 0 20 28" width="14" height="20" aria-hidden="true" style="vertical-align:-4px;margin-right:6px"><path d="M10 2 C4 2 3 9 7 13 L2 26 L6 25 L10 16 L14 25 L18 26 L13 13 C17 9 16 2 10 2 Z M10 5 C13 5 13 10 10 12 C7 10 7 5 10 5 Z" fill="#111" stroke="#fff" stroke-width=".8"/></svg>';
    pill.innerHTML = '<span></span>' + (ICON ? '<button type="button"></button>' : '');
    var sp = pill.firstChild;
    if (yazi.indexOf('🇹🇷 ') === 0) { sp.innerHTML = flag; sp.appendChild(document.createTextNode(yazi.slice(5))); }
    else if (kind === '10kasim') { sp.innerHTML = ribbon; sp.appendChild(document.createTextNode(yazi)); }
    else sp.textContent = yazi;
    document.body.appendChild(pill);
    var btn = pill.querySelector('button') || document.createElement('button'), cv = null, raf = 0, P = [];
    if (kind === '10kasim') { on = false; }
    function label() { btn.textContent = ICON; btn.classList.toggle('off', !on); var t = on ? (EN ? 'Turn off effects' : 'Efektleri kapat') : (EN ? 'Turn on effects' : 'Efektleri aç'); btn.title = t; btn.setAttribute('aria-label', t); document.body.classList.toggle('sz-nofx', !on); }
    function size() { if (!cv) return; var r = Math.min(window.devicePixelRatio || 1, 1.5); cv.width = innerWidth * r; cv.height = innerHeight * r; cv.getContext('2d').setTransform(r, 0, 0, r, 0, 0); }
    function rnd(a, b) { return a + Math.random() * (b - a); }
    // Fare / parmak: kar ondan kaçar, hareket yönünde rüzgâr eser; tıklayınca kar patlar
    var MX = -999, MY = -999, W = 0, lastX = null;
    function mv(x, y) { if (lastX !== null) W = Math.max(-3, Math.min(3, W + (x - lastX) * .02)); lastX = x; MX = x; MY = y; }
    if (kar) {
      document.addEventListener('pointermove', function (e) { mv(e.clientX, e.clientY); }, { passive: true });
      document.addEventListener('pointerleave', function () { MX = MY = -999; lastX = null; });
      document.addEventListener('pointerdown', function (e) { if (cv) burst(e.clientX, e.clientY, 16, 3.2, false); }, { passive: true });
      // Kar kapaklı bir şeyin üstüne gelince üstündeki kar silkelenir
      document.addEventListener('pointerover', function (e) {
        var h = e.target.closest && e.target.closest('.sz-host'); if (!h || h === e.relatedTarget || h.contains(e.relatedTarget) || !cv) return;
        if (h._szt && Date.now() - h._szt < 1200) return; h._szt = Date.now();
        var b = h.getBoundingClientRect(); for (var k = 0; k < Math.min(14, b.width / 18); k++) burst(b.left + Math.random() * b.width, b.top - 2, 1, .8, true);
      }, { passive: true });
    }
    function burst(x, y, n, sp, drop) {
      for (var i = 0; i < n; i++) { var a = drop ? rnd(2.4, 3.9) : rnd(0, 6.283), v = rnd(.4, 1) * sp; P.push({ x: x, y: y, r: rnd(1.2, 3.2), s: rnd(.4, 1.2), vx: Math.cos(a) * v, vy: Math.sin(a) * v - (drop ? 0 : 1), d: rnd(0, 6.28), a: rnd(0, 6.28), va: rnd(-.05, .05), o: rnd(.7, 1), tmp: 1 }); }
      if (P.length > 420) P.splice(0, P.length - 420);
    }
    function make() {
      var base = kar ? 11 : milli ? 14 : 26, n = Math.round(Math.min(kar ? 140 : milli ? 90 : 46, Math.max(kar ? 40 : 16, innerWidth / base))); P = [];
      for (var i = 0; i < n; i++) P.push({ vx: 0, vy: 0, x: rnd(0, innerWidth), y: rnd(0, innerHeight), r: kar ? (Math.random() < .14 ? rnd(4.5, 7) : rnd(1, 3.4)) : milli ? rnd(3, 6) : din ? rnd(3, 6.5) : rnd(5, 10), s: kind === 'yaz' ? -rnd(.2, .6) : kar ? rnd(.4, 1.5) : rnd(.5, 1.2), d: rnd(0, 6.28), a: rnd(0, 6.28), va: rnd(-.03, .03), o: rnd(.45, .95), c: Math.floor(rnd(0, 3)) });
    }
    var LEAFC = ['#f97316', '#dc2626', '#facc15'], PETAL = ['#f9a8d4', '#fbcfe8', '#fff'];
    function draw(c, p) {
      if (kar) {
        if (p.r > 4.2) { // büyük kar tanesi: altı kollu yıldız
          c.save(); c.translate(p.x, p.y); c.rotate(p.a); c.strokeStyle = 'rgba(255,255,255,' + p.o + ')'; c.lineWidth = 1.3; c.beginPath();
          for (var k = 0; k < 6; k++) { c.rotate(1.0472); c.moveTo(0, 0); c.lineTo(0, p.r); c.moveTo(0, p.r * .55); c.lineTo(p.r * .28, p.r * .8); c.moveTo(0, p.r * .55); c.lineTo(-p.r * .28, p.r * .8); }
          c.stroke(); c.restore(); return;
        }
        c.beginPath(); c.arc(p.x, p.y, p.r, 0, 6.283); c.fillStyle = 'rgba(255,255,255,' + p.o + ')'; c.fill(); return;
      }
      c.save(); c.translate(p.x, p.y); c.rotate(p.a); c.globalAlpha = p.o;
      if (kind === 'yaz') { var g = c.createRadialGradient(0, 0, 0, 0, 0, p.r); g.addColorStop(0, 'rgba(255,240,170,.9)'); g.addColorStop(1, 'rgba(255,240,170,0)'); c.fillStyle = g; c.beginPath(); c.arc(0, 0, p.r, 0, 6.283); c.fill(); }
      else if (milli) { c.fillStyle = p.c % 2 ? '#ffffff' : '#e30a17'; c.fillRect(-p.r, -p.r * .45, p.r * 2, p.r * .9); }
      else if (din) {
        c.fillStyle = p.c === 0 ? '#fde68a' : '#fbbf24';
        if (p.c === 2) { var R = p.r * 1.3; c.beginPath(); c.arc(0, 0, R, Math.PI * .3, Math.PI * 1.7, false); c.arc(R * .45, 0, R * .85, Math.PI * 1.62, Math.PI * .38, true); c.closePath(); c.fill(); }
        else { c.beginPath(); for (var k = 0; k < 10; k++) { var rr = k % 2 ? p.r * .45 : p.r, aa = k * Math.PI / 5 - Math.PI / 2; c.lineTo(Math.cos(aa) * rr, Math.sin(aa) * rr); } c.closePath(); c.fill(); }
      }
      else if (kind === 'ilkbahar') { c.fillStyle = PETAL[p.c]; c.beginPath(); c.ellipse(0, 0, p.r * .9, p.r * .5, 0, 0, 6.283); c.fill(); }
      else { c.fillStyle = LEAFC[p.c]; c.beginPath(); c.moveTo(-p.r, 0); c.quadraticCurveTo(0, -p.r, p.r, 0); c.quadraticCurveTo(0, p.r, -p.r, 0); c.fill(); }
      c.restore();
    }
    function tick() {
      var c = cv.getContext('2d'); c.clearRect(0, 0, innerWidth, innerHeight);
      for (var i = 0; i < P.length; i++) {
        var p = P[i]; p.d += .012; p.a += p.va;
        if (kar) {
          var dx = p.x - MX, dy = p.y - MY, dd = dx * dx + dy * dy;
          if (dd < 9000 && dd > 1) { var f = (9000 - dd) / 9000 * .9, l = Math.sqrt(dd); p.vx += dx / l * f; p.vy += dy / l * f; }
          p.vx = (p.vx + W * .02) * .95; p.vy = p.vy * .95 + (p.tmp ? .03 : 0);
          p.x += p.vx + Math.sin(p.d) * .45 + W * .5; p.y += p.s + p.vy;
          if (p.tmp && (p.y > innerHeight + 12 || p.y < -60 || p.x < -20 || p.x > innerWidth + 20)) { P.splice(i, 1); i--; continue; }
        } else { p.y += p.s; p.x += Math.sin(p.d) * .9; }
        if (p.s > 0 && p.y > innerHeight + 12) { p.y = -12; p.x = rnd(0, innerWidth); }
        if (p.s < 0 && p.y < -12) { p.y = innerHeight + 12; p.x = rnd(0, innerWidth); }
        if (p.x > innerWidth + 12) p.x = -12; if (p.x < -12) p.x = innerWidth + 12;
        draw(c, p);
      }
      W *= .985;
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
    if (['kis', 'yilbasi', 'ilkbahar', 'yaz', 'sonbahar', 'ramazan', 'kurban', 'ramazanayi', 'kandil', '10kasim'].indexOf(kind) < 0 && !MILLI[kind]) return;
    // Sayfadaki kartlar (vitrin, SSS…) sonradan yüklendiği için biraz bekle
    var go = function () { setTimeout(function () { effects(kind); }, 700); };
    if (document.readyState !== 'loading') go(); else document.addEventListener('DOMContentLoaded', go);
  };
  window.PLSezon.oto = oto;
})();
