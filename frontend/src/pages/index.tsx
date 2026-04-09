import { useEffect, useMemo, useState } from 'react';
import {
  type ExecutionSigner,
  type PrivateSwapResult,
  type RelayMetrics,
  type RelayReceipt,
  type RelayStatus,
  ZShield,
} from '@zshield/sdk';
import { PublicKey, VersionedTransaction } from '@solana/web3.js';

const DEFAULT_PROGRAM_ID = 'Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkgPjVwyb8i8N';
const DEFAULT_RPC_URL = 'https://api.mainnet-beta.solana.com';
const DEFAULT_RELAY_URL = 'http://127.0.0.1:8080';

interface PhantomProvider {
  isPhantom?: boolean;
  isConnected?: boolean;
  publicKey?: PublicKey;
  connect(options?: { onlyIfTrusted?: boolean }): Promise<{ publicKey: PublicKey }>;
  disconnect(): Promise<void>;
  signMessage(message: Uint8Array, display?: 'utf8' | 'hex'): Promise<{ signature: Uint8Array }>;
  signTransaction(transaction: VersionedTransaction): Promise<VersionedTransaction>;
  on(event: 'connect' | 'disconnect' | 'accountChanged', handler: (publicKey?: PublicKey | null) => void): void;
  removeListener(event: 'connect' | 'disconnect' | 'accountChanged', handler: (publicKey?: PublicKey | null) => void): void;
}

declare global {
  interface Window {
    solana?: PhantomProvider;
  }
}

function truncateAddress(value: string): string {
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function formatAge(timestampMs?: number): string {
  if (!timestampMs) {
    return 'never';
  }

  const diffSeconds = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSeconds < 5) {
    return 'just now';
  }
  if (diffSeconds < 60) {
    return `${diffSeconds}s ago`;
  }

  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) {
    return `${diffMinutes}m ago`;
  }

  const diffHours = Math.floor(diffMinutes / 60);
  return `${diffHours}h ago`;
}

interface ReceiptTimelineEntry {
  status: string;
  detail?: string;
  signature?: string;
  lane?: string;
  executor?: string;
  bundleId?: string;
  bundleStatus?: string;
  updatedAtMs?: number;
  observedAtMs: number;
}

function appendTimelineEntry(
  history: ReceiptTimelineEntry[],
  next: ReceiptTimelineEntry
): ReceiptTimelineEntry[] {
  const previous = history[history.length - 1];
  if (
    previous &&
    previous.status === next.status &&
    previous.signature === next.signature &&
    previous.bundleId === next.bundleId &&
    previous.bundleStatus === next.bundleStatus &&
    previous.updatedAtMs === next.updatedAtMs &&
    previous.detail === next.detail
  ) {
    return history;
  }

  return [...history, next];
}

function buildSigner(provider: PhantomProvider, publicKey: PublicKey): ExecutionSigner {
  return {
    publicKey,
    async signMessage(message: Uint8Array): Promise<Uint8Array> {
      const signed = await provider.signMessage(message, 'utf8');
      return signed.signature;
    },
    async signTransaction(transaction: VersionedTransaction): Promise<VersionedTransaction> {
      return provider.signTransaction(transaction);
    },
  };
}

