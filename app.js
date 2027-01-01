// Hebrew Lyrics for Spotify
// - Spotify Web API (Authorization Code + PKCE, no server): what is playing and where in the song.
// - LRCLIB (lrclib.net, free, no key): the lyrics, with a time stamp per line when it has one.
// - Google Translate: every lyric line into Hebrew, once, when the song starts (and single words on a long press).
//   Translations are saved per song in localStorage, so a song is only sent once.
// Everything the user enters (Client ID, settings) stays in this browser's localStorage.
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
// What the app may do with the Spotify account:
// - read what is playing (and shuffle/repeat/volume), control playback (Premium only on Spotify's side),
// - the ♡ button (Liked Songs), recently played songs, adding the song to one of the user's playlists.
// The scopes a login was made with are saved ('scopes'); a login made with other scopes must connect again once.
const SCOPES = ['user-read-currently-playing', 'user-read-playback-state', 'user-modify-playback-state',
  'user-library-read', 'user-library-modify', 'user-read-recently-played',
  'playlist-read-private', 'playlist-read-collaborative', 'playlist-modify-private', 'playlist-modify-public'].join(' ');
const API = 'https://api.spotify.com/v1/';
const LEAD_MS = 150;                        // show a line a moment early: the position Spotify reports is already a bit old
const $ = id => document.getElementById(id);
// In the Android app (Capacitor) the login goes through Spotify's auth library (SpotifyAuthPlugin.java),
// which uses the Spotify app on the phone, so no password is needed.
const NATIVE = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? window.Capacitor.Plugins : null;
const NATIVE_REDIRECT = 'hebrewlyrics://callback';
const redirectUri = () => NATIVE ? NATIVE_REDIRECT : location.origin + location.pathname.replace(/index\.html$/, '');

/* ---------------- screens ---------------- */

function show(id) {
  if (id === 'player' && $('player').hidden) { play.current = -1; userScrollUntil = 0; }   // back to the lyrics: tick() centers the line being sung again
  for (const s of ['setup', 'connect', 'player', 'find', 'lists']) $(s).hidden = s !== id;
  if (id !== 'player') { keepAwake(false); hideWordTip(); }
}

// Settings, Find a song and Add to a playlist each get their own history entry, so the phone's Back button
// (and the browser's) closes them instead of leaving the app.
const OVERLAYS = ['setup', 'find', 'lists'];
function pushOverlay(name) {
  if (!(history.state && history.state.overlay)) history.pushState({ overlay: name }, '');
}
function leaveOverlay() {
  const steps = openList ? 2 : 1;   // an open playlist has its own history entry on top of Find a song
  openList = null;
  if (history.state && history.state.overlay) history.go(-steps);   // popstate below calls start()
  else start();
}
let openList = null;   // the playlist whose songs are shown in Find a song: {name, uri, path, limit}
window.addEventListener('popstate', () => {
  if (openList && !$('find').hidden) {   // Back from a playlist's songs: to the list of playlists
    openList = null;
    $('query').value = '';
    findHome();
  } else if (OVERLAYS.some(id => !$(id).hidden)) start();
});

function openSetup(fromApp) {
  $('clientId').value = clientId();
  markGuide();
  $('redirectUri').textContent = redirectUri();
  $('cancelSetup').hidden = !fromApp;
  $('setupExtra').hidden = !fromApp;
  $('setupMsg').textContent = '';
  $('viewMode').value = store.get('view') || 'both';
  $('enSize').value = lineSize('en');
  $('heSize').value = lineSize('he');
  showSleep();
  show('setup');
  pushOverlay('setup');
}

// The original line and the Hebrew line each have their own size. 'size' is the one size for both that was saved up to v17.
const lineSize = lang => Number(store.get('size-' + lang)) || Number(store.get('size')) || 100;

// Show English + Hebrew / Hebrew only / English only, and the size of each line: they apply right away.
function applyView() {
  const mode = store.get('view') || 'both';
  document.body.classList.toggle('view-he', mode === 'he');
  document.body.classList.toggle('view-en', mode === 'en');
  for (const lang of ['en', 'he']) {
    const size = lineSize(lang);
    document.body.style.setProperty(`--${lang}-scale`, String(size / 100));
    $(lang + 'SizeVal').textContent = size + '%';
  }
}
$('viewMode').onchange = () => { store.set('view', $('viewMode').value); applyView(); };
for (const lang of ['en', 'he']) $(lang + 'Size').oninput = () => { store.set('size-' + lang, $(lang + 'Size').value); applyView(); };

$('copyRedirect').onclick = () => navigator.clipboard?.writeText(redirectUri());
$('saveSetup').onclick = () => {
  const id = $('clientId').value.trim();
  // Empty = back to the built-in Spotify app. Another Client ID = the user's own Spotify app (guide.html).
  if ((id || DEFAULT_CLIENT_ID) !== clientId()) logout();   // tokens belong to the old Client ID
  if (id && id !== DEFAULT_CLIENT_ID) store.set('clientId', id); else store.del('clientId');
  leaveOverlay();
};
$('cancelSetup').onclick = () => leaveOverlay();
$('clientId').addEventListener('input', () => { $('setupMsg').textContent = ''; });
// The guide link stands out (bold) while the Client ID box is empty
const markGuide = () => $('setupGuide').classList.toggle('strong', !$('clientId').value.trim());
$('clientId').addEventListener('input', markGuide);
$('openSetup').onclick = () => openSetup(true);
$('openSetup2').onclick = () => openSetup(true);
$('clearCache').onclick = () => {
  let n = 0;
  for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX + 'tr-')) { localStorage.removeItem(k); n++; }
  for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX + 'ly-')) localStorage.removeItem(k);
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

const play = { trackId: null, uri: null, progress: 0, at: 0, playing: false, duration: 0, lines: [], synced: false, current: -1,
  shuffle: false, repeat: 'off', canVolume: false, liked: null };
