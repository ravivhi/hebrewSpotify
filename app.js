// Hebrew Lyrics for Spotify
// - Spotify Web API (Authorization Code + PKCE, no server): what is playing and where in the song.
// - LRCLIB (lrclib.net, free, no key): the lyrics, with a time stamp per line when it has one.
// - Google Cloud Translation v2: every lyric line into Hebrew, once, when the song starts.
//   Translations are saved per song in localStorage, so a song is only paid for once.
// Everything the user enters (Client ID, Google key) stays in this browser's localStorage.
'use strict';

const PREFIX = 'hebrewSpotify-';           // never rename these keys: saved settings/translations would be lost
const store = {
  get: k => localStorage.getItem(PREFIX + k),
  set: (k, v) => localStorage.setItem(PREFIX + k, v),
  del: k => localStorage.removeItem(PREFIX + k),
};
// The Spotify app "Hebrew Lyrics" (developer.spotify.com). A Client ID is public (PKCE, no secret); it can be changed in settings.
const DEFAULT_CLIENT_ID = '3e269e58b30a4d5ca278541b7785b871';
const clientId = () => store.get('clientId') || DEFAULT_CLIENT_ID;
// user-modify-playback-state: the pause/play and previous/next buttons (Spotify allows them on Premium only).
// The scopes a login was made with are saved ('scopes'); a login made with fewer must connect again once.
const SCOPES = 'user-read-currently-playing user-read-playback-state user-modify-playback-state';
const LEAD_MS = 150;                        // show a line a moment early: the position Spotify reports is already a bit old
const $ = id => document.getElementById(id);
// In the Android app (Capacitor) the login goes through Spotify's auth library (SpotifyAuthPlugin.java),
// which uses the Spotify app on the phone, so no password is needed.
const NATIVE = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? window.Capacitor.Plugins : null;
const NATIVE_REDIRECT = 'hebrewlyrics://callback';
const redirectUri = () => NATIVE ? NATIVE_REDIRECT : location.origin + location.pathname.replace(/index\.html$/, '');

/* ---------------- screens ---------------- */

function show(id) {
  for (const s of ['setup', 'connect', 'player']) $(s).hidden = s !== id;
}

function openSetup(fromApp) {
  $('clientId').value = clientId();
  $('googleKey').value = store.get('googleKey') || '';
  $('redirectUri').textContent = redirectUri();
  $('cancelSetup').hidden = !fromApp;
  $('setupExtra').hidden = !fromApp;
  $('setupMsg').textContent = '';
  show('setup');
  // The settings screen gets its own history entry, so the phone's Back button (and the browser's) closes it
  // instead of leaving the app.
  if (!(history.state && history.state.setup)) history.pushState({ setup: true }, '');
}

function leaveSetup() {
  if (history.state && history.state.setup) history.back();   // popstate below calls start()
  else start();
}
window.addEventListener('popstate', () => { if (!$('setup').hidden) start(); });

$('copyRedirect').onclick = () => navigator.clipboard?.writeText(redirectUri());
$('saveSetup').onclick = () => {
  const id = $('clientId').value.trim(), key = $('googleKey').value.trim();
  if (!id) { $('setupMsg').textContent = 'The Spotify Client ID is needed.'; return; }
  if (id !== clientId()) logout();   // tokens belong to the old Client ID
  store.set('clientId', id);
  if (key) store.set('googleKey', key); else store.del('googleKey');
  leaveSetup();
};
$('cancelSetup').onclick = () => leaveSetup();
for (const id of ['clientId', 'googleKey']) $(id).addEventListener('input', () => { $('setupMsg').textContent = ''; });
$('openSetup').onclick = () => openSetup(true);
$('openSetup2').onclick = () => openSetup(true);
$('clearCache').onclick = () => {
  let n = 0;
  for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX + 'tr-')) { localStorage.removeItem(k); n++; }
  $('setupMsg').textContent = `Cleared ${n} saved song${n === 1 ? '' : 's'}.`;
};
$('logout').onclick = () => { logout(); $('setupMsg').textContent = 'Disconnected.'; };
$('login').onclick = () => login().catch(e => { $('connectMsg').textContent = e.code === 'CANCELLED' ? 'Login cancelled.' : e.message; });

/* ---------------- Spotify login (PKCE) ---------------- */

function randomHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
}

