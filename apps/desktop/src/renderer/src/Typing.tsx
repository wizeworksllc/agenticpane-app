/**
 * Typing on a touch screen, in a browser. Typing in the terminal itself is hard there: the phone keyboard has no Esc,
 * Tab or arrows, and it does not correct words. So you write a whole line in a normal box, then send it. A row of keys
 * gives what the phone keyboard lacks, and a picture from the phone travels as a file.
 */
import { type Agent, isRunning } from '@agenticpane/protocol';
import { Button, Input } from '@wizeworks/silicaui-react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ImagePlus, Lock } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { ask, useCan } from './store.ts';
import { base64, PICTURE } from './Term.tsx';

const KEYS: { name: string; label: ReactNode; data: string }[] = [
  { name: 'Esc', label: 'Esc', data: '\x1b' },
  { name: 'Tab', label: 'Tab', data: '\t' },
  { name: 'Up', label: <ArrowUp className="size-4" />, data: '\x1b[A' },
  { name: 'Down', label: <ArrowDown className="size-4" />, data: '\x1b[B' },
  { name: 'Left', label: <ArrowLeft className="size-4" />, data: '\x1b[D' },
  { name: 'Right', label: <ArrowRight className="size-4" />, data: '\x1b[C' },
  { name: 'Ctrl+C', label: '^C', data: '\x03' },
  { name: 'Enter', label: '⏎', data: '\r' },
];

const KEY = 'h-9 min-w-10 shrink-0 rounded-field bg-base-300 px-2.5 font-mono text-[13px] font-semibold';

/** The picture becomes a file on the computer. The terminal then gets its path, as a paste. */
async function sendPicture(id: string, f: File) {
  const { path } = await ask('term.image', { id, type: f.type as 'image/png', data: await base64(f) }).then(
    (r) => r ?? { path: '' },
  );
  if (!path) return;
  const text = `${/\s/.test(path) ? `"${path}"` : path} `;
  const el = document.querySelector<HTMLElement & { terminal?: { paste(t: string): void } }>(`[data-term="${id}"]`);
  el?.dispatchEvent(new Event('ap-use'));
  if (el?.terminal) el.terminal.paste(text);
  else void ask('term.write', { id, data: text });
}

export function TypeArea({ agent, onTyping }: { agent: Agent; onTyping?: (on: boolean) => void }) {
  const [text, setText] = useState('');
  const [ctrl, setCtrl] = useState(false);
  const [open, setOpen] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const canType = useCan('term.write');
  const shell = agent.cli === 'shell';
  const send = (data: string) => {
    // This screen is in use for this terminal now, so the agent wraps its text for this screen.
    document.querySelector(`[data-term="${agent.id}"]`)?.dispatchEvent(new Event('ap-use'));
    void ask('term.write', { id: agent.id, data });
  };
  const typing = (on: boolean) => {
    setOpen(on);
    onTyping?.(on);
  };
  if (!isRunning(agent.status)) return null;
  if (!canType)
    return (
      <p className="flex shrink-0 items-center gap-2 border-t border-base-300 bg-base-200 px-3 py-2 text-xs ink-idle">
        <Lock className="size-3.5 shrink-0" aria-hidden />
        This browser can only read. You can allow typing on the computer.
      </p>
    );
  // A key keeps the keyboard of the phone open: the press must not take the focus from the text box.
  const keep = (e: React.PointerEvent) => e.preventDefault();
  return (
    <div className="shrink-0 border-t border-base-300 bg-base-200" data-type-bar>
      {open && (
        <div role="toolbar" aria-label="Keys" className="flex gap-1.5 overflow-x-auto px-2 pt-2" data-keys>
          {KEYS.slice(0, 2).map((k) => (
            <button
              key={k.name}
              type="button"
              aria-label={k.name}
              className={KEY}
              onPointerDown={keep}
              onClick={() => send(k.data)}
            >
              {k.label}
            </button>
          ))}
          <button
            type="button"
            aria-label="Ctrl"
            aria-pressed={ctrl}
            title="Ctrl with the next letter that you type"
            className={`${KEY} ${ctrl ? 'bg-primary text-primary-content' : ''}`}
            onPointerDown={keep}
            onClick={() => setCtrl(!ctrl)}
          >
            Ctrl
          </button>
          {KEYS.slice(2).map((k) => (
            <button
              key={k.name}
              type="button"
              aria-label={k.name}
              className={`${KEY} grid place-items-center`}
              onPointerDown={keep}
              onClick={() => send(k.data)}
            >
              {k.label}
            </button>
          ))}
          <button
            type="button"
            aria-label="Add a picture"
            className={`${KEY} grid place-items-center`}
            onPointerDown={keep}
            onClick={() => file.current?.click()}
          >
            <ImagePlus className="size-4" />
          </button>
        </div>
      )}
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        hidden
        onChange={(e) => {
          for (const f of e.target.files ?? []) if (PICTURE.test(f.type)) void sendPicture(agent.id, f);
          e.target.value = '';
        }}
      />
      <form
        className="flex items-center gap-2 p-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(`${text}\r`);
          setText('');
        }}
      >
        <Input
          className="min-w-0 flex-1 rounded-full"
          placeholder={shell ? 'Type a command…' : 'Type to the agent…'}
          aria-label="Type to the agent"
          value={text}
          enterKeyHint="send"
          // An agent reads sentences, so the phone may correct the words. A shell needs the exact letters.
          autoCapitalize={shell ? 'off' : 'sentences'}
          autoCorrect={shell ? 'off' : 'on'}
          spellCheck={!shell}
          onFocus={() => typing(true)}
          onBlur={() => typing(false)}
          onChange={(e) => {
            const next = e.target.value;
            // Ctrl and a letter is one key for the terminal, such as Ctrl+R.
            if (ctrl && next.length === text.length + 1 && next.startsWith(text)) {
              const c = next.at(-1)!.toUpperCase();
              if (/[A-Z@[\\\]^_]/.test(c)) {
                send(String.fromCharCode(c.charCodeAt(0) & 31));
                setCtrl(false);
                return;
              }
            }
            setText(next);
          }}
        />
        <Button type="submit" color="primary" shape="circle" aria-label="Send" onPointerDown={keep}>
          <ArrowRight className="size-5" />
        </Button>
      </form>
    </div>
  );
}
