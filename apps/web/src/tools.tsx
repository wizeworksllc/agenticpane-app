/**
 * A badge of our own for each tool, with its own shape and color. Not the logos of the companies: those need their
 * permission.
 */
import { SquareTerminal } from 'lucide-react';
import type { ReactNode } from 'react';

export const TOOL_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  copilot: 'GitHub Copilot',
  shell: 'Terminal',
};
const SHORT: Record<string, string> = { claude: 'Claude', copilot: 'Copilot' };
/** For a card, where there is little room. */
export const shortTool = (cli: string) => SHORT[cli] ?? TOOL_NAMES[cli] ?? cli;

const edge = { stroke: '#fff', strokeWidth: 1.5 };
const SHAPES: Record<string, { shape: ReactNode; letters: string }> = {
  claude: { shape: <circle cx="18" cy="18" r="16.5" fill="#0b7272" {...edge} />, letters: 'Cl' },
  codex: {
    shape: <path d="M18 1.2 32.8 9.6v16.8L18 34.8 3.2 26.4V9.6z" fill="#6d4fe0" strokeLinejoin="round" {...edge} />,
    letters: 'Cx',
  },
  copilot: {
    shape: <rect x="1.5" y="4.5" width="33" height="27" rx="8" fill="#b3206f" {...edge} />,
    letters: 'Co',
  },
};

export function ToolBadge({ cli, size = 28 }: { cli: string; size?: number }) {
  const own = Object.hasOwn(SHAPES, cli) ? SHAPES[cli] : null;
  const name = TOOL_NAMES[cli] ?? cli;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      className="shrink-0"
      role="img"
      aria-label={name}
      data-tool={cli}
    >
      <title>{name}</title>
      {own ? (
        <>
          {own.shape}
          <text x="18" y="23.5" textAnchor="middle" fill="#fff" fontSize="15.5" fontWeight="800">
            {own.letters}
          </text>
        </>
      ) : (
        <>
          <rect x=".75" y=".75" width="34.5" height="34.5" rx="6" fill="#1f2328" {...edge} />
          <SquareTerminal x={7} y={7} width={22} height={22} color="#fff" />
        </>
      )}
    </svg>
  );
}
