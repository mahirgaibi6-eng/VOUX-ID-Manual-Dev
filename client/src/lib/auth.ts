import { socialRoute, type SocialProvider } from '../../../shared/social-providers';
export type AuthUser = {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
};

export type SessionList = {
  singleDevice: boolean;
  sessions: { id: string; userAgent: string | null; sourceNetwork: string | null; countryCode: string | null; networkType: string | null; lastSeenAt: string; expiresAt: string; current: boolean }[];
};

export type AccountSecurity = {
  score: number;
  controls: { label: string; enabled: boolean }[];
  history: { day: string; score: number }[];
  attempts: { id: number; attemptedAt: string; succeeded: boolean; userAgent: string | null; sourceNetwork: string | null; countryCode: string | null; city: string | null; networkType: string | null }[];
};

export type SecurityAlert = {
  id: number;
  kind: 'new_browser' | 'unfamiliar_network' | 'login_after_failures' | 'login_blocked';
  sourceNetwork: string | null;
  userAgent: string | null;
  occurredAt: string;
};

type ApiErrorBody = { error?: { code?: string; message?: string }; availableAt?: string };

export class AuthApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly availableAt?: string) {
    super(message);
    this.name = 'AuthApiError';
  }
}

export type AuditPage = {
  events: { id: number; event: string; occurredAt: string }[];
  nextBefore: number | null;
};

export type LoginHours = { startHour: number | null; endHour: number | null };

let confirmPassword: (() => Promise<boolean>) | undefined;

export function registerPasswordConfirmation(handler: () => Promise<boolean>) {
  confirmPassword = handler;
  return () => { if (confirmPassword === handler) confirmPassword = undefined; };
}

let refreshInFlight: Promise<boolean> | undefined;

async function refreshSession(): Promise<boolean> {
  async function renew() {
    const status = await fetch('/api/auth/session-status', { cache: 'no-store' });
    if (status.ok) return true;
    const refresh = await fetch('/api/auth/refresh', { method: 'POST', cache: 'no-store' });
    if (refresh.ok) return true;
    if (refresh.status !== 409) return false;
    // Another tab may already have rotated the cookie.
    await new Promise((resolve) => window.setTimeout(resolve, 200));
    return (await fetch('/api/auth/session-status', { cache: 'no-store' })).ok;
  }
  async function withBrowserLock(): Promise<boolean> {
    return navigator.locks ? await navigator.locks.request('voux-session-refresh', renew) : await renew();
  }
  if (refreshInFlight) return refreshInFlight;
  const operation = withBrowserLock().catch(() => false).finally(() => { refreshInFlight = undefined; });
  refreshInFlight = operation;
  return operation;
}

export async function protectedFetch(path: string, options?: RequestInit): Promise<Response> {
  let response = await fetch(path, options);
  if (response.status === 401) {
    const payload = await response.clone().json().catch(() => null) as ApiErrorBody | null;
    if (payload?.error?.code === 'AUTHENTICATION_REQUIRED' && await refreshSession()) {
      response = await fetch(path, options);
    }
  }
  if (response.status !== 403 || !confirmPassword) return response;
  const payload = await response.clone().json().catch(() => null) as ApiErrorBody | null;
  if (payload?.error?.code !== 'REAUTHENTICATION_REQUIRED') return response;
  if (!await confirmPassword()) return response;
  return fetch(path, options);
}

