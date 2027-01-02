// JOLLY-SCRIPT
// JOLLY-VERSION: 30
// ==UserScript==
// @name         VGarz FFA Takip
// @namespace    vgarz-ffa-takip
// @version      2.10
// @description  Onur tablosundaki kalan süreleri oyun ekranında sağ panelde gösterir. Dokununca o sunucuyu seçer ve Oyna'ya basar. El sonu sıralama penceresini kapatır.
// @match        *://vgarz.com/*
// @match        *://*.vgarz.com/*
// @match        *://ugarz.com/*
// @match        *://*.ugarz.com/*
// @grant        none
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  // ---- AYARLAR ----
  const HOF_URL = /ugarz/i.test(location.host) ? '/halloffame' : '/tr/halloffame';   // onur tablosu adresi
  const INCLUDE = /^(FFA-\d+|WUN-1|EKP-1)$/;  // panelde görünecek satırlar
  const SHOW_COUNT = 100;             // panelde en fazla kaç satır (hepsi; panel kaydırılır)
  const ALERT_SECS = 30;              // girdiğin sunucunun bitmesine kaç sn kala uyarı verilsin
  const REFRESH_EVERY_MS = 15000;     // onur tablosu kaç ms'de bir çekilsin
  const RENDER_EVERY_MS = 1000;       // panel kaç ms'de bir yenilensin
  const RELOAD_DELAY_MS = 2000;       // işaretli sunucu bitince kaç ms sonra sayfa yenilensin
  // -----------------

  const TIME_RE = /^\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2})\s*$/;
  const NAME_RE = /^[A-ZÇĞİÖŞÜ0-9]+(?:-[A-ZÇĞİÖŞÜ0-9]+)*$/i;
  const LS_MINE = 'vgarz_ffa_mine';
  const LS_HOF = 'vgarz_hof';
  const LS_AUTO = 'vgarz_ffa_auto';

  function toSeconds(txt) {
    const m = TIME_RE.exec(txt || '');
    if (!m) return null;
    const h = m[1] ? parseInt(m[1], 10) : 0;
    return h * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
  }
  function fmt(s) {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const p = n => String(n).padStart(2, '0');
    return h ? h + ':' + p(m) + ':' + p(sec) : p(m) + ':' + p(sec);
  }

  // Sayfadaki görünen metin parçalarını sırayla toplar (tablo, kutu, ne olursa olsun)
  function textTokens(doc) {
    const out = [];
    const root = doc.body || doc.documentElement;
    if (!root) return out;
    const w = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const p = n.parentElement;
      if (p && /^(SCRIPT|STYLE|NOSCRIPT)$/i.test(p.tagName)) continue;
      const t = (n.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (t) out.push(t);
    }
    return out;
  }
  function isRowStart(tok) {
    const t = (tok || '').replace(/\s+/g, '').toUpperCase().replace(/İ/g, 'I');
    return /^(?:C?FFA|WUN|EKP|EKIP|ALAN|BOMB|CS-?FFA|CEZALI-YEM|TURNUVA)-?\d+/.test(t) || /^VS-[A-Z]+$/.test(t);
  }
  // Son çare: yan yana dizilmiş metinde "sunucu adı ... süre" kalıbını arar
  function streamRows(doc) {
    const out = [];
    let cur = null;
    textTokens(doc).forEach(tk => {
      if (tk.length < 40 && isRowStart(tk)) { cur = { name: normName(tk), secs: null }; out.push(cur); return; }
      if (cur && tk.length <= 24) { const s = timeIn(tk); if (s !== null) cur.secs = s; }
    });
    return out.filter(r => r.name && r.secs !== null);
  }
  function countsOf(doc) {
    const toks = textTokens(doc);
    return {
      toks: toks,
      tr: doc.querySelectorAll('tr').length,
      ad: toks.filter(t => t.length < 40 && normName(t)).length,
      sure: toks.filter(t => toSeconds(t) !== null).length
    };
  }

  // Sunucu adını hücre yazısından çıkarır (yanında "Gold Listesi" gibi ek yazı olsa da)
  function normName(raw) {
    const n = (raw || '').replace(/\s+/g, '').toUpperCase().replace(/İ/g, 'I');
    const m = /(?<![A-Z0-9])(FFA|WUN|EKP|EKIP)-?(\d+)/.exec(n);
    return m ? (m[1] === 'EKIP' ? 'EKP' : m[1]) + '-' + m[2] : null;
  }
  // Hücre yazısından süreyi okur: "29:12", "26:4", "Kalan 29:12 dk" gibi
  function timeIn(text) {
    const strict = toSeconds(text);
    if (strict !== null) return strict;
    if (!text || text.length > 30) return null;
    const u = /^\D{0,8}(?:(\d{1,2})\s*(?:sa|saat|h)\b\.?)?\s*(?:(\d{1,3})\s*(?:dk|dak|dakika|min|m)\b\.?)?\s*(?:(\d{1,3})\s*(?:sn|sny|saniye|sec|s)\b\.?)?\D{0,8}$/i.exec(text);
    if (u && (u[1] || u[2] || u[3])) return (+u[1] || 0) * 3600 + (+u[2] || 0) * 60 + (+u[3] || 0);
    const m = /(?:^|[^\d:])(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2})(?![\d:])/.exec(text || '');
    if (!m) return null;
    return (m[1] ? parseInt(m[1], 10) : 0) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
  }
  // Süre yazı değil de satırın bir özelliğinde duruyorsa (data-end="1766300000" gibi)
  function attrSecs(el) {
    const now = Date.now() / 1000;
    const all = [el].concat(Array.from(el.querySelectorAll('*')));
    for (const x of all) {
      for (const a of Array.from(x.attributes || [])) {
        const v = String(a.value).trim();
        if (/^\d{4}-\d\d-\d\d[T ]/.test(v)) { const t = Date.parse(v) / 1000 - now; if (t > 0 && t < 172800) return Math.floor(t); }
        if (/^\d{9,13}(\.\d+)?$/.test(v)) { let n = parseFloat(v); if (n > 1e12) n /= 1000; const t = n - now; if (n > 1.5e9 && t > 0 && t < 172800) return Math.floor(t); }
        if (/^\d{1,5}$/.test(v) && /(sure|süre|time|left|remain|kalan|end|expire|count|sec)/i.test(a.name) && +v >= 0 && +v <= 7200) return +v;
      }
    }
    return null;
  }
  // Süre metin olarak değil, sitenin CSS'iyle (::before/::after) çiziliyorsa oradan okur
  function paintedText(tr) {
    const el = tr.querySelector('.agxT'), win = tr.ownerDocument.defaultView;
    if (!el || !win) return '';
    return ['::before', '::after']
      .map(p => win.getComputedStyle(el, p).content)
      .filter(c => c && c !== 'none' && c !== 'normal')
      .map(c => c.replace(/^"|"$/g, ''))
      .join('');
  }
  // Tanı için: ilk sunucu satırının ham HTML'i
  function rowHtml(doc) {
    const trs = Array.from(doc.querySelectorAll('tr'));
    const tr = trs.find(t => normName((t.children[0] && t.children[0].textContent) || '')) || trs[1] || trs[0];
    return tr ? tr.outerHTML.replace(/\s+/g, ' ').slice(0, 700) : '(tr yok)';
  }
  // Onur tablosundaki satırlardan ad + kalan süreyi çıkarır
  function parseTable(doc) {
    const out = [], seen = new Set();
    const add = (name, secs) => {
      if (name && secs !== null && INCLUDE.test(name) && !seen.has(name)) { seen.add(name); out.push({ name: name, secs: secs }); }
    };
    doc.querySelectorAll('tr').forEach(tr => {
      const cells = Array.from(tr.children).map(c => (c.textContent || '').trim());
      if (cells.length < 3) return;
      const name = normName(cells[0]) || (cells[1] && cells[1].length < 40 ? normName(cells[1]) : null);
      if (!name) return;
      let secs = null;
      for (let i = cells.length - 1; i >= 1 && secs === null; i--) secs = timeIn(cells[i]);
      if (secs === null) secs = timeIn(paintedText(tr));
      if (secs === null) secs = attrSecs(tr);
      add(name, secs);
    });
    if (out.length) return out;

    // Yedek yol: tablo <tr> değilse, sunucu adını taşıyan öğeden satırı bulup süreyi oku
    doc.querySelectorAll('td, th, div, span, a, li, p').forEach(el => {
      if (el.children.length > 1 || (el.textContent || '').length > 40) return;
      const name = normName(el.textContent);
      if (!name || seen.has(name)) return;
      let row = el.parentElement;
      for (let i = 0; i < 3 && row; i++, row = row.parentElement) {
        const text = (row.textContent || '').trim();
        if ((text.match(/(?:FFA|WUN|EKP|EKIP)-?\d+/gi) || []).length > 1) break;   // çok geniş kap
        let secs = null;
        const leaves = Array.from(row.querySelectorAll('*')).filter(x => x.children.length === 0);
        for (let k = leaves.length - 1; k >= 0 && secs === null; k--) secs = toSeconds((leaves[k].textContent || '').trim());
        if (secs === null) {
          const m = /(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2})$/.exec(text);
          if (m) secs = (m[1] ? parseInt(m[1], 10) : 0) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
        }
        if (secs !== null) { add(name, secs); break; }
      }
    });
    if (!out.length) streamRows(doc).forEach(r => add(r.name, r.secs));
    return out;
  }

  // ---- Onur tablosu sayfasındaysak: sadece veriyi kaydet ----
  if (/halloffame/i.test(location.pathname)) {
    const save = () => {
      const rows = parseTable(document);
      if (rows.length) {
        try { localStorage.setItem(LS_HOF, JSON.stringify({ at: Date.now(), rows: rows })); } catch (e) {}
      }
    };
    save();
    setInterval(save, 2000);
    return;
  }

  // ---- Oyun sayfası ----
  // Sohbet satırlarındaki bağlantılar dokununca profil penceresi açmasın.
  // Sohbet satırı "İSİM #123 : mesaj" biçimindedir; menüdeki diğer bağlantılar aynen çalışır.
  function isChatLink(a) {
    for (let n = a, i = 0; n && i < 4 && n !== document.body; n = n.parentElement, i++) {
      if (/#\d+\s*:/.test(n.textContent || '')) return true;
    }
    return false;
  }
  ['pointerdown', 'touchstart', 'mousedown', 'click'].forEach(type => {
    window.addEventListener(type, e => {
      const a = e.target && e.target.closest ? e.target.closest('a') : null;
      if (!a || !isChatLink(a)) return;
      a.removeAttribute('href'); a.removeAttribute('target');
      if (type === 'click') { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
  });

  let mine = null;
  try { mine = JSON.parse(localStorage.getItem(LS_MINE)); } catch (e) {}

  let snap = null; // {at, rows:[{name, secs}]}
  function loadLocal() {
    try {
      const d = JSON.parse(localStorage.getItem(LS_HOF));
      if (d && d.rows && d.rows.length && (!snap || d.at > snap.at)) snap = d;
    } catch (e) {}
  }
  let lastWhy = '', lastDiag = '', frameNote = '', framing = null;
  // Tablo sayfada JavaScript ile sonradan doluyorsa: gizli çerçevede açıp bekler
  function readViaFrame() {
    if (framing) return framing;
    return framing = new Promise(resolve => {
      const fr = document.createElement('iframe');
      fr.src = HOF_URL;
      fr.style.cssText = 'position:fixed;left:-9999px;top:0;width:800px;height:600px;opacity:0;pointer-events:none;border:0;';
      let tries = 0, note = 'çerçeve: açılamadı';
      const finish = rows => { clearInterval(iv); try { fr.remove(); } catch (e) {} framing = null; frameNote = rows.length ? '' : note; resolve(rows); };
      const iv = setInterval(() => {
        tries++;
        try {
          const d = fr.contentDocument;
          if (d && d.body) {
            const rows = parseTable(d);
            if (rows.length) return finish(rows);
            const c = countsOf(d);
            note = 'çerçeve: satır yok · tr: ' + c.tr + ' · ad: ' + c.ad + ' · süre: ' + c.sure + '\nçerçeve satır: ' + rowHtml(d);
          }
        } catch (e) { note = 'çerçeve: erişilemedi (' + e + ')'; return finish([]); }
        if (tries >= 40) finish([]);
      }, 500);
      document.body.appendChild(fr);
    });
  }
  // Ham metinden (gömülü JSON / betik değişkeni / düz yazı) ad + süre çıkarır
  function fromRaw(txt) {
    const out = [], seen = new Set(), now = Date.now() / 1000;
    const re = /(?<![A-Za-z0-9])(FFA|WUN|EKP|EKIP)-?(\d+)/gi;
    const hits = []; let m;
    while ((m = re.exec(txt))) hits.push({ i: m.index, name: (m[1].toUpperCase() === 'EKIP' ? 'EKP' : m[1].toUpperCase()) + '-' + m[2] });
    hits.forEach((h, k) => {
      if (seen.has(h.name) || !INCLUDE.test(h.name)) return;
      const end = k + 1 < hits.length ? Math.min(hits[k + 1].i, h.i + 400) : h.i + 400;
      const win = txt.slice(h.i, end);
      let secs = null;
      const key = /["']?(?:remaining|remain|timeleft|time_left|left|kalan|sure|süre|secs|seconds|time|end|ends|endsat|endtime|expire|expires|finish|until)\w*["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)/i.exec(win);
      if (key) {
        let v = parseFloat(key[1]);
        if (v > 1e12) v /= 1000;
        if (v > 1.5e9) v = v - now; else if (v > 7200 && v <= 7200000) v = v / 1000;
        if (v >= 0 && v <= 7200) secs = Math.floor(v);
      }
      if (secs === null) {
        const t = /(?:^|[^\d:.])(\d{1,2}):(\d{1,2})(?![\d:])/.exec(win);
        if (t) secs = (+t[1]) * 60 + (+t[2]);
      }
      if (secs !== null) { seen.add(h.name); out.push({ name: h.name, secs: secs }); }
    });
    return out.length >= 2 ? out : [];
  }
  let epNote = '', lastDisc = 0;
  const LS_EP = 'ffa_ep_v1';
  async function tryEndpoint(url) {
    const r = await fetch(url, { credentials: 'include' });
    const t = await r.text();
    let rows = [];
    if (/^\s*[\[{]/.test(t)) rows = fromRaw(t);
    else { rows = parseTable(new DOMParser().parseFromString(t, 'text/html')); if (!rows.length) rows = fromRaw(t); }
    return { rows: rows, note: url + ' → HTTP ' + r.status + ' · ' + t.length + ' · satır:' + rows.length };
  }
  // Sayfanın kullandığı veri adreslerini bulup dener
  async function discover(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const texts = [html];
    const srcs = Array.from(doc.scripts).map(x => x.getAttribute('src')).filter(Boolean)
      .map(u => { try { return new URL(u, location.href); } catch (e) { return null; } })
      .filter(u => u && u.origin === location.origin && !/jquery|bootstrap|gtag|analytics|adsbygoogle|cloudflare/i.test(u.pathname)).slice(0, 6);
    for (const u of srcs) { try { texts.push(await (await fetch(u.href, { credentials: 'include' })).text()); } catch (e) {} }
    const cands = [], seenU = new Set(), notes = [];
    const ws = [];
    texts.forEach(t => {
      (t.match(/wss?:\/\/[^"'`\s<>)]+/g) || []).forEach(x => { if (ws.indexOf(x) < 0) ws.push(x); });
      const re = /["'`]((?:\/|https?:\/\/[^"'`\s]*?(?:vgarz|ugarz)\.com\/)[A-Za-z0-9_\-\/\.]*(?:api|json|hof|hall|stat|server|list|time|remain|sure|kalan)[A-Za-z0-9_\-\/\.\?=&]*)["'`]/gi;
      let m;
      while ((m = re.exec(t))) {
        const u = m[1];
        if (/\.(js|css|png|jpe?g|gif|svg|ico|woff2?|ttf|mp3|webp)(\?|$)/i.test(u) || u.indexOf('//') === 0) continue;
        if (u === HOF_URL || seenU.has(u)) continue;
        seenU.add(u); cands.push(u);
      }
    });
    notes.push('betik adresleri: ' + srcs.map(u => u.pathname).join(', ').slice(0, 160));
    if (ws.length) notes.push('websocket: ' + ws.slice(0, 3).join(' , ').slice(0, 160));
    notes.push('aday: ' + (cands.slice(0, 12).join(' , ') || 'yok').slice(0, 260));
    for (const u of cands.slice(0, 10)) {
      try {
        const r = await tryEndpoint(u);
        notes.push(r.note);
        if (r.rows.length) { try { localStorage.setItem(LS_EP, u); } catch (e) {} epNote = 'veri adresi: ' + u; return { rows: r.rows, notes: notes }; }
      } catch (e) { notes.push(u + ' → hata'); }
    }
    return { rows: [], notes: notes };
  }
  async function refresh() {
    let rows = [], why = '', diag = '', html = '';
    // Daha önce bulunan veri adresi varsa önce onu dene
    let ep = null; try { ep = localStorage.getItem(LS_EP); } catch (e) {}
    if (ep) {
      try { const r = await tryEndpoint(ep); if (r.rows.length) rows = r.rows; else { try { localStorage.removeItem(LS_EP); } catch (e) {} } } catch (e) {}
    }
    if (!rows.length) {
      try {
        const r = await fetch(HOF_URL, { credentials: 'include' });
        const txt = await r.text();
        html = txt;
        if (!r.ok) why = 'HTTP ' + r.status;
        const doc = new DOMParser().parseFromString(txt, 'text/html');
        rows = parseTable(doc);
        const c = countsOf(doc);
        diag = 'adres: ' + r.url + (r.redirected ? ' (yönlendirildi)' : '') + '\nHTTP ' + r.status + ' · ' + (r.headers.get('content-type') || '') +
          '\nboy: ' + txt.length + ' · başlık: ' + (doc.title || '').slice(0, 60) +
          '\ntr: ' + c.tr + ' · ad: ' + c.ad + ' · süre: ' + c.sure + '\nsatır: ' + rowHtml(doc) + '\nmetin: ' + c.toks.join(' | ').slice(0, 200);
        if (!rows.length) { rows = fromRaw(txt); if (rows.length) diag += '\n(süre sayfanın gömülü verisinden okundu)'; }
        if (!rows.length && !why) why = 'tabloda süre yok [ad:' + c.ad + ' süre:' + c.sure + ']';
      } catch (e) { why = 'bağlantı hatası'; diag = 'hata: ' + e; }
    }
    if (!rows.length) { lastWhy = why; lastDiag = diag; }   // sebebi hemen göster, aramaya devam et
    if (!rows.length && html && Date.now() - lastDisc > 120000) {
      lastDisc = Date.now();
      try { const d = await discover(html); rows = d.rows; epNote = d.notes.join('\n'); } catch (e) { epNote = 'keşif hatası: ' + e; }
    }
    if (!rows.length) {
      rows = await readViaFrame();
      if (!rows.length && frameNote) diag += '\n' + frameNote;
    }
    if (rows.length) { why = ''; snap = { at: Date.now(), rows: rows }; }
    else if (epNote) diag += '\n' + epNote;
    lastWhy = rows.length ? '' : why;
    lastDiag = rows.length ? epNote : diag;
    loadLocal();
  }
  function currentList() {
    if (!snap) return [];
    const elapsed = Math.floor((Date.now() - snap.at) / 1000);
    return snap.rows
      .map(r => ({ name: r.name, secs: Math.max(0, r.secs - elapsed) }))
      .sort((a, b) => a.secs - b.secs);
  }

  // ---- Yardımcılar ----
  function visible(el) { return el.getClientRects().length > 0; }
  function fire(el) {
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(t => {
      try { el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })); } catch (e) {}
    });
  }
  const tagRank = el => /^(button|a|input)$/i.test(el.tagName) ? 0 : 1;
  // Önce görünenler, sonra gerçek düğmeler, sonra en içteki öğe (sarmalayıcı kutu değil)
  const cmpBtn = (a, b) => (visible(b) - visible(a)) || (tagRank(a) - tagRank(b)) || (a.children.length - b.children.length);
  function setStatus(t) { stat.textContent = t; }
  const txt = b => ((b.value || b.textContent || '') + '').trim();

  // Listeden sunucuyu seçer, sonra Oyna butonuna basar (senin dokunuşunla)
  function joinOnce(name) {
    let how = null;

    // 1) Açılır liste (select) içindeki seçenek
    const opt = Array.from(document.querySelectorAll('option'))
      .find(o => (o.textContent || '').trim().toUpperCase() === name);
    if (opt && opt.closest('select')) {
      const sel = opt.closest('select');
      sel.value = opt.value;
      opt.selected = true;
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      try { if (window.jQuery) window.jQuery(sel).trigger('change'); } catch (e) {}
      how = 'liste';
    }

    // 2) Daire (radio) ya da düz yazı
    if (!how) {
      const cands = [];
      document.querySelectorAll('label, li, div, span, td').forEach(el => {
        if (el.closest('#ffa-panel')) return;
        if (el.children.length <= 2 && txt(el).toUpperCase() === name) cands.push(el);
      });
      if (!cands.length) { setStatus(name + ': listede yok'); return false; }
      const target = cands.find(visible) || cands[0];
      const radio = target.querySelector('input[type=radio]') ||
        (target.closest('label') || target).querySelector('input[type=radio]') ||
        (target.parentElement && target.parentElement.querySelector('input[type=radio]'));
      if (radio) {
        radio.checked = true;
        radio.dispatchEvent(new Event('input', { bubbles: true }));
        radio.dispatchEvent(new Event('change', { bubbles: true }));
        fire(radio);
        how = 'daire';
      } else {
        fire(target);
        how = 'yazı';
      }
    }

    setTimeout(() => {
      const els = Array.from(document.querySelectorAll('button, a, input[type=button], input[type=submit], div, span, label'))
        .filter(b => !b.closest('#ffa-panel'));
      const find = fn => els.filter(fn).sort(cmpBtn)[0];
      let btn = find(b => /^(oyna|play|başla|baslat)$/i.test(txt(b)));
      if (!btn) btn = find(b => txt(b).length <= 14 && /oyna/i.test(txt(b)));
      if (!btn) btn = find(b => /(^|[-_ ])(play|oyna)/i.test((b.id || '') + ' ' + (b.className && b.className.toString ? b.className.toString() : '')));
      if (btn) {
        fire(btn);
        try { btn.click(); } catch (e) {}
        setStatus(name + ': seçildi (' + how + '), "' + txt(btn).slice(0, 10) + '" basıldı');
      } else {
        const names = Array.from(document.querySelectorAll('button, input[type=button], input[type=submit]'))
          .filter(b => !b.closest('#ffa-panel') && visible(b)).map(b => txt(b).slice(0, 8)).filter(Boolean).slice(0, 6);
        setStatus(name + ': seçildi (' + how + '), Oyna yok. Butonlar: ' + (names.join(' | ') || 'görünmüyor'));
      }
    }, 400);
    return true;
  }

  // Oyna butonunu bulur
  function findPlay() {
    const els = Array.from(document.querySelectorAll('button, a, input[type=button], input[type=submit], div, span, label'))
      .filter(b => !b.closest('#ffa-panel'));
    const find = fn => els.filter(fn).sort(cmpBtn)[0];
    let btn = find(b => /^(oyna|play|başla|baslat)$/i.test(txt(b)));
    if (!btn) btn = find(b => txt(b).length <= 14 && /oyna/i.test(txt(b)));
    return btn;
  }

  const normTr = t => (t || '').replace(/İ/g, 'i').replace(/I/g, 'i').toLowerCase().trim();
  function findSpect() {
    const els = Array.from(document.querySelectorAll('button, a, input[type=button], input[type=submit], div, span, label'))
      .filter(b => !b.closest('#ffa-panel') && visible(b) && normTr(txt(b)) === 'izle');
    return els.sort(cmpBtn)[0];
  }

  // Girişi kontrol eder: Oyna butonu hâlâ ekrandaysa menüde kalmışızdır, tekrar dener (en fazla 3)
  const MAX_TRIES = 3;
  let joinToken = 0;
  function verify(name, n, token) {
    setTimeout(() => {
      if (token !== joinToken) return; // arada başka bir sunucuya dokunuldu
      const btn = findPlay();
      if (btn && visible(btn)) {
        if (n < MAX_TRIES) {
          setStatus(name + ': girmedi, tekrar ' + (n + 1) + '/' + MAX_TRIES);
          joinOnce(name);
          verify(name, n + 1, token);
        } else {
          setStatus(name + ': ' + MAX_TRIES + ' denemede girilemedi, elle bas');
        }
      } else {
        setStatus(name + ': girildi ✓');
      }
    }, 3000);
  }
  let lastJoinAt = 0;
  function join(name) {
    lastJoinAt = Date.now();
    const token = ++joinToken;
    const ok = joinOnce(name);
    if (ok) verify(name, 1, token);
    return ok;
  }

  // ---- Panel ----
  const panel = document.createElement('div');
  panel.id = 'ffa-panel';
  panel.style.cssText = 'position:fixed;top:24%;right:0;max-height:70vh;overflow-y:auto;z-index:2147483647;width:140px;' +
    'background:rgba(10,14,26,.94);color:#fff;font:13px/1.35 sans-serif;padding:8px 9px;' +
    'border-radius:16px 0 0 16px;border:1px solid #ff9800;border-right:0;box-shadow:0 0 18px rgba(255,152,0,.45);';
  const head = document.createElement('div');
  head.style.cssText = 'font-weight:bold;font-size:13px;color:#ffa726;margin-bottom:4px;display:flex;justify-content:space-between;align-items:center;';
  head.innerHTML = '<span>FFA</span><span id="ffa-toggle" style="opacity:.9;font-size:18px;line-height:1;padding:2px 8px;margin:-3px -4px -3px 0;">–</span>';
  const stat = document.createElement('div');
  stat.style.cssText = 'font-size:11px;color:#9fd;margin-bottom:5px;word-break:break-word;';
  const body = document.createElement('div');
  const nextBox = document.createElement('div');
  nextBox.style.cssText = 'display:none;margin:4px 0;padding:12px 6px;border-radius:10px;background:#c62828;' +
    'color:#fff;font-weight:bold;font-size:15px;text-align:center;animation:ffapulse 1s infinite;';
  const styleEl = document.createElement('style');
  styleEl.textContent = '@keyframes ffapulse{0%,100%{opacity:1}50%{opacity:.45}}' +
    '#ffa-panel.ffa-min{width:auto !important;min-width:0 !important;padding:2px 6px !important;overflow:hidden !important;}' +
    '#ffa-panel.ffa-min>*:not(:first-child){display:none !important;}' +
    '#ffa-panel.ffa-min>:first-child{margin-bottom:0 !important;gap:10px;}';
  document.head.appendChild(styleEl);
  // Anahtarlar (hepsi varsayılan KAPALI): GEÇİŞ, GOLD, OYNA
  const LS_GOLD = 'vgarz_ffa_zx', LS_PLAY = 'vgarz_ffa_play';
  const rd = k => { try { return localStorage.getItem(k) === '1'; } catch (e) { return false; } };
  const wr = (k, v) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch (e) {} };
  const LS_SPECT = 'vgarz_ffa_spect';
  let auto = rd(LS_AUTO), goldOn = rd(LS_GOLD), playOn = rd(LS_PLAY), spectOn = rd(LS_SPECT);
  if (playOn && spectOn) { spectOn = false; wr(LS_SPECT, false); }

  const chips = document.createElement('div');
  chips.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin:3px 0 6px;';
  function mkChip(label) {
    const c = document.createElement('div');
    c.textContent = label;
    c.style.cssText = 'flex:1 1 40%;padding:10px 0;border-radius:10px;text-align:center;font-size:11px;font-weight:900;' +
      'border:1px solid #2a3558;user-select:none;touch-action:manipulation;cursor:pointer;';
    chips.appendChild(c);
    return c;
  }
  const chipAuto = mkChip('GEÇİŞ'), chipGold = mkChip('GOLD'), chipPlay = mkChip('OYNA'), chipSpect = mkChip('İZLE');
  function paintChips() {
    const GREEN = 'linear-gradient(135deg,#00c853,#00e676)', OFF = '#141a2c', ORANGE = 'linear-gradient(135deg,#ff9800,#ff3d00)';
    const paint = (el, bg) => {
      el.style.background = bg;
      const lit = bg !== OFF;
      el.style.color = bg === GREEN ? '#00130a' : lit ? '#fff' : '#9fb0ff';
      el.style.borderColor = bg === GREEN ? '#69f0ae' : lit ? '#ffab40' : '#2a3558';
      el.style.boxShadow = bg === GREEN ? '0 0 12px rgba(0,230,118,.55)' : lit ? '0 0 12px rgba(255,109,0,.6)' : 'none';
    };
    const col = on => on ? GREEN : OFF;
    paint(chipAuto, col(auto));
    paint(chipPlay, col(playOn));
    paint(chipSpect, col(spectOn));
    paint(chipGold, col(goldOn));
  }

  // Gerçek bir dokunuşun ürettiği olay dizisinin aynısı (pointer + touch + mouse + click)
  function fireAt(el, x, y) {
    const base = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
    let tc = null;
    try { tc = new Touch({ identifier: 7, target: el, clientX: x, clientY: y, pageX: x + scrollX, pageY: y + scrollY }); } catch (e) {}
    const seq = [
      ['pointerdown', 'p'], ['touchstart', 't'], ['pointerup', 'p'], ['touchend', 't'],
      ['mousedown', 'm'], ['mouseup', 'm'], ['click', 'm']
    ];
    seq.forEach(([type, k]) => {
      try {
        let ev;
        if (k === 'p' && window.PointerEvent) ev = new PointerEvent(type, Object.assign({ pointerId: 7, pointerType: 'touch', isPrimary: true }, base));
        else if (k === 't') {
          if (!tc || !window.TouchEvent) return;
          const end = type === 'touchend';
          ev = new TouchEvent(type, { bubbles: true, cancelable: true, view: window, touches: end ? [] : [tc], targetTouches: end ? [] : [tc], changedTouches: [tc] });
        } else ev = new MouseEvent(type, base);
        el.dispatchEvent(ev);
      } catch (e) {}
    });
  }
  // Gerçekten görünüyor mu? (opacity:0, visibility:hidden, ekran dışı ve üstü örtülü olanları ayıklar)
  function shown(el) {
    if (!el || !visible(el)) return false;
    try { if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false; } catch (e) {}
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false;
    const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)));
    return !!top && (top === el || el.contains(top) || top.contains(el));
  }
  // Uygulamada birden fazla sekme varsa dokunuş "hangi hesaplarda?" penceresini açar
  function viaBridge(kind) {
    try { if (window.JollyBridge && JollyBridge.tabCount() > 1) { JollyBridge.pick(kind); return true; } } catch (e) {}
    return false;
  }
  chipAuto.addEventListener('click', () => { if (viaBridge('auto')) return; auto = !auto; wr(LS_AUTO, auto); paintChips(); });
  chipPlay.addEventListener('click', () => {
    if (viaBridge('play')) return;
    playOn = !playOn; wr(LS_PLAY, playOn);
    if (playOn && spectOn) { spectOn = false; wr(LS_SPECT, false); }
    paintChips();
  });
  chipSpect.addEventListener('click', () => {
    if (viaBridge('spect')) return;
    spectOn = !spectOn; wr(LS_SPECT, spectOn);
    if (spectOn && playOn) { playOn = false; wr(LS_PLAY, false); }
    setStatus(spectOn ? 'Oto İzle açık: her el sonunda İzle\'ye basar' : 'Oto İzle kapalı');
    paintChips();
  });
  // KENDİ dokunuşların: oyundaki İzle'ye bir kere basınca Oto İzle açılır (el bittikçe izlemeye devam eder),
  // Oyna'ya basınca kapanır. Script'in kendi basışları (güvenilir olmayan olay) bunu tetiklemez.
  document.addEventListener('click', e => {
    try {
      if (!e.isTrusted) return;
      const b = e.target && e.target.closest ? e.target.closest('button, a, input[type=button], input[type=submit], div, span') : null;
      if (!b || b.closest('#ffa-panel')) return;
      const t = normTr(txt(b));
      if (t === 'oyna' && spectOn) {
        spectOn = false; wr(LS_SPECT, false); paintChips();
        setStatus('Oto İzle kapandı (Oyna\'ya bastın)');
      } else if (t === 'izle' && !spectOn) {
        spectOn = true; wr(LS_SPECT, true);
        if (playOn) { playOn = false; wr(LS_PLAY, false); }
        paintChips();
        setStatus('Oto İzle açıldı: her el sonunda İzle\'ye basar (Oyna\'ya basınca kapanır)');
      }
    } catch (err) {}
  }, true);
  const LS_ZXSEL = 'vgarz_ffa_zxsel';
  let zxPicking = false, zxTimer = null, zxLong = false;
  function cssPath(el) {
    const parts = [];
    for (let i = 0; el && el.nodeType === 1 && i < 5; i++, el = el.parentElement) {
      if (el.id) { parts.unshift('#' + CSS.escape(el.id)); break; }
      let t = el.tagName.toLowerCase();
      const sib = el.parentElement ? Array.from(el.parentElement.children).filter(c => c.tagName === el.tagName) : [];
      if (sib.length > 1) t += ':nth-of-type(' + (sib.indexOf(el) + 1) + ')';
      parts.unshift(t);
    }
    return parts.join(' > ');
  }
  // Otomatik bulunamazsa: önce Z sonra X düğmesine dokunarak gösterilir (dokunuş oyuna gitmez)
  function pickZX() {
    if (zxPicking) return;
    zxPicking = true; goldOn = false; wr(LS_GOLD, false); paintChips();
    const got = [];
    const types = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click'];
    let last = 0;
    const stop = () => { types.forEach(t => document.removeEventListener(t, handler, true)); zxPicking = false; };
    function handler(e) {
      if (panel.contains(e.target)) return;
      e.stopImmediatePropagation();
      if (e.cancelable) e.preventDefault();
      if ((e.type !== 'pointerdown') || Date.now() - last < 500) return;
      last = Date.now();
      got.push({ sel: cssPath(e.target), x: e.clientX / innerWidth, y: e.clientY / innerHeight });
      if (got.length === 1) { setStatus('Şimdi X düğmesine dokun'); return; }
      const data = JSON.stringify({ z: got[0], x: got[1] });
      try { localStorage.setItem(LS_ZXSEL, data); } catch (er) {}
      try { if (window.JollyBridge && JollyBridge.goldSel) JollyBridge.goldSel(data); } catch (er) {}
      setStatus('Z ve X seçildi. Açmak için GOLD\'a dokun');
      setTimeout(stop, 600);
    }
    types.forEach(t => document.addEventListener(t, handler, { capture: true, passive: false }));
    setStatus('Önce Z düğmesine dokun');
    setTimeout(() => { if (zxPicking && got.length < 2) { stop(); setStatus('Seçim iptal (süre doldu)'); } }, 20000);
  }
  chipGold.addEventListener('pointerdown', () => { zxLong = false; zxTimer = setTimeout(() => { zxLong = true; pickZX(); }, 700); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(t => chipGold.addEventListener(t, () => clearTimeout(zxTimer)));
  chipGold.addEventListener('click', () => {
    if (zxLong) { zxLong = false; return; }
    if (zxPicking) return;
    if (viaBridge('gold')) return;
    goldOn = !goldOn; wr(LS_GOLD, goldOn); paintChips();
    setStatus(goldOn ? 'Oto Gold açık' : 'Oto Gold kapalı');
  });

  // ---- Uygulama (sekmeler) için kumanda arayüzü ----
  let lastFollow = 0, lastName = '';
  function pressEsc() {
    const target = document.querySelector('canvas') || document;
    ['keydown', 'keyup'].forEach(type => {
      const e = new KeyboardEvent(type, { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
      try {
        Object.defineProperty(e, 'keyCode', { get: () => 27 });
        Object.defineProperty(e, 'which', { get: () => 27 });
      } catch (x) {}
      target.dispatchEvent(e);
    });
  }
  window.__jollyCtl = {
    get(kind) { return kind === 'gold' ? goldOn : kind === 'play' ? playOn : kind === 'spect' ? spectOn : kind === 'auto' ? auto : false; },
    set(kind, on, selStr) {
      on = !!on;
      if (kind === 'gold') {
        // başka sekmede gösterilen Z/X seçimi buraya da gelsin
        if (selStr && selStr.indexOf('"z"') >= 0) { try { localStorage.setItem(LS_ZXSEL, selStr); } catch (e) {} }
        goldOn = on; wr(LS_GOLD, on);
        setStatus(on ? 'Oto Gold açık' : 'Oto Gold kapalı');
      } else if (kind === 'play') {
        playOn = on; wr(LS_PLAY, on);
        if (on && spectOn) { spectOn = false; wr(LS_SPECT, false); }
      } else if (kind === 'spect') {
        spectOn = on; wr(LS_SPECT, on);
        if (on && playOn) { playOn = false; wr(LS_PLAY, false); }
      } else if (kind === 'auto') { auto = on; wr(LS_AUTO, on); }
      paintChips();
      return 'ok';
    },
    // Ana hesabın seçili sunucusu ve oyunda olup olmadığı: "FFA-3|1"
    state() {
      let name = '';
      document.querySelectorAll('select').forEach(sel => {
        if (name) return;
        const has = Array.from(sel.options).some(o => /^(FFA|CFFA|GSZ|VS-|WUN|EKP|EKIP|TURNUVA|ALAN|BOMB)/i.test((o.textContent || '').trim()));
        const o = sel.options[sel.selectedIndex];
        if (has && o) name = (o.textContent || '').trim().toUpperCase();
      });
      const pb = findPlay();
      return name + '|' + ((pb && shown(pb)) ? '0' : '1');
    },
    // Takipçi hesap: ana hesap başka sunucudaysa oyundan çıkar (Esc) ve o sunucuya girer
    follow(name) {
      if (!name) return 'no';
      if (findFeeDialog()) return 'fee';
      const pb = findPlay();
      const menu = !!(pb && shown(pb));
      const cur = this.state().split('|')[0];
      if (!menu && (!cur || cur === name)) return 'ingame';
      if (name === lastName && Date.now() - lastFollow < 6000) return 'wait';
      lastName = name;
      lastFollow = Date.now();
      setStatus('Takip: ' + name);
      if (menu) return join(name) ? 'join' : 'fail';
      pressEsc();
      setTimeout(() => join(name), 800);
      return 'leave';
    }
  };
  paintChips();
  const info = document.createElement('div');
  info.style.cssText = 'font-size:10px;color:#8a93a6;margin-bottom:3px;word-break:break-word;';
  info.style.cursor = 'pointer';
  info.addEventListener('click', () => {
    let box = document.getElementById('ffa-diag');
    if (box) { box.remove(); return; }
    box = document.createElement('div');
    box.id = 'ffa-diag';
    box.style.cssText = 'position:fixed;left:6px;right:6px;bottom:6px;max-height:55vh;z-index:2147483647;background:#101420;color:#cfe;' +
      'border:1px solid #456;border-radius:8px;padding:8px;font:11px/1.35 monospace;white-space:pre-wrap;word-break:break-all;overflow:auto;';
    box.textContent = 'TANI (kapatmak için dokun)\n' + location.host + ' · betik 2.13 · ' + HOF_URL + '\n\n' + (lastDiag || 'Okuma başarılı, ayrıntı yok.');
    box.addEventListener('click', () => box.remove());
    document.body.appendChild(box);
  });
  panel.append(head, stat, info, chips, nextBox, body);
  document.body.appendChild(panel);

  // Sağ üstteki –/+ : panelin tamamını toplar (başlık hariç hepsi gizlenir), tekrar dokununca açılır
  const LS_MIN = 'vgarz_ffa_min';
  let collapsed = false;
  try { collapsed = localStorage.getItem(LS_MIN) === '1'; } catch (e) {}
  function paintMin() {
    panel.classList.toggle('ffa-min', collapsed);
    head.querySelector('#ffa-toggle').textContent = collapsed ? '+' : '–';
  }
  paintMin();
  head.addEventListener('click', () => {
    collapsed = !collapsed;
    try { localStorage.setItem(LS_MIN, collapsed ? '1' : '0'); } catch (e) {}
    paintMin();
  });

  let lastEndRefresh = 0;
  let vibratedFor = null, showNextUntil = 0;
  function render() {
    const list = currentList();
    info.textContent = (snap ? 'Veri: ' + snap.rows.length + ' sunucu · ' + Math.max(0, Math.floor((Date.now() - snap.at) / 1000)) + ' sn' : '') +
      (lastWhy ? (snap ? ' · ' : '') + 'okunamadı: ' + lastWhy + ' ▸ ayrıntı için dokun' : '');
    body.innerHTML = '';
    if (!list.length) {
      body.textContent = 'Veri bekleniyor';
      return;
    }
    list.slice(0, SHOW_COUNT).forEach(f => {
      const row = document.createElement('div');
      const isMine = mine && mine.name === f.name;
      row.style.cssText = 'display:flex;justify-content:space-between;padding:7px 8px;margin:3px 0;font-size:13px;border-radius:9px;background:#0f1526;' +
        (isMine ? 'border:1px solid #00e5ff;box-shadow:0 0 10px rgba(0,229,255,.4);color:#00e5ff;font-weight:bold;' : 'border:1px solid #1b2442;');
      row.innerHTML = '<span>' + f.name + (isMine ? ' ★' : '') + '</span><span>' + fmt(f.secs) + '</span>';
      row.addEventListener('click', () => {
        const ok = join(f.name);
        if (!ok) { row.style.outline = '1px solid red'; return; }
        mine = { name: f.name };
        vibratedFor = null; showNextUntil = 0;
        try { localStorage.setItem(LS_MINE, JSON.stringify(mine)); } catch (e) {}
        render();
      });
      body.appendChild(row);
    });

    // Girdiğin sunucunun bitmesine az kaldıysa: titret + "SIRADAKİ" butonunu göster
    let showNext = false;
    if (mine) {
      const cur = list.find(x => x.name === mine.name);
      if (cur && cur.secs <= ALERT_SECS) {
        showNext = true;
        if (vibratedFor !== mine.name) {
          vibratedFor = mine.name;
          try { navigator.vibrate([300, 150, 300, 150, 300]); } catch (e) {}
        }
      }
    }
    if (Date.now() < showNextUntil) showNext = true;
    const nxt = list.find(x => (!mine || x.name !== mine.name) && x.secs > 5);
    if (showNext && nxt) {
      nextBox.style.display = 'block';
      nextBox.textContent = 'SIRADAKİ: ' + nxt.name + ' ' + fmt(nxt.secs);
      nextBox.onclick = () => {
        if (!join(nxt.name)) return;
        mine = { name: nxt.name };
        vibratedFor = null; showNextUntil = 0;
        try { localStorage.setItem(LS_MINE, JSON.stringify(mine)); } catch (e) {}
        render();
      };
    } else {
      nextBox.style.display = 'none';
    }

    // Süresi biten satır varsa sayfayı yenilemeden süreleri yeniden çek
    if (list.some(x => x.secs <= 0) && Date.now() - lastEndRefresh > 5000) {
      lastEndRefresh = Date.now();
      if (mine) {
        const m = list.find(x => x.name === mine.name);
        if (m && m.secs <= 0) {
          if (auto) {
            // Anahtar açıksa: biten sunucudan sonra en kısa süreli sıradakine geç
            const next = list.find(x => x.name !== m.name && x.secs > 5);
            if (next) setTimeout(() => {
              if (join(next.name)) {
                mine = { name: next.name };
                vibratedFor = null; showNextUntil = 0;
                try { localStorage.setItem(LS_MINE, JSON.stringify(mine)); } catch (e) {}
                render();
              }
            }, 1500);
          }
          mine = null;
          vibratedFor = null;
          showNextUntil = Date.now() + 60000;
          try { localStorage.removeItem(LS_MINE); } catch (e) {}
        }
      }
      setTimeout(() => refresh().then(render), RELOAD_DELAY_MS);
    }
  }

  // ---- El sonu sıralama penceresini (ISIM / SKOR + Kapat) otomatik kapat ----
  function closeRanking() {
    const BTN = 'button, input[type=button], input[type=submit], a';
    const isKapat = x => /^kapat$/i.test(txt(x)) && visible(x) && !x.closest('#ffa-panel');
    for (const sel of [BTN, 'div, span']) {
      const btns = Array.from(document.querySelectorAll(sel)).filter(isKapat);
      for (const b of btns) {
        let p = b.parentElement, ok = false;
        for (let i = 0; i < 6 && p; i++, p = p.parentElement) {
          const t = (p.innerText || '').toUpperCase().replace(/İ/g, 'I');
          if (t.length > 1500) break;
          if (Array.from(p.querySelectorAll(BTN)).filter(isKapat).length > 1) break; // çok geniş kap: başka Kapat'lar da var
          // Ayarlar penceresi (onay kutuları / "Isim göster", "Skor göster") sıralama değildir: dokunma
          if (p.querySelector('input[type=checkbox]') || t.indexOf('PERFORMANS MODU') >= 0 || t.indexOf('YILBASI TEMASI') >= 0) break;
          if (t.indexOf('ISIM') >= 0 && t.indexOf('SKOR') >= 0) { ok = true; break; }
        }
        if (ok) {
          fire(b);
          try { b.click(); } catch (e) {}
          setStatus('Sıralama penceresi kapatıldı');
          return;
        }
      }
    }
  }
  setInterval(closeRanking, 1500);

  // ---- Oto Gold ve Oto Oyna döngüleri ----
  const PLAY_WAIT_MS = 5000;        // Oyna butonu bu kadar süre ekranda kalırsa bas
  const SPECT_EVERY_MS = 900;       // Oto İzle: menü görünür kaldıkça saniyede bir İzle'ye basar
  const PLAY_RETRY_MS = 15000;      // iki Oto Oyna denemesi arası
  let playSeen = 0, lastPlayTry = 0;

  // ---- Oto Gold (GOLD düğmesi): açıkken Z ve X BASILI TUTULUR, kapatınca bırakılır ----
  const ZX_EVERY_MS = 40;           // basılı tuş tekrarı
  const ZX_REFRESH_MS = 2000;       // ne olursa olsun bu aralıkla yeniden bas (bırak-bas aynı anda, boşluk olmaz)
  const ZX_KEYS = [['z', 'KeyZ', 90], ['x', 'KeyX', 88]];
  let zxDown = false, zxEls = [], zxSince = 0, zxStale = false, zxMenu = false, zxTicks = 0, zxServer = '', zxBurst = [];
  const zxMark = () => { zxStale = true; };
  // Ekrana gerçek parmak/fare değip kalkınca oyun basışı bırakabiliyor: hemen yeniden bas
  ['touchend', 'touchcancel', 'mouseup'].forEach(t => document.addEventListener(t, e => {
    if (e.isTrusted && !panel.contains(e.target)) setTimeout(zxMark, 100);
  }, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', zxMark);
  window.addEventListener('focus', zxMark);
  function zxKey(type, k, repeat) {
    const target = document.querySelector('canvas') || document;
    const e = new KeyboardEvent(type, { key: k[0], code: k[1], repeat: repeat, bubbles: true, cancelable: true });
    try {
      Object.defineProperty(e, 'keyCode', { get: () => k[2] });
      Object.defineProperty(e, 'which', { get: () => k[2] });
    } catch (x) {}
    target.dispatchEvent(e);
  }
  // Ekrandaki Z / X düğmesi: önce elle gösterilen, sonra "Z"/"X" yazan öğe, en son bilinen ekran yeri
  const ZX_SPOT = { z: [0.042, 0.515], x: [0.171, 0.515] };
  function zxCenter(el) { const r = el.getBoundingClientRect(); return { el: el, x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  // Menü açık mı: açıkken ekranda o noktada sunucu listesi / İzle butonu var, onlara basılmaz
  function zxInMenu() {
    const pb = findPlay();
    if (pb && shown(pb)) return true;
    const gm = document.querySelector('#gamemode');
    return !!(gm && shown(gm));
  }
  function zxAt(fx, fy) {
    if (zxInMenu()) return null;
    const x = fx * innerWidth, y = fy * innerHeight;
    const el = document.elementFromPoint(x, y);
    if (!el || panel.contains(el) || /^(body|html|select|option|input|textarea|a)$/i.test(el.tagName) || /spectate|gamemode|play|skin/i.test(el.id || '')) return null;
    return { el: el, x: x, y: y };                 // canvas ise de dokunuş tam düğmenin üstüne gider
  }
  function zxFind(letter) {
    let saved = null;
    try { saved = (JSON.parse(localStorage.getItem(LS_ZXSEL)) || {})[letter]; } catch (e) {}
    if (saved) {
      let el = null;
      try { el = document.querySelector(saved.sel); } catch (e) {}
      if (el && !/^(body|html|canvas)$/i.test(el.tagName) && visible(el)) return zxCenter(el);
      return zxAt(saved.x, saved.y);
    }
    if (!('ontouchstart' in window)) return null;   // PC: ekran düğmesi aranmaz, klavyeden Z X basılı tutulur
    const spot = zxAt(ZX_SPOT[letter][0], ZX_SPOT[letter][1]);
    if (spot) return spot;
    const label = Array.from(document.querySelectorAll('div, span, b, p, small, button, a, label'))
      .find(n => !panel.contains(n) && n.children.length === 0 && (n.textContent || '').trim().toUpperCase() === letter.toUpperCase() && visible(n));
    return label ? zxCenter((label.parentElement && label.parentElement.querySelector('img, svg, i')) || label) : null;
  }
  const zxName = b => b.el.tagName.toLowerCase() + (b.el.id ? '#' + b.el.id : '');
  function zxTouch(down) {
    const hasTouch = 'ontouchstart' in window;
    const list = zxEls.map((t, n) => {
      const el = t.el, x = t.x, y = t.y;
      let touch = null;
      try { touch = new Touch({ identifier: 101 + n, target: el, clientX: x, clientY: y, pageX: x + scrollX, pageY: y + scrollY }); } catch (e) {}
      return { el: el, x: x, y: y, id: 101 + n, touch: touch };
    });
    list.forEach((b, n) => {
      const base = { bubbles: true, cancelable: true, clientX: b.x, clientY: b.y, view: window };
      const send = ev => { try { b.el.dispatchEvent(ev); } catch (e) {} };
      try { send(new PointerEvent(down ? 'pointerdown' : 'pointerup', Object.assign({ pointerId: b.id, pointerType: hasTouch ? 'touch' : 'mouse', isPrimary: n === 0, buttons: down ? 1 : 0 }, base))); } catch (e) {}
      if (hasTouch && b.touch) {
        const all = (down ? list.slice(0, n + 1) : list.slice(n + 1)).map(o => o.touch).filter(Boolean);
        try { send(new TouchEvent(down ? 'touchstart' : 'touchend', { bubbles: true, cancelable: true, touches: all, targetTouches: down ? [b.touch] : [], changedTouches: [b.touch] })); } catch (e) {}
      } else {
        send(new MouseEvent(down ? 'mousedown' : 'mouseup', Object.assign({ buttons: down ? 1 : 0 }, base)));
      }
    });
  }
  function zxPress() {
    zxEls = ['z', 'x'].map(zxFind).filter(Boolean);
    zxTouch(true);
    zxSince = Date.now();
    zxStale = false;
  }
  // Ekran düğmeleri bulunduysa sadece onlar basılı tutulur; klavye tekrarı yalnız yedek yol (ikisi birden tıkıyordu)
  setInterval(() => {
    if (goldOn && !zxDown) {
      zxDown = true;
      zxPress();
      ZX_KEYS.forEach(k => zxKey('keydown', k, false));
      setStatus(!('ontouchstart' in window) ? 'Oto Gold: Z X basılı' : zxEls.length === 2 ? 'Oto Gold basılı: ' + zxEls.map(zxName).join(' ') : 'Oto Gold: Z X tuşu basılı. Akmıyorsa GOLD\'a uzun bas');
    } else if (goldOn) {
      ZX_KEYS.forEach(k => zxKey('keydown', k, true));
      if (++zxTicks % 5 === 0) {                                 // 200 ms'de bir (kasmasın)
        const menu = zxInMenu();
        const server = window.__jollyCtl ? window.__jollyCtl.state().split('|')[0] : '';
        // yeni oyuna / FFA'ya girince: hemen, sonra oyun yüklenirken iki kez daha bas
        if ((zxMenu && !menu) || server !== zxServer) zxBurst = [0, 700, 1600].map(ms => Date.now() + ms);
        zxMenu = menu; zxServer = server;
      }
      if (zxBurst.length && Date.now() >= zxBurst[0]) { zxBurst.shift(); zxStale = true; }
      const age = Date.now() - zxSince;
      const lost = zxEls.length < 2 ? ('ontouchstart' in window) && age >= 500 : zxEls.some(b => !b.el.isConnected);
      if (age >= ZX_REFRESH_MS) zxStale = true;
      if (zxStale || lost) {                                   // sorun yoksa hiç bırakma
        zxTouch(false); zxPress();
        // yeni oyuna girince klavye yolu da baştan basılsın
        ZX_KEYS.forEach(k => { zxKey('keyup', k, false); zxKey('keydown', k, false); });
      }
    } else if (zxDown) {
      zxDown = false;
      ZX_KEYS.forEach(k => zxKey('keyup', k, false));
      zxTouch(false);
      zxEls = [];
    }
  }, ZX_EVERY_MS);

  setInterval(() => {
    if (!playOn && !spectOn) { playSeen = 0; return; }
    if (findFeeDialog()) return;                          // ücret penceresi açıkken Oyna'ya basma
    const pb = findPlay();
    if (!(pb && visible(pb))) { playSeen = 0; lastPlayTry = 0; return; }   // oyundayız
    const now = Date.now();
    if (!playSeen) { playSeen = now; return; }
    // Oto İzle: menü görünür kaldıkça saniyede bir İzle'ye basar; Oto Oyna eski bekleme süreleriyle
    const waitMs = spectOn ? 0 : PLAY_WAIT_MS, retryMs = spectOn ? SPECT_EVERY_MS : PLAY_RETRY_MS;
    if (now - playSeen < waitMs || now - lastPlayTry < retryMs) return;
    lastPlayTry = now;
    if (spectOn) {                                        // İZLE modu: Oyna yerine İzle'ye bas
      const sb = findSpect();
      if (sb) { fire(sb); setStatus('Oto İzle: İzle\'ye basıldı'); }
      else setStatus('Oto İzle: İzle butonu bulunamadı');
      return;
    }
    if (mine && join(mine.name)) return;                  // son sunucuya geri dön
    lastJoinAt = Date.now();
    fire(pb);
    try { pb.click(); } catch (e) {}
    setStatus('Oto Oyna: Oyna\'ya basıldı');
  }, 1000);


  // ---- Ücretli oda: "Bu odaya giriş ücreti ... Kabul ediyor musunuz?" -> Evet ----
  // OYNA açıkken pencere kim açarsa açsın (betik, oyun ya da sen) Evet'e basar. Tutar sınırı yok.
  // Takılma koruması: saatte en fazla 60 pencere. Evet kapanmazsa 3 farklı yöntemle tekrar dener.
  const FEE_RE = /giri[sş]\s*[uü]creti/i;
  const FEE_MAX_PER_HOUR = 60;
  let feeTimes = [], feeCount = 0, feeBusy = null;
  const feeCapOk = () => { const n = Date.now(); feeTimes = feeTimes.filter(t => n - t < 3600000); return feeTimes.length < FEE_MAX_PER_HOUR; };
  function findFeeDialog() {
    const els = document.querySelectorAll('div,p,span,td,label,form,section,h1,h2,h3,h4');
    for (const c of els) {
      if (c.children.length > 8 || panel.contains(c) || !visible(c)) continue;
      const t = c.textContent || '';
      if (t.length > 400 || !FEE_RE.test(t)) continue;
      let box = c;
      for (let i = 0; i < 5 && box && box !== document.body; i++, box = box.parentElement) {
        if ((box.textContent || '').length > 700) break;
        const btn = Array.from(box.querySelectorAll('button,input[type=button],input[type=submit],a,div,span'))
          .find(x => !panel.contains(x) && visible(x) && x.children.length === 0 && /^\s*(evet|tamam|onayla)\s*$/i.test(x.value || x.textContent || ''));
        if (btn) return { box: box, btn: btn };
      }
    }
    return null;
  }
  function pressFee(b, level) {
    if (level === 0) { try { b.click(); } catch (e) {} return; }          // düz tıklama
    if (level === 1) { fire(b); return; }                                  // pointer/mouse dizisi
    const r = b.getBoundingClientRect();                                   // ekran koordinatına dokunuş
    fireAt(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) || b, r.left + r.width / 2, r.top + r.height / 2);
  }
  try {   // pencere tarayıcının kendi onay kutusuysa
    const origConfirm = window.confirm;
    window.confirm = function (msg) {
      if (playOn && FEE_RE.test(String(msg || '')) && feeCapOk()) { feeTimes.push(Date.now()); feeCount++; setStatus('Ücretli oda onaylandı (' + feeCount + ')'); return true; }
      return origConfirm.apply(window, arguments);
    };
  } catch (e) {}
  setInterval(() => {   // pencere sayfanın kendi kutusuysa
    if (!playOn) { feeBusy = null; return; }
    const d = findFeeDialog();
    const now = Date.now();
    if (!d) {
      if (feeBusy) { feeBusy = null; feeCount++; setStatus('Ücretli oda onaylandı (' + feeCount + ')'); }
      return;
    }
    if (feeBusy && now - feeBusy.since > 15000) feeBusy = null;           // takıldıysa baştan dene
    if (!feeBusy) {
      if (!feeCapOk()) { setStatus('Ücret onayı: saatlik sınıra ulaşıldı'); return; }
      feeBusy = { since: now, tries: 0, last: 0 };
      feeTimes.push(now);
    }
    if (now - feeBusy.last < 900) return;
    if (feeBusy.tries >= 6) { setStatus('Ücret penceresi kapanmıyor, elle bas'); return; }
    feeBusy.last = now;
    pressFee(d.btn, feeBusy.tries % 3);
    feeBusy.tries++;
  }, 400);

  loadLocal();
  refresh().then(render);
  setInterval(refresh, REFRESH_EVERY_MS);
  setInterval(render, RENDER_EVERY_MS);
})();