let pollTimer = 0, loadSeq = 0, userScrollUntil = 0, flashTimer = 0, volDragUntil = 0;

function setStatus(text) { clearTimeout(flashTimer); $('status').textContent = text || ''; }
// A short confirmation that goes away by itself
function flash(text) {
  setStatus(text);
  flashTimer = setTimeout(() => { if ($('status').textContent === text) $('status').textContent = ''; }, 3000);
}

async function poll() {
  clearTimeout(pollTimer);
  let delay = 1000;
  try {
    const token = await accessToken();
    if (!token) { show('connect'); return; }
    // Playback state: what is playing, where in the song, and the shuffle/repeat/volume settings
    const sent = performance.now();
    const r = await fetch(API + 'me/player', { headers: { Authorization: 'Bearer ' + token } });
    if (r.status === 401) { store.del('access'); delay = 300; }
    else if (r.status === 429) { delay = (Number(r.headers.get('Retry-After')) || 5) * 1000; }
    else if (r.status === 403) {
      // In development mode Spotify refuses accounts that are not on the Spotify app's user list (at most 5)
      setStatus(clientId() === DEFAULT_CLIENT_ID
        ? 'Spotify refused this account: it is not on this app\'s user list (Spotify allows 5). Use your own Spotify app: Settings ⚙ → guide.'
        : 'Spotify refused this account: add it under User Management in your Spotify app (developer.spotify.com).');
      delay = 15000;
    }
    else if (r.status === 204) { idle('Nothing is playing on Spotify right now. Press ▶ to play your last song.'); delay = 3000; }
    else if (!r.ok) { setStatus('Spotify error ' + r.status + ', trying again…'); delay = 5000; }
    else {
      const j = await r.json();
      onPlayback(j, (performance.now() - sent) / 2);
      if (!j.is_playing) delay = 2500;
    }
  } catch (e) {
    setStatus('No connection, trying again…');
    delay = 5000;
  }
  pollTimer = setTimeout(poll, delay);
}

let statusHoldUntil = 0;   // a message about starting a song stays a few seconds, even while nothing plays
function idle(text) {
  play.playing = false;
  if (play.trackId !== null) {
    play.trackId = null;
    play.uri = null;
    loadSeq++;
    $('title').textContent = '…';
    $('artist').textContent = '';
    $('art').removeAttribute('src');
    $('barFill').style.width = '0';
  }
  showPlaying();
  if (performance.now() > statusHoldUntil) setStatus('');
  message(text);
}

// lag: about how old Spotify's position is when it arrives (half the request's round trip)
function onPlayback(j, lag = 0) {
  play.shuffle = !!j.shuffle_state;
  play.repeat = j.repeat_state || 'off';
  const d = j.device || {};
  play.canVolume = d.supports_volume !== false && typeof d.volume_percent === 'number';
  if (play.canVolume && Date.now() > volDragUntil) $('volume').value = d.volume_percent;
  if (!j.item || j.currently_playing_type !== 'track') {
    idle(j.currently_playing_type === 'episode' ? 'A podcast is playing. Lyrics are for songs only.' : 'Nothing is playing on Spotify right now.');
    return;
  }
  const t = j.item;
  let id = t.id || t.uri;
  if (karaoke) {
    if (id === karaoke.id) id = karaoke.origId;          // the karaoke version: keep the original song's lyrics
    else if (id !== karaoke.origId) endKaraoke();        // another song: karaoke is over
  }
  // Spotify's position, moved on by the time the answer took to arrive. While the same song keeps playing,
  // a difference under 0.35 s is network jitter: keep the running clock so the highlight does not jump back and forth.
  const pos = (j.progress_ms || 0) + (j.is_playing ? lag : 0);
  const steady = play.playing && j.is_playing && id === play.trackId && Math.abs(pos - currentMs()) < 350;
  if (!steady) { play.progress = pos; play.at = performance.now(); }
  play.playing = !!j.is_playing;
  play.duration = t.duration_ms || 0;
  if (id !== play.trackId) loadTrack(t);
  showPlaying();
}

/* ---------------- Spotify Web API ---------------- */

// Calls the Spotify Web API. If the token expired between polls (401), refreshes it once and tries again.
// Returns the Response, or null when the user is no longer logged in (the Connect screen is then shown).
async function spotify(method, path, body) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await accessToken();
    if (!token) { show('connect'); return null; }
    const opts = { method, headers: { Authorization: 'Bearer ' + token } };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const r = await fetch(API + path, opts);
    if (r.status !== 401 || attempt) return r;
    store.del('access');
  }
}

// A short, clear sentence for a refused request. Playback control needs Spotify Premium (403 PREMIUM_REQUIRED).
async function refusal(r, playback) {
  const j = await r.json().catch(() => ({}));
  const reason = j.error && j.error.reason;
  if (reason === 'PREMIUM_REQUIRED' || (playback && r.status === 403 && !reason)) return 'That needs Spotify Premium.';
  if (reason === 'VOLUME_CONTROL_DISALLOW') return 'This device does not let apps change its volume.';
  if (reason === 'NO_ACTIVE_DEVICE' || (playback && r.status === 404)) return 'Open Spotify on one of your devices first.';
  if (r.status === 429) return 'Spotify is busy, try again in a moment.';
  return 'Spotify did not accept that (' + ((j.error && j.error.message) || r.status) + ').';
}

/* ---------------- playback: pause/play, previous/next, seek, shuffle, repeat, volume ---------------- */

// Where the song is now: Spotify's last answer plus the time since, while playing.
function currentMs() { return play.progress + (play.playing ? performance.now() - play.at : 0); }

const canSave = () => !!play.uri && play.uri.startsWith('spotify:track:');

