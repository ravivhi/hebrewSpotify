# hebrewSpotify

"Hebrew Lyrics for Spotify": a static web page (`index.html`, `app.js`, `style.css`), with no build step.
It is live at ravivh.com/hebrewSpotify and served by GitHub Pages from `main` (`.github/workflows/pages.yml`).
See README.md for how it works and the one-time Spotify/Google setup.

## Rules

- **No secrets in the repo.** The Spotify Client ID is public (PKCE) and built into `app.js`. A Google Cloud API key is optional, typed into the app's settings and kept in localStorage; never put a key in the code.
- **Translation:** without a key, the app uses Google Translate's free endpoint (`translate.googleapis.com/translate_a/single?client=gtx`), chosen by the user on 2026-12-19 instead of setting up Google Cloud billing. The Google Cloud project "hebrew-lyrics" exists under ravivhilleli@gmail.com without billing.
- **Never rename localStorage keys** (`hebrewSpotify-*`). Renaming one loses the user's settings, login and saved translations.
- **Don't call the real Spotify, LRCLIB or Google APIs from tests.** `tests/app-test.mjs` replaces `window.fetch` with a fake.
- **No real song lyrics in the repo** (copyright). The tests use made-up lyrics.
- **Branding:** don't use Spotify's logo or colors, and keep "for Spotify" as the name's form.
- **Testing:** `cd tests && node app-test.mjs` (~15s). Look at the screenshots in `tests/screenshots/` after visual changes.
- **Auto-push:** when a request is finished and the tests pass, commit and push right away without asking. Ask first only for something risky.
- **Other sessions' commits:** if one has a problem, fix it in a new commit on top; never rewrite it.

## After every push

Watch the "Publish" run: `gh run list --repo ravivhi/hebrewSpotify --commit $(git rev-parse HEAD)`, then `gh run watch <id> --exit-status`, and tell the user whether it passed.
