import { useEffect, useRef } from 'react';

type Turnstile = {
  render: (node: HTMLElement, options: {
    sitekey: string; action: string; callback: (token: string) => void;
    'expired-callback': () => void; 'error-callback': () => void;
  }) => string;
  remove: (id: string) => void;
};

let pending: Promise<Turnstile> | undefined;
function getTurnstile(): Promise<Turnstile> {
  const provider = (window as Window & { turnstile?: Turnstile }).turnstile;
  if (provider) return Promise.resolve(provider);
  if (pending) return pending;
  pending = new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () => {
      const api = (window as Window & { turnstile?: Turnstile }).turnstile;
      if (api) resolve(api);
      else reject(new Error('CAPTCHA provider did not load.'));
    };
    script.onerror = () => reject(new Error('CAPTCHA provider did not load.'));
    document.head.append(script);
  }).catch((failure) => { pending = undefined; throw failure; });
  return pending;
}

export function CaptchaWidget({ siteKey, action, onToken, onError }: {
  siteKey: string; action: string; onToken: (token: string) => void; onError: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    let dispose: (() => void) | undefined;
    getTurnstile().then((api) => {
      if (!active || !host.current) return;
      const id = api.render(host.current, {
        sitekey: siteKey, action, callback: onToken,
        'expired-callback': () => onToken(''),
        'error-callback': () => { onToken(''); onError(); },
      });
      dispose = () => api.remove(id);
    }).catch(() => { if (active) onError(); });
    return () => { active = false; dispose?.(); };
  }, [siteKey, action, onToken, onError]);
  return <div ref={host} />;
}
