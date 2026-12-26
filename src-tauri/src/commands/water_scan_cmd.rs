use std::time::Duration;

use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;
use village_core::crypto::PiiCipher;
use village_core::domain_guard::validate_public_https_domain;

use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

#[derive(Debug, Serialize)]
pub struct WaterScanServerConfigDto {
    pub public_base_url: Option<String>,
    pub water_scan_enabled: bool,
    pub promptpay_configured: bool,
}

#[derive(Deserialize)]
struct RefreshResponse {
    access_token: String,
    refresh_token: String,
}

struct CloudDeviceSession {
    server_url: String,
    access_token: String,
    refresh_token: String,
}

fn load_cloud_config(state: &AppState) -> AppResult<CloudDeviceSession> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let (mode, server_url, raw_at, raw_rt): (String, String, String, String) = conn.query_row(
        "SELECT mode, server_url, access_token, refresh_token FROM device_config WHERE id = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;

    if mode != "online" || server_url.trim().is_empty() {
        return Err(AppError::Validation(
            "เครื่อง Desktop นี้อยู่ในโหมด Offline — ระบบสแกนจดและรับค่าน้ำบังคับเชื่อมต่อ Cloud Server ผ่าน Public HTTPS Domain เท่านั้น".into(),
        ));
    }

    let validated = validate_public_https_domain(&server_url).map_err(|_| {
        AppError::Validation(format!(
            "URL เซิร์ฟเวอร์ ({server_url}) ไม่ใช่ Public HTTPS Domain — ไม่อนุญาตให้ใช้ IP LAN หรือ http://"
        ))
    })?;

    let access_token = if PiiCipher::is_encrypted(&raw_at) {
        state
            .pii_cipher
            .decrypt_string(&raw_at)
            .map_err(|e| AppError::Validation(format!("ไม่สามารถถอดรหัสโทเค็น Cloud ได้: {e}")))?
    } else {
        raw_at
    };
    let refresh_token = if PiiCipher::is_encrypted(&raw_rt) {
        state
            .pii_cipher
            .decrypt_string(&raw_rt)
            .map_err(|e| AppError::Validation(format!("ไม่สามารถถอดรหัส Refresh Token Cloud ได้: {e}")))?
    } else {
        raw_rt
    };

    Ok(CloudDeviceSession {
        server_url: validated,
        access_token,
        refresh_token,
    })
}

fn save_refreshed_tokens(state: &AppState, access_token: &str, refresh_token: &str) -> AppResult<()> {
    let enc_at = state
        .pii_cipher
        .encrypt_string(access_token)
        .map_err(|e| AppError::Database(format!("encrypt access_token failed: {e}")))?;
    let enc_rt = state
        .pii_cipher
        .encrypt_string(refresh_token)
        .map_err(|e| AppError::Database(format!("encrypt refresh_token failed: {e}")))?;
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    conn.execute(
        "UPDATE device_config SET access_token = ?1, refresh_token = ?2 WHERE id = 1",
        params![enc_at, enc_rt],
    )?;
    Ok(())
}

fn build_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

fn extract_error_msg(status: reqwest::StatusCode, body: &str) -> String {
    if let Ok(v) = serde_json::from_str::<Value>(body) {
        if let Some(msg) = v
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
        {
            return msg.to_string();
        }
    }
    format!("HTTP {}", status.as_u16())
}

async fn try_refresh_tokens(
    state: &AppState,
    client: &reqwest::Client,
    session: &mut CloudDeviceSession,
) -> bool {
    if session.refresh_token.is_empty() {
        return false;
    }
    let url = format!("{}/api/v1/auth/refresh", session.server_url);
    let Ok(res) = client
        .post(&url)
        .json(&serde_json::json!({ "refresh_token": session.refresh_token }))
        .send()
        .await
    else {
        return false;
    };
    if !res.status().is_success() {
        return false;
    }
    let Ok(data) = res.json::<RefreshResponse>().await else {
        return false;
    };
    if save_refreshed_tokens(state, &data.access_token, &data.refresh_token).is_err() {
        return false;
    }
    session.access_token = data.access_token;
    session.refresh_token = data.refresh_token;
    true
}

