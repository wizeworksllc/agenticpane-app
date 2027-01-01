/** Which pages the view of all computers may show. Plain http is only for a server on this computer, in tests. */
export function serverOrigin(server: string): string | null {
  if (!URL.canParse(server)) return null;
  const u = new URL(server);
  const here = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  return u.protocol === 'https:' || (u.protocol === 'http:' && here) ? u.origin : null;
}
/** Only normal web links may leave the app. */
export const isWebLink = (url: string) => /^https?:\/\//i.test(url) && URL.canParse(url);
