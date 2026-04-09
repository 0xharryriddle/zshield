import { PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js';

/**
 * ZShield configuration
 */
export interface ZShieldConfig {
  /** Solana RPC URL */
  rpcUrl: string;
  /** ZShield program ID */
  programId: PublicKey;
  /** Relay URL for private transaction submission */
  relayUrl: string;
  /** Domain separator for signed intents */
  protocolDomain?: string;
  /** Optional relay auth token for managed beta environments */
  relayAuthToken?: string;
  /** Optional shared secret for managed-beta payload encryption */
  relaySharedSecret?: string;
  /** Path to ZK circuit WASM file */
  circuitWasmPath?: string;
  /** Path to ZK proving key file */
  provingKeyPath?: string;
}

/**
 * Private swap parameters
 */
export interface PrivateSwapParams {
  /** Input token mint address */
  inputMint: PublicKey;
  /** Output token mint address */
  outputMint: PublicKey;
  /** Amount to swap (in input token decimals) */
  amount: number;
  /** Maximum slippage in basis points (e.g., 50 = 0.5%) */
  slippageBps: number;
  /** Optional: number of slots until the intent expires */
  expirySlots?: number;
  /** Optional execution venue label */
  venue?: string;
  /** Optional: Jupiter API URL for quote */
  jupiterApiUrl?: string;
  /** Optional: Jupiter swap API URL for serialized transaction build */
  jupiterSwapApiUrl?: string;
  /** Optional max lamports for Jupiter priority fee estimation */
  priorityFeeMaxLamports?: number;
}

/**
 * Private swap result
 */
export interface PrivateSwapResult {
  /** Intent hash used as the order commitment */
  commitmentHash: string;
  /** Relay request identifier */
  requestId: string;
  /** Transaction signature after execution, when available */
  signature?: string;
  /** Current request status */
  status: string;
  /** Execution lane selected by the relay */
  lane?: string;
  /** Current leader or target executor when known */
  leader?: string;
  /** Relay execution mode used for this request */
  executionMode?: string;
  /** Relay executor assigned to this request */
  executor?: string;
  /** Additional relay execution detail */
  detail?: string;
  /** Optional Jito bundle id returned by the relay */
  bundleId?: string;
  /** Optional Jito bundle status returned by the relay */
  bundleStatus?: string;
  /** Optional on-chain commitment signature when the SDK anchored the intent first */
  commitmentSignature?: string;
  /** MEV protection score (0-100) */
  protectionScore: number;
  /** Actual execution price */
  executionPrice: number;
  /** Estimated MEV saved (in USD) */
  mevSaved: number;
}

export interface IntentSigner {
  /** Wallet public key */
  publicKey: PublicKey;
  /** Sign a message for relay admission */
  signMessage(message: Uint8Array): Promise<Uint8Array>;
}

export interface ExecutionSigner extends IntentSigner {
  /** Preferred explicit versioned-transaction signing hook */
  signVersionedTransaction?(transaction: VersionedTransaction): Promise<VersionedTransaction>;
  /** Wallet-adapter compatible fallback hook */
  signTransaction?(transaction: VersionedTransaction): Promise<VersionedTransaction>;
  /** Optional legacy transaction signing hook for on-chain commitment anchoring */
  signLegacyTransaction?(transaction: Transaction): Promise<Transaction>;
  /** Optional wallet-native send hook for legacy transactions */
  sendLegacyTransaction?(transaction: Transaction, connection: unknown): Promise<string>;
}

export interface PrivateOrderIntent {
  domain: string;
  version: number;
  venue: string;
  userPublicKey: string;
  inputMint: string;
  outputMint: string;
  maxInputAmount: string;
  minOutputAmount: string;
  slippageBps: number;
  expirySlot: number;
  quoteTimestamp: number;
  routeHash: string;
  nonce: string;
}

export interface SignedOrderIntent {
  intent: PrivateOrderIntent;
  intentHash: string;
  signature: string;
  signatureScheme: 'ed25519';
}

/**
 * ZK proof input
 */
export interface ProofInput {
  /** Input amount */
  amountIn: bigint;
  /** Minimum output amount */
  minAmountOut: bigint;
  /** User's balance */
  balance: bigint;
  /** Random salt for commitment */
  salt: bigint;
  /** Trading pair (encoded) */
  pair: bigint;
  /** Current timestamp */
  timestamp: number;
  /** Maximum slippage */
  maxSlippage: number;
}

/**
 * ZK proof output
 */
export interface ProofOutput {
  /** Groth16 proof */
  proof: {
    pi_a: string[];
    pi_b: string[][];
    pi_c: string[];
  };
  /** Public signals */
  publicSignals: string[];
  /** Commitment hash */
  commitmentHash: string;
}

/**
 * Commitment stored on-chain
 */
export interface Commitment {
  /** User who created the commitment */
  user: PublicKey;
  /** Commitment hash */
  commitmentHash: string;
  /** Maximum slippage in basis points */
  maxSlippageBps: number;
  /** Slot when commitment was created */
  createdAtSlot: number;
  /** Slot when commitment expires */
  expirySlot: number;
  /** Whether the swap has been revealed */
  isRevealed: boolean;
  /** Whether the swap has been executed */
  isExecuted: boolean;
}

/**
 * Relay response
 */
export interface RelayResponse {
  /** Whether the submission was successful */
  success: boolean;
  /** Relay request identifier */
  requestId?: string;
  /** Transaction signature (if successful) */
  signature?: string;
  /** Current request status */
  status?: string;
  /** Error message (if failed) */
  error?: string;
  /** Relay node that processed the request */
  relayNode?: string;
  /** Execution lane used by the relay */
  lane?: string;
  /** Current leader when the relay accepted the intent */
  leader?: string;
  /** Configured execution mode handling the request */
  executionMode?: string;
  /** Relay executor assigned to the request */
  executor?: string;
  /** Human-readable execution detail */
  detail?: string;
  /** Optional Jito bundle id returned by the relay */
  bundleId?: string;
  /** Optional Jito bundle status returned by the relay */
  bundleStatus?: string;
}

export interface RelaySubmissionRequest {
  protocolDomain: string;
  intentHash: string;
  userPublicKey: string;
  signature: string;
  signatureScheme: 'ed25519';
  encryptionScheme: 'none' | 'aes-256-gcm-v1';
  payloadEncoding: 'base64-json' | 'base64-transaction';
  ciphertext: string;
  encryptionIv?: string;
  encryptionTag?: string;
  nonce: string;
  routeHash: string;
  expirySlot: number;
  venue: string;
  relayAuthToken?: string;
  priorityFee?: number;
  executionTransaction?: string;
}

export interface FailoverConfig {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

export interface RelayStatus {
  healthy: boolean;
  region?: string;
  paused?: boolean;
  adminConfigured?: boolean;
  currentLeader?: string;
  nextLeaders?: string[];
  uptimeSeconds?: number;
  submittedCount?: number;
  authRequired?: boolean;
  supportedVenues?: string[];
  executionMode?: string;
  supportedExecutionModes?: string[];
  jitoConfigured?: boolean;
  tpuConfigured?: boolean;
  validatorRpcConfigured?: boolean;
  privateLaneConfigured?: boolean;
  receiptStore?: RelayReceiptStoreStatus;
}

export interface CommitmentSubmissionResult {
  signature: string;
  slot: number;
  commitment: string;
}

export interface RelayReceiptStoreStatus {
  persistenceEnabled: boolean;
  persistencePath?: string;
  dirty: boolean;
  lastFlushMs?: number;
}

export interface RelayMetrics {
  submitAttempts: number;
  submitAccepted: number;
  submitRejected: number;
  submitRateLimited: number;
  submitFailed: number;
  receiptConfirmed: number;
  receiptFinalized: number;
  receiptFailed: number;
  bundleSubmitted: number;
  bundleFinalized: number;
  bundleFailed: number;
  receiptCount: number;
  pendingReceiptCount: number;
  lastSubmitAtMs?: number;
  lastReconcileAtMs?: number;
}

export interface RelayReceipt {
  requestId: string;
  intentHash: string;
  venue: string;
  lane: string;
  leader?: string;
  status: string;
  encrypted: boolean;
  executionMode: string;
  executor: string;
  executionSignature?: string;
  bundleId?: string;
  bundleStatus?: string;
  detail?: string;
  receivedAtMs: number;
  updatedAtMs: number;
}

/**
 * Jupiter quote response
 */
export interface JupiterQuote {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: string;
  slippageBps: number;
  priceImpactPct: string;
  routePlan: Array<{
    swapInfo: {
      ammKey: string;
      label: string;
      inputMint: string;
      outputMint: string;
      inAmount: string;
      outAmount: string;
      feeAmount: string;
      feeMint: string;
    };
    percent: number;
  }>;
}

export interface JupiterSwapResponse {
  swapTransaction: string;
  lastValidBlockHeight?: number;
  prioritizationFeeLamports?: number;
  computeUnitLimit?: number;
  simulationError?: unknown;
}
