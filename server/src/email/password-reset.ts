import { actionLink, emailLinkOrigin, transactionalEmail } from './transactional.ts';

export const RESET_TTL_MINUTES = 15;

export function passwordResetMailer() {
  const send = transactionalEmail();
  const origin = emailLinkOrigin();
  if (!send || !origin) return null;

  return (email: string, token: string) => send(email, 'Reset your VOUX ID password',
    `Use this link within ${RESET_TTL_MINUTES} minutes to reset your password:\n\n${actionLink(origin, '/reset-password', token)}\n\nIf you did not request a reset, you can ignore this email.`);
}
