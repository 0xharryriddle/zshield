import type { RelayResponse } from './types';

/**
 * Relay Client
 * 
 * Communicates with ZShield relay nodes for private transaction submission.
 * Routes encrypted transactions directly to Solana leaders.
 */
export class RelayClient {
  private relayUrl: string;
  private timeout: number;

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
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);

      const response = await fetch(`${this.relayUrl}/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          encrypted_tx: encryptedTx.toString('base64'),
          commitment_hash: commitmentHash,
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const error = await response.text();
        return {
          success: false,
          error: `Relay error: ${error}`,
        };
      }

      const result = await response.json();
      return {
        success: true,
        signature: result.signature,
        relayNode: result.relay_node,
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
  async getStatus(): Promise<{
    healthy: boolean;
    currentLeader?: string;
    nextLeaders?: string[];
    uptime?: number;
  }> {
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

      return await response.json();
    } catch {
      return { healthy: false };
    }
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
  static withFailover(endpoints: string[]): RelayClient {
    // For MVP, just use the first endpoint
    return new RelayClient(endpoints[0]);
  }
}
