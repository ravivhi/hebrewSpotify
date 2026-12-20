# Hebrew Lyrics for Spotify

Live at **https://ravivh.com/hebrewSpotify/**

Play a song on Spotify on any device, and this page shows the lyrics with the Hebrew
translation under every line. The line being sung is highlighted and kept in the middle of the screen.

- **Spotify Web API** (login with PKCE, no server): which song is playing and where in the song.
- **LRCLIB** (lrclib.net, free, no key): the lyrics, with a time for each line when it has one.
- **Google Translate**: all the lines are translated into Hebrew once, when the song starts.
  With no key it uses Google Translate's free public endpoint (no account or billing, but not officially supported, so it may be throttled).
  With a Google Cloud Translation API key in the settings it uses the official API (v2) instead.
  Each different line is sent once, and every song's translation is saved in the browser, so playing a song again costs nothing.
  Songs in any language are translated; Hebrew songs are shown as they are.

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

## Android app

`android/` is a native Capacitor 7 app (`com.raviv.hebrewLyrics`, name "Hebrew Lyrics") with the page bundled inside.
Its only difference from the website is the Spotify login: `SpotifyAuthPlugin.java` uses Spotify's Android auth library,
so when the Spotify app is installed and signed in it only asks "Allow?", with no password.
The Spotify app "Hebrew Lyrics" lists the package with its signing key's SHA1 and the redirect `hebrewlyrics://callback`.

Build (after any change to the page):
```
npm install          (once)
npm run sync         (copies the page into www/ and the Android project)
powershell -ExecutionPolicy Bypass -File .\tools\build-android.ps1
```
The signed APK lands in the repo root as `hebrewLyrics-vN.apk` (not committed). Bump `versionCode`/`versionName` in
`android/app/build.gradle` for every new build you install over an old one. Icons: `cd tests && node make-icons.mjs`.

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

## Privacy policy
https://ravivh.com/privacy/hebrewLyrics.html (file `privacy/hebrewLyrics.html` in the ravivhi.github.io repo, like the other native apps). Linked from the connect screen and the Play listing.