async function pkceChallenge(verifier) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function login() {
  if (NATIVE) {
    $('connectMsg').textContent = '';
    const r = await NATIVE.SpotifyAuth.login({ clientId: clientId(), redirectUri: NATIVE_REDIRECT, scopes: SCOPES.split(' ') });
    store.set('access', r.accessToken);
    store.set('expires', String(Date.now() + ((r.expiresIn || 3600) - 60) * 1000));
    if (r.refreshToken) store.set('refresh', r.refreshToken);
    store.set('scopes', SCOPES);
    start();
    return;
  }
  const verifier = randomHex(48), state = randomHex(16);
  store.set('verifier', verifier);
  store.set('state', state);
  const p = new URLSearchParams({
    client_id: clientId(), response_type: 'code', redirect_uri: redirectUri(),
    code_challenge_method: 'S256', code_challenge: await pkceChallenge(verifier), scope: SCOPES, state,
  });
  location.assign('https://accounts.spotify.com/authorize?' + p);
}

function logout() {
  for (const k of ['access', 'expires', 'refresh', 'verifier', 'state', 'scopes']) store.del(k);
}

async function tokenRequest(params) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Spotify login failed: ' + (j.error_description || j.error || r.status));
  store.set('access', j.access_token);
  store.set('expires', String(Date.now() + (j.expires_in - 60) * 1000));
  if (j.refresh_token) store.set('refresh', j.refresh_token);
}

// Back from Spotify's login page with ?code=… (or ?error=…)
async function handleCallback() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return;
  history.replaceState(null, '', redirectUri());
  if (q.get('error')) throw new Error(q.get('error') === 'access_denied' ? 'You did not allow access.' : 'Spotify: ' + q.get('error'));
  if (!store.get('verifier') || q.get('state') !== store.get('state')) throw new Error('Login check failed. Please connect again.');
  try {
    await tokenRequest({
      grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri(),
      client_id: clientId(), code_verifier: store.get('verifier'),
    });
    store.set('scopes', SCOPES);
  } finally {
    store.del('verifier');
    store.del('state');
  }
}

async function accessToken() {
  if (store.get('access') && Date.now() < Number(store.get('expires'))) return store.get('access');
  if (!store.get('refresh')) return null;
  try {
    await tokenRequest({ grant_type: 'refresh_token', refresh_token: store.get('refresh'), client_id: clientId() });
  } catch (e) {
    if (e instanceof TypeError) throw e;   // offline: keep the refresh token and try again later
    logout();
    return null;
  }
  return store.get('access');
}

/* ---------------- what is playing ---------------- */

const play = { trackId: null, progress: 0, at: 0, playing: false, duration: 0, lines: [], synced: false, current: -1 };
let pollTimer = 0, loadSeq = 0, userScrollUntil = 0;

function setStatus(text) { $('status').textContent = text || ''; }

async function poll() {
  clearTimeout(pollTimer);
  let delay = 1000;
  try {
    const token = await accessToken();
    if (!token) { show('connect'); return; }
    const r = await fetch('https://api.spotify.com/v1/me/player/currently-playing', { headers: { Authorization: 'Bearer ' + token } });
    if (r.status === 401) { store.del('access'); delay = 300; }
    else if (r.status === 429) { delay = (Number(r.headers.get('Retry-After')) || 5) * 1000; }
    else if (r.status === 204) { idle('Nothing is playing on Spotify right now.'); delay = 3000; }
    else if (!r.ok) { setStatus('Spotify error ' + r.status + ', trying again…'); delay = 5000; }
    else {
      const j = await r.json();
      onPlayback(j);
      if (!j.is_playing) delay = 2500;
    }
  } catch (e) {
    setStatus('No connection, trying again…');
    delay = 5000;
  }
  pollTimer = setTimeout(poll, delay);
}

function idle(text) {
  play.playing = false;
  showPlaying();
  if (play.trackId !== null) {
    play.trackId = null;
    loadSeq++;
    $('title').textContent = '…';
    $('artist').textContent = '';
    $('art').removeAttribute('src');
    $('barFill').style.width = '0';
  }
  setStatus('');
  message(text);
}

function onPlayback(j) {
  if (!j.item || j.currently_playing_type !== 'track') {
    idle(j.currently_playing_type === 'episode' ? 'A podcast is playing. Lyrics are for songs only.' : 'Nothing is playing on Spotify right now.');
    return;
  }
  const t = j.item;
  play.progress = j.progress_ms || 0;
  play.at = performance.now();
  play.playing = !!j.is_playing;
  play.duration = t.duration_ms || 0;
  if ((t.id || t.uri) !== play.trackId) loadTrack(t);
  showPlaying();
}

