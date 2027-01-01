/*
 * LEAF OS in the browser: the page around the Emscripten build of the firmware.
 *
 * Loads leaf-os.js (createLeafOS, -sMODULARIZE), hands it the callbacks the
 * browser HAL calls (leafPresent, leafBrightness, leafPowerOff, leafReboot),
 * feeds it touch and the A/B side keys, and keeps its SD card (/sd) in
 * IndexedDB. The page is a Palnarium Tools working screen: a toolbar over a
 * Device pane and a Console pane. Plain ES2020 script, no modules, no build.
 */
(() => {
  'use strict';

  // The build this page belongs to: index.html loads this file as
  // leaf.js?v=<version>, and the module's files are asked for with the same
  // query. GitHub Pages lets a browser keep any file for 10 minutes, so
  // without it a visit just after a deploy could pair a cached leaf-os.js
  // with the new .wasm (or this file with the old ones) and fail to start.
  const BUILD_QUERY = (() => {
    const src = document.currentScript && document.currentScript.src;
    const v = src ? new URL(src).searchParams.get('v') : null;
    return v && v !== '@LEAF_VERSION@' ? '?v=' + encodeURIComponent(v) : '';
  })();

  // ---- constants ------------------------------------------------------------

  const PANEL_W = 480;
  const PANEL_H = 800;
  const MAX_SCALE = 2;
  const SNAP_LOSS = 0.12;            // see fitDevice()
  const NARROW_QUERY = '(max-width: 768px)';   // as in style.css

  const SD = '/sd';
  const SEED = '/sd-seed';
  const SEED_MARK = '/sd/.web-seed';
  const SEED_VERSION = '/sd-seed/.seed-version';   // the version the packed seed was built from
  const BOOKS = '/sd/Books';
  const IDB_NAME = '/sd';            // IDBFS names its database after the mount point
  const IDB_TIMEOUT_MS = 10000;
  const LOCK_WAIT_MS = 1500;
  const SAVE_EVERY_MS = 5000;

  const LOG_MAX = 2000;
  const LS_PREFIX = 'leafos.';       // the firmware's NVS lives under leafos.nvs.
  const LS_THEME = 'leafos.web.theme';
  const LS_FLASH = 'leafos.web.flash';
  const LS_LAYOUT = 'leafos.web.layout';

  const PANE_MIN = 240;              // --pane-min: the Console stops here
  const DEVICE_MIN = 360;            // the Device pane keeps room for its head and a screen
  const SPLIT_STEP = 16;
  const SPLIT_STEP_BIG = 64;
  const STRIP_W = 32;                // --row: the strip of a hidden pane
  const EJECTED = '/.sd-ejected';    // where the in-memory card waits while it is out
  const CARD_BYTES = 8 * 1024 ** 3;  // an 8 GB card, as hal_storage reports
  const UPLOAD_MAX = 64 * 1024 ** 2;
  const EXTRAS_DIR = 'sd-extras/';
  const LS_HIDDEN = 'leafos.web.hidden';
  const LS_SOUND = 'leafos.web.sound';
  const LS_BATTERY = 'leafos.page.battery';
  const MOTION_MIN = 300;            // the tilt pad and its numbers
  const TONE_GAIN = 0.06;            // the buzzer, quiet
  const MIC_LEVEL_MS = 50;           // level(): over this much of the newest audio
  const MIC_FLOOR_DB = -70;          // the firmware's meter: -70 dBFS is 0 ...
  const MIC_TOP_DB = -10;            // ... and -10 dBFS is 1000
  const IMU_TICK_MS = 50;            // motion updates while a shake or a turn rate runs
  const SHAKE_MS = 600;
  const SHAKE_ACCEL = 15;            // m/s², on x and y
  const SHAKE_GYRO = 400;            // deg/s
  const BATTERY_MIN = 3300;          // mV: the firmware's 0 %
  const BATTERY_MAX = 4200;          // mV: 100 %
  const BATTERY_DEFAULT = 3990;

  const KEYMAP = { ArrowUp: 0, PageUp: 0, ArrowDown: 1, PageDown: 1 };  // 0 = A, 1 = B

  // ---- DOM and state --------------------------------------------------------------

  const $ = id => document.getElementById(id);
  const el = {
    toolbar: $('toolbar'), more: $('more'), moreSheet: $('more-sheet'), moreBody: $('more-body'),
    groupBooks: $('group-books'), groupApp: $('group-app'), groupCard: $('group-card'), toolbarEnd: $('toolbar-end'),
    addBooks: $('add-books'), savePng: $('save-png'), openSettings: $('open-settings'),
    openAbout: $('open-about'), github: $('github'), status: $('storage-status'), sep: $('toolbar-sep'),
    toolbarEject: $('toolbar-eject'), sound: $('sound'), booksInput: $('books-input'),
    tabbar: $('tabbar'), tabs: [$('tab-device'), $('tab-files'), $('tab-console'), $('tab-motion')],
    panes: $('panes'), deviceHead: $('device-head'), deviceBody: $('device-body'),
    version: $('version'), keysWord: $('keys-word'), rotate: $('rotate'), turn: $('turn'), keytip: $('keys'),
    stage: $('stage'), unit: $('unit'), screen: $('screen'), canvas: $('panel'),
    keys: [$('key-a'), $('key-b')], under: $('under'), hint: $('hint'), note: $('note'),
    bookError: $('book-error'), bookErrorText: $('book-error-text'), bookErrorDismiss: $('book-error-dismiss'),
    off: $('off'), powerOn: $('power-on'),
    state: $('state'), stateStatus: $('state-status'), stateWords: $('state-words'),
    stateProgress: $('state-progress'), stateError: $('state-error'), stateErrorText: $('state-error-text'),
    stateDetail: $('state-detail'), reload: $('reload'), drop: $('drop'),
    splitFiles: $('split-files'), splitConsole: $('split-console'),
    filesPane: $('pane-files'), filesHead: $('files-head'), crumbs: $('crumbs'),
    filesUpload: $('files-upload'), filesNewFolder: $('files-newfolder'), filesEject: $('files-eject'),
    filesMore: $('files-more'), filesMenu: $('files-menu'), filesHide: $('files-hide'),
    filesError: $('files-error'), filesErrorText: $('files-error-text'), filesErrorDismiss: $('files-error-dismiss'),
    filesBody: $('files-body'), filesList: $('files-list'), filesEmpty: $('files-empty'),
    filesDrop: $('files-drop'), filesFoot: $('files-foot'), filesInput: $('files-input'),
    stripFiles: $('strip-files'), filesShow: $('files-show'),
    consolePane: $('pane-console'), consoleHead: $('console-head'),
    console: $('console'), consoleEmpty: $('console-empty'), logCount: $('log-count'),
    logCopy: $('log-copy'), logClear: $('log-clear'), consoleHide: $('console-hide'),
    stripConsole: $('strip-console'), consoleShow: $('console-show'), consoleNote: $('console-note'),
    splitMotion: $('split-motion'), motionPane: $('pane-motion'), motionHead: $('motion-head'),
    motionFlat: $('motion-flat'), motionUpright: $('motion-upright'), motionShake: $('motion-shake'),
    motionDevice: $('motion-device'), motionMore: $('motion-more'), motionMenu: $('motion-menu'),
    motionHide: $('motion-hide'), stripMotion: $('strip-motion'), motionShow: $('motion-show'),
    pad: $('pad'), padDot: $('pad-dot'), motionAcc: $('motion-acc'), motionGyro: $('motion-gyro'),
    motionHint: $('motion-hint'), batteryRange: $('battery-range'), batteryRead: $('battery-read'),
    batteryWords: Array.from(document.querySelectorAll('.lo-battery-words .pt-link')),
    led: $('led'), mic: $('mic'), micWord: $('mic-word'), micLevel: $('mic-level'), soundHint: $('sound-hint'),
    veil: $('veil'), settings: $('settings'), about: $('about'), extras: $('extras'),
    extrasStatus: $('extras-status'), extrasList: $('extras-list'), settingsExtras: $('settings-extras'),
    flashHint: $('flash-hint'), resetLayout: $('reset-layout'), storageWhat: $('storage-what'),
    erase: $('erase'), eraseConfirm: $('erase-confirm'), eraseYes: $('erase-yes'),
    eraseNo: $('erase-no'), eraseStatus: $('erase-status'), aboutVersion: $('about-version'),
  };
  el.cardWords = [el.filesEject, el.toolbarEject];
  const ctx = el.canvas.getContext('2d');
  const frame = ctx.createImageData(PANEL_W, PANEL_H);

  let mod = null;              // the Emscripten Module (captured in preRun, before main runs)
  let overrides = null;        // what we passed to createLeafOS; it becomes the Module
  let ready = false;           // runtime initialised; main() runs right after
  let failed = false;          // an error is shown in place of the screen
  let poweredOff = false;
  let rebooting = false;
  let resetting = false;
  let gotFrame = false;
  let storage = 'none';        // 'idb' (saved), 'memory' or 'other-tab' (not saved)
  let saveFailed = false;
  let lastSaved = 0;
  let version = '';
  let shownVersion = null;     // version.txt as fetched; null while the fetch runs
  let saveTimer = 0;
  let cardIn = true;           // the SD card is in the slot (a reload always starts with it in)
  let cardBusy = false;        // being taken out or put in
  let ejecting = false;        // the last save before taking it out has started: no more saves
  let cardMode = 'memory';     // 'idbfs': IDBFS is mounted at /sd; 'memory': a plain /sd folder

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const narrowMq = matchMedia(NARROW_QUERY);

  // ---- small helpers ------------------------------------------------------------

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* private mode */ } }
  const delay = ms => new Promise(r => setTimeout(r, ms));
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const isShown = n => !!n && n.isConnected && n.getClientRects().length > 0;

  // A word's text and its data-label (the hidden 400-weight ghost that keeps
  // the width from jumping on hover) must always match.
  function setWord(btn, text) {
    btn.textContent = text;
    btn.dataset.label = text;
  }

  function rafOnce(fn) {
    let queued = false;
    return () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; fn(); });
    };
  }

  // ---- theme and preferences --------------------------------------------------------

  // System follows prefers-color-scheme in CSS alone; only an explicit
  // choice sets data-theme. The canvas is never recoloured either way.
  function applyTheme(pref) {
    if (pref === 'light' || pref === 'dark') document.documentElement.dataset.theme = pref;
    else delete document.documentElement.dataset.theme;
  }

  let themePref = lsGet(LS_THEME);
  if (themePref !== 'light' && themePref !== 'dark') themePref = 'system';
  applyTheme(themePref);
  for (const r of document.querySelectorAll('input[name="theme"]')) {
    r.checked = r.value === themePref;
    r.addEventListener('change', () => {
      if (!r.checked) return;
      themePref = r.value;
      if (themePref === 'system') lsDel(LS_THEME); else lsSet(LS_THEME, themePref);
      applyTheme(themePref);
    });
  }

  let flashOn = lsGet(LS_FLASH) !== 'off';
  for (const r of document.querySelectorAll('input[name="flash"]')) {
    r.checked = (r.value === 'on') === flashOn;
    r.addEventListener('change', () => {
      if (!r.checked) return;
      flashOn = r.value === 'on';
      if (flashOn) lsDel(LS_FLASH); else lsSet(LS_FLASH, 'off');
      renderFlashHint();
    });
  }

  // What is in effect now, in one sentence (the words stay usable).
  function renderFlashHint() {
    el.flashHint.textContent = reducedMotion.matches
      ? 'Your system asks for reduced motion, so the screen does not flash.'
      : flashOn ? 'The screen flashes on a full refresh, as the panel does.'
        : 'Full refreshes show without a flash.';
  }
  reducedMotion.addEventListener('change', renderFlashHint);
  renderFlashHint();

  // ---- sheets -----------------------------------------------------------------------

  let sheet = null;            // the open sheet
  let sheetOpener = null;      // where the focus goes back to

  function tabbables(root) {
    return Array.from(root.querySelectorAll('button, a[href], input, [tabindex]')).filter(n =>
      !n.disabled && n.tabIndex >= 0 && (n.type !== 'radio' || n.checked) && isShown(n));
  }

  function openSheet(target, opener) {
    if (sheet === target) return;
    if (sheet) closeSheet(false);
    hideTip();
    sheet = target;
    sheetOpener = opener || document.activeElement;
    target.classList.toggle('pt-sheet--side', !narrowMq.matches);
    el.veil.hidden = false;
    target.hidden = false;
    const body = target.querySelector('.pt-sheet__body');
    const first = tabbables(body)[0] || target.querySelector('[data-close]');
    first.focus();
  }

  function closeSheet(restore = true) {
    if (!sheet) return;
    const closing = sheet;
    sheet = null;
    closing.hidden = true;
    el.veil.hidden = true;
    if (closing === el.settings) hideEraseConfirm(false);
    if (restore) {
      // A word opened from the More sheet is hidden with it: go back to More.
      const back = isShown(sheetOpener) ? sheetOpener : (isShown(el.more) ? el.more : null);
      if (back) back.focus();
    }
    sheetOpener = null;
  }

  for (const b of document.querySelectorAll('[data-close]')) b.addEventListener('click', () => closeSheet());
  el.veil.addEventListener('click', () => closeSheet());

  // Tab stays inside an open sheet.
  function trapTab(e) {
    const list = tabbables(sheet);
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (!sheet.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  el.openSettings.addEventListener('click', e => openSheet(el.settings, e.currentTarget));
  el.openAbout.addEventListener('click', e => openSheet(el.about, e.currentTarget));
  el.more.addEventListener('click', e => openSheet(el.moreSheet, e.currentTarget));
  // A word used from the More sheet does its job and closes the sheet
  // (Settings and About replace it with their own).
  el.moreBody.addEventListener('click', e => {
    const w = e.target.closest('button, a');
    if (w && w !== el.openSettings && w !== el.openAbout && w !== el.toolbarEject && w !== el.sound && sheet === el.moreSheet) closeSheet();
  });

  // ---- toolbar: More --------------------------------------------------------------
  //
  // One row at every width. When the words do not fit, they move, the least
  // used first, into the More sheet: the same nodes, so ids and handlers keep
  // working. Each remembers its place with a marker and goes back once there
  // is room. Measured, not a breakpoint.

  const overflow = [el.toolbarEject, el.github, el.openAbout, el.sound, el.openSettings, el.status, el.savePng].map(node => {
    const mark = document.createComment('');
    node.before(mark);
    return { node, mark, out: false };
  });

  function toolbarFits() {
    const tb = el.toolbar.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(el.toolbar).paddingRight) || 0;
    return el.toolbarEnd.getBoundingClientRect().right <= tb.right - pad + 0.5;
  }

  function tidyToolbar() {
    el.groupBooks.hidden = !el.groupBooks.children.length;
    el.groupApp.hidden = !el.groupApp.children.length;
    el.groupCard.hidden = !el.groupCard.children.length;
    // A | only between two shown words: the status and what follows it.
    const statusIn = el.toolbarEnd.contains(el.status) && el.status.textContent !== '';
    const after = el.toolbarEnd.contains(el.github) || !el.more.hidden;
    el.sep.hidden = !(statusIn && after);
  }

  function fitToolbar() {
    for (const it of overflow) {
      if (it.out) { it.mark.after(it.node); it.out = false; }
    }
    el.more.hidden = true;
    tidyToolbar();
    if (!toolbarFits()) {
      el.more.hidden = false;
      for (const it of overflow) {
        el.moreBody.appendChild(it.node);
        it.out = true;
        tidyToolbar();
        if (toolbarFits()) break;
      }
    }
    tidyToolbar();
    if (el.more.hidden && sheet === el.moreSheet) closeSheet();
  }
  const queueToolbar = rafOnce(fitToolbar);

  // ---- panes: Device | Files | Console | Motion, splitters, Hide, the tab bar ------------
  //
  // Side by side on a wide window: each side pane has a width (px; null is
  // its default) and can fold to a strip; the Device pane takes the rest and
  // keeps DEVICE_MIN. Motion starts folded, so the layout is as before until
  // it is opened. At 768px and below, or wherever the side panes cannot have
  // their narrowest beside the Device pane, one pane shows at a time behind
  // the word tab bar (measured, like the toolbar).

  const SIDES = [
    { key: 'files', pane: el.filesPane, head: el.filesHead, strip: el.stripFiles, split: el.splitFiles,
      show: el.filesShow, hide: el.filesHide, hiddenFirst: false,
      def: t => clamp(Math.round(t * 0.27), 300, 440), extra: 96,
      skip: [el.crumbs, el.filesUpload, el.filesNewFolder, el.filesEject] },
    { key: 'console', pane: el.consolePane, head: el.consoleHead, strip: el.stripConsole, split: el.splitConsole,
      show: el.consoleShow, hide: el.consoleHide, hiddenFirst: false,
      def: t => clamp(Math.round(t * 0.25), 280, 440), extra: 48, skip: [el.logCount] },
    { key: 'motion', pane: el.motionPane, head: el.motionHead, strip: el.stripMotion, split: el.splitMotion,
      show: el.motionShow, hide: el.motionHide, hiddenFirst: true,
      def: () => 320, extra: 0, floor: MOTION_MIN,
      skip: [el.motionFlat, el.motionUpright, el.motionShake, el.motionDevice] },
  ];
  const side = key => SIDES.find(s => s.key === key);
  const layout = loadLayout();
  let tab = 'device';
  const mins = { files: PANE_MIN, console: PANE_MIN, motion: MOTION_MIN };
  let eff = { files: 0, console: 0, motion: 0 };          // the widths in effect
  let narrow = false;
  let filesWasVisible = false;
  const headMenus = [];                                  // pane heads with a More menu
  const queueHeads = rafOnce(() => { for (const m of headMenus) m.fit(); });

  // Stored as { files, console, motion, hiddenFiles, hiddenConsole,
  // hiddenMotion }; pages before Motion stored no hiddenMotion (Motion then
  // starts folded), and the two-pane page stored { console, hidden }.
  function loadLayout() {
    let v = {};
    try { v = JSON.parse(lsGet(LS_LAYOUT) || '{}') || {}; } catch (e) { v = {}; }
    const num = x => (Number.isFinite(x) ? x : null);
    const cap = k => 'hidden' + k[0].toUpperCase() + k.slice(1);
    const l = { w: {}, hidden: {} };
    for (const s of SIDES) {
      l.w[s.key] = num(v[s.key]);
      l.hidden[s.key] = typeof v[cap(s.key)] === 'boolean' ? v[cap(s.key)] : s.hiddenFirst;
    }
    if (v.hidden === true && v.hiddenConsole === undefined) l.hidden.console = true;
    return l;
  }

  function saveLayout() {
    const out = {};
    let plain = true;
    for (const s of SIDES) {
      const cap = 'hidden' + s.key[0].toUpperCase() + s.key.slice(1);
      out[s.key] = layout.w[s.key];
      out[cap] = layout.hidden[s.key];
      if (layout.w[s.key] !== null || layout.hidden[s.key] !== s.hiddenFirst) plain = false;
    }
    if (plain) lsDel(LS_LAYOUT); else lsSet(LS_LAYOUT, JSON.stringify(out));
  }

  function panesWidth() {
    const cs = getComputedStyle(el.panes);
    return el.panes.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
  }

  // A pane is never narrower than its head on one row (and never under
  // --pane-min): words that can move into the head's More are not counted.
  // Measured while shown.
  function measureMins() {
    for (const s of SIDES) {
      if (!isShown(s.head)) continue;
      const cs = getComputedStyle(s.head);
      let w = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      let n = 0;
      for (const c of s.head.children) {
        if (s.skip.includes(c) || !isShown(c)) continue;
        w += c.getBoundingClientRect().width + (parseFloat(getComputedStyle(c).marginLeft) || 0);
        n++;
      }
      mins[s.key] = Math.max(PANE_MIN, s.floor || 0, Math.ceil(w + 16 * n + s.extra));
    }
  }

  const shownW = (s, w) => (layout.hidden[s.key] ? STRIP_W : w[s.key]);

  function sideWidths(total) {
    const w = {};
    for (const s of SIDES) w[s.key] = Math.max(layout.w[s.key] === null ? s.def(total) : layout.w[s.key], mins[s.key]);
    // The Device pane keeps DEVICE_MIN: take it from the rightmost panes first.
    let over = SIDES.reduce((n, s) => n + shownW(s, w), 0) + DEVICE_MIN - total;
    for (const s of SIDES.slice().reverse()) {
      if (over <= 0) break;
      if (layout.hidden[s.key]) continue;
      const cut = Math.min(over, w[s.key] - mins[s.key]);
      w[s.key] -= cut;
      over -= cut;
    }
    return w;
  }

  function setSplit(sp, off, value) {
    sp.classList.toggle('is-off', off);
    sp.tabIndex = off ? -1 : 0;
    sp.setAttribute('aria-hidden', String(off));
    sp.setAttribute('aria-valuenow', String(clamp(Math.round(value), 0, 100)));
  }

  function applyPanes() {
    const total = panesWidth();
    const need = DEVICE_MIN + SIDES.reduce((n, s) => n + (layout.hidden[s.key] ? STRIP_W : mins[s.key]), 0);
    narrow = narrowMq.matches || total < need;
    document.documentElement.classList.toggle('lo-narrow', narrow);
    eff = sideWidths(total);
    const cols = ['minmax(0, 1fr)'];
    for (const s of SIDES) cols.push('0', `${shownW(s, eff)}px`);
    el.panes.style.gridTemplateColumns = narrow ? '' : cols.join(' ');
    el.panes.dataset.tab = tab;
    // Each splitter sits on the line left of its pane: off beside a hidden
    // pane (Splitter), and with one pane at a time.
    let right = SIDES.reduce((n, s) => n + shownW(s, eff), 0);
    SIDES.forEach((s, i) => {
      el.panes.classList.toggle(`is-${s.key}-hidden`, layout.hidden[s.key]);
      s.strip.hidden = !layout.hidden[s.key];
      const off = narrow || layout.hidden[s.key] || (i > 0 && layout.hidden[SIDES[i - 1].key]);
      setSplit(s.split, off, total > 0 ? (total - right) / total * 100 : 50);
      right -= shownW(s, eff);
    });
    for (const t of el.tabs) {
      const on = t.dataset.pane === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    }
    renderConsole(consoleVisible());
    const fv = filesVisible();
    if (fv && !filesWasVisible) refreshFiles();
    filesWasVisible = fv;
    queueFit();
    queueHeads();
  }

  const paneVisible = key => (narrow ? tab === key : !layout.hidden[key]);
  const consoleVisible = () => paneVisible('console');
  const filesVisible = () => paneVisible('files');

  // Splitters: drag, arrows (16px, 64px with Shift), Enter or double-click
  // puts the line back. The first moves the Device | Files line (the Device
  // pane takes up the difference); each other one moves the line between
  // its two panes. d > 0 moves the line d px to the left.
  function moveSplit(i, d, start) {
    const s = SIDES[i];
    const total = panesWidth();
    if (i === 0) {
      const others = SIDES.slice(1).reduce((n, o) => n + shownW(o, start), 0);
      layout.w[s.key] = Math.round(clamp(start[s.key] + d, mins[s.key], Math.max(mins[s.key], total - DEVICE_MIN - others)));
    } else {
      const p = SIDES[i - 1];
      const dd = clamp(d, mins[s.key] - start[s.key], start[p.key] - mins[p.key]);
      layout.w[s.key] = Math.round(start[s.key] + dd);
      layout.w[p.key] = Math.round(start[p.key] - dd);
    }
    applyPanes();
  }

  function resetSplit(i) {
    layout.w[SIDES[i].key] = null;
    if (i > 0) layout.w[SIDES[i - 1].key] = null;
    applyPanes();
    saveLayout();
  }

  SIDES.forEach((s, i) => {
    const sp = s.split;
    let drag = null;
    sp.addEventListener('pointerdown', e => {
      if ((e.pointerType === 'mouse' && e.button !== 0) || sp.classList.contains('is-off')) return;
      e.preventDefault();
      try { sp.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
      drag = { id: e.pointerId, x: e.clientX, start: { ...eff } };
      sp.classList.add('is-dragging');
      document.documentElement.classList.add('lo-resizing');
      sp.focus({ preventScroll: true });
    });
    sp.addEventListener('pointermove', e => {
      if (drag && e.pointerId === drag.id) moveSplit(i, drag.x - e.clientX, drag.start);
    });
    const end = e => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      sp.classList.remove('is-dragging');
      document.documentElement.classList.remove('lo-resizing');
      saveLayout();
    };
    sp.addEventListener('pointerup', end);
    sp.addEventListener('pointercancel', end);
    sp.addEventListener('lostpointercapture', end);
    sp.addEventListener('dblclick', () => resetSplit(i));
    sp.addEventListener('keydown', e => {
      const step = e.shiftKey ? SPLIT_STEP_BIG : SPLIT_STEP;
      if (e.key === 'ArrowLeft') moveSplit(i, step, { ...eff });
      else if (e.key === 'ArrowRight') moveSplit(i, -step, { ...eff });
      else if (e.key === 'Enter') { resetSplit(i); e.preventDefault(); return; }
      else return;
      e.preventDefault();
      saveLayout();
    });
  });

  // Hide / Show. The Device pane always stays open; each side pane folds into
  // a strip with its name. Double-clicking a head (not its words) does too.
  function setHidden(key, hide, moveFocus) {
    layout.hidden[key] = hide;
    saveLayout();
    if (key === 'console' && !hide) el.consoleNote.hidden = true;
    applyPanes();
    if (!hide && key === 'motion') sendImu();
    if (moveFocus) (hide ? side(key).show : side(key).hide).focus();
  }
  for (const s of SIDES) {
    s.hide.addEventListener('click', () => setHidden(s.key, true, true));
    s.show.addEventListener('click', () => setHidden(s.key, false, true));
    s.head.addEventListener('dblclick', e => {
      if (e.target.closest('button, a, nav') || narrow) return;
      setHidden(s.key, !layout.hidden[s.key], false);
    });
  }

  el.resetLayout.addEventListener('click', () => {
    for (const s of SIDES) {
      layout.w[s.key] = null;
      layout.hidden[s.key] = s.hiddenFirst;
    }
    el.consoleNote.hidden = true;
    saveLayout();
    applyPanes();
  });

  // One pane at a time: the word tab bar.
  function setTab(name, focus) {
    if (tab !== name) {
      tab = name;
      applyPanes();
    }
    if (focus) el.tabs.find(t => t.dataset.pane === name).focus();
  }
  for (const t of el.tabs) t.addEventListener('click', () => setTab(t.dataset.pane, false));
  el.tabbar.addEventListener('keydown', e => {
    const i = el.tabs.findIndex(t => t.dataset.pane === tab);
    let j = -1;
    if (e.key === 'ArrowRight') j = (i + 1) % el.tabs.length;
    else if (e.key === 'ArrowLeft') j = (i + el.tabs.length - 1) % el.tabs.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = el.tabs.length - 1;
    if (j < 0) return;
    e.preventDefault();
    setTab(el.tabs[j].dataset.pane, true);
  });

  narrowMq.addEventListener('change', () => {
    if (sheet) sheet.classList.toggle('pt-sheet--side', !narrowMq.matches);
    applyPanes();
    queueToolbar();
  });

  // A pane head never wraps: its words leave it, the least used first, into
  // a More menu under the More word (Pane, narrow heads). With `always`,
  // More stays when every word fits, for items of its own.
  let openHeadMenu = null;
  function headMenu({ head, more, menu, words, extra, always }) {
    const m = { more, menu };
    const usable = () => words.filter(w => !w.classList.contains('lo-unavailable'));
    m.fit = () => {
      if (!isShown(head)) return;
      for (const w of words) w.hidden = false;
      if (!always) more.hidden = true;
      const fits = () => head.scrollWidth <= head.clientWidth + 0.5;
      if (fits()) return;
      more.hidden = false;
      for (const w of usable()) {
        if (fits()) break;
        w.hidden = true;
      }
    };
    m.open = () => {
      if (openHeadMenu) openHeadMenu.close(false);
      menu.textContent = '';
      const moved = Array.from(head.children).filter(n => words.includes(n) && n.hidden && !n.classList.contains('lo-unavailable'))
        .map(w => ({ label: w.dataset.label || w.textContent, disabled: w.disabled,
          check: w.hasAttribute('aria-pressed') ? w.getAttribute('aria-pressed') === 'true' : undefined, act: () => w.click() }));
      for (const it of moved.concat(extra ? extra() : [])) {
        const li = document.createElement('li');
        li.setAttribute('role', 'none');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pt-link';
        setWord(b, it.label);
        if (it.check !== undefined) {
          b.setAttribute('role', 'menuitemcheckbox');
          b.setAttribute('aria-checked', String(it.check));
        } else {
          b.setAttribute('role', 'menuitem');
        }
        b.disabled = !!it.disabled;
        b.tabIndex = -1;
        b.addEventListener('click', () => { m.close(false); it.act(); });
        li.appendChild(b);
        menu.appendChild(li);
      }
      menu.hidden = false;
      const r = more.getBoundingClientRect();
      const w = menu.offsetWidth;
      const h = menu.offsetHeight;
      menu.style.left = `${clamp(r.right - w, 8, Math.max(8, window.innerWidth - w - 8))}px`;
      let top = r.bottom + 4;
      if (top + h > window.innerHeight - 8 && r.top - 4 - h >= 8) top = r.top - 4 - h;
      menu.style.top = `${top}px`;
      more.setAttribute('aria-expanded', 'true');
      openHeadMenu = m;
      const first = menu.querySelector('button:not(:disabled)');
      if (first) first.focus();
    };
    m.close = focusBack => {
      if (openHeadMenu !== m) return;
      openHeadMenu = null;
      menu.hidden = true;
      more.setAttribute('aria-expanded', 'false');
      if (focusBack) more.focus();
    };
    more.addEventListener('click', () => { if (openHeadMenu === m) m.close(true); else m.open(); });
    menu.addEventListener('keydown', e => {
      const items = Array.from(menu.querySelectorAll('button:not(:disabled)'));
      const i = items.indexOf(document.activeElement);
      let j = -1;
      if (e.key === 'ArrowDown') j = (i + 1) % items.length;
      else if (e.key === 'ArrowUp') j = (i + items.length - 1) % items.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = items.length - 1;
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); m.close(true); return; }
      else if (e.key === 'Tab') { m.close(false); return; }
      if (j < 0) return;
      e.preventDefault();
      items[j].focus();
    });
    headMenus.push(m);
    return m;
  }
  document.addEventListener('pointerdown', e => {
    const m = openHeadMenu;
    if (m && !m.menu.contains(e.target) && !m.more.contains(e.target)) m.close(false);
  });

  // ---- the Device pane: fit, loading and errors, the line under the screen ------------

  let turned = 0;                    // see Rotate, below

  // Fit the screen and its key column into the pane body: never past 2x.
  function fitDevice() {
    if (el.stage.hidden || !isShown(el.deviceBody)) return;
    const body = el.deviceBody;
    const cs = getComputedStyle(body);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const keyCol = el.keys[0].parentElement.offsetWidth + (parseFloat(getComputedStyle(el.unit).columnGap) || 0);
    const under = el.under.offsetHeight + (parseFloat(getComputedStyle(el.under).marginTop) || 0);
    const availH = body.clientHeight - padY - under - 2;              // 2: the screen's 1 px edge
    const roomW = body.clientWidth - padX - 2;
    // The key column is beside the screen, or above or below it when turned.
    const across = turned ? availH : roomW;
    const along = turned ? roomW : availH;
    const sCentred = Math.min((across - 2 * keyCol) / PANEL_W, along / PANEL_H, MAX_SCALE);
    const sTight = Math.min((across - keyCol) / PANEL_W, along / PANEL_H, MAX_SCALE);
    // Keep the screen itself centred (an equal space left of it) unless that
    // costs size, which happens when the width is what limits.
    const tight = sCentred < sTight * 0.98;
    let s = Math.max(tight ? sTight : sCentred, 0.1);

    // A 1-bit screen resampled by a fraction looks soft. If shrinking a little
    // (at most SNAP_LOSS) lands on a whole number of device pixels per panel
    // pixel, take that and show the pixels unfiltered.
    const dpr = window.devicePixelRatio || 1;
    const k = Math.floor(s * dpr + 1e-6);
    if (k >= 1 && k / dpr >= s * (1 - SNAP_LOSS)) s = k / dpr;
    const crisp = Math.abs(s * dpr - Math.round(s * dpr)) < 1e-6 && s * dpr >= 1;

    el.turn.style.setProperty('--scale', s.toFixed(6));
    el.turn.classList.toggle('is-turned-tight', turned !== 0 && tight);
    el.unit.classList.toggle('is-tight', tight);
    el.unit.classList.toggle('is-crisp', crisp);
  }
  const queueFit = rafOnce(fitDevice);

  // Rotate: how the device is drawn and held. 0 portrait, 1 turned
  // counter-clockwise (its right edge up), 2 clockwise (its left edge up). The
  // firmware only sees the pose; what it shows is up to its own setting.
  el.rotate.addEventListener('click', () => {
    turned = (turned + 1) % 3;
    el.turn.classList.toggle('is-ccw', turned === 1);
    el.turn.classList.toggle('is-cw', turned === 2);
    fitDevice();
    if (!motion.device) poseUpright();
  });

  // devicePixelRatio changes (browser zoom, another monitor) fire no resize
  // everywhere; a resolution query for the current ratio does.
  function watchDpr() {
    const mq = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    const onChange = () => { mq.removeEventListener('change', onChange); queueFit(); watchDpr(); };
    mq.addEventListener('change', onChange);
  }
  watchDpr();

  // Loading words above the hairline: determinate while the .data downloads.
  function showLoading(words, fraction) {
    if (failed || gotFrame) return;
    el.stateWords.textContent = words;
    const p = el.stateProgress;
    const determinate = typeof fraction === 'number';
    p.classList.toggle('pt-progress--indeterminate', !determinate);
    p.firstElementChild.style.width = determinate ? `${(fraction * 100).toFixed(1)}%` : '';
    if (determinate) {
      p.setAttribute('aria-valuemin', '0');
      p.setAttribute('aria-valuemax', '100');
      p.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
    } else {
      p.removeAttribute('aria-valuenow');
    }
  }

  function showScreen() {
    el.state.hidden = true;
    el.stage.hidden = false;
    fitDevice();
  }

  // An error in place of the screen: what happened, what to do, and Reload.
  function fail(what, todo, err) {
    if (failed) return;
    failed = true;
    ready = false;
    el.addBooks.disabled = true;
    releaseAll(false);
    closeSheetIfBusy();
    renderCardWords();
    leafToneStop();
    leafMicStop();
    el.stage.hidden = true;
    el.state.hidden = false;
    el.stateStatus.hidden = true;
    el.stateError.hidden = false;
    el.stateErrorText.textContent = `${what} — ${todo}`;
    const detail = err ? String(err && err.message ? err.message : err) : '';
    el.stateDetail.hidden = !detail;
    el.stateDetail.textContent = detail;
    log(`Error — ${what}${detail ? ': ' + detail : ''}`, 'err');
  }

  function closeSheetIfBusy() {
    if (sheet === el.moreSheet) closeSheet(false);
  }

  function failLoad(err) {
    if (location.protocol === 'file:') {
      fail('The page is opened from a file', 'serve this folder (python3 -m http.server) and open it over http', err);
    } else {
      fail('The firmware did not load', 'check that leaf-os.js, .wasm and .data are next to this page, then reload', err);
    }
  }
  const failCrash = err => fail('The firmware stopped', 'reload to start it again', err);

  el.reload.addEventListener('click', () => location.reload());

  // The line under the screen: the hint, unless something else has to be said.
  let noteTimer = 0;
  function showNote(text, ms) {
    el.note.textContent = text;
    clearTimeout(noteTimer);
    if (ms) noteTimer = setTimeout(() => { el.note.textContent = ''; renderUnder(); }, ms);
    renderUnder();
  }

  function showBookError(text) {
    el.bookErrorText.textContent = text;
    renderUnder();
  }

  function renderUnder() {
    const hasNote = el.note.textContent !== '';
    const hasError = el.bookErrorText.textContent !== '';
    el.off.hidden = !poweredOff;
    el.note.hidden = poweredOff || !hasNote;
    el.bookError.hidden = poweredOff || !hasError;
    el.hint.hidden = poweredOff || hasNote || hasError;
  }

  el.bookErrorDismiss.addEventListener('click', () => {
    el.bookErrorText.textContent = '';
    renderUnder();
  });
  el.powerOn.addEventListener('click', () => location.reload());

  // ---- KeyTip: the keys, under the quiet Keys word ------------------------------------

  let tipPinned = false;
  let tipTimer = 0;
  let tipOverWord = false;
  let tipOverTip = false;

  function placeTip() {
    const tip = el.keytip;
    tip.hidden = false;
    const r = el.keysWord.getBoundingClientRect();
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    const left = clamp(r.right - tw, 8, Math.max(8, window.innerWidth - tw - 8));
    let top = r.bottom + 4;
    if (top + th > window.innerHeight - 8 && r.top - 4 - th >= 8) top = r.top - 4 - th;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }

  function showTip() {
    clearTimeout(tipTimer);
    placeTip();
  }

  function hideTip() {
    clearTimeout(tipTimer);
    tipPinned = false;
    el.keytip.hidden = true;
    el.keysWord.setAttribute('aria-expanded', 'false');
  }

  function maybeHideTip() {
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => {
      if (!tipPinned && !tipOverWord && !tipOverTip && !el.keysWord.matches(':focus-visible')) hideTip();
    }, 100);
  }

  el.keysWord.addEventListener('pointerenter', e => {
    if (e.pointerType !== 'mouse') return;
    tipOverWord = true;
    clearTimeout(tipTimer);
    if (el.keytip.hidden) tipTimer = setTimeout(showTip, 120);
  });
  el.keysWord.addEventListener('pointerleave', e => {
    if (e.pointerType !== 'mouse') return;
    tipOverWord = false;
    maybeHideTip();
  });
  el.keytip.addEventListener('pointerenter', () => { tipOverTip = true; clearTimeout(tipTimer); });
  el.keytip.addEventListener('pointerleave', () => { tipOverTip = false; maybeHideTip(); });
  el.keysWord.addEventListener('focus', () => {
    if (el.keysWord.matches(':focus-visible')) showTip();
  });
  el.keysWord.addEventListener('blur', () => hideTip());
  el.keysWord.addEventListener('click', () => {
    tipPinned = !tipPinned;
    el.keysWord.setAttribute('aria-expanded', String(tipPinned));
    if (tipPinned) showTip(); else hideTip();
  });
  document.addEventListener('pointerdown', e => {
    if (!el.keytip.hidden && !el.keysWord.contains(e.target) && !el.keytip.contains(e.target)) hideTip();
  });

  // ---- the console ------------------------------------------------------------------

  const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
  const logLines = [];         // { text, cls }, oldest first
  let logQueue = [];           // lines not yet in the DOM (console shown only)
  let logRaf = 0;
  let logShown = false;        // the DOM holds every line (console visible)

  // printErr lines and E ( lines rise to 400; W ( lines stay ink; the page's
  // own [web] lines are quiet. No colour.
  function logClass(text, stream) {
    if (stream === 'err' || text.startsWith('E (')) return 'err';
    if (stream === 'web') return 'q';
    return '';
  }

  function log(text, stream) {
    for (const line of String(text).replace(ANSI, '').split('\n')) {
      const entry = { text: line, cls: logClass(line, stream) };
      logLines.push(entry);
      if (logShown) logQueue.push(entry);
    }
    // Trim in batches; splicing one line off a 2000-line array per print adds up.
    if (logLines.length > LOG_MAX + 200) logLines.splice(0, logLines.length - LOG_MAX);
    if (layout.hidden.console && !narrow && stream !== 'web') el.consoleNote.hidden = false;
    if (!logRaf) logRaf = requestAnimationFrame(flushLog);
  }

  // Lines from the page itself (storage, seeding), quiet in the console.
  function note(text, warn) {
    log('[web] ' + text, 'web');
    if (warn) console.warn('LEAF OS:', text);
  }

  function lineNode(entry) {
    const d = document.createElement('div');
    d.textContent = entry.text;
    if (entry.cls) d.className = entry.cls;
    return d;
  }

  function flushLog() {
    logRaf = 0;
    if (logLines.length > LOG_MAX) logLines.splice(0, logLines.length - LOG_MAX);
    renderLogCount();
    if (!logShown || !logQueue.length) return;
    const box = el.console;
    const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 8;
    const frag = document.createDocumentFragment();
    for (const entry of logQueue.slice(-LOG_MAX)) frag.appendChild(lineNode(entry));
    logQueue = [];
    box.appendChild(frag);
    let extra = box.childElementCount - LOG_MAX;
    while (extra-- > 0) box.firstElementChild.remove();
    if (stick) box.scrollTop = box.scrollHeight;
  }

  function renderLogCount() {
    const n = Math.min(logLines.length, LOG_MAX);
    el.logCount.textContent = `${n.toLocaleString('en-US')} ${n === 1 ? 'line' : 'lines'}`;
    el.consoleEmpty.hidden = n > 0;
  }

  // Build the console's DOM when it becomes visible; while it is hidden only
  // the array is kept.
  function renderConsole(visible) {
    if (visible && !logShown) {
      logShown = true;
      el.console.textContent = '';
      logQueue = logLines.slice(-LOG_MAX);
      flushLog();
      el.console.scrollTop = el.console.scrollHeight;
    } else if (!visible && logShown) {
      logShown = false;
      logQueue = [];
      el.console.textContent = '';
    }
  }

  el.logCopy.addEventListener('click', () => {
    const text = logLines.slice(-LOG_MAX).map(l => l.text).join('\n') + '\n';
    const done = ok => {
      if (!ok) { note('copy failed: select the text in the console and copy it'); return; }
      setWord(el.logCopy, 'Copied');
      setTimeout(() => setWord(el.logCopy, 'Copy'), 1500);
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

  el.logClear.addEventListener('click', () => {
    logLines.length = 0;
    logQueue = [];
    el.console.textContent = '';
    el.consoleNote.hidden = true;
    renderLogCount();
  });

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
    if (!gotFrame && !failed) {
      gotFrame = true;
      el.savePng.disabled = false;
      showScreen();
    }
    if (kind === 1 || kind === 2) flash(kind);
  }

  // Full refresh: restart the CSS flash over the new image. The class is
  // removed and the element reflowed so a refresh during a flash starts over.
  function flash(kind) {
    if (!flashOn || reducedMotion.matches) return;
    const s = el.screen;
    s.classList.remove('flash-1', 'flash-2');
    void s.offsetWidth;
    s.classList.add(kind === 2 ? 'flash-2' : 'flash-1');
  }

  // Drop the class once the flash has played, so the screen rests plain.
  el.screen.addEventListener('animationend', e => {
    if (e.target.classList.contains('lo-flash-blk')) el.screen.classList.remove('flash-1', 'flash-2');
  });

  function setLight(perMille) {
    const v = clamp(Number(perMille) || 0, 0, 1000) / 1000;
    el.screen.style.setProperty('--light', v.toFixed(3));
  }

  function leafBrightness(perMille) {
    if (!poweredOff) setLight(perMille);
  }

  function leafPowerOff() {
    if (poweredOff) return;
    poweredOff = true;
    releaseAll(false);
    setLight(0);                       // the light goes out; the e-paper keeps its image
    leafLed(0, 0, 0);
    leafToneStop();
    leafMicStop();
    if (!gotFrame) showScreen();
    renderUnder();
    note('power off');
    persist();
  }

  function leafReboot() {
    if (rebooting) return;
    rebooting = true;
    releaseAll(false);
    note('reboot');
    showNote('Restarting');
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
      failCrash(e);
    }
  }

  // Touch. The canvas holds 480x800 pixels but is shown at whatever CSS size
  // the layout gives it. getBoundingClientRect() is its on-screen box (the
  // 1 px edge is on its parent, not on it), so a client point maps to the
  // panel as a fraction of that box; floor() picks the panel pixel the point
  // falls in. Turned, the box is the turned screen's, and the fraction is
  // turned back. Clamping keeps a drag that leaves the canvas (pointer capture
  // keeps it coming) on the panel's edge, as the touch controller would.
  function toPanel(clientX, clientY) {
    const r = el.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return [0, 0];
    const fx = (clientX - r.left) / r.width;
    const fy = (clientY - r.top) / r.height;
    const [px, py] = turned === 1 ? [1 - fy, fx] : turned === 2 ? [fy, 1 - fx] : [fx, fy];
    const x = Math.floor(px * PANEL_W);
    const y = Math.floor(py * PANEL_H);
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

  // The up goes at the pointerup position (the last known one after a
  // cancel). A move still waiting for its frame goes out first, so the
  // firmware sees where the path really ended.
  function endTouch(clientPoint) {
    if (touch.id === null) return;
    if (touch.raf) { cancelAnimationFrame(touch.raf); touch.raf = 0; }
    const live = inputLive();
    if (touch.pending && live) {
      const p = toPanel(touch.pending[0], touch.pending[1]);
      if (!touch.sent || p[0] !== touch.sent[0] || p[1] !== touch.sent[1]) touchSend(p, true);
    }
    const pos = clientPoint ? toPanel(clientPoint[0], clientPoint[1]) : touch.pending ? toPanel(touch.pending[0], touch.pending[1]) : touch.last;
    touch.id = null;
    touch.pending = null;
    touch.sent = null;
    if (live) touchSend(pos, false);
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

  // Side keys. Several things can hold a key at once (the word on the page,
  // an arrow key, PageUp); the firmware sees down when the first takes it and
  // up when the last lets go. While held, the word is at 400 and underlined.
  const held = [new Set(), new Set()];

  function press(k, src) {
    if (!inputLive() || held[k].has(src)) return;
    held[k].add(src);
    if (held[k].size === 1) {
      el.keys[k].classList.add('is-held');
      callC('_leaf_key', k, 1);
    }
  }

  function release(k, src, send = true) {
    if (!held[k].delete(src) || held[k].size) return;
    el.keys[k].classList.remove('is-held');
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
    btn.addEventListener('contextmenu', e => e.preventDefault());
  });
  el.canvas.addEventListener('contextmenu', e => e.preventDefault());

  function inTextField(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.isContentEditable) return true;
    const tag = node.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag !== 'INPUT') return false;
    return !/^(button|checkbox|color|file|image|radio|range|reset|submit)$/i.test(node.type);
  }

  // Arrow keys are the side keys, except where the page needs them: an open
  // sheet (its word toggles), a text field, the console (scrolling), the
  // splitter and the tab bar.
  function pageOwnsKeys(target) {
    if (sheet) return true;
    const t = target && target.nodeType === 1 ? target : null;
    if (!t) return false;
    return inTextField(t) || !!t.closest('.lo-console, .pt-split, [role="tablist"], .pt-words, .lo-files-pane, .lo-motion-pane, .pt-menu');
  }

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (openHeadMenu) { openHeadMenu.close(true); return; }
      if (!el.keytip.hidden) { hideTip(); return; }
      if (sheet) { e.preventDefault(); closeSheet(); }
      return;
    }
    if (e.key === 'Tab' && sheet) { trapTab(e); return; }
    const k = KEYMAP[e.key];
    if (k === undefined || e.ctrlKey || e.altKey || e.metaKey) return;
    if (pageOwnsKeys(e.target) || pageOwnsKeys(document.activeElement)) return;
    e.preventDefault();
    if (e.repeat) return;                                  // the firmware times long presses itself
    press(k, 'k:' + e.key);
  });

  // Always release, even if focus moved meanwhile, so a key never sticks.
  document.addEventListener('keyup', e => {
    const k = KEYMAP[e.key];
    if (k !== undefined) release(k, 'k:' + e.key);
  });

  window.addEventListener('blur', () => releaseAll());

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
    cardMode = 'idbfs';
    watchCard(IDBFS);
    return owner ? 'idb' : 'other-tab';
  }

  // Erase in another tab. Its deleteDatabase waits until every open
  // connection closes, and IDBFS keeps ours open (IDBFS.dbs['/sd']), so let
  // go when asked (versionchange), stop saving, and say so. The other tab
  // also says 'reset' on a BroadcastChannel, in case that arrives first.
  function watchCard(IDBFS) {
    const db = IDBFS.dbs && IDBFS.dbs[IDB_NAME];
    if (db) db.onversionchange = () => cardGone();
  }

  function cardGone() {
    if (resetting || storage === 'gone') return;
    storage = 'gone';
    clearInterval(saveTimer);
    saveTimer = 0;
    try {
      const dbs = mod && mod.IDBFS && mod.IDBFS.dbs;
      if (dbs && dbs[IDB_NAME]) { dbs[IDB_NAME].close(); delete dbs[IDB_NAME]; }
    } catch (e) { /* already closed */ }
    note('storage: erased in another tab; this tab no longer saves');
    renderStorage();
  }

  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('leafos') : null;
  if (channel) channel.addEventListener('message', e => { if (e.data === 'reset') cardGone(); });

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
        renderStorage();
        return versionReady;
      })
      .then(v => { version = v; })
      .finally(() => { if (hold) M.removeRunDependency('sd'); });
  }

  // Seed the card from /sd-seed when it is new or the seed changed.
  // Runs in onRuntimeInitialized: by then every run dependency is done (the
  // /sd load above and the preloaded .data with /sd-seed) and main has not
  // started. Everything here is synchronous.
  //
  // The version compared is the seed's own (/sd-seed/.seed-version, packed
  // with it), not version.txt: just after a deploy version.txt (fetched
  // no-store) can be newer than a cached leaf-os.data, and would mark the
  // card current with the old seed. Without that file, version.txt it is.
  function seedCard() {
    const FS = mod.FS;
    let want = '';
    try { want = String(FS.readFile(SEED_VERSION, { encoding: 'utf8' })).split(/\r?\n/)[0].trim(); } catch (e) { want = ''; }
    if (!want) want = version || 'unknown';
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
    const n = copyTree(FS, SEED, SD, true);
    FS.writeFile(SEED_MARK, want + '\n');
    note(`seed: copied ${n} files (${have || 'new card'} -> ${want})`);
    return true;
  }

  // Copy every file under src to the same path under dst, overwriting, and
  // create directories on the way. Nothing under dst is deleted, so whatever
  // exists only on the card (the user's books, catalog apps, reading
  // positions, .state.txt) survives, while bundled books and apps update.
  // The seed's version file describes the seed, so it stays out of the card.
  function copyTree(FS, src, dst, top) {
    let n = 0;
    for (const name of FS.readdir(src)) {
      if (name === '.' || name === '..') continue;
      if (top && `${src}/${name}` === SEED_VERSION) continue;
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
    if (storage !== 'idb' || resetting || !mod || !cardIn || ejecting) return Promise.resolve();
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
      if (err) {
        saveFailed = true;
        note('storage: save failed: ' + (err.message || err), true);
      } else {
        saveFailed = false;
        lastSaved = Date.now();
      }
      renderStorage();
      if (!err) refreshFiles();        // the firmware writes too (positions, app state, catalog apps)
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
    if (storage !== 'idb' || saveTimer || !cardIn) return;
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

  // Status words in the toolbar, and the sentence in Settings.
  function ago(t) {
    const s = (Date.now() - t) / 1000;
    if (s < 60) return 'just now';
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} min ago`;
    return `${Math.floor(m / 60)} h ago`;
  }

  function renderStorage() {
    let words = '';
    let what = 'This browser keeps the SD card (your books, apps and reading positions) and the firmware\'s settings.';
    if (!cardIn && storage !== 'gone') {
      words = 'No card';
      if (storage === 'memory') what = 'This browser cannot keep the SD card: books you add are gone when you leave the page.';
    } else if (storage === 'idb') {
      words = saveFailed ? 'Not saved · the last save failed'
        : lastSaved ? `Saved in this browser · ${ago(lastSaved)}` : 'Saved in this browser';
    } else if (storage === 'memory') {
      words = 'Not saved in this browser';
      what = 'This browser cannot keep the SD card: books you add are gone when you leave the page.';
    } else if (storage === 'other-tab') {
      words = 'Not saved · open in another tab';
      what = 'LEAF OS is open in another tab, which keeps the SD card; changes made here are not saved.';
    } else if (storage === 'gone') {
      words = 'Reset in another tab — reload to continue';
      what = 'LEAF OS was erased in another tab, so this tab no longer saves. Reload to continue.';
    }
    el.storageWhat.textContent = what;
    if (el.status.textContent !== words) {
      el.status.textContent = words;
      queueToolbar();
    }
  }
  setInterval(renderStorage, 30000);

  // Erase Card and Settings: a second step inside the sheet, then forget
  // everything this page stored and start over.
  function hideEraseConfirm(focusBack) {
    el.eraseConfirm.hidden = true;
    el.erase.setAttribute('aria-expanded', 'false');
    if (focusBack) el.erase.focus();
  }
  el.erase.setAttribute('aria-expanded', 'false');
  el.erase.setAttribute('aria-controls', 'erase-confirm');
  el.erase.addEventListener('click', () => {
    el.eraseConfirm.hidden = false;
    el.erase.setAttribute('aria-expanded', 'true');
    el.eraseYes.focus();
  });
  el.eraseNo.addEventListener('click', () => hideEraseConfirm(true));
  el.eraseYes.addEventListener('click', () => eraseAll());

  async function eraseAll() {
    if (resetting) return;
    releaseAll();
    resetting = true;                  // stops saving (pagehide included) and input
    clearInterval(saveTimer);
    el.eraseConfirm.hidden = true;
    el.erase.disabled = true;
    el.eraseStatus.hidden = false;
    el.eraseStatus.textContent = 'Erasing';
    if (channel) channel.postMessage('reset');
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
  }

  function deleteDb(name) {
    return new Promise(resolve => {
      if (!idbAvailable()) return resolve();
      try {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = req.onerror = () => resolve();
        req.onblocked = () => note('storage: erase waits for another tab to close');
      } catch (e) {
        resolve();
      }
    });
  }

  // ---- books ----------------------------------------------------------------------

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
    if (narrow) setTab('device', false);
    if (!ready || !mod) {
      showBookError('The firmware is still starting — add the books again in a moment');
      return;
    }
    if (!cardIn) {
      showBookError('No card — insert the card to add books');
      return;
    }
    const FS = mod.FS;
    const added = [];
    const skipped = [];
    const failedNames = [];
    try {
      if (!ensureDir(FS, BOOKS)) throw new Error(BOOKS + ' is a file');
    } catch (e) {
      note('books: ' + e, true);
      showBookError(`${BOOKS} cannot be used (${e.message || e}) — erase the card in Settings`);
      return;
    }
    for (const f of files) {
      if (!BOOK_RE.test(f.name)) { skipped.push(f.name); continue; }
      const name = safeName(f.name);
      try {
        const data = new Uint8Array(await f.arrayBuffer());
        if (!cardIn) { failedNames.push(f.name); continue; }
        FS.writeFile(`${BOOKS}/${name}`, data);
        added.push(name);
        note(`books: added ${BOOKS}/${name} (${data.length} bytes)`);
      } catch (e) {
        failedNames.push(f.name);
        note(`books: ${f.name}: ${e}`, true);
      }
    }
    if (added.length) {
      cardChanged();
      showNote(`Added ${added.length} ${added.length === 1 ? 'book' : 'books'} to ${BOOKS}`, 6000);
    }
    if (skipped.length) {
      const list = skipped.join(', ');
      showBookError(skipped.length === 1
        ? `${list} is not a .txt or .epub file — only those can be added`
        : `${list} are not .txt or .epub files — only those can be added`);
    } else if (failedNames.length) {
      showBookError(`${failedNames.join(', ')} could not be written — the console has the details`);
    } else {
      el.bookErrorText.textContent = '';
      renderUnder();
    }
  }

  el.addBooks.addEventListener('click', () => el.booksInput.click());
  el.booksInput.addEventListener('change', () => {
    const files = Array.from(el.booksInput.files || []);
    el.booksInput.value = '';                    // picking the same file again fires change
    addBooks(files);
  });

  // Drag and drop anywhere on the page. Files dropped on the Files pane go to
  // the folder it shows; anywhere else they are books for /sd/Books. The
  // band shows where they will land.
  let dragDepth = 0;
  const hasFiles = e => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  const dropTarget = e => (filesVisible() && el.filesPane.contains(e.target) ? 'files' : 'books');
  function showBand(where, overDevice) {
    el.filesDrop.hidden = where !== 'files';
    el.filesDrop.classList.toggle('is-over', where === 'files');
    el.filesDrop.textContent = `Drop files to add them to ${shownPath(files.dir)}`;
    el.drop.hidden = where !== 'books';
    el.drop.classList.toggle('is-over', where === 'books' && overDevice);
  }
  function endDragBand() {
    dragDepth = 0;
    el.drop.hidden = true;
    el.drop.classList.remove('is-over');
    el.filesDrop.hidden = true;
    el.filesDrop.classList.remove('is-over');
  }
  document.addEventListener('dragenter', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (!dragDepth++ && narrow && tab === 'console') setTab('device', false);
    showBand(dropTarget(e), $('pane-device').contains(e.target));
  });
  document.addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    showBand(dropTarget(e), $('pane-device').contains(e.target));
  });
  document.addEventListener('dragleave', e => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) endDragBand();
  });
  document.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const where = dropTarget(e);
    endDragBand();
    if (where === 'files') uploadFiles(e.dataTransfer.files, files.dir);
    else addBooks(e.dataTransfer.files);
  });

  // ---- the card: Eject Card / Insert Card --------------------------------------------
  //
  // Out: the last save finishes, then /sd is made empty for the firmware
  // (IDBFS: unmounted, leaving the bare mount point; memory card: moved aside
  // to /.sd-ejected and an empty /sd made), and the firmware is told
  // (_leaf_card_set(0)): it reacts on its next tick as the device does. No
  // saves while it is out. In: the reverse, and saves resume. A reload always
  // starts with the card in.

  function cardSupported() {
    const M = mod || overrides;
    return !!M && typeof M._leaf_card_set === 'function';
  }

  function renderCardWords() {
    const label = cardIn ? 'Eject Card' : 'Insert Card';
    const usable = ready && !failed && !resetting && !cardBusy && cardSupported() && storage !== 'gone';
    for (const b of el.cardWords) {
      setWord(b, label);
      b.disabled = !usable;
      b.title = ready && !cardSupported() ? 'This build cannot take the card out' : '';
    }
    el.filesUpload.disabled = !ready || !cardIn || cardBusy;
    el.filesNewFolder.disabled = !ready || !cardIn || cardBusy;
    queueToolbar();
    queueHeads();
  }

  async function ejectCard() {
    if (!cardIn || cardBusy || !ready || !cardSupported()) return;
    cardBusy = true;
    renderCardWords();
    clearInterval(saveTimer);
    saveTimer = 0;
    await persist();                   // everything so far, after any save already running
    ejecting = true;                   // nothing saves from here on
    await savesIdle();                 // a follow-up that started meanwhile finishes too
    const FS = mod.FS;
    try {
      if (cardMode === 'idbfs') {
        FS.unmount(SD);
      } else {
        FS.rename(SD, EJECTED);
        FS.mkdir(SD);
      }
    } catch (e) {
      note('card: could not eject: ' + (e.message || e), true);
      ejecting = false;
      cardBusy = false;
      startSaving();
      renderCardWords();
      showFilesError('The card could not be taken out — the console has the details');
      return;
    }
    cardIn = false;
    cardBusy = false;
    callC('_leaf_card_set', 0);
    note('card: out');
    renderCardWords();
    renderStorage();
    refreshFiles();
    if (sheet === el.extras) checkGroups();
  }

  async function insertCard() {
    if (cardIn || cardBusy || !ready) return;
    cardBusy = true;
    renderCardWords();
    const FS = mod.FS;
    try {
      if (cardMode === 'idbfs') {
        FS.mount(mod.IDBFS, {}, SD);
        const err = await syncIn(FS);
        if (err) {
          try { FS.unmount(SD); } catch (e) { /* not mounted */ }
          throw err;
        }
      } else {
        removeTree(FS, SD);            // anything written to the empty slot is not on the card
        FS.rename(EJECTED, SD);
      }
    } catch (e) {
      note('card: could not insert: ' + (e.message || e), true);
      cardBusy = false;
      renderCardWords();
      showFilesError('The card could not be read — reload the page to start with it in');
      return;
    }
    cardIn = true;
    ejecting = false;
    cardBusy = false;
    callC('_leaf_card_set', 1);
    note('card: in');
    startSaving();
    renderCardWords();
    renderStorage();
    refreshFiles();
    if (sheet === el.extras) checkGroups();
  }

  function toggleCard() {
    if (cardIn) ejectCard(); else insertCard();
  }
  for (const b of el.cardWords) b.addEventListener('click', toggleCard);

  // After any change the page makes on the card: the firmware rescans, the
  // card is saved, the list is redrawn.
  function cardChanged() {
    callC('_leaf_storage_changed');
    persist();
    refreshFiles(true);
  }

  // ---- the Files pane: the card as a list of rows ----------------------------------------

  const files = {
    dir: SD,                   // the folder shown
    edit: null,                // { path } while a row is renamed or asks to delete
    showHidden: lsGet(LS_HIDDEN) === '1',
    dirty: false,              // something changed while the list could not be redrawn
  };

  const ICONS = {
    download: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
    rename: '<path d="m4 20 1-4.5L15.5 5 19 8.5 8.5 19z"/>',
    delete: '<path d="m6 6 12 12"/><path d="M18 6 6 18"/>',
  };

  function icon(name) {
    return `<svg class="pt-icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  }

  // Sizes in binary units, written KB / MB / GB as the device's own screens do.
  function fmtBytes(n) {
    const units = ['B', 'KB', 'MB', 'GB'];
    let v = n;
    let u = 0;
    while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
    if (u === 0) return `${n} B`;
    return `${Number.isInteger(v) ? v : v.toFixed(1)} ${units[u]}`;
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    const now = new Date();
    const p = n => String(n).padStart(2, '0');
    if (d.toDateString() === now.toDateString()) return `${p(d.getHours())}:${p(d.getMinutes())}`;
    if (d.getFullYear() === now.getFullYear()) return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function fullDate(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  const mtimeOf = st => (st.mtime instanceof Date ? st.mtime.getTime() : Number(st.mtime) || 0);
  const joinPath = (dir, name) => (dir === '/' ? '' : dir) + '/' + name;
  const baseName = p => p.slice(p.lastIndexOf('/') + 1);
  const shownPath = p => p.replace(/^\/sd/, '/sd');

  function listDir(FS, dir) {
    const out = [];
    for (const name of FS.readdir(dir)) {
      if (name === '.' || name === '..') continue;
      const path = joinPath(dir, name);
      const st = fsStat(FS, path);
      if (!st) continue;
      out.push({ name, path, dir: FS.isDir(st.mode), size: st.size || 0, mtime: mtimeOf(st) });
    }
    // Folders first, then A-Z (numbers in order, case not counted).
    out.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' })));
    return out;
  }

  function walk(FS, dir, fn) {
    for (const ent of listDir(FS, dir)) {
      if (ent.dir) walk(FS, ent.path, fn);
      fn(ent);
    }
  }

  function removeTree(FS, path) {
    const st = fsStat(FS, path);
    if (!st) return;
    if (!FS.isDir(st.mode)) { FS.unlink(path); return; }
    walk(FS, path, ent => { if (ent.dir) FS.rmdir(ent.path); else FS.unlink(ent.path); });
    FS.rmdir(path);
  }

  function showFilesError(text) {
    el.filesErrorText.textContent = text;
    el.filesError.hidden = !text;
  }
  el.filesErrorDismiss.addEventListener('click', () => showFilesError(''));

  // Redraw the list when it can be seen and nobody is typing in it; otherwise
  // remember to, for when it can.
  function refreshFiles(force) {
    if (!filesVisible() || files.edit) {
      files.dirty = true;
      return;
    }
    files.dirty = false;
    renderFiles(force);
  }

  function renderCrumbs() {
    const nav = el.crumbs;
    nav.textContent = '';
    if (!cardIn || !ready) return;
    const parts = files.dir.split('/').filter(Boolean);           // ['sd', 'Books', ...]
    parts.forEach((part, i) => {
      const path = '/' + parts.slice(0, i + 1).join('/');
      if (i) {
        const sep = document.createElement('span');
        sep.className = 'pt-path__sep';
        sep.textContent = '/';
        sep.setAttribute('aria-hidden', 'true');
        nav.appendChild(sep);
      }
      if (i === parts.length - 1) {
        const cur = document.createElement('span');
        cur.className = 'pt-path__cur';
        cur.textContent = part;
        cur.setAttribute('aria-current', 'location');
        nav.appendChild(cur);
      } else {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pt-link';
        setWord(b, part);
        b.title = `Open ${path}`;
        b.addEventListener('click', () => openDir(path, true));
        nav.appendChild(b);
      }
    });
    nav.scrollLeft = nav.scrollWidth;                // show the end of a long path
  }

  function setEmpty(text, word, action) {
    el.filesEmpty.textContent = text;
    if (word) {
      el.filesEmpty.append(' ');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pt-link';
      setWord(b, word);
      b.addEventListener('click', action);
      el.filesEmpty.appendChild(b);
    }
    el.filesEmpty.hidden = !text;
  }

  // Redrawn only when something shown changed: it is listed again after
  // every save, and a redraw under a pressed button would lose the click.
  let filesSig = '';
  function renderFiles(force) {
    const FS = mod && mod.FS;
    let entries = null;
    let count = 0;
    let bytes = 0;
    if (ready && FS && cardIn) {
      if (!fsIsDir(FS, files.dir)) files.dir = SD;     // the folder went away
      entries = listDir(FS, files.dir);
      if (!files.showHidden) entries = entries.filter(e => !e.name.startsWith('.'));
      walk(FS, SD, ent => { if (!ent.dir) { count++; bytes += ent.size; } });
    }
    const sig = JSON.stringify([ready, cardIn, files.dir, files.showHidden, count, bytes,
      entries && entries.map(e => [e.name, e.dir, e.size, e.mtime])]);
    if (!force && sig === filesSig) return;
    filesSig = sig;

    const list = el.filesList;
    const focused = list.contains(document.activeElement) && document.activeElement.closest('li');
    const keep = focused && focused.dataset.name;
    list.textContent = '';
    el.filesFoot.textContent = '';
    renderCrumbs();
    if (!ready || !FS) { setEmpty('The card is loading.'); return; }
    if (!cardIn) { setEmpty('No card.', 'Insert Card', () => insertCard()); return; }
    if (files.dir !== SD) list.appendChild(upRow());
    for (const ent of entries) list.appendChild(fileRow(ent));
    if (entries.length) setEmpty('');
    else setEmpty('This folder is empty.', 'Upload', () => el.filesInput.click());
    // The footer counts the whole card, hidden files included.
    el.filesFoot.textContent = `${count.toLocaleString('en-US')} ${count === 1 ? 'file' : 'files'} · ${fmtBytes(bytes)} used of ${fmtBytes(CARD_BYTES)}`;
    if (keep) focusRow(keep);
  }

  function upRow() {
    const li = document.createElement('li');
    li.className = 'is-dir lo-up';
    li.dataset.name = '..';
    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'pt-files__name';
    name.textContent = '../';
    const parent = files.dir.slice(0, files.dir.lastIndexOf('/')) || SD;
    name.title = `Up to ${shownPath(parent)}`;
    name.setAttribute('aria-label', `Up to ${shownPath(parent)}`);
    name.addEventListener('click', () => openDir(parent, true));
    li.appendChild(name);
    return li;
  }

  function actButton(kind, label, fn) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pt-files__act';
    b.setAttribute('aria-label', label);
    b.title = label;
    b.innerHTML = icon(kind);
    b.addEventListener('click', fn);
    return b;
  }

  function fileRow(ent) {
    const li = document.createElement('li');
    li.dataset.name = ent.name;
    if (ent.dir) li.classList.add('is-dir');
    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'pt-files__name';
    name.textContent = ent.dir ? ent.name + '/' : ent.name;
    name.title = ent.dir ? `${shownPath(ent.path)}/ · open` : `${shownPath(ent.path)} (double-click to rename)`;
    if (ent.dir) name.addEventListener('click', () => openDir(ent.path, true));
    name.addEventListener('dblclick', e => { e.preventDefault(); if (!ent.dir) startRename(li, ent); });
    const size = document.createElement('span');
    size.className = 'pt-files__size';
    size.textContent = ent.dir ? '' : fmtBytes(ent.size);
    const date = document.createElement('span');
    date.className = 'lo-date';
    date.textContent = fmtDate(ent.mtime);
    date.title = fullDate(ent.mtime);
    li.append(name, size, date);
    if (!ent.dir) li.appendChild(actButton('download', `Download ${ent.name}`, () => downloadFile(ent)));
    li.appendChild(actButton('rename', `Rename ${ent.name}`, () => startRename(li, ent)));
    li.appendChild(actButton('delete', ent.dir ? `Delete folder ${ent.name}` : `Delete ${ent.name}`, () => askDelete(li, ent)));
    return li;
  }

  function openDir(path, focusFirst) {
    if (!cardIn) return;
    files.dir = path;
    files.edit = null;
    showFilesError('');
    renderFiles(true);
    if (focusFirst) {
      const first = el.filesList.querySelector('.pt-files__name');
      if (first) first.focus();
    }
  }

  function endEdit() {
    files.edit = null;
    refreshFiles(true);
  }

  // A name a file or folder can take here; an error sentence if not.
  function nameProblem(name, dir, except) {
    if (!name) return 'A name cannot be empty — type one, or press Escape';
    if (/[/\\]/.test(name)) return 'A name cannot hold / or \\ — choose another';
    if (name.startsWith('.')) return 'A name starting with . is hidden on the device — choose another';
    if (name.length > 255) return 'That name is longer than 255 characters — shorten it';
    if (name !== except && fsStat(mod.FS, joinPath(dir, name))) return `${name} already exists here — choose another name`;
    return '';
  }

  function rowNote(li, text) {
    const old = li.nextElementSibling;
    if (old && old.classList.contains('lo-row-note')) old.remove();
    if (!text) return;
    const n = document.createElement('li');
    n.className = 'lo-row-note';
    n.innerHTML = '<p class="pt-error pt-caption" role="alert"><span><span class="pt-error__lead">Error — </span><span></span></span></p>';
    n.querySelector('span span:last-child').textContent = text;
    li.after(n);
  }

  // Rename in place: a field takes the name's place; Enter keeps, Escape
  // (or leaving the field) cancels.
  function startRename(li, ent) {
    if (files.edit || !cardIn) return;
    files.edit = { path: ent.path };
    li.classList.add('is-editing');
    const nameBtn = li.querySelector('.pt-files__name');
    const input = document.createElement('input');
    input.value = ent.name;
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', `New name for ${ent.name}`);
    nameBtn.replaceWith(input);
    input.focus();
    const dot = ent.dir ? -1 : ent.name.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : ent.name.length);
    let done = false;
    const finish = keep => {
      if (done) return;
      if (keep) {
        const nn = input.value.trim();
        if (nn !== ent.name) {
          const problem = nameProblem(nn, files.dir, ent.name);
          if (problem) { rowNote(li, problem); input.focus(); return; }
          try {
            mod.FS.rename(ent.path, joinPath(files.dir, nn));
          } catch (e) {
            rowNote(li, `${ent.name} could not be renamed — the console has the details`);
            note('files: rename: ' + (e.message || e), true);
            return;
          }
          done = true;
          files.edit = null;
          cardChanged();
          focusRow(nn);
          return;
        }
      }
      done = true;
      endEdit();
      focusRow(ent.name);
    };
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', () => setTimeout(() => finish(false), 0));
  }

  function focusRow(name) {
    const b = el.filesList.querySelector(`li[data-name="${CSS.escape(name)}"] .pt-files__name`);
    if (b) b.focus();
  }

  // Delete, confirmed in place: the row asks, naming what goes.
  function askDelete(li, ent) {
    if (files.edit || !cardIn) return;
    files.edit = { path: ent.path };
    let items = 0;
    if (ent.dir) walk(mod.FS, ent.path, () => { items++; });
    const q = !ent.dir ? `Delete ${ent.name}?`
      : items ? `Delete ${ent.name}/ and the ${items} ${items === 1 ? 'item' : 'items'} in it?`
        : `Delete the empty folder ${ent.name}/?`;
    const row = document.createElement('li');
    row.className = 'lo-confirm-row';
    row.dataset.name = ent.name;
    const text = document.createElement('span');
    text.className = 'lo-confirm-text';
    text.id = 'lo-confirm-q';
    text.textContent = q;
    const yes = document.createElement('button');
    yes.type = 'button';
    yes.className = 'pt-link';
    setWord(yes, 'Delete');
    yes.setAttribute('aria-describedby', 'lo-confirm-q');
    const no = document.createElement('button');
    no.type = 'button';
    no.className = 'pt-link pt-link--quiet';
    setWord(no, 'Cancel');
    row.append(text, yes, no);
    li.replaceWith(row);
    yes.focus();
    const cancel = () => { endEdit(); focusRow(ent.name); };
    no.addEventListener('click', cancel);
    row.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
    });
    yes.addEventListener('click', () => {
      const next = row.nextElementSibling && row.nextElementSibling.dataset.name;
      try {
        removeTree(mod.FS, ent.path);
        note(`files: deleted ${shownPath(ent.path)}${ent.dir ? '/ (' + items + ' items)' : ''}`);
      } catch (e) {
        note('files: delete: ' + (e.message || e), true);
        showFilesError(`${ent.name} could not be deleted — the console has the details`);
      }
      files.edit = null;
      cardChanged();
      if (next) focusRow(next);
      else { const last = el.filesList.querySelector('li:last-child .pt-files__name'); if (last) last.focus(); }
    });
  }

  function downloadFile(ent) {
    try {
      const blob = new Blob([mod.FS.readFile(ent.path)], { type: 'application/octet-stream' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = ent.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) {
      showFilesError(`${ent.name} could not be read — the console has the details`);
      note('files: download: ' + (e.message || e), true);
    }
  }

  // New Folder: made at once with a free name, then renamed in place.
  el.filesNewFolder.addEventListener('click', () => {
    if (!cardIn || !ready) return;
    const FS = mod.FS;
    let name = 'New Folder';
    for (let i = 2; fsStat(FS, joinPath(files.dir, name)); i++) name = `New Folder ${i}`;
    try {
      FS.mkdir(joinPath(files.dir, name));
    } catch (e) {
      showFilesError('The folder could not be made — the console has the details');
      note('files: new folder: ' + (e.message || e), true);
      return;
    }
    cardChanged();
    const li = el.filesList.querySelector(`li[data-name="${CSS.escape(name)}"]`);
    if (li) startRename(li, { name, path: joinPath(files.dir, name), dir: true });
  });

  // Upload into the folder shown (the file input, or files dropped on the pane).
  async function uploadFiles(list, dir) {
    const all = Array.from(list || []);
    if (!all.length) return;
    if (!ready || !mod) { showFilesError('The firmware is still starting — upload again in a moment'); return; }
    if (!cardIn) { showFilesError('No card — insert the card to upload'); return; }
    const FS = mod.FS;
    const refused = [];
    let added = 0;
    for (const f of all) {
      if (/[/\\]/.test(f.name) || f.name.startsWith('.')) { refused.push(`${f.name} (a name starting with . or holding /)`); continue; }
      if (f.size > UPLOAD_MAX) { refused.push(`${f.name} (over 64 MB)`); continue; }
      try {
        const data = new Uint8Array(await f.arrayBuffer());
        if (!cardIn) { refused.push(`${f.name} (the card was taken out)`); continue; }
        FS.writeFile(joinPath(dir, f.name), data);
        added++;
        note(`files: uploaded ${shownPath(joinPath(dir, f.name))} (${data.length} bytes)`);
      } catch (e) {
        refused.push(`${f.name} (could not be written)`);
        note(`files: ${f.name}: ${e.message || e}`, true);
      }
    }
    showFilesError(refused.length ? `Not added: ${refused.join(', ')} — rename or shrink them and upload again` : '');
    if (added) cardChanged();
  }

  el.filesUpload.addEventListener('click', () => el.filesInput.click());
  el.filesInput.addEventListener('change', () => {
    const list = Array.from(el.filesInput.files || []);
    el.filesInput.value = '';
    uploadFiles(list, files.dir);
  });

  // Keys in the list: arrows and Home/End move between rows, Enter opens a
  // folder (the button does), F2 renames, Delete asks, Backspace goes up.
  el.filesList.addEventListener('keydown', e => {
    if (files.edit || e.target.tagName !== 'BUTTON' || !e.target.classList.contains('pt-files__name')) return;
    const names = Array.from(el.filesList.querySelectorAll('.pt-files__name'));
    const i = names.indexOf(e.target);
    const li = e.target.closest('li');
    let j = -1;
    if (e.key === 'ArrowDown') j = Math.min(names.length - 1, i + 1);
    else if (e.key === 'ArrowUp') j = Math.max(0, i - 1);
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = names.length - 1;
    else if (e.key === 'Backspace' && files.dir !== SD) {
      e.preventDefault();
      openDir(files.dir.slice(0, files.dir.lastIndexOf('/')) || SD, true);
      return;
    } else if ((e.key === 'F2' || e.key === 'Delete') && li && li.dataset.name !== '..') {
      e.preventDefault();
      const ent = listDir(mod.FS, files.dir).find(x => x.name === li.dataset.name);
      if (ent) (e.key === 'F2' ? startRename : askDelete)(li, ent);
      return;
    } else return;
    e.preventDefault();
    names[j].focus();
  });

  // The head's words that do not fit go into its More, which always holds
  // Hidden Files and Fonts and Languages too.
  headMenu({
    head: el.filesHead, more: el.filesMore, menu: el.filesMenu, always: true,
    words: [el.filesEject, el.filesNewFolder, el.filesUpload],
    extra: () => [
      { label: 'Hidden Files', check: files.showHidden, act: toggleHidden },
      { label: 'Fonts and Languages', act: () => openExtras(el.filesMore) },
    ],
  });

  function toggleHidden() {
    files.showHidden = !files.showHidden;
    if (files.showHidden) lsSet(LS_HIDDEN, '1'); else lsDel(LS_HIDDEN);
    refreshFiles(true);
  }

  // ---- Fonts and Languages: extras from the site ------------------------------------
  //
  // The site may publish sd-extras/index.json next to the page: groups of
  // files (fonts, language packs), each to be copied to /sd/<path>. Install
  // downloads a group's files from the same folder, checks each against its
  // SHA-256, and writes it; Remove deletes exactly those files.

  let extras = null;                 // the index; false: not part of this build
  let extrasError = '';
  const extraState = new Map();      // group id -> { state, error, busy, index, bytes }
  const hashCache = new Map();       // path -> { size, mtime, hex } of files on the card
  const SAFE_PATH = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*\/)*[A-Za-z0-9_][A-Za-z0-9._-]*$/;
  const subtle = window.crypto && window.crypto.subtle;

  function parseIndex(j) {
    if (!j || j.schema !== 1 || !Array.isArray(j.groups)) throw new Error('not a schema 1 list');
    const groups = [];
    for (const g of j.groups) {
      if (!g || typeof g.id !== 'string' || typeof g.name !== 'string' || !Array.isArray(g.files)) continue;
      const list = g.files.filter(f => f && typeof f.path === 'string' && SAFE_PATH.test(f.path) &&
        Number.isFinite(f.size) && f.size >= 0 && /^[0-9a-f]{64}$/i.test(f.sha256 || ''));
      if (list.length !== g.files.length) note(`extras: ${g.id}: ${g.files.length - list.length} entries skipped`, true);
      if (!list.length) continue;
      groups.push({ id: g.id, name: g.name, note: typeof g.note === 'string' ? g.note : '',
        files: list.map(f => ({ path: f.path, size: f.size, sha256: f.sha256.toLowerCase() })) });
    }
    return { version: typeof j.version === 'string' ? j.version : '', groups };
  }

  async function loadExtras() {
    if (extras) return;
    extrasError = '';
    try {
      const r = await fetch(EXTRAS_DIR + 'index.json', { cache: 'no-cache' });
      if (r.status === 404) { extras = false; return; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      extras = parseIndex(await r.json());
    } catch (e) {
      extras = null;
      extrasError = `The list could not be read (${e.message || e}) — close this and try again`;
      note('extras: ' + (e.message || e), true);
    }
  }

  async function sha256Hex(data) {
    const d = new Uint8Array(await subtle.digest('SHA-256', data));
    return Array.from(d, b => b.toString(16).padStart(2, '0')).join('');
  }

  // Installed (every file there and matching), Update (some there, not all
  // matching), Install (none there). Hashes of unchanged files are kept.
  async function groupState(g) {
    if (!cardIn || !ready) return 'nocard';
    const FS = mod.FS;
    let present = 0;
    let same = 0;
    for (const f of g.files) {
      const path = `${SD}/${f.path}`;
      const st = fsStat(FS, path);
      if (!st || !FS.isFile(st.mode)) continue;
      present++;
      if (st.size !== f.size) continue;
      if (!subtle) { same++; continue; }                 // no WebCrypto here: sizes only
      const mt = mtimeOf(st);
      let c = hashCache.get(path);
      if (!c || c.size !== st.size || c.mtime !== mt) {
        c = { size: st.size, mtime: mt, hex: await sha256Hex(FS.readFile(path)) };
        hashCache.set(path, c);
      }
      if (c.hex === f.sha256) same++;
    }
    return present === 0 ? 'install' : same === g.files.length ? 'installed' : 'update';
  }

  const groupBytes = g => g.files.reduce((n, f) => n + f.size, 0);

  function stateOf(g) {
    if (!extraState.has(g.id)) extraState.set(g.id, { state: 'checking', error: '', busy: false, index: 0, bytes: 0 });
    return extraState.get(g.id);
  }

  async function checkGroups() {
    if (!extras) return;
    for (const g of extras.groups) {
      const s = stateOf(g);
      if (s.busy) continue;
      s.state = await groupState(g);
    }
    renderExtras();
  }

  function word(label, aria, fn, quiet) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = quiet ? 'pt-link pt-link--quiet' : 'pt-link';
    setWord(b, label);
    if (aria) b.setAttribute('aria-label', aria);
    b.addEventListener('click', fn);
    return b;
  }

  function renderExtras() {
    const list = el.extrasList;
    const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.group : null;
    const focusedLabel = focusedId ? document.activeElement.textContent : '';
    list.textContent = '';
    if (extras === false) {
      el.extrasStatus.textContent = 'Fonts and languages are not part of this build.';
      return;
    }
    if (!extras) {
      el.extrasStatus.textContent = extrasError ? '' : 'Loading the list';
      if (extrasError) {
        const p = document.createElement('li');
        p.innerHTML = '<p class="pt-error pt-caption" role="alert"><span><span class="pt-error__lead">Error — </span><span></span></span></p>';
        p.querySelector('span span:last-child').textContent = extrasError;
        list.appendChild(p);
      }
      return;
    }
    el.extrasStatus.textContent = extras.groups.length ? '' : 'Fonts and languages are not part of this build.';
    const anyBusy = extras.groups.some(g => stateOf(g).busy);
    for (const g of extras.groups) {
      const s = stateOf(g);
      const li = document.createElement('li');
      const head = document.createElement('div');
      head.className = 'pt-catalog__head pt-caption';
      const h = document.createElement('h3');
      h.className = 'pt-catalog__name';
      h.textContent = g.name;
      const words = document.createElement('span');
      words.className = 'lo-extra-words';
      const sep = () => { const x = document.createElement('span'); x.className = 'pt-sep'; x.textContent = '·'; x.setAttribute('aria-hidden', 'true'); return x; };
      if (s.busy) {
        // the status words show under the meta
      } else if (s.state === 'checking') {
        words.innerHTML = '<span class="pt-quiet">Checking</span>';
      } else if (s.state === 'installed') {
        const st = document.createElement('span');
        st.className = 'pt-quiet';
        st.textContent = 'Installed';
        words.append(st, ' ', sep(), ' ', word('Remove', `Remove ${g.name}`, () => removeGroup(g)));
      } else if (s.state === 'update') {
        words.append(word('Update', `Update ${g.name}`, () => installGroup(g)), ' ', sep(), ' ', word('Remove', `Remove ${g.name}`, () => removeGroup(g)));
      } else {
        words.append(word('Install', `Install ${g.name}`, () => installGroup(g)));
      }
      for (const b of words.querySelectorAll('button')) {
        b.dataset.group = g.id;
        if (anyBusy) b.disabled = true;
      }
      head.append(h, words);
      const meta = document.createElement('p');
      meta.className = 'pt-catalog__meta pt-tnum';
      meta.textContent = `${g.files.length} ${g.files.length === 1 ? 'file' : 'files'} · ${fmtBytes(groupBytes(g))}${s.state === 'installed' && !s.busy ? ' · on the card' : ''}`;
      li.append(head, meta);
      if (g.note) {
        const p = document.createElement('p');
        p.textContent = g.note;
        li.appendChild(p);
      }
      const items = document.createElement('p');
      items.className = 'pt-catalog__items';
      items.textContent = g.files.map(f => baseName(f.path)).join('  ');
      li.appendChild(items);
      if (s.busy) {
        const box = document.createElement('div');
        box.className = 'pt-status lo-extra-status';
        const wds = document.createElement('span');
        wds.className = 'pt-tnum';
        wds.textContent = `Installing · ${s.index}/${g.files.length} · ${fmtBytes(s.bytes)}`;
        const bar = document.createElement('div');
        bar.className = 'pt-progress';
        bar.setAttribute('role', 'progressbar');
        bar.setAttribute('aria-label', `Installing ${g.name}`);
        bar.setAttribute('aria-valuemin', '0');
        bar.setAttribute('aria-valuemax', '100');
        const pct = groupBytes(g) ? Math.min(100, s.bytes / groupBytes(g) * 100) : 0;
        bar.setAttribute('aria-valuenow', String(Math.round(pct)));
        bar.innerHTML = `<div class="pt-progress__fill" style="width:${pct.toFixed(1)}%"></div>`;
        box.append(wds, bar);
        li.appendChild(box);
      }
      if (s.error) {
        const p = document.createElement('p');
        p.className = 'pt-error pt-caption';
        p.setAttribute('role', 'alert');
        p.innerHTML = '<span><span class="pt-error__lead">Error — </span><span></span></span>';
        p.querySelector('span span:last-child').textContent = s.error;
        if (!cardIn) p.append(' ', word('Insert Card', '', () => insertCard()));
        li.appendChild(p);
      }
      list.appendChild(li);
    }
    if (focusedId) {
      const again = Array.from(list.querySelectorAll(`button[data-group="${CSS.escape(focusedId)}"]`));
      const b = again.find(x => x.textContent === focusedLabel) || again[0];
      if (b && !b.disabled) b.focus();
    }
  }

  // Read a response body, counting bytes as they come.
  async function readBody(res, onBytes) {
    if (!res.body || !res.body.getReader) {
      const buf = new Uint8Array(await res.arrayBuffer());
      onBytes(buf.length);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      n += value.length;
      onBytes(n);
    }
    const out = new Uint8Array(n);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }

  async function installGroup(g) {
    const s = stateOf(g);
    if (s.busy) return;
    if (!cardIn || !ready) {
      s.error = 'The card is out — insert it to install';
      renderExtras();
      return;
    }
    s.busy = true;
    s.error = '';
    s.index = 0;
    s.bytes = 0;
    renderExtras();
    const FS = mod.FS;
    let wrote = 0;
    let base = 0;
    try {
      for (let i = 0; i < g.files.length; i++) {
        const f = g.files[i];
        s.index = i + 1;
        renderExtras();
        let res;
        try {
          res = await fetch(EXTRAS_DIR + f.path, { cache: 'no-cache' });
        } catch (e) {
          throw new Error(`${f.path} could not be downloaded — check the connection and try again`);
        }
        if (!res.ok) throw new Error(`${f.path} could not be downloaded (HTTP ${res.status}) — try again later`);
        const data = await readBody(res, n => { s.bytes = base + n; renderExtrasProgress(g); });
        if (data.length !== f.size) throw new Error(`${f.path} has ${data.length} bytes where the list says ${f.size} — try again later`);
        if (subtle) {
          if (await sha256Hex(data) !== f.sha256) throw new Error(`${f.path} does not match its checksum — try again later`);
        } else if (i === 0) {
          note('extras: this page is not a secure context, so files are checked by size only', true);
        }
        if (!cardIn) throw new Error('The card was taken out — insert it and install again');
        const path = `${SD}/${f.path}`;
        let dir = SD;
        for (const part of f.path.split('/').slice(0, -1)) {
          dir += '/' + part;
          if (!ensureDir(FS, dir)) throw new Error(`${dir} is a file on the card — delete it in Files and try again`);
        }
        FS.writeFile(path, data);
        wrote++;
        base += data.length;
        s.bytes = base;
      }
      note(`extras: installed ${g.id} (${g.files.length} files, ${fmtBytes(base)})`);
    } catch (e) {
      s.error = e.message || String(e);
      log(`Error — Could not install ${g.name}: ${s.error}`, 'err');
    }
    s.busy = false;
    if (wrote) cardChanged();
    s.state = await groupState(g);
    renderExtras();
  }

  // During a download only the words and the hairline change.
  const renderExtrasProgress = rafOnce(() => renderExtras());

  async function removeGroup(g) {
    const s = stateOf(g);
    if (s.busy) return;
    if (!cardIn || !ready) {
      s.error = 'The card is out — insert it to remove files';
      renderExtras();
      return;
    }
    s.error = '';
    let removed = 0;
    for (const f of g.files) {
      const path = `${SD}/${f.path}`;
      if (!fsStat(mod.FS, path)) continue;
      try { mod.FS.unlink(path); removed++; hashCache.delete(path); } catch (e) { note(`extras: ${f.path}: ${e.message || e}`, true); }
    }
    note(`extras: removed ${g.id} (${removed} files)`);
    if (removed) cardChanged();
    s.state = await groupState(g);
    renderExtras();
  }

  async function openExtras(opener) {
    openSheet(el.extras, opener);
    renderExtras();
    await loadExtras();
    renderExtras();
    await checkGroups();
  }
  el.settingsExtras.addEventListener('click', () => openExtras(sheetOpener || el.openSettings));

  // ---- the status LED --------------------------------------------------------------
  //
  // leafLed(r, g, b): each channel on (1) or off (0), as on the device (red
  // is an M5PM1 output, green and blue M5IOE1 outputs). The colours mix
  // additively; the CSS holds them.

  const LED_NAMES = ['off', 'blue', 'green', 'cyan', 'red', 'magenta', 'yellow', 'white'];   // index r*4 + g*2 + b

  function leafLed(r, g, b) {
    const name = LED_NAMES[(r ? 4 : 0) + (g ? 2 : 0) + (b ? 1 : 0)];
    el.led.dataset.color = name;
    el.led.setAttribute('aria-label', `Status LED: ${name}`);
    el.led.title = `Status LED: ${name}`;
  }

  // ---- the buzzer ------------------------------------------------------------------
  //
  // A passive buzzer: a square wave at the frequency, quiet. A new tone
  // replaces the one playing; 0 Hz is silence for its length. Browsers start
  // audio only after a gesture, so the AudioContext is made (or resumed) on
  // the first pointer or key press on the page; tones before that are lost,
  // as a buzzer's are that nobody hears. Sound (on/off) mutes it.

  let audio = null;                  // the page's AudioContext, made on the first gesture
  let tone = null;                   // { osc, gain } while a tone plays
  let soundOn = lsGet(LS_SOUND) !== 'off';

  function audioContext() {
    if (!audio) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { audio = new AC(); } catch (e) { return null; }
    }
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    return audio;
  }
  // Capture phase: before any handler that might stop the event.
  const unlockAudio = () => { audioContext(); };
  document.addEventListener('pointerdown', unlockAudio, true);
  document.addEventListener('keydown', unlockAudio, true);

  function leafToneStop() {
    if (!tone) return;
    const t = tone;
    tone = null;
    try { t.osc.stop(); } catch (e) { /* already stopped */ }
    t.osc.disconnect();
    t.gain.disconnect();
  }

  function leafTone(hz, ms) {
    leafToneStop();
    hz = Number(hz) || 0;
    const dur = Math.max(0, Number(ms) || 0) / 1000;
    if (!soundOn || hz <= 0 || dur <= 0 || !audio || audio.state !== 'running') return;
    const ctxA = audio;
    const osc = ctxA.createOscillator();
    osc.type = 'square';
    osc.frequency.value = clamp(hz, 20, 20000);
    const gain = ctxA.createGain();
    // A 2 ms ramp at each end keeps the square wave from clicking.
    const t0 = ctxA.currentTime;
    const ramp = Math.min(0.002, dur / 4);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(TONE_GAIN, t0 + ramp);
    gain.gain.setValueAtTime(TONE_GAIN, t0 + dur - ramp);
    gain.gain.linearRampToValueAtTime(0, t0 + dur);
    osc.connect(gain);
    gain.connect(ctxA.destination);
    osc.start(t0);
    osc.stop(t0 + dur);
    const mine = { osc, gain };
    tone = mine;
    osc.onended = () => {
      if (tone === mine) tone = null;
      osc.disconnect();
      gain.disconnect();
    };
  }

  // Sound: one stored preference, shown by the toolbar word (on/off) and by
  // the words in Settings.
  function setSound(on) {
    soundOn = on;
    if (on) lsDel(LS_SOUND); else lsSet(LS_SOUND, 'off');
    if (!on) leafToneStop();
    renderSound();
  }
  function renderSound() {
    el.sound.setAttribute('aria-pressed', String(soundOn));
    for (const r of document.querySelectorAll('input[name="sound"]')) r.checked = (r.value === 'on') === soundOn;
    el.soundHint.textContent = soundOn
      ? 'The buzzer\'s tones play through this computer once you have tapped or typed on the page, as browsers require.'
      : 'The buzzer is silent.';
    queueToolbar();
  }
  el.sound.addEventListener('click', () => setSound(!soundOn));
  for (const r of document.querySelectorAll('input[name="sound"]')) {
    r.addEventListener('change', () => { if (r.checked) setSound(r.value === 'on'); });
  }
  renderSound();

  // ---- the microphone ----------------------------------------------------------------
  //
  // leafMicStart(rate) asks the browser for the microphone (only then: the
  // browser asks the user), takes mono audio through an AudioWorklet (or a
  // ScriptProcessor where there is none), resamples it to `rate` by linear
  // interpolation and keeps the last second as Int16 in a ring. read() hands
  // the oldest samples to the firmware and never waits; level() is the
  // loudness of the last ~50 ms on the firmware's own meter scale
  // (hal::sensor::micLevel: RMS with the mean taken out, -70 dBFS = 0,
  // -10 dBFS = 1000), so the hairline here and the device's bar agree.
  // Refused or missing: silent, and the Device head says so.

  const MIC_WORKLET = `
class LeafMic extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor('leaf-mic', LeafMic);
`;
  let micWorkletUrl = '';

  const mic = {
    state: 'off',              // 'off' | 'starting' | 'on' | 'blocked' | 'missing'
    gen: 0,                    // bumps on every start and stop: a late answer is dropped
    rate: 16000,
    stream: null, src: null, node: null, sink: null,
    ring: new Int16Array(16000), head: 0, count: 0,       // the last second
    recent: new Int16Array(800), recentAt: 0, recentN: 0, // the last ~50 ms, for level()
    pos: 0, prev: 0,           // resampler: where the next output falls, the last input sample
    raf: 0,
  };

  function micReset(rate) {
    mic.rate = rate;
    mic.ring = new Int16Array(rate);
    mic.head = 0;
    mic.count = 0;
    mic.recent = new Int16Array(Math.max(1, Math.round(rate * MIC_LEVEL_MS / 1000)));
    mic.recentAt = 0;
    mic.recentN = 0;
    mic.pos = 0;
    mic.prev = 0;
  }

  function micPush(v) {
    const s = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767);
    const cap = mic.ring.length;
    mic.ring[(mic.head + mic.count) % cap] = s;
    if (mic.count < cap) mic.count++;
    else mic.head = (mic.head + 1) % cap;                 // full: the oldest goes
    mic.recent[mic.recentAt] = s;
    mic.recentAt = (mic.recentAt + 1) % mic.recent.length;
    if (mic.recentN < mic.recent.length) mic.recentN++;
  }

  // Linear interpolation from the context's rate to mic.rate. mic.pos is
  // where the next output sample falls, in input samples from the start of
  // this block (it can be in [-1, 0): between the last block's end and this
  // one's start, where mic.prev is the left neighbour).
  function micInput(block, inRate) {
    const step = inRate / mic.rate;
    let p = mic.pos;
    const last = block.length - 1;
    while (p < last) {
      const i = Math.floor(p);
      const f = p - i;
      const a = i < 0 ? mic.prev : block[i];
      const b = block[i + 1];
      micPush(a + (b - a) * f);
      p += step;
    }
    mic.pos = p - block.length;
    mic.prev = block[last];
  }

  function leafMicLevel() {
    const n = mic.recentN;
    if (mic.state !== 'on' || !n) return 0;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += mic.recent[i];
    const mean = sum / n;
    let sq = 0;
    for (let i = 0; i < n; i++) { const d = mic.recent[i] - mean; sq += d * d; }
    const rms = Math.sqrt(sq / n);
    if (rms < 1) return 0;
    const db = 20 * Math.log10(rms / 32768);
    return clamp(Math.round((db - MIC_FLOOR_DB) * 1000 / (MIC_TOP_DB - MIC_FLOOR_DB)), 0, 1000);
  }

  // Copy up to `max` samples, oldest first, to the firmware's buffer at byte
  // offset ptr; they leave the ring. The heap view is taken now: memory
  // growth replaces it.
  function leafMicRead(ptr, max) {
    const n = Math.min(Math.max(0, max | 0), mic.count);
    if (!n) return 0;
    const M = mod || overrides;
    const h16 = M && (M.HEAP16 || (M.HEAPU8 && new Int16Array(M.HEAPU8.buffer)));
    if (!h16) return 0;
    const at = (ptr >>> 0) >>> 1;
    const cap = mic.ring.length;
    const first = Math.min(n, cap - mic.head);
    h16.set(mic.ring.subarray(mic.head, mic.head + first), at);
    if (n > first) h16.set(mic.ring.subarray(0, n - first), at + first);
    mic.head = (mic.head + n) % cap;
    mic.count -= n;
    return n;
  }

  function micTeardown() {
    if (mic.node) {
      try { mic.node.disconnect(); } catch (e) { /* gone */ }
      if (mic.node.port) mic.node.port.onmessage = null;
      mic.node.onaudioprocess = null;
    }
    for (const n of [mic.src, mic.sink]) { if (n) { try { n.disconnect(); } catch (e) { /* gone */ } } }
    if (mic.stream) for (const t of mic.stream.getTracks()) t.stop();
    mic.stream = mic.src = mic.node = mic.sink = null;
  }

  function leafMicStop() {
    mic.gen++;
    micTeardown();
    micReset(mic.rate);
    if (mic.state === 'on' || mic.state === 'starting') setMicState('off');
  }

  function leafMicStart(rate) {
    rate = clamp(Math.round(Number(rate) || 16000), 4000, 48000);
    if (mic.state === 'on' || mic.state === 'starting') {
      if (rate === mic.rate) return 1;
      leafMicStop();
    }
    const gen = ++mic.gen;
    micReset(rate);
    setMicState('starting');
    micOpen(gen).catch(e => {
      if (gen !== mic.gen) return;
      micTeardown();
      const name = e && e.name;
      const missing = name === 'NotFoundError' || name === 'OverconstrainedError';
      note(missing ? 'mic: no microphone was found; the firmware hears silence'
        : `mic: ${name === 'NotAllowedError' ? 'the browser was not allowed to use the microphone' : (e && e.message) || e}; the firmware hears silence`, true);
      setMicState(missing ? 'missing' : 'blocked');
    });
    return 1;
  }

  async function micOpen(gen) {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      const e = new Error('this page cannot reach a microphone (it needs https or localhost)');
      e.name = 'NotAllowedError';
      throw e;
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    if (gen !== mic.gen) { for (const t of stream.getTracks()) t.stop(); return; }
    const ac = audioContext();
    if (!ac) { for (const t of stream.getTracks()) t.stop(); throw new Error('this browser has no Web Audio'); }
    // Built in locals and handed to `mic` only after the last await: a stop
    // and a new start meanwhile own `mic` by then, and this start must drop
    // only what it made.
    const src = ac.createMediaStreamSource(stream);
    // A node is only run while something downstream pulls it: a silent gain
    // to the speakers does.
    const sink = ac.createGain();
    sink.gain.value = 0;
    sink.connect(ac.destination);
    const dropOwn = () => {
      for (const n of [src, sink]) { try { n.disconnect(); } catch (e) { /* gone */ } }
      for (const t of stream.getTracks()) t.stop();
    };
    let node = null;
    if (ac.audioWorklet && typeof AudioWorkletNode === 'function') {
      try {
        if (!micWorkletUrl) micWorkletUrl = URL.createObjectURL(new Blob([MIC_WORKLET], { type: 'text/javascript' }));
        await ac.audioWorklet.addModule(micWorkletUrl);
        if (gen !== mic.gen) { dropOwn(); return; }
        node = new AudioWorkletNode(ac, 'leaf-mic', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
        node.port.onmessage = e => { if (gen === mic.gen) micInput(e.data, ac.sampleRate); };
      } catch (e) {
        node = null;
        note('mic: no AudioWorklet here (' + (e.message || e) + '); using a ScriptProcessor');
      }
    }
    if (!node) {
      node = ac.createScriptProcessor(2048, 1, 1);
      node.onaudioprocess = e => { if (gen === mic.gen) micInput(e.inputBuffer.getChannelData(0), ac.sampleRate); };
    }
    mic.stream = stream;
    mic.src = src;
    mic.sink = sink;
    mic.node = node;
    src.connect(node);
    node.connect(sink);
    note(`mic: on, ${ac.sampleRate} Hz resampled to ${mic.rate} Hz`);
    setMicState('on');
  }

  const MIC_TITLES = {
    off: 'The firmware has not asked for the microphone',
    starting: 'Waiting for the browser to allow the microphone',
    on: 'The firmware is listening; the line under the word is its level',
    blocked: 'The browser did not allow the microphone. Allow it for this site (the icon in the address bar), then the firmware can use it the next time it asks',
    missing: 'No microphone was found on this computer',
  };
  const MIC_WORDS = { off: 'Mic off', starting: 'Mic off', on: 'Mic on', blocked: 'Mic blocked', missing: 'No mic' };

  function setMicState(st) {
    mic.state = st;
    el.mic.classList.toggle('is-on', st === 'on');
    el.micWord.textContent = MIC_WORDS[st];
    el.mic.title = MIC_TITLES[st];
    if (st === 'on' && !mic.raf) mic.raf = requestAnimationFrame(drawMicLevel);
  }

  // The level hairline under Mic on, redrawn each frame while it is on.
  function drawMicLevel() {
    mic.raf = 0;
    if (mic.state !== 'on') { el.micLevel.firstElementChild.style.width = '0%'; return; }
    el.micLevel.firstElementChild.style.width = `${leafMicLevel() / 10}%`;
    mic.raf = requestAnimationFrame(drawMicLevel);
  }

  // ---- motion: the IMU ---------------------------------------------------------------
  //
  // The firmware reads specific force (the reaction to gravity: it points
  // up) and turn rates, in screen axes: x to the right, y down the screen,
  // z out of the screen. Flat face up: (0, 0, +9.81); upright in portrait,
  // top edge up: (0, -9.81, 0). The "up" reaction moves toward a raised side.
  //
  // The pad: the dot is where a marble would roll, so dragging it toward a
  // side lowers that side. Its offset from the centre, per axis, is the tilt:
  // roll (right edge down) from x, pitch (bottom edge down, top up) from y,
  // up to 90 degrees at the edge. Turn rates come from how fast the dot moves
  // and fade out once it stops.

  const G = 9.81;
  const motion = {
    roll: 0, pitch: 0,                     // degrees
    a: [0, 0, G], gyro: [0, 0, 0],         // what the firmware gets now
    spin: [0, 0, 0],                       // turn rates from the pad, fading
    shakeUntil: 0, timer: 0,
    drag: null, lastMove: 0,
    device: false,                         // following the phone's own motion
    devicePending: null, deviceSent: 0, deviceTimer: 0,
    // iOS (every browser there is WebKit) reports accelerationIncludingGravity
    // with the opposite sign; iPadOS says it is a Mac with a touch screen.
    ios: /\b(iPhone|iPad|iPod)\b/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
  };

  function poseAccel() {
    const r = motion.roll * Math.PI / 180;
    const p = motion.pitch * Math.PI / 180;
    return [-G * Math.sin(r) * Math.cos(p), -G * Math.sin(p), G * Math.cos(p) * Math.cos(r)];
  }

  const PAD_R = 74;            // dot travel from the centre to the edge, px (160 - dot) / 2

  function renderMotion() {
    el.padDot.style.setProperty('--dx', `${(motion.roll / 90 * PAD_R).toFixed(1)}px`);
    el.padDot.style.setProperty('--dy', `${(motion.pitch / 90 * PAD_R).toFixed(1)}px`);
    const f = (v, d) => (Math.abs(v) < 0.005 ? 0 : v).toFixed(d).padStart(d === 2 ? 5 : 6);
    const a = motion.a;
    const g = motion.gyro;
    el.motionAcc.textContent = `x ${f(a[0], 2)}  y ${f(a[1], 2)}  z ${f(a[2], 2)} m/s²`;
    el.motionGyro.textContent = `gx ${f(g[0], 1)}  gy ${f(g[1], 1)}  gz ${f(g[2], 1)} °/s`;
  }

  // Send what the firmware should read now. Called on every change, and
  // every 50 ms while a shake or a fading turn rate runs.
  function sendImu() {
    const a = motion.a;
    const g = motion.gyro;
    callC('_leaf_imu_set', a[0], a[1], a[2], g[0], g[1], g[2]);
    renderMotion();
  }

  // Recompute from the pose, the shake and the fading turn rates.
  function stepMotion() {
    const now = performance.now();
    const base = poseAccel();
    if (now < motion.shakeUntil) {
      const r = n => (Math.random() * 2 - 1) * n;
      motion.a = [base[0] + r(SHAKE_ACCEL), base[1] + r(SHAKE_ACCEL), base[2]];
      motion.gyro = [motion.spin[0] + r(SHAKE_GYRO), motion.spin[1] + r(SHAKE_GYRO), motion.spin[2] + r(SHAKE_GYRO)];
    } else {
      motion.a = base;
      motion.gyro = motion.spin.slice();
    }
    sendImu();
    const fading = motion.spin.some(v => v !== 0);
    // Once the dot stops (held or let go), its turn rates fade to nothing.
    if (now - motion.lastMove > IMU_TICK_MS) {
      motion.spin = motion.spin.map(v => (Math.abs(v) < 0.5 ? 0 : v * 0.6));
    }
    if (now < motion.shakeUntil || fading) {
      if (!motion.timer) motion.timer = setInterval(stepMotion, IMU_TICK_MS);
    } else if (motion.timer) {
      clearInterval(motion.timer);
      motion.timer = 0;
      if (now >= motion.shakeUntil) { motion.a = poseAccel(); motion.gyro = [0, 0, 0]; sendImu(); }
    }
  }

  function setPose(roll, pitch, dt) {
    roll = clamp(roll, -90, 90);
    pitch = clamp(pitch, -90, 90);
    if (dt > 0) {
      // Turn rates of the move, deg/s, as the firmware reads them
      // (main/hal/hal_imu.h): gx > 0 while the top edge comes towards the
      // viewer (pitch rising), gy > 0 while the right edge does (roll
      // falling). The same signs as Use Device Motion.
      motion.spin = [(pitch - motion.pitch) / dt, -(roll - motion.roll) / dt, 0];
      motion.lastMove = performance.now();
    }
    motion.roll = roll;
    motion.pitch = pitch;
    stepMotion();
  }

  function padPoint(e) {
    const r = el.pad.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    return [clamp(dx / PAD_R, -1, 1) * 90, clamp(dy / PAD_R, -1, 1) * 90];
  }

  el.pad.addEventListener('pointerdown', e => {
    if (motion.device || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    try { el.pad.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
    el.pad.focus({ preventScroll: true });
    motion.drag = { id: e.pointerId, t: performance.now() };
    el.pad.classList.add('is-dragging');
    const [roll, pitch] = padPoint(e);
    setPose(roll, pitch, 0);
  });
  el.pad.addEventListener('pointermove', e => {
    if (!motion.drag || e.pointerId !== motion.drag.id) return;
    const now = performance.now();
    const dt = Math.max(0.008, (now - motion.drag.t) / 1000);
    motion.drag.t = now;
    const [roll, pitch] = padPoint(e);
    setPose(roll, pitch, dt);
  });
  const padUp = e => {
    if (!motion.drag || e.pointerId !== motion.drag.id) return;
    motion.drag = null;
    el.pad.classList.remove('is-dragging');
    stepMotion();
  };
  el.pad.addEventListener('pointerup', padUp);
  el.pad.addEventListener('pointercancel', padUp);
  el.pad.addEventListener('lostpointercapture', padUp);
  // Keys: arrows tilt 5 degrees (15 with Shift), Home lies it flat.
  el.pad.addEventListener('keydown', e => {
    if (motion.device) return;
    const step = e.shiftKey ? 15 : 5;
    let { roll, pitch } = motion;
    if (e.key === 'ArrowLeft') roll -= step;
    else if (e.key === 'ArrowRight') roll += step;
    else if (e.key === 'ArrowUp') pitch -= step;
    else if (e.key === 'ArrowDown') pitch += step;
    else if (e.key === 'Home') { roll = 0; pitch = 0; }
    else return;
    e.preventDefault();
    setPose(roll, pitch, 0.1);
  });

  el.motionFlat.addEventListener('click', () => { motion.spin = [0, 0, 0]; setPose(0, 0, 0); });
  // Upright as the device is drawn: the edge that is up has the marble rolling
  // away from it.
  function poseUpright() {
    motion.spin = [0, 0, 0];
    if (turned) setPose(turned === 1 ? -90 : 90, 0, 0);
    else setPose(0, 90, 0);
  }
  el.motionUpright.addEventListener('click', poseUpright);
  el.motionShake.addEventListener('click', () => {
    motion.shakeUntil = performance.now() + SHAKE_MS;
    stepMotion();
  });

  // The phone's own motion. accelerationIncludingGravity is in the device's
  // frame: x right, y toward the top of the phone, z out of the screen; on
  // Android / Chrome a phone flat face up reads z = +9.81 (the reaction, as
  // here), so screen y = -device y. iOS reports every axis with the opposite
  // sign, so there (a one-time check of the platform, motion.ios) the values
  // are negated first. rotationRate is deg/s about z (alpha), x (beta) and
  // y (gamma), so gy = -gamma.
  function onDeviceMotion(e) {
    const g = e.accelerationIncludingGravity;
    if (!g || g.x === null || g.x === undefined) return;
    const s = motion.ios ? -1 : 1;
    const rr = e.rotationRate || {};
    motion.devicePending = [s * g.x, -s * g.y, s * g.z, rr.beta || 0, -(rr.gamma || 0), rr.alpha || 0];
    const wait = IMU_TICK_MS - (performance.now() - motion.deviceSent);
    if (wait <= 0) flushDeviceMotion();
    else if (!motion.deviceTimer) motion.deviceTimer = setTimeout(flushDeviceMotion, wait);
  }

  function flushDeviceMotion() {
    motion.deviceTimer = 0;
    const v = motion.devicePending;
    if (!v || !motion.device) return;
    motion.deviceSent = performance.now();
    motion.a = v.slice(0, 3).map(x => Number(x) || 0);
    motion.gyro = v.slice(3).map(x => Number(x) || 0);
    // The pad follows: pitch from y, roll from x.
    const u = motion.a.map(x => x / G);
    const pitch = Math.asin(clamp(-u[1], -1, 1));
    const cp = Math.cos(pitch);
    const roll = cp > 1e-3 ? Math.asin(clamp(-u[0] / cp, -1, 1)) : 0;
    motion.pitch = pitch * 180 / Math.PI;
    motion.roll = roll * 180 / Math.PI;
    sendImu();
  }

  async function setDeviceMotion(on) {
    if (on === motion.device) return;
    if (on) {
      // Ask where the browser offers to (iOS asks the user; Chrome answers
      // with its permission state, 'prompt' included, and then the events
      // themselves tell). Only a no stops here.
      const DME = window.DeviceMotionEvent;
      if (DME && typeof DME.requestPermission === 'function') {
        let answer = 'denied';
        try { answer = await DME.requestPermission(); } catch (e) { answer = 'denied'; }
        if (answer === 'denied') {
          note('motion: the browser did not allow motion sensors; the pad stays in charge', true);
          return;
        }
      }
      motion.device = true;
      motion.shakeUntil = 0;
      motion.spin = [0, 0, 0];
      window.addEventListener('devicemotion', onDeviceMotion);
      note('motion: following this device');
    } else {
      motion.device = false;
      window.removeEventListener('devicemotion', onDeviceMotion);
      clearTimeout(motion.deviceTimer);
      motion.deviceTimer = 0;
      motion.gyro = [0, 0, 0];
      setPose(clamp(motion.roll, -90, 90), clamp(motion.pitch, -90, 90), 0);
    }
    el.motionDevice.setAttribute('aria-pressed', String(motion.device));
    el.pad.classList.toggle('is-following', motion.device);
    el.pad.setAttribute('aria-disabled', String(motion.device));
    el.motionHint.textContent = motion.device
      ? 'The pad follows this device. Turn Use Device Motion off to drag it again.'
      : 'The dot is where a marble would roll: drag it toward a side to lower that side, as far as upright at the edge.';
  }
  el.motionDevice.addEventListener('click', () => setDeviceMotion(!motion.device));

  // Offer Use Device Motion where there is a sensor: on iOS always (its
  // events only come once the user has allowed them); elsewhere once a motion
  // event carries gravity (a desktop without a sensor sends none, or only
  // empty or zero ones: a real accelerometer always reads about 9.8 m/s²).
  function offerDeviceMotion() {
    el.motionDevice.classList.remove('lo-unavailable');
    queueHeads();
  }
  if (typeof window.DeviceMotionEvent !== 'undefined') {
    if (motion.ios) {
      offerDeviceMotion();
    } else {
      const probe = e => {
        const g = e.accelerationIncludingGravity;
        if (!g || g.x === null || g.x === undefined) return;
        if (Math.hypot(g.x || 0, g.y || 0, g.z || 0) < 3) return;
        window.removeEventListener('devicemotion', probe);
        offerDeviceMotion();
      };
      window.addEventListener('devicemotion', probe);
    }
  }

  headMenu({
    head: el.motionHead, more: el.motionMore, menu: el.motionMenu, always: false,
    words: [el.motionDevice, el.motionUpright, el.motionShake, el.motionFlat],
  });

  // ---- the battery -------------------------------------------------------------------
  //
  // The cell's voltage the firmware reads (it maps 3300..4200 mV to 0..100 %,
  // linear). Kept in the browser and given to the module once it runs and on
  // every change; an older module without _leaf_battery_set simply does not
  // get it. No charging state: the firmware has none yet.

  let batteryMv = (() => {
    const v = Number(lsGet(LS_BATTERY));
    return Number.isFinite(v) && v >= BATTERY_MIN && v <= BATTERY_MAX ? Math.round(v / 10) * 10 : BATTERY_DEFAULT;
  })();
  const batteryPct = mv => clamp(Math.round((mv - BATTERY_MIN) * 100 / (BATTERY_MAX - BATTERY_MIN)), 0, 100);

  function renderBattery() {
    const pct = batteryPct(batteryMv);
    const volts = (batteryMv / 1000).toFixed(2);
    el.batteryRange.value = String(batteryMv);
    el.batteryRange.setAttribute('aria-valuetext', `${pct} %, ${volts} V`);
    el.batteryRead.textContent = `${String(pct).padStart(3)} %  ${volts} V`;
    for (const b of el.batteryWords) {
      if (Number(b.dataset.mv) === batteryMv) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    }
  }

  function pushBattery() {
    const M = mod || overrides;
    if (ready && M && typeof M._leaf_battery_set === 'function') callC('_leaf_battery_set', batteryMv);
  }

  function setBattery(mv) {
    batteryMv = clamp(Math.round(Number(mv) / 10) * 10, BATTERY_MIN, BATTERY_MAX);
    lsSet(LS_BATTERY, String(batteryMv));
    renderBattery();
    pushBattery();
  }
  el.batteryRange.addEventListener('input', () => setBattery(el.batteryRange.value));
  for (const b of el.batteryWords) b.addEventListener('click', () => setBattery(b.dataset.mv));
  renderBattery();

  // ---- Save PNG ---------------------------------------------------------------------

  // The canvas holds exactly the panel's 480x800 pixels; the light and the
  // flash are separate layers, so the PNG is what the firmware drew.
  function pngName(d) {
    const p = n => String(n).padStart(2, '0');
    return `leaf-os-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`;
  }

  // The picture the way up it is drawn: turned with Rotate.
  function asDrawn() {
    if (!turned) return el.canvas;
    const c = document.createElement('canvas');
    c.width = PANEL_H;
    c.height = PANEL_W;
    const g = c.getContext('2d');
    g.translate(turned === 1 ? 0 : PANEL_H, turned === 1 ? PANEL_W : 0);
    g.rotate(turned === 1 ? -Math.PI / 2 : Math.PI / 2);
    g.drawImage(el.canvas, 0, 0);
    return c;
  }

  el.savePng.addEventListener('click', () => {
    if (!gotFrame) return;
    const name = pngName(new Date());
    asDrawn().toBlob(blob => {
      if (!blob) { note('Save PNG: the browser could not encode the screen', true); return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      note(`saved ${name}`);
    }, 'image/png');
  });

  // ---- start -----------------------------------------------------------------------

  function renderVersion() {
    const text = shownVersion === null ? '…' : (shownVersion || 'unknown');
    el.version.textContent = text;
    el.aboutVersion.textContent = text;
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

  // "Downloading data... (loaded/total)" from the file packager.
  function onStatus(text) {
    if (ready || failed) return;
    const m = /\((\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)\)/.exec(text || '');
    if (!m || !(Number(m[2]) > 0)) return;
    const loaded = Number(m[1]);
    const total = Number(m[2]);
    const mb = n => (n / 1e6).toFixed(1);
    showLoading(`Loading · ${mb(loaded)} / ${mb(total)} MB`, clamp(loaded / total, 0, 1));
  }

  function onRuntimeInitialized() {
    try {
      seedCard();
    } catch (e) {
      note('seed: failed: ' + e, true);
    }
    ready = true;
    el.addBooks.disabled = false;
    showLoading('Starting');
    renderCardWords();
    refreshFiles();
    sendImu();                         // flat, unless the Motion pane says otherwise
    pushBattery();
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
  window.addEventListener('error', e => { if (mod && isRuntimeError(e.error)) failCrash(e.error); });
  window.addEventListener('unhandledrejection', e => { if (mod && isRuntimeError(e.reason)) failCrash(e.reason); });

  async function start() {
    if (typeof WebAssembly !== 'object' || typeof WebAssembly.instantiate !== 'function') {
      fail('This browser cannot run WebAssembly', 'open the page in a current browser');
      return;
    }
    try {
      await loadScript('leaf-os.js' + BUILD_QUERY);
    } catch (e) {
      failLoad(e);
      return;
    }
    if (typeof window.createLeafOS !== 'function') {
      failLoad(new Error('leaf-os.js does not define createLeafOS'));
      return;
    }
    overrides = {
      locateFile: (path, prefix) => prefix + path + BUILD_QUERY,   // .wasm, .data
      print: text => log(text, 'out'),
      printErr: text => log(text, 'err'),
      setStatus: onStatus,
      preRun: [preRunStorage],
      onRuntimeInitialized,
      onAbort: what => failCrash(what),
      leafPresent,
      leafBrightness,
      leafPowerOff,
      leafReboot,
      leafLed,
      leafTone,
      leafToneStop,
      leafMicStart,
      leafMicStop,
      leafMicRead,
      leafMicLevel,
    };
    try {
      const M = await window.createLeafOS(overrides);
      mod = mod || M;
    } catch (e) {
      if (mod) failCrash(e); else failLoad(e);
    }
  }

  // Layout: panes from the stored sizes, the toolbar measured once the fonts
  // are in (and again whenever its width or words change).
  renderUnder();
  renderLogCount();
  applyPanes();
  measureMins();
  applyPanes();
  fitToolbar();
  renderCardWords();
  refreshFiles();
  if (window.ResizeObserver) {
    let tbWidth = 0;
    new ResizeObserver(() => {
      const w = el.toolbar.clientWidth;
      if (w !== tbWidth) { tbWidth = w; queueToolbar(); }
    }).observe(el.toolbar);
    new ResizeObserver(() => { applyPanes(); }).observe(el.panes);
    new ResizeObserver(queueFit).observe(el.deviceBody);
    new ResizeObserver(queueFit).observe(el.under);
    new ResizeObserver(queueHeads).observe(el.filesHead);
    new ResizeObserver(queueHeads).observe(el.motionHead);
  } else {
    window.addEventListener('resize', () => { queueToolbar(); applyPanes(); });
  }
  window.addEventListener('resize', () => { if (!el.keytip.hidden) placeTip(); });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { measureMins(); applyPanes(); fitToolbar(); });
  }
  start();
})();
