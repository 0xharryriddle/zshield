import type {
  FailoverConfig,
  RelayMetrics,
  RelayReceipt,
  RelayResponse,
  RelayStatus,
  RelaySubmissionRequest,
} from './types';

/**
 * Relay Client
 * 
 * Communicates with ZShield relay nodes for private transaction submission.
 * Routes encrypted transactions directly to Solana leaders.
 */
export class RelayClient {
  private relayUrl: string;
  private timeout: number;
  private failoverEndpoints?: string[];
  private failoverMaxRetries = 1;
  private failoverBaseDelayMs = 200;
  private failoverMaxDelayMs = 2000;

  constructor(relayUrl: string, timeout: number = 10000) {
    this.relayUrl = relayUrl;
    this.timeout = timeout;
  }

  /**
   * Submit encrypted transaction to relay
   * 
   * The relay will:
   * 1. Verify the commitment hash
   * 2. Route directly to the current leader
   * 3. Return the transaction signature
   */
  async submitTransaction(
    encryptedTx: Buffer,
    commitmentHash: string
  ): Promise<RelayResponse> {
    return this.submitIntent({
      protocolDomain: 'zshield.legacy.transaction.v0',
      intentHash: commitmentHash,
      userPublicKey: 'unknown',
      signature: '',
      signatureScheme: 'ed25519',
      encryptionScheme: 'none',
      payloadEncoding: 'base64-json',
      ciphertext: encryptedTx.toString('base64'),
      nonce: '',
      routeHash: commitmentHash,
      expirySlot: 0,
      venue: 'legacy',
    });
  }

