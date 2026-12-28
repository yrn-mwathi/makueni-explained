import { config } from './config.js';
import { getSettings, one } from './db.js';

// Render's free plan blocks normal email ports, so alerts go through Resend's web API.
export const mailReady = () => !!process.env.RESEND_API_KEY;

export async function tellNewSubscriber(email) {
  const to = (await getSettings()).notify_email;
  if (!to || !mailReady()) return false;
  const { n } = await one('SELECT count(*)::int AS n FROM subscribers');
  const res = await fetch(process.env.RESEND_URL || 'https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: process.env.MAIL_FROM || `${config.name} <onboarding@resend.dev>`, to: [to],
      subject: `New subscriber: ${config.name}`,
      text: `${email} signed up for new posts.\n\nSubscribers so far: ${n}\nSee the list: ${config.siteUrl}/admin/subscribers`
    }),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return true;
}
