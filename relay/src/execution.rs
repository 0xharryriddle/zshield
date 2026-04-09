use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use clap::ValueEnum;
use reqwest::{header::{HeaderMap, HeaderValue}, Client};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use solana_client::{
    rpc_client::RpcClient,
    rpc_config::RpcSendTransactionConfig,
    tpu_client::{TpuClient, TpuClientConfig},
};
use solana_sdk::{
    commitment_config::CommitmentLevel,
    pubkey::Pubkey,
    transaction::VersionedTransaction,
};
use std::{fmt, str::FromStr, sync::Arc};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, ValueEnum, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ExecutionMode {
    Auto,
    ReceiptOnly,
    PublicRpc,
    Jito,
    Tpu,
}

impl ExecutionMode {
    pub fn supported_strings() -> Vec<String> {
        [Self::Auto, Self::ReceiptOnly, Self::PublicRpc, Self::Jito, Self::Tpu]
            .iter()
            .map(ToString::to_string)
            .collect()
    }
}

impl fmt::Display for ExecutionMode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let value = match self {
            Self::Auto => "auto",
            Self::ReceiptOnly => "receipt-only",
            Self::PublicRpc => "public-rpc",
            Self::Jito => "jito",
            Self::Tpu => "tpu",
        };

        write!(f, "{value}")
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ReceiptState {
    Accepted,
    Submitted,
    Confirmed,
    Finalized,
    Failed,
    Expired,
}

impl fmt::Display for ReceiptState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let value = match self {
            Self::Accepted => "accepted",
            Self::Submitted => "submitted",
            Self::Confirmed => "confirmed",
            Self::Finalized => "finalized",
            Self::Failed => "failed",
            Self::Expired => "expired",
        };

        write!(f, "{value}")
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FailureReason {
    SimulationFailed,
    Expired,
    LaneFailed,
    NetworkError,
    Rejected,
}

impl FailureReason {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::SimulationFailed => "simulation_failed",
            Self::Expired => "expired",
            Self::LaneFailed => "lane_failed",
            Self::NetworkError => "network_error",
            Self::Rejected => "rejected",
        }
    }
}

#[derive(Debug, Clone)]
pub struct ExecutionRequest {
    pub request_id: String,
    pub intent_hash: String,
    pub venue: String,
    pub preferred_leader: Option<Pubkey>,
    pub priority_fee: Option<u64>,
    pub encrypted: bool,
    pub execution_transaction: Option<String>,
    pub received_at_ms: u128,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExecutionReceipt {
    pub request_id: String,
    pub intent_hash: String,
    pub venue: String,
    pub lane: String,
    pub leader: Option<String>,
    pub status: String,
    pub encrypted: bool,
    pub execution_mode: String,
    pub executor: String,
    pub execution_signature: Option<String>,
    pub bundle_id: Option<String>,
    pub bundle_status: Option<String>,
    pub failure_reason: Option<FailureReason>,
    pub priority_fee: Option<u64>,
    pub submission_attempt_count: u32,
    pub first_attempt_at_ms: Option<u128>,
    pub last_attempt_at_ms: Option<u128>,
    pub detail: Option<String>,
    pub received_at_ms: u128,
    pub updated_at_ms: u128,
}

#[derive(Debug, Clone)]
struct JitoSubmissionResult {
    signature: String,
    bundle_id: Option<String>,
}

#[derive(Debug, Clone)]
struct PrivateLaneSubmissionResult {
    signature: String,
    detail: Option<String>,
}

#[derive(Debug, Clone)]
pub struct JitoBundleStatus {
    pub status: String,
    pub transaction_signature: Option<String>,
    pub detail: Option<String>,
}

pub struct ExecutionRouter {
    mode: ExecutionMode,
    rpc_url: String,
    rpc_client: Arc<RpcClient>,
    http_client: Client,
    jito_url: Option<String>,
    jito_bundle_status_url: Option<String>,
    jito_bundle_only: bool,
    tpu_websocket_url: Option<String>,
    validator_rpc_urls: Vec<String>,
    validator_rpc_auth_token: Option<String>,
    private_lane_url: Option<String>,
    private_lane_auth_token: Option<String>,
}

impl ExecutionRouter {
    pub fn new(
        mode: ExecutionMode,
        rpc_url: &str,
        jito_url: Option<String>,
        jito_bundle_only: bool,
        tpu_websocket_url: Option<String>,
        validator_rpc_urls: Vec<String>,
        validator_rpc_auth_token: Option<String>,
        private_lane_url: Option<String>,
        private_lane_auth_token: Option<String>,
    ) -> Self {
        Self {
            mode,
            rpc_url: rpc_url.to_string(),
            rpc_client: Arc::new(RpcClient::new(rpc_url.to_string())),
            http_client: Client::new(),
            jito_bundle_status_url: derive_jito_bundle_status_url(jito_url.as_deref()),
            jito_url,
            jito_bundle_only,
            tpu_websocket_url: tpu_websocket_url
                .or_else(|| derive_tpu_websocket_url(rpc_url)),
            validator_rpc_urls,
            validator_rpc_auth_token,
            private_lane_url,
            private_lane_auth_token,
        }
    }

