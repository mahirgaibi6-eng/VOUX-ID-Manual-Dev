import type { RequestHandler } from 'express';

const fields: Record<string, readonly string[]> = {
  '/auth/register': ['email', 'displayName', 'password', 'captchaToken'],
  '/auth/login': ['email', 'password', 'captchaToken'],
  '/auth/login/verify': ['challenge', 'code'],
  '/auth/refresh': [],
  '/auth/phone/request': ['phone', 'captchaToken'],
  '/auth/phone/verify': ['challenge', 'code'],
  '/auth/phone/enroll': ['phone'],
  '/auth/phone/confirm': ['challenge', 'code'],
  '/auth/phone/remove': [],
  '/auth/social/start': [],
  '/auth/social/link': [],
  '/auth/social/remove': [],
  '/auth/social/facebook/start': [],
  '/auth/social/facebook/link': [],
  '/auth/social/facebook/remove': [],
  ...Object.fromEntries(['microsoft', 'apple', 'organization'].flatMap((provider) => [
    ['/auth/social/' + provider + '/start', []],
    ['/auth/social/' + provider + '/link', []],
    ['/auth/social/' + provider + '/remove', []],
    ['/auth/social/' + provider + '/signup/request', ['email']],
    ['/auth/social/' + provider + '/signup/confirm', ['email', 'code']],
  ])),
  '/auth/magic/request': ['email', 'captchaToken'],
  '/auth/magic/verify': ['token'],
  '/auth/email-change/request': ['email'],
  '/auth/email-change/verify': ['token'],
  '/auth/mfa/start': ['method'],
  '/auth/mfa/confirm': ['method', 'challenge', 'code'],
  '/auth/password-reset/request': ['email', 'captchaToken'],
  '/auth/password-reset/confirm': ['token', 'password'],
  '/auth/password-reset/backup-code': ['email', 'code', 'password', 'question', 'answer'],
  '/auth/reauthenticate': ['currentPassword'],
  '/auth/login-hours': ['startHour', 'endHour'],
  '/auth/recovery-codes': [],
  '/auth/security-question': ['question', 'answer'],
  '/auth/account/delete': ['confirmation'],
  '/auth/profile-lock': ['locked'],
  '/auth/password/change': ['currentPassword', 'newPassword'],
  '/auth/account/freeze': ['currentPassword'],
  '/auth/sessions/policy': ['singleDevice'],
  '/auth/sessions/revoke': ['id'],
  '/auth/logout-all': [],
  '/auth/logout': [],
  '/guest-links': ['label', 'expiresInHours', 'oneTime', 'appSlug', 'appTargetUrl', 'browserRestricted', 'showName', 'showMemberSince', 'accessMode'],
};

export const validateRequestShape: RequestHandler = (request, response, next) => {
  const path = request.path.toLowerCase().replace(/\/$/, '');
  const method = request.method;
  const hasBody = Boolean(request.get('transfer-encoding')) || Number(request.get('content-length') ?? 0) > 0;
  const reject = (status: number, code: string, message: string) => {
    response.status(status).json({ error: { code, message } });
  };
  if (hasBody && !request.is('application/json')) return reject(415, 'JSON_REQUIRED', 'Send an application/json request body.');
  if (hasBody && (method === 'GET' || method === 'HEAD' || method === 'DELETE')) {
    return reject(400, 'REQUEST_BODY_NOT_ALLOWED', 'This endpoint does not accept a request body.');
  }
  const queryKeys = Object.keys(request.query);
  const allowedQuery = method !== 'GET' ? [] : path === '/auth/audit' ? ['before']
    : path === '/auth/social/callback' ? ['code', 'state', 'scope', 'authuser', 'prompt', 'hd', 'iss', 'error', 'error_description', 'error_uri']
    : /^\/auth\/social\/(microsoft|apple|organization)\/callback$/.test(path) ? ['code', 'state', 'session_state', 'error', 'error_description', 'error_uri']
    : path === '/auth/social/facebook/callback' ? ['code', 'state', 'error', 'error_reason', 'error_description', 'error_code'] : [];
  if (queryKeys.some((key) => !allowedQuery.includes(key) || typeof request.query[key] !== 'string')) {
    return reject(400, 'INVALID_QUERY', 'Unexpected or repeated query parameter.');
  }

  const allowed = method === 'POST' && Object.hasOwn(fields, path) ? fields[path]
    : method === 'POST' && /^\/guest\/[^/]+(?:\/session)?$/.test(path) ? []
    : method === 'PUT' && /^\/guest\/[^/]+\/note$/.test(path) ? ['note']
    : undefined;
  if (request.body !== undefined && allowed && Object.keys(request.body).some((key) => !allowed.includes(key))) {
    return reject(400, 'UNEXPECTED_REQUEST_FIELD', 'The request contains an unsupported field.');
  }
  next();
};
