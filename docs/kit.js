// PenguLive yayıncı kiti: QR kartını çizer (sitedeki tasarım aracı ve OBS kartı aynı kodu kullanır).
// QR kodu sabittir: https://pengulive.com/qr (okutan kişi telefonuna göre doğru mağazaya gider).
(function () {
  var QR = ["1111111000110100001111111","1000001001111111101000001","1011101011000001101011101","1011101011001111001011101","1011101010111000101011101","1000001011101101001000001","1111111010101010101111111","0000000010010010100000000","1011111001000111101111100","0001100000000100100100010","0101101110001111111001011","1101000010100011011000001","0001001100010110011110111","1101110001101100100101010","1001011011100011010111011","1000100101001011100110001","1010011101001100111110100","0000000011100101100011000","1111111000111110101010111","1000001010110010100011001","1011101011011111111110100","1011101010001010011011111","1011101010001000000001101","1000001000111010111111001","1111111011100110010111111"];
  var EN = window.PL_LANG === 'en';
  var BASE = { h: '📱 Okut, ücretsiz indir', lg: 'tr' }; // OBS kartının kendi varsayılanı (linkte yazılmayan)
  var DEF = { lg: EN ? 'en' : 'tr', t: 'kart', bg: '#071c1b', bg2: '#0e8f8a', ac: '#19c3b8', fg: '#f2fbfa', qc: '#071c1b', h: EN ? '📱 Scan to download free' : '📱 Okut, ücretsiz indir', s: 'pengulive.com', ch: '', tw: '', kk: '', logo: 1, grad: 1, r: 28, plat: 1 };
  var KEYS = Object.keys(DEF);
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function color(v, d) { return /^#[0-9a-fA-F]{6}$/.test(v || '') ? v : d; }
  function norm(o) {
    var x = {}; KEYS.forEach(function (k) { x[k] = o && o[k] != null && o[k] !== '' ? o[k] : DEF[k]; });
    ['bg', 'bg2', 'ac', 'fg', 'qc'].forEach(function (k) { x[k] = color(x[k], DEF[k]); });
    x.t = ['kart', 'serit', 'kare'].indexOf(x.t) >= 0 ? x.t : 'kart';
    x.lg = x.lg === 'en' ? 'en' : 'tr';
    x.h = String(x.h).slice(0, 40); x.s = String(x.s).slice(0, 40); x.ch = String(o && o.ch != null ? o.ch : '').slice(0, 30);
    x.tw = /^[a-z0-9_]{2,30}$/i.test(x.tw) ? x.tw.toLowerCase() : ''; x.kk = /^[a-z0-9_-]{2,30}$/i.test(x.kk) ? x.kk.toLowerCase() : '';
    x.logo = Number(x.logo) ? 1 : 0; x.grad = Number(x.grad) ? 1 : 0; x.plat = Number(x.plat) ? 1 : 0;
    x.r = Math.max(0, Math.min(48, Number(x.r) || 0));
    return x;
  }
  // Yayıncıya özel QR: pengulive.com/qr?y=<kanal> (kimin QR'ıyla kaç kişi geldiği panelde görünür)
  var cache = {};
  function rowsFor(slug) {
    if (!slug || !window.qrcode) return QR;
    if (cache[slug]) return cache[slug];
    try {
      var q = window.qrcode(0, 'M'); q.addData('https://pengulive.com/qr?y=' + slug); q.make();
      var n = q.getModuleCount(), rows = [];
      for (var r = 0; r < n; r++) { var s = ''; for (var c = 0; c < n; c++) s += q.isDark(r, c) ? '1' : '0'; rows.push(s); }
      return (cache[slug] = rows);
    } catch (e) { return QR; }
  }
  function qr(x, y, size, dark, ROWS) {
    var n = ROWS.length, m = size / n, out = '';
    for (var r = 0; r < n; r++) {
      var row = ROWS[r], c = 0;
      while (c < n) {
        if (row[c] === '1') { var s = c; while (c < n && row[c] === '1') c++; out += '<rect x="' + (x + s * m).toFixed(2) + '" y="' + (y + r * m).toFixed(2) + '" width="' + ((c - s) * m + .3).toFixed(2) + '" height="' + (m + .3).toFixed(2) + '"/>'; }
        else c++;
      }
    }
    return '<g fill="' + dark + '">' + out + '</g>';
  }
  var F = "Inter, 'Segoe UI', Arial, sans-serif";
  function txt(x, y, size, weight, fill, t, anchor) {
    return '<text x="' + x + '" y="' + y + '" font-family="' + F + '" font-size="' + size + '" font-weight="' + weight + '" fill="' + fill + '"' + (anchor ? ' text-anchor="' + anchor + '"' : '') + '>' + esc(t) + '</text>';
  }
  // a: { logo: 'url ya da data url', av: 'profil fotoğrafı url ya da data url' }
  function svg(o, a) {
    var x = norm(o); a = a || {};
    var ROWS = rowsFor(x.tw || x.kk);
    var W = x.t === 'serit' ? 560 : x.t === 'kare' ? 280 : 340, H = x.t === 'serit' ? 180 : x.t === 'kare' ? 330 : 450, R = x.r;
    var defs = '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + x.bg + '"/><stop offset="1" stop-color="' + (x.grad ? x.bg2 : x.bg) + '"/></linearGradient>' +
      '<clipPath id="av"><circle cx="0" cy="0" r="1"/></clipPath></defs>';
    var s = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + defs +
      '<rect x="1" y="1" width="' + (W - 2) + '" height="' + (H - 2) + '" rx="' + R + '" fill="url(#g)" stroke="' + x.ac + '" stroke-opacity=".45" stroke-width="2"/>';
    function head(cx, cy, center) {
      // Üst satır: kanal (fotoğraf + ad) ya da PenguLive logosu
      var out = '', name = x.ch || (x.logo ? 'PenguLive' : ''), img = x.ch ? a.av : (x.logo ? a.logo : '');
      if (!name && !img) return '';
      var size = 40, tw = name.length * 13.5, total = (img ? size + 10 : 0) + tw, sx = center ? cx - total / 2 : cx;
      if (img) out += '<clipPath id="ac"><rect x="' + sx + '" y="' + (cy - size / 2) + '" width="' + size + '" height="' + size + '" rx="' + (x.ch ? size / 2 : 11) + '"/></clipPath>' +
        '<image href="' + esc(img) + '" xlink:href="' + esc(img) + '" x="' + sx + '" y="' + (cy - size / 2) + '" width="' + size + '" height="' + size + '" clip-path="url(#ac)" preserveAspectRatio="xMidYMid slice"/>';
      out += txt(sx + (img ? size + 10 : 0), cy + 8, 24, 900, x.fg, name);
      return out;
    }
    function chips(cx, y, center) {
      if (!x.plat) return '';
      var L = ['Android', 'iPhone', 'PC'], w = [74, 66, 40], gap = 8, total = w[0] + w[1] + w[2] + gap * 2, sx = center ? cx - total / 2 : cx, out = '';
      L.forEach(function (t, i) { out += '<rect x="' + sx + '" y="' + y + '" width="' + w[i] + '" height="24" rx="12" fill="' + x.fg + '" fill-opacity=".12"/>' + txt(sx + w[i] / 2, y + 16.5, 12, 800, x.fg, t, 'middle'); sx += w[i] + gap; });
      return out;
    }
    if (x.t === 'kart') {
      s += head(W / 2, 46, true);
      s += '<rect x="52" y="82" width="236" height="236" rx="20" fill="#fff"/>' + qr(64, 94, 212, x.qc, ROWS);
      s += txt(W / 2, 354, 20, 800, x.fg, x.h, 'middle') + txt(W / 2, 380, 14, 700, x.ac, x.s, 'middle');
      s += chips(W / 2, 398, true);
      if (x.ch && x.logo) s += txt(W / 2, 438, 11, 700, x.fg, x.lg === 'en' ? 'with PenguLive' : 'PenguLive ile', 'middle').replace('fill="', 'fill-opacity=".55" fill="');
    } else if (x.t === 'serit') {
      s += '<rect x="18" y="18" width="144" height="144" rx="14" fill="#fff"/>' + qr(26, 26, 128, x.qc, ROWS);
      var hx = 186;
      if (x.ch || x.logo) { s += head(hx, 48, false); }
      s += txt(hx, x.ch || x.logo ? 96 : 76, 24, 900, x.fg, x.h) + txt(hx, x.ch || x.logo ? 122 : 104, 15, 700, x.ac, x.s);
      s += chips(hx, x.ch || x.logo ? 136 : 120, false);
    } else {
      s += '<rect x="24" y="24" width="232" height="232" rx="18" fill="#fff"/>' + qr(36, 36, 208, x.qc, ROWS);
      s += txt(W / 2, 290, 18, 800, x.fg, x.h, 'middle') + txt(W / 2, 314, 13, 700, x.ac, x.s, 'middle');
    }
    return s + '</svg>';
  }
  function parse(search) {
    var p = new URLSearchParams(search || ''), o = {};
    KEYS.forEach(function (k) { if (p.has(k)) o[k] = p.get(k); });
    return o;
  }
  function query(o) {
    var x = norm(o), p = new URLSearchParams();
    KEYS.forEach(function (k) { var d = k in BASE ? BASE[k] : DEF[k]; if (String(x[k]) !== String(d)) p.set(k, x[k]); });
    return p.toString();
  }
  function size(o) { var t = norm(o).t; return t === 'serit' ? [560, 180] : t === 'kare' ? [280, 330] : [340, 450]; }
  function target(o) { var x = norm(o), s = x.tw || x.kk; return 'https://pengulive.com/qr' + (s ? '?y=' + s : ''); }
  window.PLKit = { target: target, svg: svg, parse: parse, query: query, norm: norm, size: size, DEF: DEF };
})();