    pub fn mode(&self) -> ExecutionMode {
        self.mode
    }

    pub async fn retry_submission(
        &self,
        receipt: &ExecutionReceipt,
        execution_transaction: &str,
        retried_at_ms: u128,
    ) -> ExecutionReceipt {
        let request = ExecutionRequest {
            request_id: receipt.request_id.clone(),
            intent_hash: receipt.intent_hash.clone(),
            venue: receipt.venue.clone(),
            preferred_leader: receipt
                .leader
                .as_deref()
                .and_then(|leader| Pubkey::from_str(leader).ok()),
            priority_fee: receipt.priority_fee,
            encrypted: receipt.encrypted,
            execution_transaction: Some(execution_transaction.to_string()),
            received_at_ms: retried_at_ms,
        };

        match receipt.lane.as_str() {
            "jito-bundle" => {
                if self.tpu_websocket_url.is_some() {
                    let tpu_receipt = self.execute_tpu(&request).await;
                    if tpu_receipt.status != ReceiptState::Failed.to_string() {
                        return tpu_receipt;
                    }
                }
                if !self.validator_rpc_urls.is_empty() {
                    let validator_receipt = self.execute_validator_rpc(&request).await;
                    if validator_receipt.status != ReceiptState::Failed.to_string() {
                        return validator_receipt;
                    }
                }
                if self.private_lane_url.is_some() {
                    let private_lane_receipt = self.execute_private_lane(&request).await;
                    if private_lane_receipt.status != ReceiptState::Failed.to_string() {
                        return private_lane_receipt;
                    }
                }
                self.execute_public_rpc(&request)
            }
            "tpu" => {
                if !self.validator_rpc_urls.is_empty() {
                    let validator_receipt = self.execute_validator_rpc(&request).await;
                    if validator_receipt.status != ReceiptState::Failed.to_string() {
                        return validator_receipt;
                    }
                }
                if self.private_lane_url.is_some() {
                    let private_lane_receipt = self.execute_private_lane(&request).await;
                    if private_lane_receipt.status != ReceiptState::Failed.to_string() {
                        return private_lane_receipt;
                    }
                }
                self.execute_public_rpc(&request)
            }
            "validator-rpc" => {
                if self.private_lane_url.is_some() {
                    let private_lane_receipt = self.execute_private_lane(&request).await;
                    if private_lane_receipt.status != ReceiptState::Failed.to_string() {
                        return private_lane_receipt;
                    }
                }
                self.execute_public_rpc(&request)
            }
            "private-lane" => self.execute_public_rpc(&request),
            _ => self.accept_receipt(
                &request,
                &receipt.lane,
                ReceiptState::Failed,
                &receipt.executor,
                receipt.execution_signature.clone(),
                Some(FailureReason::LaneFailed),
                Some(format!("no retry path is configured after lane {}", receipt.lane)),
            ),
        }
    }

