/*
 * LEAF OS in the browser: the page around the Emscripten build of the firmware.
 *
 * Loads leaf-os.js (createLeafOS, -sMODULARIZE), hands it the callbacks the
 * browser HAL calls (leafPresent, leafBrightness, leafPowerOff, leafReboot),
 * feeds it touch and the A/B side keys, and keeps its SD card (/sd) in
 * IndexedDB. Plain ES2020 script, no modules, no build step.
 */
(() => {
  'use strict';

  // ---- constants ------------------------------------------------------------

  const PANEL_W = 480;
  const PANEL_H = 800;
  // Device body in panel pixels (bezel around the screen) and how far the key
  // caps stand out of its right edge. Must match the numbers in style.css.
  const BODY_W = 532;
  const BODY_H = 884;
  const KEYS_OUT = 7;
  const GUTTER = 16;                 // .stage padding
  const MAX_SCALE = 2;
  const SNAP_LOSS = 0.12;            // see layout()
  const WIDE_QUERY = '(min-width: 860px) and (min-aspect-ratio: 1/1)';  // as in style.css

  const SD = '/sd';
  const SEED = '/sd-seed';
  const SEED_MARK = '/sd/.web-seed';
  const BOOKS = '/sd/Books';
  const IDB_NAME = '/sd';            // IDBFS names its database after the mount point
  const IDB_TIMEOUT_MS = 10000;
  const LOCK_WAIT_MS = 1500;
  const SAVE_EVERY_MS = 5000;

  const LOG_MAX = 2000;
  const LS_PREFIX = 'leafos.';       // the firmware's NVS lives under leafos.nvs.
  const LS_LANG = 'leafos.web.lang';
  const LS_LOG = 'leafos.web.log';

  const KEYMAP = { ArrowUp: 0, PageUp: 0, ArrowDown: 1, PageDown: 1 };  // 0 = A, 1 = B

  // ---- page text ----------------------------------------------------------------

  const STRINGS = {
    ko: {
      pageTitle: 'LEAF OS 에뮬레이터',
      sub: '에뮬레이터',
      langSwitch: 'English',
      langSwitchLang: 'en',
      langLabel: 'Switch to English',
      about: 'LEAF OS 펌웨어를 브라우저에서 실행합니다. 하드웨어 대신 화면·터치·SD 카드를 흉내 냅니다.',
      hint: '화면을 눌러 조작하고, 오른쪽 버튼은 기기의 A/B 키입니다. 위에서 아래로 끌면 빠른 설정, 아래에서 위로 밀면 홈.',
      keyboard: '키보드',
      addBooks: '책 넣기',
      log: '로그',
      reset: '초기화',
      copy: '복사',
      copied: '복사됨',
      copyFailed: '복사하지 못했습니다',
      logLines: n => `${n}줄`,
      firmware: '펌웨어',
      versionUnknown: '알 수 없음',
      screen: 'LEAF OS 화면',
      keyA: 'A 키 (위)',
      keyB: 'B 키 (아래)',
      toolbar: '도구',
      drop: '.txt, .epub 파일을 놓으면 책으로 넣습니다',
      loading: '불러오는 중…',
      downloading: '내려받는 중…',
      preparing: '준비하는 중…',
      starting: '시작하는 중…',
      restarting: '다시 시작하는 중…',
      notSaved: '이 브라우저에서는 저장되지 않습니다',
      otherTab: '다른 탭에서 LEAF OS가 실행 중이라 이 탭의 변경은 저장되지 않습니다',
      noWasm: '이 브라우저는 WebAssembly를 지원하지 않아 실행할 수 없습니다.',
      loadFailed: '에뮬레이터를 불러오지 못했습니다.',
      crashed: '펌웨어가 멈췄습니다.',
      fileUrl: 'file:// 주소로는 실행되지 않습니다. 이 폴더에서 python3 -m http.server 를 실행하고 http://localhost:8000/ 을 여세요.',
      restart: '다시 시작',
      powerOff: '전원 꺼짐 · 다시 켜기',
      resetConfirm: '이 브라우저에 저장된 LEAF OS 데이터(넣은 책, 설치한 앱, 읽던 위치, 설정)를 모두 지우고 다시 시작할까요?',
      resetting: '지우는 중…',
      notReady: '아직 시작하는 중입니다. 잠시 후 다시 넣어 주세요.',
      booksAdded: n => `책 ${n}권을 넣었습니다.`,
      booksSkipped: names => `넣지 못한 파일: ${names} (.txt, .epub만 넣을 수 있습니다)`,
    },
    en: {
      pageTitle: 'LEAF OS emulator',
      sub: 'emulator',
      langSwitch: '한국어',
      langSwitchLang: 'ko',
      langLabel: '한국어로 보기',
      about: 'The LEAF OS firmware, running in your browser. The screen, touch and SD card are simulated.',
      hint: 'Tap the screen; the buttons on the right are the A/B keys. Pull down from the top for quick settings, swipe up from the bottom to go home.',
      keyboard: 'Keyboard',
      addBooks: 'Add books',
      log: 'Log',
      reset: 'Reset',
      copy: 'Copy',
      copied: 'Copied',
      copyFailed: 'Could not copy',
      logLines: n => (n === 1 ? '1 line' : `${n} lines`),
      firmware: 'Firmware',
      versionUnknown: 'unknown',
      screen: 'LEAF OS screen',
      keyA: 'A key (upper)',
      keyB: 'B key (lower)',
      toolbar: 'Tools',
      drop: 'Drop .txt or .epub files to add them as books',
      loading: 'Loading…',
      downloading: 'Downloading…',
      preparing: 'Preparing…',
      starting: 'Starting…',
      restarting: 'Restarting…',
      notSaved: 'Changes are not saved in this browser',
      otherTab: 'LEAF OS is open in another tab, so changes in this tab are not saved',
      noWasm: 'This browser does not support WebAssembly, so the emulator cannot run.',
      loadFailed: 'Could not load the emulator.',
      crashed: 'The firmware stopped.',
      fileUrl: 'It does not run from a file:// address. Run python3 -m http.server in this folder and open http://localhost:8000/.',
      restart: 'Restart',
      powerOff: 'Powered off · Power on',
      resetConfirm: 'Delete everything LEAF OS has stored in this browser (added books, installed apps, reading positions, settings) and start over?',
      resetting: 'Deleting…',
      notReady: 'Still starting. Try again in a moment.',
      booksAdded: n => (n === 1 ? 'Added 1 book.' : `Added ${n} books.`),
      booksSkipped: names => `Not added: ${names} (only .txt and .epub files)`,
    },
  };

  // ---- DOM and state --------------------------------------------------------------

  const $ = id => document.getElementById(id);
  const el = {
    app: $('app'), stage: $('stage'), device: $('device'), screen: $('screen'),
    canvas: $('panel'), side: $('side'), probe: $('vh-probe'),
    msg: $('msg'), msgTitle: $('msg-title'), msgDetail: $('msg-detail'),
    msgBtn: $('msg-btn'), progress: $('progress'), powerBtn: $('power-btn'),
    keys: [$('key-a'), $('key-b')],
    lang: $('lang'), notice: $('notice'), status: $('status'),
    addBooks: $('add-books'), booksInput: $('books-input'),
    logToggle: $('log-toggle'), reset: $('reset'),
    log: $('log'), logBody: $('log-body'), logCount: $('log-count'), logCopy: $('log-copy'),
    version: $('version'),
  };
  const ctx = el.canvas.getContext('2d');
  const frame = ctx.createImageData(PANEL_W, PANEL_H);

  let lang = pickLang();
  let mod = null;              // the Emscripten Module (captured in preRun, before main runs)
  let overrides = null;        // what we passed to createLeafOS; it becomes the Module
  let ready = false;           // runtime initialised; main() runs right after
  let failed = false;          // an error card is on screen
  let poweredOff = false;
  let rebooting = false;
  let resetting = false;
  let gotFrame = false;
  let storage = 'none';        // 'idb' (saved), 'memory' or 'other-tab' (not saved)
  let version = '';
  let saveTimer = 0;
  let shownVersion = null;     // version.txt as fetched; null while the fetch runs

  // What the screen card and the status line show, kept as string keys so a
  // language switch can redraw them.
  let card = { kind: 'loading', key: 'loading', progress: null, detail: '' };
  let statusMsg = null;
  let statusTimer = 0;
  let noticeKey = '';

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const wideMq = matchMedia(WIDE_QUERY);

  // ---- small helpers ------------------------------------------------------------

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  const delay = ms => new Promise(r => setTimeout(r, ms));
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  function t(key, arg) {
    const v = STRINGS[lang][key];
    return typeof v === 'function' ? v(arg) : (v === undefined ? key : v);
  }

  function pickLang() {
    const saved = lsGet(LS_LANG);
    if (saved === 'ko' || saved === 'en') return saved;
    return /^ko/i.test(navigator.language || '') ? 'ko' : 'en';
  }

  // ---- language --------------------------------------------------------------

  function applyLang() {
    document.documentElement.lang = lang;
    document.title = t('pageTitle');
    for (const n of document.querySelectorAll('[data-i18n]')) n.textContent = t(n.dataset.i18n);
    for (const n of document.querySelectorAll('[data-i18n-aria]')) n.setAttribute('aria-label', t(n.dataset.i18nAria));
    el.lang.textContent = t('langSwitch');
    el.lang.lang = t('langSwitchLang');
    el.lang.setAttribute('aria-label', t('langLabel'));
    renderVersion();
    renderCard();
    renderStatus();
    renderNotice();
    renderLogCount();
  }

  el.lang.addEventListener('click', () => {
    lang = lang === 'ko' ? 'en' : 'ko';
    lsSet(LS_LANG, lang);
    applyLang();
  });

  // ---- layout ---------------------------------------------------------------------

  // Fit the device (body plus key caps) into the viewport: the height always,
  // the width too (on phones it is the width that limits). Never past 2x.
  function layout() {
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = el.probe.offsetHeight || window.innerHeight;
    let availW = vw - 2 * GUTTER;
    if (wideMq.matches) {
      const gap = parseFloat(getComputedStyle(el.app).columnGap) || 0;
      availW -= el.side.offsetWidth + gap;
    }
    const availH = vh - 2 * GUTTER;
    let s = Math.min(availW / (BODY_W + KEYS_OUT), availH / BODY_H, MAX_SCALE);
    s = Math.max(s, 0.2);

    // A 1-bit screen resampled by a fraction looks soft. If shrinking a little
    // (at most SNAP_LOSS) lands on a whole number of device pixels per panel
    // pixel, take that and show the pixels unfiltered.
    const dpr = window.devicePixelRatio || 1;
    const k = Math.floor(s * dpr + 1e-6);
    if (k >= 1 && k / dpr >= s * (1 - SNAP_LOSS)) s = k / dpr;
    const crisp = Math.abs(s * dpr - Math.round(s * dpr)) < 1e-6 && s * dpr >= 1;

    el.device.style.setProperty('--s', s.toFixed(6));
    el.device.classList.toggle('crisp', crisp);
  }

  let layoutQueued = false;
  function queueLayout() {
    if (layoutQueued) return;
    layoutQueued = true;
    requestAnimationFrame(() => { layoutQueued = false; layout(); });
  }

  // devicePixelRatio changes (browser zoom, moving to another monitor) fire no
  // resize everywhere; a resolution query for the current ratio does.
  function watchDpr() {
    const mq = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    const onChange = () => { mq.removeEventListener('change', onChange); queueLayout(); watchDpr(); };
    mq.addEventListener('change', onChange);
  }

  window.addEventListener('resize', queueLayout);
  wideMq.addEventListener('change', queueLayout);
  watchDpr();

  // ---- the log panel ------------------------------------------------------------

  const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
  const logLines = [];         // { text, cls }, oldest first
  let logQueue = [];           // lines not yet in the DOM (panel open only)
  let logRaf = 0;
  let logOpen = false;

  function logClass(text, stream) {
    if (stream === 'err') return 'err';
    if (stream === 'web') return 'web';
    if (text.startsWith('E (')) return 'lv-e';
    if (text.startsWith('W (')) return 'lv-w';
    return '';
  }

  function log(text, stream) {
    for (const line of String(text).replace(ANSI, '').split('\n')) {
      const entry = { text: line, cls: logClass(line, stream) };
      logLines.push(entry);
      if (logOpen) logQueue.push(entry);
    }
    // Trim in batches; splicing one line off a 2000-line array per print adds up.
    if (logLines.length > LOG_MAX + 200) logLines.splice(0, logLines.length - LOG_MAX);
    if (!logRaf) logRaf = requestAnimationFrame(flushLog);
  }

  // Lines from the page itself (storage, seeding), muted in the panel.
  function note(text, warn) {
    log('[web] ' + text, 'web');
    if (warn) console.warn('LEAF OS:', text);
  }

  function lineNode(entry) {
    const d = document.createElement('div');
    d.textContent = entry.text || '​';
    if (entry.cls) d.className = entry.cls;
    return d;
  }

  function flushLog() {
    logRaf = 0;
    if (logLines.length > LOG_MAX) logLines.splice(0, logLines.length - LOG_MAX);
    renderLogCount();
    if (!logOpen || !logQueue.length) return;
    const body = el.logBody;
    const stick = body.scrollTop + body.clientHeight >= body.scrollHeight - 8;
    const frag = document.createDocumentFragment();
    for (const entry of logQueue.slice(-LOG_MAX)) frag.appendChild(lineNode(entry));
    logQueue = [];
    body.appendChild(frag);
    let extra = body.childElementCount - LOG_MAX;
    while (extra-- > 0) body.firstElementChild.remove();
    if (stick) body.scrollTop = body.scrollHeight;
  }

  function renderLogCount() {
    el.logCount.textContent = t('logLines', Math.min(logLines.length, LOG_MAX));
  }

  function setLogOpen(open) {
    logOpen = open;
    el.log.hidden = !open;
    el.logToggle.setAttribute('aria-expanded', String(open));
    lsSet(LS_LOG, open ? '1' : '0');
    if (open) {
      el.logBody.textContent = '';
      logQueue = logLines.slice(-LOG_MAX);
      flushLog();
      el.logBody.scrollTop = el.logBody.scrollHeight;
    } else {
      logQueue = [];
      el.logBody.textContent = '';
    }
    queueLayout();
  }

  el.logToggle.addEventListener('click', () => setLogOpen(!logOpen));

  el.logCopy.addEventListener('click', () => {
    const text = logLines.slice(-LOG_MAX).map(l => l.text).join('\n') + '\n';
    const done = ok => {
      el.logCopy.textContent = t(ok ? 'copied' : 'copyFailed');
      setTimeout(() => { el.logCopy.textContent = t('copy'); }, 1500);
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => done(true), () => done(copyFallback(text)));
    } else {
      done(copyFallback(text));
    }
  });

  // http://<LAN address> is not a secure context, so no Clipboard API there.
  function copyFallback(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  // ---- screen card, status line, notice ---------------------------------------------

  function renderCard() {
    const c = card;
    el.msg.hidden = !c;
    if (!c) return;
    el.msg.classList.toggle('error', c.kind === 'error');
    el.msgTitle.textContent = t(c.key);
    el.progress.hidden = c.kind !== 'loading';
    el.progress.classList.toggle('indeterminate', c.progress === null);
    el.progress.firstElementChild.style.width = c.progress === null ? '' : `${Math.round(c.progress * 100)}%`;
    el.msgDetail.hidden = !c.detail;
    el.msgDetail.textContent = c.detail || '';
    el.msgBtn.hidden = c.kind !== 'error';
  }

  function showLoading(key, progress) {
    if (failed || gotFrame) return;
    card = { kind: 'loading', key, progress: progress === undefined ? null : progress, detail: '' };
    renderCard();
  }

  function hideCard() {
    if (failed) return;
    card = null;
    renderCard();
  }

  function fail(key, err) {
    if (failed) return;
    failed = true;
    ready = false;
    el.addBooks.disabled = true;
    releaseAll(false);
    let detail = err ? String(err && err.message ? err.message : err) : '';
    if (location.protocol === 'file:') detail = t('fileUrl') + (detail ? '\n\n' + detail : '');
    card = { kind: 'error', key, progress: null, detail };
    renderCard();
    if (err) note(`${STRINGS.en[key]} ${detail}`, true);
  }

  el.msgBtn.addEventListener('click', () => location.reload());
  el.powerBtn.addEventListener('click', () => location.reload());

  function showStatus(parts, bad) {
    statusMsg = { parts, bad: !!bad };
    renderStatus();
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { statusMsg = null; renderStatus(); }, 7000);
  }

  function renderStatus() {
    el.status.textContent = statusMsg ? statusMsg.parts.map(([k, a]) => t(k, a)).join(' ') : '';
    el.status.classList.toggle('bad', !!(statusMsg && statusMsg.bad));
  }

  function renderNotice() {
    el.notice.hidden = !noticeKey;
    el.notice.textContent = noticeKey ? t(noticeKey) : '';
  }

  // ---- the screen ---------------------------------------------------------------

  // Panel refresh. ptr is the byte offset of a 480x800 RGBA frame in the
  // module's heap; copy the dirty rectangle into our ImageData and put just
  // that rectangle on the canvas. The C side calls this with `this` unbound,
  // so the heap comes from the Module we captured. HEAPU8 is read on every
  // call: memory growth replaces it.
  function leafPresent(ptr, x, y, w, h, kind) {
    const M = mod || overrides;
    const heap = M && M.HEAPU8;
    if (!heap) return;
    x = clamp(x | 0, 0, PANEL_W);
    y = clamp(y | 0, 0, PANEL_H);
    w = clamp(w | 0, 0, PANEL_W - x);
    h = clamp(h | 0, 0, PANEL_H - y);
    ptr >>>= 0;
    if (w > 0 && h > 0) {
      const data = frame.data;
      const row = PANEL_W * 4;
      if (x === 0 && w === PANEL_W) {
        const start = y * row;
        data.set(heap.subarray(ptr + start, ptr + start + h * row), start);
      } else {
        for (let r = y; r < y + h; r++) {
          const off = r * row + x * 4;
          data.set(heap.subarray(ptr + off, ptr + off + w * 4), off);
        }
      }
      ctx.putImageData(frame, 0, 0, x, y, w, h);
    }
    if (kind === 1 || kind === 2) flash(kind);
    if (!gotFrame) {
      gotFrame = true;
      hideCard();
    }
  }

  // Full refresh: restart the CSS flash over the new image. The class is
  // removed and the element reflowed so a refresh during a flash starts over.
  function flash(kind) {
    if (reducedMotion.matches) return;
    const s = el.screen;
    s.classList.remove('flash-1', 'flash-2');
    void s.offsetWidth;
    s.classList.add(kind === 2 ? 'flash-2' : 'flash-1');
  }

  function setLight(perMille) {
    const v = clamp(Number(perMille) || 0, 0, 1000) / 1000;
    el.device.style.setProperty('--light', v.toFixed(3));
  }

  function leafBrightness(perMille) {
    if (!poweredOff) setLight(perMille);
  }

  function leafPowerOff() {
    if (poweredOff) return;
    poweredOff = true;
    releaseAll(false);
    setLight(0);                       // the light goes out; the e-paper keeps its image
    hideCard();
    el.powerBtn.hidden = false;
    note('power off');
    persist();
  }

  function leafReboot() {
    if (rebooting) return;
    rebooting = true;
    releaseAll(false);
    note('reboot');
    showStatus([['restarting']]);
    const go = () => location.reload();
    Promise.race([persist(), delay(5000)]).then(go, go);
  }

  // ---- input ----------------------------------------------------------------------

  function inputLive() {
    return ready && !failed && !poweredOff && !rebooting && !resetting;
  }

  function callC(name, ...args) {
    const M = mod || overrides;
    const fn = M && M[name];
    if (typeof fn !== 'function') return;
    try {
      fn(...args);
    } catch (e) {
      fail('crashed', e);
    }
  }

  // Touch. The canvas holds 480x800 pixels but is shown at whatever CSS size
  // the layout gives it. getBoundingClientRect() is its on-screen box (it has
  // no border or padding), so a client point maps to the panel as a fraction
  // of that box; floor() picks the panel pixel the point falls in. Clamping
  // keeps a drag that leaves the canvas (pointer capture keeps it coming) on
  // the panel's edge, as the touch controller would report it.
  function toPanel(clientX, clientY) {
    const r = el.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return [0, 0];
    const x = Math.floor((clientX - r.left) * PANEL_W / r.width);
    const y = Math.floor((clientY - r.top) * PANEL_H / r.height);
    return [clamp(x, 0, PANEL_W - 1), clamp(y, 0, PANEL_H - 1)];
  }

  const touch = {
    id: null,                  // pointerId of the finger we follow; a second one is ignored
    last: [0, 0],              // last position, sent again with the up
    sent: null,                // last position sent with down=1
    pending: null,             // client point of the latest move, sent on the next frame
    raf: 0,
  };

  function touchSend(pos, down) {
    touch.last = pos;
    if (down) touch.sent = pos;
    callC('_leaf_touch', pos[0], pos[1], down ? 1 : 0);
  }

  // One move per animation frame: the latest position wins.
  function flushMove() {
    touch.raf = 0;
    if (touch.id === null || !touch.pending) return;
    const pos = toPanel(touch.pending[0], touch.pending[1]);
    touch.pending = null;
    if (touch.sent && pos[0] === touch.sent[0] && pos[1] === touch.sent[1]) return;
    touchSend(pos, true);
  }

  function endTouch(clientPoint) {
    if (touch.id === null) return;
    if (touch.raf) { cancelAnimationFrame(touch.raf); touch.raf = 0; }
    const point = clientPoint || touch.pending;
    const pos = point ? toPanel(point[0], point[1]) : touch.last;
    touch.id = null;
    touch.pending = null;
    touch.sent = null;
    if (inputLive()) touchSend(pos, false);
  }

  el.canvas.addEventListener('pointerdown', e => {
    if (touch.id !== null) return;                        // one pointer at a time
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    if (!inputLive()) return;
    touch.id = e.pointerId;
    try { el.canvas.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
    touchSend(toPanel(e.clientX, e.clientY), true);
  });

  el.canvas.addEventListener('pointermove', e => {
    if (e.pointerId !== touch.id) return;
    touch.pending = [e.clientX, e.clientY];
    if (!touch.raf) touch.raf = requestAnimationFrame(flushMove);
  });

  el.canvas.addEventListener('pointerup', e => {
    if (e.pointerId === touch.id) endTouch([e.clientX, e.clientY]);
  });
  // pointercancel's coordinates are not reliable: end at the last known point.
  el.canvas.addEventListener('pointercancel', e => {
    if (e.pointerId === touch.id) endTouch(null);
  });
  // Capture lost without an up (element hidden, capture stolen): end it too.
  el.canvas.addEventListener('lostpointercapture', e => {
    if (e.pointerId === touch.id) endTouch(null);
  });

  // Side keys. Several things can hold a key at once (the on-page button, an
  // arrow key, PageUp); the firmware sees down when the first takes it and up
  // when the last lets go.
  const held = [new Set(), new Set()];

  function press(k, src) {
    if (!inputLive() || held[k].has(src)) return;
    held[k].add(src);
    if (held[k].size === 1) {
      el.keys[k].classList.add('down');
      callC('_leaf_key', k, 1);
    }
  }

  function release(k, src, send = true) {
    if (!held[k].delete(src) || held[k].size) return;
    el.keys[k].classList.remove('down');
    if (send && inputLive()) callC('_leaf_key', k, 0);
  }

  // Let go of everything (window blur, tab hidden, power off) so no key or
  // finger stays down in the firmware.
  function releaseAll(send = true) {
    if (touch.id !== null) {
      if (send) endTouch(null);
      else { touch.id = null; touch.pending = null; touch.sent = null; }
    }
    for (let k = 0; k < 2; k++) {
      for (const src of Array.from(held[k])) release(k, src, send);
    }
  }

  el.keys.forEach((btn, k) => {
    btn.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();                                  // no focus ring, no text selection
      try { btn.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
      press(k, 'p' + e.pointerId);
    });
    const up = e => release(k, 'p' + e.pointerId);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('lostpointercapture', up);
    // Focused with Tab: Space and Enter press the key like a finger would.
    btn.addEventListener('keydown', e => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault();
      if (!e.repeat) press(k, 'kb');
    });
    btn.addEventListener('keyup', e => {
      if (e.key === ' ' || e.key === 'Enter') release(k, 'kb');
    });
    btn.addEventListener('blur', () => release(k, 'kb'));
  });

  function inTextField(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.isContentEditable) return true;
    const tag = node.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag !== 'INPUT') return false;
    return !/^(button|checkbox|color|file|image|radio|range|reset|submit)$/i.test(node.type);
  }

  document.addEventListener('keydown', e => {
    const k = KEYMAP[e.key];
    if (k === undefined || e.ctrlKey || e.altKey || e.metaKey) return;
    if (inTextField(e.target) || inTextField(document.activeElement)) return;
    e.preventDefault();                                    // the arrows must not scroll the page
    if (e.repeat) return;                                  // the firmware times long presses itself
    press(k, 'k:' + e.key);
  });

  // Always release, even if focus moved into a field meanwhile.
  document.addEventListener('keyup', e => {
    const k = KEYMAP[e.key];
    if (k !== undefined) release(k, 'k:' + e.key);
  });

  window.addEventListener('blur', () => releaseAll());
  el.device.addEventListener('contextmenu', e => e.preventDefault());

  // ---- storage ----------------------------------------------------------------------

  function fsStat(FS, path) {
    try { return FS.stat(path); } catch (e) { return null; }
  }

  function fsIsDir(FS, path) {
    const st = fsStat(FS, path);
    return !!st && FS.isDir(st.mode);
  }

  // Make sure `path` is a directory. False if something else is in the way.
  function ensureDir(FS, path) {
    const st = fsStat(FS, path);
    if (st) return FS.isDir(st.mode);
    FS.mkdir(path);
    return true;
  }

  function idbAvailable() {
    try { return typeof indexedDB !== 'undefined' && indexedDB !== null; } catch (e) { return false; }
  }

  // One tab at a time saves /sd. IDBFS writes the whole tree and deletes what
  // the tab does not have, so two tabs saving would undo each other's
  // changes. The lock is held for the page's lifetime. Wait a little for it
  // rather than test it once: after a reload the old page may not have let go
  // yet. Without Web Locks, assume we are alone.
  function claimStorage() {
    if (!navigator.locks || typeof navigator.locks.request !== 'function') return Promise.resolve(true);
    return new Promise(resolve => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), LOCK_WAIT_MS);
      navigator.locks.request('leafos-sd', { signal: ac.signal }, () => {
        clearTimeout(timer);
        resolve(true);
        return new Promise(() => {});
      }).catch(e => {
        clearTimeout(timer);
        resolve(!(e && e.name === 'AbortError'));        // aborted: another tab has it
      });
    });
  }

  // FS.syncfs with a deadline: a broken IndexedDB can leave open() pending
  // for ever. (If it answers after the deadline, its files may still land in
  // /sd; we are on the memory card by then, which is the lesser evil.)
  function syncIn(FS) {
    return new Promise(resolve => {
      let settled = false;
      const finish = err => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(err || null);
      };
      const timer = setTimeout(() => finish(new Error('IndexedDB did not answer')), IDB_TIMEOUT_MS);
      try { FS.syncfs(true, finish); } catch (e) { finish(e); }
    });
  }

  // Mount /sd and load what this browser saved. Resolves to the card kind.
  async function openCard(FS, IDBFS) {
    if (!IDBFS || !idbAvailable()) {
      note('storage: no IndexedDB; the card lives in memory');
      return 'memory';
    }
    const owner = await claimStorage();
    try {
      FS.mount(IDBFS, {}, SD);
    } catch (e) {
      note('storage: mount failed (' + e + '); the card lives in memory', true);
      return 'memory';
    }
    const err = await syncIn(FS);
    if (err) {
      note('storage: IndexedDB unavailable (' + (err.message || err) + '); the card lives in memory', true);
      try { FS.unmount(SD); } catch (e) { /* leaves the plain /sd directory */ }
      return 'memory';
    }
    note(owner ? 'storage: IndexedDB' : 'storage: IndexedDB, read only (open in another tab)');
    return owner ? 'idb' : 'other-tab';
  }

  // preRun: runs before main, with FS available but the preloaded files
  // (/sd-seed) possibly not written yet. Mount and load /sd here, holding a
  // run dependency so main waits for it.
  function preRunStorage(M) {
    mod = M;
    const FS = M.FS;
    if (!FS) {
      note('FS is not exported; no SD card', true);
      return;
    }
    try { FS.mkdir(SD); } catch (e) { /* already there */ }
    const hold = typeof M.addRunDependency === 'function';
    if (hold) M.addRunDependency('sd');
    else note('addRunDependency is not exported; the card may load late', true);
    openCard(FS, M.IDBFS)
      .catch(e => { note('storage: ' + e, true); return 'memory'; })
      .then(kind => {
        storage = kind;
        noticeKey = kind === 'idb' ? '' : kind === 'other-tab' ? 'otherTab' : 'notSaved';
        renderNotice();
        return versionReady;
      })
      .then(v => { version = v; })
      .finally(() => { if (hold) M.removeRunDependency('sd'); });
  }

  // Seed the card from /sd-seed when it is new or the firmware changed.
  // Runs in onRuntimeInitialized: by then every run dependency is done (the
  // /sd load above and the preloaded .data with /sd-seed) and main has not
  // started. Everything here is synchronous.
  function seedCard() {
    const FS = mod.FS;
    const want = version || 'unknown';
    let have = '';
    try { have = String(FS.readFile(SEED_MARK, { encoding: 'utf8' })).trim(); } catch (e) { have = ''; }
    if (have === want) {
      note(`seed: card is up to date (${want})`);
      return false;
    }
    if (!fsIsDir(FS, SEED)) {
      note('seed: no /sd-seed in this build', true);
      return false;
    }
    const n = copyTree(FS, SEED, SD);
    FS.writeFile(SEED_MARK, want + '\n');
    note(`seed: copied ${n} files (${have || 'new card'} -> ${want})`);
    return true;
  }

  // Copy every file under src to the same path under dst, overwriting, and
  // create directories on the way. Nothing under dst is deleted, so whatever
  // exists only on the card (the user's books, catalog apps, reading
  // positions, .state.txt) survives, while bundled books and apps update.
  function copyTree(FS, src, dst) {
    let n = 0;
    for (const name of FS.readdir(src)) {
      if (name === '.' || name === '..') continue;
      const from = `${src}/${name}`;
      const to = `${dst}/${name}`;
      const st = FS.stat(from);
      if (FS.isDir(st.mode)) {
        if (!ensureDir(FS, to)) { note(`seed: ${to} is a file on the card; skipped`, true); continue; }
        n += copyTree(FS, from, to);
      } else if (FS.isFile(st.mode)) {
        if (fsIsDir(FS, to)) { note(`seed: ${to} is a folder on the card; skipped`, true); continue; }
        FS.writeFile(to, FS.readFile(from));
        n++;
      }
    }
    return n;
  }

  // Saving. FS.syncfs is not reentrant: two runs at once would each diff the
  // tree against IndexedDB and race writing it. So runs go one at a time.
  // Requests made while one runs wait for the next run, which starts after
  // them and so saves everything they wanted saved; any number of them share
  // that one follow-up run.
  const saving = { running: false, waiting: [], idle: [] };

  function persist() {
    if (storage !== 'idb' || resetting || !mod) return Promise.resolve();
    return new Promise(resolve => {
      saving.waiting.push(resolve);
      if (!saving.running) runSave();
    });
  }

  function runSave() {
    const batch = saving.waiting;
    saving.waiting = [];
    saving.running = true;
    let done = false;
    const finish = err => {
      if (done) return;
      done = true;
      saving.running = false;
      if (err) note('storage: save failed: ' + (err.message || err), true);
      for (const r of batch) r();
      if (saving.waiting.length && !resetting) {
        runSave();
      } else {
        for (const r of saving.waiting.splice(0)) r();
        for (const r of saving.idle.splice(0)) r();
      }
    };
    try { mod.FS.syncfs(false, finish); } catch (e) { finish(e); }
  }

  function savesIdle() {
    return saving.running ? new Promise(r => saving.idle.push(r)) : Promise.resolve();
  }

  function startSaving() {
    if (storage !== 'idb' || saveTimer) return;
    saveTimer = setInterval(() => {
      if (document.visibilityState === 'visible') persist();
    }, SAVE_EVERY_MS);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      releaseAll();
      persist();
    }
  });
  window.addEventListener('pagehide', () => { persist(); });

  // Reset: forget everything this page stored, then start over.
  el.reset.addEventListener('click', async () => {
    if (resetting || !window.confirm(t('resetConfirm'))) return;
    releaseAll();
    resetting = true;                  // stops saving (pagehide included) and input
    clearInterval(saveTimer);
    showStatus([['resetting']]);
    await Promise.race([savesIdle(), delay(3000)]);
    // An open connection would block the delete until this page unloads.
    try {
      const dbs = mod && mod.IDBFS && mod.IDBFS.dbs;
      if (dbs && dbs[IDB_NAME]) { dbs[IDB_NAME].close(); delete dbs[IDB_NAME]; }
    } catch (e) { /* already closed */ }
    await Promise.race([deleteDb(IDB_NAME), delay(3000)]);
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && key.startsWith(LS_PREFIX)) localStorage.removeItem(key);
      }
    } catch (e) { /* no localStorage */ }
    location.reload();
  });

  function deleteDb(name) {
    return new Promise(resolve => {
      if (!idbAvailable()) return resolve();
      try {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = req.onerror = () => resolve();
        req.onblocked = () => note('storage: delete waits for another tab to close');
      } catch (e) {
        resolve();
      }
    });
  }

  // ---- books --------------------------------------------------------------------

  const BOOK_RE = /\.(txt|epub)$/i;

  // The card is FAT on the device: keep names it could hold.
  function safeName(name) {
    let n = String(name).replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_').trim();
    if (n.length > 180) {
      const ext = (BOOK_RE.exec(n) || [''])[0];
      n = n.slice(0, 180 - ext.length) + ext;
    }
    return n;
  }

  async function addBooks(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    if (!ready || !mod) { showStatus([['notReady']], true); return; }
    const FS = mod.FS;
    const added = [];
    const skipped = [];
    try {
      if (!ensureDir(FS, BOOKS)) throw new Error(BOOKS + ' is not a folder');
    } catch (e) {
      note('books: ' + e, true);
      showStatus([['booksSkipped', files.map(f => f.name).join(', ')]], true);
      return;
    }
    for (const f of files) {
      if (!BOOK_RE.test(f.name)) { skipped.push(f.name); continue; }
      const name = safeName(f.name);
      try {
        const data = new Uint8Array(await f.arrayBuffer());
        FS.writeFile(`${BOOKS}/${name}`, data);
        added.push(name);
        note(`books: added ${BOOKS}/${name} (${data.length} bytes)`);
      } catch (e) {
        skipped.push(f.name);
        note(`books: ${f.name}: ${e}`, true);
      }
    }
    if (added.length) {
      callC('_leaf_storage_changed');
      persist();
    }
    const parts = [];
    if (added.length) parts.push(['booksAdded', added.length]);
    if (skipped.length) parts.push(['booksSkipped', skipped.join(', ')]);
    showStatus(parts, !added.length);
  }

  el.addBooks.addEventListener('click', () => el.booksInput.click());
  el.booksInput.addEventListener('change', () => {
    const files = Array.from(el.booksInput.files || []);
    el.booksInput.value = '';                    // picking the same file again fires change
    addBooks(files);
  });

  // Drag and drop anywhere on the page.
  let dragDepth = 0;
  const hasFiles = e => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  document.addEventListener('dragenter', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    document.body.classList.add('dragging');
  });
  document.addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  document.addEventListener('dragleave', e => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) document.body.classList.remove('dragging');
  });
  document.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    addBooks(e.dataTransfer.files);
  });

  // ---- start -----------------------------------------------------------------------

  function renderVersion() {
    el.version.textContent = shownVersion === null ? '…' : (shownVersion || t('versionUnknown'));
  }

  const versionReady = fetch('version.txt', { cache: 'no-store' })
    .then(r => (r.ok ? r.text() : ''))
    .then(text => {
      const line = text.split(/\r?\n/)[0].trim();
      return line.length <= 100 && !line.startsWith('<') ? line : '';   // not an HTML error page
    })
    .catch(() => '')
    .then(v => {
      shownVersion = v;
      renderVersion();
      return v;
    });

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error(src + ' could not be loaded'));
      document.head.appendChild(s);
    });
  }

  function onStatus(text) {
    if (ready || failed) return;
    const m = /\((\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)\)/.exec(text || '');
    if (m && Number(m[2]) > 0) showLoading('downloading', clamp(Number(m[1]) / Number(m[2]), 0, 1));
  }

  function onRunDependencies(left) {
    if (!ready && !failed && left > 0 && card && card.key === 'loading') showLoading('preparing');
  }

  function onRuntimeInitialized() {
    try {
      seedCard();
    } catch (e) {
      note('seed: failed: ' + e, true);
    }
    ready = true;
    el.addBooks.disabled = false;
    showLoading('starting');
    if (storage === 'idb') {
      persist();                       // save the seed copy (the IndexedDB part runs after main starts)
      startSaving();
    }
  }

  // Errors the runtime throws outside our calls (a trap in its main loop).
  function isRuntimeError(err) {
    return !!err && ((typeof WebAssembly === 'object' && err instanceof WebAssembly.RuntimeError) ||
      /^Aborted\(/.test(String(err.message || err)));
  }
  window.addEventListener('error', e => { if (mod && isRuntimeError(e.error)) fail('crashed', e.error); });
  window.addEventListener('unhandledrejection', e => { if (mod && isRuntimeError(e.reason)) fail('crashed', e.reason); });

  async function start() {
    if (typeof WebAssembly !== 'object' || typeof WebAssembly.instantiate !== 'function') {
      fail('noWasm');
      return;
    }
    try {
      await loadScript('leaf-os.js');
    } catch (e) {
      fail('loadFailed', e);
      return;
    }
    if (typeof window.createLeafOS !== 'function') {
      fail('loadFailed', new Error('leaf-os.js does not define createLeafOS'));
      return;
    }
    overrides = {
      print: text => log(text, 'out'),
      printErr: text => log(text, 'err'),
      setStatus: onStatus,
      monitorRunDependencies: onRunDependencies,
      preRun: [preRunStorage],
      onRuntimeInitialized,
      onAbort: what => fail('crashed', what),
      leafPresent,
      leafBrightness,
      leafPowerOff,
      leafReboot,
    };
    try {
      const M = await window.createLeafOS(overrides);
      mod = mod || M;
    } catch (e) {
      fail(mod ? 'crashed' : 'loadFailed', e);
    }
  }

  applyLang();
  layout();
  // The page width also changes without a resize event when a vertical
  // scrollbar comes or goes.
  let rootWidth = 0;
  if (window.ResizeObserver) {
    new ResizeObserver(() => {
      const w = document.documentElement.clientWidth;
      if (w !== rootWidth) { rootWidth = w; queueLayout(); }
    }).observe(document.documentElement);
  }
  if (lsGet(LS_LOG) === '1') setLogOpen(true);
  start();
})();
