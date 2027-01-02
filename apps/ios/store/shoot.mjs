/**
 * Takes the raw pictures for the App Store from the real apps, with made-up agents (App/StoreSample.swift).
 * node apps/ios/store/shoot.mjs [phone|pad|watch ...]   Then: node apps/ios/store/frame.mjs
 */
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const here = path.dirname(fileURLToPath(import.meta.url));
const ios = path.join(here, '..');
const out = path.join(ios, 'build', 'store', 'raw');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = promisify(execFile);
const sim = (args, env = {}) => run('xcrun', ['simctl', ...args], { env: { ...process.env, ...env }, maxBuffer: 1e8 });
const all = JSON.parse(execFileSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'])).devices;
const find = (name) =>
  Object.values(all)
    .flat()
    .find((d) => d.name === name);
const APP = 'com.agenticpane.app';
const WATCH = `${APP}.watchkitapp`;
const SCENES = { fleet: [], agent: [], machines: ['-grid-by', 'machine'], new: [], projects: [] };
const DEVICES = { phone: 'iPhone 18 Pro Max', pad: 'iPad Pro 13-inch (M5)', watch: 'Apple Watch Series 12 (46mm)' };

fs.mkdirSync(out, { recursive: true });
const build = (scheme, platform) =>
  run(
    'xcodebuild',
    [
      '-project',
      path.join(ios, 'AgenticPane.xcodeproj'),
      '-scheme',
      scheme,
      '-configuration',
      'Debug',
      '-derivedDataPath',
      path.join(ios, 'build', `store-${scheme}`),
      '-destination',
      `generic/platform=${platform}`,
      'build',
    ],
    { maxBuffer: 1e9 },
  ).catch((e) => {
    throw new Error(
      (e.stdout ?? '')
        .split('\n')
        .filter((l) => /error:/.test(l))
        .join('\n') || e.message,
    );
  });
const boot = async (kind) => {
  const d = find(DEVICES[kind]);
  if (!d) throw new Error(`No simulator ${DEVICES[kind]}`);
  if (d.state !== 'Booted') await sim(['boot', d.udid]);
  await sim(['bootstatus', d.udid, '-b']);
  return { id: d.udid, started: d.state !== 'Booted' };
};

async function app(kind) {
  const { id, started } = await boot(kind);
  await sim([
    'install',
    id,
    path.join(ios, 'build/store-AgenticPane/Build/Products/Debug-iphonesimulator/AgenticPane.app'),
  ]);
  await sim([
    'status_bar',
    id,
    'override',
    '--time',
    '2027-01-04T09:41:00-06:00',
    '--batteryState',
    'charged',
    '--batteryLevel',
    '100',
    '--wifiBars',
    '3',
    '--cellularBars',
    '4',
    '--operatorName',
    '',
  ]).catch(() =>
    sim([
      'status_bar',
      id,
      'override',
      '--time',
      '9:41',
      '--batteryLevel',
      '100',
      '--wifiBars',
      '3',
      '--cellularBars',
      '4',
    ]),
  );
  for (const look of ['dark']) {
    await sim(['ui', id, 'appearance', look]);
    for (const [scene, args] of Object.entries(SCENES)) {
      await sim(['launch', '--terminate-running-process', id, APP, ...args], {
        SIMCTL_CHILD_AP_SAMPLE: 'store',
        SIMCTL_CHILD_AP_SCENE: scene,
      });
      await sleep(scene === 'agent' ? 5000 : 3500);
      await sim(['io', id, 'screenshot', path.join(out, `${kind}-${look}-${scene}.png`)]);
    }
  }
  await sim(['terminate', id, APP]).catch(() => {});
  if (started) await sim(['shutdown', id]);
}

const look = (color, pattern, text) => ({
  color,
  pattern,
  kind: text ? 'letters' : 'icon',
  text: text ?? '',
  icon: 'cart',
});
const card = (o) => ({
  id: o.agent,
  machine: 'm',
  question: 'q',
  title: 'Run this command?',
  machineKind: 'mini',
  ...o,
});
const orders = card({
  agent: 'a',
  name: 'Live orders',
  cli: 'claude',
  project: 'web-shop',
  look: look('#1864ab', 3),
  machineName: 'Studio',
  detail: 'pnpm add ws',
});
const trail = card({
  agent: 'b',
  name: 'Offline maps',
  cli: 'codex',
  project: 'trail-app',
  look: look('#a61e4d', 1, 'TR'),
  machineName: 'Office',
  detail: 'swift test',
});
// The numbers are the order of Kind in Grid.swift: 0 needs, 2 working, 3 done.
const counts = (n) =>
  [
    { kind: 0, n },
    { kind: 2, n: 5 },
    { kind: 3, n: 3 },
  ].filter((c) => c.n);
const BOARDS = { ask: [orders], other: [trail], calm: [] };

async function wrist() {
  const { id, started } = await boot('watch');
  await sim([
    'install',
    id,
    path.join(ios, 'build/store-Watch/Build/Products/Debug-watchsimulator/AgenticPaneWatch.app'),
  ]);
  let cards = [];
  const s = http.createServer((q, r) => {
    q.resume();
    r.end(JSON.stringify({ board: { signedIn: true, cards, counts: counts(cards.length), notes: [] } }));
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  for (const [name, b] of Object.entries(BOARDS)) {
    cards = b;
    await sim(['launch', '--terminate-running-process', id, WATCH], {
      SIMCTL_CHILD_AP_RELAY: `http://127.0.0.1:${s.address().port}`,
    });
    await sleep(6000);
    await sim(['io', id, 'screenshot', path.join(out, `watch-${name}.png`)]);
  }
  s.close();
  await sim(['terminate', id, WATCH]).catch(() => {});
  if (started) await sim(['shutdown', id]);
}

const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(DEVICES);
if (want.some((k) => k !== 'watch')) await build('AgenticPane', 'iOS Simulator');
if (want.includes('watch')) await build('Watch', 'watchOS Simulator');
const done = await Promise.allSettled(want.map((k) => (k === 'watch' ? wrist() : app(k))));
for (const [i, d] of done.entries()) console.log(want[i], d.status === 'fulfilled' ? 'ok' : d.reason.message);
process.exitCode = done.some((d) => d.status === 'rejected') ? 1 : 0;
