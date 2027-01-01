/** Calls to the cloud. The session is a cookie that the page cannot read, so a stolen script cannot carry it away. */
import { useSyncExternalStore } from 'react';

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface Computer {
  id: string;
  name: string;
  publicKey: string;
  online: boolean;
  lastSeen: string | null;
  createdAt: string;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, o: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: o.method ?? (o.body === undefined ? 'GET' : 'POST'),
    headers: o.body === undefined ? {} : { 'content-type': 'application/json' },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
    credentials: 'same-origin',
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {}
  if (!res.ok) {
    const j = (json ?? {}) as { message?: string; error?: string; error_description?: string };
    throw new ApiError(res.status, j.message ?? j.error_description ?? j.error ?? `The server said ${res.status}.`);
  }
  return json as T;
}

/** A value that many parts of the screen can watch. */
export function cell<T>(value: T) {
  const watchers = new Set<() => void>();
  const c = {
    get: () => value,
    set(next: T) {
      if (Object.is(next, value)) return;
      value = next;
      for (const w of watchers) w();
    },
    watch(f: () => void) {
      watchers.add(f);
      return () => {
        watchers.delete(f);
      };
    },
    use: () => useSyncExternalStore(c.watch, c.get),
  };
  return c;
}

/** `undefined` while we ask, `null` when nobody is signed in. */
export const user = cell<User | null | undefined>(undefined);

export async function loadUser() {
  const s = await api<{ user: User } | null>('/api/auth/get-session').catch(() => null);
  user.set(s?.user ?? null);
}

/** The link in a "confirm your email" mail comes back to this page, as the /device page with its code. */
const here = () => location.pathname + location.search;

export async function signIn(email: string, password: string) {
  await api('/api/auth/sign-in/email', { body: { email, password, callbackURL: here() } });
  await loadUser();
}

/** False when the account must first confirm its email: then nobody is signed in yet. */
export async function signUp(name: string, email: string, password: string) {
  const r = await api<{ token: string | null }>('/api/auth/sign-up/email', {
    body: { name, email, password, callbackURL: here() },
  });
  if (!r?.token) return false;
  await loadUser();
  return true;
}

export async function signOut() {
  await api('/api/auth/sign-out', { body: {} }).catch(() => {});
  user.set(null);
}

/** Deletes the account and all that the cloud keeps for it. */
export async function deleteAccount(password: string) {
  await api('/api/auth/delete-user', { body: { password } }).catch((e) => {
    if (e instanceof ApiError && /invalid password/i.test(e.message))
      throw new ApiError(400, 'This password is not right.');
    throw e;
  });
  go('/?deleted', true);
  user.set(null);
}

export const computers = () => api<Computer[]>('/api/computers');
export const removeComputer = (id: string) => api(`/api/computers/${encodeURIComponent(id)}`, { method: 'DELETE' });

// ---------- the address bar. The app has a few screens, so it needs no router library.

export const where = cell(location.pathname + location.search);
window.addEventListener('popstate', () => where.set(location.pathname + location.search));
export function go(to: string, replace = false) {
  if (replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  where.set(to);
  window.scrollTo(0, 0);
}
