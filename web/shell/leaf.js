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

  const KEYMAP = { ArrowUp: 0, PageUp: 0, ArrowDown: 1, PageDown: 1 };  // 0 = A, 1 = B

  // ---- DOM and state --------------------------------------------------------------

  const $ = id => document.getElementById(id);
  const el = {
    toolbar: $('toolbar'), more: $('more'), moreSheet: $('more-sheet'), moreBody: $('more-body'),
    groupBooks: $('group-books'), groupApp: $('group-app'), toolbarEnd: $('toolbar-end'),
    addBooks: $('add-books'), savePng: $('save-png'), openSettings: $('open-settings'),
    openAbout: $('open-about'), github: $('github'), status: $('storage-status'), sep: $('toolbar-sep'),
    booksInput: $('books-input'),
    tabbar: $('tabbar'), tabs: [$('tab-device'), $('tab-console')],
    panes: $('panes'), deviceHead: $('device-head'), deviceBody: $('device-body'),
    version: $('version'), keysWord: $('keys-word'), keytip: $('keys'),
    stage: $('stage'), unit: $('unit'), screen: $('screen'), canvas: $('panel'),
    keys: [$('key-a'), $('key-b')], under: $('under'), hint: $('hint'), note: $('note'),
    bookError: $('book-error'), bookErrorText: $('book-error-text'), bookErrorDismiss: $('book-error-dismiss'),
    off: $('off'), powerOn: $('power-on'),
    state: $('state'), stateStatus: $('state-status'), stateWords: $('state-words'),
    stateProgress: $('state-progress'), stateError: $('state-error'), stateErrorText: $('state-error-text'),
    stateDetail: $('state-detail'), reload: $('reload'), drop: $('drop'),
    split: $('split'), consolePane: $('pane-console'), consoleHead: $('console-head'),
    console: $('console'), consoleEmpty: $('console-empty'), logCount: $('log-count'),
    logCopy: $('log-copy'), logClear: $('log-clear'), consoleHide: $('console-hide'),
    strip: $('strip'), consoleShow: $('console-show'), consoleNote: $('console-note'),
    veil: $('veil'), settings: $('settings'), about: $('about'),
    flashHint: $('flash-hint'), resetLayout: $('reset-layout'), storageWhat: $('storage-what'),
    erase: $('erase'), eraseConfirm: $('erase-confirm'), eraseYes: $('erase-yes'),
    eraseNo: $('erase-no'), eraseStatus: $('erase-status'), aboutVersion: $('about-version'),
  };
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
    if (w && w !== el.openSettings && w !== el.openAbout && sheet === el.moreSheet) closeSheet();
  });

  // ---- toolbar: More --------------------------------------------------------------
  //
  // One row at every width. When the words do not fit, they move, the least
  // used first, into the More sheet: the same nodes, so ids and handlers keep
  // working. Each remembers its place with a marker and goes back once there
  // is room. Measured, not a breakpoint.

  const overflow = [el.github, el.openAbout, el.openSettings, el.status, el.savePng].map(node => {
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

  // ---- panes: sizes, Hide, the narrow tab bar ------------------------------------------

  const layout = loadLayout();
  let tab = 'device';
  let consoleMin = PANE_MIN;

  function loadLayout() {
    try {
      const v = JSON.parse(lsGet(LS_LAYOUT) || '{}');
      return { console: Number.isFinite(v.console) ? v.console : null, hidden: v.hidden === true };
    } catch (e) {
      return { console: null, hidden: false };
    }
  }

  function saveLayout() {
    if (layout.console === null && !layout.hidden) lsDel(LS_LAYOUT);
    else lsSet(LS_LAYOUT, JSON.stringify(layout));
  }

  function panesWidth() {
    const cs = getComputedStyle(el.panes);
    return el.panes.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
  }

  const defaultConsoleWidth = total => clamp(Math.round(total * 0.34), 300, 520);

  // The Console's head never wraps: its narrowest is what its words need,
  // and never under --pane-min. Measured while it is shown.
  function measureConsoleMin() {
    if (!isShown(el.consoleHead)) return;
    const cs = getComputedStyle(el.consoleHead);
    let w = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    for (const n of el.consoleHead.children) {
      if (n === el.logCount) continue;
      const m = getComputedStyle(n);
      w += n.getBoundingClientRect().width + (parseFloat(m.marginLeft) || 0);
    }
    w += 16 * el.consoleHead.children.length + 48;      // gaps, and room for a short count
    consoleMin = Math.max(PANE_MIN, Math.ceil(w));
  }

  function consoleWidth(total) {
    const want = layout.console === null ? defaultConsoleWidth(total) : layout.console;
    return Math.max(consoleMin, Math.min(want, total - DEVICE_MIN));
  }

  function applyPanes() {
    const narrow = narrowMq.matches;
    const hidden = layout.hidden && !narrow;
    const total = panesWidth();
    const w = consoleWidth(total);
    el.panes.style.setProperty('--console-w', w + 'px');
    el.panes.classList.toggle('is-console-hidden', layout.hidden);
    el.panes.dataset.tab = tab;
    el.strip.hidden = !layout.hidden;
    el.split.classList.toggle('is-off', hidden);
    el.split.tabIndex = hidden || narrow ? -1 : 0;
    el.split.setAttribute('aria-hidden', String(hidden || narrow));
    el.split.setAttribute('aria-valuenow', String(total > 0 ? Math.round((total - w) / total * 100) : 50));
    for (const t of el.tabs) {
      const on = t.dataset.pane === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    }
    if (consoleVisible()) renderConsole(true);
    queueFit();
  }

  function consoleVisible() {
    return narrowMq.matches ? tab === 'console' : !layout.hidden;
  }

  // Splitter: drag, arrows (16 px, 64 px with Shift), Enter or double-click
  // puts it back. Sizes are kept in the browser.
  let drag = null;

  function setConsoleWidth(px) {
    const total = panesWidth();
    layout.console = Math.round(clamp(px, consoleMin, Math.max(consoleMin, total - DEVICE_MIN)));
    applyPanes();
  }

  function resetSplit() {
    layout.console = null;
    applyPanes();
    saveLayout();
  }

  el.split.addEventListener('pointerdown', e => {
    if ((e.pointerType === 'mouse' && e.button !== 0) || layout.hidden || narrowMq.matches) return;
    e.preventDefault();
    try { el.split.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
    drag = { id: e.pointerId };
    el.split.classList.add('is-dragging');
    document.documentElement.classList.add('lo-resizing');
    el.split.focus({ preventScroll: true });
  });
  el.split.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const r = el.panes.getBoundingClientRect();
    const padR = parseFloat(getComputedStyle(el.panes).paddingRight) || 0;
    setConsoleWidth(r.right - padR - e.clientX);
  });
  const endDrag = e => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    el.split.classList.remove('is-dragging');
    document.documentElement.classList.remove('lo-resizing');
    saveLayout();
  };
  el.split.addEventListener('pointerup', endDrag);
  el.split.addEventListener('pointercancel', endDrag);
  el.split.addEventListener('lostpointercapture', endDrag);
  el.split.addEventListener('dblclick', resetSplit);
  el.split.addEventListener('keydown', e => {
    const step = e.shiftKey ? SPLIT_STEP_BIG : SPLIT_STEP;
    const now = consoleWidth(panesWidth());
    if (e.key === 'ArrowLeft') setConsoleWidth(now + step);        // the line moves left: Console grows
    else if (e.key === 'ArrowRight') setConsoleWidth(now - step);
    else if (e.key === 'Enter') { resetSplit(); e.preventDefault(); return; }
    else return;
    e.preventDefault();
    saveLayout();
  });

  // Hide / Show. The Device pane always stays open, so only the Console
  // folds, into a strip with its name.
  function setConsoleHidden(hide, moveFocus) {
    layout.hidden = hide;
    saveLayout();
    if (!hide) el.consoleNote.hidden = true;
    applyPanes();
    if (moveFocus) (hide ? el.consoleShow : el.consoleHide).focus();
  }
  el.consoleHide.addEventListener('click', () => setConsoleHidden(true, true));
  el.consoleShow.addEventListener('click', () => setConsoleHidden(false, true));
  el.consoleHead.addEventListener('dblclick', e => {
    if (e.target.closest('button, a') || narrowMq.matches) return;
    setConsoleHidden(!layout.hidden, false);
  });

  el.resetLayout.addEventListener('click', () => {
    layout.console = null;
    layout.hidden = false;
    el.consoleNote.hidden = true;
    saveLayout();
    applyPanes();
  });

  // 768 px and below: one pane at a time behind the word tab bar.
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

  // ---- the Device pane: fit, loading and errors, the line under the screen ------------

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
    const sCentred = Math.min((roomW - 2 * keyCol) / PANEL_W, availH / PANEL_H, MAX_SCALE);
    const sTight = Math.min((roomW - keyCol) / PANEL_W, availH / PANEL_H, MAX_SCALE);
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

    el.unit.style.setProperty('--scale', s.toFixed(6));
    el.unit.classList.toggle('is-tight', tight);
    el.unit.classList.toggle('is-crisp', crisp);
  }
  const queueFit = rafOnce(fitDevice);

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
    if (layout.hidden && !narrowMq.matches && stream !== 'web') el.consoleNote.hidden = false;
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
  // falls in. Clamping keeps a drag that leaves the canvas (pointer capture
  // keeps it coming) on the panel's edge, as the touch controller would.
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
    return inTextField(t) || !!t.closest('.lo-console, .pt-split, [role="tablist"], .pt-words');
  }

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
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
      if (err) {
        saveFailed = true;
        note('storage: save failed: ' + (err.message || err), true);
      } else {
        saveFailed = false;
        lastSaved = Date.now();
      }
      renderStorage();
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
    if (storage === 'idb') {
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
    if (narrowMq.matches) setTab('device', false);
    if (!ready || !mod) {
      showBookError('The firmware is still starting — add the books again in a moment');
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
        FS.writeFile(`${BOOKS}/${name}`, data);
        added.push(name);
        note(`books: added ${BOOKS}/${name} (${data.length} bytes)`);
      } catch (e) {
        failedNames.push(f.name);
        note(`books: ${f.name}: ${e}`, true);
      }
    }
    if (added.length) {
      callC('_leaf_storage_changed');
      persist();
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

  // Drag and drop anywhere on the page; the band shows over the Device pane,
  // where the books land.
  let dragDepth = 0;
  const hasFiles = e => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  function endDragBand() {
    dragDepth = 0;
    el.drop.hidden = true;
    el.drop.classList.remove('is-over');
  }
  document.addEventListener('dragenter', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (!dragDepth++) {
      if (narrowMq.matches) setTab('device', false);
      el.drop.hidden = false;
    }
  });
  document.addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    el.drop.classList.toggle('is-over', $('pane-device').contains(e.target));
  });
  document.addEventListener('dragleave', e => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) endDragBand();
  });
  document.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    endDragBand();
    addBooks(e.dataTransfer.files);
  });

  // ---- Save PNG ---------------------------------------------------------------------

  // The canvas holds exactly the panel's 480x800 pixels; the light and the
  // flash are separate layers, so the PNG is what the firmware drew.
  function pngName(d) {
    const p = n => String(n).padStart(2, '0');
    return `leaf-os-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`;
  }

  el.savePng.addEventListener('click', () => {
    if (!gotFrame) return;
    const name = pngName(new Date());
    el.canvas.toBlob(blob => {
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
  measureConsoleMin();
  applyPanes();
  fitToolbar();
  if (window.ResizeObserver) {
    let tbWidth = 0;
    new ResizeObserver(() => {
      const w = el.toolbar.clientWidth;
      if (w !== tbWidth) { tbWidth = w; queueToolbar(); }
    }).observe(el.toolbar);
    new ResizeObserver(() => { applyPanes(); }).observe(el.panes);
    new ResizeObserver(queueFit).observe(el.deviceBody);
    new ResizeObserver(queueFit).observe(el.under);
  } else {
    window.addEventListener('resize', () => { queueToolbar(); applyPanes(); });
  }
  window.addEventListener('resize', () => { if (!el.keytip.hidden) placeTip(); });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { measureConsoleMin(); applyPanes(); fitToolbar(); });
  }
  start();
})();