async fn authed_cloud_request(
    state: &AppState,
    session: &mut CloudDeviceSession,
    method: reqwest::Method,
    path: &str,
    query: Option<&[(&str, &str)]>,
    body: Option<&Value>,
) -> AppResult<Value> {
    let client = build_http_client();
    let url = format!("{}{}", session.server_url, path);

    for attempt in 0..2 {
        let mut req = client.request(method.clone(), &url);
        if let Some(q) = query {
            req = req.query(q);
        }
        if !session.access_token.is_empty() {
            req = req.bearer_auth(&session.access_token);
        }
        if let Some(payload) = body {
            req = req.json(payload);
        }
        let res = req.send().await.map_err(|e| {
            AppError::Validation(format!("ไม่สามารถเชื่อมต่อ Cloud Server ได้: {e}"))
        })?;
        let status = res.status();
        if status == reqwest::StatusCode::UNAUTHORIZED && attempt == 0 {
            if try_refresh_tokens(state, &client, session).await {
                continue;
            }
        }
        let text = res.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(AppError::Validation(extract_error_msg(status, &text)));
        }
        let parsed: Value = serde_json::from_str(&text).map_err(|e| {
            AppError::Validation(format!("ข้อมูลตอบกลับจากเซิร์ฟเวอร์ไม่ถูกต้อง: {e}"))
        })?;
        return Ok(parsed);
    }

    Err(AppError::Validation(
        "เซสชัน Cloud Sync หมดอายุ กรุณาเชื่อมต่อใหม่อีกครั้งในหน้าตั้งค่า".into(),
    ))
}

#[tauri::command]
pub async fn water_scan_server_config(
    state: State<'_, AppState>,
) -> AppResult<WaterScanServerConfigDto> {
    {
        let conn = state
            .conn
            .lock()
            .map_err(|_| AppError::Database("db lock poisoned".into()))?;
        let _ = require_permission(&state, &conn, "water.view")?;
    }

    let session = load_cloud_config(&state)?;
    let client = build_http_client();
    let url = format!("{}/api/v1/web/config", session.server_url);
    let res = client
        .get(&url)
        .header("Origin", &session.server_url)
        .send()
        .await
        .map_err(|e| AppError::Validation(format!("ไม่สามารถเชื่อมต่อ Cloud Server ได้: {e}")))?;

    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(AppError::Validation(extract_error_msg(status, &text)));
    }
    let cfg: Value = serde_json::from_str(&text).map_err(|e| {
        AppError::Validation(format!("ข้อมูลตอบกลับจากเซิร์ฟเวอร์ไม่ถูกต้อง: {e}"))
    })?;

    Ok(WaterScanServerConfigDto {
        public_base_url: cfg
            .get("public_base_url")
            .and_then(|v| v.as_str())
            .map(ToString::to_string)
            .or_else(|| Some(session.server_url)),
        water_scan_enabled: cfg
            .get("water_scan_enabled")
            .and_then(|v| v.as_bool())
            .unwrap_or(true),
        promptpay_configured: cfg
            .get("promptpay_configured")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
    })
}

#[tauri::command]
pub async fn water_scan_lookup(
    state: State<'_, AppState>,
    code: String,
) -> AppResult<Value> {
    {
        let conn = state
            .conn
            .lock()
            .map_err(|_| AppError::Database("db lock poisoned".into()))?;
        let _ = require_permission(&state, &conn, "water.view")?;
    }

    let mut session = load_cloud_config(&state)?;
    let trimmed = code.trim();
    authed_cloud_request(
        &state,
        &mut session,
        reqwest::Method::GET,
        "/api/v1/water/scan/lookup",
        Some(&[("code", trimmed)]),
        None,
    )
    .await
}

#[tauri::command]
pub async fn water_scan_record_reading(
    state: State<'_, AppState>,
    input: Value,
) -> AppResult<Value> {
    {
        let conn = state
            .conn
            .lock()
            .map_err(|_| AppError::Database("db lock poisoned".into()))?;
        let _ = require_permission(&state, &conn, "water.readings.create")?;
    }

    let mut session = load_cloud_config(&state)?;
    let result = authed_cloud_request(
        &state,
        &mut session,
        reqwest::Method::POST,
        "/api/v1/water/scan/record-reading",
        None,
        Some(&input),
    )
    .await?;
    state.sync_notify.notify_one();
    Ok(result)
}

#[tauri::command]
pub async fn water_scan_pay_bill(
    state: State<'_, AppState>,
    input: Value,
) -> AppResult<Value> {
    {
        let conn = state
            .conn
            .lock()
            .map_err(|_| AppError::Database("db lock poisoned".into()))?;
        let _ = require_permission(&state, &conn, "water.bills.pay")?;
    }

    let mut session = load_cloud_config(&state)?;
    let result = authed_cloud_request(
        &state,
        &mut session,
        reqwest::Method::POST,
        "/api/v1/water/scan/pay-bill",
        None,
        Some(&input),
    )
    .await?;
    state.sync_notify.notify_one();
    Ok(result)
}
