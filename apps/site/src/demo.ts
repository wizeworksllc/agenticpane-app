/** Makes the demo on the first page move. Without this file, the page still shows a full picture. */
const demo = document.querySelector<HTMLElement>('#demo')!;
const hint = document.querySelector<HTMLElement>('#hint')!;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms: number) => new Promise((r) => setTimeout(r, still ? 0 : ms));
const pane = (name: string) => demo.querySelector<HTMLElement>(`[data-pane="${name}"]`)!;

const COLORS = { Running: 'running', Completed: 'completed', 'Needs input': 'attention' } as const;
type State = keyof typeof COLORS;

function setState(p: HTMLElement, state: State) {
  const badge = p.querySelector<HTMLElement>('[data-state]')!;
  badge.textContent = state;
  badge.className = `badge badge-sm badge-${COLORS[state]}`;
  for (const c of demo.querySelectorAll<HTMLElement>('[data-count]')) {
    const all = [...demo.querySelectorAll('[data-state]')].filter((b) => b.textContent === c.dataset.count);
    c.textContent = `${all.length} ${c.dataset.count!.toLowerCase()}`;
  }
}

async function say(p: HTMLElement, lines: [string, string?][]) {
  const text = p.querySelector('pre')!;
  for (const [line, look] of lines) {
    await wait(900);
    const el = document.createElement('span');
    el.dataset.line = '';
    el.dataset.new = '';
    if (look) el.className = look;
    el.textContent = line;
    text.append(el);
    // Like a terminal: the oldest line leaves at the top.
    if (text.scrollHeight > text.clientHeight) text.firstElementChild?.remove();
  }
}

async function answer(yes: boolean) {
  const p = pane('ask');
  p.querySelector('[data-question]')!.remove();
  setState(p, 'Running');
  hint.textContent = 'That is all. You did not have to search for the terminal.';
  await say(
    p,
    yes
      ? [['Running pnpm add ws ...', 'ink-running'], ['18 tests passed', 'ink-completed'], ['Done.']]
      : [['OK. I use server-sent events instead.'], ['18 tests passed', 'ink-completed'], ['Done.']],
  );
  setState(p, 'Completed');
}

for (const b of demo.querySelectorAll<HTMLElement>('[data-answer]')) {
  b.addEventListener('click', () => void answer(b.dataset.answer === 'yes'), { once: true });
}

const work = pane('work');
new IntersectionObserver(async ([e], me) => {
  if (!e?.isIntersecting) return;
  me.disconnect();
  await wait(1500);
  await say(work, [
    ['It waits for a real timer.'],
    ['Updated checkout.test.ts'],
    ['checkout.test.ts took 0.3 s', 'ink-completed'],
    ['Done.'],
  ]);
  setState(work, 'Completed');
}).observe(work);
