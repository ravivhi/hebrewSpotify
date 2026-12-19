# Hebrew Lyrics for Spotify

Live at **https://ravivh.com/hebrewSpotify/**

Play an English song on Spotify on any device, and this page shows the lyrics with the Hebrew
translation under every line. The line being sung is highlighted and kept in the middle of the screen.

- **Spotify Web API** (login with PKCE, no server): which song is playing and where in the song.
- **LRCLIB** (lrclib.net, free, no key): the lyrics, with a time for each line when it has one.
- **Google Translate**: all the lines are translated into Hebrew once, when the song starts.
  With no key it uses Google Translate's free public endpoint (no account or billing, but not officially supported, so it may be throttled).
  With a Google Cloud Translation API key in the settings it uses the official API (v2) instead.
  Each different line is sent once, and every song's translation is saved in the browser, so playing a song again costs nothing.
  Songs that are not in English are not translated.

## One-time setup

### 1. Spotify Client ID
1. Go to https://developer.spotify.com/dashboard → **Create app**.
2. Name: anything **without the word "Spotify"** (Spotify doesn't allow it), e.g. `Hebrew Lyrics`.
3. Redirect URIs: `https://ravivh.com/hebrewSpotify/` (and `http://127.0.0.1:8000/` to run it locally).
4. APIs used: **Web API**. Save, then copy the **Client ID**. No Client secret is needed.
5. While the app is in Development mode, only the Spotify accounts you add under **User Management** can log in.

### 2. Google Translate API key (optional, only if the free endpoint stops working)
1. https://console.cloud.google.com → choose or create a project. Billing must be on.
2. **APIs & Services → Library → Cloud Translation API → Enable**.
3. **APIs & Services → Credentials → Create credentials → API key**.
4. Restrict the key: *Application restrictions* → **Websites**: `https://ravivh.com/*` (and `http://127.0.0.1:8000/*`);
   *API restrictions* → **Cloud Translation API** only.

### 3. In the app
Open the page and click Connect Spotify. Only the Spotify accounts listed under User Management in the Spotify app (up to 5) can connect. A Google key, if any, goes in Settings and is kept only in that browser.

## Run locally
```
python -m http.server 8000 --bind 127.0.0.1
```
Open http://127.0.0.1:8000/ (Spotify accepts `127.0.0.1` but not `localhost`).

## Tests
```
cd tests && npm install && node app-test.mjs
```
Spotify, LRCLIB and Google are faked, so no account or key is needed. Screenshots are saved in `tests/screenshots/`.
