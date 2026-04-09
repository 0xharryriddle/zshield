use crate::execution::ExecutionReceipt;
use anyhow::Result;
use log::warn;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::fs;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct ReceiptRetention {
    pub max_count: usize,
    pub max_age_ms: Option<u64>,
}

impl Default for ReceiptRetention {
    fn default() -> Self {
        Self {
            max_count: 10_000,
            max_age_ms: Some(7 * 24 * 60 * 60 * 1000),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ReceiptSnapshot {
    schema_version: u32,
    receipts: Vec<ExecutionReceipt>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReceiptStoreStatus {
    pub persistence_enabled: bool,
    pub persistence_path: Option<String>,
    pub dirty: bool,
    pub last_flush_ms: Option<u64>,
}

#[derive(Clone)]
pub struct ReceiptStore {
    inner: Arc<RwLock<HashMap<String, ExecutionReceipt>>>,
    retry_payloads: Arc<RwLock<HashMap<String, String>>>,
    persistence_path: Option<PathBuf>,
    retention: ReceiptRetention,
    dirty: Arc<AtomicBool>,
    last_flush_ms: Arc<AtomicU64>,
}

impl ReceiptStore {
    pub fn new_in_memory() -> Self {
        Self {
            inner: Arc::new(RwLock::new(HashMap::new())),
            retry_payloads: Arc::new(RwLock::new(HashMap::new())),
            persistence_path: None,
            retention: ReceiptRetention::default(),
            dirty: Arc::new(AtomicBool::new(false)),
            last_flush_ms: Arc::new(AtomicU64::new(0)),
        }
    }

    pub async fn new_persistent(path: impl Into<PathBuf>, retention: ReceiptRetention) -> Result<Self> {
        let path = path.into();
        let receipts = Self::load_from_disk(&path).await.unwrap_or_else(|err| {
            warn!(
                "Failed to load receipt snapshot from {}: {}. Starting with empty store.",
                path.display(),
                err
            );
            HashMap::new()
        });

        Ok(Self {
            inner: Arc::new(RwLock::new(receipts)),
            retry_payloads: Arc::new(RwLock::new(HashMap::new())),
            persistence_path: Some(path),
            retention,
            dirty: Arc::new(AtomicBool::new(false)),
            last_flush_ms: Arc::new(AtomicU64::new(0)),
        })
    }

    async fn load_from_disk(path: &Path) -> Result<HashMap<String, ExecutionReceipt>> {
        if !path.exists() {
            return Ok(HashMap::new());
        }

        let contents = fs::read_to_string(path).await?;
        let snapshot: ReceiptSnapshot = serde_json::from_str(&contents)?;
        let receipts = snapshot
            .receipts
            .into_iter()
            .map(|receipt| (receipt.request_id.clone(), receipt))
            .collect();
        Ok(receipts)
    }

    pub async fn insert(&self, receipt: ExecutionReceipt) {
        self.inner
            .write()
            .await
            .insert(receipt.request_id.clone(), receipt);
        self.dirty.store(true, Ordering::Relaxed);
    }

    pub async fn get(&self, request_id: &str) -> Option<ExecutionReceipt> {
        self.inner.read().await.get(request_id).cloned()
    }

    pub async fn insert_retry_payload(&self, request_id: String, payload: String) {
        self.retry_payloads.write().await.insert(request_id, payload);
    }

    pub async fn get_retry_payload(&self, request_id: &str) -> Option<String> {
        self.retry_payloads.read().await.get(request_id).cloned()
    }

    pub async fn remove_retry_payload(&self, request_id: &str) {
        self.retry_payloads.write().await.remove(request_id);
    }

    pub async fn update(
        &self,
        request_id: &str,
        update: impl FnOnce(&mut ExecutionReceipt),
    ) -> Option<ExecutionReceipt> {
        let mut receipts = self.inner.write().await;
        let receipt = receipts.get_mut(request_id)?;
        update(receipt);
        self.dirty.store(true, Ordering::Relaxed);
        Some(receipt.clone())
    }

    pub async fn list(&self) -> Vec<ExecutionReceipt> {
        let mut receipts = self.inner.read().await.values().cloned().collect::<Vec<_>>();
        receipts.sort_by(|left, right| right.updated_at_ms.cmp(&left.updated_at_ms));
        receipts
    }

    pub async fn count(&self) -> usize {
        self.inner.read().await.len()
    }

    pub async fn list_pending(&self) -> Vec<ExecutionReceipt> {
        self.inner
            .read()
            .await
            .values()
            .filter(|receipt| matches!(receipt.status.as_str(), "submitted" | "confirmed"))
            .cloned()
            .collect()
    }

    pub async fn flush_if_dirty(&self) -> Result<bool> {
        if self.persistence_path.is_none() || !self.dirty.load(Ordering::Relaxed) {
            return Ok(false);
        }

        self.persist_snapshot().await?;
        self.dirty.store(false, Ordering::Relaxed);
        self.last_flush_ms
            .store(current_time_ms(), Ordering::Relaxed);
        Ok(true)
    }

    pub fn status(&self) -> ReceiptStoreStatus {
        ReceiptStoreStatus {
            persistence_enabled: self.persistence_path.is_some(),
            persistence_path: self
                .persistence_path
                .as_ref()
                .map(|path| path.display().to_string()),
            dirty: self.dirty.load(Ordering::Relaxed),
            last_flush_ms: match self.last_flush_ms.load(Ordering::Relaxed) {
                0 => None,
                value => Some(value),
            },
        }
    }

    async fn persist_snapshot(&self) -> Result<()> {
        let Some(path) = self.persistence_path.as_ref() else {
            return Ok(());
        };

        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).await?;
        }

        let snapshot = {
            let mut receipts = self.inner.write().await;
            self.prune(&mut receipts);
            let mut items = receipts.values().cloned().collect::<Vec<_>>();
            items.sort_by(|left, right| right.updated_at_ms.cmp(&left.updated_at_ms));
            ReceiptSnapshot {
                schema_version: 1,
                receipts: items,
            }
        };

        let temp_path = temp_snapshot_path(path);
        let payload = serde_json::to_vec_pretty(&snapshot)?;
        fs::write(&temp_path, payload).await?;
        fs::rename(&temp_path, path).await?;
        Ok(())
    }

    fn prune(&self, receipts: &mut HashMap<String, ExecutionReceipt>) {
        let now = current_time_ms();
        if let Some(max_age_ms) = self.retention.max_age_ms {
            receipts.retain(|_, receipt| {
                now.saturating_sub(receipt.updated_at_ms as u64) <= max_age_ms
            });
        }

        if receipts.len() <= self.retention.max_count {
            return;
        }

        let mut ids = receipts
            .values()
            .map(|receipt| (receipt.request_id.clone(), receipt.updated_at_ms))
            .collect::<Vec<_>>();
        ids.sort_by(|left, right| right.1.cmp(&left.1));
        let keep = ids
            .into_iter()
            .take(self.retention.max_count)
            .map(|(request_id, _)| request_id)
            .collect::<std::collections::HashSet<_>>();
        receipts.retain(|request_id, _| keep.contains(request_id));
    }
}

impl Default for ReceiptStore {
    fn default() -> Self {
        Self::new_in_memory()
    }
}

fn temp_snapshot_path(path: &Path) -> PathBuf {
    let mut temp = path.as_os_str().to_os_string();
    temp.push(".tmp");
    PathBuf::from(temp)
}

fn current_time_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::execution::ExecutionReceipt;
    use std::fs as stdfs;

    fn sample_receipt(request_id: &str, updated_at_ms: u128) -> ExecutionReceipt {
        ExecutionReceipt {
            request_id: request_id.to_string(),
            status: "submitted".to_string(),
            lane: "public-rpc".to_string(),
            leader: None,
            execution_mode: "public-rpc".to_string(),
            executor: "public-rpc".to_string(),
            detail: Some("submitted".to_string()),
            execution_signature: Some("sig".to_string()),
            bundle_id: None,
            bundle_status: None,
            failure_reason: None,
            priority_fee: None,
            submission_attempt_count: 1,
            first_attempt_at_ms: Some(updated_at_ms),
            last_attempt_at_ms: Some(updated_at_ms),
            intent_hash: "0xintent".to_string(),
            venue: "jupiter".to_string(),
            encrypted: false,
            received_at_ms: updated_at_ms,
            updated_at_ms,
        }
    }

    fn temp_file(name: &str) -> PathBuf {
        let mut path = std::env::temp_dir();
        path.push(format!(
            "zshield-relay-{}-{}-{}.json",
            name,
            std::process::id(),
            current_time_ms()
        ));
        path
    }

    #[tokio::test]
    async fn persists_and_reloads_receipts() {
        let path = temp_file("persist");
        let retention = ReceiptRetention {
            max_count: 10_000,
            max_age_ms: None,
        };
        let store = ReceiptStore::new_persistent(&path, retention)
            .await
            .expect("persistent store");
        store.insert(sample_receipt("req-1", current_time_ms() as u128)).await;
        store.flush_if_dirty().await.expect("flush");

        let reloaded = ReceiptStore::new_persistent(&path, retention)
            .await
            .expect("reload");
        let receipt = reloaded.get("req-1").await.expect("receipt");
        assert_eq!(receipt.request_id, "req-1");

        let _ = stdfs::remove_file(path);
    }

    #[tokio::test]
    async fn trims_receipts_during_flush() {
        let path = temp_file("trim");
        let retention = ReceiptRetention {
            max_count: 1,
            max_age_ms: None,
        };
        let store = ReceiptStore::new_persistent(&path, retention)
            .await
            .expect("persistent store");
        store.insert(sample_receipt("req-1", 1)).await;
        store.insert(sample_receipt("req-2", 2)).await;
        store.flush_if_dirty().await.expect("flush");

        let receipts = store.list().await;
        assert_eq!(receipts.len(), 1);
        assert_eq!(receipts[0].request_id, "req-2");

        let _ = stdfs::remove_file(path);
    }

    #[tokio::test]
    async fn corrupted_snapshot_starts_empty() {
        let path = temp_file("corrupt");
        stdfs::write(&path, "not-json").expect("write corrupt snapshot");

        let store = ReceiptStore::new_persistent(&path, ReceiptRetention::default())
            .await
            .expect("persistent store");
        assert_eq!(store.count().await, 0);

        let _ = stdfs::remove_file(path);
    }
}