function showPlaying() {
  const b = $('playBtn');
  b.classList.toggle('paused', !play.playing);
  b.setAttribute('aria-label', play.playing ? 'Pause' : 'Play');
  const none = play.trackId === null;
  for (const id of ['prevBtn', 'nextBtn', 'shuffleBtn', 'repeatBtn', 'karaokeBtn']) $(id).disabled = none;
  $('karaokeBtn').setAttribute('aria-pressed', String(!!karaoke));
  $('playBtn').disabled = false;   // with nothing playing it starts the last song played
  for (const id of ['likeBtn', 'addBtn']) $(id).disabled = none || !canSave();
  $('shuffleBtn').setAttribute('aria-pressed', String(play.shuffle));
  const rb = $('repeatBtn');
  rb.setAttribute('aria-pressed', String(play.repeat !== 'off'));
  rb.classList.toggle('one', play.repeat === 'track');
  rb.setAttribute('aria-label', 'Repeat: ' + (play.repeat === 'track' ? 'this song' : play.repeat === 'context' ? 'on' : 'off'));
  $('volBtn').hidden = !play.canVolume;
  if (!play.canVolume) $('volumeRow').hidden = true;
  keepAwake(!none && play.playing && !$('player').hidden);
}

// Sends a playback command (Spotify Premium only). `after` updates the screen right away when Spotify accepts;
// a poll soon after shows Spotify's real state.
async function control(method, path, body, after) {
  try {
    const r = await spotify(method, 'me/player/' + path, body);
    if (!r) return;
    if (r.ok) { setStatus(''); if (after) after(); }
    else setStatus(await refusal(r, true));
  } catch (e) {
    setStatus('No connection, try again.');
  } finally {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, 500);
  }
}

function moveTo(ms, playing) {
  play.progress = ms;
  play.at = performance.now();
  if (playing !== undefined) play.playing = playing;
}

$('playBtn').onclick = async () => {
  if (play.trackId === null) return startLast();
  const to = !play.playing;
  if (!to) return control('PUT', 'pause', undefined, () => { moveTo(currentMs(), false); showPlaying(); });
  try {
    const r = await spotify('PUT', 'me/player/play');
    if (!r) return;
    if (r.ok) { setStatus(''); moveTo(currentMs(), true); showPlaying(); clearTimeout(pollTimer); pollTimer = setTimeout(poll, 500); }
    else if (r.status === 404) startLast();   // Spotify is not open on any device any more: start it there
    else setStatus(await refusal(r, true));
  } catch (e) { setStatus('No connection, try again.'); }
};

/* ---------------- karaoke (the user's request, 2026-12-20) ----------------
   Spotify gives apps no access to the sound, so the singing cannot be taken out of a song. Instead 🎤 plays a
   karaoke or instrumental version of the song from Spotify, from the same point, while the original song's
   lyrics, translation and timing stay on the screen. 🎤 again goes back to the original song. */
let karaoke = null;   // { origId, origUri, id } while a karaoke version plays

function endKaraoke() { karaoke = null; $('karaokeBtn').setAttribute('aria-pressed', 'false'); }

// The song's name without "(Remastered 2011)", " - Live" and the like, in lower case
const baseName = s => (s || '').replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, '').trim().toLowerCase();

async function findKaraoke(name, artist, durationMs) {
  const base = baseName(name);
  const found = new Map();
  for (const q of [base + ' ' + artist + ' karaoke', base + ' instrumental']) {
    const r = await spotify('GET', 'search?type=track&limit=10&q=' + encodeURIComponent(q));
    if (!r) return null;
    if (!r.ok) continue;
    for (const t of ((await r.json()).tracks || {}).items || []) {
      const all = (t.name + ' ' + ((t.album || {}).name || '')).toLowerCase();
      if (t.id !== play.trackId && t.uri && baseName(t.name).includes(base) && /karaoke|instrumental/.test(all)) found.set(t.id, t);
    }
  }
  // the version closest in length to the original keeps the lyrics timing best
  return [...found.values()].sort((a, b) => Math.abs(a.duration_ms - durationMs) - Math.abs(b.duration_ms - durationMs))[0] || null;
}

$('karaokeBtn').onclick = async () => {
  if (play.trackId === null) return;
  const at = Math.round(currentMs());
  try {
    if (karaoke) {   // back to the original song
      const uri = karaoke.origUri;
      const r = await spotify('PUT', 'me/player/play', { uris: [uri], position_ms: at });
      if (!r) return;
      if (!r.ok) return setStatus(await refusal(r, true));
      endKaraoke();
      flash('Back to the original song.');
      return;
    }
    if (!play.uri) return;
    setStatus('Looking for a karaoke version…');
    const k = await findKaraoke($('title').textContent, ($('artist').textContent.split(',')[0] || '').trim(), play.duration);
    if (!k) return setStatus('No karaoke version of this song on Spotify.');
    karaoke = { origId: play.trackId, origUri: play.uri, id: k.id };
    const r = await spotify('PUT', 'me/player/play', { uris: [k.uri], position_ms: Math.min(at, Math.max(0, (k.duration_ms || at) - 1000)) });
    if (!r) { endKaraoke(); return; }
    if (!r.ok) { endKaraoke(); return setStatus(await refusal(r, true)); }
    $('karaokeBtn').setAttribute('aria-pressed', 'true');
    flash('🎤 Karaoke: ' + k.name);
    clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, 800);
  } catch (e) { setStatus('No connection, try again.'); }
};

// The device to play on: the active one, else this phone, else any device with Spotify open.
async function pickDevice() {
  const r = await spotify('GET', 'me/player/devices');
  if (!r || !r.ok) return null;
  const ds = ((await r.json()).devices || []).filter(d => d.id && !d.is_restricted);
  return ds.find(d => d.is_active) || ds.find(d => d.type === 'Smartphone') || ds[0] || null;
}

function holdStatus(text) { setStatus(text); statusHoldUntil = performance.now() + 6000; }

