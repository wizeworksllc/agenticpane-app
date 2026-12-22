/** A short name for a branch, made from the task: `Fix the login page!` becomes `fix-the-login-page`. */
export function slugOf(task: string, max = 40): string {
  const words = task
    .split('\n')[0]!
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  let slug = '';
  for (const w of words) {
    const next = slug ? `${slug}-${w}` : w;
    if (next.length > max) break;
    slug = next;
  }
  return slug || (words[0] ?? '').slice(0, max);
}
