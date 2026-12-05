import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export function dataKey(): Buffer | null {
  const raw = process.env.DATA_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  const key = Buffer.from(raw, 'base64url');
  if (key.length !== 32 || key.toString('base64url') !== raw) {
    throw new Error('DATA_ENCRYPTION_KEY must be 32 random bytes encoded as unpadded base64url.');
  }
  return key;
}

export function sealAccountField(value: string, scope: string): string | null {
  const key = dataKey();
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(scope));

  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return 'v1.' + [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64url')).join('.');
}

export function openAccountField(value: string, encrypted: string | null, scope: string): string {
  if (!encrypted) return value;
  const key = dataKey();
  if (!key) throw new Error('DATA_ENCRYPTION_KEY is required for the encrypted account data.');
  const [version, iv, tag, ciphertext] = encrypted.split('.');
  if (version !== 'v1' || !iv || !tag || ciphertext === undefined) throw new Error('Invalid account data envelope.');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(scope));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8');
}

export function emailIndex(email: string): string {
  const key = dataKey();
  return key ? createHmac('sha256', key).update('voux-id:email-index:' + email).digest('hex') : email;
}

export function prepareAccountEncryption(database: DatabaseSync): void {
  database.function('voux_open', (value, encrypted, scope) => openAccountField(String(value), encrypted == null ? null : String(encrypted), String(scope)));
  const sample = database.prepare('SELECT id, normalized_email, email_envelope FROM users WHERE email_envelope IS NOT NULL LIMIT 1').get();
  if (sample) openAccountField(String(sample.normalized_email), String(sample.email_envelope), 'email:' + sample.id);
  if (!dataKey()) return;

  database.exec('PRAGMA secure_delete = ON');
  database.exec('BEGIN IMMEDIATE');
  try {
    const users = database.prepare('SELECT id, normalized_email, display_name FROM users WHERE email_envelope IS NULL').all();
    const update = database.prepare(`UPDATE users SET normalized_email = ?, display_name = 'Encrypted profile',
      email_envelope = ?, display_name_envelope = ? WHERE id = ?`);
    for (const user of users) {
      const email = String(user.normalized_email);
      update.run(emailIndex(email), sealAccountField(email, 'email:' + user.id),
        sealAccountField(String(user.display_name), 'name:' + user.id), user.id);
    }
    const notes = database.prepare("SELECT id, guest_note FROM guest_links WHERE guest_note <> '' AND guest_note_envelope IS NULL").all();
    const updateNote = database.prepare("UPDATE guest_links SET guest_note = '', guest_note_envelope = ? WHERE id = ?");
    for (const link of notes) updateNote.run(sealAccountField(String(link.guest_note), 'note:' + link.id), link.id);
    const pending = database.prepare("SELECT token_hash, pending_email FROM auth_challenges WHERE pending_email IS NOT NULL AND pending_email NOT LIKE 'v1.%'").all();
    const updateChallenge = database.prepare('UPDATE auth_challenges SET pending_email = ? WHERE token_hash = ?');
    for (const row of pending) updateChallenge.run(sealAccountField(String(row.pending_email), 'challenge:' + row.token_hash), row.token_hash);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

export function phoneIndex(phone: string): string {
  const key = dataKey();
  if (!key) throw new Error('DATA_ENCRYPTION_KEY is required for phone authentication.');
  return createHmac('sha256', key).update('voux-id:phone-index:' + phone).digest('hex');
}
