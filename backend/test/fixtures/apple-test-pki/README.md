Throwaway test PKI for `appleJws.test.ts`. **Not Apple, not secret, never trusted in
production**: production verification pins Apple Root CA - G3 by SHA-256 fingerprint.
The leaf/intermediate carry Apple's marker OIDs so the full verification path is exercised.
Only the leaf private key is kept (to sign test JWS); root/intermediate keys were discarded.