// ▶ with nothing playing (the user's request, 2026-12-20): plays the last song played (or the paused one, from
// where it stopped), in its playlist or album when it was played from one. When Spotify is not open on any device,
// the Android app opens the Spotify app on the phone and starts the song there once it is ready.
async function startLast() {
  holdStatus('Starting your last song…');
  try {
    let body, uri;
    if (play.uri) { uri = play.uri; body = { uris: [uri], position_ms: Math.round(currentMs()) }; }
    else {
      const r = await spotify('GET', 'me/player/recently-played?limit=1');
      if (!r) return;
      if (!r.ok) return holdStatus(await refusal(r));
      const it = ((await r.json()).items || [])[0];
      if (!it || !it.track) return holdStatus('No song played lately: find one with the search button.');
      uri = it.track.uri;
      const ctx = it.context && it.context.uri;
      body = ctx && /^spotify:(playlist|album):/.test(ctx) ? { context_uri: ctx, offset: { uri } } : { uris: [uri] };
    }
    let device = await pickDevice();
    if (!device && NATIVE && uri) {
      holdStatus('Opening Spotify…');
      location.href = uri;   // Capacitor hands spotify: links to the Spotify app
      for (let i = 0; i < 15 && !device; i++) { await new Promise(res => setTimeout(res, 1000)); device = await pickDevice(); }
    }
    if (!device) return holdStatus('Open Spotify on one of your devices first.');
    const r2 = await spotify('PUT', 'me/player/play?device_id=' + encodeURIComponent(device.id), body);
    if (!r2) return;
    if (!r2.ok) return holdStatus(await refusal(r2, true));
    statusHoldUntil = 0;
    setStatus('');
    clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, 800);
  } catch (e) { holdStatus('No connection, try again.'); }
}
$('prevBtn').onclick = () => control('POST', 'previous');
$('nextBtn').onclick = () => control('POST', 'next');
$('shuffleBtn').onclick = () => {
  const to = !play.shuffle;
  control('PUT', 'shuffle?state=' + to, undefined, () => { play.shuffle = to; showPlaying(); });
};
$('repeatBtn').onclick = () => {   // off → the whole album/playlist → this song → off
  const to = { off: 'context', context: 'track', track: 'off' }[play.repeat] || 'off';
  control('PUT', 'repeat?state=' + to, undefined, () => { play.repeat = to; showPlaying(); });
};
$('volBtn').onclick = () => { $('volumeRow').hidden = !$('volumeRow').hidden; };
$('volume').addEventListener('input', () => { volDragUntil = Date.now() + 3000; });
$('volume').addEventListener('change', () => {
  volDragUntil = Date.now() + 3000;
  control('PUT', 'volume?volume_percent=' + $('volume').value);
});

function seek(ms) {
  store.set('tipSeen', '1');
  $('tip').hidden = true;
  userScrollUntil = 0;
  control('PUT', 'seek?position_ms=' + ms, undefined, () => moveTo(ms));
}

/* ---------------- keep the screen on while a song is playing ---------------- */

