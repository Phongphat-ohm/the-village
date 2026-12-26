use serde::{Deserialize, Serialize};

use crate::error::{CoreError, CoreResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictPolicy {
    AppendOnly,
    StateMachine,
    LastWriteWins,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncDecision {
    ApplyIncoming,
    KeepLocal,
    IgnoreDuplicate,
    QueueConflict,
}

pub fn policy_for_entity(entity_type: &str) -> ConflictPolicy {
    match entity_type {
        "resident_movements"
        | "audit_logs"
        | "water_meter_replacements"
        | "shop_share_transactions"
        | "shop_stock_movements"
        | "shop_sale_items"
        | "shop_coupon_redemptions"
        | "shop_sale_returns"
        | "shop_sale_return_items"
        | "shop_credit_payments" => ConflictPolicy::AppendOnly,
        "certificates"
        | "water_bills"
        | "shop_sales"
        | "shop_dividend_periods"
        | "shop_dividend_payouts" => ConflictPolicy::StateMachine,
        _ => ConflictPolicy::LastWriteWins,
    }
}

pub fn validate_shop_sale_transition(from_status: &str, to_status: &str) -> CoreResult<()> {
    match (from_status, to_status) {
        ("completed", "voided") => Ok(()),
        ("voided", _) => Err(CoreError::InvalidTransition(
            "บิลขายนี้ถูกยกเลิกไปแล้ว ไม่สามารถเปลี่ยนแปลงได้".into(),
        )),
        (a, b) if a == b => Ok(()),
        (a, b) => Err(CoreError::InvalidTransition(format!(
            "ไม่สามารถเปลี่ยนสถานะบิลขายจาก {a} เป็น {b} ได้"
        ))),
    }
}

pub fn validate_dividend_period_transition(from_status: &str, to_status: &str) -> CoreResult<()> {
    match (from_status, to_status) {
        ("draft", "approved") | ("approved", "completed") => Ok(()),
        ("completed", _) => Err(CoreError::InvalidTransition(
            "รอบปันผลนี้จ่ายเสร็จสมบูรณ์แล้ว ไม่สามารถแก้ไขได้".into(),
        )),
        (a, b) if a == b => Ok(()),
        (a, b) => Err(CoreError::InvalidTransition(format!(
            "ไม่สามารถเปลี่ยนสถานะรอบปันผลจาก {a} เป็น {b} ได้"
        ))),
    }
}

pub fn validate_water_bill_transition(from_status: &str, to_status: &str) -> CoreResult<()> {
    match (from_status, to_status) {
        ("unpaid", "paid") | ("unpaid", "voided") | ("paid", "voided") => Ok(()),
        ("voided", _) => Err(CoreError::InvalidTransition(
            "บิลค่าน้ำนี้ถูกยกเลิกไปแล้ว ไม่สามารถเปลี่ยนแปลงได้".into(),
        )),
        ("paid", "unpaid") => Err(CoreError::InvalidTransition(
            "ใบเสร็จที่ชำระเงินแล้วไม่สามารถย้อนกลับเป็นรอชำระได้ (กรุณายกเลิกพร้อมเหตุผล)".into(),
        )),
        (a, b) if a == b => Ok(()),
        (a, b) => Err(CoreError::InvalidTransition(format!(
            "ไม่สามารถเปลี่ยนสถานะบิลค่าน้ำจาก {a} เป็น {b} ได้"
        ))),
    }
}

pub fn validate_certificate_transition(from_status: &str, to_status: &str) -> CoreResult<()> {
    match (from_status, to_status) {
        ("issued", "voided") => Ok(()),
        ("voided", _) => Err(CoreError::InvalidTransition(
            "หนังสือรับรองนี้ถูกยกเลิกไปแล้ว ไม่สามารถเปลี่ยนแปลงได้".into(),
        )),
        (a, b) if a == b => Ok(()),
        (a, b) => Err(CoreError::InvalidTransition(format!(
            "ไม่สามารถเปลี่ยนสถานะหนังสือรับรองจาก {a} เป็น {b} ได้"
        ))),
    }
}

pub fn resolve_lww(
    local_updated_at: &str,
    local_device_id: &str,
    incoming_updated_at: &str,
    incoming_device_id: &str,
) -> SyncDecision {
    match incoming_updated_at.cmp(local_updated_at) {
        std::cmp::Ordering::Greater => SyncDecision::ApplyIncoming,
        std::cmp::Ordering::Less => SyncDecision::KeepLocal,
        std::cmp::Ordering::Equal => match incoming_device_id.cmp(local_device_id) {
            std::cmp::Ordering::Greater => SyncDecision::ApplyIncoming,
            std::cmp::Ordering::Less => SyncDecision::KeepLocal,
            std::cmp::Ordering::Equal => SyncDecision::IgnoreDuplicate,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn certificate_state_machine_guards() {
        assert!(validate_certificate_transition("issued", "voided").is_ok());
        assert!(validate_certificate_transition("voided", "issued").is_err());
        assert!(validate_certificate_transition("voided", "voided").is_err());
    }

    #[test]
    fn lww_deterministic_tie_breaker() {
        assert_eq!(
            resolve_lww("2026-12-24T10:00:00Z", "S1", "2026-12-24T10:01:00Z", "S2"),
            SyncDecision::ApplyIncoming
        );
        assert_eq!(
            resolve_lww("2026-12-24T10:00:00Z", "S2", "2026-12-24T10:00:00Z", "S1"),
            SyncDecision::KeepLocal
        );
        assert_eq!(
            resolve_lww("2026-12-24T10:00:00Z", "S1", "2026-12-24T10:00:00Z", "S1"),
            SyncDecision::IgnoreDuplicate
        );
    }
}
