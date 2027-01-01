import { describe, expect, it } from 'vitest';
import { isWebLink, serverOrigin } from '../src/shared/fleet.ts';

describe('the view of all computers', () => {
  it('shows only a server with https, or one on this computer', () => {
    expect(serverOrigin('https://app.agenticpane.com/')).toBe('https://app.agenticpane.com');
    expect(serverOrigin('http://localhost:8787')).toBe('http://localhost:8787');
    for (const s of [
      'http://app.agenticpane.com',
      'http://localhost.evil.com',
      'file:///etc/passwd',
      'javascript:alert(1)',
      '',
      'x',
    ])
      expect(serverOrigin(s), s).toBeNull();
  });
  it('lets only web links leave the app', () => {
    expect(isWebLink('https://example.com/a')).toBe(true);
    for (const s of ['file:///etc/passwd', 'smb://x/y', 'vscode://x', 'javascript:alert(1)', 'https://'])
      expect(isWebLink(s), s).toBe(false);
  });
});
