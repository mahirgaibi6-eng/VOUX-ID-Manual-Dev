export function frontendSecurityHeaders(development = false, captcha = false) {
  const policy = [
    "default-src 'none'",
    (development ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'") + (captcha ? ' https://challenges.cloudflare.com' : ''),
    ...(captcha ? ['frame-src https://challenges.cloudflare.com'] : []),
    development ? "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com" : "style-src 'self' https://fonts.googleapis.com",
    "style-src-attr 'unsafe-inline'",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https://f-droid.org https://images.unsplash.com",
    "media-src 'self' https://videos.pexels.com",
    development ? "connect-src 'self' ws://127.0.0.1:5173 ws://localhost:5173" : "connect-src 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ];
  return {
    'Content-Security-Policy': policy.join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
  };
}
