/**
 * Films the real desktop app on the made-up set: frames at double size, with their times and the places of each click.
 * Usage: pnpm build && node apps/ios/film/desk.mjs <new folder>
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stage } from './stage.mjs';

const out = path.resolve(process.argv[2]);
fs.mkdirSync(path.join(out, 'frames'), { recursive: true });
const set = await stage({ sharp: true });
let failed = 0;
try {
  const { app, page } = set.computers[0];
  page.setDefaultTimeout(process.env.CI ? 60_000 : 8_000);
  await app.evaluate(({ BrowserWindow, nativeTheme }) => {
    nativeTheme.themeSource = 'dark';
    BrowserWindow.getAllWindows()[0].setContentSize(1440, 810);
  });
  // The name of this computer must not show.
  await page.evaluate((name) => {
    const hide = () => {
      const all = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = all.nextNode(); n; n = all.nextNode())
        if (n.data.includes(name)) n.data = n.data.replaceAll(name, 'MacBook-Pro');
    };
    hide();
    new MutationObserver(hide).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, os.hostname());
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('[data-settings]').getByRole('button', { name: 'Dark', exact: true }).first().click();
  await page.locator('[data-settings]').getByRole('button', { name: 'Close' }).click();
  await page.waitForTimeout(2500);

  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  const marks = [];
  const t0 = Date.now() / 1000;
  const now = () => Date.now() / 1000 - t0;
  cdp.on('Page.screencastFrame', (f) => {
    const file = `${String(frames.length).padStart(5, '0')}.jpg`;
    frames.push({ file, at: f.metadata.timestamp - t0 });
    fs.writeFileSync(path.join(out, 'frames', file), Buffer.from(f.data, 'base64'));
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, maxWidth: 2880, maxHeight: 1620 });
  const hold = (s) => page.waitForTimeout(s * 1000);
  const mark = async (what, where) => marks.push({ what, at: now(), box: (await where?.boundingBox()) ?? undefined });
  const click = async (what, where) => {
    await where.waitFor();
    await mark(what, where);
    await where.click();
  };

  const id = set.computers[0].agents['Fix the due date on invoices'];
  const pane = page.locator(`[data-pane="${id}"]`);
  await mark('grid', pane);
  await hold(6);
  await click('yes', page.locator(`[data-question="${id}"]`).getByRole('button', { name: 'Yes' }));
  await hold(5);
  await click('big', pane.getByRole('button', { name: 'Make it big' }));
  await set.is('Fix the due date on invoices', 'done');
  await mark('done');
  await hold(4);
  // A big pane covers the changes, so it gets small first.
  await click('small', pane.getByRole('button', { name: 'Make it small again' }));
  await hold(1);
  // From the menu of the pane. The box of the branch shows a folder of this computer.
  await click('menu', pane.getByRole('button', { name: 'More' }));
  await click('changes', page.getByRole('menuitem', { name: 'Review changes' }));
  const review = page.locator(`[data-review="${id}"]`);
  await review.locator('[data-line="add"]').first().waitFor();
  await mark('diff', review.locator('[data-diff]'));
  await hold(5);
  await click('close', review.getByRole('button', { name: 'Back to the panes' }));
  await hold(1.5);
  await click('new', page.getByRole('button', { name: 'New pane' }).first());
  const sheet = page.getByRole('dialog');
  await sheet.waitFor();
  await hold(2);
  await mark('sheet', sheet);
  for (const t of ['Claude Code', 'Codex', 'Copilot']) await mark(t, sheet.getByText(t, { exact: true }).first());
  await mark('task', sheet.getByRole('textbox').first());
  await sheet.getByRole('textbox').first().pressSequentially('Add dark mode to the settings', { delay: 60 });
  await hold(1);
  await click('start', sheet.getByRole('button', { name: 'Start' }));
  await hold(7);
  await mark('end');
  await cdp.send('Page.stopScreencast');
  // The real window with its buttons, when this Mac permits it.
  if (process.platform === 'darwin') spawnSync('screencapture', ['-x', path.join(out, 'screen.png')]);
  fs.writeFileSync(path.join(out, 'marks.json'), JSON.stringify({ frames, marks }, null, 1));
  console.log(`${frames.length} frames in ${now().toFixed(1)} seconds`);
} catch (e) {
  failed = 1;
  console.error(e);
  await set.computers[0].page.screenshot({ path: path.join(out, 'failed.png') }).catch(() => {});
} finally {
  await set.close();
}
process.exit(failed);
