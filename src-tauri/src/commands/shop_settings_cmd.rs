use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::{outbox, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopSettings {
    pub shop_name: String,
    pub share_price: f64,
    pub registration_fee: f64,
    pub default_credit_limit: f64,
    pub allow_negative_stock: bool,
    pub stale_stock_days: i64,
    pub receipt_paper_width: String,
    pub auto_print_receipt: bool,
    pub silent_print_enabled: bool,
    pub printer_name: String,
    pub receipt_copies: i64,
    pub receipt_header: String,
    pub receipt_footer: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateShopSettingsInput {
    pub shop_name: String,
    pub share_price: f64,
    pub registration_fee: f64,
    pub default_credit_limit: f64,
    pub allow_negative_stock: bool,
    pub stale_stock_days: i64,
    pub receipt_paper_width: String,
    pub auto_print_receipt: bool,
    pub silent_print_enabled: bool,
    pub printer_name: String,
    pub receipt_copies: i64,
    pub receipt_header: String,
    pub receipt_footer: String,
}

pub fn load_shop_settings(conn: &Connection) -> AppResult<ShopSettings> {
    conn.query_row(
        "SELECT shop_name, share_price, registration_fee, default_credit_limit,
                allow_negative_stock, stale_stock_days, receipt_paper_width,
                auto_print_receipt, silent_print_enabled, printer_name,
                receipt_copies, receipt_header, receipt_footer, updated_at
         FROM shop_settings WHERE id = 1",
        [],
        |r| {
            Ok(ShopSettings {
                shop_name: r.get(0)?,
                share_price: r.get(1)?,
                registration_fee: r.get(2)?,
                default_credit_limit: r.get(3)?,
                allow_negative_stock: r.get::<_, i64>(4)? != 0,
                stale_stock_days: r.get(5)?,
                receipt_paper_width: r.get(6)?,
                auto_print_receipt: r.get::<_, i64>(7)? != 0,
                silent_print_enabled: r.get::<_, i64>(8)? != 0,
                printer_name: r.get(9)?,
                receipt_copies: r.get(10)?,
                receipt_header: r.get(11)?,
                receipt_footer: r.get(12)?,
                updated_at: r.get(13)?,
            })
        },
    )
    .map_err(AppError::from)
}

#[tauri::command]
pub fn get_shop_settings(state: State<'_, AppState>) -> AppResult<ShopSettings> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    load_shop_settings(&conn)
}

#[tauri::command]
pub fn update_shop_settings(
    state: State<'_, AppState>,
    input: UpdateShopSettingsInput,
) -> AppResult<ShopSettings> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let user = require_permission(&state, &conn, "shop.settings")?;

    if input.shop_name.trim().is_empty() {
        return Err(AppError::Validation("กรุณาระบุชื่อร้านค้าหมู่บ้าน".into()));
    }
    if input.share_price <= 0.0 {
        return Err(AppError::Validation("ราคาต่อหุ้นต้องมากกว่า 0 บาท".into()));
    }
    if input.registration_fee < 0.0 || input.default_credit_limit < 0.0 {
        return Err(AppError::Validation(
            "ค่าธรรมเนียมและวงเงินเชื่อต้องไม่ติดลบ".into(),
        ));
    }
    if input.stale_stock_days < 1 {
        return Err(AppError::Validation(
            "จำนวนวันสินค้าค้างนานต้องอย่างน้อย 1 วัน".into(),
        ));
    }
    if input.receipt_paper_width != "58mm" && input.receipt_paper_width != "80mm" {
        return Err(AppError::Validation(
            "ขนาดกระดาษใบเสร็จต้องเป็น 58mm หรือ 80mm".into(),
        ));
    }
    if !(1..=5).contains(&input.receipt_copies) {
        return Err(AppError::Validation(
            "จำนวนสำเนาใบเสร็จต้องอยู่ระหว่าง 1–5 ฉบับ".into(),
        ));
    }

    let now = Utc::now().to_rfc3339();
    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "update_shop_settings",
        &user.username,
        |tx| {
            let before = load_shop_settings(tx)?;
            let uuid: String =
                tx.query_row("SELECT uuid FROM shop_settings WHERE id = 1", [], |r| {
                    r.get(0)
                })?;
            tx.execute(
                "UPDATE shop_settings SET
                    shop_name = ?1, share_price = ?2, registration_fee = ?3,
                    default_credit_limit = ?4, allow_negative_stock = ?5, stale_stock_days = ?6,
                    receipt_paper_width = ?7, auto_print_receipt = ?8, silent_print_enabled = ?9,
                    printer_name = ?10, receipt_copies = ?11, receipt_header = ?12,
                    receipt_footer = ?13, version = version + 1, updated_at = ?14
                 WHERE id = 1",
                params![
                    input.shop_name.trim(),
                    input.share_price,
                    input.registration_fee,
                    input.default_credit_limit,
                    if input.allow_negative_stock { 1 } else { 0 },
                    input.stale_stock_days,
                    input.receipt_paper_width,
                    if input.auto_print_receipt { 1 } else { 0 },
                    if input.silent_print_enabled { 1 } else { 0 },
                    input.printer_name.trim(),
                    input.receipt_copies,
                    input.receipt_header.trim(),
                    input.receipt_footer.trim(),
                    now,
                ],
            )?;
            let after = load_shop_settings(tx)?;
            write_audit_log(
                tx,
                &user.username,
                "UPDATE",
                "shop_settings",
                "1",
                Some(&serde_json::to_string(&before).unwrap_or_default()),
                Some(&serde_json::to_string(&after).unwrap_or_default()),
            )?;
            let _ = outbox::enqueue_event(
                tx,
                "shop_settings",
                &uuid,
                "upsert",
                &serde_json::to_string(&after).unwrap_or_default(),
            );
            Ok(after)
        },
    )
}

