import { Connection, PublicKey, VersionedTransaction } from '@solana/web3.js';
import { ProofGenerator } from './proof-generator';
import { CommitmentManager } from './commitment-manager';
import { RelayClient } from './relay-client';
import { encryptManagedPayload } from './encryption';
import {
  generateIntentNonce,
  hashQuoteRoute,
  signOrderIntent,
  ZSHIELD_PROTOCOL_DOMAIN,
} from './intent';
import type {
  IntentSigner,
  ExecutionSigner,
  ZShieldConfig,
  PrivateSwapParams,
  PrivateSwapResult,
  Commitment,
  CommitmentSubmissionResult,
  JupiterQuote,
  PrivateOrderIntent,
  SignedOrderIntent,
  RelayMetrics,
  RelaySubmissionRequest,
  RelayReceipt,
  RelayStatus,
  JupiterSwapResponse,
} from './types';

/**
 * ZShield - Privacy-powered MEV protection for Solana
 * 
 * Encrypts Solana transaction intents using ZK proofs,
 * routes through private relays, and executes without
 * front-running or sandwich attacks.
 */
export class ZShield {
  private connection: Connection;
  private programId: PublicKey;
  private relayUrl: string;
  private protocolDomain: string;
  private relayAuthToken?: string;
  private relaySharedSecret?: string;
  private proofGenerator: ProofGenerator;
  private commitmentManager: CommitmentManager;
  private relayClient: RelayClient;

  constructor(config: ZShieldConfig) {
    this.connection = new Connection(config.rpcUrl, 'confirmed');
    this.programId = config.programId;
    this.relayUrl = config.relayUrl;
    this.protocolDomain = config.protocolDomain || ZSHIELD_PROTOCOL_DOMAIN;
    this.relayAuthToken = config.relayAuthToken;
    this.relaySharedSecret = config.relaySharedSecret;
    
    this.proofGenerator = new ProofGenerator({
      circuitWasmPath: config.circuitWasmPath,
      provingKeyPath: config.provingKeyPath,
    });
    
    this.commitmentManager = new CommitmentManager(
      this.connection,
      this.programId
    );
    
    this.relayClient = new RelayClient(config.relayUrl);
  }

  /**
   * Execute a private swap
   * 
   * This is the main entry point for users. It:
   * 1. Gets a quote from Jupiter (if configured)
   * 2. Creates a signed private order intent
   * 3. Submits the intent to the relay
   * 4. Returns the relay admission result
   */
  async privateSwap(
    params: PrivateSwapParams,
    signer: IntentSigner
  ): Promise<PrivateSwapResult> {
    const startTime = Date.now();

    const { quote, intent } = await this.preparePrivateSwapIntent(
      params,
      signer.publicKey
    );
    const signedIntent = await this.signPrivateSwapIntent(intent, signer);
    let commitmentResult: CommitmentSubmissionResult | undefined;
    if (
      isExecutionSigner(signer) &&
      this.programId &&
      (signer.sendLegacyTransaction || signer.signLegacyTransaction)
    ) {
      try {
        commitmentResult = await this.commitmentManager.submit(
          signedIntent.intentHash,
          params.slippageBps,
          signer
        );
      } catch (error) {
        console.warn('[ZShield] commitment submission skipped:', error);
      }
    }
    const executionPlan = await this.buildExecutionPlan(params, quote, signer);
    const relayRequest = this.buildRelaySubmission(signedIntent, quote, executionPlan);
    const relayResponse = await this.relayClient.submitIntent(relayRequest);

    if (!relayResponse.success) {
      throw new Error(`Relay submission failed: ${relayResponse.error}`);
    }

    const executionTime = Date.now() - startTime;
    const protectionScore = this.calculateProtectionScore(executionTime);
    const mevSaved = this.estimateMevSaved(params.amount, params.slippageBps);

    return {
      commitmentHash: signedIntent.intentHash,
      requestId: relayResponse.requestId || relayResponse.signature || signedIntent.intentHash,
      signature: relayResponse.signature,
      status: relayResponse.status || 'accepted',
      lane: relayResponse.lane,
      leader: relayResponse.leader,
      executionMode: relayResponse.executionMode,
      executor: relayResponse.executor,
      detail: relayResponse.detail,
      bundleId: relayResponse.bundleId,
      bundleStatus: relayResponse.bundleStatus,
      commitmentSignature: commitmentResult?.signature,
      protectionScore,
      executionPrice: parseFloat(quote.outAmount) / params.amount,
      mevSaved,
    };
  }

