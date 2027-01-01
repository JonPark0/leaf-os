#!/usr/bin/env node
/*
 * Walks the emulator's screens in each orientation and fails on
 *   - a widget placed outside the screen (the firmware logs it, ui::Screen),
 *   - a tap that does not open the screen it should,
 *   - a screen that is not turned as it should be,
 *   - an error on the page.
 *
 *   node web/tests/orientation.cjs <site dir> [--lang ko|en] [--shots <dir>]
 *                                  [--font <px>.m5f]
 *
 * <site dir> is a web build (build/web/site). --font puts a system font on the
 * card first (named ko-gothic-<px>.m5f) and picks it. Needs Playwright with
 * Chromium.
 */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('playwright');

// --- arguments ---------------------------------------------------------------

const args = process.argv.slice(2);
function option(name) {
  const i = args.indexOf(name);
  return i < 0 ? null : args.splice(i, 2)[1];
}
const LANG = option('--lang') || 'ko';
const SHOTS = option('--shots');
const FONT = option('--font');
const SITE = args[0];
if (!SITE || !['ko', 'en'].includes(LANG)) {
  console.error('usage: orientation.cjs <site dir> [--lang ko|en] [--shots <dir>] [--font ko-gothic-<px>.m5f]');
  process.exit(2);
}
const FONT_PX = FONT ? Number(/-(\d+)\.m5f$/.exec(FONT)[1]) : 22;

// --- the site ------------------------------------------------------------------

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
function serve(dir) {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(dir, path.normalize(name === '/' ? '/index.html' : name));
    fs.readFile(file, (err, data) => {
      res.writeHead(err ? 404 : 200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(err ? '' : data);
    });
  });
  return new Promise(done => server.listen(0, '127.0.0.1', () => done(server)));
}

// --- the device ----------------------------------------------------------------

const ORIENT = ['portrait', 'landscape', 'flipped'];
const STATUS_H = 34;
const BODY_TOP = STATUS_H + 60;
// A list row: the font's line height (about 28 at 22 px), 14, and the 12 of
// extra row padding that Korean and English have on.
let rowH = 28 + 14 + 12;
const pause = ms => new Promise(r => setTimeout(r, ms));

class Device {
  // `orient`: the firmware's setting; `drawn`: how the page draws the device.
  static async open(browser, url, { orient = 0, drawn = orient, lang = LANG } = {}) {
    const d = new Device();
    d.errors = [];
    d.context = await browser.newContext({ viewport: { width: 1500, height: 1000 }, reducedMotion: 'reduce' });
    d.page = await d.context.newPage();
    d.page.on('pageerror', e => d.errors.push(`page error: ${e.message}`));
    // Keep the firmware's module: --font writes to its card.
    await d.page.addInitScript(() => {
      let make;
      Object.defineProperty(window, 'createLeafOS', {
        configurable: true,
        get: () => make,
        set: f => { make = Object.assign(async (...a) => (window.leafModule = await f(...a)), f); },
      });
    });
    if (orient !== null) {
      await d.context.addInitScript(([o, l, px]) => {
        if (localStorage.getItem('leafos.nvs.settings.lang')) return;
        localStorage.setItem('leafos.nvs.settings.orient', `i:${o}`);
        localStorage.setItem('leafos.nvs.settings.lang', `i:${l}`);
        localStorage.setItem('leafos.nvs.settings.uifsize', `i:${px}`);
      }, [orient, lang === 'en' ? 1 : 0, FONT_PX]);
    }
    await d.page.goto(url);
    await d.waitLog(/home ready/, 0, 30000);
    if (FONT && orient !== null) {
      await d.page.evaluate(([name, b64]) => {
        const M = window.leafModule;
        M.FS.mkdirTree('/sd/fonts');
        M.FS.writeFile(`/sd/fonts/${name}`, Uint8Array.from(atob(b64), c => c.charCodeAt(0)));
        return new Promise((ok, bad) => M.FS.syncfs(false, e => (e ? bad(e) : ok())));
      }, [path.basename(FONT), fs.readFileSync(FONT).toString('base64')]);
      await d.page.reload();
      await d.waitLog(/UI font: /, 0, 30000);
      await d.waitLog(/home ready/, 0, 30000);
    }
    await d.draw(drawn);
    d.setting = orient || 0;
    await pause(500);
    await d.sync();
    return d;
  }

