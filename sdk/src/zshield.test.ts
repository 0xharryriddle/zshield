import { PublicKey } from '@solana/web3.js';
import { ZShield } from './zshield';
import type {
  ExecutionSigner,
  JupiterQuote,
  PrivateOrderIntent,
  RelayMetrics,
  RelayReceipt,
  RelayStatus,
} from './types';

describe('ZShield.privateSwap', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns relay execution metadata and forwards executable transaction payloads', async () => {
    const client = new ZShield({
      rpcUrl: 'http://localhost:8899',
      relayUrl: 'http://localhost:8080',
      programId: new PublicKey('Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkgPjVwyb8i8N'),
    });

    const quote: JupiterQuote = {
      inputMint: 'So11111111111111111111111111111111111111112',
      outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      inAmount: '1000000',
      outAmount: '995000',
      otherAmountThreshold: '990000',
      swapMode: 'ExactIn',
      slippageBps: 50,
      priceImpactPct: '0.01',
      routePlan: [],
    };
    const intent: PrivateOrderIntent = {
      domain: 'zshield.zcash.private-orderflow.v1',
      version: 1,
      venue: 'jupiter',
      userPublicKey: '11111111111111111111111111111111',
      inputMint: quote.inputMint,
      outputMint: quote.outputMint,
      maxInputAmount: '1000000',
      minOutputAmount: '990000',
      slippageBps: 50,
      expirySlot: 456,
      quoteTimestamp: 123456,
      routeHash: '0xroute',
      nonce: '0xnonce',
    };

    jest
      .spyOn(client, 'preparePrivateSwapIntent')
      .mockResolvedValue({ quote, intent });
    jest.spyOn(client, 'signPrivateSwapIntent').mockResolvedValue({
      intent,
      intentHash: '0xintent',
      signature: 'base64sig',
      signatureScheme: 'ed25519',
    });
    jest
      .spyOn(client as never, 'buildExecutionPlan' as never)
      .mockResolvedValue({
        executionTransaction: 'base64tx',
        priorityFee: 2500,
      } as never);

    const submitIntent = jest.fn().mockResolvedValue({
      success: true,
      requestId: 'relay_123',
      status: 'submitted',
      lane: 'jito-bundle',
      leader: 'leader-1',
      executionMode: 'jito',
      executor: 'jito-adapter',
      detail: 'submitted to jito',
      bundleId: 'bundle_123',
      bundleStatus: 'submitted',
    });
    const submitCommitment = jest.fn().mockResolvedValue({
      signature: 'commit-sig-123',
      slot: 100,
      commitment: '0xintent',
    });
    (client as unknown as { relayClient: { submitIntent: typeof submitIntent } }).relayClient = {
      submitIntent,
    };
    (
      client as unknown as {
        commitmentManager: { submit: typeof submitCommitment };
      }
    ).commitmentManager = {
      submit: submitCommitment,
    };

    const signer: ExecutionSigner = {
      publicKey: new PublicKey('11111111111111111111111111111111'),
      signMessage: jest.fn(async () => new Uint8Array([1, 2, 3])),
      signTransaction: jest.fn(),
      signLegacyTransaction: jest.fn(async (transaction) => transaction),
    };

    const result = await client.privateSwap(
      {
        inputMint: new PublicKey(quote.inputMint),
        outputMint: new PublicKey(quote.outputMint),
        amount: 1_000_000,
        slippageBps: 50,
        venue: 'jupiter',
      },
      signer
    );

    expect(submitIntent).toHaveBeenCalledWith(
      expect.objectContaining({
        intentHash: '0xintent',
        priorityFee: 2500,
        executionTransaction: 'base64tx',
      })
    );
    expect(submitCommitment).toHaveBeenCalledWith('0xintent', 50, signer);
    expect(result).toEqual(
      expect.objectContaining({
        commitmentHash: '0xintent',
        commitmentSignature: 'commit-sig-123',
        requestId: 'relay_123',
        status: 'submitted',
        lane: 'jito-bundle',
        leader: 'leader-1',
        executionMode: 'jito',
        executor: 'jito-adapter',
        detail: 'submitted to jito',
        bundleId: 'bundle_123',
        bundleStatus: 'submitted',
      })
    );
  });

  it('exposes relay status via the SDK wrapper', async () => {
    const client = new ZShield({
      rpcUrl: 'http://localhost:8899',
      relayUrl: 'http://localhost:8080',
      programId: new PublicKey('Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkgPjVwyb8i8N'),
    });
    const status: RelayStatus = {
      healthy: true,
      region: 'ap-southeast-1',
      paused: false,
      adminConfigured: true,
      executionMode: 'jito',
      jitoConfigured: true,
      tpuConfigured: true,
      validatorRpcConfigured: true,
      privateLaneConfigured: false,
      receiptStore: {
        persistenceEnabled: true,
        dirty: false,
        lastFlushMs: 1234,
      },
    };
    const getStatus = jest.fn().mockResolvedValue(status);
    (client as unknown as { relayClient: { getStatus: typeof getStatus } }).relayClient = {
      getStatus,
    };

    await expect(client.getRelayStatus()).resolves.toEqual(status);
    expect(getStatus).toHaveBeenCalledTimes(1);
  });

  it('exposes recent receipts via the SDK wrapper', async () => {
    const client = new ZShield({
      rpcUrl: 'http://localhost:8899',
      relayUrl: 'http://localhost:8080',
      programId: new PublicKey('Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkgPjVwyb8i8N'),
    });
    const receipts: RelayReceipt[] = [
      {
        requestId: 'relay_1',
        intentHash: '0xintent',
        venue: 'jupiter',
        lane: 'jito-bundle',
        status: 'submitted',
        encrypted: false,
        executionMode: 'jito',
        executor: 'jito-adapter',
        bundleId: 'bundle_123',
        bundleStatus: 'submitted',
        receivedAtMs: 1000,
        updatedAtMs: 2000,
      },
    ];
    const listReceipts = jest.fn().mockResolvedValue(receipts);
    (
      client as unknown as { relayClient: { listReceipts: typeof listReceipts } }
    ).relayClient = {
      listReceipts,
    };

    await expect(client.listReceipts()).resolves.toEqual(receipts);
    expect(listReceipts).toHaveBeenCalledTimes(1);
  });

  it('exposes relay metrics via the SDK wrapper', async () => {
    const client = new ZShield({
      rpcUrl: 'http://localhost:8899',
      relayUrl: 'http://localhost:8080',
      programId: new PublicKey('Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkgPjVwyb8i8N'),
    });
    const metrics: RelayMetrics = {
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
    };
    const getMetrics = jest.fn().mockResolvedValue(metrics);
    (client as unknown as { relayClient: { getMetrics: typeof getMetrics } }).relayClient = {
      getMetrics,
    };

    await expect(client.getRelayMetrics()).resolves.toEqual(metrics);
    expect(getMetrics).toHaveBeenCalledTimes(1);
  });
});