export default function Home() {
  const [provider, setProvider] = useState<PhantomProvider | null>(null);
  const [publicKey, setPublicKey] = useState<PublicKey | null>(null);
  const [walletReady, setWalletReady] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);

  const [inputMint, setInputMint] = useState('So11111111111111111111111111111111111111112');
  const [outputMint, setOutputMint] = useState('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  const [amount, setAmount] = useState('1000000000');
  const [slippage, setSlippage] = useState('50');

  const [isLoading, setIsLoading] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [result, setResult] = useState<PrivateSwapResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [relayStatus, setRelayStatus] = useState<RelayStatus | null>(null);
  const [relayMetrics, setRelayMetrics] = useState<RelayMetrics | null>(null);
  const [relayCheckedAtMs, setRelayCheckedAtMs] = useState<number | null>(null);
  const [isCheckingRelay, setIsCheckingRelay] = useState(false);
  const [recentReceipts, setRecentReceipts] = useState<RelayReceipt[]>([]);
  const [receiptTimeline, setReceiptTimeline] = useState<ReceiptTimelineEntry[]>([]);

  const config = useMemo(
    () => ({
      rpcUrl: process.env.NEXT_PUBLIC_ZSHIELD_RPC_URL || DEFAULT_RPC_URL,
      relayUrl: process.env.NEXT_PUBLIC_ZSHIELD_RELAY_URL || DEFAULT_RELAY_URL,
      programId: new PublicKey(
        process.env.NEXT_PUBLIC_ZSHIELD_PROGRAM_ID || DEFAULT_PROGRAM_ID
      ),
      jupiterApiUrl: process.env.NEXT_PUBLIC_ZSHIELD_JUPITER_API_URL,
      jupiterSwapApiUrl: process.env.NEXT_PUBLIC_ZSHIELD_JUPITER_SWAP_API_URL,
      relayAuthToken: process.env.NEXT_PUBLIC_ZSHIELD_RELAY_AUTH_TOKEN,
    }),
    []
  );
  const client = useMemo(
    () =>
      new ZShield({
        rpcUrl: config.rpcUrl,
        relayUrl: config.relayUrl,
        programId: config.programId,
        relayAuthToken: config.relayAuthToken,
      }),
    [config]
  );

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const phantom = window.solana;
    if (!phantom?.isPhantom) {
      setWalletReady(false);
      setWalletError('Phantom wallet was not detected in this browser.');
      return;
    }

    setProvider(phantom);
    setWalletReady(true);
    setWalletError(null);

    const handleConnect = (nextPublicKey?: PublicKey | null) => {
      setPublicKey(nextPublicKey || phantom.publicKey || null);
    };
    const handleDisconnect = () => {
      setPublicKey(null);
    };

    phantom.on('connect', handleConnect);
    phantom.on('accountChanged', handleConnect);
    phantom.on('disconnect', handleDisconnect);

    if (phantom.publicKey) {
      setPublicKey(phantom.publicKey);
    } else {
      phantom.connect({ onlyIfTrusted: true }).catch(() => undefined);
    }

    return () => {
      phantom.removeListener('connect', handleConnect);
      phantom.removeListener('accountChanged', handleConnect);
      phantom.removeListener('disconnect', handleDisconnect);
    };
  }, []);

  useEffect(() => {
    let active = true;

    const refreshRelayStatus = async () => {
      setIsCheckingRelay(true);
      try {
        const [status, receipts, metrics] = await Promise.all([
          client.getRelayStatus(),
          client.listReceipts(),
          client.getRelayMetrics(),
        ]);
        if (!active) {
          return;
        }
        setRelayStatus(status);
        setRecentReceipts(receipts.slice(0, 5));
        setRelayMetrics(metrics);
        setRelayCheckedAtMs(Date.now());
      } finally {
        if (active) {
          setIsCheckingRelay(false);
        }
      }
    };

    refreshRelayStatus().catch(() => undefined);
    const interval = window.setInterval(() => {
      refreshRelayStatus().catch(() => undefined);
    }, 15000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [client]);

  const connectWallet = async () => {
    if (!provider) {
      setWalletError('Phantom wallet was not detected in this browser.');
      return;
    }

    setIsConnecting(true);
    setWalletError(null);
    try {
      const response = await provider.connect();
      setPublicKey(response.publicKey);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : 'Wallet connection failed');
    } finally {
      setIsConnecting(false);
    }
  };

  const disconnectWallet = async () => {
    if (!provider) {
      return;
    }

    try {
      await provider.disconnect();
    } finally {
      setPublicKey(null);
    }
  };

  const handlePrivateSwap = async () => {
    if (!provider || !publicKey) {
      setError('Connect Phantom before submitting a protected swap.');
      return;
    }

    const parsedAmount = Number(amount);
    const parsedSlippage = Number(slippage);

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || !Number.isInteger(parsedAmount)) {
      setError('Amount must be a positive integer in base units.');
      return;
    }
    if (!Number.isFinite(parsedSlippage) || parsedSlippage <= 0) {
      setError('Slippage must be a positive number of basis points.');
      return;
    }

    setIsLoading(true);
    setError(null);
    setResult(null);
    setReceiptTimeline([]);

    try {
      const signer = buildSigner(provider, publicKey);
      const initialResult = await client.privateSwap(
        {
          inputMint: new PublicKey(inputMint),
          outputMint: new PublicKey(outputMint),
          amount: parsedAmount,
          slippageBps: parsedSlippage,
          venue: 'jupiter',
          jupiterApiUrl: config.jupiterApiUrl,
          jupiterSwapApiUrl: config.jupiterSwapApiUrl,
        },
        signer
      );

      setResult(initialResult);
      setReceiptTimeline((history) =>
        appendTimelineEntry(history, {
          status: initialResult.status,
          detail: initialResult.detail,
          signature: initialResult.signature,
          lane: initialResult.lane,
          executor: initialResult.executor,
          bundleId: initialResult.bundleId,
          bundleStatus: initialResult.bundleStatus,
          observedAtMs: Date.now(),
        })
      );

      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
        const receipt = await client.getReceipt(initialResult.requestId);
        if (!receipt) {
          continue;
        }

        setResult((current) =>
          current
            ? {
                ...current,
                status: receipt.status,
                signature: receipt.executionSignature || current.signature,
                lane: receipt.lane,
                leader: receipt.leader,
                executionMode: receipt.executionMode,
                executor: receipt.executor,
                bundleId: receipt.bundleId || current.bundleId,
                bundleStatus: receipt.bundleStatus || current.bundleStatus,
                detail: receipt.detail || current.detail,
              }
            : current
        );
        setReceiptTimeline((history) =>
          appendTimelineEntry(history, {
            status: receipt.status,
            detail: receipt.detail,
            signature: receipt.executionSignature,
            lane: receipt.lane,
            executor: receipt.executor,
            bundleId: receipt.bundleId,
            bundleStatus: receipt.bundleStatus,
            updatedAtMs: receipt.updatedAtMs,
            observedAtMs: Date.now(),
          })
        );

        if (['failed', 'confirmed', 'finalized', 'expired'].includes(receipt.status)) {
          break;
        }
      }

      const receipts = await client.listReceipts();
      setRecentReceipts(receipts.slice(0, 5));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Swap failed');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-900 text-white">
      <header className="border-b border-gray-800">
        <div className="max-w-4xl mx-auto px-4 py-4 flex justify-between items-center gap-4">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-gradient-to-r from-purple-500 to-blue-500 rounded-lg"></div>
            <span className="text-xl font-bold">ZShield</span>
          </div>
          <a
            href="/status"
            className="rounded-lg border border-gray-700 px-4 py-2 text-sm font-medium text-gray-200 hover:border-gray-500"
          >
            Relay Status
          </a>
          {publicKey ? (
            <button
              onClick={disconnectWallet}
              className="rounded-lg border border-gray-700 px-4 py-2 text-sm font-medium hover:border-gray-500"
            >
              {truncateAddress(publicKey.toBase58())}
            </button>
          ) : (
            <button
              onClick={connectWallet}
              disabled={isConnecting || !walletReady}
              className={`rounded-lg px-4 py-2 text-sm font-medium ${
                isConnecting || !walletReady
                  ? 'bg-gray-700 text-gray-400 cursor-not-allowed'
                  : 'bg-gradient-to-r from-purple-500 to-blue-500 hover:from-purple-600 hover:to-blue-600'
              }`}
            >
              {isConnecting ? 'Connecting...' : walletReady ? 'Connect Phantom' : 'Phantom Required'}
            </button>
          )}
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-8">
        <div className="text-center mb-12">
          <h1 className="text-4xl font-bold mb-4">Private Orderflow For Solana</h1>
          <p className="text-gray-400 text-lg">
            Protect pre-trade intent from public-path observers and route
            execution through managed relay lanes.
          </p>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="bg-gray-800 rounded-2xl p-6 max-w-md mx-auto w-full">
            <h2 className="text-xl font-semibold mb-6">Private Swap</h2>

          <div className="mb-4 rounded-lg border border-gray-700 bg-gray-900/50 p-3 text-xs text-gray-300">
            <div>Relay: {config.relayUrl}</div>
            <div>RPC: {config.rpcUrl}</div>
          </div>

          <div className="mb-4 rounded-lg border border-gray-700 bg-gray-900/50 p-3 text-xs text-gray-300 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-gray-400">Relay Health</span>
              <span
                className={
                  relayStatus?.healthy
                    ? 'text-green-300'
                    : relayCheckedAtMs
                      ? 'text-red-300'
                      : 'text-yellow-300'
                }
              >
                {isCheckingRelay && !relayCheckedAtMs
                  ? 'checking'
                  : relayStatus?.healthy
                    ? 'healthy'
                    : 'unreachable'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-400">Execution Mode</span>
              <span>{relayStatus?.executionMode || 'unknown'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-400">Receipt Store</span>
              <span>
                {relayStatus?.receiptStore?.persistenceEnabled ? 'persistent' : 'memory/unknown'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-400">Snapshot State</span>
              <span>{relayStatus?.receiptStore?.dirty ? 'dirty' : 'flushed'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-400">Last Receipt Flush</span>
              <span>{formatAge(relayStatus?.receiptStore?.lastFlushMs)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-400">Last Check</span>
              <span>{relayCheckedAtMs ? formatAge(relayCheckedAtMs) : 'never'}</span>
            </div>
            <div className="pt-2 border-t border-gray-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-gray-400">Attempts</span>
                <span>{relayMetrics?.submitAttempts ?? 0}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-400">Accepted</span>
                <span>{relayMetrics?.submitAccepted ?? 0}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-400">Rejected</span>
                <span>{relayMetrics?.submitRejected ?? 0}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-400">Rate Limited</span>
                <span>{relayMetrics?.submitRateLimited ?? 0}</span>
              </div>
            </div>
          </div>

          <div className="mb-4">
            <label className="block text-sm text-gray-400 mb-2">From</label>
            <input
              type="text"
              value={inputMint}
              onChange={(e) => setInputMint(e.target.value)}
              placeholder="Token mint address"
              className="w-full bg-gray-700 rounded-lg px-4 py-3 text-sm font-mono"
            />
          </div>

          <div className="mb-4">
            <label className="block text-sm text-gray-400 mb-2">To</label>
            <input
              type="text"
              value={outputMint}
              onChange={(e) => setOutputMint(e.target.value)}
              placeholder="Token mint address"
              className="w-full bg-gray-700 rounded-lg px-4 py-3 text-sm font-mono"
            />
          </div>

          <div className="mb-4">
            <label className="block text-sm text-gray-400 mb-2">Amount</label>
            <input
              type="text"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Amount in token base units"
              className="w-full bg-gray-700 rounded-lg px-4 py-3"
            />
          </div>

          <div className="mb-6">
            <label className="block text-sm text-gray-400 mb-2">Slippage Tolerance (bps)</label>
            <input
              type="text"
              value={slippage}
              onChange={(e) => setSlippage(e.target.value)}
              placeholder="50"
              className="w-full bg-gray-700 rounded-lg px-4 py-3"
            />
          </div>

          <button
            onClick={handlePrivateSwap}
            disabled={isLoading || !publicKey || relayStatus?.healthy === false}
            className={`w-full py-4 rounded-xl font-semibold text-lg transition-all ${
              isLoading || !publicKey || relayStatus?.healthy === false
                ? 'bg-gray-600 cursor-not-allowed'
                : 'bg-gradient-to-r from-purple-500 to-blue-500 hover:from-purple-600 hover:to-blue-600'
            }`}
          >
            {isLoading ? (
              <div className="flex items-center justify-center gap-2">
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                Submitting Protected Swap...
              </div>
            ) : (
              'Submit Protected Swap'
            )}
          </button>

          {walletError && (
            <div className="mt-4 p-4 bg-yellow-900/40 border border-yellow-700 rounded-lg">
              <p className="text-yellow-200 text-sm">{walletError}</p>
            </div>
          )}

          {relayStatus?.healthy === false && (
            <div className="mt-4 p-4 bg-yellow-900/40 border border-yellow-700 rounded-lg">
              <p className="text-yellow-200 text-sm">
                Relay health check failed. Fix the relay endpoint or CORS before submitting live traffic.
              </p>
            </div>
          )}

          {error && (
            <div className="mt-4 p-4 bg-red-900/50 border border-red-700 rounded-lg">
              <p className="text-red-300">{error}</p>
            </div>
          )}

          {result && (
            <div className="mt-6 p-4 bg-green-900/50 border border-green-700 rounded-lg">
              <h3 className="text-green-300 font-semibold mb-3">Swap Protected</h3>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-gray-400">Commitment:</span>
                  <span className="font-mono text-xs">{result.commitmentHash.slice(0, 10)}...</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Request ID:</span>
                  <span className="font-mono">{result.requestId}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Status:</span>
                  <span>{result.status}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Execution Mode:</span>
                  <span>{result.executionMode || 'auto'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Lane:</span>
                  <span>{result.lane || 'leader-aware'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Protection Score:</span>
                  <span className="text-green-400 font-semibold">{result.protectionScore}%</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">MEV Saved:</span>
                  <span className="text-green-400">${result.mevSaved.toFixed(4)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Executor:</span>
                  <span>{result.executor || 'receipt-store'}</span>
                </div>
                {result.bundleId && (
                  <div className="flex justify-between">
                    <span className="text-gray-400">Bundle ID:</span>
                    <span className="font-mono text-xs">{result.bundleId.slice(0, 18)}...</span>
                  </div>
                )}
                {result.bundleStatus && (
                  <div className="flex justify-between">
                    <span className="text-gray-400">Bundle Status:</span>
                    <span>{result.bundleStatus}</span>
                  </div>
                )}
                {result.signature && (
                  <div className="flex justify-between">
                    <span className="text-gray-400">Signature:</span>
                    <span className="font-mono text-xs">{result.signature.slice(0, 14)}...</span>
                  </div>
                )}
                {result.detail && <div className="pt-2 text-xs text-gray-300">{result.detail}</div>}
              </div>
            </div>
          )}
          </div>

          <div className="space-y-6">
            <div className="bg-gray-800 rounded-2xl p-6">
              <h2 className="text-xl font-semibold mb-4">Receipt Timeline</h2>
              {receiptTimeline.length === 0 ? (
                <p className="text-sm text-gray-400">
                  Submit a protected swap to watch receipt state transitions here.
                </p>
              ) : (
                <div className="space-y-3">
                  {receiptTimeline.map((entry, index) => (
                    <div
                      key={`${entry.status}-${entry.signature || 'none'}-${entry.updatedAtMs || index}`}
                      className="rounded-lg border border-gray-700 bg-gray-900/50 p-3 text-sm"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-white">{entry.status}</span>
                        <span className="text-xs text-gray-400">
                          {formatAge(entry.updatedAtMs || entry.observedAtMs)}
                        </span>
                      </div>
                      <div className="mt-2 flex items-center justify-between text-xs text-gray-400">
                        <span>{entry.lane || 'no lane'}</span>
                        <span>{entry.executor || 'no executor'}</span>
                      </div>
                      {(entry.bundleStatus || entry.bundleId) && (
                        <div className="mt-2 flex items-center justify-between text-xs text-gray-400">
                          <span>{entry.bundleStatus || 'bundle pending'}</span>
                          <span className="font-mono">
                            {entry.bundleId ? `${entry.bundleId.slice(0, 14)}...` : 'no bundle'}
                          </span>
                        </div>
                      )}
                      {entry.signature && (
                        <div className="mt-2 font-mono text-xs text-gray-300">
                          sig {entry.signature.slice(0, 18)}...
                        </div>
                      )}
                      {entry.detail && (
                        <div className="mt-2 text-xs text-gray-300">{entry.detail}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-gray-800 rounded-2xl p-6">
              <h2 className="text-xl font-semibold mb-4">Recent Relay Receipts</h2>
              {recentReceipts.length === 0 ? (
                <p className="text-sm text-gray-400">
                  No receipts returned by the relay yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {recentReceipts.map((receipt) => (
                    <div
                      key={receipt.requestId}
                      className="rounded-lg border border-gray-700 bg-gray-900/50 p-3 text-sm"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs text-gray-200">
                          {receipt.requestId}
                        </span>
                        <span className="text-xs text-gray-400">
                          {formatAge(receipt.updatedAtMs)}
                        </span>
                      </div>
                      <div className="mt-2 flex items-center justify-between">
                        <span className="text-white">{receipt.status}</span>
                        <span className="text-xs text-gray-400">
                          {receipt.executionMode}
                        </span>
                      </div>
                      <div className="mt-2 flex items-center justify-between text-xs text-gray-400">
                        <span>{receipt.lane}</span>
                        <span>{receipt.executor}</span>
                      </div>
                      {(receipt.bundleStatus || receipt.bundleId) && (
                        <div className="mt-2 flex items-center justify-between text-xs text-gray-400">
                          <span>{receipt.bundleStatus || 'bundle pending'}</span>
                          <span className="font-mono">
                            {receipt.bundleId ? `${receipt.bundleId.slice(0, 14)}...` : 'no bundle'}
                          </span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="mt-12 grid grid-cols-3 gap-6 max-w-2xl mx-auto">
          <div className="bg-gray-800 rounded-xl p-6 text-center">
            <div className="text-3xl font-bold text-purple-400">$720M</div>
            <div className="text-gray-400 text-sm mt-1">Annual MEV on Solana</div>
          </div>
          <div className="bg-gray-800 rounded-xl p-6 text-center">
            <div className="text-3xl font-bold text-blue-400">2-5s</div>
            <div className="text-gray-400 text-sm mt-1">E2E Latency</div>
          </div>
          <div className="bg-gray-800 rounded-xl p-6 text-center">
            <div className="text-3xl font-bold text-green-400">98%</div>
            <div className="text-gray-400 text-sm mt-1">Protection Rate</div>
          </div>
        </div>

        <div className="mt-16">
          <h2 className="text-2xl font-bold text-center mb-8">How It Works</h2>
          <div className="grid grid-cols-4 gap-4">
            <div className="bg-gray-800 rounded-xl p-6 text-center">
              <div className="text-4xl mb-3">🔐</div>
              <h3 className="font-semibold mb-2">1. Sign</h3>
              <p className="text-gray-400 text-sm">Your wallet signs a private order intent.</p>
            </div>
            <div className="bg-gray-800 rounded-xl p-6 text-center">
              <div className="text-4xl mb-3">🧱</div>
              <h3 className="font-semibold mb-2">2. Build</h3>
              <p className="text-gray-400 text-sm">ZShield requests a Jupiter swap transaction.</p>
            </div>
            <div className="bg-gray-800 rounded-xl p-6 text-center">
              <div className="text-4xl mb-3">🚀</div>
              <h3 className="font-semibold mb-2">3. Relay</h3>
              <p className="text-gray-400 text-sm">The relay routes the signed envelope to a protected lane.</p>
            </div>
            <div className="bg-gray-800 rounded-xl p-6 text-center">
              <div className="text-4xl mb-3">🧾</div>
              <h3 className="font-semibold mb-2">4. Track</h3>
              <p className="text-gray-400 text-sm">Execution receipts are stored and updated over time.</p>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-gray-800 mt-16">
        <div className="max-w-4xl mx-auto px-4 py-8 text-center text-gray-400">
          <p>ZShield - Private Orderflow and MEV-Resistant Execution for Solana</p>
          <p className="mt-2 text-sm">
            Set `NEXT_PUBLIC_ZSHIELD_RELAY_URL` and `NEXT_PUBLIC_ZSHIELD_RPC_URL` before running against a live relay.
          </p>
        </div>
      </footer>
    </div>
  );
}
