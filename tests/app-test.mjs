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
    calls: [],               // every request: {url, body, method}
    wake: 0,                 // screen wake locks held
    googleLang: 'en',
    expiredOnce: false,
  };
  const json = (status, obj, headers = {}) => new Response(obj === undefined ? null : JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: {
    request: async () => { w.wake++; return { release: async () => { w.wake--; } }; } } });
  const S = 'https://api.spotify.com/v1/';
  window.fetch = async (input, opts = {}) => {
    const url = String(input);
    const body = opts.body ? String(opts.body) : '';
    const method = opts.method || 'GET';
    w.calls.push({ url, body, method, auth: opts.headers && opts.headers.Authorization });
    if (url.startsWith('https://accounts.spotify.com/api/token')) {
      const p = new URLSearchParams(body);
      if (p.get('grant_type') === 'authorization_code') return json(200, { access_token: 'A1', expires_in: 3600, refresh_token: 'R1' });
      if (p.get('grant_type') === 'refresh_token') return json(200, { access_token: 'A2', expires_in: 3600 });
      return json(400, { error: 'bad' });
    }
    if (url === S + 'me/player') {   // playback state
      if (w.expiredOnce) { w.expiredOnce = false; return json(401, { error: { status: 401 } }); }
      if (w.notListed) return json(403, { error: { status: 403, message: 'Check settings on developer.spotify.com/dashboard, the user may not be registered.' } });
      if (!w.playing) return new Response(null, { status: 204 });
      return json(200, { ...w.playing, shuffle_state: !!w.shuffle, repeat_state: w.repeat || 'off',
        device: { volume_percent: w.volume ?? 50, supports_volume: w.supportsVolume ?? true } });
    }
    if (url.startsWith(S + 'me/player/recently-played')) return json(200, { items: (w.recent || []).map(track => ({ track, played_at: '2026-12-20T08:00:00Z', context: w.recentContext || null })) });
    if (url === S + 'me/player/devices') return json(200, { devices: w.devices || [] });
    if (url.startsWith(S + 'search?')) { w.searches = (w.searches || []).concat(url); return json(200, { tracks: { items: w.searchResults || [] } }); }
    if (url.startsWith(S + 'me/library/contains?')) return json(200, [!!w.liked]);
    if (url.startsWith(S + 'me/library?')) { w.liked = method === 'PUT'; return json(200, {}); }
    if (url === S + 'me') return json(200, { id: 'me1', display_name: 'Me' });
    if (url.startsWith(S + 'me/playlists')) return json(200, { items: w.playlists || [], next: null });
    const songs = url.match(/^https:\/\/api\.spotify\.com\/v1\/(?:playlists\/([^/]+)\/items|me\/(tracks))\?limit=(\d+)&offset=(\d+)$/);
    if (songs) {   // a playlist's songs are under `item`, Liked Songs under `track`
      const all = (w.listSongs || {})[songs[1] || 'liked'], from = Number(songs[4]), to = from + Number(songs[3]);
      if (!all) return json(403, { error: { status: 403, message: 'Forbidden' } });
      return json(200, { items: all.slice(from, to).map(t => songs[1] ? { item: t } : { track: t }), next: to < all.length ? 'more' : null });
    }
    const pl = url.match(/^https:\/\/api\.spotify\.com\/v1\/playlists\/([^/]+)\/items$/);
    if (pl && method === 'POST') { w.added = (w.added || []).concat({ id: pl[1], body }); return json(201, { snapshot_id: 's1' }); }
    if (url.startsWith('https://lrclib.net/api/')) {
      const q = new URL(url).searchParams;
      const rec = w.lyrics[q.get('track_name')];
      if (url.includes('/api/get')) return rec ? json(200, rec) : json(404, { code: 404 });
      return json(200, rec ? [rec] : []);
    }
    const ctl = url.match(/^https:\/\/api\.spotify\.com\/v1\/me\/player\/(pause|play|next|previous|seek|shuffle|repeat|volume)(\?.*)?$/);
    if (ctl) {
      w.controls = (w.controls || []).concat(method + ' ' + ctl[1] + (ctl[2] || ''));
      if (body) w.playBodies = (w.playBodies || []).concat(body);
      if (w.controlError) return json(w.controlError.status, { error: { status: w.controlError.status, message: 'x', reason: w.controlError.reason } });
      const q = new URLSearchParams(ctl[2] || '');
      if (w.playing && (ctl[1] === 'pause' || ctl[1] === 'play')) w.playing = { ...w.playing, is_playing: ctl[1] === 'play' };
      if (w.playing && ctl[1] === 'seek') w.playing = { ...w.playing, progress_ms: Number(q.get('position_ms')) };
      if (ctl[1] === 'shuffle') w.shuffle = q.get('state') === 'true';
      if (ctl[1] === 'repeat') w.repeat = q.get('state');
      if (ctl[1] === 'volume') w.volume = Number(q.get('volume_percent'));
      return new Response(null, { status: 204 });
    }
    if (url.startsWith('https://translate.googleapis.com/translate_a/single')) {
      const q = new URLSearchParams(body).get('q');
      const segs = q.split('\n').map((line, i, all) => ['עב: ' + line + (i < all.length - 1 ? '\n' : ''), line]);
      return json(200, [segs, null, w.googleLang]);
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
  check('guide link in settings and on connect', (await page.$$eval('a.guide-link', a => a.map(x => x.href))).filter(h => h.endsWith('/hebrewSpotify/guide.html')).length === 2);
  check('guide link normal while a Client ID is there', await page.$eval('#setupGuide', e => getComputedStyle(e).fontWeight === '400'));
  await page.click('#clientId', { clickCount: 3 });
  await page.keyboard.press('Backspace');
  check('guide link bold while the Client ID box is empty', await page.$eval('#setupGuide', e => getComputedStyle(e).fontWeight === '800'));
  await page.click('#saveSetup');
  await page.click('#openSetup2');
  check('empty Client ID = built-in app', (await page.$eval('#clientId', e => e.value)) === '3e269e58b30a4d5ca278541b7785b871');
  await page.$eval('#clientId', e => { e.value = ''; });
  await page.type('#clientId', 'client123');
  check('no Google key box in Settings', !(await page.$('#googleKey')));
  await page.evaluate(() => localStorage.setItem('hebrewSpotify-googleKey', 'old'));   // saved by an older version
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
    && au.get('redirect_uri') === base && au.get('scope').includes('user-read-currently-playing') && ['user-modify-playback-state', 'user-library-read', 'user-library-modify', 'user-read-recently-played', 'playlist-read-private', 'playlist-modify-private', 'playlist-modify-public'].every(x => au.get('scope').split(' ').includes(x)));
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
  // ▶ with nothing playing: the last song played, on a device with Spotify open
  check('play button works with nothing playing', await page.$eval('#playBtn', b => !b.disabled));
  await setFake({ recent: [track('r1', 'Last Song', 'Band', 150000)], recentContext: { uri: 'spotify:playlist:p9' }, devices: [] });
  await page.click('#playBtn');
  await until(() => document.querySelector('#status').textContent.includes('Open Spotify'));
  check('no device open: asks to open Spotify', true);
  await setFake({ devices: [{ id: 'tv1', type: 'TV', is_active: false }, { id: 'ph1', type: 'Smartphone', is_active: false }], controls: [], playBodies: [] });
  await page.click('#playBtn');
  await until(() => (window.__fake.controls || []).length);
  check('plays the last song, in its playlist, on the phone', await page.evaluate(() =>
    window.__fake.controls[0] === 'PUT play?device_id=ph1' && JSON.parse(window.__fake.playBodies[0]).context_uri === 'spotify:playlist:p9' && JSON.parse(window.__fake.playBodies[0]).offset.uri === 'spotify:track:r1'));
  await setFake({ recent: [], recentContext: null, devices: [], controls: [], playBodies: [] });

  // 4. A song starts, paused at 15s → third line is the current one
  await setFake({ lyrics: { 'Paper Lanterns': SONG_A, 'Second Song': SONG_B, 'No Timing': SONG_PLAIN, 'שיר': SONG_HEB, 'Cancion': SONG_ES } });
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 15000));
  await until(() => document.querySelectorAll('#lyrics .he').length && [...document.querySelectorAll('#lyrics .he')].every(e => e.textContent));
  const lines = await page.$$eval('#lyrics .line', ls => ls.map(l => ({ en: l.querySelector('.en')?.textContent, he: l.querySelector('.he')?.textContent, now: l.classList.contains('now'), gap: l.classList.contains('gap') })));
  check('6 rows incl. a ♪ gap', lines.length === 6 && lines[3].gap, JSON.stringify(lines));
  check('Hebrew under each English line', lines[0].en === 'We light the paper lanterns' && lines[0].he === 'עב: We light the paper lanterns');
  await until(() => document.querySelector('#lyrics .line.now'));
  check('current line follows the song (15s → "Hold on")', (await page.$eval('#lyrics .line.now .en', e => e.textContent)) === 'Hold on, hold on');
  check('the line being sung: bold and bigger words, no frame', await page.evaluate(() => {
    const now = getComputedStyle(document.querySelector('#lyrics .line.now')), en = e => getComputedStyle(document.querySelector(e + ' .en')), he = e => getComputedStyle(document.querySelector(e + ' .he'));
    const other = '#lyrics .line:not(.now):not(.gap)', cur = '#lyrics .line.now';
    return now.boxShadow === 'none' && now.borderLeftWidth === '0px' && now.backgroundColor === 'rgba(0, 0, 0, 0)'
      && [en, he].every(f => f(cur).fontWeight === '800' && parseFloat(f(cur).fontSize) > parseFloat(f(other).fontSize) * 1.25);
  }));
  check('title shown', (await page.$eval('#title', e => e.textContent)) === 'Paper Lanterns');
  const g1 = await calls('https://translate.googleapis.com/');
  const sent = g1.flatMap(c => new URLSearchParams(c.body).get('q').split('\n'));
  check('repeated chorus line translated once', sent.filter(s => s === 'Hold on, hold on').length === 1 && sent.length === 4, JSON.stringify(sent));
  check('translated to Hebrew without a key; a key saved by an older version is removed', g1[0].url.includes('tl=he') && !g1[0].url.includes('key=') && await page.evaluate(() => localStorage.getItem('hebrewSpotify-googleKey') === null));
  check('he lines are rtl', await page.$eval('#lyrics .he', e => e.dir === 'rtl' && e.lang === 'he'));
  await new Promise(r => setTimeout(r, 600));
  await page.screenshot({ path: path.join(shots, '2-playing.png') });
  const barAtBottom = () => page.evaluate(() => Math.abs(document.getElementById('now').getBoundingClientRect().bottom - innerHeight) < 1);
  check('song + controls bar at the bottom of the screen', await barAtBottom());
  await until(() => { const l = document.querySelector('#lyrics .line.now').getBoundingClientRect(); return l.top >= 0 && l.bottom <= document.getElementById('now').getBoundingClientRect().top; });
  check('the line being sung is not hidden behind the bar', true);

  // 5. Song moves on → highlight moves (playing state interpolates)
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 22500));
  await until(() => document.querySelector('#lyrics .line.now .en')?.textContent === 'The night is warm and still');
  check('highlight moves to 22s line', true);
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 25500, true));
  await until(() => document.querySelector('#lyrics .line.now .en')?.textContent === 'Hold on, hold on' && document.querySelector('#lyrics .line.now').dataset.i === '5', 3000);
  check('while playing, highlight advances between polls', true);

  // 5a. Control buttons are big enough to tap and fit a narrow phone (360px) without overflow
  await page.setViewport({ width: 360, height: 760, deviceScaleFactor: 1 });
  const ctlBox = await page.evaluate(() => {
    const bs = [...document.querySelectorAll('#controls .ctl')].filter(b => !b.hidden).map(b => b.getBoundingClientRect());
    return { min: Math.min(...bs.map(r => Math.min(r.width, r.height))), maxRight: Math.max(...bs.map(r => r.right)),
      play: document.getElementById('playBtn').getBoundingClientRect().width, rows: new Set(bs.map(r => Math.round((r.top + r.bottom) / 2))).size,
      scroll: document.documentElement.scrollWidth };
  });
  check('control buttons are at least 44px and fit at 360px (2 rows)', ctlBox.min >= 44 && ctlBox.play >= 52 && ctlBox.maxRight <= 360 && ctlBox.scroll <= 360 && ctlBox.rows === 2);
  check('the bar is compact on a phone', await page.evaluate(() => document.getElementById('now').offsetHeight <= 166), String(await page.$eval('#now', e => e.offsetHeight)));
  await page.screenshot({ path: path.join(shots, '2b-controls-360.png') });
  await page.setViewport({ width: 420, height: 860, deviceScaleFactor: 1 });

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

  // 5c. Tap a line → jump there; hold a word → its translation in a bubble (no jump)
  const centre = sel => page.$eval(sel, e => e.scrollIntoView({ block: 'center' }));   // not under the sticky bar
  await centre('#lyrics .line[data-i="0"]');
  await page.click('#lyrics .line[data-i="0"] .he');
  await until(() => (window.__fake.controls || []).includes('PUT seek?position_ms=5000'));
  check('tap a line → seek to its time', true);
  const word = '#lyrics .line[data-i="1"] .en .w:nth-of-type(2)';
  check('lyric words are in their own spans', (await page.$eval(word, e => e.textContent)) === 'send');
  await centre(word);
  await page.hover(word);
  await page.mouse.down();
  await new Promise(r => setTimeout(r, 650));
  await page.mouse.up();
  await until(() => !document.getElementById('wordTip').hidden && document.querySelector('#wordTip .w-he').textContent === 'עב: send');
  check('hold a word → bubble with its Hebrew translation', true);
  check('holding a word does not jump the song', !(await page.evaluate(() => window.__fake.controls.includes('PUT seek?position_ms=9500'))));
  await page.screenshot({ path: path.join(shots, '4-word.png') });
  await page.click('#title');
  await until(() => document.getElementById('wordTip').hidden);
  check('tapping elsewhere closes the bubble', true);
  await centre('#lyrics .line[data-i="2"]');
  await page.click('#lyrics .line[data-i="2"] .en .w', { button: 'right' });
  await until(() => !document.getElementById('wordTip').hidden && document.querySelector('#wordTip .w-he').textContent === 'עב: Hold');
  check('right-click a word works too', true);
  await page.click('#title');

  // 5d. Shuffle, repeat, volume
  await page.click('#shuffleBtn');
  await until(() => window.__fake.controls.includes('PUT shuffle?state=true') && document.getElementById('shuffleBtn').getAttribute('aria-pressed') === 'true');
  check('shuffle on', true);
  await page.click('#repeatBtn');
  await until(() => window.__fake.controls.includes('PUT repeat?state=context') && document.getElementById('repeatBtn').getAttribute('aria-pressed') === 'true');
  await page.click('#repeatBtn');
  await until(() => window.__fake.controls.includes('PUT repeat?state=track') && document.getElementById('repeatBtn').classList.contains('one'));
  check('repeat: off → all → this song', true);
  await page.click('#repeatBtn');
  await until(() => window.__fake.controls.includes('PUT repeat?state=off'));
  check('volume button shown when the device allows it', await page.$eval('#volBtn', e => !e.hidden));
  await page.click('#volBtn');
  await page.$eval('#volume', e => { e.value = 30; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); });
  await until(() => window.__fake.controls.includes('PUT volume?volume_percent=30'));
  check('volume slider sets the volume', true);
  await setFake({ supportsVolume: false });
  await until(() => document.getElementById('volBtn').hidden && document.getElementById('volumeRow').hidden);
  check('no volume button on a device that does not allow it', true);
  await setFake({ supportsVolume: true });

  // 5e. ♡ Liked Songs
  check('heart is empty for a song not in Liked Songs', (await page.$eval('#likeBtn', e => e.getAttribute('aria-pressed'))) === 'false');
  await page.click('#likeBtn');
  await until(() => document.getElementById('likeBtn').getAttribute('aria-pressed') === 'true');
  check('♡ saves with PUT /me/library?uris=…', (await calls('https://api.spotify.com/v1/me/library?')).some(c => c.method === 'PUT' && c.url.endsWith('uris=spotify%3Atrack%3Aa1')));
  await page.click('#likeBtn');
  await until(() => document.getElementById('likeBtn').getAttribute('aria-pressed') === 'false');
  check('♡ again removes with DELETE', (await calls('https://api.spotify.com/v1/me/library?')).some(c => c.method === 'DELETE'));

  // 5f. Add to a playlist: only the user's own and collaborative playlists
  await setFake({ playlists: [{ id: 'p1', name: 'Mine', owner: { id: 'me1' }, images: [] },
    { id: 'p2', name: 'Theirs', owner: { id: 'x' } }, { id: 'p3', name: 'Shared', owner: { id: 'x' }, collaborative: true }] });
  await page.click('#addBtn');
  await until(() => !document.getElementById('lists').hidden && document.querySelectorAll('#playlists li').length === 2);
  check('playlist list: own + collaborative only', (await page.$$eval('#playlists .name', ns => ns.map(n => n.textContent).join(','))) === 'Mine,Shared');
  await page.screenshot({ path: path.join(shots, '5-playlists.png') });
  await page.click('#playlists li button');
  await until(() => !document.getElementById('player').hidden && (window.__fake.added || []).length === 1);
  const added = await page.evaluate(() => window.__fake.added[0]);
  check('song added with POST /playlists/{id}/items', added.id === 'p1' && JSON.parse(added.body).uris[0] === 'spotify:track:a1');
  check('"Added to Mine." shown', (await page.$eval('#status', e => e.textContent)) === 'Added to Mine.');

  // 5g. Find a song: recently played (each once, translated ones marked), search, play
  await setFake({ recent: [track('b2', 'Second Song', 'Other Band', 180000), track('b2', 'Second Song', 'Other Band', 180000), track('a1', 'Paper Lanterns', 'Test Band', 200000)],
    searchResults: [track('c3', 'No Timing', 'X', 100000)] });
  await page.click('#findBtn');
  await until(() => !document.getElementById('find').hidden && document.querySelectorAll('#results li').length === 2);
  check('recently played: each song once, translated one marked',
    (await page.$$eval('#results li', ls => ls.map(l => l.querySelector('.name').textContent + (l.querySelector('.he-tag') ? '✓' : '')).join(','))) === 'Second Song,Paper Lanterns✓');
  await page.goBack();
  await until(() => document.getElementById('find').hidden && !document.getElementById('player').hidden);
  check('Back closes Find', true);
  await page.click('#findBtn');
  await page.type('#query', 'no timing');
  await until(() => document.getElementById('findTitle').hidden && document.querySelectorAll('#results li').length === 1);
  check('search asks Spotify for at most 10 tracks', (await page.evaluate(() => window.__fake.searches.at(-1))).includes('limit=10'));
  await page.screenshot({ path: path.join(shots, '6-find.png') });
  check('the bar has its own color, also in Find a song', await page.evaluate(() => {
    const bg = q => getComputedStyle(document.querySelector(q)).backgroundColor;
    return bg('#now') === bg('#find .sheet-head') && bg('#now') !== bg('body');
  }));
  await page.click('#results li button');
  await until(() => !document.getElementById('player').hidden && (window.__fake.playBodies || []).some(b => b.includes('spotify:track:c3')));
  check('tapping a song plays it (PUT /me/player/play with its uri)', true);

  // 5g2. Find a song: my playlists → a playlist's songs → play inside the playlist
  const names = () => page.$$eval('#results .name', ns => ns.map(n => n.textContent).join(','));
  const inList = Array.from({ length: 130 }, (_, i) => track('s' + i, 'List Song ' + i, 'Band', 100000));
  await setFake({ playBodies: [], playlists: [{ id: 'p1', name: 'Mine', owner: { id: 'me1' }, images: [], items: { total: 132 } }, { id: 'p2', name: 'Theirs', owner: { id: 'x' } }],
    listSongs: { p1: [null, { uri: 'spotify:local:x', name: 'File' }, ...inList], liked: [track('k1', 'Liked One', 'X', 1000), track('k2', 'Liked Two', 'X', 1000)] } });
  await page.click('#findBtn');
  await page.click('#tabLists');
  await until(() => document.querySelectorAll('#results li').length === 3);
  check('my playlists: Liked Songs first, then all playlists', (await names()) === 'Liked Songs,Mine,Theirs');
  check('playlist row shows the number of songs', (await page.$$eval('#results .sub', s => s[1].textContent)) === 'Playlist • 132 songs');
  await page.screenshot({ path: path.join(shots, '6b-my-playlists.png') });
  await page.click('#results li:nth-child(2) button');
  await until(() => document.querySelectorAll('#results .name').length === 98);
  check('playlist open: its name, no tabs, unplayable entries skipped', await page.evaluate(() =>
    document.getElementById('findTitle').textContent === 'Mine' && document.getElementById('findTabs').hidden && document.querySelector('#results .name').textContent === 'List Song 0'));
  await page.screenshot({ path: path.join(shots, '6c-playlist-songs.png') });
  await page.evaluate(() => document.querySelector('#results .more button').click());
  await until(() => document.querySelectorAll('#results .name').length === 130 && !document.querySelector('#results .more'));
  check('Show more adds the rest', true);
  await page.goBack();
  await until(() => !document.getElementById('find').hidden && document.querySelectorAll('#results li').length === 3);
  check('Back from a playlist: to the playlists', true);
  await page.click('#results li:nth-child(3) button');
  await until(() => document.querySelectorAll('#results li').length === 1 && document.getElementById('findMsg').textContent.includes('does not let apps'));
  check("a playlist Spotify hides: can still be played whole", (await names()) === 'Play the whole playlist');
  await page.click('#closeFind');
  await until(() => document.querySelectorAll('#results li').length === 3);
  await page.click('#results li:nth-child(2) button');
  await until(() => document.querySelectorAll('#results .name').length === 98);
  await page.click('#results li:nth-child(2) button');
  await until(() => !document.getElementById('player').hidden && window.__fake.playBodies.length === 1);
  check('the song plays inside its playlist, and the lyrics are back', await page.evaluate(() => {
    const b = JSON.parse(window.__fake.playBodies[0]);
    return b.context_uri === 'spotify:playlist:p1' && b.offset.uri === 'spotify:track:s1' && !(history.state && history.state.overlay);
  }));
  await page.click('#findBtn');
  await until(() => document.querySelectorAll('#results li').length === 3);
  check('the chosen tab is remembered', true);
  await page.click('#results li button');
  await until(() => document.querySelectorAll('#results .name').length === 2);
  await page.click('#results li button');
  await until(() => !document.getElementById('player').hidden && window.__fake.playBodies.length === 2);
  check('Liked Songs: plays the song and the ones after it', await page.evaluate(() => JSON.parse(window.__fake.playBodies[1]).uris.join() === 'spotify:track:k1,spotify:track:k2'));
  await page.click('#findBtn');
  await page.click('#tabRecent');
  await until(() => document.querySelectorAll('#results li').length === 2);
  await page.goBack();
  await until(() => !document.getElementById('player').hidden);

  // 5h. Screen stays on while playing, not while paused
  await until(() => window.__fake.wake === 1);
  check('screen kept on while playing', true);
  await page.click('#playBtn');
  await until(() => window.__fake.wake === 0);
  check('screen released when paused', true);
  await page.click('#playBtn');
  await until(() => window.__fake.wake === 1);

  // 5k. Karaoke: plays a karaoke version, keeps the original lyrics; 🎤 again goes back
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 30000, true));
  await until(() => document.querySelector('#title').textContent === 'Paper Lanterns' && document.querySelector('#lyrics .he')?.textContent);
  await setFake({ controls: [], playBodies: [], searchResults: [track('z1', 'Paper Moon (Karaoke)', 'Other', 190000),
    track('k1', 'Paper Lanterns (Karaoke Version)', 'Karaoke Band', 201000), track('k2', 'Paper Lanterns - Instrumental', 'Karaoke Band', 260000)] });
  const lyrBeforeK = (await calls('https://lrclib.net/')).length;
  await new Promise(r => setTimeout(r, 2800));   // a poll reads the new position
  await page.click('#karaokeBtn');
  await until(() => (window.__fake.playBodies || []).length);
  check('karaoke: plays the closest karaoke version, from the same point', await page.evaluate(() => {
    const b = JSON.parse(window.__fake.playBodies[0]); return b.uris[0] === 'spotify:track:k1' && b.position_ms >= 30000; }));
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('k1', 'Paper Lanterns (Karaoke Version)', 'Karaoke Band', 201000), 31000, true));
  await new Promise(r => setTimeout(r, 1500));
  check('karaoke: the original lyrics stay, no new lyrics search', await page.evaluate(() => document.querySelector('#title').textContent === 'Paper Lanterns'
    && document.querySelector('#karaokeBtn').getAttribute('aria-pressed') === 'true' && !!document.querySelector('#lyrics .he')?.textContent)
    && (await calls('https://lrclib.net/')).length === lyrBeforeK);
  await setFake({ playBodies: [] });
  await page.click('#karaokeBtn');
  await until(() => (window.__fake.playBodies || []).length);
  check('karaoke off: back to the original song', await page.evaluate(() => JSON.parse(window.__fake.playBodies[0]).uris[0] === 'spotify:track:a1'
    && document.querySelector('#karaokeBtn').getAttribute('aria-pressed') === 'false'));
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 32000, true));
  await setFake({ searchResults: [track('z1', 'Paper Moon (Karaoke)', 'Other', 190000)], playBodies: [] });
  await page.click('#karaokeBtn');
  await until(() => document.querySelector('#status').textContent.includes('No karaoke version'));
  check('karaoke: a clear message when there is none', await page.evaluate(() => !(window.__fake.playBodies || []).length));
  await setFake({ searchResults: [], controls: [], playBodies: [] });

  // 5i. Show Hebrew only / English only, text size
  await page.click('#openSetup');
  await page.select('#viewMode', 'he');
  check('Hebrew only: English lines hidden', await page.evaluate(() => document.body.classList.contains('view-he')
    && getComputedStyle(document.querySelector('#lyrics .line .en')).display === 'none' && getComputedStyle(document.querySelector('#lyrics .line .he')).display !== 'none'));
  await page.select('#viewMode', 'en');
  check('English only: Hebrew lines hidden', await page.evaluate(() => getComputedStyle(document.querySelector('#lyrics .line .he')).display === 'none'));
  await page.select('#viewMode', 'both');
  const setSize = (id, v) => page.$eval(id, (e, v) => { e.value = v; e.dispatchEvent(new Event('input')); }, v);
  const lineSizes = () => page.evaluate(() => ['en', 'he'].map(c => parseFloat(getComputedStyle(document.querySelector('#lyrics .line:not(.now) .' + c)).fontSize)));
  const sizes0 = await lineSizes();
  await setSize('#heSize', 200);
  let after = await lineSizes();
  check('Hebrew line 200%: only the Hebrew line grows', after[0] === sizes0[0] && Math.abs(after[1] - sizes0[1] * 2) < .1, JSON.stringify([sizes0, after]));
  await setSize('#enSize', 60);
  after = await lineSizes();
  check('original line 60%: only the original line shrinks', Math.abs(after[0] - sizes0[0] * .6) < .1 && Math.abs(after[1] - sizes0[1] * 2) < .1, JSON.stringify([sizes0, after]));
  check('line sizes are saved', await page.evaluate(() => localStorage.getItem('hebrewSpotify-size-en') === '60' && localStorage.getItem('hebrewSpotify-size-he') === '200'));
  await page.$eval('#sizePreview', e => e.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: path.join(shots, 'line-sizes-settings.png') });
  await page.click('#cancelSetup');
  await until(() => !document.getElementById('player').hidden);
  await until(() => { const l = document.querySelector('#lyrics .line.now').getBoundingClientRect(); return l.top >= 0 && l.bottom <= document.getElementById('now').getBoundingClientRect().top; });
  check('back from Settings: the line being sung is in view', true);
  await page.screenshot({ path: path.join(shots, 'line-sizes.png') });
  check('big Hebrew line: no sideways scrolling', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.evaluate(() => { for (const k of ['size-en', 'size-he']) localStorage.removeItem('hebrewSpotify-' + k); localStorage.setItem('hebrewSpotify-size', '130'); });
  await page.click('#openSetup');
  check('the old single text size still counts for both lines', await page.evaluate(() => document.getElementById('enSize').value === '130' && document.getElementById('heSize').value === '130'));
  await setSize('#enSize', 100);
  await setSize('#heSize', 100);
  await page.click('#cancelSetup');
  await until(() => !document.getElementById('player').hidden);

  // 5l. Sleep timer in Settings: pauses Spotify when the time is up
  const msLeft = () => page.evaluate(() => Number(localStorage.getItem('hebrewSpotify-sleepAt')) - Date.now());
  const endSoon = (ms = -1) => page.evaluate(ms => localStorage.setItem('hebrewSpotify-sleepAt', String(Date.now() + ms)), ms);
  await page.evaluate(p => { window.__fake.playing = p; window.__fake.controls = []; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 15000, true));
  await until(() => !document.getElementById('playBtn').classList.contains('paused'));
  await page.click('#openSetup');
  check('sleep timer is off at first', await page.$eval('#sleepTimer', e => e.value === '0'));
  await page.select('#sleepTimer', '30');
  check('sleep timer: 30 minutes from now, with the time shown', Math.abs(await msLeft() - 30 * 60000) < 5000
    && /pauses at \d\d:\d\d \(30 min left\)/.test(await page.$eval('#sleepInfo', e => e.textContent)), await page.$eval('#sleepInfo', e => e.textContent));
  await page.screenshot({ path: path.join(shots, 'sleep-settings.png') });
  await page.click('#cancelSetup');
  await until(() => !document.getElementById('player').hidden);
  check('minutes left on the settings button', await page.$eval('#openSetup', e => e.dataset.sleep === '30'));
  await page.screenshot({ path: path.join(shots, 'sleep-player.png') });
  await new Promise(r => setTimeout(r, 1500));
  check('nothing paused before the time', !(await page.evaluate(() => window.__fake.controls.includes('PUT pause'))));
  await endSoon();
  await until(() => window.__fake.controls.includes('PUT pause') && document.getElementById('status').textContent === 'Sleep timer: Spotify is paused.');
  check('time is up: Spotify paused, timer off', await page.evaluate(() => !localStorage.getItem('hebrewSpotify-sleepAt') && !document.getElementById('openSetup').dataset.sleep
    && document.getElementById('playBtn').classList.contains('paused')));
  await new Promise(r => setTimeout(r, 1500));
  check('paused once only', await page.evaluate(() => window.__fake.controls.filter(c => c === 'PUT pause').length === 1));
  await setFake({ controls: [], controlError: { status: 403, reason: 'UNKNOWN' } });
  await endSoon();
  await until(() => window.__fake.controls.includes('PUT pause') && !localStorage.getItem('hebrewSpotify-sleepAt'));
  check('already paused when the time is up: no error shown', await page.$eval('#status', e => e.textContent === 'Sleep timer: Spotify is paused.'));
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 15000, true));
  await setFake({ controls: [], controlError: { status: 403, reason: 'PREMIUM_REQUIRED' } });
  await endSoon();
  await until(() => document.getElementById('status').textContent === 'Sleep timer: That needs Spotify Premium.');
  check('could not pause: says why', true);
  await setFake({ controls: [], controlError: { status: 503 } });
  await endSoon();
  await until(() => window.__fake.controls.includes('PUT pause'));
  await setFake({ controlError: null });
  await until(() => !localStorage.getItem('hebrewSpotify-sleepAt') && window.__fake.controls.filter(c => c === 'PUT pause').length === 2, 8000);
  check('Spotify error at the end: tried again', true);
  await setFake({ controls: [] });
  await endSoon(-10 * 60000);
  await until(() => !localStorage.getItem('hebrewSpotify-sleepAt'));
  check('a timer that ended long ago (the computer slept) does not stop the music', await page.evaluate(() => !window.__fake.controls.length));
  await page.click('#openSetup');
  await page.select('#sleepTimer', '15');
  await page.select('#sleepTimer', '0');
  check('Off cancels the timer', await page.evaluate(() => !localStorage.getItem('hebrewSpotify-sleepAt') && document.getElementById('sleepInfo').textContent === 'Pauses Spotify when the time is up.'));
  await page.click('#cancelSetup');
  await until(() => !document.getElementById('player').hidden);

  // 6. Next song
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('b2', 'Second Song', 'Other Band', 180000), 3000));
  await until(() => document.querySelector('#title').textContent === 'Second Song' && document.querySelector('#lyrics .he')?.textContent === 'עב: First line of the second song');
  check('new song → new lyrics + translation', true);

  // 7. Back to song A → translation comes from the cache
  const before = (await calls('https://translate.googleapis.com/')).length;
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 6000));
  await until(() => document.querySelector('#title').textContent === 'Paper Lanterns' && document.querySelector('#lyrics .he')?.textContent);
  check('saved translation reused (no Google call)', (await calls('https://translate.googleapis.com/')).length === before);
  check('"Saved translation ✓" shown for a song already translated', (await page.$eval('#status', e => e.textContent)) === 'Saved translation ✓');

  // 7b. Another version of the same song (another Spotify track) gets its own lyrics and translation
  await page.evaluate(l => { window.__fake.lyrics['Paper Lanterns (Remastered 2011)'] = l; }, SONG_A);
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a9', 'Paper Lanterns (Remastered 2011)', 'Test Band', 200000), 6000));
  await until(() => document.querySelector('#title').textContent.startsWith('Paper Lanterns (') && document.querySelector('#lyrics .he')?.textContent);
  check('another version of a song: translated for itself', (await calls('https://translate.googleapis.com/')).length > before);
  check('...saved under its own track, lyrics too', await page.evaluate(() => !!localStorage.getItem('hebrewSpotify-tr-a9') && !!localStorage.getItem('hebrewSpotify-ly-a9')));
  const lyrBefore = (await calls('https://lrclib.net/')).length;
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 6000));
  await until(() => document.querySelector('#title').textContent === 'Paper Lanterns' && document.querySelector('#lyrics .he')?.textContent);
  check('a song played before: its saved lyrics, no lyrics request', (await calls('https://lrclib.net/')).length === lyrBefore);

  // 8. Lyrics without timing
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('c3', 'No Timing', 'X', 100000), 1000));
  await until(() => document.querySelector('#title').textContent === 'No Timing' && document.querySelector('#lyrics .he')?.textContent);
  check('plain lyrics: translated, no highlight', !(await page.$('#lyrics .line.now')) && (await page.$eval('#status', e => e.textContent)).includes('No timing'));

  // 9. Hebrew song → its own lines as Hebrew only, no Google call
  const before2 = (await calls('https://translate.googleapis.com/')).length;
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('d4', 'שיר', 'Y', 100000), 1000));
  await until(() => document.querySelector('#title').textContent === 'שיר' && document.querySelector('#lyrics .he.orig'));
  check('Hebrew song: shown as Hebrew only', await page.evaluate(() => !document.querySelector('#lyrics .en') && document.querySelector('#lyrics .he.orig').textContent === 'שלום לכולם' && document.querySelector('#lyrics .he.orig').dir === 'rtl' && !document.querySelector('#status').textContent.includes('not in English')));
  check('Hebrew song not sent to Google', (await calls('https://translate.googleapis.com/')).length === before2);
  await page.evaluate(() => document.body.classList.add('view-en'));
  check('Hebrew song still shown in English-only view', await page.$eval('#lyrics .he.orig', e => getComputedStyle(e).display !== 'none'));
  await page.evaluate(() => document.body.classList.remove('view-en'));

  // 10. A song in another language (Spanish) is translated to Hebrew too
  await setFake({ googleLang: 'es' });
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('e5', 'Cancion', 'Z', 100000), 1000));
  await until(() => document.querySelector('#title').textContent === 'Cancion' && document.querySelector('#lyrics .he')?.textContent);
  check('Spanish song: Hebrew under each line', await page.$$eval('#lyrics .line:not(.gap)', ls => ls.every(l => l.querySelector('.he').textContent)));
  check('...the original line keeps its own direction', await page.$eval('#lyrics .en', e => e.dir === 'auto'));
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

  // 12b. An account that is not on the Spotify app's user list (403 in development mode) gets a clear message
  await setFake({ notListed: true });
  // (a Client ID of the user's own was saved in step 1, so the message points to User Management)
  await until(() => document.getElementById('status').textContent.includes('add it under User Management'), 6000);
  check('refused account gets a clear message', true);
  await setFake({ notListed: false });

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

  // 15. A whole song goes to Google Translate in one request
  await setFake({ lyrics: { 'Second Song': SONG_B } });   // a song never translated before (a new artist)
  await page.evaluate(p => { window.__fake.playing = p; }, playing(track('g7', 'Second Song', 'New Artist', 180000), 3000));
  await until(() => document.querySelector('#title').textContent === 'Second Song' && document.querySelector('#artist').textContent === 'New Artist' && document.querySelector('#lyrics .he')?.textContent);
  const freeHe = await page.$$eval('#lyrics .he', hs => hs.map(h => h.textContent));
  check('Google Translate: one request, lines matched',
    freeHe[0] === 'עב: First line of the second song' && freeHe[1] === 'עב: Last line'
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
      keepAwake: async o => { window.__awake = o.on; },
      sleepTimer: async o => { (window.__sleep = window.__sleep || []).push(o.at); return { exact: !!window.__exact }; },
      allowExactAlarms: async () => { window.__exact = true; },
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
  await app.evaluate(p => { window.__fake.playing = p; }, playing(track('a1', 'Paper Lanterns', 'Test Band', 200000), 16000, true));
  await app.waitForFunction(() => window.__awake === true, { timeout: 4000 });
  check('app: keeps the screen on through the native plugin while playing', await app.evaluate(() => window.__fake.wake === 0));
  // Sleep timer: also an alarm on the phone, exact once the user allows it
  await app.click('#openSetup');
  await app.select('#sleepTimer', '30');
  await app.waitForFunction(() => !document.getElementById('sleepLate').hidden, { timeout: 4000 });
  check('app: sleep timer sets the phone alarm, and says when it may be late', await app.evaluate(() => window.__sleep.at(-1) === Number(localStorage.getItem('hebrewSpotify-sleepAt'))));
  await app.click('#sleepAllow');
  await app.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await app.waitForFunction(() => document.getElementById('sleepLate').hidden && window.__sleep.length >= 2, { timeout: 4000 });
  check('app: after allowing, the alarm is set again for the same time', await app.evaluate(() => window.__sleep.at(-1) === Number(localStorage.getItem('hebrewSpotify-sleepAt'))));
  await app.select('#sleepTimer', '0');
  check('app: Off cancels the alarm', await app.evaluate(() => window.__sleep.at(-1) === 0));
  await app.select('#sleepTimer', '15');
  await app.evaluate(() => { window.__fake.controlError = { status: 403, reason: 'PREMIUM_REQUIRED' }; localStorage.setItem('hebrewSpotify-sleepAt', String(Date.now() - 1)); });
  await app.waitForFunction(() => !localStorage.getItem('hebrewSpotify-sleepAt'), { timeout: 4000 });
  check('app: free account: the phone alarm is left to pause the music', await app.evaluate(() => window.__sleep.at(-1) > 0));
  await app.evaluate(() => { window.__fake.controlError = null; });
  await app.click('#cancelSetup');
  await app.waitForFunction(() => document.getElementById('setup').hidden, { timeout: 4000 });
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
