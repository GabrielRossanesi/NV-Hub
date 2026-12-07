export function portalMailConfigured() {
  return Boolean(process.env.NVHUB_PORTAL_EMAIL_KEY && process.env.NVHUB_PORTAL_EMAIL_FROM && process.env.BETTER_AUTH_URL);
}

export function portalMailLink(path: string) {
  const base = new URL(process.env.BETTER_AUTH_URL!);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname))) throw new Error('Origem do portal indisponível.');
  return new URL(path, base.origin).toString();
}

export async function sendPortalEmail(email: string, subject: string, text: string) {
  if (!portalMailConfigured()) throw new Error('O envio de e-mails do portal está indisponível.');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.NVHUB_PORTAL_EMAIL_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.NVHUB_PORTAL_EMAIL_FROM, to: [email], subject, text }),
    cache: 'no-store', signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('O provedor não aceitou o e-mail. Tente reenviar.');
}
