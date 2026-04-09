import { useEffect, useMemo, useState } from 'react';
import { type RelayMetrics, type RelayStatus, ZShield } from '@zshield/sdk';
import { PublicKey } from '@solana/web3.js';

const DEFAULT_PROGRAM_ID = 'Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkgPjVwyb8i8N';
const DEFAULT_RPC_URL = 'https://api.mainnet-beta.solana.com';
const DEFAULT_RELAY_URL = 'http://127.0.0.1:8080';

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

function laneStatusLabel(enabled?: boolean): string {
  return enabled ? 'Configured' : 'Unavailable';
}

function computeSubmissionSuccessRate(metrics: RelayMetrics | null): number {
  if (!metrics || metrics.submitAttempts === 0) {
    return 0;
  }
  return metrics.submitAccepted / metrics.submitAttempts;
}

function computeBundleFinalizationRate(metrics: RelayMetrics | null): number | null {
  if (!metrics || metrics.bundleSubmitted === 0) {
    return null;
  }
  return metrics.bundleFinalized / metrics.bundleSubmitted;
}

function computeReconcileLagSeconds(metrics: RelayMetrics | null): number | null {
  if (!metrics?.lastReconcileAtMs) {
    return null;
  }
  return Math.max(0, Math.floor((Date.now() - metrics.lastReconcileAtMs) / 1000));
}

function ExecutionBenchmark({ metrics }: { metrics: RelayMetrics | null }) {
  const successRate = computeSubmissionSuccessRate(metrics);
  const bundleRate = computeBundleFinalizationRate(metrics);
  const reconcileLagSeconds = computeReconcileLagSeconds(metrics);
  const sloStatus =
    successRate >= 0.95 ? 'ok' : successRate >= 0.9 ? 'warning' : 'critical';
  const statusColor = {
    ok: 'text-emerald-300',
    warning: 'text-amber-300',
    critical: 'text-red-300',
  }[sloStatus];

  return (
    <section className="rounded-2xl border border-gray-800 bg-gray-900/60 p-6">
      <h2 className="text-xl font-semibold">Execution Quality</h2>
      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
          <div className="text-sm text-gray-400">Submission Success</div>
          <div className={`mt-2 text-3xl font-semibold ${statusColor}`}>
            {(successRate * 100).toFixed(1)}%
          </div>
          <div className="mt-2 text-xs text-gray-500">SLO: &ge; 95%</div>
        </div>
        <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
          <div className="text-sm text-gray-400">Bundle Finalization</div>
          <div className="mt-2 text-3xl font-semibold text-cyan-300">
            {bundleRate === null ? 'N/A' : `${(bundleRate * 100).toFixed(1)}%`}
          </div>
          <div className="mt-2 text-xs text-gray-500">SLO: &ge; 80%</div>
        </div>
        <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
          <div className="text-sm text-gray-400">Reconcile Lag</div>
          <div className="mt-2 text-3xl font-semibold text-white">
            {reconcileLagSeconds === null ? 'N/A' : `${reconcileLagSeconds}s`}
          </div>
          <div className="mt-2 text-xs text-gray-500">SLO: &le; 60s</div>
        </div>
        <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
          <div className="text-sm text-gray-400">SLO Status</div>
          <div className={`mt-2 text-3xl font-semibold uppercase ${statusColor}`}>
            {sloStatus}
          </div>
          <div className="mt-2 text-xs text-gray-500">Derived from live relay metrics</div>
        </div>
      </div>
    </section>
  );
}