  // Have a freshly loaded page draw the device turned.
  async draw(how) {
    for (this.drawn = 0; this.drawn < how; ++this.drawn) await this.page.click('#rotate');
  }

  // An app that does not turn stays in portrait whatever the setting.
  get w() { return this.orient ? 800 : 480; }
  get h() { return this.orient ? 480 : 800; }

  log() { return this.page.evaluate(() => document.getElementById('console').textContent); }
  async mark() { return (await this.log()).length; }
  async waitLog(re, from = 0, ms = 4000) {
    for (const end = Date.now() + ms; ;) {
      const text = (await this.log()).slice(from);
      const m = re.exec(text);
      if (m) return m;
      if (Date.now() > end) throw new Error(`no ${re} in the log; last lines:\n${text.slice(-400)}`);
      await pause(50);
    }
  }

  // A point of the turned screen, as the mouse reaches it on the page.
  async client(x, y) {
    const [px, py] = this.orient === 1 ? [479 - y, x] : this.orient === 2 ? [y, 799 - x] : [x, y];
    const fx = (px + 0.5) / 480, fy = (py + 0.5) / 800;
    const [u, v] = this.drawn === 1 ? [fy, 1 - fx] : this.drawn === 2 ? [1 - fy, fx] : [fx, fy];
    const r = await this.page.locator('#panel').boundingBox();
    return [r.x + u * r.width, r.y + v * r.height];
  }
  async tap(x, y) {
    await this.page.mouse.move(...await this.client(x, y));
    await this.page.mouse.down();
    await pause(60);
    await this.page.mouse.up();
    await pause(60);
  }
  async swipe(x0, y0, x1, y1) {
    await this.page.mouse.move(...await this.client(x0, y0));
    await this.page.mouse.down();
    for (let i = 1; i <= 6; ++i) {
      await this.page.mouse.move(...await this.client(x0 + (x1 - x0) * i / 6, y0 + (y1 - y0) * i / 6));
      await pause(30);
    }
    await this.page.mouse.up();
  }

  async opens(id, act) {
    const from = await this.mark();
    await act();
    await this.waitLog(new RegExp(`push '${id}'`), from);
    await this.sync();
    await pause(350);
  }
  // Follow what the firmware says the screen is now.
  async sync() {
    const size = [...(await this.log()).matchAll(/screen (\d+x\d+)/g)].pop();
    this.orient = size && size[1] === '800x480' ? this.setting : 0;
  }
  async back() {
    const from = await this.mark();
    await this.tap(60, STATUS_H + 29);
    await this.waitLog(/pop ->/, from);
    await this.sync();
    await pause(200);
  }
  async home() {
    const from = await this.mark();
    await this.swipe(this.w / 2, this.h - 10, this.w / 2, this.h - 150);
    await this.waitLog(/home ->/, from);
    await this.sync();
    await pause(200);
  }

  async tile(slot) {
    const cols = this.w > this.h ? 5 : 3;
    const cw = (this.w - 40 - (cols - 1) * 12) / cols;
    await this.tap(20 + (slot % cols) * (cw + 12) + cw / 2, 54 + Math.floor(slot / cols) * 132 + 54);
  }
  // Row `i` of a list that fills the body, turning pages to reach it.
  async row(i, top = BODY_TOP) {
    const rpp = Math.floor((this.h - top) / rowH);
    for (let p = 0; p < Math.floor(i / rpp); ++p) {
      await this.tap(this.w - 20, this.h - 60);
      await pause(100);
    }
    await this.tap(200, top + (i % rpp) * rowH + rowH / 2);
  }

  // The panel as the user sees it, upright.
  async shot(file) {
    const url = await this.page.evaluate(o => {
      const src = document.getElementById('panel');
      const c = document.createElement('canvas');
      c.width = o ? 800 : 480;
      c.height = o ? 480 : 800;
      const g = c.getContext('2d');
      if (o === 1) { g.translate(0, 480); g.rotate(-Math.PI / 2); }
      if (o === 2) { g.translate(800, 0); g.rotate(Math.PI / 2); }
      g.drawImage(src, 0, 0);
      return c.toDataURL('image/png');
    }, this.orient);
    const png = Buffer.from(url.split(',')[1], 'base64');
    if (file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, png); }
    return png;
  }
}

