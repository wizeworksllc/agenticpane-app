import { describe, expect, it } from 'vitest';
import { langOf, parseEnv, userEnv } from '../src/main/user-env.ts';

const M = '__agenticpane_env__';

describe('the environment of the user on a Mac', () => {
  it('reads only what is between the marks, with values over many lines', () => {
    expect(parseEnv(`Welcome!\n${M}PATH=/a:/b\0KEY=one\ntwo=2\0PWD=/x\0SHLVL=2\0${M}bye`)).toEqual({
      PATH: '/a:/b',
      KEY: 'one\ntwo=2',
    });
    expect(parseEnv('the shell broke')).toEqual({});
  });

  it('takes the PATH of the shell, and keeps what the app already has', async () => {
    const ask = async () => ({ PATH: '/Users/me/.local/bin:/usr/bin', HOME: '/other', API_KEY: 'k' });
    expect(await userEnv({ PATH: '/usr/bin', HOME: '/Users/me', LANG: 'nl_NL.UTF-8' }, 'en-US', ask)).toEqual({
      PATH: '/Users/me/.local/bin:/usr/bin',
      HOME: '/Users/me',
      LANG: 'nl_NL.UTF-8',
      API_KEY: 'k',
    });
    // A shell that does not answer must not take the PATH away.
    expect((await userEnv({ PATH: '/usr/bin' }, 'en-US', async () => ({}))).PATH).toBe('/usr/bin');
  });

  it('names a language that this Mac has', () => {
    expect(langOf('nl-NL', () => true)).toBe('nl_NL.UTF-8');
    expect(langOf('en-NL', () => false)).toBe('en_US.UTF-8');
    expect(langOf('en', () => true)).toBe('en_US.UTF-8');
  });

  it.runIf(process.platform === 'darwin')('asks a real shell', async () => {
    const env = await userEnv({ HOME: process.env.HOME, SHELL: '/bin/zsh', PATH: '/nothing' }, 'en-US');
    expect(env.PATH).toContain('/usr/bin');
    expect(env.LANG).toMatch(/UTF-8$/);
  });
});