// Web: the Screen Wake Lock API. Android app: the window's FLAG_KEEP_SCREEN_ON (SpotifyAuthPlugin.keepAwake).
let awake = false, wakeLock = null;
async function keepAwake(on) {
  if (on === awake) return;
  awake = on;
  try {
    if (NATIVE) { if (NATIVE.SpotifyAuth && NATIVE.SpotifyAuth.keepAwake) await NATIVE.SpotifyAuth.keepAwake({ on }); return; }
    if (on && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
  } catch (e) { /* not allowed here: the screen just follows its normal timeout */ }
}

/* ---------------- sleep timer (the user's request, 2026-12-26) ----------------
   Settings → Sleep timer: pauses Spotify when the time is up. 'sleepAt' is when, 'sleepMin' what was chosen.
   Two things pause it: this page through Spotify's API (any device), and in the Android app also an alarm that
   presses the phone's "pause" media key, since Android may freeze the page while the screen is off. */
const SLEEP_LATE_MS = 2 * 60 * 1000;   // the page woke up later than this (a computer that slept): don't stop today's music
let sleepBusy = false, sleepRetryAt = 0;
const sleepAt = () => Number(store.get('sleepAt')) || 0;

async function armSleep() {   // Android: set (or clear) the phone's alarm
  if (!NATIVE || !NATIVE.SpotifyAuth || !NATIVE.SpotifyAuth.sleepTimer) return;
  const at = sleepAt();
  if (at && at <= Date.now()) return;
  try {
    const r = await NATIVE.SpotifyAuth.sleepTimer({ at });
    $('sleepLate').hidden = !at || r.exact !== false;
  } catch (e) { /* the page's own timer still works */ }
}

function setSleep(minutes) {
  if (minutes) { store.set('sleepAt', String(Date.now() + minutes * 60000)); store.set('sleepMin', String(minutes)); }
  else { store.del('sleepAt'); store.del('sleepMin'); }
  sleepRetryAt = 0;
  showSleep();
  return armSleep();
}
$('sleepTimer').onchange = () => setSleep(Number($('sleepTimer').value));
$('sleepAllow').onclick = () => NATIVE.SpotifyAuth.allowExactAlarms().catch(e => { $('setupMsg').textContent = e.message; });

function showSleep() {
  const at = sleepAt(), left = Math.max(1, Math.ceil((at - Date.now()) / 60000)), b = $('openSetup');
  if (at) b.dataset.sleep = left; else delete b.dataset.sleep;
  b.setAttribute('aria-label', at ? `Settings (sleep timer: ${left} min left)` : 'Settings');
  if (document.activeElement !== $('sleepTimer')) $('sleepTimer').value = at ? store.get('sleepMin') || '0' : '0';
  const clock = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  $('sleepInfo').textContent = at ? `Spotify pauses at ${clock} (${left} min left).` + (NATIVE ? '' : ' Keep this page open.') : 'Pauses Spotify when the time is up.';
  if (!at) $('sleepLate').hidden = true;
}

async function checkSleep() {
  const at = sleepAt(), late = Date.now() - at;
  if (!at || sleepBusy) return;
  if (late < 0) return showSleep();
  if (late > SLEEP_LATE_MS) return setSleep(0);
  if (Date.now() < sleepRetryAt) return;
  sleepBusy = true;
  try {
    const r = await spotify('PUT', 'me/player/pause');
    let problem = '';
    if (r && !r.ok) {
      if (r.status === 429 || r.status >= 500) throw new Error('try again');
      // Refused: often because it is paused already (Android's alarm, or the user)
      const now = await spotify('GET', 'me/player');
      if (now && now.status === 200 && (await now.json()).is_playing) problem = await refusal(r, true);
    }
    if (sleepAt() !== at) return;   // changed meanwhile
    if (problem && NATIVE) {   // e.g. a free account: the phone's alarm can still pause it, so leave the alarm alone
      store.del('sleepAt'); store.del('sleepMin'); showSleep();
      return;
    }
    setSleep(0);
    if (!r) return;
    if (!problem) { moveTo(currentMs(), false); showPlaying(); }
    holdStatus('Sleep timer: ' + (problem || 'Spotify is paused.'));
  } catch (e) {
    sleepRetryAt = Date.now() + 5000;   // no connection: again in a moment
  } finally { sleepBusy = false; }
}
setInterval(checkSleep, 1000);

/* ---------------- ♡ Liked Songs ---------------- */

function showLiked() {
  const b = $('likeBtn');
  b.setAttribute('aria-pressed', String(!!play.liked));
  b.setAttribute('aria-label', play.liked ? 'Remove from Liked Songs' : 'Save to Liked Songs');
}

async function loadLiked(my) {
  play.liked = null;
  showLiked();
  if (!canSave()) return;
  try {
    const r = await spotify('GET', 'me/library/contains?uris=' + encodeURIComponent(play.uri));
    if (my !== loadSeq || !r || !r.ok) return;
    const j = await r.json();
    play.liked = Array.isArray(j) && !!j[0];
    showLiked();
  } catch (e) { /* the button just stays empty */ }
}

$('likeBtn').onclick = async () => {
  if (!canSave()) return;
  const to = !play.liked, uri = play.uri;
  try {
    const r = await spotify(to ? 'PUT' : 'DELETE', 'me/library?uris=' + encodeURIComponent(uri));
    if (!r) return;
    if (!r.ok) { setStatus(await refusal(r)); return; }
    if (uri !== play.uri) return;
    play.liked = to;
    showLiked();
    flash(to ? 'Saved to your Liked Songs.' : 'Removed from your Liked Songs.');
  } catch (e) { setStatus('No connection, try again.'); }
};

/* ---------------- song lists: find a song / add to a playlist ---------------- */

function smallImage(images, min = 64) {
  const imgs = images || [];
  const img = imgs.slice().sort((a, b) => a.width - b.width).find(i => i.width >= min) || imgs[0];
  return img ? img.url : null;
}

// One row, like a music app's list: square picture, the name, and a grey line under it
// that can start with small tags (E for explicit, HE for a song already translated).
function listRow(ul, { image, icon = '♪', name, sub, tags = [], onClick }) {
  const li = document.createElement('li'), b = document.createElement('button');
  if (image) { const i = document.createElement('img'); i.src = image; i.alt = ''; i.loading = 'lazy'; b.append(i); }
  else { const n = document.createElement('span'); n.className = 'noimg'; n.textContent = icon; b.append(n); }
  const txt = document.createElement('span'); txt.className = 'txt';
  const n = document.createElement('div'); n.className = 'name'; n.textContent = name;
  const u = document.createElement('div'); u.className = 'sub';
  for (const t of tags) { const g = document.createElement('span'); g.className = 'tag ' + t.cls; g.textContent = t.text; g.title = t.title || ''; u.append(g); }
  u.append(sub || '');
  txt.append(n, u);
  b.append(txt);
  b.onclick = onClick;
  li.append(b);
  ul.append(li);
}

let searchTimer = 0, searchSeq = 0;

function openFind() {
  $('query').value = '';
  openList = null;
  show('find');
  pushOverlay('find');
  findHome();
}

// What Find a song shows while the search box is empty: an open playlist's songs, or the chosen tab
function findHome() {
  clearTimeout(searchTimer);
  const lists = store.get('findTab') === 'lists';
  $('findTabs').hidden = !!openList;
  $('tabRecent').setAttribute('aria-pressed', String(!lists));
  $('tabLists').setAttribute('aria-pressed', String(lists));
  $('findTitle').hidden = !openList;
  $('findTitle').textContent = openList ? openList.name : '';
  if (openList) showListSongs(openList);
  else if (lists) showMyLists();
  else showRecent();
}
for (const [id, tab] of [['tabRecent', 'recent'], ['tabLists', 'lists']]) $(id).onclick = () => { store.set('findTab', tab); findHome(); };
$('findBtn').onclick = openFind;
$('closeFind').onclick = () => { if (openList) history.back(); else leaveOverlay(); };
$('query').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 350); });

// Adds songs to the list; play: what a tap does (a playlist's songs are played inside the playlist)
function songList(tracks, play = playSong) {
  const ul = $('results');
  for (const t of tracks) {
    listRow(ul, {
      image: smallImage(t.album && t.album.images), name: t.name,
      sub: 'Song • ' + (t.artists || []).map(a => a.name).join(', '),
      tags: [
        ...(store.get('tr-' + (t.id || t.uri)) ? [{ cls: 'he-tag', text: 'HE', title: 'Translated' }] : []),
        ...(t.explicit ? [{ cls: 'e-tag', text: 'E', title: 'Explicit' }] : []),
      ],
      onClick: () => play(t),
    });
  }
}

