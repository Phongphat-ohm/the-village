use std::collections::HashMap;
use std::sync::RwLock;

use serde::Serialize;
use tokio::sync::broadcast;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
pub struct SyncNotification {
    pub tenant_id: Uuid,
    pub latest_seq: i64,
    pub origin_device_id: String,
}

#[derive(Default)]
pub struct TenantBroadcaster {
    channels: RwLock<HashMap<Uuid, broadcast::Sender<SyncNotification>>>,
}

impl TenantBroadcaster {
    pub fn subscribe(&self, tenant_id: Uuid) -> broadcast::Receiver<SyncNotification> {
        if let Ok(map) = self.channels.read() {
            if let Some(tx) = map.get(&tenant_id) {
                return tx.subscribe();
            }
        }
        let mut map = self.channels.write().expect("broadcaster lock poisoned");
        let tx = map
            .entry(tenant_id)
            .or_insert_with(|| broadcast::channel(256).0);
        tx.subscribe()
    }

    pub fn notify(&self, tenant_id: Uuid, latest_seq: i64, origin_device_id: String) {
        if let Ok(map) = self.channels.read() {
            if let Some(tx) = map.get(&tenant_id) {
                let _ = tx.send(SyncNotification {
                    tenant_id,
                    latest_seq,
                    origin_device_id,
                });
            }
        }
    }
}
