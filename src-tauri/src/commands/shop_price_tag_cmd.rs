use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;

use crate::db::{outbox, shop_outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::{require_any_permission, require_permission};
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopPriceTagTemplateDto {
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
pub struct SavePriceTagTemplateInput {
    pub id: Option<i64>,
    pub name: String,
    pub description: Option<String>,
    pub template_json: String,
    pub print_config_json: String,
    pub is_default: Option<bool>,
}

#[tauri::command]
pub fn list_shop_price_tag_templates(
    state: State<'_, AppState>,
) -> AppResult<Vec<ShopPriceTagTemplateDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_any_permission(
        &state,
        &conn,
        &["shop.products.view", "shop.products.manage", "shop.pos"],
    )?;
    let mut stmt = conn.prepare(
        "SELECT id, uuid, name, description, template_json, print_config_json, is_default, updated_at
         FROM shop_price_tag_templates
         ORDER BY is_default DESC, id DESC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ShopPriceTagTemplateDto {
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
pub fn save_shop_price_tag_template(
    state: State<'_, AppState>,
    input: SavePriceTagTemplateInput,
) -> AppResult<ShopPriceTagTemplateDto> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.products.manage")?;

    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::Validation("กรุณาระบุชื่อแม่แบบป้ายราคา".into()));
    }
    let desc = input.description.unwrap_or_default().trim().to_string();
    let is_def = input.is_default.unwrap_or(false);
    let now = Utc::now().to_rfc3339();

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "save_shop_price_tag_template",
        &user.username,
        |tx| {
            if is_def {
                tx.execute(
                    "UPDATE shop_price_tag_templates SET is_default = 0",
                    [],
                )?;
            }

            let (id, uuid) = if let Some(existing_id) = input.id {
                let u: String = tx.query_row(
                    "SELECT uuid FROM shop_price_tag_templates WHERE id = ?1",
                    params![existing_id],
                    |r| r.get(0),
                )?;
                tx.execute(
                    "UPDATE shop_price_tag_templates SET
                        name = ?1, description = ?2, template_json = ?3,
                        print_config_json = ?4, is_default = ?5,
                        version = version + 1, updated_at = ?6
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
                    "INSERT INTO shop_price_tag_templates (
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

            let dto = ShopPriceTagTemplateDto {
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
                "UPSERT_PRICE_TAG_TEMPLATE",
                "shop_price_tag_templates",
                &id.to_string(),
                None,
                Some(&serde_json::json!({ "id": id, "name": dto.name }).to_string()),
            )?;
            let _ = shop_outbox::enqueue_shop_template(tx, "shop_price_tag_templates", id, "upsert");
            Ok(dto)
        },
    )
}

#[tauri::command]
pub fn delete_shop_price_tag_template(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.products.manage")?;
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "delete_shop_price_tag_template",
        &user.username,
        |tx| {
            let del_uuid: Option<String> = tx
                .query_row(
                    "SELECT uuid FROM shop_price_tag_templates WHERE id = ?1",
                    params![id],
                    |r| r.get(0),
                )
                .ok();
            tx.execute(
                "DELETE FROM shop_price_tag_templates WHERE id = ?1",
                params![id],
            )?;
            if let Some(u) = del_uuid {
                let _ = outbox::enqueue_event(tx, "shop_price_tag_templates", &u, "delete", "{}");
            }
            write_audit_log(
                tx,
                &user.username,
                "DELETE_PRICE_TAG_TEMPLATE",
                "shop_price_tag_templates",
                &id.to_string(),
                None,
                None,
            )?;
            Ok(())
        },
    )
}
