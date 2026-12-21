/** Two letters for a project: "AgenticPane" is AP, "wize-infrastructure" is WI, "axon" is AX. */
export function initials(name: string): string {
  const words = name
    .replace(/(\p{Ll}|\p{N})(?=\p{Lu})/gu, '$1 ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const letters = words.length > 1 ? words.slice(0, 2).map((w) => [...w][0]) : [...(words[0] ?? name)].slice(0, 2);
  return letters.join('').toUpperCase();
}
