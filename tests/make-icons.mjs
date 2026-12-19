// Draws the Android app's launcher icons (square, round, adaptive foreground on a #14121a background) and splash
// screens from the same design as icon.svg:   cd tests && node make-icons.mjs
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
const res = path.join(root, 'android/app/src/main/res');
const BG = '#14121a';

// the four lyric bars of icon.svg (English line amber, Hebrew line blue), drawn in a 512 box
const bars = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="100%" height="100%">
  <rect x="96" y="150" width="320" height="34" rx="17" fill="#ffb454"/>
  <rect x="136" y="214" width="240" height="26" rx="13" fill="#8fd3ff"/>
  <rect x="96" y="290" width="320" height="34" rx="17" fill="#ffb454" opacity=".55"/>
  <rect x="136" y="354" width="240" height="26" rx="13" fill="#8fd3ff" opacity=".55"/></svg>`;
function html(kind, w, h) {
  const box = (bg, inner, radius = '0', pct = 100) => `<div style="width:${w}px;height:${h}px;background:${bg};border-radius:${radius};display:flex;align-items:center;justify-content:center"><div style="width:${pct}%;aspect-ratio:1">${inner}</div></div>`;
  if (kind === 'square') return box(BG, bars, '18%');
  if (kind === 'round') return box(BG, bars, '50%', 92);
  if (kind === 'fg') return box('transparent', bars, '0', 66);   // adaptive icons crop to the middle 66%
  const s = Math.round(Math.min(w, h) * 0.4);
  return `<div style="width:${w}px;height:${h}px;background:${BG};display:flex;align-items:center;justify-content:center"><div style="width:${s}px;height:${s}px">${bars}</div></div>`;
}

const out = [];
const DPI = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(DPI)) {
  out.push(['square', 48 * k, 48 * k, `mipmap-${d}/ic_launcher.png`]);
  out.push(['round', 48 * k, 48 * k, `mipmap-${d}/ic_launcher_round.png`]);
  out.push(['fg', 108 * k, 108 * k, `mipmap-${d}/ic_launcher_foreground.png`]);
}
const SPLASH = { '': [480, 320], 'land-mdpi': [480, 320], 'land-hdpi': [800, 480], 'land-xhdpi': [1280, 720], 'land-xxhdpi': [1600, 960],
  'land-xxxhdpi': [1920, 1280], 'port-mdpi': [320, 480], 'port-hdpi': [480, 800], 'port-xhdpi': [720, 1280], 'port-xxhdpi': [960, 1600],
  'port-xxxhdpi': [1280, 1920] };
for (const [d, [w, h]] of Object.entries(SPLASH)) out.push(['splash', w, h, `drawable${d ? '-' + d : ''}/splash.png`]);

const b = await puppeteer.launch({ executablePath: chrome, headless: 'new' });
for (const [kind, w, h, file] of out) {
  const p = await b.newPage();
  await p.setViewport({ width: w, height: h });
  await p.setContent(`<body style="margin:0;background:transparent">${html(kind, w, h)}</body>`);
  await p.screenshot({ path: path.join(res, file), omitBackground: true });
  await p.close();
}
await b.close();
fs.writeFileSync(path.join(res, 'values/ic_launcher_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BG}</color>\n</resources>\n`);
console.log(out.length, 'icons');