/* ---------------- pause/play, previous/next ---------------- */

// Where the song is now: Spotify's last answer plus the time since, while playing.
function currentMs() { return play.progress + (play.playing ? performance.now() - play.at : 0); }

function showPlaying() {
  const b = $('playBtn');
  b.classList.toggle('paused', !play.playing);
  b.setAttribute('aria-label', play.playing ? 'Pause' : 'Play');
  for (const id of ['playBtn', 'prevBtn', 'nextBtn']) $(id).disabled = play.trackId === null;
}

const CONTROLS = {
  pause: ['PUT', 'pause'], play: ['PUT', 'play'], next: ['POST', 'next'], previous: ['POST', 'previous'],
};

async function control(action) {
  const [method, path] = CONTROLS[action];
  try {
    let token = await accessToken();
    if (!token) { show('connect'); return; }
    let r = await fetch('https://api.spotify.com/v1/me/player/' + path, { method, headers: { Authorization: 'Bearer ' + token } });
    if (r.status === 401) {   // expired between polls: refresh once and try again
      store.del('access');
      token = await accessToken();
      if (!token) { show('connect'); return; }
      r = await fetch('https://api.spotify.com/v1/me/player/' + path, { method, headers: { Authorization: 'Bearer ' + token } });
    }
    if (r.ok) {
      if (action === 'pause' || action === 'play') {
        play.progress = currentMs();
        play.at = performance.now();
        play.playing = action === 'play';
        showPlaying();
      }
      setStatus('');
    } else {
      const j = await r.json().catch(() => ({}));
      const reason = j.error && j.error.reason;
      setStatus(reason === 'PREMIUM_REQUIRED' || r.status === 403 && !reason ? 'Pause/play and skipping need Spotify Premium.'
        : r.status === 404 ? 'Open Spotify on one of your devices first.'
        : 'Spotify did not accept that (' + r.status + ').');
    }
  } catch (e) {
    setStatus('No connection, try again.');
  }
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, 500);   // show Spotify's real state soon after
}

$('playBtn').onclick = () => control(play.playing ? 'pause' : 'play');
$('prevBtn').onclick = () => control('previous');
$('nextBtn').onclick = () => control('next');

/* ---------------- lyrics ---------------- */

async function lrclib(path, params) {
  const r = await fetch('https://lrclib.net/api/' + path + '?' + new URLSearchParams(params));
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('lyrics service ' + r.status);
  return r.json();
}

// "Song - Remastered 2011" / "Song (feat. X)" → "Song"
function cleanTitle(t) {
  return t.replace(/\s+-\s+.*$/, '').replace(/\s*[([](feat|ft|with)\.?\s[^)\]]*[)\]]/i, '').trim() || t;
}

async function findLyrics(track, artist, album, seconds) {
  const exact = await lrclib('get', { track_name: track, artist_name: artist, album_name: album, duration: Math.round(seconds) });
  if (exact && (exact.syncedLyrics || exact.plainLyrics || exact.instrumental)) return exact;
  const list = (await lrclib('search', { track_name: cleanTitle(track), artist_name: artist })) || [];
  const close = list.filter(x => Math.abs((x.duration || 0) - seconds) <= 5);
  const pool = close.length ? close : list;
  return pool.find(x => x.syncedLyrics) || pool.find(x => x.plainLyrics || x.instrumental) || null;
}

