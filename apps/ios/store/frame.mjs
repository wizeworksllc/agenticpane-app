/**
 * Puts the raw pictures of shoot.mjs in a frame with a headline, in the sizes that the App Store asks for.
 * node apps/ios/store/frame.mjs   The result: apps/ios/build/store/final
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..', '..');
const { chromium } = createRequire(path.join(root, 'apps/desktop/package.json'))('playwright-core');
const store = path.join(here, '..', 'build', 'store');
const out = path.join(store, 'final');
const data = (f, type) => `data:${type};base64,${fs.readFileSync(f).toString('base64')}`;
const raw = (n) => data(path.join(store, 'raw', `${n}.png`), 'image/png');
const font = data(
  path.join(root, 'packages/brand/node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2'),
  'font/woff2',
);

const AMBER = ['#ffb000', '#111315'];
const INK = ['#111315', '#f5f5f5'];
const LIGHT = ['#f3f4f5', '#111315'];
const PHONE = [
  ['All your coding agents, on every computer', 'fleet', AMBER],
  ['Answer yes or no, and the work goes on', 'agent', INK],
  ['Even from your wrist', 'watch', LIGHT],
  ['See what each computer is doing', 'machines', AMBER],
  ['Start new work from anywhere', 'new', INK],
  ['Give every project its own look', 'projects', LIGHT],
];
const PAD = [
  ['All your coding agents, on every computer', 'fleet', AMBER],
  ['Open any agent in its real terminal', 'agent', INK],
  ['See what each computer is doing', 'machines', LIGHT],
  ['Start new work from anywhere', 'new', AMBER],
];

function page(kind, [title, scene, [back, text]]) {
  const phone = kind === 'phone';
  const [w, h] = phone ? [1320, 2868] : [2064, 2752];
  const edge = back === '#111315' ? '#3a3f45' : '#111315';
  const body =
    scene === 'watch'
      ? `<div class="watch"><i></i><i class="low"></i><b></b><div><img src="${raw('watch-ask')}"></div></div>`
      : `<div class="device"><img src="${raw(`${kind}-dark-${scene}`)}"></div>`;
  return {
    w,
    h,
    html: `<!doctype html><style>
@font-face{font-family:M;src:url(${font});font-weight:200 800}
*{box-sizing:border-box;margin:0}body{width:${w}px;height:${h}px;background:${back};color:${text};font-family:M;overflow:hidden;position:relative}
h1{font-size:${phone ? 122 : 132}px;line-height:1.08;letter-spacing:-.035em;font-weight:800;text-align:center;text-wrap:balance;padding:${phone ? '130px 90px 0' : '120px 220px 0'};height:${phone ? 590 : 480}px;display:flex;align-items:center;justify-content:center}
.device{position:absolute;left:50%;transform:translateX(-50%);top:${phone ? 640 : 520}px;width:${phone ? 1080 : 1720}px;padding:${phone ? 20 : 30}px;background:${edge};border-radius:${phone ? 170 : 90}px}
.device img{display:block;width:100%;border-radius:${phone ? 150 : 62}px}
.watch{position:absolute;left:50%;top:1000px;width:900px;margin-left:-450px}
.watch>div{position:relative;background:#111315;border-radius:250px;padding:82px 78px;box-shadow:inset 0 0 0 16px #3a3f45}
.watch img{display:block;width:100%;border-radius:150px}
.watch i{position:absolute;left:130px;right:130px;top:-420px;height:640px;background:#ffb000;border-radius:90px}
.watch i.low{top:auto;bottom:-1200px;height:1400px}
.watch b{position:absolute;right:-34px;top:300px;width:60px;height:170px;border-radius:24px;background:#3a3f45}
</style><h1><span>${title}</span></h1>${body}`,
  };
}

// The film is in the same folder, and stays.
for (const d of ['phone', 'pad', 'watch']) fs.rmSync(path.join(out, d), { recursive: true, force: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
for (const [kind, list] of [
  ['phone', PHONE],
  ['pad', PAD],
]) {
  fs.mkdirSync(path.join(out, kind), { recursive: true });
  await Promise.all(
    list.map(async (x, n) => {
      const { w, h, html } = page(kind, x);
      const p = await browser.newPage({ viewport: { width: w, height: h } });
      await p.setContent(html);
      await p.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]));
      // Apple takes no picture with transparency, so JPEG.
      await p.screenshot({ path: path.join(out, kind, `${n + 1}-${x[1]}.jpg`), type: 'jpeg', quality: 95 });
      await p.close();
    }),
  );
}
// Apple wants the screen of the Watch as it is.
fs.mkdirSync(path.join(out, 'watch'), { recursive: true });
const p = await browser.newPage({ viewport: { width: 416, height: 496 } });
for (const [n, s] of ['ask', 'other', 'calm'].entries()) {
  await p.setContent(`<style>*{margin:0}body{background:#000}</style><img src="${raw(`watch-${s}`)}">`);
  await p.screenshot({ path: path.join(out, 'watch', `${n + 1}-${s}.jpg`), type: 'jpeg', quality: 97 });
}
await browser.close();
console.log(
  fs
    .readdirSync(out, { recursive: true })
    .filter((f) => f.endsWith('.jpg'))
    .join('\n'),
);
