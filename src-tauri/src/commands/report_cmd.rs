use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::process::Command;

use chrono::Local;
use serde::Serialize;
use tauri::State;
use village_core::demographics::{calculate_age_years, classify_age_band, AgeBand};

use crate::error::{AppError, AppResult};
use crate::security::rbac::{require_any_permission, require_permission};
use crate::state::AppState;

#[derive(Debug, Serialize)]
pub struct ZoneStatDto {
    pub zone_code: String,
    pub zone_name: String,
    pub households: i64,
    pub residents: i64,
}

#[derive(Debug, Serialize)]
pub struct LabelCountDto {
    pub key: String,
    pub label: String,
    pub count: i64,
}

#[derive(Debug, Serialize)]
pub struct DemographicReportDto {
    pub total_households: i64,
    pub total_active_residents: i64,
    pub male_count: i64,
    pub female_count: i64,
    pub other_gender_count: i64,
    pub by_zone: Vec<ZoneStatDto>,
    pub by_age_band: Vec<LabelCountDto>,
    pub by_vulnerability: Vec<LabelCountDto>,
}

#[tauri::command]
pub fn get_demographic_report(state: State<'_, AppState>) -> AppResult<DemographicReportDto> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_permission(&state, &conn, "reports.view")?;

    let total_households: i64 = conn.query_row(
        "SELECT COUNT(*) FROM households WHERE is_active = 1",
        [],
        |r| r.get(0),
    )?;
    let total_active_residents: i64 = conn.query_row(
        "SELECT COUNT(*) FROM residents WHERE status = 'active'",
        [],
        |r| r.get(0),
    )?;

    let mut by_zone = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT z.code, z.name,
                    (SELECT COUNT(*) FROM households h WHERE h.zone_id = z.id AND h.is_active = 1),
                    (SELECT COUNT(*) FROM residents r JOIN households h ON h.id = r.household_id WHERE h.zone_id = z.id AND r.status = 'active')
             FROM zones z
             WHERE z.is_active = 1
             ORDER BY z.code ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(ZoneStatDto {
                zone_code: r.get(0)?,
                zone_name: r.get(1)?,
                households: r.get(2)?,
                residents: r.get(3)?,
            })
        })?;
        for row in rows {
            by_zone.push(row?);
        }
    }

    let today = Local::now().date_naive();
    let mut male_count = 0_i64;
    let mut female_count = 0_i64;
    let mut other_gender_count = 0_i64;

    let mut band_counts: BTreeMap<&'static str, i64> = BTreeMap::from([
        ("child_under_6", 0),
        ("school_age_6_to_14", 0),
        ("working_age_15_to_59", 0),
        ("elderly_60_plus", 0),
        ("unknown", 0),
    ]);

    let mut vuln_counts: BTreeMap<&'static str, i64> = BTreeMap::from([
        ("elderly", 0),
        ("disabled", 0),
        ("bedridden", 0),
        ("low_income", 0),
    ]);

    {
        let mut stmt = conn.prepare(
            "SELECT gender, birth_date, vulnerability_flags FROM residents WHERE status = 'active'",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<String>>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?;

        for row in rows {
            let (gender, birth_date, flags_raw) = row?;
            match gender.as_str() {
                "male" => male_count += 1,
                "female" => female_count += 1,
                _ => other_gender_count += 1,
            }
            let age = calculate_age_years(birth_date.as_deref(), today);
            let band_key = match classify_age_band(age) {
                AgeBand::ChildUnder6 => "child_under_6",
                AgeBand::SchoolAge6To14 => "school_age_6_to_14",
                AgeBand::WorkingAge15To59 => "working_age_15_to_59",
                AgeBand::Elderly60Plus => "elderly_60_plus",
                AgeBand::Unknown => "unknown",
            };
            *band_counts.entry(band_key).or_insert(0) += 1;

            let flags: Vec<String> = serde_json::from_str(&flags_raw).unwrap_or_default();
            for f in flags {
                if let Some(entry) = vuln_counts.get_mut(f.as_str()) {
                    *entry += 1;
                }
            }
        }
    }

    let by_age_band = vec![
        LabelCountDto {
            key: "child_under_6".into(),
            label: AgeBand::ChildUnder6.label_th().into(),
            count: band_counts["child_under_6"],
        },
        LabelCountDto {
            key: "school_age_6_to_14".into(),
            label: AgeBand::SchoolAge6To14.label_th().into(),
            count: band_counts["school_age_6_to_14"],
        },
        LabelCountDto {
            key: "working_age_15_to_59".into(),
            label: AgeBand::WorkingAge15To59.label_th().into(),
            count: band_counts["working_age_15_to_59"],
        },
        LabelCountDto {
            key: "elderly_60_plus".into(),
            label: AgeBand::Elderly60Plus.label_th().into(),
            count: band_counts["elderly_60_plus"],
        },
        LabelCountDto {
            key: "unknown".into(),
            label: AgeBand::Unknown.label_th().into(),
            count: band_counts["unknown"],
        },
    ];

    let by_vulnerability = vec![
        LabelCountDto {
            key: "elderly".into(),
            label: "ผู้สูงอายุต้องดูแลพิเศษ".into(),
            count: vuln_counts["elderly"],
        },
        LabelCountDto {
            key: "disabled".into(),
            label: "ผู้พิการ".into(),
            count: vuln_counts["disabled"],
        },
        LabelCountDto {
            key: "bedridden".into(),
            label: "ผู้ป่วยติดเตียง".into(),
            count: vuln_counts["bedridden"],
        },
        LabelCountDto {
            key: "low_income".into(),
            label: "ผู้มีรายได้น้อย / สวัสดิการ".into(),
            count: vuln_counts["low_income"],
        },
    ];

    Ok(DemographicReportDto {
        total_households,
        total_active_residents,
        male_count,
        female_count,
        other_gender_count,
        by_zone,
        by_age_band,
        by_vulnerability,
    })
}