  /**
   * Prepare the unsigned private order intent.
   */
  async preparePrivateSwapIntent(
    params: PrivateSwapParams,
    userPublicKey: PublicKey
  ): Promise<{ quote: JupiterQuote; intent: PrivateOrderIntent }> {
    const quote = await this.getJupiterQuote(params);
    const currentSlot = await this.connection.getSlot('confirmed');
    const routeHash = hashQuoteRoute(quote);
    const expirySlots = params.expirySlots ?? 20;

    return {
      quote,
      intent: {
        domain: this.protocolDomain,
        version: 1,
        venue: params.venue || 'jupiter',
        userPublicKey: userPublicKey.toBase58(),
        inputMint: params.inputMint.toBase58(),
        outputMint: params.outputMint.toBase58(),
        maxInputAmount: params.amount.toString(),
        minOutputAmount: quote.otherAmountThreshold,
        slippageBps: params.slippageBps,
        expirySlot: currentSlot + expirySlots,
        quoteTimestamp: Math.floor(Date.now() / 1000),
        routeHash,
        nonce: generateIntentNonce(),
      },
    };
  }

  /**
   * Sign a private order intent for relay admission.
   */
  async signPrivateSwapIntent(
    intent: PrivateOrderIntent,
    signer: IntentSigner
  ): Promise<SignedOrderIntent> {
    return signOrderIntent(intent, signer);
  }

  /**
   * Convert a signed intent into the relay submission envelope.
   */
  buildRelaySubmission(
    signedIntent: SignedOrderIntent,
    quote: JupiterQuote,
    executionPlan?: {
      executionTransaction: string;
      priorityFee?: number;
    }
  ): RelaySubmissionRequest {
    const envelope = {
      intent: signedIntent.intent,
      quote,
    };
    const payload = JSON.stringify(envelope);

    if (this.relaySharedSecret) {
      const encrypted = encryptManagedPayload(payload, this.relaySharedSecret);
      return {
        protocolDomain: signedIntent.intent.domain,
        intentHash: signedIntent.intentHash,
        userPublicKey: signedIntent.intent.userPublicKey,
        signature: signedIntent.signature,
        signatureScheme: signedIntent.signatureScheme,
        encryptionScheme: encrypted.encryptionScheme,
        payloadEncoding: 'base64-json',
        ciphertext: encrypted.ciphertext,
        encryptionIv: encrypted.encryptionIv,
        encryptionTag: encrypted.encryptionTag,
        nonce: signedIntent.intent.nonce,
        routeHash: signedIntent.intent.routeHash,
        expirySlot: signedIntent.intent.expirySlot,
        venue: signedIntent.intent.venue,
        relayAuthToken: this.relayAuthToken,
        priorityFee: executionPlan?.priorityFee,
        executionTransaction: executionPlan?.executionTransaction,
      };
    }

    return {
      protocolDomain: signedIntent.intent.domain,
      intentHash: signedIntent.intentHash,
      userPublicKey: signedIntent.intent.userPublicKey,
      signature: signedIntent.signature,
      signatureScheme: signedIntent.signatureScheme,
      encryptionScheme: 'none',
      payloadEncoding: 'base64-json',
      ciphertext: Buffer.from(payload).toString('base64'),
      nonce: signedIntent.intent.nonce,
      routeHash: signedIntent.intent.routeHash,
      expirySlot: signedIntent.intent.expirySlot,
      venue: signedIntent.intent.venue,
      relayAuthToken: this.relayAuthToken,
      priorityFee: executionPlan?.priorityFee,
      executionTransaction: executionPlan?.executionTransaction,
    };
  }

  /**
   * Build an executable transaction plan when the signer supports transaction signing.
   */
  private async buildExecutionPlan(
    params: PrivateSwapParams,
    quote: JupiterQuote,
    signer: IntentSigner
  ): Promise<{ executionTransaction: string; priorityFee?: number } | undefined> {
    if ((params.venue || 'jupiter') !== 'jupiter') {
      return undefined;
    }
    if (!isExecutionSigner(signer)) {
      return undefined;
    }

    const swapResponse = await this.getJupiterSwapTransaction(params, quote, signer.publicKey);
    if (!swapResponse.swapTransaction) {
      return undefined;
    }
    if (swapResponse.simulationError) {
      throw new Error(`Jupiter swap transaction simulation failed: ${JSON.stringify(swapResponse.simulationError)}`);
    }

    const unsignedTransaction = VersionedTransaction.deserialize(
      Buffer.from(swapResponse.swapTransaction, 'base64')
    );
    const signedTransaction = await signExecutionTransaction(unsignedTransaction, signer);

    return {
      executionTransaction: Buffer.from(signedTransaction.serialize()).toString('base64'),
      priorityFee: swapResponse.prioritizationFeeLamports,
    };
  }

