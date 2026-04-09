import { RelayClient } from './relay-client';

describe('RelayClient', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('maps receipt store metadata from relay status', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        healthy: true,
        region: 'ap-southeast-1',
        paused: false,
        admin_configured: true,
        current_leader: 'leader-1',
        next_leaders: ['leader-2'],
        execution_mode: 'jito',
        supported_execution_modes: ['auto', 'jito'],
        jito_configured: true,
        tpu_configured: true,
        validator_rpc_configured: true,
        private_lane_configured: false,
        receipt_store: {
          persistence_enabled: true,
          persistence_path: '/tmp/receipts.json',
          dirty: false,
          last_flush_ms: 1234,
        },
      }),
    });

    global.fetch = fetchMock as typeof fetch;

    const client = new RelayClient('http://relay.test');
    const status = await client.getStatus();

    expect(status.healthy).toBe(true);
    expect(status.region).toBe('ap-southeast-1');
    expect(status.paused).toBe(false);
    expect(status.adminConfigured).toBe(true);
    expect(status.executionMode).toBe('jito');
    expect(status.jitoConfigured).toBe(true);
    expect(status.tpuConfigured).toBe(true);
    expect(status.validatorRpcConfigured).toBe(true);
    expect(status.privateLaneConfigured).toBe(false);
    expect(status.receiptStore).toEqual({
      persistenceEnabled: true,
      persistencePath: '/tmp/receipts.json',
      dirty: false,
      lastFlushMs: 1234,
    });
  });

  it('maps receipt lists from the relay endpoint', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ([
        {
          request_id: 'relay_1',
          intent_hash: '0xintent',
          venue: 'jupiter',
          lane: 'jito-bundle',
          status: 'submitted',
          encrypted: false,
          execution_mode: 'jito',
          executor: 'jito-adapter',
          bundle_id: 'bundle_123',
          bundle_status: 'submitted',
          received_at_ms: 1000,
          updated_at_ms: 2000,
        },
      ]),
    });

    global.fetch = fetchMock as typeof fetch;

    const client = new RelayClient('http://relay.test');
    const receipts = await client.listReceipts();

    expect(receipts).toEqual([
      {
        requestId: 'relay_1',
        intentHash: '0xintent',
        venue: 'jupiter',
        lane: 'jito-bundle',
        leader: undefined,
        status: 'submitted',
        encrypted: false,
        executionMode: 'jito',
        executor: 'jito-adapter',
        executionSignature: undefined,
        bundleId: 'bundle_123',
        bundleStatus: 'submitted',
        detail: undefined,
        receivedAtMs: 1000,
        updatedAtMs: 2000,
      },
    ]);
  });

  it('maps relay metrics from the metrics endpoint', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        submit_attempts: 10,
        submit_accepted: 7,
        submit_rejected: 1,
        submit_rate_limited: 1,
        submit_failed: 1,
        receipt_confirmed: 4,
        receipt_finalized: 3,
        receipt_failed: 1,
        bundle_submitted: 5,
        bundle_finalized: 3,
        bundle_failed: 1,
        receipt_count: 8,
        pending_receipt_count: 2,
        last_submit_at_ms: 999,
        last_reconcile_at_ms: 1111,
      }),
    });

    global.fetch = fetchMock as typeof fetch;

    const client = new RelayClient('http://relay.test');
    const metrics = await client.getMetrics();

    expect(metrics).toEqual({
      submitAttempts: 10,
      submitAccepted: 7,
      submitRejected: 1,
      submitRateLimited: 1,
      submitFailed: 1,
      receiptConfirmed: 4,
      receiptFinalized: 3,
      receiptFailed: 1,
      bundleSubmitted: 5,
      bundleFinalized: 3,
      bundleFailed: 1,
      receiptCount: 8,
      pendingReceiptCount: 2,
      lastSubmitAtMs: 999,
      lastReconcileAtMs: 1111,
    });
  });

  it('fails over submit requests across relay endpoints', async () => {
    const fetchMock = jest
      .fn()
      .mockRejectedValueOnce(new Error('primary relay down'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          request_id: 'relay_2',
          status: 'submitted',
          lane: 'jito-bundle',
          execution_mode: 'auto',
          executor: 'jito-adapter',
        }),
      });

    global.fetch = fetchMock as typeof fetch;

    const client = RelayClient.withFailover(
      ['http://relay-a.test', 'http://relay-b.test'],
      { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0 },
    );
    const response = await client.submitIntent({
      protocolDomain: 'zshield.zcash.private-orderflow.v1',
      intentHash: '0xintent',
      userPublicKey: '11111111111111111111111111111111',
      signature: 'sig',
      signatureScheme: 'ed25519',
      encryptionScheme: 'none',
      payloadEncoding: 'base64-json',
      ciphertext: 'cGF5bG9hZA==',
      nonce: 'nonce-1',
      routeHash: 'route-hash',
      expirySlot: 123,
      venue: 'jupiter',
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'http://relay-a.test/submit',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'http://relay-b.test/submit',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(response.success).toBe(true);
    expect(response.requestId).toBe('relay_2');
  });
});
