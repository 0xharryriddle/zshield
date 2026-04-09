mod execution;
mod receipts;
mod region;
mod replay;

use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use anyhow::Result;
use axum::{
    extract::{Path, State},
    http::{HeaderMap, HeaderValue, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use clap::Parser;
use execution::{
    ExecutionMode, ExecutionReceipt, ExecutionRequest, ExecutionRouter, FailureReason,
};
use log::{error, info, warn};
use receipts::{ReceiptRetention, ReceiptStore, ReceiptStoreStatus};
use region::get_region_label;
use replay::{ReplayError, ReplayGuard};
use serde::{Deserialize, Serialize};
use solana_client::rpc_client::RpcClient;
use solana_sdk::{
    commitment_config::CommitmentConfig,
    hash, keccak,
    pubkey::Pubkey,
    signature::{read_keypair_file, Keypair, Signature, Signer},
};
use std::{
    collections::HashMap,
    str::FromStr,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, RwLock as StdRwLock,
    },
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{net::TcpListener, sync::RwLock};

/// ZShield Private Relay
///
/// Accepts signed private order intents and routes them onto
/// Solana execution lanes without exposing them to the public path.
#[derive(Parser, Debug)]
#[command(author, version, about, long_about = None)]
struct Args {
    /// Solana RPC URL
    #[arg(short, long, default_value = "https://api.mainnet-beta.solana.com")]
    rpc_url: String,

    /// Relay bind address
    #[arg(short, long, default_value = "0.0.0.0:8080")]
    bind: String,

    /// Path to relay keypair
    #[arg(short, long, default_value = "~/.zshield/relay-keypair.json")]
    keypair: String,

    /// Optional bearer token required for submit requests
    #[arg(long, env = "ZSHIELD_RELAY_AUTH_TOKEN")]
    auth_token: Option<String>,

    /// Optional bearer token required for admin pause/resume operations
    #[arg(long, env = "ZSHIELD_RELAY_ADMIN_TOKEN")]
    admin_token: Option<String>,

    /// Optional shared secret used to decrypt managed-beta payloads
    #[arg(long, env = "ZSHIELD_RELAY_SHARED_SECRET")]
    shared_secret: Option<String>,

    /// Execution mode used after relay admission
    #[arg(
        long,
        env = "ZSHIELD_RELAY_EXECUTION_MODE",
        value_enum,
        default_value = "auto"
    )]
    execution_mode: ExecutionMode,

    /// Optional Jito block-engine transactions endpoint
    #[arg(
        long,
        env = "ZSHIELD_RELAY_JITO_URL",
        default_value = "https://mainnet.block-engine.jito.wtf/api/v1/transactions"
    )]
    jito_url: String,

    /// Whether to force bundle-only Jito submissions
    #[arg(long, env = "ZSHIELD_RELAY_JITO_BUNDLE_ONLY", default_value_t = false)]
    jito_bundle_only: bool,

    /// Optional websocket URL used by the native TPU client; defaults to a value derived from `rpc_url`
    #[arg(long, env = "ZSHIELD_RELAY_TPU_WEBSOCKET_URL")]
    tpu_websocket_url: Option<String>,

    /// Optional validator/private-lane submission endpoint used by `tpu` mode
    #[arg(long, env = "ZSHIELD_RELAY_PRIVATE_LANE_URL")]
    private_lane_url: Option<String>,

    /// Optional auth token forwarded to the validator/private-lane endpoint
    #[arg(long, env = "ZSHIELD_RELAY_PRIVATE_LANE_AUTH_TOKEN")]
    private_lane_auth_token: Option<String>,

    /// Optional comma-delimited validator RPC URLs used before the private-lane bridge in `tpu` and `auto` modes
    #[arg(long, env = "ZSHIELD_RELAY_VALIDATOR_RPC_URLS", value_delimiter = ',')]
    validator_rpc_urls: Vec<String>,

    /// Optional bearer token forwarded to validator RPC endpoints
    #[arg(long, env = "ZSHIELD_RELAY_VALIDATOR_RPC_AUTH_TOKEN")]
    validator_rpc_auth_token: Option<String>,

    /// Interval for background receipt reconciliation
    #[arg(
        long,
        env = "ZSHIELD_RELAY_RECEIPT_POLL_INTERVAL_MS",
        default_value_t = 2000
    )]
    receipt_poll_interval_ms: u64,

    /// Age after which a submitted receipt becomes eligible for fallback retry
    #[arg(
        long,
        env = "ZSHIELD_RELAY_SUBMISSION_RETRY_AFTER_MS",
        default_value_t = 8000
    )]
    submission_retry_after_ms: u64,

    /// Maximum submission attempts including the initial attempt
    #[arg(
        long,
        env = "ZSHIELD_RELAY_SUBMISSION_MAX_ATTEMPTS",
        default_value_t = 3
    )]
    submission_max_attempts: u32,

    /// Interval for background receipt snapshot flushes
    #[arg(
        long,
        env = "ZSHIELD_RELAY_RECEIPT_FLUSH_INTERVAL_MS",
        default_value_t = 1000
    )]
    receipt_flush_interval_ms: u64,

    /// Path to the on-disk receipt store snapshot
    #[arg(
        long,
        env = "ZSHIELD_RELAY_RECEIPT_STORE_PATH",
        default_value = "~/.zshield/receipts.json"
    )]
    receipt_store_path: String,

    /// Maximum number of receipts to retain on disk
    #[arg(long, env = "ZSHIELD_RELAY_RECEIPT_MAX_COUNT", default_value_t = 10000)]
    receipt_max_count: usize,

    /// Maximum receipt age to retain on disk, in seconds
    #[arg(
        long,
        env = "ZSHIELD_RELAY_RECEIPT_MAX_AGE_SECONDS",
        default_value_t = 604800
    )]
    receipt_max_age_seconds: u64,

    /// Fixed-window rate-limit size in milliseconds
    #[arg(
        long,
        env = "ZSHIELD_RELAY_RATE_LIMIT_WINDOW_MS",
        default_value_t = 1000
    )]
    rate_limit_window_ms: u64,

    /// Maximum submit requests per rate-limit window and identity
    #[arg(
        long,
        env = "ZSHIELD_RELAY_RATE_LIMIT_MAX_REQUESTS",
        default_value_t = 10
    )]
    rate_limit_max_requests: u64,

    /// Region label surfaced in status and metrics for multi-region operations
    #[arg(long, env = "ZSHIELD_REGION", default_value = "unknown")]
    region: String,

    /// Replay nonce TTL in seconds
    #[arg(long, env = "ZSHIELD_RELAY_REPLAY_TTL_SECS", default_value_t = 900)]
    replay_ttl_secs: u64,

    /// Log level
    #[arg(short, long, default_value = "info")]
    log_level: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelayConfig {
    pub rpc_url: String,
    pub bind_address: String,
    pub max_concurrent_requests: usize,
    pub request_timeout_ms: u64,
    pub auth_token: Option<String>,
    pub admin_token: Option<String>,
    pub shared_secret: Option<String>,
    pub execution_mode: ExecutionMode,
    pub jito_url: Option<String>,
    pub jito_bundle_only: bool,
    pub tpu_websocket_url: Option<String>,
    pub private_lane_url: Option<String>,
    pub private_lane_auth_token: Option<String>,
    pub validator_rpc_urls: Vec<String>,
    pub validator_rpc_auth_token: Option<String>,
    pub receipt_poll_interval_ms: u64,
    pub submission_retry_after_ms: u64,
    pub submission_max_attempts: u32,
    pub receipt_flush_interval_ms: u64,
    pub receipt_store_path: String,
    pub receipt_retention: ReceiptRetention,
    pub rate_limit_window_ms: u64,
    pub rate_limit_max_requests: u64,
    pub region: String,
    pub replay_ttl_secs: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelayMetricsResponse {
    pub submit_attempts: u64,
    pub submit_accepted: u64,
    pub submit_rejected: u64,
    pub submit_rate_limited: u64,
    pub submit_failed: u64,
    pub receipt_confirmed: u64,
    pub receipt_finalized: u64,
    pub receipt_failed: u64,
    pub bundle_submitted: u64,
    pub bundle_finalized: u64,
    pub bundle_failed: u64,
    pub last_reconcile_at_ms: Option<u64>,
    pub receipt_count: usize,
    pub pending_receipt_count: usize,
    pub last_submit_at_ms: Option<u64>,
}

#[derive(Default)]
pub struct RelayMetrics {
    submit_attempts: AtomicU64,
    submit_accepted: AtomicU64,
    submit_rejected: AtomicU64,
    submit_rate_limited: AtomicU64,
    submit_failed: AtomicU64,
    receipt_confirmed: AtomicU64,
    receipt_finalized: AtomicU64,
    receipt_failed: AtomicU64,
    bundle_submitted: AtomicU64,
    bundle_finalized: AtomicU64,
    bundle_failed: AtomicU64,
    last_submit_at_ms: AtomicU64,
    last_reconcile_at_ms: AtomicU64,
}

impl RelayMetrics {
    pub fn record_submit_attempt(&self) {
        self.submit_attempts.fetch_add(1, Ordering::Relaxed);
        self.last_submit_at_ms
            .store(current_time_ms_u64(), Ordering::Relaxed);
    }

    pub fn record_submit_accepted(&self) {
        self.submit_accepted.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_submit_rejected(&self) {
        self.submit_rejected.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_submit_rate_limited(&self) {
        self.submit_rate_limited.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_submit_failed(&self) {
        self.submit_failed.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_bundle_submitted(&self) {
        self.bundle_submitted.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_receipt_status(&self, status: &str) {
        match status {
            "confirmed" => {
                self.receipt_confirmed.fetch_add(1, Ordering::Relaxed);
            }
            "finalized" => {
                self.receipt_finalized.fetch_add(1, Ordering::Relaxed);
            }
            "failed" => {
                self.receipt_failed.fetch_add(1, Ordering::Relaxed);
            }
            _ => {}
        }
    }

    pub fn record_bundle_status(&self, status: &str) {
        match status {
            "finalized" => {
                self.bundle_finalized.fetch_add(1, Ordering::Relaxed);
            }
            "failed" => {
                self.bundle_failed.fetch_add(1, Ordering::Relaxed);
            }
            _ => {}
        }
    }

    pub fn record_reconcile_tick(&self) {
        self.last_reconcile_at_ms
            .store(current_time_ms_u64(), Ordering::Relaxed);
    }

    pub fn snapshot(
        &self,
        receipt_count: usize,
        pending_receipt_count: usize,
    ) -> RelayMetricsResponse {
        RelayMetricsResponse {
            submit_attempts: self.submit_attempts.load(Ordering::Relaxed),
            submit_accepted: self.submit_accepted.load(Ordering::Relaxed),
            submit_rejected: self.submit_rejected.load(Ordering::Relaxed),
            submit_rate_limited: self.submit_rate_limited.load(Ordering::Relaxed),
            submit_failed: self.submit_failed.load(Ordering::Relaxed),
            receipt_confirmed: self.receipt_confirmed.load(Ordering::Relaxed),
            receipt_finalized: self.receipt_finalized.load(Ordering::Relaxed),
            receipt_failed: self.receipt_failed.load(Ordering::Relaxed),
            bundle_submitted: self.bundle_submitted.load(Ordering::Relaxed),
            bundle_finalized: self.bundle_finalized.load(Ordering::Relaxed),
            bundle_failed: self.bundle_failed.load(Ordering::Relaxed),
            last_reconcile_at_ms: match self.last_reconcile_at_ms.load(Ordering::Relaxed) {
                0 => None,
                value => Some(value),
            },
            receipt_count,
            pending_receipt_count,
            last_submit_at_ms: match self.last_submit_at_ms.load(Ordering::Relaxed) {
                0 => None,
                value => Some(value),
            },
        }
    }
}

#[derive(Clone)]
pub struct RateLimiter {
    window_ms: u64,
    max_requests: u64,
    buckets: Arc<RwLock<HashMap<String, RateLimitBucket>>>,
}

#[derive(Debug, Clone, Copy)]
struct RateLimitBucket {
    window_started_at_ms: u64,
    count: u64,
}

impl RateLimiter {
    pub fn new(window_ms: u64, max_requests: u64) -> Self {
        Self {
            window_ms,
            max_requests,
            buckets: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub async fn allow(&self, key: &str) -> bool {
        let now = current_time_ms_u64();
        let mut buckets = self.buckets.write().await;
        buckets
            .retain(|_, bucket| now.saturating_sub(bucket.window_started_at_ms) <= self.window_ms);

        let bucket = buckets.entry(key.to_string()).or_insert(RateLimitBucket {
            window_started_at_ms: now,
            count: 0,
        });

        if now.saturating_sub(bucket.window_started_at_ms) > self.window_ms {
            bucket.window_started_at_ms = now;
            bucket.count = 0;
        }

        if bucket.count >= self.max_requests {
            return false;
        }

        bucket.count += 1;
        true
    }
}

pub struct LeaderTracker {
    rpc_client: Arc<RpcClient>,
    current_leader: RwLock<Option<Pubkey>>,
    leader_schedule: RwLock<Vec<Pubkey>>,
}

impl LeaderTracker {
    pub fn new(rpc_url: &str) -> Self {
        let rpc_client = Arc::new(RpcClient::new_with_commitment(
            rpc_url.to_string(),
            CommitmentConfig::confirmed(),
        ));

        Self {
            rpc_client,
            current_leader: RwLock::new(None),
            leader_schedule: RwLock::new(Vec::new()),
        }
    }

    pub async fn update_schedule(&self) -> Result<()> {
        let current_slot = self.rpc_client.get_slot()?;
        let schedule = self.rpc_client.get_leader_schedule(None)?;

        if let Some(schedule) = schedule {
            let mut leaders = self.leader_schedule.write().await;
            leaders.clear();

            for (leader_str, slots) in schedule {
                if let Ok(leader) = leader_str.parse::<Pubkey>() {
                    for _ in slots {
                        leaders.push(leader);
                    }
                }
            }

            if !leaders.is_empty() {
                let leader_index = (current_slot as usize) % leaders.len();
                let leader = leaders[leader_index];
                *self.current_leader.write().await = Some(leader);
            }

            info!("Updated leader schedule: {} slots", leaders.len());
        }

        Ok(())
    }

    pub async fn get_current_leader(&self) -> Result<Option<Pubkey>> {
        if let Some(leader) = *self.current_leader.read().await {
            return Ok(Some(leader));
        }

        let slot = self.rpc_client.get_slot()?;
        let leaders = self.leader_schedule.read().await;

        if leaders.is_empty() {
            return Ok(None);
        }

        let leader_index = (slot as usize) % leaders.len();
        Ok(Some(leaders[leader_index]))
    }

    pub async fn get_next_leaders(&self, count: usize) -> Result<Vec<Pubkey>> {
        let slot = self.rpc_client.get_slot()?;
        let leaders = self.leader_schedule.read().await;

        if leaders.is_empty() {
            return Ok(Vec::new());
        }

        let mut result = Vec::new();
        for i in 0..count {
            let leader_index = ((slot + i as u64) as usize) % leaders.len();
            result.push(leaders[leader_index]);
        }

        Ok(result)
    }
}

pub struct PrivateRelay {
    config: RelayConfig,
    leader_tracker: Arc<LeaderTracker>,
    relay_node_id: Arc<StdRwLock<String>>,
    started_at: Instant,
}

impl PrivateRelay {
    pub fn new(config: RelayConfig, keypair: Keypair) -> Self {
        Self {
            leader_tracker: Arc::new(LeaderTracker::new(&config.rpc_url)),
            config,
            relay_node_id: Arc::new(StdRwLock::new(keypair.pubkey().to_string())),
            started_at: Instant::now(),
        }
    }

    pub fn relay_node_id(&self) -> String {
        self.relay_node_id
            .read()
            .map(|value| value.clone())
            .unwrap_or_else(|_| "unknown".to_string())
    }

    pub fn relay_node_id_handle(&self) -> Arc<StdRwLock<String>> {
        Arc::clone(&self.relay_node_id)
    }

    pub fn uptime_seconds(&self) -> u64 {
        self.started_at.elapsed().as_secs()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelaySubmitRequest {
    pub protocol_domain: Option<String>,
    pub intent_hash: Option<String>,
    pub user_public_key: Option<String>,
    pub signature: Option<String>,
    pub signature_scheme: Option<String>,
    pub encryption_scheme: Option<String>,
    pub payload_encoding: Option<String>,
    pub ciphertext: Option<String>,
    pub encryption_iv: Option<String>,
    pub encryption_tag: Option<String>,
    pub nonce: Option<String>,
    pub route_hash: Option<String>,
    pub expiry_slot: Option<u64>,
    pub venue: Option<String>,
    pub relay_auth_token: Option<String>,
    pub encrypted_tx: Option<String>,
    pub commitment_hash: Option<String>,
    pub priority_fee: Option<u64>,
    pub execution_transaction: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelaySubmitResponse {
    pub success: bool,
    pub request_id: Option<String>,
    pub signature: Option<String>,
    pub bundle_id: Option<String>,
    pub bundle_status: Option<String>,
    pub status: Option<String>,
    pub relay_node: Option<String>,
    pub lane: Option<String>,
    pub leader: Option<String>,
    pub execution_mode: Option<String>,
    pub executor: Option<String>,
    pub detail: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelayStatusResponse {
    pub healthy: bool,
    pub region: String,
    pub paused: bool,
    pub admin_configured: bool,
    pub current_leader: Option<String>,
    pub next_leaders: Vec<String>,
    pub uptime_seconds: u64,
    pub submitted_count: usize,
    pub auth_required: bool,
    pub supported_venues: Vec<String>,
    pub execution_mode: String,
    pub supported_execution_modes: Vec<String>,
    pub jito_configured: bool,
    pub tpu_configured: bool,
    pub validator_rpc_configured: bool,
    pub private_lane_configured: bool,
    pub receipt_store: ReceiptStoreStatus,
}

#[derive(Debug, Clone, Serialize)]
pub struct HealthResponse {
    pub ok: bool,
    pub relay_node: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelayPayloadEnvelope {
    pub intent: RelayIntentPayload,
    pub quote: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayIntentPayload {
    pub domain: String,
    pub version: u64,
    pub venue: String,
    pub user_public_key: String,
    pub input_mint: String,
    pub output_mint: String,
    pub max_input_amount: String,
    pub min_output_amount: String,
    pub slippage_bps: u64,
    pub expiry_slot: u64,
    pub quote_timestamp: u64,
    pub route_hash: String,
    pub nonce: String,
}

#[derive(Clone)]
pub struct AppState {
    relay: Arc<PrivateRelay>,
    execution_router: Arc<ExecutionRouter>,
    receipts: ReceiptStore,
    metrics: Arc<RelayMetrics>,
    rate_limiter: RateLimiter,
    replay_guard: ReplayGuard,
    is_paused: Arc<AtomicBool>,
}

#[tokio::main]
async fn main() -> Result<()> {
    let args = Args::parse();

    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or(&args.log_level))
        .init();

    info!("ZShield Private Relay starting");
    info!("RPC URL: {}", args.rpc_url);
    info!("Bind address: {}", args.bind);

    let keypair_path = expand_keypair_path(&args.keypair);
    let keypair = read_keypair_file(&keypair_path)
        .map_err(|err| anyhow::anyhow!("failed to read relay keypair: {err}"))?;
    info!("Loaded relay keypair: {}", keypair.pubkey());
    let receipt_store_path = shellexpand::tilde(&args.receipt_store_path).to_string();

    let config = RelayConfig {
        rpc_url: args.rpc_url,
        bind_address: args.bind,
        max_concurrent_requests: 100,
        request_timeout_ms: 5000,
        auth_token: args.auth_token,
        admin_token: args.admin_token,
        shared_secret: args.shared_secret,
        execution_mode: args.execution_mode,
        jito_url: Some(args.jito_url),
        jito_bundle_only: args.jito_bundle_only,
        tpu_websocket_url: args.tpu_websocket_url,
        private_lane_url: args.private_lane_url,
        private_lane_auth_token: args.private_lane_auth_token,
        validator_rpc_urls: args.validator_rpc_urls,
        validator_rpc_auth_token: args.validator_rpc_auth_token,
        receipt_poll_interval_ms: args.receipt_poll_interval_ms,
        submission_retry_after_ms: args.submission_retry_after_ms,
        submission_max_attempts: args.submission_max_attempts,
        receipt_flush_interval_ms: args.receipt_flush_interval_ms,
        receipt_store_path,
        receipt_retention: ReceiptRetention {
            max_count: args.receipt_max_count,
            max_age_ms: Some(args.receipt_max_age_seconds.saturating_mul(1000)),
        },
        rate_limit_window_ms: args.rate_limit_window_ms,
        rate_limit_max_requests: args.rate_limit_max_requests,
        region: if args.region == "unknown" {
            get_region_label()
        } else {
            args.region
        },
        replay_ttl_secs: args.replay_ttl_secs,
    };

    let relay = Arc::new(PrivateRelay::new(config, keypair));
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};

        let keypair_path_clone = keypair_path.clone();
        let relay_node_id = relay.relay_node_id_handle();
        tokio::spawn(async move {
            let Ok(mut sighup) = signal(SignalKind::hangup()) else {
                warn!("failed to install SIGHUP handler for relay key rotation");
                return;
            };

            loop {
                sighup.recv().await;
                match read_keypair_file(&keypair_path_clone) {
                    Ok(new_keypair) => {
                        let updated = new_keypair.pubkey().to_string();
                        if let Ok(mut relay_node) = relay_node_id.write() {
                            *relay_node = updated.clone();
                        }
                        info!("relay keypair hot-reloaded from {}", keypair_path_clone);
                        info!("updated relay node identity to {}", updated);
                    }
                    Err(err) => warn!("SIGHUP keypair reload failed: {}", err),
                }
            }
        });
    }
    let tracker = relay.leader_tracker.clone();
    let execution_router = Arc::new(ExecutionRouter::new(
        relay.config.execution_mode,
        &relay.config.rpc_url,
        relay.config.jito_url.clone(),
        relay.config.jito_bundle_only,
        relay.config.tpu_websocket_url.clone(),
        relay.config.validator_rpc_urls.clone(),
        relay.config.validator_rpc_auth_token.clone(),
        relay.config.private_lane_url.clone(),
        relay.config.private_lane_auth_token.clone(),
    ));

    tokio::spawn(async move {
        loop {
            if let Err(err) = tracker.update_schedule().await {
                error!("Failed to update leader schedule: {}", err);
            }
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        }
    });

    let receipts = ReceiptStore::new_persistent(
        relay.config.receipt_store_path.clone(),
        relay.config.receipt_retention,
    )
    .await?;

    let state = AppState {
        relay: relay.clone(),
        execution_router,
        receipts: receipts.clone(),
        metrics: Arc::new(RelayMetrics::default()),
        rate_limiter: RateLimiter::new(
            relay.config.rate_limit_window_ms,
            relay.config.rate_limit_max_requests,
        ),
        replay_guard: ReplayGuard::new(relay.config.replay_ttl_secs),
        is_paused: Arc::new(AtomicBool::new(false)),
    };
    let receipts = state.receipts.clone();
    let execution_router = state.execution_router.clone();
    let metrics = state.metrics.clone();
    let rpc_client = Arc::new(RpcClient::new_with_commitment(
        relay.config.rpc_url.clone(),
        CommitmentConfig::confirmed(),
    ));
    let receipt_poll_interval_ms = relay.config.receipt_poll_interval_ms;
    let submission_retry_after_ms = relay.config.submission_retry_after_ms;
    let submission_max_attempts = relay.config.submission_max_attempts;
    let flush_receipts = state.receipts.clone();
    let receipt_flush_interval_ms = relay.config.receipt_flush_interval_ms;

    tokio::spawn(async move {
        loop {
            if let Err(err) = reconcile_receipts(
                &receipts,
                &rpc_client,
                &execution_router,
                &metrics,
                submission_retry_after_ms,
                submission_max_attempts,
            )
            .await
            {
                error!("Failed to reconcile receipts: {}", err);
            }
            tokio::time::sleep(std::time::Duration::from_millis(receipt_poll_interval_ms)).await;
        }
    });

    tokio::spawn(async move {
        loop {
            if let Err(err) = flush_receipts.flush_if_dirty().await {
                error!("Failed to flush receipt store: {}", err);
            }
            tokio::time::sleep(std::time::Duration::from_millis(receipt_flush_interval_ms)).await;
        }
    });

    let shutdown_receipts = state.receipts.clone();
    let app = Router::new()
        .route("/health", get(health_handler))
        .route("/status", get(status_handler))
        .route("/metrics", get(metrics_handler))
        .route("/metrics/prometheus", get(prometheus_metrics_handler))
        .route("/submit", post(submit_handler))
        .route("/admin/pause", post(pause_handler))
        .route("/admin/resume", post(resume_handler))
        .route("/receipt/:request_id", get(receipt_handler))
        .route("/receipts", get(receipts_handler))
        .with_state(state.clone());

    let listener = TcpListener::bind(&relay.config.bind_address).await?;
    info!("Relay server started on {}", relay.config.bind_address);
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal(shutdown_receipts))
        .await?;

    Ok(())
}

async fn health_handler(State(state): State<AppState>) -> Json<HealthResponse> {
    Json(HealthResponse {
        ok: !state.is_paused.load(Ordering::Relaxed),
        relay_node: state.relay.relay_node_id(),
    })
}

async fn metrics_handler(State(state): State<AppState>) -> Json<RelayMetricsResponse> {
    let receipt_count = state.receipts.count().await;
    let pending_receipt_count = state.receipts.list_pending().await.len();
    Json(state.metrics.snapshot(receipt_count, pending_receipt_count))
}

async fn prometheus_metrics_handler(State(state): State<AppState>) -> impl IntoResponse {
    let receipt_count = state.receipts.count().await;
    let pending_receipt_count = state.receipts.list_pending().await.len();
    let snapshot = state.metrics.snapshot(receipt_count, pending_receipt_count);
    let body = format!(
        concat!(
            "# TYPE zshield_submit_attempts_total counter\n",
            "zshield_submit_attempts_total {}\n",
            "# TYPE zshield_submit_accepted_total counter\n",
            "zshield_submit_accepted_total {}\n",
            "# TYPE zshield_submit_rejected_total counter\n",
            "zshield_submit_rejected_total {}\n",
            "# TYPE zshield_submit_rate_limited_total counter\n",
            "zshield_submit_rate_limited_total {}\n",
            "# TYPE zshield_submit_failed_total counter\n",
            "zshield_submit_failed_total {}\n",
            "# TYPE zshield_receipt_confirmed_total counter\n",
            "zshield_receipt_confirmed_total {}\n",
            "# TYPE zshield_receipt_finalized_total counter\n",
            "zshield_receipt_finalized_total {}\n",
            "# TYPE zshield_receipt_failed_total counter\n",
            "zshield_receipt_failed_total {}\n",
            "# TYPE zshield_bundle_submitted_total counter\n",
            "zshield_bundle_submitted_total {}\n",
            "# TYPE zshield_bundle_finalized_total counter\n",
            "zshield_bundle_finalized_total {}\n",
            "# TYPE zshield_bundle_failed_total counter\n",
            "zshield_bundle_failed_total {}\n",
            "# TYPE zshield_receipt_count gauge\n",
            "zshield_receipt_count {}\n",
            "# TYPE zshield_pending_receipt_count gauge\n",
            "zshield_pending_receipt_count {}\n",
            "# TYPE zshield_last_submit_at_ms gauge\n",
            "zshield_last_submit_at_ms {}\n",
            "# TYPE zshield_last_reconcile_at_ms gauge\n",
            "zshield_last_reconcile_at_ms {}\n",
        ),
        snapshot.submit_attempts,
        snapshot.submit_accepted,
        snapshot.submit_rejected,
        snapshot.submit_rate_limited,
        snapshot.submit_failed,
        snapshot.receipt_confirmed,
        snapshot.receipt_finalized,
        snapshot.receipt_failed,
        snapshot.bundle_submitted,
        snapshot.bundle_finalized,
        snapshot.bundle_failed,
        snapshot.receipt_count,
        snapshot.pending_receipt_count,
        snapshot.last_submit_at_ms.unwrap_or_default(),
        snapshot.last_reconcile_at_ms.unwrap_or_default(),
    );

    (
        [(
            axum::http::header::CONTENT_TYPE,
            HeaderValue::from_static("text/plain; version=0.0.4; charset=utf-8"),
        )],
        body,
    )
}

async fn status_handler(State(state): State<AppState>) -> impl IntoResponse {
    match build_status_response(&state).await {
        Ok(response) => (StatusCode::OK, Json(response)).into_response(),
        Err(err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(RelaySubmitResponse {
                success: false,
                request_id: None,
                signature: None,
                bundle_id: None,
                bundle_status: None,
                status: Some("error".to_string()),
                relay_node: Some(state.relay.relay_node_id()),
                lane: None,
                leader: None,
                execution_mode: None,
                executor: None,
                detail: None,
                error: Some(err.to_string()),
            }),
        )
            .into_response(),
    }
}

async fn submit_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<RelaySubmitRequest>,
) -> impl IntoResponse {
    state.metrics.record_submit_attempt();

    if state.is_paused.load(Ordering::Relaxed) {
        state.metrics.record_submit_rejected();
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(RelaySubmitResponse {
                success: false,
                request_id: None,
                signature: None,
                bundle_id: None,
                bundle_status: None,
                status: Some("paused".to_string()),
                relay_node: Some(state.relay.relay_node_id()),
                lane: None,
                leader: None,
                execution_mode: Some(state.execution_router.mode().to_string()),
                executor: None,
                detail: Some("relay is paused for maintenance".to_string()),
                error: Some("relay is paused — maintenance in progress".to_string()),
            }),
        )
            .into_response();
    }

    if let Err(err) = authorize_request(&state, &headers, &request).await {
        state.metrics.record_submit_rejected();
        return (
            StatusCode::UNAUTHORIZED,
            Json(RelaySubmitResponse {
                success: false,
                request_id: None,
                signature: None,
                bundle_id: None,
                bundle_status: None,
                status: Some("rejected".to_string()),
                relay_node: Some(state.relay.relay_node_id()),
                lane: None,
                leader: None,
                execution_mode: None,
                executor: None,
                detail: None,
                error: Some(err),
            }),
        )
            .into_response();
    }

    let rate_limit_key = request
        .user_public_key
        .clone()
        .or_else(|| {
            headers
                .get("x-zshield-token")
                .and_then(|value| value.to_str().ok())
                .map(str::to_string)
        })
        .unwrap_or_else(|| "anonymous".to_string());
    if !state.rate_limiter.allow(&rate_limit_key).await {
        state.metrics.record_submit_rate_limited();
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(RelaySubmitResponse {
                success: false,
                request_id: None,
                signature: None,
                bundle_id: None,
                bundle_status: None,
                status: Some("rate_limited".to_string()),
                relay_node: Some(state.relay.relay_node_id()),
                lane: None,
                leader: None,
                execution_mode: None,
                executor: None,
                detail: Some("submit rate limit exceeded".to_string()),
                error: Some("too many requests for this identity".to_string()),
            }),
        )
            .into_response();
    }

    let Some(intent_hash) = resolve_intent_hash(&request) else {
        state.metrics.record_submit_rejected();
        return (
            StatusCode::BAD_REQUEST,
            Json(RelaySubmitResponse {
                success: false,
                request_id: None,
                signature: None,
                bundle_id: None,
                bundle_status: None,
                status: Some("rejected".to_string()),
                relay_node: Some(state.relay.relay_node_id()),
                lane: None,
                leader: None,
                execution_mode: None,
                executor: None,
                detail: None,
                error: Some("missing intent hash".to_string()),
            }),
        )
            .into_response();
    };

    let payload = request
        .ciphertext
        .clone()
        .or(request.encrypted_tx.clone())
        .unwrap_or_default();
    let decrypted_payload = match decrypt_payload(&state, &request, &payload) {
        Ok(payload) => payload,
        Err(err) => {
            state.metrics.record_submit_rejected();
            return (
                StatusCode::BAD_REQUEST,
                Json(RelaySubmitResponse {
                    success: false,
                    request_id: None,
                    signature: None,
                    bundle_id: None,
                    bundle_status: None,
                    status: Some("rejected".to_string()),
                    relay_node: Some(state.relay.relay_node_id()),
                    lane: None,
                    leader: None,
                    execution_mode: None,
                    executor: None,
                    detail: None,
                    error: Some(err),
                }),
            )
                .into_response();
        }
    };
    if let Err(err) = validate_submission(&request, &decrypted_payload) {
        state.metrics.record_submit_rejected();
        return (
            StatusCode::BAD_REQUEST,
            Json(RelaySubmitResponse {
                success: false,
                request_id: None,
                signature: None,
                bundle_id: None,
                bundle_status: None,
                status: Some("rejected".to_string()),
                relay_node: Some(state.relay.relay_node_id()),
                lane: None,
                leader: None,
                execution_mode: None,
                executor: None,
                detail: None,
                error: Some(err),
            }),
        )
            .into_response();
    }
    let nonce = match extract_nonce(&decrypted_payload) {
        Ok(nonce) => nonce,
        Err(err) => {
            state.metrics.record_submit_rejected();
            return (
                StatusCode::BAD_REQUEST,
                Json(RelaySubmitResponse {
                    success: false,
                    request_id: None,
                    signature: None,
                    bundle_id: None,
                    bundle_status: None,
                    status: Some("rejected".to_string()),
                    relay_node: Some(state.relay.relay_node_id()),
                    lane: None,
                    leader: None,
                    execution_mode: None,
                    executor: None,
                    detail: None,
                    error: Some(err),
                }),
            )
                .into_response();
        }
    };
    if let Err(err) = state.replay_guard.check_and_insert(&nonce) {
        state.metrics.record_submit_rejected();
        let message = match err {
            ReplayError::Duplicate => err.to_string(),
        };
        return (
            StatusCode::CONFLICT,
            Json(RelaySubmitResponse {
                success: false,
                request_id: None,
                signature: None,
                bundle_id: None,
                bundle_status: None,
                status: Some("duplicate".to_string()),
                relay_node: Some(state.relay.relay_node_id()),
                lane: None,
                leader: None,
                execution_mode: None,
                executor: None,
                detail: Some("replay protection rejected a duplicate nonce".to_string()),
                error: Some(message),
            }),
        )
            .into_response();
    }

    let commitment_hash = parse_commitment_hash(&intent_hash);
    let request_id = format!("relay_{}", hex::encode(&commitment_hash[..8]));
    let received_at_ms = current_time_ms();
    let preferred_leader = match state.relay.leader_tracker.get_current_leader().await {
        Ok(leader) => leader,
        Err(err) => {
            warn!("Failed to resolve leader for {}: {}", request_id, err);
            None
        }
    };
    let receipt = state
        .execution_router
        .execute(&ExecutionRequest {
            request_id: request_id.clone(),
            intent_hash: intent_hash.clone(),
            venue: request
                .venue
                .clone()
                .unwrap_or_else(|| "unknown".to_string()),
            preferred_leader,
            priority_fee: request.priority_fee,
            encrypted: matches!(request.encryption_scheme.as_deref(), Some("aes-256-gcm-v1")),
            execution_transaction: request.execution_transaction.clone(),
            received_at_ms,
        })
        .await;
    if receipt.status == "submitted" {
        if let Some(execution_transaction) = request.execution_transaction.clone() {
            state
                .receipts
                .insert_retry_payload(request_id.clone(), execution_transaction)
                .await;
        }
    } else {
        state.receipts.remove_retry_payload(&request_id).await;
    }
    let success = receipt.status != "failed";
    let response_status = if success {
        StatusCode::OK
    } else {
        StatusCode::BAD_GATEWAY
    };
    if success {
        state.metrics.record_submit_accepted();
        if receipt.bundle_id.is_some() {
            state.metrics.record_bundle_submitted();
        }
    } else {
        state.metrics.record_submit_failed();
    }
    state.receipts.insert(receipt.clone()).await;
    if matches!(receipt.status.as_str(), "failed" | "finalized") {
        if let Err(err) = state.receipts.flush_if_dirty().await {
            error!(
                "Failed to flush receipt store after terminal submit state: {}",
                err
            );
        }
    }

    (
        response_status,
        Json(RelaySubmitResponse {
            success,
            request_id: Some(receipt.request_id),
            signature: receipt.execution_signature.clone(),
            bundle_id: receipt.bundle_id.clone(),
            bundle_status: receipt.bundle_status.clone(),
            status: Some(receipt.status.clone()),
            relay_node: Some(state.relay.relay_node_id()),
            lane: Some(receipt.lane.clone()),
            leader: receipt.leader.clone(),
            execution_mode: Some(receipt.execution_mode.clone()),
            executor: Some(receipt.executor.clone()),
            detail: receipt.detail.clone(),
            error: if success {
                None
            } else {
                receipt.detail.clone()
            },
        }),
    )
        .into_response()
}

async fn receipt_handler(
    Path(request_id): Path<String>,
    State(state): State<AppState>,
) -> impl IntoResponse {
    match state.receipts.get(&request_id).await {
        Some(receipt) => (StatusCode::OK, Json(receipt)).into_response(),
        None => (
            StatusCode::NOT_FOUND,
            Json(RelaySubmitResponse {
                success: false,
                request_id: Some(request_id),
                signature: None,
                bundle_id: None,
                bundle_status: None,
                status: Some("missing".to_string()),
                relay_node: Some(state.relay.relay_node_id()),
                lane: None,
                leader: None,
                execution_mode: None,
                executor: None,
                detail: None,
                error: Some("receipt not found".to_string()),
            }),
        )
            .into_response(),
    }
}

async fn receipts_handler(State(state): State<AppState>) -> Json<Vec<ExecutionReceipt>> {
    Json(state.receipts.list().await)
}

async fn pause_handler(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Err(err) = authorize_admin_request(&state, &headers) {
        return (StatusCode::UNAUTHORIZED, err).into_response();
    }

    state.is_paused.store(true, Ordering::Relaxed);
    info!("relay paused via admin kill switch");
    (StatusCode::OK, "relay paused").into_response()
}

async fn resume_handler(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Err(err) = authorize_admin_request(&state, &headers) {
        return (StatusCode::UNAUTHORIZED, err).into_response();
    }

    state.is_paused.store(false, Ordering::Relaxed);
    info!("relay resumed via admin kill switch");
    (StatusCode::OK, "relay resumed").into_response()
}

async fn build_status_response(state: &AppState) -> Result<RelayStatusResponse> {
    let current_leader = state
        .relay
        .leader_tracker
        .get_current_leader()
        .await?
        .map(|leader| leader.to_string());
    let next_leaders = state
        .relay
        .leader_tracker
        .get_next_leaders(3)
        .await?
        .into_iter()
        .map(|leader| leader.to_string())
        .collect();
    let submitted_count = state.receipts.count().await;

    Ok(RelayStatusResponse {
        healthy: !state.is_paused.load(Ordering::Relaxed),
        region: state.relay.config.region.clone(),
        paused: state.is_paused.load(Ordering::Relaxed),
        admin_configured: state.relay.config.admin_token.is_some(),
        current_leader,
        next_leaders,
        uptime_seconds: state.relay.uptime_seconds(),
        submitted_count,
        auth_required: state.relay.config.auth_token.is_some(),
        supported_venues: vec![
            "jupiter".to_string(),
            "treasury".to_string(),
            "agent".to_string(),
        ],
        execution_mode: state.execution_router.mode().to_string(),
        supported_execution_modes: ExecutionMode::supported_strings(),
        jito_configured: state.relay.config.jito_url.is_some(),
        tpu_configured: state.relay.config.tpu_websocket_url.is_some()
            || state.relay.config.rpc_url.starts_with("http://")
            || state.relay.config.rpc_url.starts_with("https://"),
        validator_rpc_configured: !state.relay.config.validator_rpc_urls.is_empty(),
        private_lane_configured: state.relay.config.private_lane_url.is_some(),
        receipt_store: state.receipts.status(),
    })
}

async fn reconcile_receipts(
    receipts: &ReceiptStore,
    rpc_client: &Arc<RpcClient>,
    execution_router: &Arc<ExecutionRouter>,
    metrics: &Arc<RelayMetrics>,
    submission_retry_after_ms: u64,
    submission_max_attempts: u32,
) -> std::result::Result<(), String> {
    metrics.record_reconcile_tick();
    let pending = receipts.list_pending().await;
    for receipt in pending {
        let updated_at_ms = current_time_ms();
        let stale_submission = receipt.status == "submitted"
            && receipt
                .last_attempt_at_ms
                .map(|last_attempt_at_ms| {
                    updated_at_ms.saturating_sub(last_attempt_at_ms)
                        > u128::from(submission_retry_after_ms)
                })
                .unwrap_or(false);

        if stale_submission {
            let next_attempt = receipt.submission_attempt_count.saturating_add(1);
            if next_attempt > submission_max_attempts {
                let previous_status = receipt.status.clone();
                let updated = receipts
                    .update(&receipt.request_id, |stored| {
                        stored.status = "failed".to_string();
                        stored.failure_reason = Some(FailureReason::Expired);
                        stored.detail = Some(format!(
                            "submission stale after {} attempts; no further fallback retries will be attempted",
                            stored.submission_attempt_count
                        ));
                        stored.updated_at_ms = updated_at_ms;
                    })
                    .await;
                if updated.is_some() && previous_status != "failed" {
                    metrics.record_receipt_status("failed");
                }
                receipts.remove_retry_payload(&receipt.request_id).await;
                if updated.is_some() {
                    receipts
                        .flush_if_dirty()
                        .await
                        .map_err(|err| format!("receipt flush failed: {err}"))?;
                }
                continue;
            }

            if let Some(execution_transaction) =
                receipts.get_retry_payload(&receipt.request_id).await
            {
                let retry_receipt = execution_router
                    .retry_submission(&receipt, &execution_transaction, updated_at_ms)
                    .await;
                let previous_status = receipt.status.clone();
                let retry_failed = retry_receipt.status == "failed";
                let updated = receipts
                    .update(&receipt.request_id, |stored| {
                        stored.lane = retry_receipt.lane.clone();
                        stored.leader = retry_receipt
                            .leader
                            .clone()
                            .or_else(|| stored.leader.clone());
                        stored.executor = retry_receipt.executor.clone();
                        stored.execution_signature = retry_receipt
                            .execution_signature
                            .clone()
                            .or_else(|| stored.execution_signature.clone());
                        stored.bundle_id = retry_receipt.bundle_id.clone();
                        stored.bundle_status = retry_receipt.bundle_status.clone();
                        stored.priority_fee = retry_receipt.priority_fee.or(stored.priority_fee);
                        stored.failure_reason =
                            retry_receipt.failure_reason.or(stored.failure_reason);
                        stored.submission_attempt_count = next_attempt;
                        stored.first_attempt_at_ms =
                            stored.first_attempt_at_ms.or(Some(stored.received_at_ms));
                        stored.last_attempt_at_ms = Some(updated_at_ms);
                        stored.updated_at_ms = updated_at_ms;
                        if retry_failed && next_attempt < submission_max_attempts {
                            stored.status = "submitted".to_string();
                            stored.failure_reason = None;
                            stored.detail = Some(format!(
                                "retry attempt {next_attempt}/{submission_max_attempts} failed: {}",
                                retry_receipt
                                    .detail
                                    .clone()
                                    .unwrap_or_else(|| "unknown retry error".to_string())
                            ));
                        } else {
                            stored.status = retry_receipt.status.clone();
                            stored.failure_reason = retry_receipt.failure_reason;
                            stored.detail = retry_receipt.detail.clone();
                        }
                    })
                    .await;

                if retry_failed && next_attempt >= submission_max_attempts {
                    if updated.is_some() && previous_status != "failed" {
                        metrics.record_receipt_status("failed");
                    }
                    receipts.remove_retry_payload(&receipt.request_id).await;
                    if updated.is_some() {
                        receipts
                            .flush_if_dirty()
                            .await
                            .map_err(|err| format!("receipt flush failed: {err}"))?;
                    }
                    continue;
                }

                if retry_failed {
                    continue;
                }

                if retry_receipt.status == "submitted" {
                    continue;
                }
            } else {
                let previous_status = receipt.status.clone();
                let updated = receipts
                    .update(&receipt.request_id, |stored| {
                        stored.status = "failed".to_string();
                        stored.failure_reason = Some(FailureReason::Expired);
                        stored.detail = Some(
                            "stale submission could not be retried because no execution payload is retained"
                                .to_string(),
                        );
                        stored.updated_at_ms = updated_at_ms;
                    })
                    .await;
                if updated.is_some() && previous_status != "failed" {
                    metrics.record_receipt_status("failed");
                }
                if updated.is_some() {
                    receipts
                        .flush_if_dirty()
                        .await
                        .map_err(|err| format!("receipt flush failed: {err}"))?;
                }
                continue;
            }
        }

        let mut execution_signature = receipt.execution_signature.clone();

        if let Some(bundle_id) = receipt.bundle_id.as_deref() {
            if let Some(bundle_status) = execution_router.get_bundle_status(bundle_id).await? {
                let next_status = bundle_status.status.clone();
                execution_signature =
                    execution_signature.or(bundle_status.transaction_signature.clone());
                let previous_bundle_status = receipt.bundle_status.clone();
                let previous_status = receipt.status.clone();

                let updated = receipts
                    .update(&receipt.request_id, |stored| {
                        stored.bundle_status = Some(next_status.clone());
                        if stored.execution_signature.is_none() {
                            stored.execution_signature = execution_signature.clone();
                        }
                        if matches!(next_status.as_str(), "confirmed" | "finalized" | "failed") {
                            stored.status = next_status.clone();
                            stored.failure_reason = if next_status == "failed" {
                                Some(FailureReason::LaneFailed)
                            } else {
                                None
                            };
                            stored.detail = bundle_status.detail.clone();
                        }
                        stored.updated_at_ms = updated_at_ms;
                    })
                    .await;
                if updated.is_some()
                    && previous_bundle_status.as_deref() != Some(next_status.as_str())
                {
                    metrics.record_bundle_status(&next_status);
                }
                if updated.is_some()
                    && previous_status != next_status
                    && matches!(next_status.as_str(), "confirmed" | "finalized" | "failed")
                {
                    metrics.record_receipt_status(&next_status);
                }
                if matches!(next_status.as_str(), "failed" | "finalized") && updated.is_some() {
                    receipts.remove_retry_payload(&receipt.request_id).await;
                    receipts
                        .flush_if_dirty()
                        .await
                        .map_err(|err| format!("receipt flush failed: {err}"))?;
                }
                if next_status == "failed" {
                    continue;
                }
            }
        }

        let Some(signature) = execution_signature.as_deref() else {
            continue;
        };
        let signature = Signature::from_str(signature)
            .map_err(|err| format!("invalid stored execution signature: {err}"))?;
        let statuses = rpc_client
            .get_signature_statuses(&[signature])
            .map_err(|err| format!("signature status lookup failed: {err}"))?;
        let Some(status) = statuses.value.into_iter().next().flatten() else {
            continue;
        };

        if status.err.is_some() {
            let failure = format!("{:?}", status.err);
            let previous_status = receipt.status.clone();
            let updated = receipts
                .update(&receipt.request_id, |stored| {
                    stored.status = "failed".to_string();
                    stored.failure_reason = Some(FailureReason::LaneFailed);
                    stored.detail = Some(format!("execution failed: {failure}"));
                    stored.updated_at_ms = updated_at_ms;
                })
                .await;
            if updated.is_some() && previous_status != "failed" {
                metrics.record_receipt_status("failed");
            }
            if updated.is_some() {
                receipts.remove_retry_payload(&receipt.request_id).await;
                receipts
                    .flush_if_dirty()
                    .await
                    .map_err(|err| format!("receipt flush failed: {err}"))?;
            }
            continue;
        }

        let confirmation_status = status
            .confirmation_status
            .map(|value| format!("{value:?}").to_lowercase())
            .unwrap_or_else(|| "processed".to_string());
        let (status_text, detail) = match confirmation_status.as_str() {
            "finalized" => (
                "finalized",
                Some(format!("transaction finalized in slot {}", status.slot)),
            ),
            "confirmed" => (
                "confirmed",
                Some(format!("transaction confirmed in slot {}", status.slot)),
            ),
            _ => (
                "submitted",
                Some(format!("transaction processed in slot {}", status.slot)),
            ),
        };
        let previous_status = receipt.status.clone();
        let updated = receipts
            .update(&receipt.request_id, |stored| {
                stored.status = status_text.to_string();
                stored.failure_reason = None;
                stored.detail = detail.clone();
                if matches!(stored.execution_mode.as_str(), "jito") {
                    stored.bundle_status = Some(status_text.to_string());
                }
                stored.updated_at_ms = updated_at_ms;
            })
            .await;
        if updated.is_some()
            && previous_status != status_text
            && matches!(status_text, "confirmed" | "finalized" | "failed")
        {
            metrics.record_receipt_status(status_text);
        }
        if matches!(status_text, "failed" | "finalized") && updated.is_some() {
            receipts.remove_retry_payload(&receipt.request_id).await;
            receipts
                .flush_if_dirty()
                .await
                .map_err(|err| format!("receipt flush failed: {err}"))?;
        }
    }

    Ok(())
}

async fn authorize_request(
    state: &AppState,
    headers: &HeaderMap,
    request: &RelaySubmitRequest,
) -> std::result::Result<(), String> {
    let Some(expected) = state.relay.config.auth_token.as_ref() else {
        return Ok(());
    };

    let header_token = headers
        .get("x-zshield-token")
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
        .or_else(|| bearer_token(headers));
    let body_token = request.relay_auth_token.clone();
    let provided = header_token.or(body_token);

    match provided {
        Some(token) if verify_auth_token(&token, expected) => Ok(()),
        _ => Err("missing or invalid relay auth token".to_string()),
    }
}

fn authorize_admin_request(
    state: &AppState,
    headers: &HeaderMap,
) -> std::result::Result<(), String> {
    let Some(expected) = state.relay.config.admin_token.as_ref() else {
        return Err("admin token is not configured".to_string());
    };

    let Some(provided) = bearer_token(headers) else {
        return Err("missing or invalid admin token".to_string());
    };

    if verify_auth_token(&provided, expected) {
        Ok(())
    } else {
        Err("missing or invalid admin token".to_string())
    }
}

fn bearer_token(headers: &HeaderMap) -> Option<String> {
    headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .map(str::to_string)
}

fn verify_auth_token(provided: &str, expected: &str) -> bool {
    let provided = provided.as_bytes();
    let expected = expected.as_bytes();
    let max_len = provided.len().max(expected.len());
    let mut diff = provided.len() ^ expected.len();

    for index in 0..max_len {
        let left = provided.get(index).copied().unwrap_or_default();
        let right = expected.get(index).copied().unwrap_or_default();
        diff |= usize::from(left ^ right);
    }

    diff == 0
}

fn resolve_intent_hash(request: &RelaySubmitRequest) -> Option<String> {
    request
        .intent_hash
        .clone()
        .or(request.commitment_hash.clone())
        .or_else(|| {
            request.encrypted_tx.as_ref().map(|payload| {
                format!(
                    "0x{}",
                    hex::encode(keccak::hash(payload.as_bytes()).to_bytes())
                )
            })
        })
}

fn extract_nonce(payload: &str) -> std::result::Result<String, String> {
    let envelope = serde_json::from_str::<RelayPayloadEnvelope>(payload)
        .map_err(|err| format!("invalid relay payload: {err}"))?;
    Ok(envelope.intent.nonce)
}

fn parse_commitment_hash(raw: &str) -> [u8; 32] {
    let normalized = raw.strip_prefix("0x").unwrap_or(raw);
    if let Ok(bytes) = hex::decode(normalized) {
        if bytes.len() == 32 {
            let mut hash = [0u8; 32];
            hash.copy_from_slice(&bytes);
            return hash;
        }
    }

    keccak::hash(raw.as_bytes()).to_bytes()
}

fn expand_keypair_path(path: &str) -> String {
    if let Some(rest) = path.strip_prefix("~/") {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/root".to_string());
        format!("{home}/{rest}")
    } else {
        path.to_string()
    }
}

fn decrypt_payload(
    state: &AppState,
    request: &RelaySubmitRequest,
    payload: &str,
) -> std::result::Result<String, String> {
    match request.encryption_scheme.as_deref().unwrap_or("none") {
        "none" => {
            let bytes = BASE64
                .decode(payload)
                .map_err(|err| format!("invalid base64 payload: {err}"))?;
            let plaintext = String::from_utf8(bytes)
                .map_err(|err| format!("payload is not valid UTF-8: {err}"))?;
            serde_json::from_str::<RelayPayloadEnvelope>(&plaintext)
                .map_err(|err| format!("invalid plaintext relay payload: {err}"))?;
            Ok(plaintext)
        }
        "aes-256-gcm-v1" => decrypt_managed_payload(state, request, payload),
        scheme => Err(format!("unsupported encryption scheme: {scheme}")),
    }
}

fn decrypt_managed_payload(
    state: &AppState,
    request: &RelaySubmitRequest,
    ciphertext: &str,
) -> std::result::Result<String, String> {
    let shared_secret = state
        .relay
        .config
        .shared_secret
        .as_ref()
        .ok_or_else(|| "relay is not configured with a managed shared secret".to_string())?;
    let iv = request
        .encryption_iv
        .as_deref()
        .ok_or_else(|| "missing encryption IV".to_string())?;
    let tag = request
        .encryption_tag
        .as_deref()
        .ok_or_else(|| "missing encryption tag".to_string())?;

    let mut ciphertext = BASE64
        .decode(ciphertext)
        .map_err(|err| format!("invalid encrypted payload: {err}"))?;
    let iv = BASE64
        .decode(iv)
        .map_err(|err| format!("invalid encryption IV: {err}"))?;
    let tag = BASE64
        .decode(tag)
        .map_err(|err| format!("invalid encryption tag: {err}"))?;

    if iv.len() != 12 {
        return Err("invalid encryption IV length".to_string());
    }
    if tag.len() != 16 {
        return Err("invalid encryption tag length".to_string());
    }

    ciphertext.extend_from_slice(&tag);

    let key = hash::hash(shared_secret.as_bytes()).to_bytes();
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|err| format!("invalid relay shared secret configuration: {err}"))?;
    let plaintext = cipher
        .decrypt(Nonce::from_slice(&iv), ciphertext.as_ref())
        .map_err(|_| "failed to decrypt managed payload".to_string())?;
    let plaintext = String::from_utf8(plaintext)
        .map_err(|err| format!("decrypted payload is not valid UTF-8: {err}"))?;

    serde_json::from_str::<RelayPayloadEnvelope>(&plaintext)
        .map_err(|err| format!("invalid decrypted relay payload: {err}"))?;

    Ok(plaintext)
}

fn validate_submission(
    request: &RelaySubmitRequest,
    payload: &str,
) -> std::result::Result<(), String> {
    let envelope = serde_json::from_str::<RelayPayloadEnvelope>(payload)
        .map_err(|err| format!("invalid relay payload: {err}"))?;
    let claimed_hash = request
        .intent_hash
        .as_deref()
        .or(request.commitment_hash.as_deref())
        .ok_or_else(|| "missing intent hash".to_string())?;
    let signature = request
        .signature
        .as_deref()
        .ok_or_else(|| "missing intent signature".to_string())?;
    let signature_scheme = request.signature_scheme.as_deref().unwrap_or("ed25519");

    if signature_scheme != "ed25519" {
        return Err(format!("unsupported signature scheme: {signature_scheme}"));
    }

    validate_request_matches_intent(request, &envelope.intent)?;

    let computed_hash = hash_intent(&envelope.intent)?;
    if computed_hash != claimed_hash {
        return Err("intent hash does not match signed payload".to_string());
    }

    let user_pubkey = envelope
        .intent
        .user_public_key
        .parse::<Pubkey>()
        .map_err(|err| format!("invalid user public key: {err}"))?;
    let signature_bytes = BASE64
        .decode(signature)
        .map_err(|err| format!("invalid intent signature encoding: {err}"))?;
    let signature = Signature::try_from(signature_bytes.as_slice())
        .map_err(|err| format!("invalid intent signature: {err}"))?;
    let intent_hash_bytes = hex::decode(claimed_hash.trim_start_matches("0x"))
        .map_err(|err| format!("invalid intent hash encoding: {err}"))?;

    if !signature.verify(user_pubkey.as_ref(), &intent_hash_bytes) {
        return Err("intent signature verification failed".to_string());
    }

    Ok(())
}

fn validate_request_matches_intent(
    request: &RelaySubmitRequest,
    intent: &RelayIntentPayload,
) -> std::result::Result<(), String> {
    if let Some(domain) = request.protocol_domain.as_deref() {
        if domain != intent.domain {
            return Err("request protocol domain does not match intent".to_string());
        }
    }
    if let Some(user_public_key) = request.user_public_key.as_deref() {
        if user_public_key != intent.user_public_key {
            return Err("request user public key does not match intent".to_string());
        }
    }
    if let Some(route_hash) = request.route_hash.as_deref() {
        if route_hash != intent.route_hash {
            return Err("request route hash does not match intent".to_string());
        }
    }
    if let Some(nonce) = request.nonce.as_deref() {
        if nonce != intent.nonce {
            return Err("request nonce does not match intent".to_string());
        }
    }
    if let Some(expiry_slot) = request.expiry_slot {
        if expiry_slot != intent.expiry_slot {
            return Err("request expiry slot does not match intent".to_string());
        }
    }
    if let Some(venue) = request.venue.as_deref() {
        if venue != intent.venue {
            return Err("request venue does not match intent".to_string());
        }
    }

    Ok(())
}

fn hash_intent(intent: &RelayIntentPayload) -> std::result::Result<String, String> {
    let canonical_intent = canonicalize_intent(intent)?;
    Ok(format!(
        "0x{}",
        hex::encode(hash::hash(canonical_intent.as_bytes()).to_bytes())
    ))
}

fn canonicalize_intent(intent: &RelayIntentPayload) -> std::result::Result<String, String> {
    let canonical = format!(
        "{{\"domain\":{},\"version\":{},\"venue\":{},\"userPublicKey\":{},\"inputMint\":{},\"outputMint\":{},\"maxInputAmount\":{},\"minOutputAmount\":{},\"slippageBps\":{},\"expirySlot\":{},\"quoteTimestamp\":{},\"routeHash\":{},\"nonce\":{}}}",
        serde_json::to_string(&intent.domain).map_err(|err| err.to_string())?,
        intent.version,
        serde_json::to_string(&intent.venue).map_err(|err| err.to_string())?,
        serde_json::to_string(&intent.user_public_key).map_err(|err| err.to_string())?,
        serde_json::to_string(&intent.input_mint).map_err(|err| err.to_string())?,
        serde_json::to_string(&intent.output_mint).map_err(|err| err.to_string())?,
        serde_json::to_string(&intent.max_input_amount).map_err(|err| err.to_string())?,
        serde_json::to_string(&intent.min_output_amount).map_err(|err| err.to_string())?,
        intent.slippage_bps,
        intent.expiry_slot,
        intent.quote_timestamp,
        serde_json::to_string(&intent.route_hash).map_err(|err| err.to_string())?,
        serde_json::to_string(&intent.nonce).map_err(|err| err.to_string())?,
    );

    Ok(canonical)
}

fn current_time_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn current_time_ms_u64() -> u64 {
    current_time_ms() as u64
}

async fn shutdown_signal(receipts: ReceiptStore) {
    #[cfg(unix)]
    let terminate = async {
        use tokio::signal::unix::{signal, SignalKind};

        match signal(SignalKind::terminate()) {
            Ok(mut stream) => {
                stream.recv().await;
            }
            Err(err) => {
                warn!("failed to install SIGTERM handler: {}", err);
                std::future::pending::<()>().await;
            }
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        result = tokio::signal::ctrl_c() => {
            if let Err(err) = result {
                warn!("failed to install CTRL+C handler: {}", err);
            }
        }
        _ = terminate => {}
    }

    if let Err(err) = receipts.flush_if_dirty().await {
        error!("failed to flush receipt store during shutdown: {}", err);
    } else {
        info!("receipt store flushed during shutdown");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{routing::post, Json, Router};
    use serde_json::Value;
    use tokio::net::TcpListener;

    fn test_state(shared_secret: Option<&str>) -> AppState {
        let config = RelayConfig {
            rpc_url: "http://localhost:8899".to_string(),
            bind_address: "127.0.0.1:0".to_string(),
            max_concurrent_requests: 8,
            request_timeout_ms: 1_000,
            rate_limit_window_ms: 1_000,
            rate_limit_max_requests: 10,
            auth_token: None,
            admin_token: None,
            shared_secret: shared_secret.map(str::to_string),
            execution_mode: ExecutionMode::Auto,
            jito_url: None,
            jito_bundle_only: false,
            tpu_websocket_url: None,
            private_lane_url: None,
            private_lane_auth_token: None,
            validator_rpc_urls: vec![],
            validator_rpc_auth_token: None,
            receipt_poll_interval_ms: 1_000,
            submission_retry_after_ms: 8_000,
            submission_max_attempts: 3,
            receipt_flush_interval_ms: 1_000,
            receipt_store_path: "memory".to_string(),
            receipt_retention: ReceiptRetention::default(),
            region: "test-region".to_string(),
            replay_ttl_secs: 900,
        };
        let relay = Arc::new(PrivateRelay::new(config, Keypair::new()));

        AppState {
            execution_router: Arc::new(ExecutionRouter::new(
                relay.config.execution_mode,
                &relay.config.rpc_url,
                relay.config.jito_url.clone(),
                relay.config.jito_bundle_only,
                relay.config.tpu_websocket_url.clone(),
                relay.config.validator_rpc_urls.clone(),
                relay.config.validator_rpc_auth_token.clone(),
                relay.config.private_lane_url.clone(),
                relay.config.private_lane_auth_token.clone(),
            )),
            relay,
            receipts: ReceiptStore::new_in_memory(),
            metrics: Arc::new(RelayMetrics::default()),
            rate_limiter: RateLimiter::new(1_000, 10),
            replay_guard: ReplayGuard::new(900),
            is_paused: Arc::new(AtomicBool::new(false)),
        }
    }

    fn sample_intent(user_public_key: &str) -> RelayIntentPayload {
        RelayIntentPayload {
            domain: "zshield.zcash.private-orderflow.v1".to_string(),
            version: 1,
            venue: "jupiter".to_string(),
            user_public_key: user_public_key.to_string(),
            input_mint: "So11111111111111111111111111111111111111112".to_string(),
            output_mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v".to_string(),
            max_input_amount: "1000000".to_string(),
            min_output_amount: "995000".to_string(),
            slippage_bps: 50,
            expiry_slot: 123_456,
            quote_timestamp: 1_717_171_717,
            route_hash: "0xroutehash".to_string(),
            nonce: "0xnonce".to_string(),
        }
    }

    #[test]
    fn keypair_path_expands_tilde() {
        let expanded = expand_keypair_path("~/.zshield/relay-keypair.json");
        assert!(expanded.starts_with('/'));
    }

    #[test]
    fn pause_state_starts_false() {
        let state = AtomicBool::new(false);
        assert!(!state.load(Ordering::Relaxed));
    }

    #[test]
    fn pause_state_can_be_toggled() {
        let state = AtomicBool::new(false);
        state.store(true, Ordering::Relaxed);
        assert!(state.load(Ordering::Relaxed));
        state.store(false, Ordering::Relaxed);
        assert!(!state.load(Ordering::Relaxed));
    }

    #[test]
    fn validates_plaintext_signed_submission() {
        let user = Keypair::new();
        let intent = sample_intent(&user.pubkey().to_string());
        let intent_hash = hash_intent(&intent).expect("intent hash");
        let signature = user
            .sign_message(&hex::decode(intent_hash.trim_start_matches("0x")).expect("hash bytes"));
        let payload = serde_json::to_string(&RelayPayloadEnvelope {
            intent: intent.clone(),
            quote: serde_json::json!({
                "routePlan": [],
                "outAmount": "1000000"
            }),
        })
        .expect("payload");

        let request = RelaySubmitRequest {
            protocol_domain: Some(intent.domain.clone()),
            intent_hash: Some(intent_hash),
            user_public_key: Some(intent.user_public_key.clone()),
            signature: Some(BASE64.encode(signature.as_ref())),
            signature_scheme: Some("ed25519".to_string()),
            encryption_scheme: Some("none".to_string()),
            payload_encoding: Some("base64-json".to_string()),
            ciphertext: Some(BASE64.encode(payload.as_bytes())),
            encryption_iv: None,
            encryption_tag: None,
            nonce: Some(intent.nonce.clone()),
            route_hash: Some(intent.route_hash.clone()),
            expiry_slot: Some(intent.expiry_slot),
            venue: Some(intent.venue.clone()),
            relay_auth_token: None,
            encrypted_tx: None,
            commitment_hash: None,
            priority_fee: None,
            execution_transaction: None,
        };

        let state = test_state(None);
        let decrypted = decrypt_payload(&state, &request, request.ciphertext.as_deref().unwrap())
            .expect("plaintext payload should decode");

        validate_submission(&request, &decrypted).expect("submission should validate");
    }

    #[test]
    fn decrypts_managed_payload() {
        let shared_secret = "managed-beta-secret";
        let state = test_state(Some(shared_secret));
        let payload = serde_json::to_string(&RelayPayloadEnvelope {
            intent: sample_intent(&Keypair::new().pubkey().to_string()),
            quote: serde_json::json!({}),
        })
        .expect("payload");
        let iv = [7u8; 12];
        let key = hash::hash(shared_secret.as_bytes()).to_bytes();
        let cipher = Aes256Gcm::new_from_slice(&key).expect("cipher");
        let encrypted = cipher
            .encrypt(Nonce::from_slice(&iv), payload.as_bytes())
            .expect("encrypted payload");
        let split_at = encrypted.len() - 16;
        let (ciphertext, tag) = encrypted.split_at(split_at);

        let request = RelaySubmitRequest {
            protocol_domain: None,
            intent_hash: None,
            user_public_key: None,
            signature: None,
            signature_scheme: None,
            encryption_scheme: Some("aes-256-gcm-v1".to_string()),
            payload_encoding: Some("base64-json".to_string()),
            ciphertext: Some(BASE64.encode(ciphertext)),
            encryption_iv: Some(BASE64.encode(iv)),
            encryption_tag: Some(BASE64.encode(tag)),
            nonce: None,
            route_hash: None,
            expiry_slot: None,
            venue: None,
            relay_auth_token: None,
            encrypted_tx: None,
            commitment_hash: None,
            priority_fee: None,
            execution_transaction: None,
        };

        let decrypted = decrypt_payload(&state, &request, request.ciphertext.as_deref().unwrap())
            .expect("managed payload should decrypt");

        assert_eq!(decrypted, payload);
    }

    #[test]
    fn deserializes_camel_case_submit_requests() {
        let request = serde_json::from_value::<RelaySubmitRequest>(serde_json::json!({
            "protocolDomain": "zshield.zcash.private-orderflow.v1",
            "intentHash": "0xintent",
            "userPublicKey": "11111111111111111111111111111111",
            "signature": "base64sig",
            "signatureScheme": "ed25519",
            "encryptionScheme": "none",
            "payloadEncoding": "base64-json",
            "ciphertext": "cGF5bG9hZA==",
            "nonce": "0xnonce",
            "routeHash": "0xroute",
            "expirySlot": 123456,
            "venue": "jupiter",
            "priorityFee": 2500,
            "executionTransaction": "dHgtcGF5bG9hZA=="
        }))
        .expect("camelCase request");

        assert_eq!(
            request.protocol_domain.as_deref(),
            Some("zshield.zcash.private-orderflow.v1")
        );
        assert_eq!(request.intent_hash.as_deref(), Some("0xintent"));
        assert_eq!(request.priority_fee, Some(2500));
        assert_eq!(
            request.execution_transaction.as_deref(),
            Some("dHgtcGF5bG9hZA==")
        );
    }

    #[tokio::test]
    async fn rate_limiter_blocks_after_threshold() {
        let limiter = RateLimiter::new(60_000, 2);
        assert!(limiter.allow("user-1").await);
        assert!(limiter.allow("user-1").await);
        assert!(!limiter.allow("user-1").await);
    }

    #[test]
    fn metrics_snapshot_tracks_submit_counters() {
        let metrics = RelayMetrics::default();
        metrics.record_submit_attempt();
        metrics.record_submit_rejected();
        metrics.record_submit_rate_limited();
        metrics.record_submit_failed();
        metrics.record_submit_accepted();
        metrics.record_bundle_submitted();
        metrics.record_bundle_status("finalized");
        metrics.record_receipt_status("confirmed");
        metrics.record_reconcile_tick();

        let snapshot = metrics.snapshot(3, 1);
        assert_eq!(snapshot.submit_attempts, 1);
        assert_eq!(snapshot.submit_rejected, 1);
        assert_eq!(snapshot.submit_rate_limited, 1);
        assert_eq!(snapshot.submit_failed, 1);
        assert_eq!(snapshot.submit_accepted, 1);
        assert_eq!(snapshot.bundle_submitted, 1);
        assert_eq!(snapshot.bundle_finalized, 1);
        assert_eq!(snapshot.receipt_confirmed, 1);
        assert_eq!(snapshot.receipt_count, 3);
        assert_eq!(snapshot.pending_receipt_count, 1);
        assert!(snapshot.last_reconcile_at_ms.is_some());
        assert!(snapshot.last_submit_at_ms.is_some());
    }

    #[tokio::test]
    async fn reconcile_retries_stale_submissions_via_validator_rpc() {
        async fn handler(Json(payload): Json<Value>) -> Json<Value> {
            assert_eq!(
                payload.get("method").and_then(Value::as_str),
                Some("sendTransaction")
            );
            Json(serde_json::json!({
                "jsonrpc": "2.0",
                "id": 1,
                "result": "retry-validator-sig",
            }))
        }

        let app = Router::new().route("/rpc", post(handler));
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind listener");
        let addr = listener.local_addr().expect("listener addr");
        let server = tokio::spawn(async move {
            axum::serve(listener, app).await.expect("serve test app");
        });

        let receipts = ReceiptStore::new_in_memory();
        receipts
            .insert(execution::ExecutionReceipt {
                request_id: "relay_retry".to_string(),
                intent_hash: "0xintent".to_string(),
                venue: "jupiter".to_string(),
                lane: "jito-bundle".to_string(),
                leader: None,
                status: "submitted".to_string(),
                encrypted: false,
                execution_mode: "auto".to_string(),
                executor: "jito-adapter".to_string(),
                execution_signature: None,
                bundle_id: Some("bundle_123".to_string()),
                bundle_status: Some("submitted".to_string()),
                failure_reason: None,
                priority_fee: Some(2500),
                submission_attempt_count: 1,
                first_attempt_at_ms: Some(1),
                last_attempt_at_ms: Some(1),
                detail: Some("submitted to jito".to_string()),
                received_at_ms: 1,
                updated_at_ms: 1,
            })
            .await;
        receipts
            .insert_retry_payload("relay_retry".to_string(), "c2lnbmVk".to_string())
            .await;

        let execution_router = Arc::new(ExecutionRouter::new(
            ExecutionMode::Auto,
            "http://localhost:8899",
            None,
            false,
            None,
            vec![format!("http://{addr}/rpc")],
            Some("validator-token".to_string()),
            None,
            None,
        ));
        let metrics = Arc::new(RelayMetrics::default());
        let rpc_client = Arc::new(RpcClient::new_with_commitment(
            "http://localhost:8899".to_string(),
            CommitmentConfig::confirmed(),
        ));

        reconcile_receipts(&receipts, &rpc_client, &execution_router, &metrics, 1, 3)
            .await
            .expect("reconcile");

        let receipt = receipts.get("relay_retry").await.expect("updated receipt");
        assert_eq!(receipt.status, "submitted");
        assert_eq!(receipt.lane, "validator-rpc");
        assert_eq!(receipt.executor, "validator-rpc-fanout");
        assert_eq!(
            receipt.execution_signature.as_deref(),
            Some("retry-validator-sig")
        );
        assert_eq!(receipt.submission_attempt_count, 2);
        assert_eq!(receipt.bundle_id, None);
        assert_eq!(receipt.bundle_status, None);

        server.abort();
    }
}
