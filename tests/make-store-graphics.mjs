// Draws the Google Play listing graphics into store/ (git-ignored):   cd tests && node make-store-graphics.mjs
// icon-512.png, feature-1024x500.png and phone screenshots of the real page. Spotify, LRCLIB and Google are faked
// (made-up lyrics with hand-written Hebrew, nothing real is called).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'store');
fs.mkdirSync(out, { recursive: true });
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
const BG = '#14121a';

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

// Made-up songs with hand-written translations
const SONGS = [
  { name: 'Paper Lanterns', artist: 'The Hill Lights', at: 15000, lines: [
    ['00:05.00', 'We light the paper lanterns', 'אנחנו מדליקים את פנסי הנייר'],
    ['00:09.50', 'and send them up the hill', 'ושולחים אותם במעלה הגבעה'],
    ['00:14.00', 'Hold on, hold on', 'תחזיק מעמד, תחזיק מעמד'],
    ['00:18.00', 'The night is warm and still', 'הלילה חם ושקט'],
    ['00:22.00', 'Every light is a wish we made', 'כל אור הוא משאלה שביקשנו'],
    ['00:26.00', 'Hold on, hold on', 'תחזיק מעמד, תחזיק מעמד'],
    ['00:30.00', 'Till the morning comes', 'עד שיגיע הבוקר'],
  ] },
  { name: 'Summer Road', artist: 'Blue Window', at: 21000, lines: [
    ['00:04.00', 'Windows down on the summer road', 'חלונות פתוחים בדרך של הקיץ'],
    ['00:08.00', 'Singing songs that we used to know', 'שרים שירים שפעם הכרנו'],
    ['00:12.00', "Nowhere to be, nowhere to go", 'אין לאן למהר, אין לאן ללכת'],
    ['00:16.00', 'Just you and me and the radio', 'רק אתה ואני והרדיו'],
    ['00:20.00', 'The sun is low and the sky is gold', 'השמש נמוכה והשמיים זהובים'],
    ['00:24.00', "We'll keep on driving till we're old", 'נמשיך לנסוע עד שנזדקן'],
    ['00:28.00', 'Windows down on the summer road', 'חלונות פתוחים בדרך של הקיץ'],
  ] },
];
const fakeWorld = (songs) => {
  const tr = {};
  for (const s of songs) for (const [, en, he] of s.lines) tr[en] = he;
  window.__song = null;
  const json = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (input, opts = {}) => {
    const url = String(input);
    const s = window.__song;
    if (url.startsWith('https://api.spotify.com/v1/me/player/currently-playing')) return json({ is_playing: false, progress_ms: s.at, currently_playing_type: 'track',
      item: { id: s.name.replace(/\W/g, ''), uri: 'spotify:track:x', name: s.name, duration_ms: 200000, artists: [{ name: s.artist }], album: { name: s.name, images: [] } } });
    if (url.startsWith('https://lrclib.net/api/')) {
      const rec = { trackName: s.name, artistName: s.artist, duration: 200, instrumental: false,
        syncedLyrics: s.lines.map(([t, en]) => `[${t}] ${en}`).join('\n'), plainLyrics: s.lines.map(l => l[1]).join('\n') };
      return json(url.includes('/api/get') ? rec : [rec]);
    }
    if (url.startsWith('https://translate.googleapis.com/translate_a/single')) {
      const q = new URLSearchParams(opts.body).get('q').split('\n');
      return json([q.map((l, i) => [(tr[l] || l) + (i < q.length - 1 ? '\n' : ''), l]), null, 'en']);
    }
    throw new TypeError('unexpected fetch ' + url);
  };
  localStorage.setItem('hebrewSpotify-access', 'X');
  localStorage.setItem('hebrewSpotify-expires', String(Date.now() + 3600e3));
};

const bars = fs.readFileSync(path.join(root, 'tests/make-icons.mjs'), 'utf8').match(/const bars = `([\s\S]*?)`;/)[1];
const b = await puppeteer.launch({ executablePath: chrome, headless: 'new', args: ['--no-sandbox'] });
try {
  const p = await b.newPage();
  // Icon 512 (Play rounds the corners itself, so a full square)
  await p.setViewport({ width: 512, height: 512 });
  await p.setContent(`<body style="margin:0"><div style="width:512px;height:512px;background:${BG}">${bars}</div></body>`);
  await p.screenshot({ path: path.join(out, 'icon-512.png') });
  // Feature graphic 1024x500
  await p.setViewport({ width: 1024, height: 500 });
  await p.setContent(`<body style="margin:0;font-family:system-ui,Segoe UI,sans-serif"><div style="width:1024px;height:500px;background:${BG};display:flex;align-items:center;gap:40px;padding:0 70px;box-sizing:border-box">
    <div style="width:260px;height:260px;flex:none">${bars}</div>
    <div><div style="color:#fff;font-size:64px;font-weight:700">Hebrew Lyrics</div>
    <div style="color:#ffb454;font-size:30px;margin-top:18px">Every line of the song</div>
    <div style="color:#8fd3ff;font-size:34px;margin-top:6px;text-align:left" dir="rtl">וכל שורה גם בעברית</div></div></div></body>`);
  await p.screenshot({ path: path.join(out, 'feature-1024x500.png') });
  await p.close();

  // Phone screenshots: 360x720 CSS px at 3x = 1080x2160 (2:1, Play's maximum ratio)
  let n = 0;
  for (const song of SONGS) {
    const pg = await b.newPage();
    await pg.setViewport({ width: 360, height: 720, deviceScaleFactor: 3, isMobile: true });
    await pg.evaluateOnNewDocument(fakeWorld, SONGS);
    await pg.evaluateOnNewDocument(s => { window.__song = s; }, song);
    await pg.goto(base, { waitUntil: 'load' });
    await pg.waitForFunction(() => document.querySelector('#lyrics .line.now') && [...document.querySelectorAll('#lyrics .he')].every(e => e.textContent), { timeout: 8000 });
    await new Promise(r => setTimeout(r, 900));
    await pg.screenshot({ path: path.join(out, `phone-${++n}.png`) });
    await pg.close();
  }
  // Connect screen
  const c = await b.newPage();
  await c.setViewport({ width: 360, height: 720, deviceScaleFactor: 3, isMobile: true });
  await c.goto(base, { waitUntil: 'load' });
  await c.screenshot({ path: path.join(out, `phone-${++n}.png`) });
} finally { await b.close(); server.close(); }
console.log('store graphics in', out, fs.readdirSync(out));
