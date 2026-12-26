use chrono::{Local, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::shop::round2;

use crate::commands::shop_settings_cmd::load_shop_settings;
use crate::db::{next_running_code, outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopMemberDto {
    pub id: i64,
    pub uuid: String,
    pub member_code: String,
    pub resident_id: Option<i64>,
    pub resident_code: Option<String>,
    pub house_no: Option<String>,
    pub full_name: String,
    pub phone: String,
    pub address_note: String,
    pub joined_date: String,
    pub registration_fee_paid: f64,
    pub share_units: i64,
    pub share_capital: f64,
    pub credit_limit: f64,
    pub credit_balance: f64,
    pub status: String,
    pub note: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopShareTxDto {
    pub id: i64,
    pub uuid: String,
    pub tx_no: String,
    pub member_id: i64,
    pub member_name_snapshot: String,
    pub tx_type: String,
    pub units: i64,
    pub price_per_unit: f64,
    pub amount: f64,
    pub tx_date: String,
    pub note: String,
    pub recorded_by: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateShopMemberInput {
    pub resident_id: Option<i64>,
    pub full_name: String,
    pub phone: Option<String>,
    pub address_note: Option<String>,
    pub joined_date: Option<String>,
    pub registration_fee_paid: Option<f64>,
    pub initial_share_units: Option<i64>,
    pub credit_limit: Option<f64>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateShopMemberInput {
    pub id: i64,
    pub full_name: String,
    pub phone: Option<String>,
    pub address_note: Option<String>,
    pub credit_limit: f64,
    pub status: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RecordShareTxInput {
    pub member_id: i64,
    pub tx_type: String,
    pub units: i64,
    pub tx_date: Option<String>,
    pub note: Option<String>,
}

fn fetch_member_by_id(conn: &Connection, id: i64) -> AppResult<ShopMemberDto> {
    conn.query_row(
        "SELECT m.id, m.uuid, m.member_code, m.resident_id, r.resident_code, h.house_no,
                m.full_name, m.phone, m.address_note, m.joined_date, m.registration_fee_paid,
                m.share_units, m.share_capital, m.credit_limit, m.credit_balance,
                m.status, m.note, m.created_at, m.updated_at
         FROM shop_members m
         LEFT JOIN residents r ON r.id = m.resident_id
         LEFT JOIN households h ON h.id = r.household_id
         WHERE m.id = ?1",
        params![id],
        |r| {
            Ok(ShopMemberDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                member_code: r.get(2)?,
                resident_id: r.get(3)?,
                resident_code: r.get(4)?,
                house_no: r.get(5)?,
                full_name: r.get(6)?,
                phone: r.get(7)?,
                address_note: r.get(8)?,
                joined_date: r.get(9)?,
                registration_fee_paid: r.get(10)?,
                share_units: r.get(11)?,
                share_capital: r.get(12)?,
                credit_limit: r.get(13)?,
                credit_balance: r.get(14)?,
                status: r.get(15)?,
                note: r.get(16)?,
                created_at: r.get(17)?,
                updated_at: r.get(18)?,
            })
        },
    )
    .map_err(AppError::from)
}

#[tauri::command]
pub fn list_shop_members(state: State<'_, AppState>) -> AppResult<Vec<ShopMemberDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_permission(&state, &conn, "shop.members.view")?;
    let mut stmt = conn.prepare(
        "SELECT m.id, m.uuid, m.member_code, m.resident_id, r.resident_code, h.house_no,
                m.full_name, m.phone, m.address_note, m.joined_date, m.registration_fee_paid,
                m.share_units, m.share_capital, m.credit_limit, m.credit_balance,
                m.status, m.note, m.created_at, m.updated_at
         FROM shop_members m
         LEFT JOIN residents r ON r.id = m.resident_id
         LEFT JOIN households h ON h.id = r.household_id
         ORDER BY m.member_code ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ShopMemberDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                member_code: r.get(2)?,
                resident_id: r.get(3)?,
                resident_code: r.get(4)?,
                house_no: r.get(5)?,
                full_name: r.get(6)?,
                phone: r.get(7)?,
                address_note: r.get(8)?,
                joined_date: r.get(9)?,
                registration_fee_paid: r.get(10)?,
                share_units: r.get(11)?,
                share_capital: r.get(12)?,
                credit_limit: r.get(13)?,
                credit_balance: r.get(14)?,
                status: r.get(15)?,
                note: r.get(16)?,
                created_at: r.get(17)?,
                updated_at: r.get(18)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

#[tauri::command]
pub fn create_shop_member(
    state: State<'_, AppState>,
    input: CreateShopMemberInput,
) -> AppResult<ShopMemberDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.members.manage")?;

    let full_name = input.full_name.trim().to_string();
    if full_name.is_empty() {
        return Err(AppError::Validation("กรุณาระบุชื่อ-นามสกุลสมาชิก".into()));
    }
    let initial_units = input.initial_share_units.unwrap_or(0);
    if initial_units < 0 {
        return Err(AppError::Validation("จำนวนหุ้นเริ่มต้นต้องไม่ติดลบ".into()));
    }

    let now = Utc::now().to_rfc3339();
    let today = Local::now().format("%Y-%m-%d").to_string();
    let joined_date = input
        .joined_date
        .filter(|d| !d.trim().is_empty())
        .unwrap_or_else(|| today.clone());

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "create_shop_member",
        &user.username,
        |tx| {
            let settings = load_shop_settings(tx)?;
            let fee = round2(input.registration_fee_paid.unwrap_or(settings.registration_fee).max(0.0));
            let credit_limit = round2(input.credit_limit.unwrap_or(settings.default_credit_limit).max(0.0));
            let share_capital = round2(initial_units as f64 * settings.share_price);

            let member_code = next_running_code(tx, "SHM", false, 4)?;
            let member_uuid = Uuid::now_v7().to_string();

            tx.execute(
                "INSERT INTO shop_members (
                    uuid, member_code, resident_id, full_name, phone, address_note,
                    joined_date, registration_fee_paid, share_units, share_capital,
                    credit_limit, credit_balance, status, note, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, 'active', ?12, ?13, ?13)",
                params![
                    member_uuid,
                    member_code,
                    input.resident_id,
                    full_name,
                    input.phone.unwrap_or_default().trim(),
                    input.address_note.unwrap_or_default().trim(),
                    joined_date,
                    fee,
                    initial_units,
                    share_capital,
                    credit_limit,
                    input.note.unwrap_or_default().trim(),
                    now,
                ],
            )?;
            let member_id = tx.last_insert_rowid();

            if initial_units > 0 {
                let tx_no = next_running_code(tx, "SHR", true, 4)?;
                let tx_uuid = Uuid::now_v7().to_string();
                tx.execute(
                    "INSERT INTO shop_share_transactions (
                        uuid, tx_no, member_id, member_name_snapshot, tx_type,
                        units, price_per_unit, amount, tx_date, note, recorded_by, created_at
                     ) VALUES (?1, ?2, ?3, ?4, 'buy', ?5, ?6, ?7, ?8, 'ซื้อหุ้นแรกเข้าสมาชิก', ?9, ?10)",
                    params![
                        tx_uuid,
                        tx_no,
                        member_id,
                        full_name,
                        initial_units,
                        settings.share_price,
                        share_capital,
                        joined_date,
                        user.username,
                        now,
                    ],
                )?;
                let _ = outbox::enqueue_event(
                    tx,
                    "shop_share_transactions",
                    &tx_uuid,
                    "insert",
                    &serde_json::json!({ "tx_no": tx_no, "member_id": member_id, "amount": share_capital }).to_string(),
                );
            }

            let dto = fetch_member_by_id(tx, member_id)?;
            write_audit_log(
                tx,
                &user.username,
                "CREATE",
                "shop_members",
                &member_id.to_string(),
                None,
                Some(&serde_json::to_string(&dto).unwrap_or_default()),
            )?;
            let _ = outbox::enqueue_event(
                tx,
                "shop_members",
                &member_uuid,
                "upsert",
                &serde_json::to_string(&dto).unwrap_or_default(),
            );
            Ok(dto)
        },
    )
}

#[tauri::command]
pub fn update_shop_member(
    state: State<'_, AppState>,
    input: UpdateShopMemberInput,
) -> AppResult<ShopMemberDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.members.manage")?;

    if input.full_name.trim().is_empty() {
        return Err(AppError::Validation("กรุณาระบุชื่อ-นามสกุลสมาชิก".into()));
    }
    if input.credit_limit < 0.0 {
        return Err(AppError::Validation("วงเงินเชื่อต้องไม่ติดลบ".into()));
    }
    if !["active", "inactive", "resigned"].contains(&input.status.as_str()) {
        return Err(AppError::Validation("สถานะสมาชิกไม่ถูกต้อง".into()));
    }

    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "update_shop_member",
        &user.username,
        |tx| {
            let before = fetch_member_by_id(tx, input.id)?;
            if input.status == "resigned" && before.credit_balance > 0.0 {
                return Err(AppError::InvalidOperation(
                    "ไม่สามารถบันทึกสมาชิกออกได้เนื่องจากยังมีหนี้เงินเชื่อคงค้าง".into(),
                ));
            }
            tx.execute(
                "UPDATE shop_members
                 SET full_name = ?1, phone = ?2, address_note = ?3,
                     credit_limit = ?4, status = ?5, note = ?6,
                     version = version + 1, updated_at = ?7
                 WHERE id = ?8",
                params![
                    input.full_name.trim(),
                    input.phone.unwrap_or_default().trim(),
                    input.address_note.unwrap_or_default().trim(),
                    round2(input.credit_limit),
                    input.status,
                    input.note.unwrap_or_default().trim(),
                    now,
                    input.id,
                ],
            )?;
            let after = fetch_member_by_id(tx, input.id)?;
            write_audit_log(
                tx,
                &user.username,
                "UPDATE",
                "shop_members",
                &input.id.to_string(),
                Some(&serde_json::to_string(&before).unwrap_or_default()),
                Some(&serde_json::to_string(&after).unwrap_or_default()),
            )?;
            let _ = outbox::enqueue_event(
                tx,
                "shop_members",
                &after.uuid,
                "upsert",
                &serde_json::to_string(&after).unwrap_or_default(),
            );
            Ok(after)
        },
    )
}

#[tauri::command]
pub fn record_shop_share_tx(
    state: State<'_, AppState>,
    input: RecordShareTxInput,
) -> AppResult<ShopShareTxDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.members.manage")?;

    if input.tx_type != "buy" && input.tx_type != "withdraw" {
        return Err(AppError::Validation("ประเภทรายการหุ้นต้องเป็น buy หรือ withdraw".into()));
    }
    if input.units <= 0 {
        return Err(AppError::Validation("จำนวนหุ้นต้องมากกว่า 0 หุ้น".into()));
    }

    let now = Utc::now().to_rfc3339();
    let tx_date = input
        .tx_date
        .filter(|d| !d.trim().is_empty())
        .unwrap_or_else(|| Local::now().format("%Y-%m-%d").to_string());

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "record_shop_share_tx",
        &user.username,
        |tx| {
            let settings = load_shop_settings(tx)?;
            let member = fetch_member_by_id(tx, input.member_id)?;
            let amount = round2(input.units as f64 * settings.share_price);

            let (new_units, new_capital) = if input.tx_type == "buy" {
                (member.share_units + input.units, round2(member.share_capital + amount))
            } else {
                if input.units > member.share_units {
                    return Err(AppError::InvalidOperation(format!(
                        "ไม่สามารถถอนหุ้นได้: คงเหลือ {} หุ้น น้อยกว่าที่ขอถอน {} หุ้น",
                        member.share_units, input.units
                    )));
                }
                (
                    member.share_units - input.units,
                    round2((member.share_capital - amount).max(0.0)),
                )
            };

            let tx_no = next_running_code(tx, "SHR", true, 4)?;
            let tx_uuid = Uuid::now_v7().to_string();
            let note = input.note.unwrap_or_default().trim().to_string();

            tx.execute(
                "INSERT INTO shop_share_transactions (
                    uuid, tx_no, member_id, member_name_snapshot, tx_type,
                    units, price_per_unit, amount, tx_date, note, recorded_by, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    tx_uuid,
                    tx_no,
                    member.id,
                    member.full_name,
                    input.tx_type,
                    input.units,
                    settings.share_price,
                    amount,
                    tx_date,
                    note,
                    user.username,
                    now,
                ],
            )?;
            let tx_id = tx.last_insert_rowid();

            tx.execute(
                "UPDATE shop_members
                 SET share_units = ?1, share_capital = ?2, version = version + 1, updated_at = ?3
                 WHERE id = ?4",
                params![new_units, new_capital, now, member.id],
            )?;

            let dto = ShopShareTxDto {
                id: tx_id,
                uuid: tx_uuid.clone(),
                tx_no,
                member_id: member.id,
                member_name_snapshot: member.full_name,
                tx_type: input.tx_type,
                units: input.units,
                price_per_unit: settings.share_price,
                amount,
                tx_date,
                note,
                recorded_by: user.username.clone(),
                created_at: now,
            };
            write_audit_log(
                tx,
                &user.username,
                "SHARE_TX",
                "shop_share_transactions",
                &tx_id.to_string(),
                None,
                Some(&serde_json::to_string(&dto).unwrap_or_default()),
            )?;
            let _ = outbox::enqueue_event(
                tx,
                "shop_share_transactions",
                &tx_uuid,
                "insert",
                &serde_json::to_string(&dto).unwrap_or_default(),
            );
            Ok(dto)
        },
    )
}

