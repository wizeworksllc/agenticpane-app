/** Sign in, make an account, and choose a new password. */
import { Button, Input } from '@wizeworks/silicaui-react';
import { useState } from 'react';
import { ApiError, api, go, signIn, signUp } from './api.ts';
import { Logo, Notice } from './ui.tsx';

function Field(p: {
  id: string;
  label: string;
  type?: string;
  value: string;
  set: (v: string) => void;
  auto?: string;
  help?: string;
}) {
  return (
    <label htmlFor={p.id} className="block">
      <span className="mb-1 block text-sm font-semibold">{p.label}</span>
      <Input
        id={p.id}
        type={p.type ?? 'text'}
        className="w-full"
        value={p.value}
        onChange={(e) => p.set(e.target.value)}
        autoComplete={p.auto}
        required
      />
      {p.help && <span className="mt-1 block text-xs ink-idle">{p.help}</span>}
    </label>
  );
}

export function AuthScreen({ why }: { why?: string }) {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (mode === 'in') await signIn(email.trim(), password);
      else if (!(await signUp(name.trim() || email.split('@')[0]!, email.trim(), password))) setConfirm(email.trim());
    } catch (e) {
      // The account exists, but its email is not confirmed yet. The cloud sent a new link.
      if (e instanceof ApiError && e.status === 403) setConfirm(email.trim());
      else setError((e as Error).message);
    }
    setBusy(false);
  };
  if (confirm)
    return (
      <div className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-4 py-10" data-confirm-email>
        <Logo />
        <h1 className="text-2xl font-bold">Check your email</h1>
        <p>
          We sent a link to <strong>{confirm}</strong>. Open it in this browser to confirm your email and go on.
        </p>
        <p className="text-sm ink-idle">
          No mail after a few minutes? Look in the spam folder, or sign in again for a new link.
        </p>
        <Button
          onClick={() => {
            setConfirm(null);
            setMode('in');
          }}
        >
          Back to sign in
        </Button>
      </div>
    );
  const forgot = async () => {
    setError(null);
    await api('/api/auth/request-password-reset', {
      body: { email: email.trim(), redirectTo: `${location.origin}/reset-password` },
    }).catch(() => {});
    setSent(true);
  };
  return (
    <div className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-4 py-10">
      <Logo />
      <div>
        <h1 className="text-2xl font-bold">{mode === 'in' ? 'Sign in' : 'Make an account'}</h1>
        <p className="mt-1 text-sm ink-idle">
          {why ?? 'See and answer the agents on your computers, from any browser.'}
        </p>
      </div>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {mode === 'up' && <Field id="name" label="Your name" value={name} set={setName} auto="name" />}
        <Field id="email" label="Email" type="email" value={email} set={setEmail} auto="email" />
        <Field
          id="password"
          label="Password"
          type="password"
          value={password}
          set={setPassword}
          auto={mode === 'in' ? 'current-password' : 'new-password'}
          help={mode === 'up' ? 'At least 12 characters.' : undefined}
        />
        {error && <Notice tone="error">{error}</Notice>}
        {sent && <Notice>If this email has an account, a link to choose a new password is on its way.</Notice>}
        {mode === 'up' && (
          <p className="text-sm" data-terms>
            When you make an account, you agree to the{' '}
            <a className="underline" href="https://agenticpane.com/terms" target="_blank" rel="noreferrer">
              Terms of Service
            </a>
            . Our{' '}
            <a className="underline" href="https://agenticpane.com/privacy" target="_blank" rel="noreferrer">
              Privacy Policy
            </a>{' '}
            says what we keep.
          </p>
        )}
        <Button type="submit" color="primary" disabled={busy}>
          {mode === 'in' ? 'Sign in' : 'Make the account'}
        </Button>
      </form>
      <div className="flex justify-between text-sm">
        <button type="button" className="underline" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>
          {mode === 'in' ? 'Make an account' : 'I have an account'}
        </button>
        {mode === 'in' && (
          <button type="button" className="underline ink-idle" disabled={!email} onClick={() => void forgot()}>
            Forgot the password?
          </button>
        )}
      </div>
    </div>
  );
}

export function ResetScreen() {
  const token = new URLSearchParams(location.search).get('token') ?? '';
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  return (
    <div className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-4 py-10">
      <Logo />
      <h1 className="text-2xl font-bold">Choose a new password</h1>
      {done ? (
        <>
          <Notice>Your password is changed. All your browsers are signed out.</Notice>
          <Button color="primary" onClick={() => go('/', true)}>
            Sign in
          </Button>
        </>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            api('/api/auth/reset-password', { body: { newPassword: password, token } }).then(
              () => setDone(true),
              (x) => setError((x as Error).message),
            );
          }}
        >
          <Field
            id="new-password"
            label="New password"
            type="password"
            value={password}
            set={setPassword}
            auto="new-password"
            help="At least 12 characters."
          />
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" color="primary">
            Save the password
          </Button>
        </form>
      )}
    </div>
  );
}
