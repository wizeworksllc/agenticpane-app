/**
 * Tries the set without a Mac: the web app at the size of an iPhone does what the film does, and takes pictures.
 * Usage: pnpm build && pnpm --filter @agenticpane/web build && node apps/ios/film/rehearse.mjs <folder for pictures>
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stage } from './stage.mjs';

const apps = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { chromium } = createRequire(path.join(apps, 'desktop', 'package.json'))('playwright-core');
const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
const set = await stage({ webDir: path.join(apps, 'web', 'dist') });
let browser;
let page;
let failed = 0;
try {
  console.log('the set is ready');
  browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chrome', headless: true });
  const phone = { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
  page = await (await browser.newContext({ ...phone, colorScheme: 'dark' })).newPage();
  page.setDefaultTimeout(10_000);
  const shot = (name) => page.screenshot({ path: path.join(out, `${name}.png`) });
  await page.goto(set.server);
  await page.locator('#email').fill(set.person.email);
  await page.locator('#password').fill(set.person.password);
  await page.keyboard.press('Enter');
  await page
    .getByRole('button', { name: /for access$/ })
    .first()
    .waitFor();
  await shot('1-access');
  await page
    .getByRole('button', { name: /for access$/ })
    .first()
    .click();
  await page.locator('[data-code]').nth(1).waitFor();
  await shot('2-codes');
  for (const code of await page.locator('[data-code]').allTextContents()) await set.allow(code.trim());
  for (let n = 0; n < 2; n++) await page.getByRole('button', { name: 'Yes, it is mine' }).first().click();
  await page.getByText('Fix the due date on invoices').first().waitFor();
  await page.waitForTimeout(1500);
  await shot('3-fleet');
  set.cue('search-asks');
  await set.is('Make the search faster', 'needs');
  await page.waitForTimeout(800);
  await shot('4-another-asks');
  // A moment after something moved, no button works. So try again until it goes on.
  for (let n = 0; n < 8; n++) {
    await page
      .getByRole('button', { name: 'Yes' })
      .first()
      .click({ timeout: 2000 })
      .catch(() => {});
    if ((await set.agents()).find((a) => a.title.startsWith('Fix the due date')).status === 'working') break;
  }
  await set.is('Fix the due date on invoices', 'working');
  await page.waitForTimeout(700);
  await shot('5-answered');
  await page.getByRole('button', { name: 'Open Fix the due date on invoices' }).click();
  await page.waitForTimeout(5000);
  await shot('6-terminal');
  await page.getByText('Changes', { exact: true }).first().click();
  await page.waitForTimeout(1500);
  await shot('7-changes');
  await page.getByRole('button', { name: 'Close' }).first().click();
  await page.getByRole('button', { name: 'New agent' }).click();
  await page.waitForTimeout(800);
  await shot('8-new');
} catch (e) {
  failed = 1;
  console.error(e);
  await page?.screenshot({ path: path.join(out, 'failed.png') }).catch(() => {});
} finally {
  await browser?.close();
  await set.close();
}
process.exit(failed);
