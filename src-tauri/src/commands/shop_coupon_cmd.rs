use std::collections::HashSet;

use chrono::{Local, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::shop::{
    generate_coupon_batch_codes, round2, validate_coupon_rules, CouponRuleInput,
};

use crate::db::{outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::{require_any_permission, require_permission};
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopCouponDto {
    pub id: i64,
    pub uuid: String,
    pub code: String,
    pub name: String,
    pub batch_id: Option<i64>,
    pub batch_name: String,
    pub discount_type: String,
    pub discount_value: f64,
    pub max_discount_amount: Option<f64>,
    pub min_purchase: f64,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub max_uses: Option<i64>,
    pub max_uses_per_member: Option<i64>,
    pub used_count: i64,
    pub stackable: bool,
    pub is_active: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaveCouponInput {
    pub id: Option<i64>,
    pub code: String,
    pub name: String,
    pub discount_type: String,
    pub discount_value: f64,
    pub max_discount_amount: Option<f64>,
    pub min_purchase: f64,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub max_uses: Option<i64>,
    pub max_uses_per_member: Option<i64>,
    pub stackable: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GenerateCouponBatchInput {
    pub batch_name: String,
    pub prefix: String,
    pub code_pattern: String,
    pub count: usize,
    pub seq_start: Option<usize>,
    pub discount_type: String,
    pub discount_value: f64,
    pub max_discount_amount: Option<f64>,
    pub min_purchase: f64,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub max_uses_per_coupon: Option<i64>,
    pub max_uses_per_member: Option<i64>,
    pub stackable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopCouponBatchDto {
    pub id: i64,
    pub uuid: String,
    pub batch_name: String,
    pub prefix: String,
    pub code_pattern: String,
    pub total_generated: i64,
    pub discount_type: String,
    pub discount_value: f64,
    pub min_purchase: f64,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub created_by: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct GenerateCouponBatchResult {
    pub batch: ShopCouponBatchDto,
    pub coupons: Vec<ShopCouponDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopCardTemplateDto {
    pub id: i64,
    pub uuid: String,
    pub name: String,
    pub description: String,
    pub template_json: String,
    pub print_config_json: String,
    pub is_default: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaveCardTemplateInput {
    pub id: Option<i64>,
    pub name: String,
    pub description: Option<String>,
    pub template_json: String,
    pub print_config_json: String,
    pub is_default: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CouponValidationResult {
    pub coupon: ShopCouponDto,
    pub discount_amount: f64,
}

fn map_coupon_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<ShopCouponDto> {
    Ok(ShopCouponDto {
        id: r.get(0)?,
        uuid: r.get(1)?,
        code: r.get(2)?,
        name: r.get(3)?,
        discount_type: r.get(4)?,
        discount_value: r.get(5)?,
        max_discount_amount: r.get(6)?,
        min_purchase: r.get(7)?,
        start_date: r.get(8)?,
        end_date: r.get(9)?,
        max_uses: r.get(10)?,
        max_uses_per_member: r.get(11)?,
        used_count: r.get(12)?,
        stackable: r.get::<_, i64>(13)? != 0,
        is_active: r.get::<_, i64>(14)? != 0,
        updated_at: r.get(15)?,
        batch_id: r.get(16)?,
        batch_name: r.get(17)?,
    })
}

pub fn load_coupon_by_code(conn: &Connection, code: &str) -> AppResult<ShopCouponDto> {
    conn.query_row(
        "SELECT id, uuid, code, name, discount_type, discount_value, max_discount_amount,
                min_purchase, start_date, end_date, max_uses, max_uses_per_member,
                used_count, stackable, is_active, updated_at, batch_id, batch_name
         FROM shop_coupons WHERE UPPER(code) = UPPER(?1)",
        params![code.trim()],
        map_coupon_row,
    )
    .map_err(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => {
            AppError::NotFound(format!("ไม่พบรหัสคูปอง '{}'", code.trim().to_uppercase()))
        }
        other => AppError::from(other),
    })
}

pub fn count_member_coupon_uses(
    conn: &Connection,
    coupon_id: i64,
    member_id: Option<i64>,
) -> i64 {
    let Some(mid) = member_id else { return 0 };
    conn.query_row(
        "SELECT COUNT(*) FROM shop_coupon_redemptions
         WHERE coupon_id = ?1 AND member_id = ?2 AND status = 'applied'",
        params![coupon_id, mid],
        |r| r.get(0),
    )
    .unwrap_or(0)
}

#[tauri::command]
pub fn list_shop_coupons(state: State<'_, AppState>) -> AppResult<Vec<ShopCouponDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_any_permission(&state, &conn, &["shop.coupons.manage", "shop.pos"])?;
    let mut stmt = conn.prepare(
        "SELECT id, uuid, code, name, discount_type, discount_value, max_discount_amount,
                min_purchase, start_date, end_date, max_uses, max_uses_per_member,
                used_count, stackable, is_active, updated_at, batch_id, batch_name
         FROM shop_coupons ORDER BY id DESC",
    )?;
    let rows = stmt
        .query_map([], map_coupon_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

#[tauri::command]
pub fn save_shop_coupon(
    state: State<'_, AppState>,
    input: SaveCouponInput,
) -> AppResult<ShopCouponDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.coupons.manage")?;

    let code = input.code.trim().to_uppercase();
    let name = input.name.trim().to_string();
    if code.is_empty() || name.is_empty() {
        return Err(AppError::Validation("กรุณาระบุรหัสและชื่อคูปอง".into()));
    }
    if input.discount_type != "fixed" && input.discount_type != "percent" {
        return Err(AppError::Validation("ประเภทส่วนลดต้องเป็น fixed หรือ percent".into()));
    }
    if input.discount_value <= 0.0 {
        return Err(AppError::Validation("มูลค่าส่วนลดต้องมากกว่า 0".into()));
    }
    if input.discount_type == "percent" && input.discount_value > 100.0 {
        return Err(AppError::Validation("ส่วนลดเปอร์เซ็นต์ต้องไม่เกิน 100%".into()));
    }

    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "save_shop_coupon",
        &user.username,
        |tx| {
            let start_date = input.start_date.filter(|s| !s.trim().is_empty());
            let end_date = input.end_date.filter(|s| !s.trim().is_empty());
            let id = if let Some(existing_id) = input.id {
                tx.execute(
                    "UPDATE shop_coupons SET
                        code = ?1, name = ?2, discount_type = ?3, discount_value = ?4,
                        max_discount_amount = ?5, min_purchase = ?6, start_date = ?7,
                        end_date = ?8, max_uses = ?9, max_uses_per_member = ?10,
                        stackable = ?11, version = version + 1, updated_at = ?12
                     WHERE id = ?13",
                    params![
                        code,
                        name,
                        input.discount_type,
                        round2(input.discount_value),
                        input.max_discount_amount.map(round2),
                        round2(input.min_purchase.max(0.0)),
                        start_date,
                        end_date,
                        input.max_uses,
                        input.max_uses_per_member,
                        if input.stackable { 1 } else { 0 },
                        now,
                        existing_id,
                    ],
                )?;
                existing_id
            } else {
                let uuid = Uuid::now_v7().to_string();
                tx.execute(
                    "INSERT INTO shop_coupons (
                        uuid, code, name, discount_type, discount_value, max_discount_amount,
                        min_purchase, start_date, end_date, max_uses, max_uses_per_member,
                        used_count, stackable, is_active, created_at, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, ?12, 1, ?13, ?13)",
                    params![
                        uuid,
                        code,
                        name,
                        input.discount_type,
                        round2(input.discount_value),
                        input.max_discount_amount.map(round2),
                        round2(input.min_purchase.max(0.0)),
                        start_date,
                        end_date,
                        input.max_uses,
                        input.max_uses_per_member,
                        if input.stackable { 1 } else { 0 },
                        now,
                    ],
                )?;
                tx.last_insert_rowid()
            };
            let dto = load_coupon_by_code(tx, &code)?;
            write_audit_log(
                tx,
                &user.username,
                "UPSERT",
                "shop_coupons",
                &id.to_string(),
                None,
                Some(&serde_json::to_string(&dto).unwrap_or_default()),
            )?;
            let _ = outbox::enqueue_event(
                tx,
                "shop_coupons",
                &dto.uuid,
                "upsert",
                &serde_json::to_string(&dto).unwrap_or_default(),
            );
            Ok(dto)
        },
    )
}

#[tauri::command]
pub fn generate_shop_coupon_batch(
    state: State<'_, AppState>,
    input: GenerateCouponBatchInput,
) -> AppResult<GenerateCouponBatchResult> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.coupons.manage")?;

    let batch_name = input.batch_name.trim().to_string();
    if batch_name.is_empty() {
        return Err(AppError::Validation("กรุณาระบุชื่อชุดแคมเปญคูปอง".into()));
    }
    if input.discount_type != "fixed" && input.discount_type != "percent" {
        return Err(AppError::Validation("ประเภทส่วนลดต้องเป็น fixed หรือ percent".into()));
    }
    if input.discount_value <= 0.0 {
        return Err(AppError::Validation("มูลค่าส่วนลดต้องมากกว่า 0".into()));
    }
    if input.discount_type == "percent" && input.discount_value > 100.0 {
        return Err(AppError::Validation("ส่วนลดเปอร์เซ็นต์ต้องไม่เกิน 100%".into()));
    }

    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "generate_shop_coupon_batch",
        &user.username,
        |tx| {
            let existing_codes: HashSet<String> = {
                let mut stmt = tx.prepare("SELECT UPPER(code) FROM shop_coupons")?;
                let set = stmt
                    .query_map([], |r| r.get::<_, String>(0))?
                    .filter_map(Result::ok)
                    .collect();
                set
            };

            let codes = generate_coupon_batch_codes(
                &input.prefix,
                &input.code_pattern,
                input.count,
                input.seq_start.unwrap_or(1),
                &existing_codes,
            )?;

            let clean_prefix: String = input
                .prefix
                .trim()
                .to_uppercase()
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
                .collect::<String>()
                .trim_matches('-')
                .to_string();
            let start_date = input.start_date.filter(|s| !s.trim().is_empty());
            let end_date = input.end_date.filter(|s| !s.trim().is_empty());
            let disc_val = round2(input.discount_value);
            let min_pur = round2(input.min_purchase.max(0.0));
            let max_disc = input.max_discount_amount.map(round2);
            let max_uses = Some(input.max_uses_per_coupon.unwrap_or(1).max(1));
            let batch_uuid = Uuid::now_v7().to_string();

            tx.execute(
                "INSERT INTO shop_coupon_batches (
                    uuid, batch_name, prefix, code_pattern, total_generated,
                    discount_type, discount_value, min_purchase, start_date, end_date,
                    created_by, created_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    batch_uuid,
                    batch_name,
                    clean_prefix,
                    input.code_pattern,
                    codes.len() as i64,
                    input.discount_type,
                    disc_val,
                    min_pur,
                    start_date,
                    end_date,
                    user.username,
                    now,
                ],
            )?;
            let batch_id = tx.last_insert_rowid();

            let mut created_coupons = Vec::with_capacity(codes.len());
            for code in &codes {
                let c_uuid = Uuid::now_v7().to_string();
                tx.execute(
                    "INSERT INTO shop_coupons (
                        uuid, code, name, batch_id, batch_name,
                        discount_type, discount_value, max_discount_amount, min_purchase,
                        start_date, end_date, max_uses, max_uses_per_member,
                        used_count, stackable, is_active, created_at, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 0, ?14, 1, ?15, ?15)",
                    params![
                        c_uuid,
                        code,
                        batch_name,
                        batch_id,
                        batch_name,
                        input.discount_type,
                        disc_val,
                        max_disc,
                        min_pur,
                        start_date,
                        end_date,
                        max_uses,
                        input.max_uses_per_member,
                        if input.stackable { 1 } else { 0 },
                        now,
                    ],
                )?;
                let dto = load_coupon_by_code(tx, code)?;
                let _ = outbox::enqueue_event(
                    tx,
                    "shop_coupons",
                    &dto.uuid,
                    "upsert",
                    &serde_json::to_string(&dto).unwrap_or_default(),
                );
                created_coupons.push(dto);
            }

            let batch_dto = ShopCouponBatchDto {
                id: batch_id,
                uuid: batch_uuid.clone(),
                batch_name,
                prefix: clean_prefix,
                code_pattern: input.code_pattern,
                total_generated: created_coupons.len() as i64,
                discount_type: input.discount_type,
                discount_value: disc_val,
                min_purchase: min_pur,
                start_date,
                end_date,
                created_by: user.username.clone(),
                created_at: now,
            };

            write_audit_log(
                tx,
                &user.username,
                "CREATE_BATCH",
                "shop_coupon_batches",
                &batch_id.to_string(),
                None,
                Some(&serde_json::to_string(&batch_dto).unwrap_or_default()),
            )?;
            let _ = outbox::enqueue_event(
                tx,
                "shop_coupon_batches",
                &batch_uuid,
                "insert",
                &serde_json::to_string(&batch_dto).unwrap_or_default(),
            );

            Ok(GenerateCouponBatchResult {
                batch: batch_dto,
                coupons: created_coupons,
            })
        },
    )
}

#[tauri::command]
pub fn list_shop_coupon_batches(state: State<'_, AppState>) -> AppResult<Vec<ShopCouponBatchDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_permission(&state, &conn, "shop.coupons.manage")?;
    let mut stmt = conn.prepare(
        "SELECT id, uuid, batch_name, prefix, code_pattern, total_generated,
                discount_type, discount_value, min_purchase, start_date, end_date,
                created_by, created_at
         FROM shop_coupon_batches ORDER BY id DESC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ShopCouponBatchDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                batch_name: r.get(2)?,
                prefix: r.get(3)?,
                code_pattern: r.get(4)?,
                total_generated: r.get(5)?,
                discount_type: r.get(6)?,
                discount_value: r.get(7)?,
                min_purchase: r.get(8)?,
                start_date: r.get(9)?,
                end_date: r.get(10)?,
                created_by: r.get(11)?,
                created_at: r.get(12)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

#[tauri::command]
pub fn list_shop_card_templates(state: State<'_, AppState>) -> AppResult<Vec<ShopCardTemplateDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_permission(&state, &conn, "shop.coupons.manage")?;
    let mut stmt = conn.prepare(
        "SELECT id, uuid, name, description, template_json, print_config_json, is_default, updated_at
         FROM shop_card_templates ORDER BY is_default DESC, id DESC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ShopCardTemplateDto {
                id: r.get(0)?,
                uuid: r.get(1)?,
                name: r.get(2)?,
                description: r.get(3)?,
                template_json: r.get(4)?,
                print_config_json: r.get(5)?,
                is_default: r.get::<_, i64>(6)? != 0,
                updated_at: r.get(7)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

#[tauri::command]
pub fn save_shop_card_template(
    state: State<'_, AppState>,
    input: SaveCardTemplateInput,
) -> AppResult<ShopCardTemplateDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.coupons.manage")?;

    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::Validation("กรุณาระบุชื่อแม่แบบบัตรส่วนลด".into()));
    }
    let desc = input.description.unwrap_or_default().trim().to_string();
    let is_def = input.is_default.unwrap_or(false);
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "save_shop_card_template",
        &user.username,
        |tx| {
            if is_def {
                tx.execute("UPDATE shop_card_templates SET is_default = 0", [])?;
            }
            let (id, uuid) = if let Some(existing_id) = input.id {
                let u: String = tx.query_row(
                    "SELECT uuid FROM shop_card_templates WHERE id = ?1",
                    params![existing_id],
                    |r| r.get(0),
                )?;
                tx.execute(
                    "UPDATE shop_card_templates
                     SET name = ?1, description = ?2, template_json = ?3, print_config_json = ?4,
                         is_default = ?5, version = version + 1, updated_at = ?6
                     WHERE id = ?7",
                    params![
                        name,
                        desc,
                        input.template_json,
                        input.print_config_json,
                        if is_def { 1 } else { 0 },
                        now,
                        existing_id,
                    ],
                )?;
                (existing_id, u)
            } else {
                let u = Uuid::now_v7().to_string();
                tx.execute(
                    "INSERT INTO shop_card_templates (
                        uuid, name, description, template_json, print_config_json, is_default, created_at, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                    params![
                        u,
                        name,
                        desc,
                        input.template_json,
                        input.print_config_json,
                        if is_def { 1 } else { 0 },
                        now,
                    ],
                )?;
                (tx.last_insert_rowid(), u)
            };

            let dto = ShopCardTemplateDto {
                id,
                uuid: uuid.clone(),
                name,
                description: desc,
                template_json: input.template_json,
                print_config_json: input.print_config_json,
                is_default: is_def,
                updated_at: now,
            };
            write_audit_log(
                tx,
                &user.username,
                "UPSERT_TEMPLATE",
                "shop_card_templates",
                &id.to_string(),
                None,
                Some(&serde_json::json!({ "id": id, "name": dto.name }).to_string()),
            )?;
            let _ = outbox::enqueue_event(
                tx,
                "shop_card_templates",
                &uuid,
                "upsert",
                &serde_json::to_string(&dto).unwrap_or_default(),
            );
            Ok(dto)
        },
    )
}

#[tauri::command]
pub fn delete_shop_card_template(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.coupons.manage")?;
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "delete_shop_card_template",
        &user.username,
        |tx| {
            tx.execute("DELETE FROM shop_card_templates WHERE id = ?1", params![id])?;
            write_audit_log(
                tx,
                &user.username,
                "DELETE_TEMPLATE",
                "shop_card_templates",
                &id.to_string(),
                None,
                None,
            )?;
            Ok(())
        },
    )
}

#[tauri::command]
pub fn toggle_shop_coupon_active(state: State<'_, AppState>, id: i64) -> AppResult<bool> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.coupons.manage")?;
    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "toggle_shop_coupon_active",
        &user.username,
        |tx| {
            let cur: i64 = tx.query_row(
                "SELECT is_active FROM shop_coupons WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )?;
            let next = if cur == 0 { 1 } else { 0 };
            tx.execute(
                "UPDATE shop_coupons SET is_active = ?1, version = version + 1, updated_at = ?2 WHERE id = ?3",
                params![next, now, id],
            )?;
            Ok(next != 0)
        },
    )
}

#[tauri::command]
pub fn validate_shop_coupon(
    state: State<'_, AppState>,
    code: String,
    eligible_amount: f64,
    member_id: Option<i64>,
    has_other_discount: bool,
) -> AppResult<CouponValidationResult> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_permission(&state, &conn, "shop.pos")?;
    let coupon = load_coupon_by_code(&conn, &code)?;
    let member_used = count_member_coupon_uses(&conn, coupon.id, member_id);
    let today = Local::now().format("%Y-%m-%d").to_string();
    let rule = CouponRuleInput {
        discount_type: coupon.discount_type.clone(),
        discount_value: coupon.discount_value,
        max_discount_amount: coupon.max_discount_amount,
        min_purchase: coupon.min_purchase,
        start_date: coupon.start_date.clone(),
        end_date: coupon.end_date.clone(),
        max_uses: coupon.max_uses,
        used_count: coupon.used_count,
        max_uses_per_member: coupon.max_uses_per_member,
        member_used_count: member_used,
        stackable: coupon.stackable,
        is_active: coupon.is_active,
    };
    let discount_amount = validate_coupon_rules(
        &rule,
        eligible_amount,
        &today,
        has_other_discount,
        member_id.is_some(),
    )?;
    Ok(CouponValidationResult {
        coupon,
        discount_amount,
    })
}
