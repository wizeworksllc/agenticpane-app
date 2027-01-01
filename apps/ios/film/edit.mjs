/**
 * Makes the App Store video from a recording: cuts, captions, and a ring where the finger taps. Needs ffmpeg.
 * Usage: node apps/ios/film/edit.mjs <folder with raw.mp4, marks.json and film.log> <new file.mp4>
 * Sizes and length are the ones that Apple asks for: 15 to 30 seconds, 30 frames a second, H.264, stereo sound.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const apps = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { chromium } = createRequire(path.join(apps, 'desktop', 'package.json'))('playwright-core');
const [from, to] = process.argv.slice(2);
assert.ok(from && to && !fs.existsSync(to), 'Give the folder of the recording, and a file that is not there yet.');
const { device, marks } = JSON.parse(fs.readFileSync(path.join(from, 'marks.json'), 'utf8'));
const wide = device.startsWith('iPad');
const [W, H] = wide ? [1600, 1200] : [886, 1920];
// The recording of a turned iPad lies on its side.
const fit = wide ? `transpose=2,scale=${W}:${H}` : `scale=${W}:-2,crop=${W}:${H}`;

const at = (what) => {
  const m = marks.findLast((x) => x.what === what || x.what.startsWith(`${what} `));
  assert.ok(m, `no mark "${what}"`);
  return m.at;
};
// The log of Xcode knows when each finger really came down. Its clock starts earlier than the camera.
const log = fs.readFileSync(path.join(from, 'film.log'), 'utf8').split('\n');
const time = (l) => Number(/t =\s+([\d.]+)s/.exec(l)?.[1]);
const yes = time(log.findLast((l) => l.includes('Tap "Yes, Fix the due date')));
const downs = log.filter((l) => l.includes('Synthesize event')).map((l) => time(l) - yes + at('tap yes'));
// The clock of the camera can run slow on a busy Mac. seen.json then gives the time in the picture of a tap
// ("yes", "start"), or the start of a scene ("live", "changes").
const seenFile = path.join(from, 'seen.json');
const seen = fs.existsSync(seenFile) ? JSON.parse(fs.readFileSync(seenFile, 'utf8')) : {};
const taps = marks
  .filter((m) => m.what.startsWith('tap '))
  .map((m) => {
    const [, name, x, y] = m.what.split(' ');
    return { name, x: Number(x), y: Number(y), at: seen[name] ?? downs.find((d) => d >= m.at) };
  });
const tap = (name) => taps.findLast((t) => t.name === name).at;

const live = seen.live ?? tap('yes') + 21.4;
const changes = seen.changes ?? at('tap close') - 3.8;

const scenes = [
  { start: at('needs') - 3.4, end: at('needs') - 0.1, words: 'All your coding agents.<br>One screen.' },
  { start: at('needs') + 0.2, end: at('needs') + 3.4, words: 'See at once<br>which one needs you' },
  { start: tap('yes') - 1, end: tap('yes') + 3.2, words: 'Tap Yes.<br>It goes on.' },
  // The work of this agent ends about 24 seconds after Yes. Show its last seconds and its result.
  { start: live, end: live + 4.2, words: 'Watch it work, live' },
  { start: changes, end: changes + (seen.changesFor ?? 3.5), words: 'Check every change' },
  { start: at('type'), end: tap('start') + 0.6, seconds: 4.4, words: 'Start new work<br>from anywhere' },
  {
    start: at('end') + 0.8,
    end: at('end') + 4.6,
    words: 'AgenticPane',
    small: 'You need AgenticPane on your computer,<br> and an account.',
  },
];

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-edit-'));
const ffmpeg = (...args) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
};
const font = fs.readFileSync(
  path.join(
    path.dirname(
      createRequire(path.join(apps, '..', 'packages', 'brand', 'package.json')).resolve(
        '@fontsource-variable/manrope/package.json',
      ),
    ),
    'files',
    'manrope-latin-wght-normal.woff2',
  ),
);
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: W, height: H } });
const picture = async (html, file, clip) => {
  await page.setContent(`<style>
    @font-face { font-family: M; src: url(data:font/woff2;base64,${font.toString('base64')}); font-weight: 200 800 }
    * { margin: 0; box-sizing: border-box } body { font-family: M; background: transparent; width: ${W}px; height: ${H}px }
    .bar { position: absolute; bottom: 0; width: 100%; height: ${wide ? 190 : 300}px; background: #ffb000; color: #111214;
      display: flex; flex-direction: column; gap: 14px; align-items: center; justify-content: center; text-align: center }
    b { font-weight: 800; font-size: ${wide ? 64 : 68}px; line-height: 1.12; letter-spacing: -0.02em }
    ${wide ? 'br { display: none }' : ''}
    i { font-style: normal; font-weight: 700; font-size: ${wide ? 34 : 34}px; line-height: 1.3; padding: 0 60px }
    .ring { width: 120px; height: 120px; border-radius: 50%; background: #ffffff66; border: 7px solid #fff; box-shadow: 0 0 24px #0009 }
  </style>${html}`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: file, omitBackground: true, ...(clip && { clip }) });
};
const ring = path.join(work, 'ring.png');
await picture('<div style="padding:20px"><div class="ring"></div></div>', ring, {
  x: 0,
  y: 0,
  width: 160,
  height: 160,
});

const parts = [];
for (const [n, s] of scenes.entries()) {
  const words = path.join(work, `${n}.png`);
  // On one line of a wide screen, the two halves need a space between them.
  const html = s.words.replace('<br>', wide ? ' ' : '<br>');
  await picture(`<div class="bar"><b>${html}</b>${s.small ? `<i>${s.small}</i>` : ''}</div>`, words);
  const long = s.end - s.start;
  const speed = long / (s.seconds ?? long);
  const mine = taps.filter((t) => t.at > s.start && t.at < s.end);
  const file = path.join(work, `${n}.mp4`);
  let chain = `[0:v]fps=60,trim=${s.start}:${s.end},setpts=(PTS-STARTPTS)/${speed},fps=30,${fit}[v0]`;
  mine.forEach((t, i) => {
    const when = (t.at - s.start) / speed;
    const place = `${Math.round(t.x * W - 80)}:${Math.round(t.y * H - 80)}`;
    chain += `;[v${i}][2:v]overlay=${place}:enable='between(t,${when - 0.45},${when + 0.15 / speed})'[v${i + 1}]`;
  });
  chain += `;[v${mine.length}][1:v]overlay=0:0,format=yuv420p[out]`;
  const same = ['-c:v', 'libx264', '-crf', '12', '-preset', 'fast', '-r', '30', '-an', file];
  ffmpeg('-i', path.join(from, 'raw.mp4'), '-i', words, '-i', ring, '-filter_complex', chain, '-map', '[out]', ...same);
  parts.push({ file, long: long / speed });
}
await browser.close();

const fade = 0.2;
let chain = '';
let last = '[0:v]';
let total = parts[0].long;
for (let n = 1; n < parts.length; n++) {
  chain += `${last}[${n}:v]xfade=transition=fade:duration=${fade}:offset=${(total - fade).toFixed(3)}[x${n}];`;
  last = `[x${n}]`;
  total += parts[n].long - fade;
}
assert.ok(total >= 15 && total <= 29.9, `Apple takes 15 to 30 seconds. This is ${total.toFixed(1)}.`);
ffmpeg(
  ...parts.flatMap((p) => ['-i', p.file]),
  ...['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'],
  ...[
    '-filter_complex',
    `${chain}${last}format=yuv420p[out]`,
    '-map',
    '[out]',
    '-map',
    `${parts.length}:a`,
    '-shortest',
  ],
  ...[
    '-c:v',
    'libx264',
    '-profile:v',
    'high',
    '-level',
    '4.0',
    '-b:v',
    '11M',
    '-minrate',
    '11M',
    '-maxrate',
    '11M',
    '-bufsize',
    '11M',
  ],
  // Apple asks for 10 to 12 megabits each second, also when the picture is still.
  ...['-x264-params', 'nal-hrd=cbr'],
  ...['-r', '30', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', to],
);
fs.rmSync(work, { recursive: true, force: true });
console.log(`${to}: ${total.toFixed(1)} seconds, ${W}x${H}`);