// What the search box shows when it is empty: the songs played lately, each once
async function showRecent() {
  const my = ++searchSeq;
  $('results').innerHTML = '';
  $('findMsg').textContent = 'Loading…';
  try {
    const r = await spotify('GET', 'me/player/recently-played?limit=30');
    if (my !== searchSeq || !r) return;
    if (!r.ok) { $('findMsg').textContent = await refusal(r); return; }
    const j = await r.json();
    const seen = new Set(), tracks = [];
    for (const it of j.items || []) {
      const t = it.track;
      if (t && !seen.has(t.id || t.uri)) { seen.add(t.id || t.uri); tracks.push(t); }
    }
    $('findMsg').textContent = tracks.length ? '' : 'Nothing played lately.';
    songList(tracks);
  } catch (e) { if (my === searchSeq) $('findMsg').textContent = 'No connection, try again.'; }
}

async function runSearch() {
  const q = $('query').value.trim();
  if (!q) return findHome();
  const my = ++searchSeq;
  $('findTitle').hidden = true;
  $('findTabs').hidden = true;
  $('findMsg').textContent = 'Searching…';
  try {
    // Spotify allows at most 10 results per search (since February 2026)
    const r = await spotify('GET', 'search?type=track&limit=10&q=' + encodeURIComponent(q));
    if (my !== searchSeq || !r) return;
    if (!r.ok) { $('findMsg').textContent = await refusal(r); return; }
    const j = await r.json();
    const tracks = ((j.tracks && j.tracks.items) || []).filter(Boolean);
    $('findMsg').textContent = tracks.length ? '' : 'No songs found.';
    $('results').innerHTML = '';
    songList(tracks);
  } catch (e) { if (my === searchSeq) $('findMsg').textContent = 'No connection, try again.'; }
}

/* My playlists (the user's request, 2027-01-01): Liked Songs and the user's playlists; a tap shows the songs.
   Spotify does not tell apps about playlist folders, so the playlists in them are in the same list. */

// Fills the list one page at a time, with a "Show more" button while Spotify has more.
// addRows gets a page's entries and returns how many rows it added; refused(r) may handle a refusal by itself.
async function showPages(path, limit, addRows, empty, refused) {
  const my = ++searchSeq, ul = $('results');
  ul.innerHTML = '';
  let rows = 0;
  const page = async offset => {
    $('findMsg').textContent = 'Loading…';
    try {
      const r = await spotify('GET', path + '?limit=' + limit + '&offset=' + offset);
      if (my !== searchSeq || !r) return;
      if (!r.ok) {
        if (refused && refused(r)) return;
        const why = await refusal(r);
        if (my === searchSeq) $('findMsg').textContent = why;
        return;
      }
      const j = await r.json();
      if (my !== searchSeq) return;
      const old = ul.querySelector('.more');
      if (old) old.remove();
      rows += addRows(j.items || []);
      if (j.next) {
        const li = document.createElement('li'), b = document.createElement('button');
        li.className = 'more'; b.textContent = 'Show more';
        b.onclick = () => { b.disabled = true; page(offset + limit).finally(() => { b.disabled = false; }); };
        li.append(b); ul.append(li);
      }
      $('findMsg').textContent = rows || j.next ? '' : empty;
    } catch (e) { if (my === searchSeq) $('findMsg').textContent = 'No connection, try again.'; }
  };
  await page(0);
}

function showMyLists() {
  const open = l => {
    openList = l;
    history.pushState({ overlay: 'find', list: true }, '');
    scrollTo(0, 0);
    findHome();
  };
  let first = true;
  return showPages('me/playlists', 50, items => {
    const ul = $('results');
    if (first) listRow(ul, { icon: '♥', name: 'Liked Songs', sub: 'Playlist', onClick: () => open({ name: 'Liked Songs', path: 'me/tracks', limit: 50 }) });
    first = false;
    for (const p of items.filter(Boolean)) {
      const n = (p.items || p.tracks || {}).total;
      listRow(ul, {
        image: smallImage(p.images), name: p.name,
        sub: 'Playlist' + (typeof n === 'number' ? ' • ' + n + (n === 1 ? ' song' : ' songs') : ''),
        onClick: () => open({ name: p.name, uri: 'spotify:playlist:' + p.id, path: 'playlists/' + encodeURIComponent(p.id) + '/items', limit: 100 }),
      });
    }
    return items.length + 1;
  }, '');
}

function showListSongs(l) {
  const all = [];   // the songs shown so far
  return showPages(l.path, l.limit, items => {
    // Podcasts, files from the user's own device and songs no longer on Spotify cannot be played from here
    const tracks = items.map(it => it && (it.item || it.track)).filter(t => t && t.uri && t.uri.startsWith('spotify:track:'));
    all.push(...tracks);
    songList(tracks, t => l.uri
      ? startPlay({ context_uri: l.uri, offset: { uri: t.uri } })
      : startPlay({ uris: all.slice(all.indexOf(t), all.indexOf(t) + 50).map(x => x.uri) }));   // Liked Songs: this one and the ones after it
    return tracks.length;
  }, 'No songs here.', r => {
    // Spotify may keep the songs of other people's playlists from apps, but it can still play them
    if (!l.uri || (r.status !== 403 && r.status !== 404)) return false;
    $('findMsg').textContent = 'Spotify does not let apps see the songs of this playlist.';
    listRow($('results'), { icon: '▶', name: 'Play the whole playlist', sub: l.name, onClick: () => startPlay({ context_uri: l.uri }) });
    return true;
  });
}

const playSong = t => startPlay({ uris: [t.uri] });

async function startPlay(body) {
  $('findMsg').textContent = 'Starting…';
  try {
    const r = await spotify('PUT', 'me/player/play', body);
    if (!r) return;
    if (!r.ok) { $('findMsg').textContent = await refusal(r, true); return; }
    leaveOverlay();
  } catch (e) { $('findMsg').textContent = 'No connection, try again.'; }
}

let me = null;   // the user's Spotify id: only their own (or collaborative) playlists can take a song

