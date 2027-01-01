/** How projects, computers and states look. Each kind of thing has its own shape, so a full screen stays easy to read. */
import type { MachineKind, ProjectImage, ProjectLook, Workspace } from '@agenticpane/protocol';
import { useEffect } from 'react';
import type { Kind, Project } from './agents.ts';
import { cell, user } from './api.ts';
import type { Link } from './connect.ts';

export const HUES = [
  '#c2255c',
  '#6741d9',
  '#0b7285',
  '#8a5a2b',
  '#4a5060',
  '#9c36b5',
  '#a33a1c',
  '#5a7410',
  '#1864ab',
  '#2b2f36',
];
const PATTERNS = [
  <circle key="p" cx="34" cy="6" r="15" />,
  <path key="p" d="M0 40 40 0v40z" />,
  <path key="p" d="M0 0h40v9H0zM0 18h40v5H0zM0 32h40v8H0z" />,
  <circle key="p" cx="20" cy="20" r="17" />,
  <path key="p" d="M0 0h20v20H0zM20 20h20v20H20z" />,
  <path key="p" d="M20 0 40 20 20 40 0 20z" />,
  <path key="p" d="M0 0h10v40H0zM20 0h10v40H20z" />,
  <path key="p" d="M0 26q10-12 20 0t20 0v14H0z" />,
];
export const ICONS: Record<string, React.ReactNode> = {
  cart: (
    <>
      <path d="M3 4h3l2.5 11h9L20 7H7" />
      <circle cx="9.5" cy="19" r="1.3" />
      <circle cx="16.5" cy="19" r="1.3" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
      <path d="M11 18.5h2" />
    </>
  ),
  card: (
    <>
      <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
      <path d="M2.5 10h19M6 15h4" />
    </>
  ),
  book: <path d="M12 6c-2-2-5-2-9-2v14c4 0 7 0 9 2 2-2 5-2 9-2V4c-4 0-7 0-9 2zM12 6v14" />,
  game: (
    <>
      <rect x="2" y="7" width="20" height="11" rx="5.5" />
      <path d="M7 10.5v4M5 12.5h4M15.5 11.5h.1M18 13.5h.1" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 5.5 5.5" />
    </>
  ),
  pulse: <path d="M2 12h5l3-8 4 16 3-8h5" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <path d="M2.5 12h19M12 2.5c5 5 5 14 0 19M12 2.5c-5 5-5 14 0 19" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10.5" rx="2" />
      <path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" />
    </>
  ),
  data: (
    <>
      <ellipse cx="12" cy="5.5" rx="8" ry="3" />
      <path d="M4 5.5v13c0 4 16 4 16 0v-13M4 12c0 4 16 4 16 0" />
    </>
  ),
  flask: <path d="M9 3h6M10 3v6L4.5 19c-.6 1.2 0 2 1.5 2h12c1.5 0 2.1-.8 1.5-2L14 9V3M7 15h10" />,
  lens: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v5M21.5 12h-5M12 21.5v-5M2.5 12h5" />
    </>
  ),
};

export function lettersOf(name: string): string {
  const w = name.split(/[\s_.-]+/).filter(Boolean);
  const first = (s: string, n: number) => Array.from(s).slice(0, n).join('');
  return (w[1] ? first(w[0]!, 1) + first(w[1], 1) : first(name.trim(), 2)).toUpperCase();
}
/** The look of a project that nobody changed. The same name gives the same look on every device. */
export function lookOf(name: string): ProjectLook {
  let h = 2166136261;
  for (const c of name.trim().toLowerCase()) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  h = (h ^ (h >>> 15)) >>> 0;
  return {
    color: HUES[h % 8]!,
    pattern: (h >>> 8) % 8,
    kind: 'letters',
    text: lettersOf(name),
    icon: 'cart',
    image: null,
  };
}

// ---------- pictures, which live on the computers

export const pictures = cell<ReadonlyMap<string, string>>(new Map());
user.watch(() => {
  if (!user.get()) pictures.set(new Map());
});
const asked = new Set<string>();
/** The computer says what kind of picture it is, and the page shows nothing but these. */
export const dataUrl = (i: ProjectImage) =>
  /^image\/(png|jpeg|webp)$/.test(i.type) && /^[\w+/]+=*$/.test(i.data) ? `data:${i.type};base64,${i.data}` : null;
