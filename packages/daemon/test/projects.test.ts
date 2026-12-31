import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkName, cloneProject, makeProject, offer, placesOf, readAddress } from '../src/projects.ts';

let home = '';
beforeEach(() => {
  home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ap-projects-')));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));
const dir = (...p: string[]) => {
  const d = path.join(home, ...p);
  fs.mkdirSync(d, { recursive: true });
  return d;
};

describe('where a project can go', () => {
  it('offers the folders of your projects, then the usual ones', () => {
    const [a, b, c] = [dir('work', 'a'), dir('work', 'b'), dir('other', 'c')];
    const code = dir('code');
    expect(placesOf([c, a, b], home)).toEqual([path.join(home, 'work'), path.join(home, 'other'), code]);
  });
  it('offers a new folder when there is none, and never the top of a disk', () => {
    const top = path.parse(home).root;
    expect(placesOf([path.join(top, 'x')], home)).toEqual([path.join(home, 'Projects')]);
  });
  it('finds the git projects that are not added yet', () => {
    const added = dir('code', 'added');
    dir('code', 'added', '.git');
    dir('code', 'there', '.git');
    dir('code', 'plain');
    dir('code', '.hidden', '.git');
    expect(offer([added], home).folders).toEqual([path.join(home, 'code', 'there')]);
  });
});

it('takes only a name that is one folder', () => {
  expect(checkName(' my shop_2.0 ')).toBe('my shop_2.0');
  for (const bad of ['', '..', '.git', 'a/b', 'a\\b', '-x', 'a.', 'CON', 'nul.txt', 'a\nb', 'x'.repeat(101)])
    expect(() => checkName(bad), bad).toThrow();
});

it('takes only https and ssh addresses', () => {
  expect(readAddress('wizeworksllc/agenticpane')).toEqual({
    url: 'https://github.com/wizeworksllc/agenticpane',
    name: 'agenticpane',
  });
  expect(readAddress('https://github.com/a/b.git/').name).toBe('b');
  expect(readAddress('git@github.com:a/b.git').name).toBe('b');
  expect(readAddress('ssh://git@host:22/a/b').name).toBe('b');
  for (const bad of [
    'ext::sh -c touch% /tmp/x',
    '--upload-pack=touch x',
    '-a/b',
    'file:///etc',
    '/etc',
    '../x',
    'http://x.com/a',
    'git://x.com/a',
    'https://-x.com/a b',
    'ssh://-oProxyCommand=x/a',
    'git@-oProxyCommand=x:a',
    '-oProxyCommand=x@host:a',
    'https://x.com/a\n--config=x',
  ])
    expect(() => readAddress(bad), bad).toThrow(/not an address/);
});

it('makes an empty project that agents can copy, also when git does not know you', async () => {
  const old = { ...process.env };
  Object.assign(process.env, { HOME: home, GIT_CONFIG_GLOBAL: path.join(home, 'none'), GIT_CONFIG_NOSYSTEM: '1' });
  try {
    const p = await makeProject(path.join(home, 'Projects'), 'shop');
    const git = (...a: string[]) => execFileSync('git', ['-C', p, ...a], { encoding: 'utf8' }).trim();
    expect(git('rev-list', '--count', 'main')).toBe('1');
    expect(git('status', '--porcelain')).toBe('');
    await expect(makeProject(path.join(home, 'Projects'), 'shop')).rejects.toThrow(/already a folder/);
  } finally {
    for (const k of ['HOME', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'])
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
  }
});

it('says why a copy did not work, and leaves nothing behind', async () => {
  const place = dir('code');
  await expect(cloneProject(place, 'https://127.0.0.1:9/a/b', '')).rejects.toThrow(/could not copy it: .+/);
  await expect(cloneProject(place, 'https://me:key@127.0.0.1:9/a/b', '')).rejects.toThrow('Take the name and the key');
  expect(fs.readdirSync(place)).toEqual([]);
});