    pub async fn execute(&self, request: &ExecutionRequest) -> ExecutionReceipt {
        match self.mode {
            ExecutionMode::Auto => {
                if request.execution_transaction.is_some() {
                    if self.jito_url.is_some() {
                        let jito_receipt = self.execute_jito(request).await;
                        if jito_receipt.status != ReceiptState::Failed.to_string() {
                            return jito_receipt;
                        }
                    }
                    if self.tpu_websocket_url.is_some() {
                        let tpu_receipt = self.execute_tpu(request).await;
                        if tpu_receipt.status != ReceiptState::Failed.to_string() {
                            return tpu_receipt;
                        }
                    }
                    if !self.validator_rpc_urls.is_empty() {
                        let validator_receipt = self.execute_validator_rpc(request).await;
                        if validator_receipt.status != ReceiptState::Failed.to_string() {
                            return validator_receipt;
                        }
                    }
                    if self.private_lane_url.is_some() {
                        let private_lane_receipt = self.execute_private_lane(request).await;
                        if private_lane_receipt.status != ReceiptState::Failed.to_string() {
                            return private_lane_receipt;
                        }
                    }
                    self.execute_public_rpc(request)
                } else {
                    self.accept_receipt(
                        request,
                    "leader-aware",
                    ReceiptState::Accepted,
                    "receipt-store",
                    None,
                    None,
                    Some("intent accepted; waiting for builder to attach an executable transaction".to_string()),
                )
                }
            }
            ExecutionMode::ReceiptOnly => self.accept_receipt(
                request,
                "leader-aware",
                ReceiptState::Accepted,
                "receipt-store",
                None,
                None,
                Some("intent accepted; relay is configured for receipt-only admission".to_string()),
            ),
            ExecutionMode::PublicRpc => self.execute_public_rpc(request),
            ExecutionMode::Jito => self.execute_jito(request).await,
            ExecutionMode::Tpu => {
                if self.tpu_websocket_url.is_some() {
                    let tpu_receipt = self.execute_tpu(request).await;
                    if tpu_receipt.status != ReceiptState::Failed.to_string() {
                        return tpu_receipt;
                    }
                }
                if !self.validator_rpc_urls.is_empty() {
                    let validator_receipt = self.execute_validator_rpc(request).await;
                    if validator_receipt.status != ReceiptState::Failed.to_string() {
                        return validator_receipt;
                    }
                }
                if self.private_lane_url.is_some() {
                    let private_lane_receipt = self.execute_private_lane(request).await;
                    if private_lane_receipt.status != ReceiptState::Failed.to_string() {
                        return private_lane_receipt;
                    }
                }
                self.execute_public_rpc(request)
            }
        }
    }

    async fn execute_tpu(&self, request: &ExecutionRequest) -> ExecutionReceipt {
        let Some(tpu_websocket_url) = self.tpu_websocket_url.as_deref() else {
            return self.accept_receipt(
                request,
                "tpu",
                ReceiptState::Accepted,
                "tpu-client",
                None,
                None,
                Some(
                    "intent accepted; native TPU execution requires a websocket URL or a derivable RPC websocket endpoint"
                        .to_string(),
                ),
            );
        };
        let Some(transaction_payload) = request.execution_transaction.as_deref() else {
            return self.accept_receipt(
                request,
                "tpu",
                ReceiptState::Accepted,
                "tpu-client",
                None,
                None,
                Some(
                    "intent accepted; native TPU execution requires a base64-encoded signed transaction payload"
                        .to_string(),
                ),
            );
        };

        match self
            .submit_tpu_transaction(tpu_websocket_url, transaction_payload)
            .await
        {
            Ok(signature) => self.accept_receipt(
                request,
                "tpu",
                ReceiptState::Submitted,
                "tpu-client",
                Some(signature),
                None,
                Some(format!(
                    "signed transaction forwarded to native TPU using websocket {tpu_websocket_url}"
                )),
            ),
            Err(err) => self.accept_receipt(
                request,
                "tpu",
                ReceiptState::Failed,
                "tpu-client",
                None,
                Some(FailureReason::LaneFailed),
                Some(err),
            ),
        }
    }

    async fn execute_jito(&self, request: &ExecutionRequest) -> ExecutionReceipt {
        let Some(jito_url) = self.jito_url.as_deref() else {
            return self.accept_receipt(
                request,
                "jito-bundle",
                ReceiptState::Accepted,
                "jito-adapter",
                None,
                None,
                Some("intent accepted; Jito adapter selected but no block-engine URL is configured".to_string()),
            );
        };
        let Some(transaction_payload) = request.execution_transaction.as_deref() else {
            return self.accept_receipt(
                request,
                "jito-bundle",
                ReceiptState::Accepted,
                "jito-adapter",
                None,
                None,
                Some("intent accepted; Jito adapter requires a base64-encoded signed transaction payload".to_string()),
            );
        };

        match self
            .submit_jito_transaction(jito_url, transaction_payload)
            .await
        {
            Ok(submission) => {
                let mut receipt = self.accept_receipt(
                    request,
                    "jito-bundle",
                    ReceiptState::Submitted,
                    "jito-adapter",
                    Some(submission.signature),
                    None,
                    Some("signed transaction submitted to the Jito block engine".to_string()),
                );
                if let Some(bundle_id) = submission.bundle_id {
                    receipt.bundle_id = Some(bundle_id);
                    receipt.bundle_status = Some("submitted".to_string());
                }
                receipt
            }
            Err(err) => self.accept_receipt(
                request,
                "jito-bundle",
                ReceiptState::Failed,
                "jito-adapter",
                None,
                Some(FailureReason::LaneFailed),
                Some(err),
            ),
        }
    }

