import { ServiceUnavailableException } from '@nestjs/common';
import { COPY } from './auth-copy.js';

export function language(raw?: string | null) {
  return raw?.startsWith('es') ? 'es' : raw?.startsWith('en') ? 'en' : 'pt';
}

export async function send(
  to: string,
  subject: string,
  text: string,
  id?: string,
  unsubscribe?: string,
) {
  const { RESEND_API_KEY, AUTH_EMAIL_FROM, RESEARCH_EMAIL_FROM } = process.env;
  const from = id ? RESEARCH_EMAIL_FROM || AUTH_EMAIL_FROM : AUTH_EMAIL_FROM;
  if (!from || !RESEND_API_KEY)
    throw new ServiceUnavailableException('Email unavailable');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: 'Bearer ' + RESEND_API_KEY,
      'Content-Type': 'application/json',
      ...(id ? { 'Idempotency-Key': id } : {}),
    },
    body: JSON.stringify({
      from,
      to,
      subject,
      text,
      headers: unsubscribe
        ? {
            'List-Unsubscribe': '<' + unsubscribe + '>',
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          }
        : undefined,
    }),
  });
  if (!response.ok)
    throw new ServiceUnavailableException('Email delivery failed');
}

export function authMail(kind: 'signup' | 'recovery') {
  return async (
    { user, url }: { user: { email: string }; url: string },
    request?: Request,
  ) => {
    const locale = language(request?.headers.get('accept-language'));
    const copy = COPY[locale];
    if (kind === 'signup') {
      const link = new URL(url);
      if (link.searchParams.get('callbackURL') === '/') {
        link.searchParams.set(
          'callbackURL',
          'nascenteapp://confirm-email?verified=true&locale=' + locale,
        );
        url = link.toString();
      }
    }
    const item = copy[kind];
    await send(
      user.email,
      item.subject,
      [
        item.heading,
        ...item.body,
        item.action,
        url,
        copy.common.expiryNote,
        copy.common.ignoreNote,
        copy.common.signOff,
      ].join('\n\n'),
    );
  };
}
