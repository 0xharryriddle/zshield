export { ZShield } from './zshield';
export { ProofGenerator } from './proof-generator';
export { CommitmentManager } from './commitment-manager';
export { RelayClient } from './relay-client';
export {
  canonicalizeIntent,
  generateIntentNonce,
  hashIntent,
  hashQuoteRoute,
  signOrderIntent,
  ZSHIELD_PROTOCOL_DOMAIN,
} from './intent';
export { encryptManagedPayload } from './encryption';

export type {
  ExecutionSigner,
  IntentSigner,
  ZShieldConfig,
  PrivateSwapParams,
  PrivateSwapResult,
  CommitmentSubmissionResult,
  Commitment,
  ProofInput,
  RelayResponse,
  RelayReceipt,
  PrivateOrderIntent,
  SignedOrderIntent,
  RelaySubmissionRequest,
  FailoverConfig,
  RelayStatus,
  RelayReceiptStoreStatus,
  RelayMetrics,
  JupiterSwapResponse,
} from './types';
