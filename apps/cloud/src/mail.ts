export interface Mail {
  to: string;
  subject: string;
  text: string;
  link: string;
}

export interface Mailer {
  /** True when mail really goes out. Then accounts must confirm their email. */
  live: boolean;
  send(m: Mail): Promise<void>;
}

/** No real sender yet (it is a decision for the hosting step). The mail goes to the log, and tests read `sent`. */
export function logMailer(log: (line: string) => void): Mailer & { sent: Mail[] } {
  const sent: Mail[] = [];
  return {
    live: false,
    sent,
    async send(m) {
      sent.push(m);
      log(`Mail to ${m.to}: ${m.subject} ${m.link}`);
    },
  };
}

export interface ResendOptions {
  apiKey: string;
  /** As `AgenticPane <noreply@agenticpane.com>`. The domain must be confirmed in Resend. */
  from: string;
  /** For tests. */
  fetch?: typeof fetch;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/** Sends through Resend (resend.com). A mail that Resend refuses is an error, so the person sees that it failed. */
export function resendMailer(o: ResendOptions): Mailer {
  const send = o.fetch ?? fetch;
  return {
    live: true,
    async send(m) {
      const html =
        `<p>${escapeHtml(m.text)}</p>` +
        `<p><a href="${escapeHtml(m.link)}">${escapeHtml(m.subject)}</a></p>` +
        `<p style="color:#666">If you did not ask for this, you can ignore this mail.</p>`;
      const r = await send('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${o.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: o.from,
          to: [m.to],
          subject: m.subject,
          text: `${m.text}\n\n${m.link}\n\nIf you did not ask for this, you can ignore this mail.`,
          html,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) throw new Error(`Resend did not send the mail (${r.status}).`);
    },
  };
}