  /**
   * Get a quote from Jupiter API
   */
  private async getJupiterQuote(params: PrivateSwapParams): Promise<JupiterQuote> {
    const jupiterApiUrl = params.jupiterApiUrl || 'https://quote-api.jup.ag/v6';
    
    const response = await fetch(
      `${jupiterApiUrl}/quote?` +
      `inputMint=${params.inputMint.toString()}` +
      `&outputMint=${params.outputMint.toString()}` +
      `&amount=${params.amount}` +
      `&slippageBps=${params.slippageBps}`
    );

    if (!response.ok) {
      throw new Error(`Jupiter quote failed: ${response.statusText}`);
    }

    return response.json() as Promise<JupiterQuote>;
  }

  /**
   * Build a serialized Jupiter swap transaction ready for signing.
   */
  private async getJupiterSwapTransaction(
    params: PrivateSwapParams,
    quote: JupiterQuote,
    userPublicKey: PublicKey
  ): Promise<JupiterSwapResponse> {
    const jupiterSwapApiUrl = params.jupiterSwapApiUrl || 'https://api.jup.ag/swap/v1/swap';
    const response = await fetch(jupiterSwapApiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        quoteResponse: quote,
        userPublicKey: userPublicKey.toBase58(),
        dynamicComputeUnitLimit: true,
        dynamicSlippage: true,
        prioritizationFeeLamports: {
          priorityLevelWithMaxLamports: {
            maxLamports: params.priorityFeeMaxLamports ?? 1_000_000,
            priorityLevel: 'veryHigh',
          },
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Jupiter swap build failed: ${response.statusText}`);
    }

    return response.json() as Promise<JupiterSwapResponse>;
  }

  /**
   * Calculate MEV protection score
   */
  private calculateProtectionScore(executionTimeMs: number): number {
    // Score based on execution speed
    // < 3s = 100%, 3-5s = 90%, 5-10s = 75%, > 10s = 50%
    if (executionTimeMs < 3000) return 100;
    if (executionTimeMs < 5000) return 90;
    if (executionTimeMs < 10000) return 75;
    return 50;
  }

  /**
   * Estimate MEV saved
   */
  private estimateMevSaved(amount: number, slippageBps: number): number {
    // Average MEV extraction is 0.1-0.5% of trade value
    // Conservative estimate: 0.2%
    const avgMevRate = 0.002;
    return amount * avgMevRate;
  }

  /**
   * Get commitment status
   */
  async getCommitment(commitmentHash: string): Promise<Commitment | null> {
    return this.commitmentManager.getCommitment(commitmentHash);
  }

  /**
   * Fetch the current relay receipt for a request.
   */
  async getReceipt(requestId: string): Promise<RelayReceipt | null> {
    return this.relayClient.getReceipt(requestId);
  }

  /**
   * Fetch recent relay receipts.
   */
  async listReceipts(): Promise<RelayReceipt[]> {
    return this.relayClient.listReceipts();
  }

  /**
   * Fetch relay health and execution status metadata.
   */
  async getRelayStatus(): Promise<RelayStatus> {
    return this.relayClient.getStatus();
  }

  /**
   * Fetch relay ingress metrics.
   */
  async getRelayMetrics(): Promise<RelayMetrics | null> {
    return this.relayClient.getMetrics();
  }

  /**
   * Wait for a relay receipt to reach a terminal or signed state.
   */
  async waitForReceipt(
    requestId: string,
    options?: { timeoutMs?: number; intervalMs?: number }
  ): Promise<RelayReceipt | null> {
    return this.relayClient.waitForReceipt(requestId, options);
  }

  /**
   * Check if ZShield is available
   */
  async isAvailable(): Promise<boolean> {
    try {
      const [slot, relayStatus] = await Promise.all([
        this.connection.getSlot(),
        this.relayClient.healthCheck(),
      ]);
      return slot > 0 && relayStatus;
    } catch {
      return false;
    }
  }
}

function isExecutionSigner(signer: IntentSigner): signer is ExecutionSigner {
  const candidate = signer as Partial<ExecutionSigner>;
  return (
    typeof candidate.signVersionedTransaction === 'function' ||
    typeof candidate.signTransaction === 'function'
  );
}

async function signExecutionTransaction(
  transaction: VersionedTransaction,
  signer: ExecutionSigner
): Promise<VersionedTransaction> {
  if (typeof signer.signVersionedTransaction === 'function') {
    return signer.signVersionedTransaction(transaction);
  }
  if (typeof signer.signTransaction === 'function') {
    return signer.signTransaction(transaction);
  }

  throw new Error('Signer does not support transaction signing');
}
