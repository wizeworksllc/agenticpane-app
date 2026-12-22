/** The page where a person lets the desktop app sign in, with the code that the app shows. */
import { Button, Input } from '@wizeworks/silicaui-react';
import { Monitor } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api, go } from './api.ts';
import { Notice, Shell } from './ui.tsx';

const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export function DeviceScreen() {
  const [code, setCode] = useState(clean(new URLSearchParams(location.search).get('user_code') ?? ''));
  const [step, setStep] = useState<'type' | 'check' | 'done' | 'denied'>('type');
  const [error, setError] = useState<string | null>(null);
  const check = useCallback(async (c: string) => {
    setError(null);
    try {
      await api(`/api/auth/device?user_code=${encodeURIComponent(c)}`);
      setStep('check');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  // A link from the app holds the code already. Check it once.
  const [first] = useState(code);
  useEffect(() => {
    if (first.length >= 8) void check(first);
  }, [first, check]);
  const answer = async (yes: boolean) => {
    try {
      await api(yes ? '/api/auth/device/approve' : '/api/auth/device/deny', { body: { userCode: code } });
      setStep(yes ? 'done' : 'denied');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Shell title="Sign in a computer">
      <div className="mx-auto mt-6 max-w-md text-center">
        <Monitor className="mx-auto size-10 ink-brand" aria-hidden />
        {step === 'type' && (
          <form
            className="mt-4 flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void check(code);
            }}
          >
            <p>Type the code that AgenticPane shows on your computer.</p>
            <Input
              aria-label="Code"
              className="mx-auto w-56 text-center font-mono text-2xl tracking-[0.3em]"
              value={code}
              maxLength={12}
              onChange={(e) => setCode(clean(e.target.value))}
              autoFocus
            />
            <Button type="submit" color="primary" disabled={code.length < 8}>
              Next
            </Button>
          </form>
        )}
        {step === 'check' && (
          <div className="mt-4 flex flex-col gap-4">
            <p>
              Let the AgenticPane app with the code <strong className="font-mono">{code}</strong> use your account?
            </p>
            <p className="text-sm ink-idle">
              Say yes only if you started this on your own computer just now. Then browsers can ask that computer for
              access.
            </p>
            <div className="flex justify-center gap-2">
              <Button variant="outline" color="neutral" onClick={() => void answer(false)}>
                No
              </Button>
              <Button color="primary" onClick={() => void answer(true)}>
                Yes, sign it in
              </Button>
            </div>
          </div>
        )}
        {step === 'done' && (
          <div className="mt-4 flex flex-col gap-4">
            <p className="text-lg font-bold">Your computer is signed in.</p>
            <p className="text-sm ink-idle">Go back to AgenticPane. Or open your computers here.</p>
            <Button color="primary" onClick={() => go('/', true)}>
              My computers
            </Button>
          </div>
        )}
        {step === 'denied' && <p className="mt-4">OK. The computer was not signed in.</p>}
        {error && (
          <div className="mt-4">
            <Notice tone="error">{error}</Notice>
          </div>
        )}
      </div>
    </Shell>
  );
}
