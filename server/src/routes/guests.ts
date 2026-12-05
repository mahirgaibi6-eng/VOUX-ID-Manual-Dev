import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { RuntimeDatabase } from '../database/runtime-database.ts';
import { accountNotifications } from '../email/transactional.ts';
import { requireOwnedResource } from '../middleware/owned-resource.ts';
import { sealAccountField } from '../auth/account-encryption.ts';
import { requireRole } from '../middleware/role.ts';
import { ownerSession, requireRecentAuthentication, validateOrigin } from './auth.ts';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const now = () => new Date().toISOString();

function transaction<T>(database: RuntimeDatabase, write: () => T): T {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = write();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

const guestIdleMs = 15 * 60_000;
const shareTokenPattern = /^[A-Za-z0-9_-]{40,64}$/;

type GuestLink = {
  id: string; ownerId: string; expiresAt: string; oneTime: number; usedAt: string | null;
  accessMode: 'view_only' | 'workspace_editor'; appSlug: string | null; appTargetUrl: string | null;
  showName: number; showMemberSince: number; browserRestricted: number;
  displayName: string; memberSince: string; profileLocked: number; guestNote: string;
};

function getLink(database: RuntimeDatabase, token: string | string[], timestamp: string): GuestLink | undefined {
  if (typeof token !== 'string' || !shareTokenPattern.test(token)) return;
  return database.prepare(`SELECT link.id, link.owner_id AS ownerId, link.expires_at AS expiresAt,
    link.one_time AS oneTime, link.used_at AS usedAt, link.access_mode AS accessMode,
    link.app_slug AS appSlug, link.app_target_url AS appTargetUrl, link.show_name AS showName,
    link.show_member_since AS showMemberSince, link.browser_restricted AS browserRestricted, voux_open(link.guest_note, link.guest_note_envelope, 'note:' || link.id) AS guestNote,
    voux_open(users.display_name, users.display_name_envelope, 'name:' || users.id) AS displayName, users.created_at AS memberSince, users.profile_locked AS profileLocked
    FROM guest_links AS link JOIN users ON users.id = link.owner_id
    WHERE link.token_hash = ? AND link.revoked_at IS NULL AND link.expires_at > ?
    AND (users.frozen_until IS NULL OR users.frozen_until <= ?)`)
    .get(sha256(token), timestamp, timestamp) as GuestLink | undefined;
}

function guestSessionHash(request: Request): string | null {
  const cookies = (request.headers.cookie ?? '').split(';').map((part) => part.trim())
    .filter((part) => part.startsWith('voux_guest='));
  const token = cookies[0]?.slice('voux_guest='.length);
  return cookies.length === 1 && shareTokenPattern.test(token) ? sha256(token) : null;
}

function activeGuestSession(database: RuntimeDatabase, request: Request, linkId: string): string | null {
  const hash = guestSessionHash(request);
  const cutoff = new Date(Date.now() - guestIdleMs).toISOString();
  return hash && database.prepare('SELECT 1 FROM guest_sessions WHERE token_hash = ? AND link_id = ? AND last_seen_at > ?')
    .get(hash, linkId, cutoff) ? hash : null;
}

function canEdit(link: GuestLink): boolean {
  return link.accessMode === 'workspace_editor' && !link.appSlug && !link.profileLocked;
}

function sharePayload(link: GuestLink) {
  const profile = {
    ...(!link.appSlug && link.showName ? { displayName: link.displayName } : {}),
    ...(!link.appSlug && link.showMemberSince ? { memberSince: link.memberSince.slice(0, 10) } : {}),
  };
  const editable = canEdit(link);
  return {
    profile, guestNote: link.accessMode === 'workspace_editor' && !link.appSlug ? link.guestNote : null,
    accessMode: editable ? 'workspace_editor' : 'view_only', appSlug: link.appSlug, appTargetUrl: link.appTargetUrl,
    permissions: {
      viewOnly: !editable, workspaceEditor: editable, personalSettingsLocked: true,
      lockedFields: ['displayName', 'email', 'address', 'password', 'images', 'files', 'securitySettings'],
      fields: Object.keys(profile), editableFields: editable ? ['guestNote'] : [], maskedFields: ['email', 'address', 'images', 'files'],
    },
    expiresAt: link.expiresAt,
  };
}

function unavailable(response: Response): void {
  response.status(404).json({ error: { code: 'LINK_UNAVAILABLE', message: 'This sharing link or guest session is unavailable.' } });
}

export function createGuestRouter(database: RuntimeDatabase) {
  const router = Router();
  const authenticated = ownerSession(database);
  const notifyAccount = accountNotifications(database);
  const guestSession: RequestHandler<{ token: string }> = (request, response, next) => {
    const link = getLink(database, request.params.token, now());
    if (!link || !activeGuestSession(database, request, link.id)) return unavailable(response);
    response.locals.link = link;
    response.locals.role = canEdit(link) ? 'guest_editor' : 'guest_viewer';
    next();
  };
  const guestRead = requireRole('guest_viewer', 'guest_editor');
  const guestEdit = requireRole('guest_editor');
  const recentAuth = requireRecentAuthentication(database);
  const ownsLink = requireOwnedResource(database, 'guest-link');
  router.get('/guest-links', authenticated, (req, res) => {
    const rows = database.prepare(`SELECT id, label, expires_at AS expiresAt, created_at AS createdAt, one_time AS oneTime, CASE WHEN app_slug IS NOT NULL THEN 'view_only' ELSE access_mode END AS accessMode, app_slug AS appSlug, used_at AS usedAt, revoked_at AS revokedAt, browser_restricted AS browserRestricted, show_name AS showName, show_member_since AS showMemberSince, voux_open(guest_note, guest_note_envelope, 'note:' || id) AS guestNote FROM guest_links WHERE owner_id=? ORDER BY created_at DESC, id DESC`).all(res.locals.userId) as Array<Record<string, unknown>>;
    res.json({ links: rows.map((row) => ({ ...row, status: row.revokedAt ? 'revoked' : String(row.expiresAt) <= now() ? 'expired' : (row.oneTime || row.browserRestricted) && row.usedAt ? 'used' : 'active' })) });
  });
  const publicTargetHosts: Record<string, string[]> = {
    youtube: ['youtube.com', 'www.youtube.com'], facebook: ['facebook.com', 'www.facebook.com'], whatsapp: ['wa.me', 'www.whatsapp.com', 'web.whatsapp.com'],
    chatgpt: ['chatgpt.com', 'www.chatgpt.com'], gemini: ['gemini.google.com'], instagram: ['instagram.com', 'www.instagram.com'], snapchat: ['snapchat.com', 'www.snapchat.com'],
    phonepe: ['phonepe.com', 'www.phonepe.com'], meesho: ['meesho.com', 'www.meesho.com'], flipkart: ['flipkart.com', 'www.flipkart.com'], 'amazon-shopping': ['amazon.in', 'www.amazon.in', 'amazon.com', 'www.amazon.com'],
    'google-pay': ['pay.google.com'], paytm: ['paytm.com', 'www.paytm.com'], navi: ['navi.com', 'www.navi.com'], telegram: ['t.me', 'telegram.org', 'www.telegram.org'],
    spotify: ['open.spotify.com', 'spotify.com', 'www.spotify.com'], netflix: ['netflix.com', 'www.netflix.com'], 'google-maps': ['maps.google.com', 'www.google.com'], gmail: ['mail.google.com', 'gmail.com', 'www.gmail.com'], chrome: ['google.com', 'www.google.com', 'chrome.google.com'],
    'google-drive': ['drive.google.com'], truecaller: ['truecaller.com', 'www.truecaller.com'], canva: ['canva.com', 'www.canva.com'], jiohotstar: ['hotstar.com', 'www.hotstar.com'], uber: ['uber.com', 'www.uber.com'],
    swiggy: ['swiggy.com', 'www.swiggy.com'], zomato: ['zomato.com', 'www.zomato.com'], myntra: ['myntra.com', 'www.myntra.com'], linkedin: ['linkedin.com', 'www.linkedin.com'], x: ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'],
    pinterest: ['pinterest.com', 'www.pinterest.com'], reddit: ['reddit.com', 'www.reddit.com'], discord: ['discord.com', 'www.discord.com'], zoom: ['zoom.us', 'www.zoom.us'], 'microsoft-teams': ['teams.microsoft.com'],
    'myjio': ["jio.com","www.jio.com","myjio.jio.com"],
    'airtel-thanks': ["airtel.in","www.airtel.in"],
    'irctc-rail-connect': ["irctc.co.in","www.irctc.co.in"],
    'ola': ["ola.com","www.ola.com"],
    'rapido': ["rapido.bike","www.rapido.bike"],
    'bookmyshow': ["bookmyshow.com","in.bookmyshow.com"],
    'ajio': ["ajio.com","www.ajio.com"],
    'nykaa': ["nykaa.com","www.nykaa.com"],
    'tata-1mg': ["1mg.com","www.1mg.com"],
    'practo': ["practo.com","www.practo.com"],
    'groww': ["groww.in","www.groww.in"],
    'zerodha-kite': ["zerodha.com","www.zerodha.com","kite.zerodha.com"],
    'cred': ["cred.club","www.cred.club"],
    'bajaj-finserv': ["bajajfinserv.in","www.bajajfinserv.in"],
    'google-photos': ["photos.google.com"],
    'google-calendar': ["calendar.google.com"],
    'google-meet': ["meet.google.com"],
    'google-keep': ["keep.google.com"],
    'microsoft-outlook': ["outlook.live.com","outlook.office.com"],
    'adobe-acrobat': ["adobe.com","www.adobe.com","acrobat.adobe.com"],
    'adobe-lightroom': ["lightroom.adobe.com","adobe.com","www.adobe.com"],
    'capcut': ["capcut.com","www.capcut.com"],
    'picsart': ["picsart.com","www.picsart.com"],
    'snapseed': ["snapseed.com","www.snapseed.com","play.google.com"],
    'inshot': ["inshot.com","www.inshot.com"],
    'kinemaster': ["kinemaster.com","www.kinemaster.com"],
    'duolingo': ["duolingo.com","www.duolingo.com"],
    'coursera': ["coursera.org","www.coursera.org"],
    'udemy': ["udemy.com","www.udemy.com"],
    'khan-academy': ["khanacademy.org","www.khanacademy.org"],
    'audible': ["audible.in","www.audible.in","audible.com","www.audible.com"],
    'amazon-music': ["music.amazon.in","music.amazon.com","amazon.in","www.amazon.in"],
    'youtube-music': ["music.youtube.com","youtube.com","www.youtube.com"],
    'jiosaavn': ["jiosaavn.com","www.jiosaavn.com"],
    'gaana': ["gaana.com","www.gaana.com"],
    'mx-player': ["mxplayer.in","www.mxplayer.in"],
    'sony-liv': ["sonyliv.com","www.sonyliv.com"],
    'zee5': ["zee5.com","www.zee5.com"],
    'prime-video': ["primevideo.com","www.primevideo.com","amazon.in","www.amazon.in"],
    'google-tv': ["tv.google","play.google.com"],
    'blinkit': ["blinkit.com","www.blinkit.com"],
    'zepto': ["zeptonow.com","www.zeptonow.com"],
    'bigbasket': ["bigbasket.com","www.bigbasket.com"],
    'tata-neu': ["tataneu.com","www.tataneu.com"],
    'makemytrip': ["makemytrip.com","www.makemytrip.com"],
    'redbus': ["redbus.in","www.redbus.in","redbus.com","www.redbus.com"],
    'google-authenticator': ["myaccount.google.com","accounts.google.com","google.com","www.google.com"],
    'microsoft-authenticator': ["microsoft.com","www.microsoft.com","aka.ms","login.microsoftonline.com"],
    'bitwarden': ["bitwarden.com","www.bitwarden.com"],
    'amazon-alexa': ["alexa.amazon.com","amazon.com","www.amazon.com"],
  };

  router.post('/guest-links', validateOrigin, authenticated, recentAuth, (req, res) => {
    const { label, expiresInHours, oneTime, accessMode = 'view_only', appSlug, appTargetUrl, browserRestricted = false, showName = true, showMemberSince = false } = (req.body ?? {}) as Record<string, unknown>;
    const validAppSlugs = ['voux-atelier', 'voux-studio', 'northstar-finance', 'aster-journal', 'form-field', 'oriel-health', ...Object.keys(publicTargetHosts)];
    if (typeof label !== 'string' || !label.trim() || label.trim().length > 80 || !Number.isInteger(expiresInHours) || (expiresInHours as number) < 1 || (expiresInHours as number) > 168 || (oneTime !== undefined && typeof oneTime !== 'boolean') || (accessMode !== 'view_only' && accessMode !== 'workspace_editor') || (appSlug !== undefined && (typeof appSlug !== 'string' || !validAppSlugs.includes(appSlug))) || (appTargetUrl !== undefined && typeof appTargetUrl !== 'string') || (Object.hasOwn(publicTargetHosts, String(appSlug)) && typeof appTargetUrl !== 'string')) {
      res.status(400).json({ error: { code: 'INVALID_GUEST_LINK', message: 'Provide a label and expiry from 1 to 168 hours.' } }); return;
    }
    if (typeof browserRestricted !== 'boolean' || typeof showName !== 'boolean' || typeof showMemberSince !== 'boolean'
        || (!appSlug && !showName && !showMemberSince)) {
      res.status(400).json({ error: { code: 'INVALID_GUEST_PERMISSIONS', message: 'Select at least one visible profile field.' } });
      return;
    }
    if (appSlug && accessMode !== 'view_only') {
      res.status(400).json({ error: { code: 'INVALID_GUEST_ACCESS', message: 'App links require view-only access.' } });
      return;
    }
    let safeTargetUrl: string | null = null;
    if (appTargetUrl !== undefined) {
      try {
        const target = new URL(appTargetUrl as string);
        const path = target.pathname;
        const allowedHosts = publicTargetHosts[String(appSlug)] || [];
        const validTarget = appSlug === 'youtube'
          ? allowedHosts.includes(target.hostname) && /^\/(?:@[A-Za-z0-9._-]{3,30}|channel\/[A-Za-z0-9_-]{10,}|c\/[A-Za-z0-9._-]{1,100}|user\/[A-Za-z0-9._-]{1,100})\/?$/.test(path)
          : appSlug === 'facebook'
            ? allowedHosts.includes(target.hostname) && /^\/[A-Za-z0-9.][A-Za-z0-9._-]{0,99}\/?$/.test(path)
            : appSlug === 'whatsapp'
              ? allowedHosts.includes(target.hostname) && (target.hostname === 'wa.me' ? /^\/[0-9]{7,15}\/?$/.test(path) : path === '/send' || path === '/')
              : allowedHosts.includes(target.hostname);
        if (target.protocol !== 'https:' || !validTarget || target.username || target.password || target.port || target.search || target.hash) throw new Error('invalid target');
        safeTargetUrl = target.origin + target.pathname.replace(/\/$/, '');
      } catch {
        res.status(400).json({ error: { code: 'INVALID_GUEST_TARGET', message: 'Enter a public URL for the selected app.' } }); return;
      }
    }
    const token = randomBytes(32).toString('base64url');
    const id = randomUUID(); const createdAt = now();
    const expiresAt = new Date(Date.now() + (expiresInHours as number) * 3600000).toISOString();
    transaction(database, () => {
      database.prepare('INSERT INTO guest_links (id, owner_id, token_hash, label, expires_at, one_time, created_at, access_mode, app_slug, app_target_url, browser_restricted, show_name, show_member_since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, res.locals.userId, sha256(token), label.trim(), expiresAt, Number(oneTime === true), createdAt,
          accessMode, appSlug ?? null, safeTargetUrl, Number(browserRestricted), Number(showName), Number(showMemberSince));
      database.prepare("INSERT INTO guest_link_activity (link_id,event,occurred_at) VALUES (?, 'created', ?)").run(id, createdAt);
    });
    res.status(201).json({ id, token, url: `/share/${token}`, label: label.trim(), expiresAt, oneTime: oneTime === true, accessMode });
  });
  router.delete('/guest-links/:id', validateOrigin, authenticated, recentAuth, ownsLink, (req, res) => {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const revokedAt = now();
    const revoked = transaction(database, () => {
      const result = database.prepare('UPDATE guest_links SET revoked_at=? WHERE id=? AND owner_id=? AND revoked_at IS NULL')
        .run(revokedAt, id, res.locals.userId);
      if (!result.changes) return false;
      database.prepare('DELETE FROM guest_sessions WHERE link_id = ?').run(id);
      database.prepare("INSERT INTO guest_link_activity (link_id,event,occurred_at) VALUES (?, 'revoked', ?)").run(id, revokedAt);
      return true;
    });
    if (!revoked) { res.status(404).json({ error: { code: 'GUEST_LINK_NOT_FOUND', message: 'Active guest link not found.' } }); return; }
    res.status(204).end();
  });
  // Redeem via a same-origin POST. Browsers and link previews can safely load the share page without claiming it.
  router.post('/guest/:token', validateOrigin, (req, res) => {
    const token = req.params.token;
    if (typeof token !== 'string') return unavailable(res);
    const openedAt = now();
    const opened = transaction(database, () => {
      const link = getLink(database, token, openedAt);
      if (!link || (link.oneTime && link.usedAt)) return null;
      const previous = activeGuestSession(database, req, link.id);
      if (link.browserRestricted && link.usedAt && !previous) return null;
      database.prepare('DELETE FROM guest_sessions WHERE last_seen_at <= ?')
        .run(new Date(Date.now() - guestIdleMs).toISOString());
      if (previous) {
        database.prepare('UPDATE guest_sessions SET last_seen_at = ? WHERE token_hash = ?').run(openedAt, previous);
        return { link, secret: null };
      }

      if (link.oneTime || link.browserRestricted) {
        database.prepare('UPDATE guest_links SET used_at = ? WHERE id = ?').run(openedAt, link.id);
      }
      const secret = randomBytes(32).toString('base64url');
      database.prepare('INSERT INTO guest_sessions (token_hash, link_id, last_seen_at) VALUES (?, ?, ?)')
        .run(sha256(secret), link.id, openedAt);
      database.prepare("INSERT INTO guest_link_activity (link_id,event,occurred_at) VALUES (?, 'view', ?)").run(link.id, openedAt);
      return { link, secret };
    });
    if (!opened) return unavailable(res);
    if (opened.secret) {
      const maxAge = Math.ceil((Date.parse(opened.link.expiresAt) - Date.now()) / 1000);
      res.append('Set-Cookie', `voux_guest=${opened.secret}; Path=/api/guest/${token}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${req.secure ? '; Secure' : ''}`);
    }
    res.json(sharePayload(opened.link));
    if (opened.secret) notifyAccount(opened.link.ownerId, 'guest');
  });

  router.get('/guest/:token', (_req, res) => {
    res.setHeader('Allow', 'POST');
    res.status(405).end();
  });

  router.get('/guest/:token/session', guestSession, guestRead, (_req, res) => {
    res.json(sharePayload(res.locals.link));
  });

  router.post('/guest/:token/session', validateOrigin, guestSession, guestRead, (req, res) => {
    const touched = transaction(database, () => {
      const timestamp = now();
      const link = getLink(database, req.params.token, timestamp);
      const session = link && activeGuestSession(database, req, link.id);
      if (!session) return false;
      database.prepare('UPDATE guest_sessions SET last_seen_at = ? WHERE token_hash = ?').run(timestamp, session);
      return true;
    });
    if (!touched) return unavailable(res);
    res.status(204).end();
  });

  router.put('/guest/:token/profile', validateOrigin, guestSession, guestRead, (_req, res) => {
    res.status(403).json({ error: { code: 'PROFILE_FIELDS_LOCKED', message: 'Guest sessions cannot edit account profile fields.' } });
  });

  router.put('/guest/:token/note', validateOrigin, guestSession, guestEdit, (req, res) => {
    const body = req.body;
    if (!body || Object.keys(body).length !== 1 || typeof body.note !== 'string' || [...body.note].length > 280 ||
        /[\u0000-\u0008\u000b-\u001f\u007f]/u.test(body.note)) {
      res.status(400).json({ error: { code: 'INVALID_GUEST_NOTE', message: 'Send only a share note of up to 280 characters.' } });
      return;
    }

    const note = body.note.trim();
    const outcome = transaction(database, () => {
      const updatedAt = now();
      const link = getLink(database, req.params.token, updatedAt);
      const session = link && activeGuestSession(database, req, link.id);
      if (!link || !session) return 'unavailable';
      if (!canEdit(link)) return 'locked';
      const encrypted = sealAccountField(note, 'note:' + link.id);
      database.prepare('UPDATE guest_links SET guest_note = ?, guest_note_envelope = ? WHERE id = ?')
        .run(encrypted ? '' : note, encrypted, link.id);
      database.prepare('UPDATE guest_sessions SET last_seen_at = ? WHERE token_hash = ?').run(updatedAt, session);
      database.prepare("INSERT INTO guest_link_activity (link_id,event,occurred_at) VALUES (?, 'note_updated', ?)").run(link.id, updatedAt);
      return 'updated';
    });
    if (outcome === 'unavailable') return unavailable(res);
    if (outcome === 'locked') {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'This share does not currently allow note edits.' } });
      return;
    }
    res.json({ guestNote: note });
  });
  return router;
}
