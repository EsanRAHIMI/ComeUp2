import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { test } from 'node:test';
import * as jose from 'jose';
import { verifyAppleJws } from './appleJws.ts';

// Throwaway test PKI (see test/fixtures/apple-test-pki/README.md) — NOT Apple.
const dir = new URL('../../test/fixtures/apple-test-pki/', import.meta.url);
const pem = (name: string) => readFileSync(new URL(name, dir), 'utf8');
const derB64 = (name: string) => new X509Certificate(pem(name)).raw.toString('base64');
const chain = [derB64('leaf.pem'), derB64('inter.pem'), derB64('root.pem')];
const testRoot = new X509Certificate(pem('root.pem')).fingerprint256;
const leafKey = createPrivateKey(pem('leaf.key'));

async function sign(payload: Record<string, unknown>, x5c: string[] = chain) {
  return new jose.CompactSign(new TextEncoder().encode(JSON.stringify(payload)))
    .setProtectedHeader({ alg: 'ES256', x5c })
    .sign(leafKey);
}

test('accepts a JWS whose chain ends in the trusted root', async () => {
  const token = await sign({ productId: 'comeup_premium_monthly' });
  const payload = await verifyAppleJws(token, { trustedRootSha256: testRoot });
  assert.equal(payload.productId, 'comeup_premium_monthly');
});

test('rejects a self-made chain by default (root is not Apple Root CA - G3)', async () => {
  const token = await sign({ productId: 'comeup_premium_monthly' });
  await assert.rejects(verifyAppleJws(token), /Apple Root CA - G3/);
});

test('rejects a tampered payload', async () => {
  const token = await sign({ productId: 'comeup_premium_monthly' });
  const [h, , s] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ productId: 'comeup_premium_yearly' })).toString('base64url');
  await assert.rejects(verifyAppleJws(`${h}.${forged}.${s}`, { trustedRootSha256: testRoot }), /signature/);
});

test('rejects a broken chain order and missing certificates', async () => {
  const swapped = await sign({ a: 1 }, [chain[1]!, chain[0]!, chain[2]!]);
  await assert.rejects(verifyAppleJws(swapped, { trustedRootSha256: testRoot }));
  const short = await sign({ a: 1 }, [chain[0]!]);
  await assert.rejects(verifyAppleJws(short, { trustedRootSha256: testRoot }), /3-certificate/);
});

test('rejects certificates outside their validity window', async () => {
  const token = await sign({ a: 1 });
  await assert.rejects(
    verifyAppleJws(token, { trustedRootSha256: testRoot, now: new Date('2000-01-01T00:00:00Z') }),
    /not valid/,
  );
});
