// Copies the page's files into www/, the folder Capacitor bundles into the Android app.
//   node tools/make-www.mjs   (or: npm run sync, which also copies www/ into the Android project)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const www = path.join(root, 'www');
const FILES = ['index.html', 'app.js', 'style.css', 'manifest.json', 'icon.svg'];

fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(www);
for (const f of FILES) fs.cpSync(path.join(root, f), path.join(www, f), { recursive: true });
console.log(`www/: ${fs.readdirSync(www).length} files`);