/// ดึงรายชื่อเครื่องพิมพ์ที่ติดตั้งใน Windows เพื่อให้เลือกใช้กับ Direct Silent Print
#[tauri::command]
pub fn list_system_printers() -> AppResult<Vec<String>> {
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        let output = Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Get-Printer | Select-Object -ExpandProperty Name",
            ])
            .output()
            .map_err(|e| AppError::Io(format!("ไม่สามารถเรียกดูรายชื่อเครื่องพิมพ์ได้: {e}")))?;

        let stdout = String::from_utf8_lossy(&output.stdout);
        let printers: Vec<String> = stdout
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .collect();
        Ok(printers)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(vec![])
    }
}

/// พิมพ์ใบเสร็จความร้อน 58/80mm แบบ Direct Silent Print ไปยังเครื่องพิมพ์ Windows ที่ระบุ
#[tauri::command]
pub fn print_thermal_receipt_silent(
    state: State<'_, AppState>,
    printer_name: String,
    text_content: String,
    paper_width: String,
    copies: Option<i64>,
) -> AppResult<()> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("ไม่สามารถล็อกฐานข้อมูลได้".into()))?;
    let _user = require_permission(&state, &conn, "shop.pos")?;
    drop(conn);

    let target_printer = printer_name.trim().to_string();
    if target_printer.is_empty() {
        return Err(AppError::Validation(
            "กรุณาเลือกเครื่องพิมพ์ใบเสร็จในหน้าตั้งค่าร้านค้าก่อน".into(),
        ));
    }
    let copy_count = copies.unwrap_or(1).clamp(1, 5);
    let font_pt = if paper_width == "58mm" { 8.0 } else { 9.5 };

    #[cfg(target_os = "windows")]
    {
        use std::fs;
        use std::process::Command;
        let temp_file = state
            .paths
            .exports_dir
            .join(format!("thermal_receipt_{}.txt", uuid::Uuid::now_v7()));
        fs::write(&temp_file, text_content.as_bytes())?;

        let esc_printer = target_printer.replace('\'', "''");
        let esc_file = temp_file.to_string_lossy().replace('\'', "''");
        let ps_script = format!(
            r#"
Add-Type -AssemblyName System.Drawing
$content = Get-Content -Path '{esc_file}' -Raw -Encoding UTF8
$lines = $content -split "`r?`n"
for ($c = 0; $c -lt {copy_count}; $c++) {{
    $doc = New-Object System.Drawing.Printing.PrintDocument
    $doc.PrinterSettings.PrinterName = '{esc_printer}'
    $script:idx = 0
    $doc.add_PrintPage({{
        param($sender, $e)
        $font = New-Object System.Drawing.Font('Leelawadee UI', {font_pt}, [System.Drawing.FontStyle]::Regular)
        $brush = [System.Drawing.Brushes]::Black
        $y = 4
        $lineHeight = $font.GetHeight($e.Graphics) + 1
        while ($script:idx -lt $lines.Length) {{
            $e.Graphics.DrawString($lines[$script:idx], $font, $brush, 4, $y)
            $y += $lineHeight
            $script:idx++
            if ($y -gt $e.MarginBounds.Bottom -and $e.MarginBounds.Bottom -gt 100) {{
                $e.HasMorePages = $true
                return
            }}
        }}
        $e.HasMorePages = $false
    }})
    $doc.Print()
    $doc.Dispose()
}}
"#
        );

        let output = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
            .output()
            .map_err(|e| AppError::Io(format!("สั่งพิมพ์ใบเสร็จล้มเหลว: {e}")))?;

        let _ = fs::remove_file(&temp_file);

        if !output.status.success() {
            let err_msg = String::from_utf8_lossy(&output.stderr);
            return Err(AppError::Io(format!(
                "เครื่องพิมพ์ '{target_printer}' ไม่สามารถพิมพ์ได้: {}",
                err_msg.trim()
            )));
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (text_content, font_pt, copy_count);
        Err(AppError::Validation(
            "Direct Silent Print รองรับบนระบบปฏิบัติการ Windows Desktop เท่านั้น".into(),
        ))
    }
}
