use dashmap::DashMap;
use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// Nonce-based replay guard for signed order intents.
/// Entries are lazily pruned so the in-memory set stays bounded over time.
#[derive(Clone)]
pub struct ReplayGuard {
    seen: Arc<DashMap<String, u64>>,
    ttl_secs: u64,
}

impl ReplayGuard {
    pub fn new(ttl_secs: u64) -> Self {
        Self {
            seen: Arc::new(DashMap::new()),
            ttl_secs,
        }
    }

    pub fn check_and_insert(&self, nonce: &str) -> Result<(), ReplayError> {
        let now = unix_secs();
        self.seen.retain(|_, expiry| *expiry > now);

        if self.seen.contains_key(nonce) {
            return Err(ReplayError::Duplicate);
        }

        self.seen.insert(nonce.to_string(), now + self.ttl_secs);
        Ok(())
    }
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum ReplayError {
    #[error("duplicate nonce: request already seen")]
    Duplicate,
}

fn unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::ZERO)
        .as_secs()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_nonce_is_accepted() {
        let guard = ReplayGuard::new(60);
        assert!(guard.check_and_insert("nonce-abc").is_ok());
    }

    #[test]
    fn duplicate_nonce_is_rejected() {
        let guard = ReplayGuard::new(60);
        assert!(guard.check_and_insert("nonce-dup").is_ok());
        assert_eq!(
            guard.check_and_insert("nonce-dup").unwrap_err(),
            ReplayError::Duplicate
        );
    }
}