async function request<T>(path: string, body?: Record<string, string | boolean | number | null | undefined>): Promise<T> {
  let response: Response;
  try {
    response = await protectedFetch(`/api/auth/${path}`, {
      method: body ? 'POST' : 'GET',
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new AuthApiError('The authentication service could not be reached. Start the local API and try again.', 0);
  }

  if (response.status === 204) return undefined as T;
  const payload = await response.json().catch(() => null) as (ApiErrorBody & T) | null;
  if (!response.ok) {
    throw new AuthApiError(
      payload?.error?.message ?? 'The request could not be completed.',
      response.status,
      payload?.error?.code,
      payload?.availableAt,
    );
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AuthApiError('The authentication service returned an invalid response.', response.status);
  }
  return payload;
}

export const authApi = {
  externalMethods: () => request<{ phone: boolean } & Record<SocialProvider, boolean>>('external-methods'),
  externalIdentities: () => request<{ phone: string | null; phoneAvailable: boolean } &
    Record<SocialProvider | `${SocialProvider}Available`, boolean>>('external-identities'),
  phoneStart: (phone: string, enroll: boolean, captchaToken?: string) =>
    request<{ challenge: string; message: string }>(enroll ? 'phone/enroll' : 'phone/request', { phone, ...(captchaToken ? { captchaToken } : {}) }),
  phoneConfirm: (challenge: string, code: string, enroll: boolean) =>
    request<{ user: AuthUser } | undefined>(enroll ? 'phone/confirm' : 'phone/verify', { challenge, code }),
  phoneRemove: () => request<void>('phone/remove', {}),
  socialStart: (provider: SocialProvider, link: boolean) => request<{ url: string }>(
    socialRoute(provider) + (link ? '/link' : '/start'), {},
  ),
  socialRemove: (provider: SocialProvider) => request<void>(socialRoute(provider) + '/remove', {}),
  socialSignupRequest: (provider: SocialProvider, email: string) =>
    request<{ message: string }>(socialRoute(provider) + '/signup/request', { email }),
  socialSignupConfirm: (provider: SocialProvider, email: string, code: string) =>
    request<{ user: AuthUser }>(socialRoute(provider) + '/signup/confirm', { email, code }),
  captcha: () => request<{ siteKey: string | null; newPasswordMin: number }>('captcha'),
  register: (input: { displayName: string; email: string; password: string; captchaToken?: string }) =>
    request<{ user: AuthUser; message: string }>('register', input),
  login: (input: { email: string; password: string; captchaToken?: string }) =>
    request<{ user: AuthUser } | { challenge: string; method: 'email' | 'totp' }>('login', input),
  verifyLogin: (challenge: string, code: string) =>
    request<{ user: AuthUser }>('login/verify', { challenge, code }),
  requestMagicLink: (email: string, captchaToken?: string) => request<{ message: string }>('magic/request', { email, ...(captchaToken ? { captchaToken } : {}) }),
  redeemMagicLink: (token: string) => request<{ user: AuthUser }>('magic/verify', { token }),
  requestEmailChange: (email: string) => request<{ message: string }>('email-change/request', { email }),
  verifyEmailChange: (token: string) => request<{ message: string }>('email-change/verify', { token }),
  mfa: () => request<{ method: 'email' | 'totp' | null; emailAvailable: boolean; totpAvailable: boolean }>('mfa'),
  startMfa: (method: 'email' | 'totp' | 'disable') =>
    request<{ challenge: string; method: 'email' | 'totp'; setupKey?: string }>('mfa/start', { method }),
  confirmMfa: (method: 'email' | 'totp' | 'disable', challenge: string, code: string) =>
    request<void>('mfa/confirm', { method, challenge, code }),
  me: async () => (await request<{ user: AuthUser }>('me')).user,
  requestPasswordReset: (email: string, captchaToken?: string) => request<{ message: string }>('password-reset/request', { email, ...(captchaToken ? { captchaToken } : {}) }),
  confirmPasswordReset: (token: string, password: string) =>
    request<void>('password-reset/confirm', { token, password }),
  reauthenticate: (currentPassword: string) => request<void>('reauthenticate', { currentPassword }),
  deleteAccount: (confirmation: string) => request<void>('account/delete', { confirmation }),
  recoveryCodes: () => request<{ remaining: number }>('recovery-codes'),
  generateRecoveryCodes: () => request<{ codes: string[] }>('recovery-codes', {}),
  securityQuestion: () => request<{ question: string | null }>('security-question'),
  setSecurityQuestion: (question: string | null, answer: string) => request<void>('security-question', { question, answer }),
  redeemRecoveryCode: (email: string, code: string, password: string, question?: string, answer?: string) =>
    request<void>('password-reset/backup-code', { email, code, password, ...(question && answer ? { question, answer } : {}) }),
  loginHours: () => request<LoginHours>('login-hours'),
  setLoginHours: (hours: LoginHours) => request<void>('login-hours', hours),
  audit: (before?: number) => request<AuditPage>(before === undefined ? 'audit' : `audit?before=${before}`),
  logout: () => request<void>('logout', {}),
  sessionStatus: () => request<void>('session-status'),
  profileLock: () => request<{ locked: boolean }>('profile-lock'),
  setProfileLock: (locked: boolean) => request<void>('profile-lock', { locked }),
  securityAlerts: () => request<{ alerts: SecurityAlert[] }>('security/alerts'),
  security: () => request<AccountSecurity>('security'),
  freezeAccount: (currentPassword: string) => request<{ frozenUntil: string }>('account/freeze', { currentPassword }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<void>('password/change', { currentPassword, newPassword }),
  sessions: () => request<SessionList>('sessions'),
  revokeSession: (id: string) => request<void>('sessions/revoke', { id }),
  setSingleDevice: (singleDevice: boolean) => request<void>('sessions/policy', { singleDevice }),
  logoutAll: () => request<void>('logout-all', {}),
};

export function sessionDevice(userAgent: string | null): string {
  if (!userAgent) return 'Unknown device';
  if (/iPhone/i.test(userAgent)) return 'iPhone';
  if (/iPad/i.test(userAgent)) return 'iPad';
  if (/Android/i.test(userAgent)) return 'Android device';
  if (/Windows/i.test(userAgent)) return 'Windows device';
  if (/Macintosh/i.test(userAgent)) return 'Mac';
  if (/Linux/i.test(userAgent)) return 'Linux device';
  return 'Unknown device';
}
