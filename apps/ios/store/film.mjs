/**
 * Films the app for the App Store: 886 x 1920, under 30 seconds. App previews must show the app itself, so this is the
 * real app in a simulator, with the made-up agents and the "tour" of App/StoreSample.swift. Run shoot.mjs first.
 * node apps/ios/store/film.mjs [again]   "again" makes the captions again, without filming.
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..', '..');
const { chromium } = createRequire(path.join(root, 'apps/desktop/package.json'))('playwright-core');
const store = path.join(here, '..', 'build', 'store');
const mov = path.join(store, 'raw', 'tour.mov');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Cut from here. In this first moment the app opens. */
const FROM = 2.3;
const LENGTH = 27.5;
/** From, to (in seconds of the cut film) and the words. */
const WORDS = [
  [0.3, 3.8, 'All your agents,<br>on every computer'],
  [4.4, 7, 'Say yes,<br>and the work goes on'],
  [8.6, 15, 'Open any agent<br>in its real terminal'],
  [17.3, 20.8, 'See what each<br>computer is doing'],
  [21.7, 24.8, 'Start new work<br>from anywhere'],
  [25.5, 27.5, 'Your agents,<br>wherever you are'],
];

if (process.argv[2] !== 'again') {
  const all = JSON.parse(execFileSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'])).devices;
  const d = Object.values(all)
    .flat()
    .find((x) => x.name === 'iPhone 18 Pro Max');
  const sim = (args, env) => execFileSync('xcrun', ['simctl', ...args], { env: { ...process.env, ...env } });
  if (d.state !== 'Booted') sim(['boot', d.udid]);
  sim(['bootstatus', d.udid, '-b']);
  sim(['ui', d.udid, 'appearance', 'dark']);
  sim([
    'status_bar',
    d.udid,
    'override',
    '--time',
    '9:41',
    '--batteryState',
    'charged',
    '--batteryLevel',
    '100',
    '--wifiBars',
    '3',
    '--cellularBars',
    '4',
  ]);
  sim(['launch', '--terminate-running-process', d.udid, 'com.agenticpane.app'], {
    SIMCTL_CHILD_AP_SAMPLE: 'store',
    SIMCTL_CHILD_AP_SCENE: 'tour',
  });
  const p = spawn('xcrun', ['simctl', 'io', d.udid, 'recordVideo', '--codec=h264', '--force', mov], {
    stdio: 'ignore',
  });
  await sleep(32_000);
  p.kill('SIGINT');
  await new Promise((r) => p.once('exit', r));
  if (d.state !== 'Booted') sim(['shutdown', d.udid]);
}

const font = fs
  .readFileSync(
    path.join(root, 'packages/brand/node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2'),
  )
  .toString('base64');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const p = await browser.newPage({ viewport: { width: 886, height: 300 } });
const files = [];
for (const [n, [, , words]] of WORDS.entries()) {
  await p.setContent(`<style>@font-face{font-family:M;src:url(data:font/woff2;base64,${font});font-weight:200 800}
body{margin:0;height:300px;display:grid;place-items:center;background:transparent}
p{margin:0;padding:26px 46px 30px;border-radius:38px;background:#ffb000;color:#111315;font:800 56px/1.12 M;letter-spacing:-.03em;text-align:center;box-shadow:0 0 0 8px #111315}</style><p>${words}</p>`);
  await p.evaluate(() => document.fonts.ready);
  files.push(path.join(store, 'raw', `words-${n}.png`));
  await p.screenshot({ path: files.at(-1), omitBackground: true });
}
await browser.close();

const fades = WORDS.map(
  ([a, b], n) => `[${n + 1}]format=rgba,fade=in:st=${a}:d=0.25:alpha=1,fade=out:st=${b - 0.25}:d=0.25:alpha=1[w${n}]`,
);
let last = 'v';
const lays = WORDS.map(([a, b], n) => {
  const s = `[${last}][w${n}]overlay=0:1390:enable='between(t,${a},${b})'[o${n}]`;
  last = `o${n}`;
  return s;
});
fs.mkdirSync(path.join(store, 'final'), { recursive: true });
const out = path.join(store, 'final', 'preview-iphone.mp4');
const silent = WORDS.length + 1;
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-ss',
  String(FROM),
  '-t',
  String(LENGTH),
  '-i',
  mov,
  ...files.flatMap((f) => ['-loop', '1', '-t', String(LENGTH), '-i', f]),
  // Apple wants a sound track, also when it is silent.
  '-f',
  'lavfi',
  '-t',
  String(LENGTH),
  '-i',
  'anullsrc=channel_layout=stereo:sample_rate=48000',
  '-filter_complex',
  [`[0]fps=30,scale=886:1920:flags=lanczos,setsar=1[v]`, ...fades, ...lays].join(';'),
  '-map',
  `[${last}]`,
  '-map',
  `${silent}:a`,
  '-t',
  String(LENGTH),
  '-r',
  '30',
  '-c:v',
  'libx264',
  '-profile:v',
  'high',
  '-level',
  '4.0',
  '-pix_fmt',
  'yuv420p',
  '-b:v',
  '11M',
  '-maxrate',
  '12M',
  '-bufsize',
  '24M',
  '-c:a',
  'aac',
  '-b:a',
  '256k',
  '-movflags',
  '+faststart',
  out,
]);
console.log(out);
