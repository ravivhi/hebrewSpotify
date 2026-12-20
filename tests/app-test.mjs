// End-to-end test: loads the real page in headless Chrome. Spotify, LRCLIB and Google Translate are
// all faked by replacing window.fetch, so nothing real is called and no account or key is needed.
// Setup (once): cd tests && npm install      Run: node app-test.mjs
// Screenshots go to tests/screenshots/.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(here, 'screenshots');
fs.mkdirSync(shots, { recursive: true });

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

const chromePath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium',
].find(p => p && fs.existsSync(p));
if (!chromePath) { console.error('Chrome/Edge not found. Set CHROME_PATH.'); process.exit(2); }

// ---- the fake world, living inside the page ----
const fakeWorld = () => {
  const w = window.__fake = {
    playing: null,           // what currently-playing returns (null → 204)
    lyrics: {},              // track name → LRCLIB record
    calls: [],               // every request: {url, body}
    googleLang: 'en',
    expiredOnce: false,
  };
  const json = (status, obj, headers = {}) => new Response(obj === undefined ? null : JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  window.fetch = async (input, opts = {}) => {
    const url = String(input);
    const body = opts.body ? String(opts.body) : '';
    w.calls.push({ url, body, auth: opts.headers && opts.headers.Authorization });
    if (url.startsWith('https://accounts.spotify.com/api/token')) {
      const p = new URLSearchParams(body);
      if (p.get('grant_type') === 'authorization_code') return json(200, { access_token: 'A1', expires_in: 3600, refresh_token: 'R1' });
      if (p.get('grant_type') === 'refresh_token') return json(200, { access_token: 'A2', expires_in: 3600 });
      return json(400, { error: 'bad' });
    }
    if (url.startsWith('https://api.spotify.com/v1/me/player/currently-playing')) {
      if (w.expiredOnce) { w.expiredOnce = false; return json(401, { error: { status: 401 } }); }
      if (!w.playing) return new Response(null, { status: 204 });
      return json(200, w.playing);
    }
    if (url.startsWith('https://lrclib.net/api/')) {
      const q = new URL(url).searchParams;
      const rec = w.lyrics[q.get('track_name')];
      if (url.includes('/api/get')) return rec ? json(200, rec) : json(404, { code: 404 });
      return json(200, rec ? [rec] : []);
    }
    const ctl = url.match(/^https:\/\/api\.spotify\.com\/v1\/me\/player\/(pause|play|next|previous)$/);
    if (ctl) {
      w.controls = (w.controls || []).concat(opts.method + ' ' + ctl[1]);
      if (w.controlError) return json(w.controlError.status, { error: { status: w.controlError.status, message: 'x', reason: w.controlError.reason } });
      if (w.playing && (ctl[1] === 'pause' || ctl[1] === 'play')) w.playing = { ...w.playing, is_playing: ctl[1] === 'play' };
      return new Response(null, { status: 204 });
    }
    if (url.startsWith('https://translate.googleapis.com/translate_a/single')) {
      const q = new URLSearchParams(body).get('q');
      const segs = q.split('\n').map((line, i, all) => ['חינם: ' + line + (i < all.length - 1 ? '\n' : ''), line]);
      return json(200, [segs, null, w.googleLang]);
    }
    if (url.startsWith('https://translation.googleapis.com/')) {
      const { q } = JSON.parse(body);
      return json(200, { data: { translations: q.map(s => ({ translatedText: 'עב: ' + s, detectedSourceLanguage: w.googleLang })) } });
    }
    throw new TypeError('unexpected fetch ' + url);
  };
};

const track = (id, name, artist, durationMs) => ({
  id, uri: 'spotify:track:' + id, name, duration_ms: durationMs,
  artists: [{ name: artist }], album: { name: name + ' (album)', images: [] },
});
const playing = (t, progress, isPlaying = false) => ({ is_playing: isPlaying, progress_ms: progress, currently_playing_type: 'track', item: t });

// Made-up lyrics (no real song text in the repo)
const SONG_A = {
  trackName: 'Paper Lanterns', artistName: 'Test Band', duration: 200, instrumental: false,
  syncedLyrics: [
    '[00:05.00] We light the paper lanterns',
    '[00:09.50] and send them up the hill',
    '[00:14.00] Hold on, hold on',
    '[00:18.00] ',
    '[00:22.00] The night is warm and still',
    '[00:26.00] Hold on, hold on',
  ].join('\n'),
  plainLyrics: 'x',
};
const SONG_B = {
  trackName: 'Second Song', artistName: 'Other Band', duration: 180, instrumental: false,
  syncedLyrics: '[00:02.00] First line of the second song\n[00:06.00] Last line',
  plainLyrics: 'First line of the second song\nLast line',
};
const SONG_PLAIN = { trackName: 'No Timing', artistName: 'X', duration: 100, instrumental: false, syncedLyrics: null, plainLyrics: 'Only words here\nAnd more words' };
const SONG_HEB = { trackName: 'שיר', artistName: 'Y', duration: 100, instrumental: false, syncedLyrics: '[00:01.00] שלום לכולם', plainLyrics: 'שלום לכולם' };
const SONG_ES = { trackName: 'Cancion', artistName: 'Z', duration: 100, instrumental: false, syncedLyrics: '[00:01.00] Hola amigos de la noche', plainLyrics: 'Hola' };

let failed = 0;
const check = (name, ok, extra = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + extra)); if (!ok) failed++; };