// LRC "[01:02.50] text" → [{t: 62500, en: 'text'}]; lines without text stay as gaps (instrumental breaks)
function parseLyrics(l) {
  if (l.syncedLyrics) {
    const out = [];
    for (const raw of l.syncedLyrics.split(/\r?\n/)) {
      const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      if (!stamps.length) continue;
      const en = raw.replace(/\[\d+:\d+(?:\.\d+)?\]/g, '').trim();
      for (const s of stamps) out.push({ t: Math.round((Number(s[1]) * 60 + Number(s[2])) * 1000), en });
    }
    out.sort((a, b) => a.t - b.t);
    while (out.length && !out[0].en) out.shift();
    if (out.some(x => x.en)) return { lines: out, synced: true };
  }
  const lines = (l.plainLyrics || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(en => ({ t: null, en }));
  return { lines, synced: false };
}

function message(text) {
  play.lines = [];
  play.current = -1;
  const lyr = $('lyrics');
  lyr.className = '';
  lyr.innerHTML = '';
  const p = document.createElement('p');
  p.className = 'message';
  p.textContent = text;
  lyr.append(p);
}

function renderLines() {
  const lyr = $('lyrics');
  lyr.className = play.synced ? 'synced' : '';
  lyr.innerHTML = '';
  play.lines.forEach((l, i) => {
    const div = document.createElement('div');
    div.className = 'line';
    div.dataset.i = i;
    if (!l.en) { div.classList.add('gap'); div.textContent = '♪'; }
    else {
      const en = document.createElement('p'); en.className = 'en'; en.lang = 'en'; en.dir = 'ltr'; en.textContent = l.en;
      const he = document.createElement('p'); he.className = 'he'; he.lang = 'he'; he.dir = 'rtl';
      div.append(en, he);
    }
    lyr.append(div);
    l.el = div;
  });
  play.current = -1;
}

async function loadTrack(t) {
  const my = ++loadSeq;
  play.trackId = t.id || t.uri;
  play.lines = [];
  play.synced = false;
  play.current = -1;
  $('title').textContent = t.name;
  $('artist').textContent = (t.artists || []).map(a => a.name).join(', ');
  const imgs = (t.album && t.album.images) || [];
  const img = imgs.slice().sort((a, b) => a.width - b.width).find(i => i.width >= 128) || imgs[0];
  if (img) $('art').src = img.url; else $('art').removeAttribute('src');
  setStatus('');
  message('Looking for the lyrics…');

  let found;
  try {
    found = await findLyrics(t.name, (t.artists[0] || {}).name || '', (t.album || {}).name || '', (t.duration_ms || 0) / 1000);
  } catch (e) {
    if (my === loadSeq) message('Could not reach the lyrics service.');
    return;
  }
  if (my !== loadSeq) return;
  if (!found) return message('No lyrics found for this song.');
  if (found.instrumental && !found.syncedLyrics && !found.plainLyrics) return message('Instrumental ♪');

  const { lines, synced } = parseLyrics(found);
  if (!lines.length) return message('No lyrics found for this song.');
  play.lines = lines;
  play.synced = synced;
  renderLines();
  if (!synced) setStatus('No timing for this song, showing all the lyrics.');

  const english = lines.map(l => l.en);
  if (/[֐-׿؀-ۿЀ-ӿ぀-ヿ一-鿿가-힯]/.test(english.join(' '))) {
    setStatus('This song is not in English, so it is not translated.');
    return;
  }
  if (!synced) setStatus('No timing for this song. Translating…'); else setStatus('Translating…');
  try {
    const map = await translate(play.trackId, english);
    if (my !== loadSeq) return;
    if (!map) { setStatus('This song is not in English, so it is not translated.'); return; }
    for (const l of play.lines) if (l.en && l.el) l.el.querySelector('.he').textContent = map[l.en] || '';
    setStatus(synced ? '' : 'No timing for this song, showing all the lyrics.');
  } catch (e) {
    if (my === loadSeq) setStatus('Translation failed: ' + e.message);
  }
}

/* ---------------- Google Translate ---------------- */

// No key: Google Translate's free public endpoint (no account, no billing; not officially supported, may be throttled).
// All lines go in one request, one per line; Google keeps the line breaks.
const FREE_TRANSLATE = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=he&dt=t';

const NOT_JSON = 'Google Translate refused the request (it answered with a web page). Try again later.';

// POST to the free endpoint. In the Android app it goes through Capacitor's native HTTP (no WebView CORS/fetch
// limits: the WebView's fetch failed there with "Failed to fetch"); on the web it is a normal fetch.
// Native HTTP must send the WebView's User-Agent: without one Android sends "Dalvik/...", and Google answers
// that with its "unusual traffic" page (a redirect to google.com/sorry) instead of the translation.
async function freeTranslatePost(q) {
  if (NATIVE && NATIVE.CapacitorHttp) {
    const r = await NATIVE.CapacitorHttp.request({ url: FREE_TRANSLATE, method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': navigator.userAgent }, data: { q } });
    let json = r.data;
    if (typeof json === 'string') { try { json = JSON.parse(json); } catch { throw new Error(NOT_JSON); } }
    if (r.status >= 200 && r.status < 300 && !Array.isArray(json)) throw new Error(NOT_JSON);
    return { status: r.status, json };
  }
  const r = await fetch(FREE_TRANSLATE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ q }).toString(),
  });
  return { status: r.status, json: r.ok ? await r.json() : null };
}