export function toImage(url: string): ProjectImage | null {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(url);
  return m && { type: m[1] as ProjectImage['type'], data: m[2]! };
}
async function fetchPicture(link: Link, w: Workspace, hash: string) {
  if (asked.has(hash) || pictures.get().has(hash)) return;
  asked.add(hash);
  try {
    const i = await link.call<ProjectImage | null>('project.image', { id: w.id });
    const url = i && dataUrl(i);
    if (url) pictures.set(new Map(pictures.get()).set(hash, url));
  } catch {
    // The letters show in its place. The next time that a tile appears, it asks again.
  } finally {
    asked.delete(hash);
  }
}

export function Tile({ look, picture, size }: { look: ProjectLook; picture?: string | null; size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      className="shrink-0"
      style={{ borderRadius: '22%' }}
      data-look={look.kind}
      aria-hidden="true"
    >
      <rect width="40" height="40" fill={look.color} />
      {look.kind === 'image' && picture ? (
        <image href={picture} width="40" height="40" preserveAspectRatio="xMidYMid slice" />
      ) : (
        <>
          <g fill="#fff" opacity=".18">
            {PATTERNS[look.pattern] ?? PATTERNS[0]}
          </g>
          {look.kind === 'icon' && Object.hasOwn(ICONS, look.icon) ? (
            <g
              transform="translate(6.5 6.5) scale(1.125)"
              fill="none"
              stroke="#fff"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {ICONS[look.icon]}
            </g>
          ) : (
            <text x="20" y="26.5" textAnchor="middle" fill="#fff" fontSize="18" fontWeight="800">
              {look.text}
            </text>
          )}
        </>
      )}
    </svg>
  );
}

export function ProjectTile({ p, size = 38 }: { p: Project; size?: number }) {
  const all = pictures.use();
  const hash = p.look.kind === 'image' ? p.look.image : null;
  const from = hash ? p.at.find((x) => x.w.look?.image === hash && x.m.c?.status === 'ready') : null;
  const link = from?.m.c?.link;
  useEffect(() => {
    if (link && hash) void fetchPicture(link, from!.w, hash);
  }, [link, hash]);
  return <Tile look={p.look} picture={hash ? all.get(hash) : null} size={size} />;
}

// ---------- computers and states

export function MachineIcon({ kind, size = 20 }: { kind: MachineKind; size?: number }) {
  return (
    <svg
      width={size * 1.2}
      height={size}
      viewBox="0 0 24 20"
      className="shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      strokeLinecap="round"
      data-machine-kind={kind}
      aria-hidden="true"
    >
      {kind === 'mini' ? (
        <>
          <rect x="2" y="7" width="20" height="8" rx="2.5" />
          <path d="M6 18h12M18 11h.1" />
        </>
      ) : kind === 'laptop' ? (
        <>
          <rect x="4" y="3" width="16" height="11" rx="1.5" />
          <path d="M1 17h22" />
        </>
      ) : (
        <>
          <rect x="1" y="3" width="13" height="10" rx="1.5" />
          <path d="M7.5 13v4M4 17h7" />
          <rect x="17" y="2" width="6" height="16" rx="1.5" />
          <path d="M20 6h.1" />
        </>
      )}
    </svg>
  );
}

export function Sign({ kind, size = 18 }: { kind: Kind; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" className="shrink-0" aria-hidden="true">
      {kind === 'needs' ? (
        <>
          <circle cx="10" cy="10" r="9" fill="#111" />
          <path d="M10 5v6M10 14.6v.1" stroke="#ffb000" strokeWidth="2.8" strokeLinecap="round" />
        </>
      ) : kind === 'working' ? (
        <>
          <circle cx="10" cy="10" r="9" fill="var(--g-run)" />
          <path d="m8 6 6 4-6 4z" fill="var(--color-base-100)" />
        </>
      ) : kind === 'done' ? (
        <>
          <circle cx="10" cy="10" r="9" fill="var(--g-ok)" />
          <path
            d="m6 10.5 3 3 5.5-6.5"
            stroke="var(--color-base-100)"
            strokeWidth="2.4"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : kind === 'failed' ? (
        <>
          <path d="M6.3 1h7.4L19 6.3v7.4L13.7 19H6.3L1 13.7V6.3z" fill="var(--g-bad)" />
          <path d="m7 7 6 6M13 7l-6 6" stroke="var(--color-base-100)" strokeWidth="2.400" strokeLinecap="round" />
        </>
      ) : kind === 'stopped' ? (
        <>
          <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="2" />
          <rect x="7" y="7" width="6" height="6" rx="1" fill="currentColor" />
        </>
      ) : (
        <>
          <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="m5 15 10-10" stroke="currentColor" strokeWidth="2" />
        </>
      )}
    </svg>
  );
}