#[tauri::command]
pub fn save_export_file(
    state: State<'_, AppState>,
    filename: String,
    bytes: Vec<u8>,
) -> AppResult<String> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;

    let safe_name = Path::new(&filename)
        .file_name()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.contains(".."))
        .ok_or_else(|| AppError::Validation("ชื่อไฟล์ส่งออกไม่ถูกต้อง".into()))?;

    let ext = Path::new(safe_name)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    match ext.as_str() {
        "pdf" => {
            let _ = require_any_permission(
                &state,
                &conn,
                &[
                    "certificates.view",
                    "certificates.issue",
                    "households.view",
                    "water.view",
                    "water.bills.pay",
                    "water.reports.export",
                    "shop.pos",
                    "shop.members.view",
                    "shop.coupons.manage",
                    "shop.dividends.manage",
                    "shop.sales.view",
                    "shop.reports.view",
                    "shop.reports.export",
                ],
            )?;
        }
        "xlsx" | "csv" => {
            let _ = require_any_permission(
                &state,
                &conn,
                &[
                    "reports.export",
                    "water.reports.export",
                    "shop.members.view",
                    "shop.coupons.manage",
                    "shop.dividends.manage",
                    "shop.sales.view",
                    "shop.reports.view",
                    "shop.reports.export",
                ],
            )?;
        }
        _ => {
            return Err(AppError::Validation(
                "รองรับเฉพาะไฟล์ .pdf, .xlsx และ .csv เท่านั้น".into(),
            ));
        }
    }

    let target = state.paths.exports_dir.join(safe_name);
    fs::write(&target, bytes)?;
    let canonical = fs::canonicalize(&target)?;
    Ok(canonical.to_string_lossy().to_string())
}

#[tauri::command]
pub fn open_file_in_os(state: State<'_, AppState>, path: String) -> AppResult<()> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let _ = require_any_permission(
        &state,
        &conn,
        &[
            "certificates.view",
            "households.view",
            "reports.export",
            "water.view",
            "water.reports.export",
            "shop.pos",
            "shop.members.view",
            "shop.coupons.manage",
            "shop.dividends.manage",
            "shop.sales.view",
            "shop.reports.view",
            "shop.reports.export",
        ],
    )?;

    let canonical_exports = fs::canonicalize(&state.paths.exports_dir)?;
    let canonical_target = fs::canonicalize(Path::new(&path))
        .map_err(|_| AppError::NotFound("ไม่พบไฟล์ที่ต้องการเปิด".into()))?;

    if !canonical_target.starts_with(&canonical_exports) {
        return Err(AppError::Forbidden(
            "ไม่อนุญาตให้เปิดไฟล์นอกโฟลเดอร์ exports".into(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        let clean_win_path = canonical_target
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_string();
        Command::new("explorer").arg(&clean_win_path).spawn()?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(&canonical_target).spawn()?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open").arg(&canonical_target).spawn()?;
    }
    Ok(())
}
