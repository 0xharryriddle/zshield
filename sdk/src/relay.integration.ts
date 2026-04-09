import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import {
  Keypair,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import { ZShield } from './zshield';
import type { ExecutionSigner, RelayReceipt } from './types';

jest.setTimeout(180000);

describe('ZShield relay integration', () => {
  let tempDir: string | null = null;
  let rpcServer: Server | null = null;
  let jupiterServer: Server | null = null;
  let jitoServer: Server | null = null;
  let relayProcess: ChildProcessWithoutNullStreams | null = null;
  let relayLogs = '';

  afterEach(async () => {
    if (relayProcess) {
      relayProcess.kill('SIGTERM');
      let killTimeout: ReturnType<typeof setTimeout> | null = null;
      await Promise.race([
        once(relayProcess, 'exit').catch(() => undefined),
        new Promise((resolveTimeout) =>
          killTimeout = setTimeout(() => {
            relayProcess?.kill('SIGKILL');
            resolveTimeout(undefined);
          }, 2000)
        ),
      ]);
      if (killTimeout) {
        clearTimeout(killTimeout);
      }
      relayProcess.stdout.destroy();
      relayProcess.stderr.destroy();
      relayProcess = null;
    }

    await Promise.allSettled([
      closeServer(rpcServer),
      closeServer(jupiterServer),
      closeServer(jitoServer),
    ]);
    rpcServer = null;
    jupiterServer = null;
    jitoServer = null;

    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it('submits a private swap through the live relay and finalizes the receipt', async () => {
    const leader = Keypair.generate().publicKey.toBase58();
    const signatureChecks = new Map<string, number>();
    const bundleId = 'bundle-demo-123';

    rpcServer = await listen(async (req, res) => {
      const body = await readJson(req);
      const method = body.method;
      const id = body.id ?? 1;

      switch (method) {
        case 'getVersion':
          return json(res, {
            jsonrpc: '2.0',
            id,
            result: {
              'solana-core': '1.18.26',
              'feature-set': 1,
            },
          });
        case 'getSlot':
          return json(res, { jsonrpc: '2.0', id, result: 123456 });
        case 'getLeaderSchedule':
          return json(res, {
            jsonrpc: '2.0',
            id,
            result: {
              [leader]: [123456, 123457, 123458],
            },
          });
        case 'getSignatureStatuses': {
          const signature = body.params?.[0]?.[0];
          if (!signature) {
            return json(res, { jsonrpc: '2.0', id, result: { context: { slot: 123456 }, value: [null] } });
          }
          const checks = (signatureChecks.get(signature) ?? 0) + 1;
          signatureChecks.set(signature, checks);

          return json(res, {
            jsonrpc: '2.0',
            id,
            result: {
              context: { slot: 123456 },
              value: [
                {
                  slot: 123456,
                  confirmations: null,
                  err: null,
                  confirmationStatus: checks >= 1 ? 'finalized' : 'confirmed',
                  status: { Ok: null },
                },
              ],
            },
          });
        }
        default:
          return json(res, {
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `unsupported method ${method}` },
          }, 400);
      }
    });

    jupiterServer = await listen(async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/quote') {
        return json(res, {
          inputMint: 'So11111111111111111111111111111111111111112',
          outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
          inAmount: '1000000',
          outAmount: '995000',
          otherAmountThreshold: '990000',
          swapMode: 'ExactIn',
          slippageBps: 50,
          priceImpactPct: '0.01',
          routePlan: [],
        });
      }

      if (req.method === 'POST' && url.pathname === '/swap') {
        const body = await readJson(req);
        const userPublicKey = new PublicKey(body.userPublicKey);
        const message = new TransactionMessage({
          payerKey: userPublicKey,
          recentBlockhash: Keypair.generate().publicKey.toBase58(),
          instructions: [],
        }).compileToV0Message();
        const transaction = new VersionedTransaction(message);

        return json(res, {
          swapTransaction: Buffer.from(transaction.serialize()).toString('base64'),
          prioritizationFeeLamports: 2500,
        });
      }

      return json(res, { error: 'not found' }, 404);
    });

    jitoServer = await listen(async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const body = await readJson(req);
      if (req.method === 'POST' && url.pathname === '/api/v1/transactions') {
        const payload = body.params?.[0];
        const transaction = VersionedTransaction.deserialize(Buffer.from(payload, 'base64'));
        const signature = bs58.encode(transaction.signatures[0]);
        res.setHeader('x-bundle-id', bundleId);
        return json(res, {
          jsonrpc: '2.0',
          id: body.id ?? 1,
          result: signature,
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/bundles') {
        const bundleRequestId = body.params?.[0]?.[0];
        return json(res, {
          jsonrpc: '2.0',
          id: body.id ?? 1,
          result: {
            context: { slot: 123456 },
            value: [
              {
                bundle_id: bundleRequestId,
                transactions: Array.from(signatureChecks.keys()),
                slot: 123456,
                confirmation_status: 'finalized',
                err: null,
              },
            ],
          },
        });
      }

      return json(res, { error: 'not found' }, 404);
    });

    tempDir = await mkdtemp(join(tmpdir(), 'zshield-sdk-integration-'));
    const keypairPath = join(tempDir, 'relay-keypair.json');
    const receiptStorePath = join(tempDir, 'receipts.json');
    const relayKeypair = Keypair.generate();
    await writeFile(keypairPath, JSON.stringify(Array.from(relayKeypair.secretKey)));

    const relayPort = await reservePort();
    const relayUrl = `http://127.0.0.1:${relayPort}`;
    relayProcess = spawn(
      'cargo',
      [
        'run',
        '--quiet',
        '--',
        '--rpc-url',
        serverUrl(rpcServer),
        '--bind',
        `127.0.0.1:${relayPort}`,
        '--keypair',
        keypairPath,
        '--execution-mode',
        'jito',
        '--jito-url',
        `${serverUrl(jitoServer)}/api/v1/transactions`,
        '--receipt-poll-interval-ms',
        '100',
        '--receipt-flush-interval-ms',
        '100',
        '--receipt-store-path',
        receiptStorePath,
        '--log-level',
        'error',
      ],
      {
        cwd: resolve(__dirname, '../../relay'),
        env: { ...process.env, RUST_LOG: 'error' },
      }
    );
    relayProcess.stdout.on('data', (chunk) => {
      relayLogs += chunk.toString();
    });
    relayProcess.stderr.on('data', (chunk) => {
      relayLogs += chunk.toString();
    });

    await waitForHealth(`${relayUrl}/health`);

    const user = Keypair.generate();
    const signer: ExecutionSigner = {
      publicKey: user.publicKey,
      async signMessage(message: Uint8Array): Promise<Uint8Array> {
        return nacl.sign.detached(message, user.secretKey);
      },
      async signVersionedTransaction(transaction: VersionedTransaction): Promise<VersionedTransaction> {
        transaction.sign([user]);
        return transaction;
      },
    };

    const client = new ZShield({
      rpcUrl: serverUrl(rpcServer),
      relayUrl,
      programId: new PublicKey('Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkgPjVwyb8i8N'),
    });

    const result = await client.privateSwap(
      {
        inputMint: new PublicKey('So11111111111111111111111111111111111111112'),
        outputMint: new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'),
        amount: 1_000_000,
        slippageBps: 50,
        venue: 'jupiter',
        jupiterApiUrl: serverUrl(jupiterServer),
        jupiterSwapApiUrl: `${serverUrl(jupiterServer)}/swap`,
      },
      signer
    );

    expect(result.status).toBe('submitted');
    expect(result.executionMode).toBe('jito');
    expect(result.executor).toBe('jito-adapter');
    expect(result.bundleId).toBe(bundleId);
    expect(result.bundleStatus).toBe('submitted');

    const receipt = await waitForReceiptToFinalize(client, result.requestId);
    expect(receipt.status).toBe('finalized');
    expect(receipt.executionMode).toBe('jito');
    expect(receipt.bundleId).toBe(bundleId);
    expect(receipt.bundleStatus).toBe('finalized');

    const receipts = await client.listReceipts();
    expect(receipts.some((entry) => entry.requestId === result.requestId)).toBe(true);

    const rawStatusResponse = await fetch(`${relayUrl}/status`);
    const rawStatusBody = await rawStatusResponse.text();
    if (!rawStatusResponse.ok) {
      throw new Error(`relay status endpoint failed: ${rawStatusBody}`);
    }

    const status = await client.getRelayStatus();
    expect(status.healthy).toBe(true);
    expect(status.receiptStore?.persistenceEnabled).toBe(true);

    const persisted = await readFile(receiptStorePath, 'utf8');
    expect(persisted).toContain(result.requestId);
  });
});

async function listen(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
): Promise<Server> {
  const server = createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((error) => {
      res.statusCode = 500;
      res.end(String(error));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

async function closeServer(server: Server | null): Promise<void> {
  if (!server) {
    return;
  }

  if ('closeAllConnections' in server && typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }

  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

function serverUrl(server: Server): string {
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('server did not bind to a TCP port');
  }

  return `http://127.0.0.1:${address.port}`;
}

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    return {};
  }

  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function json(res: ServerResponse, payload: unknown, statusCode = 200): void {
  res.statusCode = statusCode;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(payload));
}

async function reservePort(): Promise<number> {
  const server = await listen((_req, res) => {
    res.statusCode = 204;
    res.end();
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('failed to reserve port');
  }
  const port = address.port;
  await closeServer(server);
  return port;
}

async function waitForHealth(url: string): Promise<void> {
  const deadline = Date.now() + 120000;
  let lastError = '';

  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
      lastError = `unexpected status ${response.status}`;
    } catch (error) {
      lastError = String(error);
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`relay did not become healthy: ${lastError}`);
}

async function waitForReceiptToFinalize(client: ZShield, requestId: string): Promise<RelayReceipt> {
  const deadline = Date.now() + 15000;

  while (Date.now() < deadline) {
    const receipt = await client.getReceipt(requestId);
    if (receipt && receipt.status === 'finalized') {
      return receipt;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`receipt ${requestId} did not finalize in time`);
}
