/**
 * Takes the pictures of the website from the real screens, with made-up agents. Nothing of a real person is in them.
 * node scripts/site-pictures.mjs <folder for the pictures>
 * The pictures of the iPhone, iPad and Watch come from apps/ios/store/shoot.mjs. Run that first.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(path.join(root, 'apps/desktop/package.json'))('playwright-core');
const out = path.resolve(process.argv[2]);
fs.mkdirSync(out, { recursive: true });
const PORT = 4199;

/** Runs in the page, at the end of connect.ts: every line is a made-up computer. */
function sample() {
  const now = Date.now();
  const look = (id, name, color, pattern, kind, text, icon = '') => ({
    id, name, path: `/code/${name}`, branch: 'main', look: { color, pattern, kind, text, icon, image: null },
  });
  const LOOKS = [
    look('shop', 'web-shop', '#1864ab', 3, 'icon', 'WS', 'cart'),
    look('billing', 'billing', '#5a7410', 4, 'letters', 'BI'),
    look('trails', 'trail-app', '#a61e4d', 1, 'letters', 'TR'),
    look('recipes', 'recipe-box', '#5f3dc4', 2, 'letters', 'RB'),
    look('docs', 'docs', '#0b7285', 5, 'letters', 'DO'),
  ];
  // id, project, tool, title, status, words, minutes, sub-agents
  const FLEET = {
    studio: [
      ['orders', 'shop', 'claude', 'Live orders', 'needs', 'pnpm add ws', 2, 0],
      ['menu', 'recipes', 'codex', 'Import recipes', 'working', 'Writes src/import/parse.ts', 6, 2],
      ['tax', 'billing', 'claude', 'Tax rounding', 'working', 'Runs pnpm test', 11, 3],
      ['cache', 'shop', 'codex', 'Faster pages', 'done', 'Pages now load in 0.4 seconds. All 212 tests pass.', 24, 0],
      ['search', 'recipes', 'claude', 'Better search', 'working', 'Writes test/search.test.ts', 9, 1],
      ['email', 'shop', 'codex', 'Order emails', 'done', 'The emails look right on phones now.', 41, 0],
    ],
    office: [
      ['trail', 'trails', 'codex', 'Offline maps', 'needs', 'swift test', 1, 0],
      ['dark', 'trails', 'claude', 'Dark mode', 'working', 'Reads MapView.swift', 4, 1],
      ['guide', 'docs', 'copilot', 'Setup guide', 'done', 'The guide is ready, with a page for each system.', 38, null],
      ['gpx', 'trails', 'claude', 'GPX export', 'working', 'Runs swift test', 3, 2],
      ['api', 'docs', 'codex', 'API examples', 'working', 'Checks 31 code samples', 13, 0],
      ['photos', 'trails', 'codex', 'Photo upload', 'done', 'Photos upload in the background now.', 46, 0],
    ],
    desk: [
      ['slow', 'billing', 'codex', 'Slow query', 'working', 'Runs EXPLAIN on invoices', 8, 0],
      ['a11y', 'shop', 'claude', 'Screen reader', 'working', 'Checks 18 screens', 15, 4],
      ['date', 'recipes', 'claude', 'Footer date', 'done', 'Done. It was the time zone of the server.', 52, 0],
      ['pdf', 'billing', 'claude', 'PDF invoices', 'working', 'Compares 12 pages', 7, 2],
      ['cart', 'shop', 'codex', 'Save the cart', 'working', 'Edits src/cart/store.ts', 5, 0],
      ['units', 'recipes', 'codex', 'Metric units', 'done', 'You can switch between cups and grams.', 57, 0],
    ],
  };
  // The desk shows one project with four panes.
  const DESK = [
    ['orders', 'shop', 'claude', 'Live orders', 'needs', 'pnpm add ws', 2, 0],
    ['cart', 'shop', 'codex', 'Save the cart', 'working', 'Edits src/cart/store.ts', 5, 1],
    ['a11y', 'shop', 'claude', 'Screen reader', 'done', 'All 18 screens can be used with a screen reader.', 15, 0],
    ['dev', 'shop', 'shell', 'pnpm dev', 'idle', '', 60, null],
    ['tax', 'billing', 'claude', 'Tax rounding', 'working', 'Runs pnpm test', 11, 3],
    ['menu', 'recipes', 'codex', 'Import recipes', 'working', 'Writes src/import/parse.ts', 6, 2],
  ];
  const g = '\x1b[32m', r = '\x1b[31m', b = '\x1b[94m', d = '\x1b[90m', w = '\x1b[1m', o = '\x1b[0m';
  const TERMS = {
    orders: [`${d}❯${o} ${w}Show new orders without a reload${o}`, '', `${b}Reading src/orders (14 files)${o}`, '',
      'The page asks for orders every 30 seconds.', 'A live feed is faster, so I will send each', 'new order from the server.', '',
      `${g}✓${o} Updated ${w}src/orders/feed.ts${o}   ${g}+48${o} ${r}-6${o}`,
      `${g}✓${o} Added   ${w}test/feed.test.ts${o}   ${g}+63${o}`, '', `I need the ${w}ws${o} package for this.`],
    cart: [`${d}›${o} ${w}Keep the cart when the page closes${o}`, '', `${b}•${o} Reading src/cart/store.ts`, `${b}•${o} Reading src/cart/types.ts`, '',
      'The cart lives only in memory. I will save', 'it in the browser, and check it on load.', '',
      `${g}✓${o} Edited ${w}src/cart/store.ts${o}   ${g}+22${o} ${r}-3${o}`, `${g}✓${o} Added  ${w}src/cart/save.ts${o}    ${g}+31${o}`, '', `${b}•${o} Running pnpm test cart`],
    a11y: [`${d}❯${o} ${w}Make the shop work with a screen reader${o}`, '', `${b}Checking 18 screens${o}`, '',
      `${g}✓${o} Every button has a name`, `${g}✓${o} The cart says when it changes`, `${g}✓${o} Errors are read out at once`, '',
      `${b}Running pnpm test${o}`, `  ${g}212 passed${o}`, '', 'Done. All 18 screens can be used with', 'a screen reader.'],
    dev: [`${w}web-shop %${o} pnpm dev`, '', `  ${g}VITE${o} ready in 214 ms`, '', `  ${g}➜${o}  Local: http://localhost:3000/`, '',
      `${d}9:38:02${o} page reload src/cart/store.ts`, `${d}9:40:17${o} hmr update src/orders/feed.ts`],
  };
  const agentOf = ([id, workspaceId, cli, title, status, words, minutes, helpers], i) => ({
    id, workspaceId, cli, title, status, note: null, createdAt: i, turnAt: now - minutes * 60_000,
    turnMs: status === 'done' ? 240_000 : null, helpers, activity: status === 'working' ? words : null,
    question: status === 'needs' ? { id: 'q', title: 'Run this command?', detail: words, answerable: true } : null,
    ...(id === 'a11y' && { worktree: { folder: '/code/web-shop-copies/screen-reader', branch: 'ap/screen-reader', base: 'main' }, branch: 'ap/screen-reader', folder: '/code/web-shop-copies/screen-reader' }),
  });
  const desk = location.pathname.startsWith('/c/');
  const rowsOf = (id) => (desk ? DESK : FLEET[id]);
  const stateOf = (id) => {
    const agents = rowsOf(id).map(agentOf);
    const used = new Set(agents.map((a) => a.workspaceId));
    return {
      version: '0.2.19', agents, workspaces: LOOKS.filter((l) => used.has(l.id)),
      layout: { windows: [{ id: 'main', bounds: null, tabs: [], active: 'shop', split: null }], panes: {} },
      clis: [['claude', 'Claude Code'], ['codex', 'Codex'], ['copilot', 'GitHub Copilot'], ['shell', 'Terminal']].map(([i, label]) => ({ id: i, label, found: true, signedIn: true, version: null })),
      machines: [{ id: 'here', name: NAMES[id], here: true, kind: id === 'desk' ? 'desktop' : 'mini' }],
    };
  };
  const NAMES = { studio: 'Studio', office: 'Office', desk: 'Desktop' };
  const code = (kind, oldN, newN, text) => ({ kind, old: oldN, new: newN, text });
  const FILES = [
    ['src/cart/CartButton.tsx', 'changed', 7, 2], ['src/cart/CartStatus.tsx', 'added', 14, 0], ['src/checkout/Errors.tsx', 'changed', 9, 4],
    ['src/layout/Menu.tsx', 'changed', 11, 5], ['src/orders/OrderRow.tsx', 'changed', 6, 2], ['test/screen-reader.test.ts', 'added', 58, 0],
  ];
  const HUNK = { header: '@@ -8,11 +8,16 @@ export function CartButton({ count, open })', lines: [
    code('same', 8, 8, 'export function CartButton({ count, open }: Props) {'), code('same', 9, 9, '  return ('),
    code('del', 10, null, '    <div className="cart" onClick={open}>'), code('del', 11, null, '      <CartIcon />'),
    code('add', null, 10, '    <button'), code('add', null, 11, '      type="button"'), code('add', null, 12, '      className="cart"'),
    code('add', null, 13, '      onClick={open}'), code('add', null, 14, '      aria-label={`Cart, ${count} items`}'), code('add', null, 15, '    >'),
    code('add', null, 16, '      <CartIcon aria-hidden />'),
    code('same', 12, 17, '      <span className="badge">{count}</span>'), code('del', 13, null, '    </div>'), code('add', null, 18, '    </button>'),
    code('same', 14, 19, '  );'), code('same', 15, 20, '}'),
  ] };
  Link.prototype.tryOnce = async function () {
    const { computer } = this.now.get();
    const id = computer.id;
    const say = (e) => { for (const f of this.events) f(e); };
    const call = async (op, a) => {
      switch (op) {
        case 'state': return stateOf(id);
        case 'room.read': return { items: rowsOf(id).filter((x) => x[4] === 'done').map((x, n) => ({ n: n + 1, agentId: x[0], kind: 'agent', text: x[5], at: now })), more: false, now };
        case 'term.attach': {
          const text = TERMS[a.id] ?? [''];
          const cols = desk ? 60 : 92;
          const data = text.join('\r\n') + (a.id === 'dev' ? '' : '\x1b[?25l');
          setTimeout(() => say({ ev: 'term.snapshot', id: a.id, seq: 1, cols, rows: text.length + (a.id === 'dev' ? 1 : 0), data }), 0);
          return null;
        }
        case 'folder.status': return { branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, changed: 0, untracked: 0 };
        case 'usage.agents': return {};
        case 'usage.read': return { since: now - 9e8, credits: null, reading: null, limits: [{ cli: 'claude', minutes: 300, percent: 38, resetsAt: now + 7e6 }, { cli: 'codex', minutes: 10080, percent: 52, resetsAt: now + 2e8 }], buckets: [{ at: now - 4e6, tokens: { claude: { fresh: 2.4e6, cached: 3e7 }, codex: { fresh: 1.3e6, cached: 2e7 } } }] };
        case 'review.files': return { folder: '/code/web-shop-copies/screen-reader', base: 'main', overlaps: [], files: FILES.map(([p, kind, added, removed]) => ({ path: p, from: null, kind, added, removed, binary: false })) };
        case 'review.file': return { path: a.path, binary: false, tooBig: false, hunks: [HUNK] };
        case 'workspace.branches': return [{ name: 'main', current: true, folder: null }];
        case 'worktree.leftovers': return [];
        default: return null;
      }
    };
    this.now.set({
      ...this.now.get(), status: 'ready', state: stateOf(id),
      rights: { see: true, answer: true, type: true, start: true, stop: true, manage: true },
      line: { computerName: NAMES[id], call, close() {}, status: 'ready' },
    });
  };
}

