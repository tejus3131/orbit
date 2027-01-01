// The encryption of a push against the example in RFC 8291, and the VAPID token
// (RFC 8292): its claims, and its signature against the public key.
import { describe, expect, it } from 'vitest';
import { b64urlToBytes } from './push-test-helpers';
import { encryptPayload, vapidJwt } from './push';

const b64url = (buffer: ArrayBuffer | Uint8Array): string => {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

// A throwaway VAPID keypair for the JWT test — the app's real .env keys
// never touch tests (the env stub reads process.env at call time).
describe('VAPID JWT (RFC 8292)', () => {
  it('signs an aud/exp/sub claim set verifiable by the public key', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ]);
    const publicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const privateJwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as {
      d?: string;
    };
    process.env.VAPID_PUBLIC_KEY = b64url(publicRaw);
    process.env.VAPID_PRIVATE_KEY = privateJwk.d ?? '';
    process.env.VAPID_SUBJECT = 'mailto:test@orbit.local';

    const endpoint = 'https://fcm.googleapis.com/fcm/send/some-token';
    const token = await vapidJwt(endpoint);

    const [header, claims, signature] = token.split('.');
    expect(JSON.parse(new TextDecoder().decode(b64urlToBytes(header)))).toEqual({
      typ: 'JWT',
      alg: 'ES256',
    });
    const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(claims)));
    expect(payload.aud).toBe('https://fcm.googleapis.com');
    expect(typeof payload.exp).toBe('number');
    expect(payload.exp).toBeGreaterThan(Date.now() / 1000);
    expect(payload.sub).toBe('mailto:test@orbit.local');

    const verifyKey = await crypto.subtle.importKey(
      'raw',
      publicRaw,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const ok = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      verifyKey,
      b64urlToBytes(signature),
      new TextEncoder().encode(`${header}.${claims}`),
    );
    expect(ok).toBe(true);
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;
  });
});

describe('web push encryption (RFC 8291)', () => {
  // Section 5 of the RFC, letter for letter. A sender and a receiver written by
  // the same hand can share a mistake: no push was ever readable that way.
  const PUBLIC =
    'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: b64url(b64urlToBytes(PUBLIC).slice(1, 33)),
    y: b64url(b64urlToBytes(PUBLIC).slice(33)),
  };
  const curve = { name: 'ECDH', namedCurve: 'P-256' };

  it('gives the bytes the RFC prints', async () => {
    const body = await encryptPayload(
      {
        p256dh:
          'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      },
      new TextEncoder().encode('When I grow up, I want to be a watermelon'),
      {
        salt: new Uint8Array(b64urlToBytes('DGv6ra1nlYgDCS1FRnbzlw')),
        keys: {
          publicKey: await crypto.subtle.importKey('jwk', jwk, curve, true, []),
          privateKey: await crypto.subtle.importKey(
            'jwk',
            { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' },
            curve,
            false,
            ['deriveBits'],
          ),
        },
      },
    );
    expect(b64url(body)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' +
        'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
        'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });
});