    fn execute_public_rpc(&self, request: &ExecutionRequest) -> ExecutionReceipt {
        let Some(transaction_payload) = request.execution_transaction.as_deref() else {
            return self.accept_receipt(
                request,
                "public-rpc",
                ReceiptState::Accepted,
                "rpc-client",
                None,
                None,
                Some("intent accepted; public RPC execution requires a base64-encoded signed transaction payload".to_string()),
            );
        };

        match self.submit_raw_transaction(transaction_payload) {
            Ok(signature) => self.accept_receipt(
                request,
                "public-rpc",
                ReceiptState::Submitted,
                "rpc-client",
                Some(signature),
                None,
                Some("signed transaction submitted to Solana RPC".to_string()),
            ),
            Err(err) => self.accept_receipt(
                request,
                "public-rpc",
                ReceiptState::Failed,
                "rpc-client",
                None,
                Some(FailureReason::LaneFailed),
                Some(err),
            ),
        }
    }

    async fn execute_validator_rpc(&self, request: &ExecutionRequest) -> ExecutionReceipt {
        if self.validator_rpc_urls.is_empty() {
            return self.accept_receipt(
                request,
                "validator-rpc",
                ReceiptState::Accepted,
                "validator-rpc-fanout",
                None,
                None,
                Some("intent accepted; validator RPC fanout selected but no validator RPC URLs are configured".to_string()),
            );
        }
        let Some(transaction_payload) = request.execution_transaction.as_deref() else {
            return self.accept_receipt(
                request,
                "validator-rpc",
                ReceiptState::Accepted,
                "validator-rpc-fanout",
                None,
                None,
                Some("intent accepted; validator RPC fanout requires a base64-encoded signed transaction payload".to_string()),
            );
        };

        let mut errors = Vec::new();
        for url in &self.validator_rpc_urls {
            match self
                .submit_validator_rpc_transaction(url, transaction_payload)
                .await
            {
                Ok(signature) => {
                    return self.accept_receipt(
                        request,
                        "validator-rpc",
                        ReceiptState::Submitted,
                        "validator-rpc-fanout",
                        Some(signature),
                        None,
                        Some(format!("signed transaction submitted to validator RPC {url}")),
                    );
                }
                Err(err) => errors.push(format!("{url}: {err}")),
            }
        }

        self.accept_receipt(
            request,
            "validator-rpc",
            ReceiptState::Failed,
            "validator-rpc-fanout",
            None,
            Some(FailureReason::LaneFailed),
            Some(format!(
                "validator RPC fanout failed across {} endpoint(s): {}",
                self.validator_rpc_urls.len(),
                errors.join(" | ")
            )),
        )
    }

    async fn execute_private_lane(&self, request: &ExecutionRequest) -> ExecutionReceipt {
        let Some(private_lane_url) = self.private_lane_url.as_deref() else {
            return self.accept_receipt(
                request,
                "private-lane",
                ReceiptState::Accepted,
                "private-lane-adapter",
                None,
                None,
                Some("intent accepted; private lane adapter selected but no private lane URL is configured".to_string()),
            );
        };
        let Some(transaction_payload) = request.execution_transaction.as_deref() else {
            return self.accept_receipt(
                request,
                "private-lane",
                ReceiptState::Accepted,
                "private-lane-adapter",
                None,
                None,
                Some("intent accepted; private lane adapter requires a base64-encoded signed transaction payload".to_string()),
            );
        };

        match self
            .submit_private_lane_transaction(private_lane_url, request, transaction_payload)
            .await
        {
            Ok(submission) => self.accept_receipt(
                request,
                "private-lane",
                ReceiptState::Submitted,
                "private-lane-adapter",
                Some(submission.signature),
                None,
                submission.detail.or_else(|| {
                    Some("signed transaction submitted to the configured private lane".to_string())
                }),
            ),
            Err(err) => self.accept_receipt(
                request,
                "private-lane",
                ReceiptState::Failed,
                "private-lane-adapter",
                None,
                Some(FailureReason::LaneFailed),
                Some(err),
            ),
        }
    }