// --- the screens ---------------------------------------------------------------

const BOOKS = 0, FILES = 1, STORE = 2, SETTINGS = 3;       // home tiles
const quick = d => d.opens('quick', () => d.swipe(d.w / 2, 10, d.w / 2, 200));
const settings = d => d.opens('settings', () => d.tile(SETTINGS));
const page = (id, row) => async d => { await settings(d); await d.opens(id, () => d.row(row)); };

const wide = d => d.w > d.h;
// The store's list and the list of networks start lower than the others.
const storeDetail = async d => {
  await d.opens('store', () => d.tile(STORE));
  await pause(700);
  await d.opens('store_detail', () => d.row(0, BODY_TOP + rowH - 26 + 16));
};
const hwtest = async d => {
  await page('sysinfo', 5)(d);
  await d.opens('hwtest', () => (wide(d) ? d.tap(600, BODY_TOP + 8 + 2 * 68 + 28)
                                         : d.tap(240, BODY_TOP + 372 + 2 * 68 + 28)));
};
// The password page of the second network, once the scan is done. The networks
// are open, and only a saved one has the page: the first tap joins it.
const password = async d => {
  const from = await d.mark();
  await page('wifi', 2)(d);
  await d.waitLog(/\d+ networks/, from);
  for (let i = 0; i < 2; ++i) {
    await pause(400);
    await d.row(1, wide(d) ? STATUS_H + 106 : BODY_TOP + 138);
  }
  await pause(400);
};
// The sound meter asks for the microphone the first time.
const micQuestion = async d => {
  const from = await d.mark();
  await d.tile(wide(d) ? 8 : 9);
  await d.waitLog(/push 'micask'/, from);
  await d.sync();
  await pause(400);
};

// name, how to reach it from home, and whether it turns to landscape.
const SCREENS = [
  ['home', async () => {}, true],
  ['quick', quick, true],
  ['settings', settings, true],
  ['books', d => d.opens('reader', () => d.tile(BOOKS)), true],
  ['files', d => d.opens('files', () => d.tile(FILES)), true],
  ['store', async d => { await d.opens('store', () => d.tile(STORE)); await pause(700); }, true],
  ['store_detail', storeDetail, false],
  ['display', page('display', 0), true],
  ['wifi', async d => { await page('wifi', 2)(d); await pause(1500); }, false],
  ['password', password, false],
  ['time', page('time', 3), true],
  ['language', page('language', 4), true],
  ['sysinfo', page('sysinfo', 5), false],
  ['hwtest', hwtest, false],
  ['power', page('power', 6), false],
  ['update', page('update', 7), false],
  ['about', page('about', 8), true],
  ['micask', micQuestion, false],
];

// --- the run -------------------------------------------------------------------

let failures = 0;
function report(name, err) {
  if (err) ++failures;
  console.log(err ? `FAIL ${name}: ${err.message || err}` : `ok   ${name}`);
}

async function walk(browser, url, { setting, drawn }) {
  const d = await Device.open(browser, url, { orient: setting, drawn });
  const label = `${ORIENT[setting]}/${ORIENT[drawn]}`;
  for (const [name, go, turns] of SCREENS) {
    const from = name === 'home' ? 0 : await d.mark();
    try {
      await go(d, turns);
      const want = turns ? setting : 0;
      if (d.orient !== want) throw new Error(`the screen is ${ORIENT[d.orient]}, not ${ORIENT[want]}`);
      const bad = /^.*outside the screen.*$/m.exec((await d.log()).slice(from));
      if (bad) throw new Error(bad[0]);
      if (d.errors.length) throw new Error(d.errors.shift());
      if (SHOTS) await d.shot(path.join(SHOTS, `${name}-${ORIENT[setting]}-${LANG}-${FONT_PX}.png`));
      report(`${label} ${name}`);
      if (name !== 'home') await d.home();
    } catch (e) {
      report(`${label} ${name}`, e);
      await d.page.reload();
      await d.waitLog(/home ready/, 0, 30000);
      d.errors = [];
      await d.draw(drawn);
      await pause(500);
      await d.sync();
    }
  }
  await d.context.close();
}

