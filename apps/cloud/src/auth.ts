import { type BetterAuthOptions, betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { deviceAuthorization } from 'better-auth/plugins';
import type { Db } from './db.ts';
import type { Mailer } from './mail.ts';

/** The desktop app signs in with this client id, through the device flow (the way a TV signs in). */
export const DESKTOP_CLIENT = 'agenticpane-desktop';
export const AUTH_BASE = '/api/auth';
const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

export interface AuthOptions {
  db: Db;
  publicUrl: string;
  secret: string;
  mailer: Mailer;
  /** Off only in tests. */
  rateLimit?: boolean;
  /** The one header that holds the visitor's address, set by our own proxy (Caddy sets X-Client-IP). */
  ipHeader?: string;
  /** The account is gone from the database. Its open connections must end. */
  onDeleted?: (userId: string) => void;
}

export function authOptions(o: AuthOptions) {
  const link = (page: string, token: string) => `${o.publicUrl}/${page}?token=${encodeURIComponent(token)}`;
  return {
    appName: 'AgenticPane',
    baseURL: o.publicUrl,
    basePath: AUTH_BASE,
    secret: o.secret,
    trustedOrigins: [o.publicUrl],
    telemetry: { enabled: false },
    database: o.db.authDatabase,
    // We have no social sign-in yet, and the computer token must not reach the account routes.
    disabledPaths: [
      '/sign-in/social',
      '/link-social',
      '/get-access-token',
      '/refresh-token',
      '/account-info',
      '/delete-user/callback',
    ],
    emailAndPassword: {
      enabled: true,
      // Without a real sender there is nothing to confirm with. On this computer the link goes to the log.
      requireEmailVerification: o.mailer.live,
      autoSignIn: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 30 * MINUTE,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) =>
        o.mailer.send({
          to: user.email,
          subject: 'Reset your AgenticPane password',
          text: 'Open this link to choose a new password. It works for 30 minutes.',
          link: link('reset-password', token),
        }),
    },
    user: {
      deleteUser: {
        enabled: true,
        // Sessions, computers and push tokens go with the user. A sign-in code for a computer has no such link.
        afterDelete: async (user) => {
          await o.db.query('DELETE FROM "deviceCode" WHERE "userId" = $1', [user.id]);
          o.onDeleted?.(user.id);
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Better Auth also takes a fresh session alone. Somebody at an open browser must not be able to do this.
        if (ctx.path === '/delete-user' && !ctx.body?.password)
          throw new APIError('BAD_REQUEST', { message: 'Type your password to delete the account.' });
      }),
    },
    emailVerification: {
      sendOnSignUp: o.mailer.live,
      // A person who lost the first mail gets a new one when they try to sign in.
      sendOnSignIn: o.mailer.live,
      autoSignInAfterVerification: true,
      expiresIn: 60 * MINUTE,
      sendVerificationEmail: async ({ user, url }) =>
        o.mailer.send({
          to: user.email,
          subject: 'Confirm your email for AgenticPane',
          text: 'Open this link to confirm your email.',
          link: url,
        }),
    },
    session: { expiresIn: 30 * DAY, updateAge: DAY, freshAge: 15 * MINUTE, cookieCache: { enabled: false } },
    verification: { storeIdentifier: 'hashed' },
    rateLimit: {
      enabled: o.rateLimit ?? true,
      storage: 'database',
      window: 60,
      max: 120,
      customRules: {
        '/sign-in/*': { window: 60, max: 10 },
        '/sign-up/email': { window: 60, max: 5 },
        '/request-password-reset': { window: 60, max: 3 },
        '/device/code': { window: 60, max: 10 },
        '/delete-user': { window: 60, max: 5 },
      },
    },
    advanced: {
      useSecureCookies: o.publicUrl.startsWith('https:'),
      cookiePrefix: 'agenticpane',
      ...(o.ipHeader ? { ipAddress: { ipAddressHeaders: [o.ipHeader] } } : {}),
    },
    plugins: [
      deviceAuthorization({
        expiresIn: '10m',
        interval: '5s',
        verificationUri: `${o.publicUrl}/device`,
        validateClient: (id: string) => id === DESKTOP_CLIENT,
      }),
    ],
  } satisfies BetterAuthOptions;
}

export const makeAuth = (o: AuthOptions) => betterAuth(authOptions(o));

export type Auth = ReturnType<typeof makeAuth>;

export interface Signed {
  userId: string;
  email: string;
  sessionId: string;
}

/** Who sent this request, from the session cookie of a browser. */
export async function browserSession(auth: Auth, headers: Headers): Promise<Signed | null> {
  const s = await auth.api.getSession({ headers }).catch(() => null);
  return s ? { userId: s.user.id, email: s.user.email, sessionId: s.session.id } : null;
}

/** Who sent this request, from the token that the desktop got with the device flow. */
export async function computerSession(auth: Auth, token: string | null): Promise<(Signed & { token: string }) | null> {
  if (!token || token.length > 200) return null;
  const ctx = await auth.$context;
  const found = await ctx.internalAdapter.findSession(token).catch(() => null);
  if (!found || new Date(found.session.expiresAt).getTime() <= Date.now()) return null;
  // A computer that is used stays signed in.
  if (new Date(found.session.expiresAt).getTime() - Date.now() < 29 * DAY * 1000)
    await ctx.internalAdapter
      .updateSession(token, { expiresAt: new Date(Date.now() + 30 * DAY * 1000) })
      .catch(() => undefined);
  return { userId: found.user.id, email: found.user.email, sessionId: found.session.id, token };
}

export function bearerOf(headers: Headers): string | null {
  const h = headers.get('authorization');
  const m = h && /^Bearer ([A-Za-z0-9._~+/=-]+)$/.exec(h);
  return m ? m[1]! : null;
}