    fn submit_raw_transaction(&self, payload: &str) -> Result<String, String> {
        let tx_bytes = BASE64
            .decode(payload)
            .map_err(|err| format!("invalid base64 execution transaction: {err}"))?;
        let transaction = bincode::deserialize::<VersionedTransaction>(&tx_bytes)
            .map_err(|err| format!("invalid versioned transaction payload: {err}"))?;
        let signature = self
            .rpc_client
            .send_transaction_with_config(
                &transaction,
                RpcSendTransactionConfig {
                    preflight_commitment: Some(CommitmentLevel::Confirmed),
                    ..RpcSendTransactionConfig::default()
                },
            )
            .map_err(|err| format!("public RPC submission failed: {err}"))?;

        Ok(signature.to_string())
    }

    async fn submit_tpu_transaction(
        &self,
        websocket_url: &str,
        payload: &str,
    ) -> Result<String, String> {
        let tx_bytes = BASE64
            .decode(payload)
            .map_err(|err| format!("invalid base64 execution transaction: {err}"))?;
        let transaction = bincode::deserialize::<VersionedTransaction>(&tx_bytes)
            .map_err(|err| format!("invalid versioned transaction payload: {err}"))?;
        let signature = transaction
            .signatures
            .first()
            .map(ToString::to_string)
            .ok_or_else(|| "versioned transaction did not contain a signature".to_string())?;
        let rpc_url = self.rpc_url.clone();
        let websocket_url = websocket_url.to_string();

        tokio::task::spawn_blocking(move || {
            let rpc_client = Arc::new(RpcClient::new(rpc_url));
            let tpu_client = TpuClient::new(rpc_client, &websocket_url, TpuClientConfig::default())
                .map_err(|err| format!("native TPU client initialization failed: {err}"))?;
            tpu_client
                .try_send_wire_transaction(tx_bytes)
                .map_err(|err| format!("native TPU submission failed: {err}"))?;
            Ok(signature)
        })
        .await
        .map_err(|err| format!("native TPU worker join failed: {err}"))?
    }

    async fn submit_jito_transaction(
        &self,
        jito_url: &str,
        payload: &str,
    ) -> Result<JitoSubmissionResult, String> {
        let mut request_url = jito_url.to_string();
        if self.jito_bundle_only {
            let separator = if request_url.contains('?') { '&' } else { '?' };
            request_url.push(separator);
            request_url.push_str("bundleOnly=true");
        }

        let response = self
            .http_client
            .post(request_url)
            .json(&serde_json::json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "sendTransaction",
                "params": [
                    payload,
                    {
                        "encoding": "base64"
                    }
                ]
            }))
            .send()
            .await
            .map_err(|err| format!("Jito submission failed: {err}"))?;

        let bundle_id = response
            .headers()
            .get("x-bundle-id")
            .and_then(|value| value.to_str().ok())
            .map(str::to_string);
        let status = response.status();
        let payload: Value = response
            .json()
            .await
            .map_err(|err| format!("invalid Jito response: {err}"))?;

        if !status.is_success() {
            let detail = payload
                .get("error")
                .cloned()
                .unwrap_or(payload.clone());
            return Err(format!("Jito block engine rejected the request: {detail}"));
        }

        if let Some(result) = payload.get("result").and_then(Value::as_str) {
            return Ok(JitoSubmissionResult {
                signature: result.to_string(),
                bundle_id,
            });
        }

        if let Some(result) = payload.get("result").and_then(Value::as_object) {
            let signature = result
                .get("signature")
                .and_then(Value::as_str)
                .ok_or_else(|| {
                    format!("Jito response did not include a transaction signature: {payload}")
                })?
                .to_string();
            let bundle_id = result
                .get("bundle_id")
                .and_then(Value::as_str)
                .map(str::to_string)
                .or(bundle_id);
            return Ok(JitoSubmissionResult { signature, bundle_id });
        }