async function openLists() {
  if (!canSave()) return;
  const uri = play.uri, title = $('title').textContent;
  show('lists');
  pushOverlay('lists');
  const ul = $('playlists');
  ul.innerHTML = '';
  $('listsMsg').textContent = 'Loading your playlists…';
  try {
    if (!me) {
      const r = await spotify('GET', 'me');
      if (!r) return;
      if (r.ok) me = await r.json();
    }
    const r = await spotify('GET', 'me/playlists?limit=50');
    if (!r) return;
    if (!r.ok) { $('listsMsg').textContent = await refusal(r); return; }
    const j = await r.json();
    const mine = (j.items || []).filter(p => p && (p.collaborative || !me || (p.owner && p.owner.id === me.id)));
    $('listsMsg').textContent = mine.length ? 'Add "' + title + '" to:' : 'You have no playlists you can add songs to.';
    for (const p of mine) {
      listRow(ul, { image: smallImage(p.images), name: p.name, sub: p.collaborative ? 'Collaborative' : '', onClick: () => addTo(p, uri) });
    }
  } catch (e) { $('listsMsg').textContent = 'No connection, try again.'; }
}
$('addBtn').onclick = openLists;
$('closeLists').onclick = () => leaveOverlay();

async function addTo(p, uri) {
  $('listsMsg').textContent = 'Adding…';
  try {
    const r = await spotify('POST', 'playlists/' + encodeURIComponent(p.id) + '/items', { uris: [uri] });
    if (!r) return;
    if (!r.ok) { $('listsMsg').textContent = await refusal(r); return; }
    leaveOverlay();
    flash('Added to ' + p.name + '.');
  } catch (e) { $('listsMsg').textContent = 'No connection, try again.'; }
}

/* ---------------- lyrics: tap a line to jump there, hold a word to translate it ---------------- */

let holdTimer = 0, holdFrom = null, heldWord = false, tipAt = 0;
const wordCache = {};

$('lyrics').addEventListener('pointerdown', e => {
  heldWord = false;
  const w = e.target.closest('.w');
  if (!w) return;
  holdFrom = { x: e.clientX, y: e.clientY };
  clearTimeout(holdTimer);
  holdTimer = setTimeout(() => { heldWord = true; showWord(w); }, 450);
});
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $('lyrics').addEventListener(ev, () => clearTimeout(holdTimer));
$('lyrics').addEventListener('pointermove', e => {
  if (holdFrom && Math.hypot(e.clientX - holdFrom.x, e.clientY - holdFrom.y) > 10) clearTimeout(holdTimer);
});
$('lyrics').addEventListener('contextmenu', e => {   // right-click, or a long press where the browser reports one
  const w = e.target.closest('.w');
  if (!w) return;
  e.preventDefault();
  clearTimeout(holdTimer);
  if (!$('wordTip').hidden && w.classList.contains('held')) return;
  heldWord = true;
  showWord(w);
});
$('lyrics').addEventListener('click', e => {
  if (heldWord) { heldWord = false; return; }   // that was a long press on a word
  const line = e.target.closest('.line');
  if (!line || !play.synced) return;
  const l = play.lines[Number(line.dataset.i)];
  if (l && l.t != null) seek(l.t);
});
document.addEventListener('pointerdown', e => { if (!e.target.closest('#wordTip') && !e.target.closest('.w.held')) hideWordTip(); }, true);
addEventListener('scroll', () => { if (Date.now() - tipAt > 400) hideWordTip(); }, { passive: true });

async function showWord(w) {
  const word = w.textContent.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '');
  if (!word) return;
  store.set('tipSeen', '1');
  $('tip').hidden = true;
  hideWordTip();
  w.classList.add('held');
  userScrollUntil = Infinity;   // don't scroll away from the word while its bubble is open
  tipAt = Date.now();
  const key = word.toLowerCase();
  const tip = $('wordTip');
  tip.innerHTML = '';
  const en = document.createElement('div'); en.className = 'w-en'; en.lang = 'en'; en.textContent = word;
  const he = document.createElement('div'); he.className = 'w-he'; he.lang = 'he'; he.dir = 'rtl'; he.textContent = wordCache[key] || '…';
  tip.append(en, he);
  tip.hidden = false;
  placeTip(tip, w);
  if (navigator.vibrate) navigator.vibrate(15);
  if (wordCache[key]) return;
  try {
    const [tr] = await freeTranslate([word]);
    wordCache[key] = tr.translatedText;
  } catch (e) {
    if (w.classList.contains('held')) he.textContent = 'Translation failed';
    return;
  }
  if (!tip.hidden && w.classList.contains('held')) { he.textContent = wordCache[key]; placeTip(tip, w); }
}

function placeTip(tip, w) {
  const r = w.getBoundingClientRect();
  const x = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, r.left + r.width / 2 - tip.offsetWidth / 2));
  let y = r.top - tip.offsetHeight - 10;
  if (y < 8) y = r.bottom + 10;
  tip.style.left = x + 'px';
  tip.style.top = y + 'px';
}

function hideWordTip() {
  const tip = $('wordTip');
  if (tip.hidden && !document.querySelector('.w.held')) return;
  tip.hidden = true;
  document.querySelectorAll('.w.held').forEach(x => x.classList.remove('held'));
  if (userScrollUntil === Infinity) userScrollUntil = Date.now() + 1500;
}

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
  const found = pool.find(x => x.syncedLyrics) || pool.find(x => x.plainLyrics || x.instrumental) || null;
  // Lyrics of a version with another length (live, radio edit…): their timing may not fit this song
  if (found && !close.length) found.otherVersion = true;
  return found;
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
  $('tip').hidden = true;
  hideWordTip();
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
    else if (play.hebrew) {   // a Hebrew song: its own lines, shown as Hebrew only
      const he = document.createElement('p'); he.className = 'he orig'; he.lang = 'he'; he.dir = 'rtl'; he.textContent = l.en;
      div.append(he);
    } else {
      const en = document.createElement('p'); en.className = 'en'; en.dir = 'auto';   // the song's own line, in any language
      for (const part of l.en.split(/(\s+)/)) {   // each word in its own span: hold one to see its translation
        if (!part) continue;
        if (/^\s+$/.test(part)) { en.append(part); continue; }
        const w = document.createElement('span'); w.className = 'w'; w.textContent = part; en.append(w);
      }
      const he = document.createElement('p'); he.className = 'he'; he.lang = 'he'; he.dir = 'rtl';
      div.append(en, he);
    }
    lyr.append(div);
    l.el = div;
  });
  play.current = -1;
  $('tip').hidden = !play.synced || !!store.get('tipSeen');
}

