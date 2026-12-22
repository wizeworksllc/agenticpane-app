/**
 * One agent: its live terminal, the question if it asks one, and a bar to type.
 * The terminal keeps the size of the desktop, so the screen there does not change. On a small screen it scrolls.
 */
import { Button, Input } from '@wizeworks/silicaui-react';
import { Terminal } from '@xterm/xterm';
import { Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Answer, Pairing, useComputer } from './Computer.tsx';
import { call, conn, watchTerm } from './connect.ts';
import { Notice, Shell, StateBadge, ToolBadge, titleOf } from './ui.tsx';

const KEYS: [string, string][] = [
  ['Esc', '\x1b'],
  ['Tab', '\t'],
  ['↑', '\x1b[A'],
  ['↓', '\x1b[B'],
  ['←', '\x1b[D'],
  ['→', '\x1b[C'],
  ['Ctrl+C', '\x03'],
  ['Enter', '\r'],
];

function Screen({ id, canType }: { id: string; canType: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const typing = useRef(canType);
  typing.current = canType;
  useEffect(() => {
    const t = new Terminal({
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: window.innerWidth < 640 ? 10 : 13,
      cursorBlink: false,
      scrollback: 5000,
      theme: { background: '#101214', foreground: '#f5f5f5' },
      allowProposedApi: false,
    });
    t.open(box.current!);
    t.onData((data) => {
      if (typing.current) void call('term.write', { id, data }).catch(() => {});
    });
    const off = watchTerm(id, (m) => {
      if (m.ev === 'term.data') return t.write(m.data);
      t.reset();
      t.resize(m.cols, m.rows);
      t.write(m.data);
    });
    void call('term.attach', { id }).catch(() => {});
    return () => {
      off();
      void call('term.detach', { id }).catch(() => {});
      t.dispose();
    };
  }, [id]);
  return (
    <div className="term overflow-x-auto rounded-box bg-[#101214] p-2" data-terminal={id}>
      <div ref={box} className="w-max" />
    </div>
  );
}

function TypeBar({ id }: { id: string }) {
  const [text, setText] = useState('');
  const send = (data: string) => void call('term.write', { id, data }).catch(() => {});
  return (
    <div className="mt-3 flex flex-col gap-2">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(`${text}\r`);
          setText('');
        }}
      >
        <Input
          className="min-w-0 flex-1 font-mono"
          placeholder="Type to the agent…"
          aria-label="Type to the agent"
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <Button type="submit" color="primary">
          Send
        </Button>
      </form>
      <div className="flex flex-wrap gap-1.5">
        {KEYS.map(([name, data]) => (
          <Button key={name} size="xs" variant="outline" color="neutral" onClick={() => send(data)}>
            {name}
          </Button>
        ))}
      </div>
    </div>
  );
}

export function AgentScreen({ computerId, agentId }: { computerId: string; agentId: string }) {
  useComputer(computerId);
  const c = conn.use();
  const back = `/c/${encodeURIComponent(computerId)}`;
  const s = c?.computer.id === computerId ? c.state : null;
  const a = s?.agents.find((x) => x.id === agentId);
  const rights = c?.line?.rights;
  // The computer forgot this browser, or does not know it yet.
  if (c && (c.status === 'unpaired' || c.status === 'asking' || c.status === 'refused'))
    return (
      <Shell back={back}>
        <Pairing c={c} />
      </Shell>
    );
  if (c?.status !== 'ready' || !s)
    return (
      <Shell back={back}>
        <p className="mt-10 text-center ink-idle">{c?.reason ?? 'Connecting…'}</p>
      </Shell>
    );
  if (!a)
    return (
      <Shell back={back}>
        <Notice>This agent is gone.</Notice>
      </Shell>
    );
  const running = a.status === 'working' || a.status === 'needs' || a.status === 'starting' || a.status === 'idle';
  return (
    <Shell back={back} title={titleOf(a)}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <ToolBadge cli={a.cli} />
        <StateBadge status={a.status} />
        {a.branch && <span className="font-mono text-xs ink-idle">{a.branch}</span>}
        {a.activity && <span className="text-xs ink-idle">{a.activity}</span>}
        {rights?.stop && running && (
          <Button
            className="ml-auto"
            size="xs"
            variant="outline"
            color="error"
            onClick={() => void call('agent.stop', { id: a.id }).catch(() => {})}
          >
            <Square className="size-3" aria-hidden />
            Stop
          </Button>
        )}
      </div>
      {a.question && (
        <div className="mb-3">
          <Answer a={a} can={!!rights?.answer} />
        </div>
      )}
      <Screen id={a.id} canType={!!rights?.type} />
      {rights?.type ? (
        <TypeBar id={a.id} />
      ) : (
        <p className="mt-2 text-xs ink-idle">This browser can only read. You can allow typing on the computer.</p>
      )}
    </Shell>
  );
}