        Err(format!(
            "Jito response did not include a transaction signature: {payload}"
        ))
    }

    async fn submit_private_lane_transaction(
        &self,
        private_lane_url: &str,
        request: &ExecutionRequest,
        payload: &str,
    ) -> Result<PrivateLaneSubmissionResult, String> {
        let mut headers = HeaderMap::new();
        if let Some(token) = self.private_lane_auth_token.as_deref() {
            let value = HeaderValue::from_str(token)
                .map_err(|err| format!("invalid private lane auth token header: {err}"))?;
            headers.insert("x-zshield-private-token", value);
        }

        let response = self
            .http_client
            .post(private_lane_url)
            .headers(headers)
            .json(&serde_json::json!({
                "request_id": request.request_id,
                "intent_hash": request.intent_hash,
                "venue": request.venue,
                "encoding": "base64",
                "priority_fee": request.priority_fee,
                "transaction": payload
            }))
            .send()
            .await
            .map_err(|err| format!("private lane submission failed: {err}"))?;

        let status = response.status();
        let payload: Value = response
            .json()
            .await
            .map_err(|err| format!("invalid private lane response: {err}"))?;

        if !status.is_success() {
            let detail = payload
                .get("error")
                .cloned()
                .unwrap_or(payload.clone());
            return Err(format!("private lane rejected the request: {detail}"));
        }

        if let Some(signature) = payload.get("signature").and_then(Value::as_str) {
            return Ok(PrivateLaneSubmissionResult {
                signature: signature.to_string(),
                detail: payload
                    .get("detail")
                    .and_then(Value::as_str)
                    .map(str::to_string),
            });
        }

        Err(format!(
            "private lane response did not include a transaction signature: {payload}"
        ))
    }

    async fn submit_validator_rpc_transaction(
        &self,
        validator_rpc_url: &str,
        payload: &str,
    ) -> Result<String, String> {
        let mut headers = HeaderMap::new();
        if let Some(token) = self.validator_rpc_auth_token.as_deref() {
            let value = HeaderValue::from_str(&format!("Bearer {token}"))
                .map_err(|err| format!("invalid validator RPC auth token header: {err}"))?;
            headers.insert(reqwest::header::AUTHORIZATION, value);
        }

        let response = self
            .http_client
            .post(validator_rpc_url)
            .headers(headers)
            .json(&serde_json::json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "sendTransaction",
                "params": [
                    payload,
                    {
                        "encoding": "base64",
                        "preflightCommitment": "confirmed"
                    }
                ]
            }))
            .send()
            .await
            .map_err(|err| format!("validator RPC submission failed: {err}"))?;

        let status = response.status();
        let payload: Value = response
            .json()
            .await
            .map_err(|err| format!("invalid validator RPC response: {err}"))?;

        if !status.is_success() {
            let detail = payload
                .get("error")
                .cloned()
                .unwrap_or(payload.clone());
            return Err(format!("validator RPC rejected the request: {detail}"));
        }

        if let Some(result) = payload.get("result").and_then(Value::as_str) {
            return Ok(result.to_string());
        }

        if let Some(result) = payload.get("result").and_then(Value::as_object) {
            if let Some(signature) = result.get("signature").and_then(Value::as_str) {
                return Ok(signature.to_string());
            }
        }

        Err(format!(
            "validator RPC response did not include a transaction signature: {payload}"
        ))
    }

    pub async fn get_bundle_status(
        &self,
        bundle_id: &str,
    ) -> Result<Option<JitoBundleStatus>, String> {
        let Some(bundle_status_url) = self.jito_bundle_status_url.as_deref() else {
            return Ok(None);
        };

        let response = self
            .http_client
            .post(bundle_status_url)
            .json(&serde_json::json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "getBundleStatuses",
                "params": [[bundle_id]]
            }))
            .send()
            .await
            .map_err(|err| format!("Jito bundle-status lookup failed: {err}"))?;

        let status = response.status();
        let payload: Value = response
            .json()
            .await
            .map_err(|err| format!("invalid Jito bundle-status response: {err}"))?;

        if !status.is_success() {
            let detail = payload
                .get("error")
                .cloned()
                .unwrap_or(payload.clone());
            return Err(format!("Jito bundle-status request failed: {detail}"));
        }

        let Some(entry) = payload
            .get("result")
            .and_then(|result| result.get("value"))
            .and_then(Value::as_array)
            .and_then(|values| values.first())
        else {
            return Ok(None);
        };
        if entry.is_null() {
            return Ok(None);
        }

        let confirmation_status = entry
            .get("confirmation_status")
            .and_then(Value::as_str)
            .unwrap_or("submitted");
        let status = map_bundle_status_to_receipt_state(confirmation_status).to_string();
        let landed_slot = entry.get("slot").and_then(Value::as_u64);
        let transaction_signature = entry
            .get("transactions")
            .and_then(Value::as_array)
            .and_then(|values| values.first())
            .and_then(Value::as_str)
            .map(str::to_string);
        let detail = match entry.get("err") {
            Some(err) if !err.is_null() => Some(format!("bundle execution failed: {err}")),
            _ => Some(match landed_slot {
                Some(slot) => format!("bundle {confirmation_status} in slot {slot}"),
                None => format!("bundle {confirmation_status}"),
            }),
        };

        Ok(Some(JitoBundleStatus {
            status,
            transaction_signature,
            detail,
        }))
    }

    fn accept_receipt(
        &self,
        request: &ExecutionRequest,
        lane: &str,
        state: ReceiptState,
        executor: &str,
        execution_signature: Option<String>,
        failure_reason: Option<FailureReason>,
        detail: Option<String>,
    ) -> ExecutionReceipt {
        let detail = match (detail, request.priority_fee) {
            (Some(detail), Some(priority_fee)) => {
                Some(format!("{detail} (priority_fee={priority_fee})"))
            }
            (detail, None) => detail,
            (None, Some(priority_fee)) => Some(format!("priority_fee={priority_fee}")),
        };

        ExecutionReceipt {
            request_id: request.request_id.clone(),
            intent_hash: request.intent_hash.clone(),
            venue: request.venue.clone(),
            lane: lane.to_string(),
            leader: request.preferred_leader.map(|leader| leader.to_string()),
            status: state.to_string(),
            encrypted: request.encrypted,
            execution_mode: self.mode.to_string(),
            executor: executor.to_string(),
            execution_signature,
            bundle_id: None,
            bundle_status: None,
            failure_reason,
            priority_fee: request.priority_fee,
            submission_attempt_count: if matches!(state, ReceiptState::Accepted) { 0 } else { 1 },
            first_attempt_at_ms: if matches!(state, ReceiptState::Accepted) {
                None
            } else {
                Some(request.received_at_ms)
            },
            last_attempt_at_ms: if matches!(state, ReceiptState::Accepted) {
                None
            } else {
                Some(request.received_at_ms)
            },
            detail,
            received_at_ms: request.received_at_ms,
            updated_at_ms: request.received_at_ms,
        }
    }
}

