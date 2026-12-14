import crypto from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Share codes grant read/import access to a program, so the random part must be
 * unguessable: use the CSPRNG instead of Math.random. Format is unchanged
 * (`<base36 timestamp>-<6 chars>`), so existing codes keep working.
 */
export function createShareCode() {
  const timestamp = Date.now().toString(36).toUpperCase();
  const bytes = crypto.randomBytes(6);
  let random = '';
  for (const byte of bytes) random += ALPHABET[byte % ALPHABET.length];
  return `${timestamp}-${random}`;
}