const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 420, height: 860, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.evaluateOnNewDocument(fakeWorld);
  const until = (fn, ms = 4000, ...args) => page.waitForFunction(fn, { timeout: ms, polling: 50 }, ...args);
  const calls = prefix => page.evaluate(p => window.__fake.calls.filter(c => c.url.startsWith(p)), prefix);
  const setFake = (patch) => page.evaluate(p => Object.assign(window.__fake, p), patch);

  // 1. First visit: straight to Connect (nothing to set up); settings are optional
  await page.goto(base, { waitUntil: 'load' });
  check('connect screen on first visit', await page.$eval('#connect', e => !e.hidden));
  await page.click('#openSetup2');
  check('redirect URI shown', (await page.$eval('#redirectUri', e => e.textContent)) === base);
  check('Spotify Client ID is built in', (await page.$eval('#clientId', e => e.value)) === '3e269e58b30a4d5ca278541b7785b871');
  await page.$eval('#clientId', e => { e.value = ''; });
  await page.click('#saveSetup');
  check('Client ID required', (await page.$eval('#setupMsg', e => e.textContent)).includes('needed'));
  await page.type('#clientId', 'client123');
  await page.type('#googleKey', 'gkey456');
  await page.screenshot({ path: path.join(shots, '1-settings.png') });
  await page.click('#saveSetup');
  check('connect screen after saving', await page.$eval('#connect', e => !e.hidden));

  // 2. Clicking Connect goes to Spotify with PKCE (the navigation is stopped, nothing real is loaded)
  await page.setRequestInterception(true);
  page.on('request', r => { if (!r.isInterceptResolutionHandled()) r.url().startsWith(base) ? r.continue() : r.abort(); });
  const [authReq] = await Promise.all([
    page.waitForRequest(r => r.url().startsWith('https://accounts.spotify.com/authorize'), { timeout: 4000 }),
    page.click('#login'),
  ]);
  const au = new URL(authReq.url()).searchParams;
  check('authorize: client id + PKCE + scopes (incl. playback control)',
    au.get('client_id') === 'client123' && au.get('code_challenge_method') === 'S256' && au.get('code_challenge').length === 43
    && au.get('redirect_uri') === base && au.get('scope').includes('user-read-currently-playing') && au.get('scope').includes('user-modify-playback-state'));
  const state = au.get('state');

  // 3. Back from Spotify with a code
  await page.goto(base + '?code=CODE1&state=' + state, { waitUntil: 'load' });
  await until(() => !document.getElementById('player').hidden);
  const tok = (await calls('https://accounts.spotify.com/api/token'))[0];
  const tb = new URLSearchParams(tok.body);
  check('token exchange sends code + verifier', tb.get('code') === 'CODE1' && tb.get('code_verifier').length === 96 && tb.get('redirect_uri') === base);
  check('URL cleaned after login', page.url() === base);
  await until(() => document.getElementById('lyrics').textContent.includes('Nothing is playing'));
  check('nothing playing message', true);

  // 4. A song starts, paused at 15s → third line is the current one
  await setFake({ lyrics: { 'Paper Lanterns': SONG_A, 'Second Song': SONG_B, 'No Timing': SONG_PLAIN, 'שיר': SONG_HEB, 'Cancion': SONG_ES } });
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 15000));
  await until(() => document.querySelectorAll('#lyrics .he').length && [...document.querySelectorAll('#lyrics .he')].every(e => e.textContent));
  const lines = await page.$$eval('#lyrics .line', ls => ls.map(l => ({ en: l.querySelector('.en')?.textContent, he: l.querySelector('.he')?.textContent, now: l.classList.contains('now'), gap: l.classList.contains('gap') })));
  check('6 rows incl. a ♪ gap', lines.length === 6 && lines[3].gap, JSON.stringify(lines));
  check('Hebrew under each English line', lines[0].en === 'We light the paper lanterns' && lines[0].he === 'עב: We light the paper lanterns');
  await until(() => document.querySelector('#lyrics .line.now'));
  check('current line follows the song (15s → "Hold on")', (await page.$eval('#lyrics .line.now .en', e => e.textContent)) === 'Hold on, hold on');
  check('title shown', (await page.$eval('#title', e => e.textContent)) === 'Paper Lanterns');
  const g1 = await calls('https://translation.googleapis.com/');
  const sent = g1.flatMap(c => JSON.parse(c.body).q);
  check('repeated chorus line translated once', sent.filter(s => s === 'Hold on, hold on').length === 1 && sent.length === 4, JSON.stringify(sent));
  check('google key + target he', g1[0].url.includes('key=gkey456') && JSON.parse(g1[0].body).target === 'he');
  check('he lines are rtl', await page.$eval('#lyrics .he', e => e.dir === 'rtl' && e.lang === 'he'));
  await new Promise(r => setTimeout(r, 600));
  await page.screenshot({ path: path.join(shots, '2-playing.png') });

  // 5. Song moves on → highlight moves (playing state interpolates)
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 22500));
  await until(() => document.querySelector('#lyrics .line.now .en')?.textContent === 'The night is warm and still');
  check('highlight moves to 22s line', true);
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 25500, true));
  await until(() => document.querySelector('#lyrics .line.now .en')?.textContent === 'Hold on, hold on' && document.querySelector('#lyrics .line.now').dataset.i === '5', 3000);
  check('while playing, highlight advances between polls', true);

  // 5b. Pause/play and previous/next buttons
  await until(() => !document.getElementById('playBtn').classList.contains('paused'));
  check('play button shows Pause while playing', (await page.$eval('#playBtn', e => e.getAttribute('aria-label'))) === 'Pause');
  await page.click('#playBtn');
  await until(() => document.getElementById('playBtn').classList.contains('paused'));
  check('Pause → PUT pause, button turns to Play', (await page.evaluate(() => window.__fake.controls)).includes('PUT pause'));
  await page.click('#playBtn');
  await until(() => !document.getElementById('playBtn').classList.contains('paused'));
  await page.click('#nextBtn');
  await page.click('#prevBtn');
  await until(() => (window.__fake.controls || []).includes('POST previous'));
  check('Play / Next / Previous → PUT play, POST next, POST previous',
    (await page.evaluate(() => ['PUT play', 'POST next', 'POST previous'].every(c => window.__fake.controls.includes(c)))));
  await setFake({ controlError: { status: 403, reason: 'PREMIUM_REQUIRED' } });
  await page.click('#nextBtn');
  await until(() => document.getElementById('status').textContent.includes('Premium'));
  check('free account: clear "needs Premium" message', true);
  await setFake({ controlError: { status: 404, reason: 'NO_ACTIVE_DEVICE' } });
  await page.click('#nextBtn');
  await until(() => document.getElementById('status').textContent.includes('Open Spotify'));
  check('no active device: clear message', true);
  await setFake({ controlError: null });

  // 6. Next song
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('b2', 'Second Song', 'Other Band', 180000), 3000));
  await until(() => document.querySelector('#title').textContent === 'Second Song' && document.querySelector('#lyrics .he')?.textContent === 'עב: First line of the second song');
  check('new song → new lyrics + translation', true);

  // 7. Back to song A → translation comes from the cache
  const before = (await calls('https://translation.googleapis.com/')).length;
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 6000));
  await until(() => document.querySelector('#title').textContent === 'Paper Lanterns' && document.querySelector('#lyrics .he')?.textContent);
  check('saved translation reused (no Google call)', (await calls('https://translation.googleapis.com/')).length === before);

  // 8. Lyrics without timing
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('c3', 'No Timing', 'X', 100000), 1000));
  await until(() => document.querySelector('#title').textContent === 'No Timing' && document.querySelector('#lyrics .he')?.textContent);
  check('plain lyrics: translated, no highlight', !(await page.$('#lyrics .line.now')) && (await page.$eval('#status', e => e.textContent)).includes('No timing'));

  // 9. Hebrew-script song → no Google call
  const before2 = (await calls('https://translation.googleapis.com/')).length;
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('d4', 'שיר', 'Y', 100000), 1000));
  await until(() => document.querySelector('#status').textContent.includes('not in English'));
  check('non-English (script) song not sent to Google', (await calls('https://translation.googleapis.com/')).length === before2);

  // 10. Spanish (Latin script) → only the first lines are sent, no Hebrew shown
  await setFake({ googleLang: 'es' });
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('e5', 'Cancion', 'Z', 100000), 1000));
  await until(() => document.querySelector('#title').textContent === 'Cancion' && document.querySelector('#status').textContent.includes('not in English'));
  check('Spanish song: no Hebrew shown', await page.$$eval('#lyrics .he', hs => hs.every(h => !h.textContent)));
  await setFake({ googleLang: 'en' });

  // 11. No lyrics found
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('f6', 'Unknown Song', 'Nobody', 100000), 1000));
  await until(() => document.getElementById('lyrics').textContent.includes('No lyrics found'));
  check('no lyrics message', true);

  // 12. Expired token → refreshed, keeps going
  await setFake({ expiredOnce: true });
  await page.evaluate(() => localStorage.setItem('hebrewSpotify-expires', '0'));
  await until(() => window.__fake.calls.some(c => c.body.includes('grant_type=refresh_token')));
  await until(() => window.__fake.calls.some(c => c.auth === 'Bearer A2'));
  check('token refreshed with refresh token', true);

  // 13. Reload keeps the login
  await page.reload({ waitUntil: 'load' });
  await until(() => !document.getElementById('player').hidden);
  check('login survives reload', true);

  // 13b. A login from before the playback buttons (no saved scopes) must connect again, once
  const savedLogin = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(k => /^hebrewSpotify-(access|expires|refresh|scopes)$/.test(k)).map(k => [k, localStorage.getItem(k)])));
  await page.evaluate(() => localStorage.removeItem('hebrewSpotify-scopes'));
  await page.reload({ waitUntil: 'load' });
  await until(() => !document.getElementById('connect').hidden);
  check('old login → connect again, with a message about the new buttons',
    (await page.$eval('#connectMsg', e => e.textContent)).includes('connect to Spotify again') && !(await page.evaluate(() => localStorage.getItem('hebrewSpotify-refresh'))));
  await page.evaluate(l => { for (const [k, v] of Object.entries(l)) localStorage.setItem(k, v); }, savedLogin);
  await page.reload({ waitUntil: 'load' });
  await until(() => !document.getElementById('player').hidden);

  // 14. Settings from the player
  await page.click('#openSetup');
  check('settings open from player with values', (await page.$eval('#clientId', e => e.value)) === 'client123' && await page.$eval('#setupExtra', e => !e.hidden));
  await page.click('#cancelSetup');
  check('back to player', await page.$eval('#player', e => !e.hidden));

  // 15. No key → free Google Translate
  await page.evaluate(() => localStorage.removeItem('hebrewSpotify-googleKey'));
  await setFake({ lyrics: { 'Second Song': SONG_B } });
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('g7', 'Second Song', 'Other Band', 180000), 3000));
  await until(() => document.querySelector('#title').textContent === 'Second Song' && document.querySelector('#lyrics .he')?.textContent);
  const freeHe = await page.$$eval('#lyrics .he', hs => hs.map(h => h.textContent));
  check('no key: free Google Translate, one request, lines matched',
    freeHe[0] === 'חינם: First line of the second song' && freeHe[1] === 'חינם: Last line'
    && (await calls('https://translate.googleapis.com/')).length === 1, JSON.stringify(freeHe));

  // Desktop screenshot
  await page.setViewport({ width: 1100, height: 760 });
  await setFake({ lyrics: { 'Paper Lanterns': SONG_A } });   // the reload reset the fake world
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 10000));
  await until(() => document.querySelector('#title').textContent === 'Paper Lanterns' && document.querySelector('#lyrics .line.now'), 5000);
  await new Promise(r => setTimeout(r, 800));
  await page.screenshot({ path: path.join(shots, '3-desktop.png') });

  check('no page errors', errors.length === 0, errors.join(' | '));

  // 16. Android app: no Capacitor emulator here, so a fake bridge stands in for SpotifyAuthPlugin.java
  const app = await browser.newPage();
  await app.setViewport({ width: 400, height: 800 });
  app.on('pageerror', e => errors.push('app: ' + e.message));
  await app.evaluateOnNewDocument(fakeWorld);
  await app.evaluateOnNewDocument(() => {
    window.__native = [];
    window.__nativeHttp = [];
    window.Capacitor = { isNativePlatform: () => true, Plugins: { SpotifyAuth: {
      login: async opts => { window.__native.push(opts); return { accessToken: 'NA1', expiresIn: 3600, refreshToken: 'NR1' }; },
    }, CapacitorHttp: {   // stands in for Capacitor's native HTTP: answers from the fake world's fetch
      request: async o => { window.__nativeHttp.push(o.url); window.__nativeUA = o.headers && o.headers['User-Agent'];
        if (window.__googleSorry) return { status: 200, data: '<!DOCTYPE html><html>sorry</html>' };
        const r = await fetch(o.url, { method: o.method, headers: o.headers, body: new URLSearchParams(o.data).toString() });
        return { status: r.status, data: await r.text() }; },
    } } };
  });
  await app.goto(base, { waitUntil: 'load' });
  await app.evaluate(() => localStorage.clear());   // same browser as the web tests: forget their login
  await app.reload({ waitUntil: 'load' });
  check('app: connect screen first', await app.$eval('#connect', e => !e.hidden));
  await app.click('#login');
  await app.waitForFunction(() => !document.getElementById('player').hidden, { timeout: 4000 });
  const nat = await app.evaluate(() => ({ calls: window.__native, access: localStorage.getItem('hebrewSpotify-access'), refresh: localStorage.getItem('hebrewSpotify-refresh'),
    web: window.__fake.calls.filter(c => c.url.includes('accounts.spotify.com')).length }));
  check('app: native Spotify login with the app redirect + scopes, tokens saved',
    nat.calls.length === 1 && nat.calls[0].redirectUri === 'hebrewlyrics://callback' && nat.calls[0].clientId === '3e269e58b30a4d5ca278541b7785b871'
    && nat.calls[0].scopes.includes('user-read-currently-playing') && nat.access === 'NA1' && nat.refresh === 'NR1' && nat.web === 0, JSON.stringify(nat));
  await app.waitForFunction(() => window.__fake.calls.some(c => c.auth === 'Bearer NA1'), { timeout: 4000 });
  check('app: polls Spotify with the native token', true);
  await app.evaluate((lyr, p) => { window.__fake.lyrics = lyr; window.__fake.playing = p; },
    { 'Paper Lanterns': SONG_A }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 15000));
  await app.waitForFunction(() => window.__nativeHttp.some(u => u.includes('translate_a/single')), { timeout: 6000 });
  await app.waitForFunction(() => document.querySelector('#lyrics .he') && document.querySelector('#lyrics .he').textContent.trim(), { timeout: 6000 });
  check('app: translation goes through native HTTP and shows Hebrew', true);
  check('app: native translate sends the WebView User-Agent (not Dalvik)',
    await app.evaluate(() => window.__nativeUA === navigator.userAgent && !!navigator.userAgent));
  // phone Back closes the settings screen instead of leaving the app
  await app.click('#openSetup');
  check('app: settings open', await app.$eval('#setup', e => !e.hidden));
  await app.goBack().catch(() => {});
  await app.waitForFunction(() => document.getElementById('setup').hidden && !document.getElementById('player').hidden, { timeout: 4000 });
  check('app: Back closes settings, back on the player', true);
  await app.click('#openSetup');
  await app.click('#cancelSetup');
  await app.waitForFunction(() => document.getElementById('setup').hidden, { timeout: 4000 });
  check('app: Cancel still closes settings', !(await app.evaluate(() => history.state && history.state.setup)));
  await app.evaluate(() => { localStorage.clear(); window.Capacitor.Plugins.SpotifyAuth.login = async () => { throw Object.assign(new Error('Login cancelled'), { code: 'CANCELLED' }); }; });
  await app.reload({ waitUntil: 'load' });
  await app.evaluate(() => { window.Capacitor.Plugins.SpotifyAuth.login = async () => { throw Object.assign(new Error('Login cancelled'), { code: 'CANCELLED' }); }; });
  await app.click('#login');
  await app.waitForFunction(() => document.getElementById('connectMsg').textContent === 'Login cancelled.', { timeout: 4000 });
  check('app: cancelled login shows a message', true);
  check('no page errors in the app', errors.length === 0, errors.join(' | '));
} catch (e) {
  console.log('FAIL ' + e.message);
  failed++;
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
