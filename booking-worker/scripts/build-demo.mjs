// Assembles the private demo page into demo/dist from the same widget files the site uses.
// Run from booking-worker/: node scripts/build-demo.mjs
import { mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const out = join(here, '..', 'demo', 'dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'assets'), { recursive: true });
const copy = (from, to) => copyFileSync(join(root, from), join(out, to));
copy('booking-worker/demo/index.html', 'index.html');
copy('booking-worker/demo/_headers', '_headers');
copy('booking-worker/demo/click-capture.js', 'click-capture.js');
copy('src/data/booking-widget.mjs', 'booking-widget.mjs');
copy('src/data/booking-strings.mjs', 'booking-strings.mjs');
copy('src/styles/site.css', 'site.css');
copy('src/styles/booking-widget.css', 'booking-widget.css');
for (const f of ['manrope.woff2', 'cormorant.woff2', 'covered-by-your-grace.woff2']) copy(`public/assets/${f}`, `assets/${f}`);
console.log(`demo built: ${out}`);
