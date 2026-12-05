import { socialProviders, type SocialProvider } from '../../../shared/social-providers';
import { recoveryQuestions } from '../../../shared/recovery-questions';
import { CaptchaWidget } from '../components/CaptchaWidget';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { authApi, AuthApiError, type AuthUser } from '../lib/auth';
import { Icon } from '../components/Icon';
import { Badge, Button } from '../components/UI';

type AuthMode = 'login' | 'register' | 'recovery' | 'reset' | 'backup' | 'magic' | 'mfa' | 'phone' | 'phone-code';
type ExternalMethods = Awaited<ReturnType<typeof authApi.externalMethods>>;
type Feedback = { kind: 'success' | 'error'; text: string } | null;

export function AuthView({ onBack, onAuthenticated, resetPage = false }: {
  onBack: () => void;
  onAuthenticated: (user: AuthUser) => void;
  resetPage?: boolean;
}) {
  const [token, setToken] = useState(() => resetPage
    ? new URLSearchParams(window.location.hash.slice(1)).get('token') ?? ''
    : '');
  const [mode, setMode] = useState<AuthMode>(resetPage ? (token ? 'reset' : 'recovery') : 'login');

  useEffect(() => {
    if (resetPage && window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [resetPage]);
  const [siteKey, setSiteKey] = useState<string | null | undefined>(undefined);
  const [newPasswordMin, setNewPasswordMin] = useState(4);
  const [external, setExternal] = useState<ExternalMethods | null>(null);
  const [optionsUnavailable, setOptionsUnavailable] = useState(false);
  const [phoneChallenge, setPhoneChallenge] = useState('');
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaRevision, setCaptchaRevision] = useState(0);
  const captchaError = useCallback(() => {
    setFeedback({ kind: 'error', text: 'CAPTCHA could not load. Refresh the page and try again.' });
  }, []);
  const captchaAction = mode === 'recovery' ? 'recovery' : ['login', 'register', 'magic', 'phone'].includes(mode) ? mode : null;
  useEffect(() => {
    let active = true;
    authApi.externalMethods().then((value) => { if (active) setExternal(value); }).catch(() => { if (active) setOptionsUnavailable(true); });
    authApi.captcha().then((config) => {
      if (!active) return;
      setSiteKey(config.siteKey);
      setNewPasswordMin(config.newPasswordMin ?? 4);
    })
      .catch(() => { if (active) captchaError(); });
    return () => { active = false; };
  }, [captchaError]);
  const [secondFactor, setSecondFactor] = useState<{ challenge: string; method: 'email' | 'totp' } | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pendingProvider, setPendingProvider] = useState<SocialProvider | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const feedbackRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (feedback?.kind === 'error') feedbackRef.current?.scrollIntoView({ block: 'nearest' });
  }, [feedback]);

  useEffect(() => {
    if (!pendingProvider) return;
    function restorePage(event: PageTransitionEvent) {
      if (event.persisted) {
        setPendingProvider(null);
        setSubmitting(false);
      }
    }
    window.addEventListener('pageshow', restorePage);
    return () => window.removeEventListener('pageshow', restorePage);
  }, [pendingProvider]);
  const content = {
    login: ['Sign in to VOUX ID', '', 'Sign in'],
    register: ['Create your identity', 'Create your local VOUX ID account.', 'Create account'],
    recovery: ['Account recovery', 'Enter your account email to request a password reset link.', 'Send reset link'],
    magic: ['Sign in by email', 'Magic links work with a verified email. Accounts with two-step verification use a password and code.', 'Send sign-in link'],
    phone: ['Sign in by phone', 'Use the verified phone number linked in Settings.', 'Send SMS code'],
    'phone-code': ['Enter your SMS code', 'Use the code sent to your verified phone number.', 'Verify and sign in'],
    mfa: ['Two-step verification', secondFactor?.method === 'email' ? 'Enter the code sent to your email.' : 'Enter the code from your authenticator app.', 'Verify and sign in'],
    backup: ['Use a recovery code', 'Enter one saved code and choose a new password of 15–128 characters.', 'Reset password'],
    reset: ['Set a new password', 'Saving a new password signs you out of all existing sessions.', 'Save new password'],
  };
  const [title, description, submitLabel] = content[mode];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || (captchaAction && (siteKey === undefined || (siteKey && !captchaToken)))) return;
    const formElement = event.currentTarget;
    setFeedback(null);
    const form = new FormData(event.currentTarget);
    const displayName = String(form.get('displayName') ?? '');
    const email = String(form.get('email') ?? '');
    const password = String(form.get('password') ?? '');
    const passwordLength = [...password].length;
    const minLength = mode === 'backup' ? 15 : mode === 'register' || mode === 'reset' ? newPasswordMin : 4;
    if (mode !== 'recovery' && mode !== 'magic' && mode !== 'mfa' && mode !== 'phone' && mode !== 'phone-code' && (passwordLength < minLength || passwordLength > 128)) {
      setFeedback({ kind: 'error', text: `Use a password between ${minLength} and 128 characters.` });
      return;
    }
    if ((mode === 'reset' || mode === 'backup') && form.get('confirmPassword') !== password) {
      setFeedback({ kind: 'error', text: 'The passwords do not match.' });
      return;
    }
    setSubmitting(true);
    try {
      if (mode === 'phone') {
        const result = await authApi.phoneStart(String(form.get('phone') ?? ''), false, captchaToken);
        switchMode('phone-code');
        setPhoneChallenge(result.challenge);
        setFeedback({ kind: 'success', text: result.message });
      } else if (mode === 'phone-code') {
        const result = await authApi.phoneConfirm(phoneChallenge, String(form.get('code') ?? ''), false);
        if (result) onAuthenticated(result.user);
      } else if (mode === 'mfa' && secondFactor) {
        const result = await authApi.verifyLogin(secondFactor.challenge, String(form.get('code') ?? ''));
        onAuthenticated(result.user);
      } else if (mode === 'magic') {
        const result = await authApi.requestMagicLink(email, captchaToken);
        setFeedback({ kind: 'success', text: result.message });
      } else if (mode === 'recovery') {
        const result = await authApi.requestPasswordReset(email, captchaToken);
        setFeedback({ kind: 'success', text: result.message });
      } else if (mode === 'reset' || mode === 'backup') {
        if (mode === 'backup') await authApi.redeemRecoveryCode(email, String(form.get('code') ?? ''), password,
          String(form.get('question') ?? ''), String(form.get('answer') ?? ''));
        else await authApi.confirmPasswordReset(token, password);
        setToken('');
        formElement.reset();
        switchMode('login');
        setFeedback({ kind: 'success', text: 'Password updated. Sign in with your new password.' });
      } else if (mode === 'register') {
        await authApi.register({ displayName, email, password, captchaToken: captchaToken || undefined });
        formElement.reset();
        switchMode('login');
        setFeedback({ kind: 'success', text: 'Account created. Sign in with your email and password.' });
      } else {
        const result = await authApi.login({ email, password, captchaToken: captchaToken || undefined });
        if ('challenge' in result) {
          setSecondFactor(result);
          switchMode('mfa');
        } else {
          onAuthenticated(result.user);
        }
      }
    } catch (error) {
      const availableAt = error instanceof AuthApiError && error.availableAt;
      const message = availableAt
        ? `This account is frozen until ${new Date(availableAt).toLocaleString()}.`
        : error instanceof Error ? error.message : 'The request could not be completed.';
      setFeedback({ kind: 'error', text: message });
    } finally {
      if (captchaAction) { setCaptchaToken(''); setCaptchaRevision((old) => old + 1); }
      setSubmitting(false);
    }
  }

  async function socialSignIn(provider: SocialProvider) {
    if (submitting) return;
    setSubmitting(true);
    setPendingProvider(provider);
    setFeedback(null);
    try {
      window.location.assign((await authApi.socialStart(provider, false)).url);
    } catch (failure) {
      setFeedback({ kind: 'error', text: failure instanceof AuthApiError
        ? failure.message + ' You can also sign in with email.' : 'Could not open provider sign-in. Try again or sign in with email.' });
      setPendingProvider(null);
      setSubmitting(false);
    }
  }

  function switchMode(next: AuthMode) {
    if (mode === 'reset') setToken('');
    if (next !== 'mfa') setSecondFactor(null);
    if (next !== 'phone-code') setPhoneChallenge('');
    setCaptchaToken('');
    setMode(next);
    setFeedback(null);
    setShowPassword(false);
  }

  const isLogin = mode === 'login';
  const enabledProviders = socialProviders.filter(({ id }) => external?.[id] === true);

  return <div className={isLogin ? 'auth-layout auth-layout-login' : 'auth-layout'}>
    {!isLogin && <aside className="auth-aside"><button className="brand-lockup auth-brand" onClick={onBack} disabled={submitting}><span className="brand-mark">V</span><span>VOUX<span className="brand-light"> ID</span></span></button><div className="auth-aside-copy"><span className="eyebrow">YOUR IDENTITY, ELEVATED</span><h1>One identity.<br /><em>More possibility.</em></h1><p>A more thoughtful way to access the things that matter.</p><div className="auth-aside-foot"><span className="gold-line" /> <span>DESIGNED AROUND YOU</span></div></div><div className="auth-glow" aria-hidden="true" /></aside>}
    <main className="auth-main"><button className="auth-back" onClick={onBack} disabled={submitting}><Icon name="arrow" size={15} /> Back to workspace</button><section className="auth-card" aria-labelledby="auth-title">
      {isLogin ? <>
        <div className="auth-login-brand"><span className="brand-mark" aria-hidden="true">V</span></div>
        <h1 id="auth-title">{title}</h1>
      </> : <>
        <div className="auth-card-top"><Badge tone="gold">SECURE SIGN-IN</Badge><span>VOUX ID · 01</span></div>
        <div className="auth-emblem"><Icon name={mode === 'recovery' ? 'mail' : mode === 'register' ? 'user' : 'shield'} size={21} /></div>
        <h2 id="auth-title">{title}</h2><p className="auth-description">{description}</p>
        <div className="auth-demo-warning"><Icon name="info" size={15} /><span>Recovery options and two-step verification are available in Settings.</span></div>
      </>}
      {feedback && <div ref={feedbackRef} className={`auth-message auth-message-${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.text}</div>}
      {isLogin && (!external || enabledProviders.length > 0) && <>
        <section className="auth-options" aria-labelledby="auth-options-title">
          <h2 id="auth-options-title">Sign-in options</h2>
          {!external && <p className="auth-provider-status" role="status">
            {optionsUnavailable ? 'Could not load sign-in options. You can still try signing in with email.' : 'Loading sign-in options…'}
          </p>}
          {enabledProviders.map(({ id, name }) => <button key={id} className="auth-provider" type="button"
            disabled={submitting} onClick={() => void socialSignIn(id)}>
            <span>{pendingProvider === id ? `Opening ${name}…` : `Continue with ${name}`}</span>
            <span aria-hidden="true"><Icon name="arrow" size={16} /></span>
          </button>)}
          <span className="auth-provider-announcement" role="status">
            {pendingProvider && "Opening the provider’s sign-in page…"}
          </span>
        </section>
        <div className="auth-email-divider">or continue with email</div>
      </>}
      <form key={mode} className="auth-form" onSubmit={submit} aria-busy={submitting && !pendingProvider}>
        {mode === 'register' && <label className="field-label">Full name<div className="input-with-icon"><Icon name="user" size={16} /><input name="displayName" type="text" autoComplete="name" placeholder="Your name" maxLength={100} required /></div></label>}
        {mode !== 'reset' && mode !== 'mfa' && mode !== 'phone' && mode !== 'phone-code' && <label className="field-label">Email address<div className="input-with-icon"><Icon name="mail" size={16} /><input name="email" type="email" autoComplete="email" placeholder="name@example.com" maxLength={254} required /></div></label>}
        {mode === 'phone' && <label className="field-label">International phone number
          <input type="tel" name="phone" placeholder="+country code and number" autoComplete="tel" maxLength={20} required />
        </label>}
        {mode === 'phone-code' && <label className="field-label">SMS code
          <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{4,10}" maxLength={10} required />
        </label>}
        {mode === 'mfa' && <label className="field-label">Verification code
          <input name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
        </label>}
        {mode === 'backup' && <label className="field-label">Backup recovery code
          <input name="code" type="password" maxLength={40} autoComplete="off" required />
        </label>}
        {mode === 'backup' && <details>
          <summary>Answer a saved recovery question</summary>
          <label className="field-label">Question
            <select name="question"><option value="">Choose your saved question</option>
              {Object.entries(recoveryQuestions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label className="field-label">Private answer<input name="answer" type="password" maxLength={128} autoComplete="off" /></label>
        </details>}
        {mode !== 'recovery' && mode !== 'magic' && mode !== 'mfa' && mode !== 'phone' && mode !== 'phone-code' && <label className="field-label">{mode === 'reset' || mode === 'backup' ? 'New password' : 'Password'}<div className="input-with-icon"><Icon name="lock" size={16} /><input name="password" type={showPassword ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder="Enter your password" maxLength={256} required /><button className="input-action" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}><Icon name={showPassword ? 'eyeOff' : 'eye'} size={16} /></button></div>{mode === 'register' && <span className="auth-field-hint">Use {newPasswordMin} to 128 characters.</span>}</label>}
        {(mode === 'reset' || mode === 'backup') && <label className="field-label">Confirm new password
          <div className="input-with-icon"><Icon name="lock" size={16} /><input name="confirmPassword"
            type={showPassword ? 'text' : 'password'} autoComplete="new-password" maxLength={256} required /></div>
        </label>}
        {mode === 'login' && <div className="auth-inline-row"><span className="auth-remember-note">Sessions expire after 30 minutes of inactivity or 7 days.</span><button className="text-link" type="button" disabled={submitting} onClick={() => switchMode('recovery')}>Forgot password?</button></div>}
        {siteKey && captchaAction && <CaptchaWidget key={`${captchaAction}-${captchaRevision}`} siteKey={siteKey} action={captchaAction}
          onToken={setCaptchaToken} onError={captchaError} />}
        <Button type="submit" disabled={submitting || Boolean(captchaAction && (siteKey === undefined || (siteKey && !captchaToken)))}>{submitting && !pendingProvider ? 'Please wait…' : submitLabel} {!submitting && <Icon name="arrow" size={15} />}</Button>
      </form>
      {mode === 'login' && <div className="auth-switch">
        <button className="text-link" type="button" disabled={submitting} onClick={() => switchMode('magic')}>Sign in with an email link</button>
        {external?.phone && <button className="text-link" type="button" disabled={submitting} onClick={() => switchMode('phone')}>Sign in with SMS</button>}
      </div>}
      {(mode === 'recovery' || mode === 'reset' || mode === 'backup' || mode === 'magic' || mode === 'mfa' || mode === 'phone' || mode === 'phone-code') && <div className="auth-switch">
        {mode === 'recovery' && <button className="text-link" type="button" disabled={submitting} onClick={() => switchMode('backup')}>Use a backup code</button>}
        {mode === 'reset' && <button className="text-link" type="button" disabled={submitting} onClick={() => switchMode('recovery')}>Request a new link</button>}
        <button className="text-link" type="button" disabled={submitting} onClick={() => switchMode('login')}>Back to sign in</button>
      </div>}
      {(mode === 'login' || mode === 'register') && <div className="auth-switch"><span>{mode === 'login' ? 'New to VOUX ID?' : 'Already have an account?'}</span><button className="text-link" type="button" disabled={submitting} onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'Create an account' : 'Sign in'}</button></div>}
      <div className="auth-assurance"><Icon name="lock" size={14} /><span>Session tokens are held in an HttpOnly, SameSite cookie. Development runs on this device only.</span></div>
    </section><footer className="auth-footer"><span>© 2026 VOUX ID · Local development</span><button onClick={onBack} disabled={submitting}>Return to workspace</button></footer></main>
  </div>;
}