  /**
   * Submit a signed intent to the relay.
   */
  async submitIntent(request: RelaySubmissionRequest): Promise<RelayResponse> {
    try {
      const response = await this.postJsonWithFailover('/submit', request);
      if (!response.ok) {
        const error = await response.text();
        return {
          success: false,
          error: `Relay error: ${error}`,
        };
      }

      const result = await response.json() as {
        request_id?: string;
        signature?: string;
        bundle_id?: string;
        bundle_status?: string;
        status?: string;
        relay_node?: string;
        lane?: string;
        leader?: string;
        execution_mode?: string;
        executor?: string;
        detail?: string;
      };
      return {
        success: true,
        requestId: result.request_id,
        signature: result.signature,
        bundleId: result.bundle_id,
        bundleStatus: result.bundle_status,
        status: result.status,
        relayNode: result.relay_node,
        lane: result.lane,
        leader: result.leader,
        executionMode: result.execution_mode,
        executor: result.executor,
        detail: result.detail,
      };
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return {
          success: false,
          error: 'Relay request timed out',
        };
      }

      return {
        success: false,
        error: `Relay connection failed: ${error}`,
      };
    }
  }

  /**
   * Check relay health
   */
  async healthCheck(): Promise<boolean> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      const response = await fetch(`${this.relayUrl}/health`, {
        method: 'GET',
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Get relay status
   */
  async getStatus(): Promise<RelayStatus> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      const response = await fetch(`${this.relayUrl}/status`, {
        method: 'GET',
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        return { healthy: false };
      }

      const result = await response.json() as {
        healthy: boolean;
        region?: string;
        paused?: boolean;
        admin_configured?: boolean;
        current_leader?: string;
        next_leaders?: string[];
        uptime_seconds?: number;
        submitted_count?: number;
        auth_required?: boolean;
        supported_venues?: string[];
        execution_mode?: string;
        supported_execution_modes?: string[];
        jito_configured?: boolean;
        tpu_configured?: boolean;
        validator_rpc_configured?: boolean;
        private_lane_configured?: boolean;
        receipt_store?: {
          persistence_enabled: boolean;
          persistence_path?: string;
          dirty: boolean;
          last_flush_ms?: number;
        };
      };

      return {
        healthy: result.healthy,
        region: result.region,
        paused: result.paused,
        adminConfigured: result.admin_configured,
        currentLeader: result.current_leader,
        nextLeaders: result.next_leaders,
        uptimeSeconds: result.uptime_seconds,
        submittedCount: result.submitted_count,
        authRequired: result.auth_required,
        supportedVenues: result.supported_venues,
        executionMode: result.execution_mode,
        supportedExecutionModes: result.supported_execution_modes,
        jitoConfigured: result.jito_configured,
        tpuConfigured: result.tpu_configured,
        validatorRpcConfigured: result.validator_rpc_configured,
        privateLaneConfigured: result.private_lane_configured,
        receiptStore: result.receipt_store
          ? {
              persistenceEnabled: result.receipt_store.persistence_enabled,
              persistencePath: result.receipt_store.persistence_path,
              dirty: result.receipt_store.dirty,
              lastFlushMs: result.receipt_store.last_flush_ms,
            }
          : undefined,
      };
    } catch {
      return { healthy: false };
    }
  }

  /**
   * Fetch relay edge metrics.
   */
  async getMetrics(): Promise<RelayMetrics | null> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      const response = await fetch(`${this.relayUrl}/metrics`, {
        method: 'GET',
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        return null;
      }

      const result = await response.json() as {
        submit_attempts: number;
        submit_accepted: number;
        submit_rejected: number;
        submit_rate_limited: number;
        submit_failed: number;
        receipt_confirmed: number;
        receipt_finalized: number;
        receipt_failed: number;
        bundle_submitted: number;
        bundle_finalized: number;
        bundle_failed: number;
        receipt_count: number;
        pending_receipt_count: number;
        last_submit_at_ms?: number;
        last_reconcile_at_ms?: number;
      };

      return {
        submitAttempts: result.submit_attempts,
        submitAccepted: result.submit_accepted,
        submitRejected: result.submit_rejected,
        submitRateLimited: result.submit_rate_limited,
        submitFailed: result.submit_failed,
        receiptConfirmed: result.receipt_confirmed,
        receiptFinalized: result.receipt_finalized,
        receiptFailed: result.receipt_failed,
        bundleSubmitted: result.bundle_submitted,
        bundleFinalized: result.bundle_finalized,
        bundleFailed: result.bundle_failed,
        receiptCount: result.receipt_count,
        pendingReceiptCount: result.pending_receipt_count,
        lastSubmitAtMs: result.last_submit_at_ms,
        lastReconcileAtMs: result.last_reconcile_at_ms,
      };
    } catch {
      return null;
    }
  }

  /**
   * Fetch a stored relay receipt by request id.
   */
  async getReceipt(requestId: string): Promise<RelayReceipt | null> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);

      const response = await fetch(`${this.relayUrl}/receipt/${requestId}`, {
        method: 'GET',
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (response.status === 404) {
        return null;
      }

      if (!response.ok) {
        throw new Error(`Receipt lookup failed: ${response.statusText}`);
      }

      const result = await response.json() as RelayReceiptResponse;

      return mapRelayReceipt(result);
    } catch {
      return null;
    }
  }

  /**
   * Fetch recent relay receipts for operator visibility.
   */
  async listReceipts(): Promise<RelayReceipt[]> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);

      const response = await fetch(`${this.relayUrl}/receipts`, {
        method: 'GET',
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        return [];
      }

      const result = await response.json() as RelayReceiptResponse[];
      return result.map(mapRelayReceipt);
    } catch {
      return [];
    }
  }

  /**
   * Poll the relay until the receipt reaches a terminal state or times out.
   */
  async waitForReceipt(
    requestId: string,
    options: { timeoutMs?: number; intervalMs?: number } = {}
  ): Promise<RelayReceipt | null> {
    const timeoutMs = options.timeoutMs ?? 30000;
    const intervalMs = options.intervalMs ?? 1000;
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const receipt = await this.getReceipt(requestId);
      if (
        receipt &&
        ['failed', 'confirmed', 'finalized', 'expired'].includes(receipt.status)
      ) {
        return receipt;
      }

      if (receipt && receipt.executionSignature) {
        return receipt;
      }

      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }

    return this.getReceipt(requestId);
  }

  /**
   * Get multiple relay endpoints for redundancy
   */
  static getRelayEndpoints(): string[] {
    // In production, these would be actual relay endpoints
    return [
      'https://relay-us.zshield.io',
      'https://relay-eu.zshield.io',
      'https://relay-asia.zshield.io',
    ];
  }

  /**
   * Create a relay client with automatic failover
   */
  static withFailover(
    endpoints: string[],
    config?: Partial<FailoverConfig>,
  ): RelayClient {
    const client = new RelayClient(endpoints[0]);
    client.failoverEndpoints = endpoints;
    client.failoverMaxRetries = config?.maxRetries ?? 3;
    client.failoverBaseDelayMs = config?.baseDelayMs ?? 200;
    client.failoverMaxDelayMs = config?.maxDelayMs ?? 2000;
    return client;
  }

  private async postJsonWithFailover(
    path: string,
    body: unknown,
  ): Promise<Response> {
    const endpoints = this.failoverEndpoints ?? [this.relayUrl];
    const attempts = Math.min(
      endpoints.length,
      Math.max(this.failoverMaxRetries, 1),
    );
    let lastError: unknown;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);

      try {
        return await fetch(`${endpoints[attempt]}${path}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (error) {
        lastError = error;
        if (attempt < attempts - 1) {
          const delayMs = Math.min(
            this.failoverBaseDelayMs * Math.pow(2, attempt),
            this.failoverMaxDelayMs,
          );
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      } finally {
        clearTimeout(timeoutId);
      }
    }

    throw lastError instanceof Error ? lastError : new Error('relay failover exhausted');
  }
}

interface RelayReceiptResponse {
  request_id: string;
  intent_hash: string;
  venue: string;
  lane: string;
  leader?: string;
  status: string;
  encrypted: boolean;
  execution_mode: string;
  executor: string;
  execution_signature?: string;
  bundle_id?: string;
  bundle_status?: string;
  detail?: string;
  received_at_ms: number;
  updated_at_ms: number;
}

function mapRelayReceipt(result: RelayReceiptResponse): RelayReceipt {
  return {
    requestId: result.request_id,
    intentHash: result.intent_hash,
    venue: result.venue,
    lane: result.lane,
    leader: result.leader,
    status: result.status,
    encrypted: result.encrypted,
    executionMode: result.execution_mode,
    executor: result.executor,
    executionSignature: result.execution_signature,
    bundleId: result.bundle_id,
    bundleStatus: result.bundle_status,
    detail: result.detail,
    receivedAtMs: result.received_at_ms,
    updatedAtMs: result.updated_at_ms,
  };
}
