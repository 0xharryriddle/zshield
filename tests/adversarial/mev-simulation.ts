import { describe, expect, it } from 'bun:test';

const RELAY_URL = process.env.RELAY_URL ?? 'http://127.0.0.1:8080';
const AUTH_TOKEN = process.env.RELAY_AUTH_TOKEN;
const RUN_ADVERSARIAL = process.env.RUN_ADVERSARIAL_TESTS === '1';
const maybeIt = RUN_ADVERSARIAL ? it : it.skip;

async function submitOpaqueIntent(secretMarker: string) {
  return fetch(`${RELAY_URL}/submit`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(AUTH_TOKEN ? { authorization: `Bearer ${AUTH_TOKEN}` } : {}),
    },
    body: JSON.stringify({
      protocolDomain: 'zshield.zcash.private-orderflow.v1',
      intentHash: `0x${'11'.repeat(32)}`,
      userPublicKey: '11111111111111111111111111111111',
      signature: 'invalid-signature',
      signatureScheme: 'ed25519',
      encryptionScheme: 'none',
      payloadEncoding: 'base64-json',
      ciphertext: Buffer.from(
        JSON.stringify({
          intent: {
            domain: 'zshield.zcash.private-orderflow.v1',
            version: 1,
            venue: 'jupiter',
            userPublicKey: '11111111111111111111111111111111',
            inputMint: 'So11111111111111111111111111111111111111112',
            outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
            maxInputAmount: '1000',
            minOutputAmount: '900',
            slippageBps: 50,
            expirySlot: 999999999,
            quoteTimestamp: Math.floor(Date.now() / 1000),
            routeHash: '0xroute',
            nonce: `${Date.now()}-mev-test`,
          },
          quote: {
            marker: secretMarker,
          },
        })
      ).toString('base64'),
      nonce: `${Date.now()}-mev-test`,
      routeHash: '0xroute',
      expirySlot: 999999999,
      venue: 'jupiter',
    }),
  });
}

describe('adversarial relay surface', () => {
  maybeIt('does not reflect opaque intent payload markers through public health/status surfaces', async () => {
    const marker = `do-not-leak-${Date.now()}`;
    const submitResponse = await submitOpaqueIntent(marker);
    expect([200, 400, 401, 409, 502]).toContain(submitResponse.status);

    const [healthText, statusText, metricsText] = await Promise.all([
      fetch(`${RELAY_URL}/health`).then((response) => response.text()),
      fetch(`${RELAY_URL}/status`).then((response) => response.text()),
      fetch(`${RELAY_URL}/metrics`).then((response) => response.text()),
    ]);

    expect(healthText).not.toContain(marker);
    expect(statusText).not.toContain(marker);
    expect(metricsText).not.toContain(marker);
  });
});
