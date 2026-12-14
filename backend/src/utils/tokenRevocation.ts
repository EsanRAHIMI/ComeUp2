/**
 * A token is revoked when it was issued (JWT `iat`, seconds) strictly before the
 * last password change. Same-second issuance counts as valid so the login right
 * after a reset works. Tokens without `iat` are only accepted while the account
 * has never changed its password (backward compatible with older users).
 */
export function isTokenRevoked(
  issuedAtSeconds: number | undefined,
  passwordChangedAt: Date | string | null | undefined,
): boolean {
  if (!passwordChangedAt) return false;
  const changedMs = new Date(passwordChangedAt).getTime();
  if (Number.isNaN(changedMs)) return false;
  if (typeof issuedAtSeconds !== 'number') return true;
  return issuedAtSeconds < Math.floor(changedMs / 1000);
}