export default function StatusPage() {
  const [relayStatus, setRelayStatus] = useState<RelayStatus | null>(null);
  const [relayMetrics, setRelayMetrics] = useState<RelayMetrics | null>(null);
  const [checkedAtMs, setCheckedAtMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const client = useMemo(
    () =>
      new ZShield({
        rpcUrl: process.env.NEXT_PUBLIC_ZSHIELD_RPC_URL || DEFAULT_RPC_URL,
        relayUrl: process.env.NEXT_PUBLIC_ZSHIELD_RELAY_URL || DEFAULT_RELAY_URL,
        programId: new PublicKey(process.env.NEXT_PUBLIC_ZSHIELD_PROGRAM_ID || DEFAULT_PROGRAM_ID),
        relayAuthToken: process.env.NEXT_PUBLIC_ZSHIELD_RELAY_AUTH_TOKEN,
      }),
    []
  );

  useEffect(() => {
    let active = true;

    const refresh = async () => {
      try {
        const [status, metrics] = await Promise.all([
          client.getRelayStatus(),
          client.getRelayMetrics(),
        ]);

        if (!active) {
          return;
        }

        setRelayStatus(status);
        setRelayMetrics(metrics);
        setCheckedAtMs(Date.now());
        setError(null);
      } catch (err) {
        if (!active) {
          return;
        }

        setError(err instanceof Error ? err.message : 'Relay status request failed');
        setCheckedAtMs(Date.now());
      }
    };

    refresh().catch(() => undefined);
    const interval = window.setInterval(() => {
      refresh().catch(() => undefined);
    }, 15000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [client]);

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <main className="mx-auto max-w-6xl px-4 py-10">
        <div className="flex flex-col gap-4 border-b border-gray-800 pb-6 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.2em] text-cyan-400">Relay Status</p>
            <h1 className="mt-2 text-4xl font-semibold">ZShield Operator Surface</h1>
            <p className="mt-3 max-w-2xl text-sm text-gray-400">
              Public health view for the current showcase relay. This page reads the same relay
              status and metrics APIs used by the demo frontend.
            </p>
          </div>
          <div className="rounded-2xl border border-gray-800 bg-gray-900/60 px-4 py-3 text-sm text-gray-300">
            <div>Relay: {process.env.NEXT_PUBLIC_ZSHIELD_RELAY_URL || DEFAULT_RELAY_URL}</div>
            <div>Region: {relayStatus?.region || 'unknown'}</div>
            <div>Last check: {checkedAtMs ? formatAge(checkedAtMs) : 'never'}</div>
          </div>
        </div>

        {error && (
          <div className="mt-6 rounded-2xl border border-red-800 bg-red-950/40 p-4 text-sm text-red-200">
            {error}
          </div>
        )}

        <div className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-gray-800 bg-gray-900/60 p-5">
            <div className="text-sm text-gray-400">Relay Health</div>
            <div className={`mt-2 text-2xl font-semibold ${relayStatus?.healthy ? 'text-emerald-300' : 'text-red-300'}`}>
              {relayStatus?.paused ? 'Paused' : relayStatus?.healthy ? 'Healthy' : 'Degraded'}
            </div>
            <div className="mt-2 text-sm text-gray-500">
              Mode: {relayStatus?.executionMode || 'unknown'}
            </div>
            <div className="mt-1 text-sm text-gray-500">
              Admin: {relayStatus?.adminConfigured ? 'configured' : 'not configured'}
            </div>
          </div>

          <div className="rounded-2xl border border-gray-800 bg-gray-900/60 p-5">
            <div className="text-sm text-gray-400">Pending Receipts</div>
            <div className="mt-2 text-2xl font-semibold text-white">
              {relayMetrics?.pendingReceiptCount ?? 'n/a'}
            </div>
            <div className="mt-2 text-sm text-gray-500">
              Total receipts: {relayMetrics?.receiptCount ?? 'n/a'}
            </div>
          </div>

          <div className="rounded-2xl border border-gray-800 bg-gray-900/60 p-5">
            <div className="text-sm text-gray-400">Receipt Persistence</div>
            <div className="mt-2 text-2xl font-semibold text-white">
              {relayStatus?.receiptStore?.persistenceEnabled ? 'Enabled' : 'Memory'}
            </div>
            <div className="mt-2 text-sm text-gray-500">
              Snapshot {relayStatus?.receiptStore?.dirty ? 'dirty' : 'flushed'}
            </div>
          </div>

          <div className="rounded-2xl border border-gray-800 bg-gray-900/60 p-5">
            <div className="text-sm text-gray-400">Last Flush</div>
            <div className="mt-2 text-2xl font-semibold text-white">
              {formatAge(relayStatus?.receiptStore?.lastFlushMs)}
            </div>
            <div className="mt-2 text-sm text-gray-500">
              Submitted traffic: {relayMetrics?.submitAttempts ?? 0}
            </div>
          </div>
        </div>

        <div className="mt-8">
          <ExecutionBenchmark metrics={relayMetrics} />
        </div>

        <div className="mt-8 grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
          <section className="rounded-2xl border border-gray-800 bg-gray-900/60 p-6">
            <h2 className="text-xl font-semibold">Traffic Snapshot</h2>
            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                <div className="text-sm text-gray-400">Accepted</div>
                <div className="mt-2 text-3xl font-semibold text-emerald-300">
                  {relayMetrics?.submitAccepted ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                <div className="text-sm text-gray-400">Failed</div>
                <div className="mt-2 text-3xl font-semibold text-red-300">
                  {relayMetrics?.submitFailed ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                <div className="text-sm text-gray-400">Rejected</div>
                <div className="mt-2 text-3xl font-semibold text-amber-300">
                  {relayMetrics?.submitRejected ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                <div className="text-sm text-gray-400">Rate Limited</div>
                <div className="mt-2 text-3xl font-semibold text-orange-300">
                  {relayMetrics?.submitRateLimited ?? 0}
                </div>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-gray-800 bg-gray-900/60 p-6">
            <h2 className="text-xl font-semibold">Surface Coverage</h2>
            <div className="mt-5 space-y-3 text-sm text-gray-300">
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                `/health`, `/status`, `/metrics`, `/metrics/prometheus`
              </div>
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                Signed-intent admission with auth and rate limits
              </div>
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                Jito, native-TPU, validator-RPC, private-lane, and public-RPC execution adapters
              </div>
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                Durable receipt snapshots with recent-receipt operator visibility
              </div>
            </div>
          </section>
        </div>

        <section className="mt-8 rounded-2xl border border-gray-800 bg-gray-900/60 p-6">
          <h2 className="text-xl font-semibold">Execution Lanes</h2>
          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {[
              { label: 'Jito', enabled: relayStatus?.jitoConfigured },
              { label: 'Native TPU', enabled: relayStatus?.tpuConfigured },
              { label: 'Validator RPC', enabled: relayStatus?.validatorRpcConfigured },
              { label: 'Private Lane', enabled: relayStatus?.privateLaneConfigured },
            ].map(({ label, enabled }) => (
              <div
                key={label}
                className="rounded-xl border border-gray-800 bg-gray-950/60 p-4"
              >
                <div className="text-sm text-gray-400">{label}</div>
                <div
                  className={`mt-2 text-2xl font-semibold ${
                    enabled ? 'text-emerald-300' : 'text-gray-500'
                  }`}
                >
                  {laneStatusLabel(Boolean(enabled))}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-8 grid gap-6 xl:grid-cols-2">
          <div className="rounded-2xl border border-gray-800 bg-gray-900/60 p-6">
            <h2 className="text-xl font-semibold">Receipt Pipeline</h2>
            <div className="mt-5 grid gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                <div className="text-sm text-gray-400">Confirmed</div>
                <div className="mt-2 text-3xl font-semibold text-cyan-300">
                  {relayMetrics?.receiptConfirmed ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                <div className="text-sm text-gray-400">Finalized</div>
                <div className="mt-2 text-3xl font-semibold text-emerald-300">
                  {relayMetrics?.receiptFinalized ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                <div className="text-sm text-gray-400">Failed</div>
                <div className="mt-2 text-3xl font-semibold text-red-300">
                  {relayMetrics?.receiptFailed ?? 0}
                </div>
              </div>
            </div>
            <div className="mt-4 rounded-xl border border-gray-800 bg-gray-950/60 p-4 text-sm text-gray-400">
              Last reconcile: {formatAge(relayMetrics?.lastReconcileAtMs)}
            </div>
          </div>

          <div className="rounded-2xl border border-gray-800 bg-gray-900/60 p-6">
            <h2 className="text-xl font-semibold">Bundle Pipeline</h2>
            <div className="mt-5 grid gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                <div className="text-sm text-gray-400">Submitted</div>
                <div className="mt-2 text-3xl font-semibold text-blue-300">
                  {relayMetrics?.bundleSubmitted ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                <div className="text-sm text-gray-400">Finalized</div>
                <div className="mt-2 text-3xl font-semibold text-emerald-300">
                  {relayMetrics?.bundleFinalized ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4">
                <div className="text-sm text-gray-400">Failed</div>
                <div className="mt-2 text-3xl font-semibold text-red-300">
                  {relayMetrics?.bundleFailed ?? 0}
                </div>
              </div>
            </div>
            <div className="mt-4 rounded-xl border border-gray-800 bg-gray-950/60 p-4 text-sm text-gray-400">
              Current leader: {relayStatus?.currentLeader || 'unknown'}
              {relayStatus?.nextLeaders?.length
                ? ` • Next: ${relayStatus.nextLeaders.slice(0, 2).join(', ')}`
                : ''}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
