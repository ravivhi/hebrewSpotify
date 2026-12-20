# hebrewSpotify

"Hebrew Lyrics for Spotify": a static web page (`index.html`, `app.js`, `style.css`), with no build step.
It is live at ravivh.com/hebrewSpotify and served by GitHub Pages from `main` (`.github/workflows/pages.yml`).
See README.md for how it works and the one-time Spotify/Google setup.

## Rules

- **No secrets in the repo.** The Spotify Client ID is public (PKCE) and built into `app.js`. A Google Cloud API key is optional, typed into the app's settings and kept in localStorage; never put a key in the code.
- **Languages (the user's choice, 2026-12-20):** songs in any language are translated to Hebrew (before: English only); a song mostly in Hebrew letters is shown as it is, Hebrew only.
- **Translation:** without a key, the app uses Google Translate's free endpoint (`translate.googleapis.com/translate_a/single?client=gtx`), chosen by the user on 2026-12-19 instead of setting up Google Cloud billing. The Google Cloud project "hebrew-lyrics" exists under ravivhilleli@gmail.com without billing.
- **Saved per Spotify track (the user's choice, 2026-12-20):** lyrics `hebrewSpotify-ly-<track id>` and translation `hebrewSpotify-tr-<track id>`. Another version of a song (another track) gets its own; no sharing by song name and no manual timing control (both were tried and dropped).
- **Sync:** the position from Spotify is moved on by half the request's round trip; while the same song plays, differences under 0.35 s are ignored so the highlight does not jump.
- **Never rename localStorage keys** (`hebrewSpotify-*`). Renaming one loses the user's settings, login and saved translations.
- **Spotify scopes:** `SCOPES` in app.js; the scopes a login was made with are saved in `hebrewSpotify-scopes`, and a login with different scopes is logged out once with a "connect again" message. Adding a scope therefore makes every user log in again; say so to the user first. Playback control (`user-modify-playback-state`, added 2026-12-20) works on Spotify Premium only. Spotify's February 2026 API changes: Liked Songs is `/me/library?uris=` (the old `/me/tracks` is removed), adding to a playlist is `POST /playlists/{id}/items`, search returns at most 10 results.
- **Don't call the real Spotify, LRCLIB or Google APIs from tests.** `tests/app-test.mjs` replaces `window.fetch` with a fake.
- **No real song lyrics in the repo** (copyright). The tests use made-up lyrics.
- **Privacy policy:** https://ravivh.com/privacy/hebrewLyrics.html, a file in the ravivhi.github.io repo, like the other native apps.
- **Branding:** don't use Spotify's logo or colors, and keep "for Spotify" as the name's form.
- **Testing:** `cd tests && node app-test.mjs` (~15s). Look at the screenshots in `tests/screenshots/` after visual changes.
- **Auto-push:** when a request is finished and the tests pass, commit and push right away without asking. Ask first only for something risky.
- **Other sessions' commits:** if one has a problem, fix it in a new commit on top; never rewrite it.

## Android app (`android/`, package com.raviv.hebrewLyrics)
- Native Capacitor 7 app with the page bundled (requested 2026-12-19 so the login uses the Spotify app, no password). Sideloaded APK so far. Google Play app "Hebrew Lyrics" (Play Console app id 4973626372503500586) setup finished 2026-12-19; Closed testing - Alpha track (tester list "raviv", Israel only): v2 and v3 (browser login fallback) approved 2026-12-19; v4 (native-HTTP translation, Back closes settings) approved the same day. v5 (native translate sends the WebView User-Agent: with Capacitor's default 'Dalvik/...' UA Google answers with its google.com/sorry bot page) approved the same day. v6 (current line stands out more) approved the same day. v7 (pause/play + previous/next buttons) approved 2026-12-20. v8 (tap a line to seek, hold a word for its translation, Hebrew/English-only view + text size, screen kept on, shuffle/repeat/volume, ♡ Liked Songs, add to playlist, find a song + recently played) approved 2026-12-20. v9 (phone Back button really works: MainActivity sends Back to the WebView history, since Capacitor's BridgeActivity has no Back handling and Back used to close the app; translations also reused by song name) never released: its review was replaced by v10 (each track keeps its own lyrics + translation, sync lag compensation and jitter smoothing), approved 2026-12-20. v11 (a Hebrew song shows its own lines as Hebrew only: right-to-left, no English row, no translation) replaced in review by v12 (songs in any language translated to Hebrew; song lists styled like a music app: white search box, square art, 'Song • artist', HE/E tags), sent for review 2026-12-20. In the Android app, translation goes through Capacitor's native HTTP (`NATIVE.CapacitorHttp`): the WebView's fetch failed with "Failed to fetch". Spotify Redirect URIs include hebrewlyrics://callback (library) and hebrewlyrics://web-callback (our browser fallback). Play app signing SHA1 A6:F2:B2:58:60:1A:90:3C:4E:C2:01:7A:7A:36:37:DC:5A:37:CC:7D is registered in the Spotify app's Android packages next to the upload key's. Listing graphics: `cd tests && node make-store-graphics.mjs` → `store/` (git-ignored). Play's sign-in note tells reviewers to email for a Spotify allowlist slot (5-user limit).
- Login: `android/app/src/main/java/com/raviv/hebrewLyrics/SpotifyAuthPlugin.java` (Spotify auth lib 5.0.0, PKCE, the library exchanges the code). app.js uses it through `NATIVE` when `window.Capacitor` is native; tests fake that bridge.
- Signing key `~/signing-keys/hebrewLyrics` (alias hebrewlyrics, SHA1 4F:28:D6:44:7A:04:E5:9D:99:7D:E5:50:DD:BB:42:2D:FB:2C:A8:4D). That SHA1 + package are registered in the Spotify app's Android packages; a different key (debug build, Google Play signing) needs its own entry there. Never commit the key.
- Every change to the page needs a new APK: bump versionCode + versionName in android/app/build.gradle, `npm run sync`, then run `tools/build-android.ps1` (in the PowerShell tool; if Gradle fails on its loopback connection, run it in the user's terminal). Output: `hebrewLyrics-vN.apk` (sideload) and `hebrewLyrics-vN.aab` (upload to Play) in the repo root (git-ignored).
- npm uses the public registry through the project `.npmrc`.

## After every push

Watch the "Publish" run: `gh run list --repo ravivhi/hebrewSpotify --commit $(git rev-parse HEAD)`, then `gh run watch <id> --exit-status`, and tell the user whether it passed.
