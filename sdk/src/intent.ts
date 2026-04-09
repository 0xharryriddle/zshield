import { createHash, randomBytes } from 'crypto';
import type {
  IntentSigner,
  JupiterQuote,
  PrivateOrderIntent,
  SignedOrderIntent,
} from './types';

export const ZSHIELD_PROTOCOL_DOMAIN = 'zshield.zcash.private-orderflow.v1';

export function canonicalizeIntent(intent: PrivateOrderIntent): string {
  return JSON.stringify({
    domain: intent.domain,
    version: intent.version,
    venue: intent.venue,
    userPublicKey: intent.userPublicKey,
    inputMint: intent.inputMint,
    outputMint: intent.outputMint,
    maxInputAmount: intent.maxInputAmount,
    minOutputAmount: intent.minOutputAmount,
    slippageBps: intent.slippageBps,
    expirySlot: intent.expirySlot,
    quoteTimestamp: intent.quoteTimestamp,
    routeHash: intent.routeHash,
    nonce: intent.nonce,
  });
}

export function hashIntent(intent: PrivateOrderIntent): string {
  return '0x' + createHash('sha256').update(canonicalizeIntent(intent)).digest('hex');
}

export function hashQuoteRoute(quote: JupiterQuote): string {
  return '0x' + createHash('sha256').update(JSON.stringify(quote.routePlan)).digest('hex');
}

export function generateIntentNonce(): string {
  return '0x' + randomBytes(16).toString('hex');
}

export async function signOrderIntent(
  intent: PrivateOrderIntent,
  signer: IntentSigner
): Promise<SignedOrderIntent> {
  const intentHash = hashIntent(intent);
  const signature = await signer.signMessage(Buffer.from(intentHash.slice(2), 'hex'));

  return {
    intent,
    intentHash,
    signature: Buffer.from(signature).toString('base64'),
    signatureScheme: 'ed25519',
  };
}