const web = path.join(root, 'apps/web');
const vite = spawn(process.execPath, [path.join(web, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: web, stdio: 'ignore' });
const stopVite = () => vite.kill();
process.on('exit', stopVite);
const url = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) {
  if (await fetch(url).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 100));
}
const browser = await chromium.launch({ channel: 'chrome' });
const problems = [];

/** Makes a small WebP of a picture. `cut` keeps only the top part, as a share of its height. */
const squeezer = await (await browser.newContext()).newPage();
async function save(name, png, width, cut = 1) {
  const data = await squeezer.evaluate(
    async ([b64, width, cut]) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = document.createElement('canvas');
      c.width = width;
      c.height = Math.round(((img.height * cut) / img.width) * width);
      const x = c.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(img, 0, 0, img.width, img.height * cut, 0, 0, c.width, c.height);
      return [c.toDataURL('image/webp', 0.9), c.width, c.height];
    },
    [Buffer.from(png).toString('base64'), width, cut],
  );
  const bytes = Buffer.from(data[0].split(',')[1], 'base64');
  fs.writeFileSync(path.join(out, `${name}.webp`), bytes);
  console.log(`${name}.webp ${data[1]}x${data[2]} ${Math.round(bytes.length / 1024)} KB`);
}

async function shoot(name, at, size, { dark = false, act, only } = {}) {
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 2, colorScheme: dark ? 'dark' : 'light', locale: 'en-US', reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  await page.route(/\/src\/connect\.ts/, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: `${await res.text()}\n(${sample})();` });
  });
  await page.route(/\/api\//, (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = p === '/api/auth/get-session' ? { user: { id: 'u', email: 'you@example.com', name: 'You' } }
      : p === '/api/computers' ? [['studio', 'Studio'], ['office', 'Office'], ['desk', 'Desktop']].map(([id, n], i) => ({ id, name: n, publicKey: `0${i}`.repeat(32), online: true, lastSeen: null, createdAt: '2026-12-01T00:00:00Z' }))
      : {};
    return route.fulfill({ json });
  });
  await page.goto(url + at);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1200);
  await act?.(page);
  await page.waitForTimeout(700);
  const png = await (only ? page.locator(only) : page).screenshot();
  await save(name, png, Math.min(2400, png.readUInt32BE(16)));
  await ctx.close();
}

try {
  const wide = { width: 1360, height: 850 };
  await Promise.all([
    shoot('fleet', '/', wide),
    shoot('fleet-dark', '/', wide, { dark: true }),
    shoot('terminals', '/c/studio', wide),
    shoot('terminals-dark', '/c/studio', wide, { dark: true }),
    shoot('window', '/m/studio/a/orders', { width: 1100, height: 690 }, { only: '[role="dialog"], dialog[open]' }),
    shoot('changes', '/c/studio', wide, {
      act: async (p) => {
        await p.locator('[data-pane="a11y"]').getByRole('button', { name: /more|menu|options/i }).last().click();
        await p.getByRole('menuitem', { name: /change|review/i }).first().click();
      },
    }),
  ]);
  const raw = path.join(root, 'apps/ios/build/store/raw');
  const phone = (n) => fs.readFileSync(path.join(raw, `${n}.png`));
  await save('phone', phone('phone-light-fleet'), 720);
  await save('phone-dark', phone('phone-dark-fleet'), 720);
  await save('pad', phone('pad-light-fleet'), 1200, 0.77);
  await save('watch', phone('watch-ask'), 416);
} catch (e) {
  problems.push(e.message);
}
await browser.close();
stopVite();
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
}
