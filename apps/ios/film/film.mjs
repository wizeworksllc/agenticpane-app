/**
 * Records the App Store video on a simulator. Needs a Mac.
 * Usage: pnpm build && node apps/ios/film/film.mjs ["iPhone 18 Pro"]
 * It leaves `film/out/raw.mp4`, and `film/out/marks.json`: the seconds of each scene and the place of each tap.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stage } from './stage.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ios = path.join(here, '..');
const out = path.join(here, 'out');
fs.mkdirSync(out, { recursive: true });
const device = process.argv[2] ?? 'iPhone 18 Pro';
const simctl = (...args) => {
  const r = spawnSync('xcrun', ['simctl', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `simctl ${args[0]}: ${r.stderr}`);
  return r.stdout;
};
const xcodebuild = (name, args, more = {}) => {
  const log = fs.openSync(path.join(out, `${name}.log`), 'w');
  const all = ['-project', 'AgenticPane.xcodeproj', '-scheme', 'AgenticPane', '-derivedDataPath', 'build', ...args];
  const p = spawn('xcodebuild', all, { cwd: ios, env: { ...process.env, ...more }, stdio: ['ignore', log, log] });
  return new Promise((ok) => p.on('close', ok));
};

const all = Object.values(JSON.parse(simctl('list', 'devices', 'available', '-j')).devices).flat();
const phone = all.find((d) => d.name === device);
assert.ok(phone, `No simulator "${device}". There are: ${all.map((d) => d.name).join(', ')}`);
const to = ['-destination', `platform=iOS Simulator,id=${phone.udid}`, 'ARCHS=arm64'];
assert.equal(await xcodebuild('build', [...to, 'build-for-testing']), 0, 'the app builds: see film/out/build.log');
// Before the simulator starts: that takes all of a small Mac for some minutes.
const set = await stage();
const ours = phone.state === 'Shutdown';
if (ours) simctl('boot', phone.udid);
simctl('bootstatus', phone.udid);
simctl('ui', phone.udid, 'appearance', 'dark');
const bar = [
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
];
simctl('status_bar', phone.udid, 'override', ...bar);

const marks = [];
let camera;
let t0;
const does = {
  '/action': () =>
    new Promise((ok, no) => {
      const file = path.join(out, 'raw.mp4');
      camera = spawn('xcrun', ['simctl', 'io', phone.udid, 'recordVideo', '--codec=h264', '--force', file]);
      const wait = setTimeout(() => no(new Error('the camera did not start')), 200_000);
      camera.stderr.on('data', (d) => {
        if (!/Recording started/.test(String(d))) return;
        clearTimeout(wait);
        t0 = Date.now();
        ok();
      });
    }),
  '/mark': (what) => marks.push({ at: (Date.now() - t0) / 1000, what }),
  '/cut': () =>
    new Promise((ok) => {
      camera.on('close', ok);
      camera.kill('SIGINT');
    }),
  '/cue': (name) => set.cue(name),
  '/allow': (code) => set.allow(code),
};
const helper = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  try {
    await does[req.url](body);
    res.end('ok');
  } catch (e) {
    console.log(`helper ${req.url}: ${e.message}`);
    res.writeHead(500).end(e.message);
  }
});
await new Promise((ok) => helper.listen(0, '127.0.0.1', ok));
let code = 1;
try {
  const more = {
    TEST_RUNNER_AP_FILM: device.startsWith('iPad') ? 'wide' : 'tall',
    TEST_RUNNER_AP_SERVER: set.server,
    TEST_RUNNER_AP_HELPER: `http://127.0.0.1:${helper.address().port}`,
    TEST_RUNNER_AP_EMAIL: set.person.email,
    TEST_RUNNER_AP_PASSWORD: set.person.password,
  };
  const test = ['-destination-timeout', '180', '-only-testing:UITests/FilmUITests/testFilm', 'test-without-building'];
  for (let n = 0; n < 4; n++) {
    code = await xcodebuild('film', [...to, ...test], more);
    // Sometimes Xcode does not see the simulator for a moment. Then nothing ran yet.
    if (!fs.readFileSync(path.join(out, 'film.log'), 'utf8').includes('Unable to find a device')) break;
    console.log('Xcode does not see the simulator. Again.');
    await new Promise((r) => setTimeout(r, 20_000));
  }
  fs.writeFileSync(path.join(out, 'marks.json'), JSON.stringify({ device, marks }, null, 1));
} finally {
  // After a failure the camera still runs. Without this signal its file is broken.
  if (camera && camera.exitCode === null && camera.signalCode === null) await does['/cut']();
  helper.close();
  await set.close();
  if (ours) simctl('shutdown', phone.udid);
}
console.log(code ? 'It failed. See film/out/film.log' : `Done: ${path.join(out, 'raw.mp4')}`);
process.exit(code ? 1 : 0);