async function freeTranslate(texts) {
  const { status, json: j } = await freeTranslatePost(texts.join('\n'));
  if (status < 200 || status >= 300) throw new Error(status === 429 ? 'Google Translate is busy, try again later' : 'Google Translate error ' + status);
  const lang = j[2] || 'und';
  const lines = (j[0] || []).map(seg => seg[0] || '').join('').split('\n');
  if (lines.length !== texts.length) {
    if (texts.length === 1) return [{ translatedText: lines.join(' ').trim(), detectedSourceLanguage: lang }];
    const out = [];
    for (const t of texts) out.push((await freeTranslate([t]))[0]);   // line breaks got lost: one line at a time
    return out;
  }
  return lines.map(t => ({ translatedText: t.trim(), detectedSourceLanguage: lang }));
}

async function googleTranslate(texts) {
  const key = store.get('googleKey');
  if (!key) return freeTranslate(texts);
  const r = await fetch('https://translation.googleapis.com/language/translate/v2?key=' + encodeURIComponent(key), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: texts, target: 'he', format: 'text' }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || 'error ' + r.status);
  return j.data.translations;
}

// Returns {english line: hebrew line}, or null when the song is not in English.
// Each different line is sent once (a chorus is paid for once). The first few lines go first,
// so a song in another language costs only those lines.
async function translate(trackId, english) {
  const cacheKey = 'tr-' + trackId;
  const cached = store.get(cacheKey);
  if (cached) {
    const c = JSON.parse(cached);
    return c.lang === 'en' ? c.map : null;
  }
  const unique = [...new Set(english.filter(Boolean))];
  const map = {}, langs = {};
  const add = (chunk, out) => out.forEach((tr, k) => {
    map[chunk[k]] = tr.translatedText;
    const lang = (tr.detectedSourceLanguage || 'und').split('-')[0];
    langs[lang] = (langs[lang] || 0) + chunk[k].length;
  });
  const mainLang = () => Object.entries(langs).sort((a, b) => b[1] - a[1])[0][0];

  const first = unique.slice(0, 6);
  add(first, await googleTranslate(first));
  if (mainLang() !== 'en') {
    store.set(cacheKey, JSON.stringify({ lang: mainLang() }));
    return null;
  }
  for (let i = 6; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    add(chunk, await googleTranslate(chunk));
  }
  store.set(cacheKey, JSON.stringify({ lang: 'en', map }));
  return map;
}

/* ---------------- follow the song ---------------- */

function position() {
  const p = currentMs();
  return play.duration ? Math.min(p, play.duration) : p;
}

function currentIndex(ms) {
  let lo = 0, hi = play.lines.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (play.lines[mid].t <= ms) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

function tick() {
  if (play.trackId) {
    const pos = position();
    $('barFill').style.width = play.duration ? (100 * pos / play.duration).toFixed(2) + '%' : '0';
    if (play.synced && play.lines.length) {
      const i = currentIndex(pos + LEAD_MS);
      if (i !== play.current) {
        play.lines.forEach((l, k) => {
          l.el.classList.toggle('now', k === i);
          l.el.classList.toggle('past', k < i);
        });
        play.current = i;
        if (i >= 0 && Date.now() > userScrollUntil) {
          play.lines[i].el.scrollIntoView({ block: 'center', behavior: document.hidden ? 'auto' : 'smooth' });
        }
      }
    }
  }
  requestAnimationFrame(tick);
}

// When the user scrolls by hand, stop following the song for a few seconds
for (const ev of ['wheel', 'touchmove', 'keydown']) {
  addEventListener(ev, () => { userScrollUntil = Date.now() + 4000; }, { passive: true });
}
// Come back to the tab → ask Spotify right away
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('player').hidden) poll(); });

/* ---------------- start ---------------- */

async function start() {
  clearTimeout(pollTimer);
  try {
    await handleCallback();
  } catch (e) {
    $('connectMsg').textContent = e.message;
    show('connect');
    return;
  }
  if (!store.get('access') && !store.get('refresh')) { show('connect'); return; }
  if (store.get('scopes') !== SCOPES) {   // logged in before the pause/play buttons existed: allow them once
    logout();
    $('connectMsg').textContent = 'New: pause/play and previous/next buttons. Please connect to Spotify again to allow them.';
    show('connect');
    return;
  }
  show('player');
  if (!play.trackId) message('Connecting to Spotify…');
  poll();
}

requestAnimationFrame(tick);
start();
