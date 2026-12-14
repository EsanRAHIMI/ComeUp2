/**
 * Verification of Apple-signed JWS (StoreKit 2 transactions, renewal info and
 * App Store Server Notifications V2).
 *
 * Apple puts the signing chain in the JWS `x5c` header: [leaf, intermediate, root].
 * Checking that each certificate signs the next is NOT enough — anyone can build
 * such a chain. The root must be Apple's, so it is pinned by SHA-256 fingerprint
 * (Apple Root CA - G3), and the leaf/intermediate must carry Apple's marker OIDs,
 * mirroring Apple's own app-store-server-library.
 */
import { X509Certificate } from 'node:crypto';
import * as jose from 'jose';

/** SHA-256 fingerprint of "Apple Root CA - G3" (https://www.apple.com/certificateauthority/). */
export const APPLE_ROOT_CA_G3_SHA256 =
  '63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79';

// DER-encoded OBJECT IDENTIFIERs of Apple's certificate marker extensions.
// 1.2.840.113635.100.6.11.1 — Mac App Store receipt signing (leaf)
const LEAF_MARKER_OID = Buffer.from('060a2a864886f76364060b01', 'hex');
// 1.2.840.113635.100.6.2.1 — Apple Worldwide Developer Relations intermediate
const INTERMEDIATE_MARKER_OID = Buffer.from('060a2a864886f76364060201', 'hex');

export class AppleJwsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppleJwsError';
  }
}

export type AppleJwsOptions = {
  /** Override only in tests. */
  trustedRootSha256?: string;
  /** Time at which the chain must be valid (default: now). */
  now?: Date;
};

function toCert(b64: unknown): X509Certificate {
  if (typeof b64 !== 'string' || !b64) throw new AppleJwsError('Invalid x5c entry');
  try {
    return new X509Certificate(Buffer.from(b64, 'base64'));
  } catch {
    throw new AppleJwsError('Invalid x5c certificate');
  }
}

function assertValidAt(cert: X509Certificate, at: Date, label: string) {
  if (at < new Date(cert.validFrom) || at > new Date(cert.validTo)) {
    throw new AppleJwsError(`${label} certificate is not valid at ${at.toISOString()}`);
  }
}

/** Verify an Apple-signed JWS and return its payload. Throws AppleJwsError. */
export async function verifyAppleJws<T = Record<string, unknown>>(
  token: string,
  options: AppleJwsOptions = {},
): Promise<T> {
  if (typeof token !== 'string' || token.split('.').length !== 3) {
    throw new AppleJwsError('Not a compact JWS');
  }
  let header: jose.ProtectedHeaderParameters;
  try {
    header = jose.decodeProtectedHeader(token);
  } catch {
    throw new AppleJwsError('Could not decode JWS header');
  }
  if (header.alg !== 'ES256') throw new AppleJwsError('Unexpected JWS algorithm');
  const x5c = header.x5c;
  if (!Array.isArray(x5c) || x5c.length !== 3) {
    throw new AppleJwsError('JWS must carry a 3-certificate x5c chain');
  }

  const [leaf, intermediate, root] = x5c.map(toCert) as [X509Certificate, X509Certificate, X509Certificate];
  const trusted = (options.trustedRootSha256 ?? APPLE_ROOT_CA_G3_SHA256).toUpperCase();
  if (root.fingerprint256.toUpperCase() !== trusted) {
    throw new AppleJwsError('Certificate chain is not rooted in Apple Root CA - G3');
  }
  if (!root.verify(root.publicKey)) throw new AppleJwsError('Root certificate signature invalid');
  if (!intermediate.verify(root.publicKey)) throw new AppleJwsError('Intermediate not signed by root');
  if (!leaf.verify(intermediate.publicKey)) throw new AppleJwsError('Leaf not signed by intermediate');
  if (!intermediate.ca) throw new AppleJwsError('Intermediate is not a CA');
  if (!intermediate.raw.includes(INTERMEDIATE_MARKER_OID)) {
    throw new AppleJwsError('Intermediate is missing the Apple marker extension');
  }
  if (!leaf.raw.includes(LEAF_MARKER_OID)) {
    throw new AppleJwsError('Leaf is missing the Apple marker extension');
  }
  const at = options.now ?? new Date();
  assertValidAt(leaf, at, 'Leaf');
  assertValidAt(intermediate, at, 'Intermediate');
  assertValidAt(root, at, 'Root');

  try {
    const { payload } = await jose.compactVerify(token, leaf.publicKey, {
      algorithms: ['ES256'],
    });
    return JSON.parse(new TextDecoder().decode(payload)) as T;
  } catch {
    throw new AppleJwsError('JWS signature verification failed');
  }
}
