/** The desktop app, for every signed-in person. The file comes from storage with a link of a few minutes. */
import { Button } from '@wizeworks/silicaui-react';
import { Download, MonitorDown, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from './api.ts';

interface Info {
  ready: boolean;
  latest?: string;
}

interface Latest {
  version: string;
  file: string;
  size: number;
  sha256: string;
  signed: boolean;
  builtAt: string;
}

const isLatest = (v: unknown): v is Latest => {
  const l = v as Latest;
  return (
    !!l &&
    typeof l.version === 'string' &&
    typeof l.file === 'string' &&
    typeof l.size === 'number' &&
    typeof l.sha256 === 'string' &&
    typeof l.signed === 'boolean'
  );
};

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

type State = { kind: 'wait' } | { kind: 'hidden' } | { kind: 'ready'; latest: Latest };

export function DownloadCard() {
  const [s, setS] = useState<State>({ kind: 'wait' });
  useEffect(() => {
    let live = true;
    (async () => {
      const info = await api<Info>('/api/download');
      if (!info.ready || !info.latest) return { kind: 'hidden' } as const;
      const r = await fetch(info.latest, { credentials: 'omit', cache: 'no-store' });
      const latest: unknown = r.ok ? await r.json() : null;
      // No build yet: nothing to show.
      return isLatest(latest) ? ({ kind: 'ready', latest } as const) : ({ kind: 'hidden' } as const);
    })().then(
      (next) => live && setS(next),
      () => live && setS({ kind: 'hidden' }),
    );
    return () => {
      live = false;
    };
  }, []);

  if (s.kind === 'wait' || s.kind === 'hidden') return null;

  const l = s.latest;
  return (
    <section className="mb-5 rounded-box border border-base-300 bg-base-100 p-4" aria-label="Get the desktop app">
      <div className="flex flex-wrap items-center gap-3">
        <MonitorDown className="size-8 shrink-0 ink-brand" aria-hidden />
        <div className="min-w-0 flex-1">
          <strong className="block">AgenticPane for Windows</strong>
          <span className="text-sm ink-idle">
            Version {l.version} · {mb(l.size)} · Windows 10 and 11
          </span>
        </div>
        <Button
          color="primary"
          iconStart={<Download className="size-4" aria-hidden />}
          render={<a href={`/api/download/windows?file=${encodeURIComponent(l.file)}`} data-download="windows" />}
        >
          Download
        </Button>
      </div>
      {l.signed ? (
        <p className="mt-3 flex items-center gap-2 text-sm ink-idle">
          <ShieldCheck className="size-4 shrink-0 ink-completed" aria-hidden />
          Signed by Wize Works LLC.
        </p>
      ) : (
        <p className="mt-3 flex items-start gap-2 rounded-box bg-warning/10 p-3 text-sm">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 ink-attention" aria-hidden />
          <span>
            This is an early test build, and it is not signed yet. Use it at your own risk. Windows shows a blue box:
            click <strong>More info</strong>, then <strong>Run anyway</strong>.
          </span>
        </p>
      )}
      <details className="mt-2 text-xs ink-idle">
        <summary className="cursor-pointer">Check the file</summary>
        <p className="mt-1">
          SHA-256: <code className="break-all font-mono">{l.sha256}</code>
        </p>
        <p className="mt-1">
          In PowerShell: <code className="font-mono">Get-FileHash .\AgenticPane-Setup-{l.version}.exe</code>
        </p>
      </details>
    </section>
  );
}