fn derive_jito_bundle_status_url(jito_url: Option<&str>) -> Option<String> {
    jito_url.map(|url| {
        if url.contains("/api/v1/transactions") {
            url.replacen("/api/v1/transactions", "/api/v1/bundles", 1)
        } else if url.ends_with("/transactions") {
            url.replacen("/transactions", "/bundles", 1)
        } else {
            url.to_string()
        }
    })
}

pub fn map_bundle_status_to_receipt_state(status: &str) -> &'static str {
    match status {
        "finalized" => "finalized",
        "confirmed" | "landed" => "confirmed",
        "failed" => "failed",
        _ => "submitted",
    }
}

fn derive_tpu_websocket_url(rpc_url: &str) -> Option<String> {
    let mut url = reqwest::Url::parse(rpc_url).ok()?;
    let scheme = match url.scheme() {
        "http" => "ws",
        "https" => "wss",
        "ws" => "ws",
        "wss" => "wss",
        _ => return None,
    };
    url.set_scheme(scheme).ok()?;
    if url.port() == Some(8899) {
        url.set_port(Some(8900)).ok()?;
    }
    Some(url.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{routing::post, Json, Router};
    use serde_json::Value;
    use tokio::net::TcpListener;

    fn sample_request(execution_transaction: Option<String>) -> ExecutionRequest {
        ExecutionRequest {
            request_id: "relay_deadbeef".to_string(),
            intent_hash: "0xintent".to_string(),
            venue: "jupiter".to_string(),
            preferred_leader: None,
            priority_fee: None,
            encrypted: true,
            execution_transaction,
            received_at_ms: 1234,
        }
    }

    #[tokio::test]
    async fn auto_mode_without_transaction_stays_admission_only() {
        let router = ExecutionRouter::new(
            ExecutionMode::Auto,
            "http://localhost:8899",
            None,
            false,
            None,
            vec![],
            None,
            None,
            None,
        );
        let receipt = router.execute(&sample_request(None)).await;

        assert_eq!(receipt.status, "accepted");
        assert_eq!(receipt.execution_mode, "auto");
        assert_eq!(receipt.executor, "receipt-store");
    }

    #[tokio::test]
    async fn public_rpc_without_transaction_returns_actionable_receipt() {
        let router = ExecutionRouter::new(
            ExecutionMode::PublicRpc,
            "http://localhost:8899",
            None,
            false,
            None,
            vec![],
            None,
            None,
            None,
        );
        let receipt = router.execute(&sample_request(None)).await;

        assert_eq!(receipt.status, "accepted");
        assert_eq!(receipt.lane, "public-rpc");
        assert!(receipt
            .detail
            .as_deref()
            .unwrap_or_default()
            .contains("base64-encoded signed transaction payload"));
    }

    #[tokio::test]
    async fn jito_without_configuration_returns_actionable_receipt() {
        let router = ExecutionRouter::new(
            ExecutionMode::Jito,
            "http://localhost:8899",
            None,
            false,
            None,
            vec![],
            None,
            None,
            None,
        );
        let receipt = router.execute(&sample_request(Some("c2lnbmVk".to_string()))).await;

        assert_eq!(receipt.status, "accepted");
        assert_eq!(receipt.executor, "jito-adapter");
        assert!(receipt
            .detail
            .as_deref()
            .unwrap_or_default()
            .contains("no block-engine URL is configured"));
    }

    #[tokio::test]
    async fn validator_rpc_submission_returns_submitted_receipt() {
        async fn handler(Json(payload): Json<Value>) -> Json<Value> {
            assert_eq!(payload.get("method").and_then(Value::as_str), Some("sendTransaction"));
            Json(serde_json::json!({
                "jsonrpc": "2.0",
                "id": 1,
                "result": "validator-rpc-sig",
            }))
        }

        let app = Router::new().route("/rpc", post(handler));
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind test listener");
        let addr = listener.local_addr().expect("listener addr");
        let server = tokio::spawn(async move {
            axum::serve(listener, app).await.expect("serve test app");
        });

        let router = ExecutionRouter::new(
            ExecutionMode::Tpu,
            "http://localhost:8899",
            None,
            false,
            None,
            vec![format!("http://{addr}/rpc")],
            Some("validator-token".to_string()),
            None,
            None,
        );
        let receipt = router.execute(&sample_request(Some("c2lnbmVk".to_string()))).await;

        assert_eq!(receipt.status, "submitted");
        assert_eq!(receipt.lane, "validator-rpc");
        assert_eq!(receipt.executor, "validator-rpc-fanout");
        assert_eq!(receipt.execution_signature.as_deref(), Some("validator-rpc-sig"));

        server.abort();
    }

    #[tokio::test]
    async fn private_lane_submission_returns_submitted_receipt() {
        async fn handler(Json(payload): Json<Value>) -> Json<Value> {
            Json(serde_json::json!({
                "signature": "private-lane-sig",
                "detail": format!("accepted {}", payload.get("intent_hash").and_then(Value::as_str).unwrap_or("unknown")),
            }))
        }

        let app = Router::new().route("/submit", post(handler));
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind test listener");
        let addr = listener.local_addr().expect("listener addr");
        let server = tokio::spawn(async move {
            axum::serve(listener, app).await.expect("serve test app");
        });

        let router = ExecutionRouter::new(
            ExecutionMode::Tpu,
            "http://localhost:8899",
            None,
            false,
            None,
            vec![],
            None,
            Some(format!("http://{addr}/submit")),
            Some("secret-token".to_string()),
        );
        let receipt = router.execute(&sample_request(Some("c2lnbmVk".to_string()))).await;

        assert_eq!(receipt.status, "submitted");
        assert_eq!(receipt.lane, "private-lane");
        assert_eq!(receipt.executor, "private-lane-adapter");
        assert_eq!(receipt.execution_signature.as_deref(), Some("private-lane-sig"));

        server.abort();
    }

    #[test]
    fn derives_tpu_websocket_url_from_rpc_url() {
        assert_eq!(
            derive_tpu_websocket_url("http://127.0.0.1:8899").as_deref(),
            Some("ws://127.0.0.1:8900/")
        );
        assert_eq!(
            derive_tpu_websocket_url("https://api.mainnet-beta.solana.com").as_deref(),
            Some("wss://api.mainnet-beta.solana.com/")
        );
    }

    #[test]
    fn failure_reason_enum_has_string_repr() {
        assert_eq!(FailureReason::SimulationFailed.as_str(), "simulation_failed");
        assert_eq!(FailureReason::Expired.as_str(), "expired");
        assert_eq!(FailureReason::LaneFailed.as_str(), "lane_failed");
    }
}