#[tauri::command]
pub fn list_shop_share_transactions(
    state: State<'_, AppState>,
    member_id: Option<i64>,
) -> AppResult<Vec<ShopShareTxDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_permission(&state, &conn, "shop.members.view")?;

    let sql = if member_id.is_some() {
        "SELECT id, uuid, tx_no, member_id, member_name_snapshot, tx_type,
                units, price_per_unit, amount, tx_date, note, recorded_by, created_at
         FROM shop_share_transactions WHERE member_id = ?1 ORDER BY id DESC LIMIT 300"
    } else {
        "SELECT id, uuid, tx_no, member_id, member_name_snapshot, tx_type,
                units, price_per_unit, amount, tx_date, note, recorded_by, created_at
         FROM shop_share_transactions ORDER BY id DESC LIMIT 300"
    };
    let mut stmt = conn.prepare(sql)?;
    let mapper = |r: &rusqlite::Row<'_>| {
        Ok(ShopShareTxDto {
            id: r.get(0)?,
            uuid: r.get(1)?,
            tx_no: r.get(2)?,
            member_id: r.get(3)?,
            member_name_snapshot: r.get(4)?,
            tx_type: r.get(5)?,
            units: r.get(6)?,
            price_per_unit: r.get(7)?,
            amount: r.get(8)?,
            tx_date: r.get(9)?,
            note: r.get(10)?,
            recorded_by: r.get(11)?,
            created_at: r.get(12)?,
        })
    };
    let rows = match member_id {
        Some(mid) => stmt.query_map(params![mid], mapper)?.collect::<Result<Vec<_>, _>>()?,
        None => stmt.query_map([], mapper)?.collect::<Result<Vec<_>, _>>()?,
    };
    Ok(rows)
}