async function loadTrack(t) {
  const my = ++loadSeq;
  play.trackId = t.id || t.uri;
  play.uri = t.uri || null;
  play.lines = [];
  play.synced = false;
  play.hebrew = false;
  play.current = -1;
  $('title').textContent = t.name;
  $('artist').textContent = (t.artists || []).map(a => a.name).join(', ');
  const img = smallImage(t.album && t.album.images, 128);
  if (img) $('art').src = img; else $('art').removeAttribute('src');
  setStatus('');
  loadLiked(my);
  message('Looking for the lyrics…');

  // Every Spotify track keeps the lyrics found for it, so it always shows the same lyrics (and timing).
  let found = readCache('ly-' + play.trackId);
  try {
    if (!found) {
      found = await findLyrics(t.name, (t.artists[0] || {}).name || '', (t.album || {}).name || '', (t.duration_ms || 0) / 1000);
      if (found && my === loadSeq) {
        const keep = { syncedLyrics: found.syncedLyrics || null, plainLyrics: found.plainLyrics || null, instrumental: !!found.instrumental, otherVersion: !!found.otherVersion };
        try { store.set('ly-' + play.trackId, JSON.stringify(keep)); } catch (e) { /* storage full: just not saved */ }
      }
    }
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
  // A song mostly in Hebrew letters is shown as it is, Hebrew only (the user's request, 2026-12-20)
  const text = lines.map(l => l.en || '').join(' ');
  play.hebrew = (text.match(/[\u05d0-\u05ea]/g) || []).length > (text.match(/[A-Za-z]/g) || []).length;
  renderLines();
  // Shown when the status line has nothing else to say
  const note = synced && found.otherVersion ? 'The lyrics found may be of another version of this song, so their timing may be off.' : '';
  if (note) setStatus(note);
  if (!synced) setStatus('No timing for this song, showing all the lyrics.');

  if (play.hebrew) return;
  const original = lines.map(l => l.en);
  if (!synced) setStatus('No timing for this song. Translating…'); else setStatus('Translating…');
  try {
    const res = await translate(play.trackId, original);
    if (my !== loadSeq) return;
    if (!res) { setStatus(''); return; }
    for (const l of play.lines) if (l.en && l.el) l.el.querySelector('.he').textContent = res.map[l.en] || '';
    if (!synced) setStatus('No timing for this song, showing all the lyrics.');
    else if (note) setStatus(note);
    else if (res.saved) flash('Saved translation ✓');
    else setStatus('');
  } catch (e) {
    if (my === loadSeq) setStatus('Translation failed: ' + e.message);
  }
}

/* ---------------- Google Translate ---------------- */

// Google Translate's free public endpoint (no account, no billing; not officially supported, may be throttled).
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

function readCache(key) {
  try { return JSON.parse(store.get(key) || 'null'); } catch (e) { return null; }
}

// Returns { map: {original line: hebrew line}, saved: true when it came from this song's saved translation },
// or null when Google finds the song is in Hebrew already.
// Songs in any language are translated (the user's choice, 2026-12-20; before that only English).
// Every Spotify track keeps its own translation (another version of the same song too).
// Each different line is sent once, so a chorus is translated once.
async function translate(trackId, original) {
  const cacheKey = 'tr-' + trackId;
  const unique = [...new Set(original.filter(Boolean))];
  const cached = readCache(cacheKey);
  if (cached && cached.lang === 'he') return null;
  if (cached && cached.map && unique.every(l => l in cached.map)) return { map: cached.map, saved: true };
  const map = {};
  const langs = {};
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    (await freeTranslate(chunk)).forEach((tr, k) => {
      map[chunk[k]] = tr.translatedText;
      const lang = (tr.detectedSourceLanguage || 'und').split('-')[0];
      langs[lang] = (langs[lang] || 0) + chunk[k].length;
    });
  }
  const lang = (Object.entries(langs).sort((x, y) => y[1] - x[1])[0] || ['und'])[0];
  if (lang === 'he' || lang === 'iw') { store.set(cacheKey, JSON.stringify({ lang: 'he' })); return null; }
  store.set(cacheKey, JSON.stringify({ lang, map }));
  return { map, saved: false };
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
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (!NATIVE) { awake = false; wakeLock = null; } }   // the browser drops a wake lock when hidden
  else { if (!$('player').hidden) poll(); if (NATIVE) armSleep(); }   // back from "Alarms & reminders": the alarm can be exact now
});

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
  if (store.get('scopes') !== SCOPES) {   // logged in before the newest features: allow them once
    logout();
    $('connectMsg').textContent = 'New: ♡ Liked Songs, playlists, search, shuffle and more. Please connect to Spotify again to allow them.';
    show('connect');
    return;
  }
  show('player');
  if (!play.trackId) message('Connecting to Spotify…');
  poll();
}

// Up to v18 the settings had a box for a Google Cloud key; it is gone, so a saved key is not kept around
store.del('googleKey');

// v9 also saved translations by song name ('trn-…'); each track keeps its own now, so those are removed
for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX + 'trn-') || k.startsWith(PREFIX + 'sync-')) localStorage.removeItem(k);
applyView();
showSleep();
requestAnimationFrame(tick);
start();
