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
const ONLY = option('--only');                               // the cases (not the walks) with this in their name
const SITE = args[0];
if (!SITE || !['ko', 'en'].includes(LANG)) {
  console.error('usage: orientation.cjs <site dir> [--lang ko|en] [--shots <dir>] [--font ko-gothic-<px>.m5f] [--only <text>]');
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
const wide = d => d.w > d.h;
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
    await d.context.route(/^https:\/\/[a-z-]+\.open-meteo\.com\//, r => r.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: r.request().url().includes('geocoding')
        ? { results: [{ latitude: 37.57, longitude: 126.98 }] }
        : { current: { temperature_2m: -12.3, weather_code: 2, is_day: 1 },
            daily: { temperature_2m_max: [-3.1], temperature_2m_min: [-14.8] } },
    }));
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

  // Put an app on the card and restart.
  async install(id, files) {
    await this.page.evaluate(([dir, all]) => {
      const M = window.leafModule;
      M.FS.mkdirTree(dir);
      for (const [name, text] of Object.entries(all)) M.FS.writeFile(`${dir}/${name}`, text);
      return new Promise((ok, bad) => M.FS.syncfs(false, e => (e ? bad(e) : ok())));
    }, [`/sd/apps/${id}`, files]);
    await this.page.reload();
    await this.waitLog(/home ready/, 0, 30000);
    await this.draw(this.setting);
    await pause(500);
    await this.sync();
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

  // Where the shelf lists a book: by name, but the last one read comes first.
  bookRow(name) {
    return this.page.evaluate(book => {
      const all = window.leafModule.FS.readdir('/sd/Books');
      return all.includes(`.${book}.pos`) ? 0 : all.filter(n => /^[^.].*\.(epub|txt)$/i.test(n)).sort().indexOf(book);
    }, name);
  }

  // A key of the on-screen keyboard's lowercase layer (ui/widgets/keyboard.cpp).
  async key(ch) {
    const kb = wide(this) ? { y: 190, h: 290 } : { y: 500, h: 300 };
    const cell = Math.floor((this.w - 44) / 10), rh = Math.floor((kb.h - 20) / 4);
    const row = ['qwertyuiop', 'asdfghjkl', '\0zxcvbnm\0'].findIndex(r => r.includes(ch));
    const keys = ['qwertyuiop', 'asdfghjkl', '\0zxcvbnm\0'][row];
    const x = (this.w - keys.length * (cell + 4) + 4) / 2 + keys.indexOf(ch) * (cell + 4);
    await this.tap(x + cell / 2, kb.y + 4 + row * (rh + 4) + rh / 2);
  }

  // What the panel shows below the status bar (the clock there ticks).
  body() {
    return this.page.evaluate(([o, top]) => {
      const box = o === 1 ? [0, 0, 480 - top, 800] : o === 2 ? [top, 0, 480 - top, 800] : [0, top, 480, 800 - top];
      const c = document.createElement('canvas');
      c.width = box[2];
      c.height = box[3];
      c.getContext('2d').drawImage(document.getElementById('panel'), -box[0], -box[1]);
      return c.toDataURL();
    }, [this.orient, FONT ? 60 : STATUS_H]);
  }

  // The share of ink in a box of the upright screen, 0 to 1.
  ink(x, y, w, h) {
    const box = this.orient === 1 ? [480 - y - h, x, h, w] : this.orient === 2 ? [y, 800 - x - w, h, w] : [x, y, w, h];
    return this.page.evaluate(b => {
      const c = document.createElement('canvas');
      [c.width, c.height] = [b[2], b[3]];
      const g = c.getContext('2d');
      g.drawImage(document.getElementById('panel'), -b[0], -b[1]);
      const px = g.getImageData(0, 0, b[2], b[3]).data;
      let n = 0;
      for (let i = 0; i < px.length; i += 4) n += px[i] < 128;
      return n / (b[2] * b[3]);
    }, box);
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
// The Lua apps start on a new row of home, after the four built-in tiles.
const appTile = (d, i) => d.tile((wide(d) ? 5 : 6) + i);
const CLOCK = 0, WEATHER = 1, LEVEL = 2, SOUND = 3, CALCULATOR = 4;
// The sound meter asks for the microphone the first time.
const micQuestion = async d => {
  const from = await d.mark();
  await appTile(d, SOUND);
  await d.waitLog(/push 'micask'/, from);
  await d.sync();
  await pause(400);
};

// Allow, once the page takes a tap: a second after it shows.
const sound = async d => {
  await micQuestion(d);
  await pause(1800);
  const from = await d.mark();
  await d.tap(d.w - 100, d.h - 40);
  await d.waitLog(/pop ->/, from);
  await d.sync();
  await pause(700);
};
const weather = async d => {
  await d.opens('weather', () => appTile(d, WEATHER));
  await pause(1200);                                         // two requests
};

const openBook = async (d, name) => {
  await d.opens('reader', () => d.tile(BOOKS));
  const from = await d.mark();
  await d.opens('reader-view', async () => d.row(await d.bookRow(name)));
  await d.waitLog(/page \d+\/\d+/, from);
};
const readerMenu = async d => {
  await openBook(d, 'example_ko.epub');
  await d.tap(d.w / 2, d.h / 2);                             // the bar, Back and Settings
  await pause(300);
};
const readerSettings = async d => {
  await readerMenu(d);
  await d.tap(d.w - 60, STATUS_H + 29);
  await pause(300);
};

// name, how to reach it from home, and whether it turns to landscape.
const SCREENS = [
  ['home', async () => {}, true],
  ['quick', quick, true],
  ['settings', settings, true],
  ['books', d => d.opens('reader', () => d.tile(BOOKS)), true],
  ['reader', d => openBook(d, 'example_ko.epub'), true],
  ['reader_menu', readerMenu, true],
  ['reader_settings', readerSettings, true],
  ['files', d => d.opens('files', () => d.tile(FILES)), true],
  ['store', async d => { await d.opens('store', () => d.tile(STORE)); await pause(700); }, true],
  ['store_detail', storeDetail, true],
  ['display', page('display', 0), true],
  ['wifi', async d => { await page('wifi', 2)(d); await pause(1500); }, true],
  ['password', password, true],
  ['time', page('time', 3), true],
  ['language', page('language', 4), true],
  ['sysinfo', page('sysinfo', 5), true],
  ['hwtest', hwtest, true],
  ['power', page('power', 6), true],
  ['update', page('update', 7), true],
  ['about', page('about', 8), true],
  ['micask', micQuestion, true],
  ['clock', d => d.opens('clock', () => appTile(d, CLOCK)), true],
  ['clock_settings', async d => {
    await d.opens('clock', () => appTile(d, CLOCK));
    await d.tap(d.w - 60, STATUS_H + 29);
    await pause(900);
  }, true],
  ['weather', weather, true],
  ['level', d => d.opens('level', () => appTile(d, LEVEL)), true],
  ['sound', sound, true],
  ['calculator', d => d.opens('calculator', () => appTile(d, CALCULATOR)), true],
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
// Tap it until the setting is `want`. Auto (3) comes after flipped; it keeps
// the screen as it is for the second it takes to follow the device.
const AUTO = 3;
const choose = async (d, want) => {
  for (let v = d.choice ?? d.setting; v !== want;) {
    v = (v + 1) % 4;
    await d.tap(...orientButton(d));
    await pause(v === AUTO ? 450 : 1000);
    d.choice = v;
    if (v !== AUTO) d.setting = v;
    await d.sync();
  }
};
const stored = d => d.page.evaluate(() => localStorage.getItem('leafos.nvs.settings.orient'));

// The setting: a tap in quick settings changes it, and it survives a reload.
async function settingCase(browser, url) {
  const d = await Device.open(browser, url, { orient: null });
  await quick(d);
  for (const want of [1, 2, AUTO, 0, 1]) {
    await d.tap(...orientButton(d));
    await pause(400);
    if (want !== AUTO) d.setting = want;                     // (Auto: lying flat, as it was)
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

// Half a password survives a turn under quick settings: shown afterwards, the
// page looks the same as with the password typed after the turn.
async function passwordCase(browser, url, from) {
  const typed = async turnFirst => {
    const d = await Device.open(browser, url, { orient: from });
    const turn = async () => {
      await quick(d);
      await choose(d, from ? 0 : 1);
      await d.back();
      await pause(300);
    };
    const type = async () => { for (const c of 'abc') { await d.key(c); await pause(150); } };
    await password(d);
    if (turnFirst) { await turn(); await type(); } else { await type(); await turn(); }
    if (d.orient !== d.setting) throw new Error('the password page did not turn');
    await pause(300);
    const hidden = await d.body();
    await d.tap(...(wide(d) ? [412, 156] : [412, STATUS_H + 124]));   // show
    await pause(400);
    const shown = await d.body();
    if (hidden === shown) throw new Error('"show" changed nothing');
    if (SHOTS) await d.shot(path.join(SHOTS, `typed-${from}-${turnFirst}-${LANG}.png`));
    await d.context.close();
    return shown;
  };
  const [after, before] = await Promise.all([typed(true), typed(false)]);
  if (after !== before) throw new Error('the password changed in the turn');
}

// A paragraph of thousands of lines is shown to its end.
async function longParagraphCase(browser, url, orient) {
  const d = await Device.open(browser, url, { orient });
  const words = 20000, text = Array.from({ length: words }, (_, i) => `w${i}`).join(' ');
  await d.page.evaluate(([t, pos]) => {
    const M = window.leafModule;
    M.FS.writeFile('/sd/Books/long.txt', t);
    M.FS.writeFile('/sd/Books/.long.txt.pos', String(pos));
  }, [text, text.length - 1]);
  const mark = await d.mark();
  await openBook(d, 'long.txt');
  const m = await d.waitLog(/page (\d+)\/(\d+), text (\d+)\.\./, mark);
  if (m[1] !== m[2] || text.length - m[3] > 2000)
    throw new Error(`the last page is ${m[1]}/${m[2]} and starts at ${m[3]} of ${text.length}`);
  await pause(500);
  // Its first line, and the page before it: full, so the last line has ink too.
  if (!(await d.ink(0, STATUS_H + 10, d.w, 60) > 0.005)) throw new Error('the last page is blank');
  await d.tap(40, d.h / 2);
  await pause(800);
  if (!(await d.ink(0, d.h - 110, d.w, 60) > 0.005)) throw new Error('the page before it is not full');
  if (SHOTS) await d.shot(path.join(SHOTS, `long-${orient}-${LANG}.png`));
  await d.context.close();
}

// "Split at lines" in a .txt book's settings: the page changes, the place and the
// setting stay. An .epub book has no such row (panelCase, reader_settings).
async function splitCase(browser, url, orient) {
  const d = await Device.open(browser, url, { orient });
  const text = Array.from({ length: 900 }, (_, i) => `Line ${i} of the book.`).join('\n');
  await d.page.evaluate(t => {
    window.leafModule.FS.writeFile('/sd/Books/lines.txt', t);
    window.leafModule.FS.writeFile('/sd/Books/.lines.txt.pos', '9000');
  }, text);
  const where = async mark => (await d.waitLog(/page (\d+)\/(\d+), text (\d+)\.\.(\d+)/, mark)).slice(1).map(Number);
  let mark = await d.mark();
  await openBook(d, 'lines.txt');
  const joined = await where(mark);
  await d.tap(d.w / 2, d.h / 2);
  await pause(300);
  const before = await d.body();
  const toggle = async () => {
    await d.tap(d.w - 60, STATUS_H + 29);
    await pause(400);
    const h = 320 + 58, top = (d.h - h) / 2, right = (d.w + 400) / 2;
    await d.tap(right - 24 - 80, top + 64 + 3 * 58 + 29);
    await pause(400);
    if (SHOTS) await d.shot(path.join(SHOTS, `split-panel-${orient}-${LANG}.png`));
    const m = await d.mark();
    await d.tap(d.w / 2, top + h - 34);
    return where(m);
  };
  const split = await toggle();
  await pause(500);
  if (SHOTS) await d.shot(path.join(SHOTS, `split-${orient}-${LANG}.png`));
  if (split[1] < joined[1] * 1.5) throw new Error(`${split[1]} pages split, ${joined[1]} joined`);
  if (!(split[2] <= 9000 && 9000 < split[3])) throw new Error(`the place 9000 is not on the page, ${split[2]}..${split[3]}`);
  const back = await toggle();
  if (back.join() !== joined.join()) throw new Error(`back to ${back}, not ${joined}`);
  await pause(500);
  if (await d.body() !== before) throw new Error('the page looks different after switching back');
  await d.context.close();
}

// The clock: the full screen, its settings, and the alarm in each of its ways
// out. The time moves with Date.now(), which the firmware's clock reads.
async function clockCase(browser, url, orient) {
  const d = await Device.open(browser, url, { orient });
  await d.page.evaluate(() => {
    const real = Date.now.bind(Date);
    window.shift = 0;
    Date.now = () => real() + window.shift;
    // Move to h:m:s today.
    window.goTo = (h, m, s) => {
      const t = new Date(Date.now());
      const to = new Date(t);
      to.setHours(h, m, s, 0);
      window.shift += to - t;
    };
  });
  const goTo = (...t) => d.page.evaluate(a => window.goTo(...a), t);
  const face = z => d.page.evaluate(v => window.leafModule._leaf_imu_set(0, 0, v, 0, 0, 0), z * 9.8);
  const snap = async name => { if (SHOTS) await d.shot(path.join(SHOTS, `clock-${name}-${orient}-${LANG}.png`)); };
  // The settings' buttons at the 22 px font (apps/clock, draw_settings).
  const corner = async () => { await d.tap(d.w - 60, STATUS_H + 29); await pause(900); };
  const colw = wide(d) ? (d.w - 48) / 2 : d.w - 32, rowh = wide(d) ? 52 : 56, step = 28 + 4 + rowh + (wide(d) ? 10 : 16);
  const choice = (row, i, n) => {
    const right = wide(d) && row === 2;
    const y = 100 + (right ? 0 : row) * step + 32 + rowh / 2;
    return d.tap((right ? 32 + colw : 16) + colw * (2 * i + 1) / (2 * n), y);
  };

  await goTo(6, 30, 0);
  await d.opens('clock', () => appTile(d, CLOCK));
  await pause(1200);
  const bar = () => d.ink(200, 4, 60, 20);
  if (await bar() < 0.5) throw new Error('no status bar to begin with');
  const middle = [d.w / 2, d.h / 2];
  await d.tap(...middle);
  await pause(900);
  if (await bar() > 0.5) throw new Error('the status bar shows in full screen');
  await snap('full');
  await corner();                                            // no Settings there: a tap comes back
  if (await bar() < 0.5) throw new Error('a tap does not bring the bar back');

  await corner();
  await choice(0, 1, 2);
  await choice(1, 1, 3);
  await choice(2, 1, 2);
  await d.waitLog(/\(alarm\) on 07:00 days 00/);
  await pause(900);
  await snap('settings');
  await corner();
  await snap('sans');
  await corner();
  await choice(1, 2, 3);
  await choice(0, 0, 2);
  await pause(300);
  await corner();
  await snap('serif');
  await d.tap(...middle);                                    // ring over the full screen
  await pause(600);

  let from = await d.mark();
  await goTo(6, 59, 57);
  await d.waitLog(/push 'alarm'/, from, 8000);
  await d.sync();
  await pause(1500);
  if (await bar() < 0.5) throw new Error('the alarm page has no status bar');
  await snap('ringing');
  const dismiss = () => d.tap(d.w / 2, d.h - 116);

  from = await d.mark();
  await face(-1);
  await d.waitLog(/\(alarm\) snoozed/, from);
  await pause(900);
  await snap('snoozed');
  await face(1);
  from = await d.mark();
  await goTo(7, 5, 3);
  await d.waitLog(/\(alarm\) ringing/, from);
  await pause(300);
  await d.back();                                            // leaving the page snoozes too
  await d.waitLog(/\(alarm\) snoozed/, from);
  await pause(900);
  if (await bar() > 0.5) throw new Error('the clock did not go back to full screen');
  await d.home();

  await d.opens('files', () => d.tile(FILES));               // and it rings over any app
  from = await d.mark();
  await goTo(7, 11, 0);
  await d.waitLog(/push 'alarm'/, from);
  await pause(2500);
  await dismiss();
  await d.waitLog(/\(alarm\) stopped[^]*pop -> 'files'/, from);
  const kept = await d.page.evaluate(() => localStorage.getItem('leafos.nvs.settings.alarm'));
  if (kept !== `i:${7 << 8}`) throw new Error(`an alarm for once is still on: ${kept}`);
  await d.context.close();
}

// A run of key taps never brings the periodic full refresh, unless the setting
// for it is off.
async function partialCase(browser, url) {
  const d = await Device.open(browser, url, { orient: 0 });
  const run = async () => {
    await d.opens('calculator', () => appTile(d, CALCULATOR));
    const from = await d.mark();
    for (let i = 0; i < 16; ++i) {
      await d.tap(70, i % 2 ? 350 : 530);                      // a digit, then C
      await d.waitLog(new RegExp(`(flush [^]*){${i + 1}}`), from);
    }
    await d.home();
    return ((await d.log()).slice(from).match(/flush full/g) || []).length;
  };
  let n = await run();
  if (n) throw new Error(`${n} full refreshes`);
  await page('display', 0)(d);
  await d.tap(440, BODY_TOP + 7 * 70 + 30);
  await pause(300);
  if (await d.page.evaluate(() => localStorage.getItem('leafos.nvs.settings.ponly')) !== 'i:0') throw new Error('the setting is not stored');
  await d.home();
  n = await run();
  if (!n) throw new Error('no full refresh with the setting off');
  await d.context.close();
}

// 12 x 3 =, by the keys as they are drawn (apps/calculator, pad()); the rest of
// its arithmetic is in tests/test_calculator.cpp.
async function calculatorCase(browser, url, orient) {
  const d = await Device.open(browser, url, { orient });
  await d.opens('calculator', () => appTile(d, CALCULATOR));
  const [x0, y0] = wide(d) ? [360, 52] : [16, 312];
  const w = d.w - x0 - 16, h = d.h - y0 - 44;
  const keys = 'Cb%/789*456-123+<0.=';
  const type = async ks => {
    for (const k of ks) {
      const i = keys.indexOf(k);
      await d.tap(x0 + w * (2 * (i % 4) + 1) / 8, y0 + h * (2 * Math.floor(i / 4) + 1) / 10);
      await pause(120);
    }
    await pause(1200);
  };
  const start = await d.body();
  await type('12*3=');
  if (SHOTS) await d.shot(path.join(SHOTS, `calc-${orient}-${LANG}.png`));
  const result = await d.body();
  if (result === start) throw new Error('the keys did nothing');
  await type('C6*6=');
  if (await d.body() === result) throw new Error('the calculation is not shown');
  await type('C');
  if (await d.body() !== start) throw new Error('C does not clear');
  await d.context.close();
}

// The ring after the weather app's big number is open.
async function degreeCase(browser, url) {
  const d = await Device.open(browser, url, { orient: 0 });
  await weather(d);
  await pause(1500);
  if (!(await d.ink(341, 270, 32, 3) > 0.9)) throw new Error('no ring');
  if (await d.ink(353, 282, 8, 8) > 0) throw new Error('the ring is filled');
  await d.context.close();
}

// The keyboard's enter key is in the device's language.
async function enterKeyCase(browser, url) {
  const key = async lang => {
    const d = await Device.open(browser, url, { orient: 0, lang });
    await password(d);
    const k = [412, 730, 60, 62];
    const rows = [];
    for (let x = 0; x < k[2]; x += 4) rows.push((await d.ink(k[0] + x, k[1], 4, k[3])).toFixed(3));
    await d.context.close();
    return rows.join();
  };
  const [ko, en] = await Promise.all([key('ko'), key('en')]);
  if (ko === en) throw new Error('the same label in Korean and English');
}

// Auto: the screen follows Rotate (which also holds the device that way), stays
// as it is when flat or shaken, and does not turn under an app that reads the
// motion sensor.
async function autoCase(browser, url) {
  const d = await Device.open(browser, url, { orient: 0 });
  const press = id => d.page.evaluate(i => document.getElementById(i).click(), id);
  const shows = async (want, what) => {
    const size = [...(await d.log()).matchAll(/screen (\d+x\d+)/g)].pop()?.[1] || '480x800';
    if (size !== (want ? '800x480' : '480x800')) throw new Error(`${what}: the screen is ${size}`);
  };
  const turns = async () => ((await d.log()).match(/screen \d+x\d+/g) || []).length;
  await quick(d);
  await choose(d, AUTO);
  await d.home();                                            // still held as before
  const rotate = async what => {
    const n = await turns();
    await d.page.click('#rotate');
    d.drawn = (d.drawn + 1) % 3;
    await pause(3000);
    d.setting = d.drawn;
    await shows(d.drawn, what);
    if (await turns() !== n + 1) throw new Error(`${what}: ${await turns() - n} turns, not 1`);
    await d.sync();
    await settings(d);                                       // a tap lands where it is drawn
    await d.home();
  };
  // From flipped, as `choose` left it, upright portrait is a turn too.
  await press('motion-upright');
  await pause(3000);
  await shows(0, 'upright');
  d.setting = 0;
  await d.sync();
  await rotate('landscape');
  await rotate('flipped');
  let n = await turns();
  await press('motion-flat');
  await pause(2500);
  await press('motion-shake');
  await pause(2500);
  if (await turns() !== n) throw new Error('flat or a shake turned the screen');
  await rotate('back to portrait');

  await d.opens('level', () => appTile(d, LEVEL));
  n = await turns();
  await d.page.click('#rotate');
  d.drawn = 1;
  await pause(3000);
  if (await turns() !== n) throw new Error('the level turned');
  await d.back();
  await pause(2500);
  await shows(1, 'after the level');
  // Kept over a restart, from the first second it is held.
  await d.page.reload();
  await d.waitLog(/home ready/, 0, 30000);
  if (await stored(d) !== `i:${AUTO}`) throw new Error(`stored ${await stored(d)}`);
  await d.draw(1);
  await pause(3000);
  await shows(1, 'after a restart');
  await d.context.close();
}

// An app without `rotate` runs in portrait and leaves home as it was, with one
// refresh each way.
async function oldAppCase(browser, url, orient) {
  const d = await Device.open(browser, url, { orient });
  // (Not the clock: it repaints when the minute changes.)
  const main = await d.page.evaluate(() => window.leafModule.FS.readFile('/sd/apps/calculator/main.lua', { encoding: 'utf8' }));
  await d.install('old', { 'app.txt': 'name = Old\nversion = 1.0.0\napi = 1\norder = 1\n', 'main.lua': main });
  const before = await d.body();
  const turn = async (act, want) => {
    const from = await d.mark();
    await act();
    await pause(900);
    if (d.orient !== want) throw new Error(`the screen is ${ORIENT[d.orient]}, not ${ORIENT[want]}`);
    const flushes = (await d.log()).slice(from).match(/flush \w+ +dirty=\(0,0 (480x800|800x480)\)/g) || [];
    if (flushes.length !== 1) throw new Error(`${flushes.length} full-screen refreshes, not 1`);
  };
  await turn(() => d.opens('old', () => appTile(d, 0)), 0);
  await turn(() => d.back(), orient);
  if (await d.body() !== before) throw new Error('home looks different afterwards');
  await d.context.close();
}

// A turn keeps the script running, and it sees the turned size and axes.
async function probeCase(browser, url) {
  const d = await Device.open(browser, url, { orient: 0 });
  await d.install('probe', {
    'app.txt': 'name = Probe\nversion = 1.0.0\napi = 2\nuses = imu\nrotate = yes\norder = 1\n',
    'main.lua': `local shows = 0
function on_show() shows = shows + 1; return true end
function on_draw()
  g.clear()
  local ax, ay, az, gx, gy, gz = imu.read()
  sys.log(string.format("probe %d %dx%d a %.0f %.0f %.0f g %.0f %.0f %.0f", shows, g.w(), g.h(), ax, ay, az, gx, gy, gz))
end`,
  });
  // Held with the top of each orientation up: y is -9.8 there. The page sends
  // its own readings only when they change.
  const sees = async (sample, want, act) => {
    await d.page.evaluate(s => window.leafModule._leaf_imu_set(...s), sample);
    const from = await d.mark();
    await act();
    const got = (await d.waitLog(/probe (\d+ \d+x\d+ a [-\d ]+ g -?\d+ -?\d+ -?\d+)/, from))[1];
    if (got !== want) throw new Error(`the app saw "${got}", not "${want}"`);
  };
  const next = async () => {
    await quick(d);
    await choose(d, d.setting + 1);
  };
  await sees([1, -10, 2, 3, 4, 5], '1 480x800 a 1 -10 2 g 3 4 5', () => d.opens('probe', () => appTile(d, 0)));
  await next();
  await sees([10, 1, 2, 4, -3, 5], '2 800x480 a 1 -10 2 g -3 -4 5', () => d.back());
  await next();
  await sees([-10, -1, 2, 4, -3, 5], '3 800x480 a 1 -10 2 g 3 4 5', () => d.back());
  await d.context.close();
}

// The reader keeps its place: after a turn the page holds the text that opened
// the page before it, and turning back gives the same page.
async function readerCase(browser, url, from) {
  const d = await Device.open(browser, url, { orient: from });
  const where = async mark => {
    const m = await d.waitLog(/page (\d+)\/(\d+), text (\d+)\.\.(\d+)/, mark);
    return { page: +m[1], of: +m[2], begin: +m[3], end: +m[4] };
  };
  const turnTo = async setting => {
    const mark = await d.mark();
    await quick(d);
    await choose(d, setting);
    await d.back();
    return where(mark);
  };
  let mark = await d.mark();
  await openBook(d, 'example_ko.epub');
  const first = await where(mark);
  for (let i = 0; i < 4; ++i) { await d.tap(d.w - 40, d.h / 2); await pause(150); }
  await d.tap(d.w / 2, d.h / 2);
  await pause(300);
  const before = await d.body();
  const turned = await turnTo(from ? 0 : 1);
  if (turned.of === first.of) throw new Error('the book was not laid out again');
  const pos = Number(await d.page.evaluate(
    () => window.leafModule.FS.readFile('/sd/Books/.example_ko.epub.pos', { encoding: 'utf8' })));
  if (!(pos > 0 && turned.begin <= pos && pos < turned.end))
    throw new Error(`the text at ${pos} is not on the page, ${turned.begin}..${turned.end}`);
  const back = await turnTo(from);
  if (back.page !== first.page + 4 || back.begin !== pos) throw new Error(`back on page ${back.page}, not ${first.page + 4}`);
  await pause(300);
  if (await d.body() !== before) throw new Error('the page looks different after turning back');
  await d.context.close();
}

// The reader's settings panel stays open through a turn, in its new place.
async function panelCase(browser, url) {
  const seen = await Promise.all([0, 1].map(async orient => {
    const d = await Device.open(browser, url, { orient });
    await readerSettings(d);
    if (orient === 0) {
      await quick(d);
      await d.tap(...orientButton(d));
      await pause(1000);
      d.setting = 1;
      await d.sync();
      await d.back();
      await pause(300);
    }
    const body = await d.body();
    await d.context.close();
    return body;
  }));
  if (seen[0] !== seen[1]) throw new Error('the panel is not as when opened in landscape');
}

// A tap before the panel shows the turned screen is aimed at the old one: on a
// 180-degree turn it would land on Settings.
async function quickTapCase(browser, url, tries = 5) {
  const d = await Device.open(browser, url, { orient: 1 });
  await quick(d);
  const from = await d.mark();
  await d.tap(300, 236);
  await d.tap(300, 236);
  await pause(1200);
  const text = (await d.log()).slice(from);
  // On a busy machine the second tap can come after the new screen shows. Then
  // it is a fair tap and says nothing here.
  const late = /screen 800x480.*flush.*touch down/s.test(text);
  if (!late && /push|pop/.test(text)) throw new Error('the second tap reached a control of the new layout');
  if (late) {
    await d.context.close();
    if (tries === 1) throw new Error('this machine is too slow for the check: the second tap always came late');
    return quickTapCase(browser, url, tries - 1);
  }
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
  const one = async (name, fn) => { if (ONLY && !name.includes(ONLY)) return; try { await fn(); report(name); } catch (e) { report(name, e); } };
  const jobs = [
    ...(ONLY ? [] : [0, 1, 2].map(o => () => walk(browser, url, { setting: o, drawn: o }))),
    () => one('turning in quick settings', () => turnCase(browser, url)),
    // (Its tap is placed for the built-in font's row height.)
    FONT ? null : () => one('a quick second tap', () => quickTapCase(browser, url)),
    () => one('a password survives turning to landscape', () => passwordCase(browser, url, 0)),
    () => one('a password survives turning to portrait', () => passwordCase(browser, url, 2)),
    () => one('the reader keeps its place from portrait', () => readerCase(browser, url, 0)),
    () => one('the reader keeps its place from landscape', () => readerCase(browser, url, 1)),
    () => one('the reader panel stays open', () => panelCase(browser, url)),
    () => one('a portrait app from landscape', () => oldAppCase(browser, url, 1)),
    () => one('a portrait app from flipped', () => oldAppCase(browser, url, 2)),
    () => one('a Lua app keeps running through a turn', () => probeCase(browser, url)),
    () => one('a list keeps its page', () => pageCase(browser, url)),
    () => one('a long paragraph in portrait', () => longParagraphCase(browser, url, 0)),
    () => one('a long paragraph in landscape', () => longParagraphCase(browser, url, 1)),
    FONT ? null : () => one('the clock in portrait', () => clockCase(browser, url, 0)),
    FONT ? null : () => one('the clock in landscape', () => clockCase(browser, url, 1)),
    () => one('partial refreshes only', () => partialCase(browser, url)),
    () => one('the calculator in portrait', () => calculatorCase(browser, url, 0)),
    () => one('the calculator in landscape', () => calculatorCase(browser, url, 1)),
    () => one('lines as paragraphs in portrait', () => splitCase(browser, url, 0)),
    () => one('lines as paragraphs in landscape', () => splitCase(browser, url, 1)),
    FONT ? null : () => one('the degree ring is open', () => degreeCase(browser, url)),
    () => one('the enter key is translated', () => enterKeyCase(browser, url)),
    () => one('Auto follows the device', () => autoCase(browser, url)),
    () => one('the setting', () => settingCase(browser, url)),
  ].filter(Boolean);
  // A few at a time: the firmware misses taps when the machine cannot keep up.
  const worker = async () => {
    for (let job; (job = jobs.shift());) await job().catch(e => report('run', e));
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  await browser.close();
  server.close();
  process.exit(failures ? 1 : 0);
}
main();
