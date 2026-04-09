import { PublicKey, Transaction } from '@solana/web3.js';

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
  /** Optional: Jupiter API URL for quote */
  jupiterApiUrl?: string;
}

/**
 * Private swap result
 */
export interface PrivateSwapResult {
  /** Commitment hash stored on-chain */
  commitmentHash: string;
  /** Transaction signature after execution */
  signature: string;
  /** MEV protection score (0-100) */
  protectionScore: number;
  /** Actual execution price */
  executionPrice: number;
  /** Estimated MEV saved (in USD) */
  mevSaved: number;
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
  /** Transaction signature (if successful) */
  signature?: string;
  /** Error message (if failed) */
  error?: string;
  /** Relay node that processed the request */
  relayNode?: string;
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
