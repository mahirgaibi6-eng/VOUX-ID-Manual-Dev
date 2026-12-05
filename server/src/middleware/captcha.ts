import { createHash } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { RuntimeDatabase } from '../database/runtime-database.ts';

export function createCaptcha(database: RuntimeDatabase) {
  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim();
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  const hostname = process.env.TURNSTILE_HOSTNAME?.trim().toLowerCase();
  if ((siteKey || secret || hostname) && (!siteKey || !secret || !hostname)) {
    throw new Error('Turnstile requires a site key, secret key and expected hostname.');
  }
  const capture = database.prepare('INSERT OR IGNORE INTO captcha_redemptions (token_hash, expires_at) VALUES (?, ?)');
  const cleanup = database.prepare('DELETE FROM captcha_redemptions WHERE expires_at <= ?');

  function requireCaptcha(action: string): RequestHandler {
    return async (request, response, next) => {
      if (!secret) return next();
      const token = request.body?.captchaToken;
      const rejected = () => response.status(403).json({
        error: { code: 'CAPTCHA_REQUIRED', message: 'Complete a fresh CAPTCHA challenge and try again.' },
      });
      if (typeof token !== 'string' || !token.length || token.length > 2048) { rejected(); return; }
      const now = Date.now();
      cleanup.run(now);
      const hash = createHash('sha256').update(token).digest('hex');
      if (!capture.run(hash, now + 300_000).changes) { rejected(); return; }
      try {
        const verify = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ secret, response: token }),
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        });
        if (verify.ok) {
          const result = await verify.json();
          if (result.success === true && result.hostname === hostname && result.action === action) return next();
          rejected();
          return;
        }
        await verify.body?.cancel();
      } catch {
        // Verification is unavailable. Leave the action blocked.
      }
      response.status(503).json({ error: { code: 'CAPTCHA_UNAVAILABLE', message: 'CAPTCHA verification is temporarily unavailable.' } });
    };
  }
  return { siteKey: siteKey ?? null, requireCaptcha };
}