// The middle of the orientation button in quick settings: the third row, at the
// right end of its column.
const orientButton = d => [d.w > d.h ? 330 : 400, BODY_TOP + 2 * (56 + 12) + 28];
const stored = d => d.page.evaluate(() => localStorage.getItem('leafos.nvs.settings.orient'));

// The setting: a tap in quick settings changes it, and it survives a reload.
async function settingCase(browser, url) {
  const d = await Device.open(browser, url, { orient: null });
  await quick(d);
  for (const want of [1, 2, 0, 1]) {
    await d.tap(...orientButton(d));
    await pause(400);
    d.setting = want;
    await d.sync();
    if (await stored(d) !== `i:${want}`) throw new Error(`stored ${await stored(d)}, not i:${want}`);
  }
  await d.page.reload();
  await d.waitLog(/home ready/, 0, 30000);
  await d.sync();
  if (await stored(d) !== 'i:1' || d.orient !== 1) throw new Error('the value did not survive a reload');
  await d.context.close();
}

// Turning with apps open: what was covered is laid out again on the way back.
async function turnCase(browser, url) {
  const d = await Device.open(browser, url, { orient: 0 });
  await settings(d);
  await quick(d);
  await d.tap(...orientButton(d));
  await pause(400);
  d.setting = 1;
  await d.sync();
  if (d.orient !== 1) throw new Error('quick settings did not turn');
  await d.back();                                            // to settings, in landscape
  if (d.orient !== 1) throw new Error('settings did not turn');
  await d.opens('about', () => d.row(8));                    // on its second page there
  await d.home();
  if (d.orient !== 1) throw new Error('home did not turn');
  await d.opens('files', () => d.tile(FILES));
  const bad = /^.*outside the screen.*$/m.exec(await d.log());
  if (bad) throw new Error(bad[0]);
  await d.context.close();
}

// A tap before the panel shows the turned screen is aimed at the old one: on a
// 180-degree turn it would land on Settings.
async function quickTapCase(browser, url) {
  const d = await Device.open(browser, url, { orient: 1 });
  await quick(d);
  const from = await d.mark();
  await d.tap(300, 236);
  await d.tap(300, 236);
  await pause(1200);
  const text = (await d.log()).slice(from);
  if (/push|pop/.test(text)) throw new Error('the second tap reached a control of the new layout');
  if (await stored(d) !== 'i:2') throw new Error(`stored ${await stored(d)}, not i:2`);
  d.setting = 2;
  await d.sync();
  await d.back();                                            // touches work again
  await d.context.close();
}

// A list on its second page is still there after a turn under quick settings.
async function pageCase(browser, url) {
  const d = await Device.open(browser, url, { orient: 1 });
  await settings(d);
  await d.tap(d.w - 20, d.h - 60);
  await pause(400);
  await quick(d);
  await d.tap(...orientButton(d));
  await pause(600);
  d.setting = 2;
  await d.sync();
  await d.back();
  await d.opens(FONT ? 'sysinfo' : 'update', () => d.tap(200, BODY_TOP + rowH / 2));
  await d.context.close();
}

async function main() {
  if (FONT) rowH = Math.round(FONT_PX * 28 / 22) + 26;
  const server = await serve(SITE);
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const one = async (name, fn) => { try { await fn(); report(name); } catch (e) { report(name, e); } };
  await Promise.all([
    walk(browser, url, { setting: 0, drawn: 0 }),
    walk(browser, url, { setting: 1, drawn: 1 }),
    walk(browser, url, { setting: 2, drawn: 2 }),
    one('turning in quick settings', () => turnCase(browser, url)),
    // (Its tap is placed for the built-in font's row height.)
    FONT ? null : one('a quick second tap', () => quickTapCase(browser, url)),
    one('a list keeps its page', () => pageCase(browser, url)),
    one('the setting', () => settingCase(browser, url)),
  ].filter(Boolean).map(p => p.catch(e => report('run', e))));
  await browser.close();
  server.close();
  process.exit(failures ? 1 : 0);
}
main();
