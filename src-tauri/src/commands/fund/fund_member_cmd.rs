use chrono::Utc;
use rusqlite::{params, Connection, Transaction};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;
use village_core::fund::build_entry_fee_journal;
use village_core::validation::validate_iso_date;

use crate::db::{next_running_code, with_transaction, write_audit_log};
use crate::error::{AppError, AppResult};
use crate::security::rbac::require_permission;
use crate::state::AppState;

use super::ledger_repo::{post_journal_entry, require_fund_access, require_fund_access_by_query};

#[derive(Debug, Clone, Serialize)]
pub struct FundResidentCandidateDto {
    pub resident_id: i64,
    pub resident_code: String,
    pub full_name: String,
    pub house_no: String,
    pub national_id_masked: String,
    pub phone: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct FundMemberDto {
    pub id: i64,
    pub uuid: String,
    pub fund_id: i64,
    pub resident_id: i64,
    pub resident_code: String,
    pub member_no: String,
    pub full_name: String,
    pub house_no: String,
    pub national_id_masked: String,
    pub phone: String,
    pub joined_date: String,
    pub status: String,
    pub exit_date: Option<String>,
    pub exit_reason: String,
    pub note: String,
    pub deposit_account_count: i64,
    pub total_deposit_satang: i64,
    pub active_loan_count: i64,
    pub active_guarantee_count: i64,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct EnrollFundMemberInput {
    pub fund_id: i64,
    pub resident_id: i64,
    pub joined_date: String,
    pub cash_account_id: Option<i64>,
    pub note: Option<String>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ChangeFundMemberStatusInput {
    pub member_id: i64,
    pub status: String,
    pub exit_date: Option<String>,
    pub reason: Option<String>,
}

#[tauri::command]
pub fn list_fund_resident_candidates(
    state: State<'_, AppState>,
    fund_id: i64,
) -> AppResult<Vec<FundResidentCandidateDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.members.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    let mut stmt = conn.prepare(
        "SELECT r.id, r.resident_code,
                r.title_name || r.first_name || ' ' || r.last_name,
                COALESCE(h.house_no, '-'),
                COALESCE(r.national_id_masked, ''),
                COALESCE(r.phone, '')
         FROM residents r
         LEFT JOIN households h ON h.id = r.household_id
         WHERE r.status = 'active'
           AND NOT EXISTS (
               SELECT 1 FROM fund_members fm
               WHERE fm.fund_id = ?1 AND fm.resident_id = r.id
           )
         ORDER BY r.resident_code ASC",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(FundResidentCandidateDto {
            resident_id: r.get(0)?,
            resident_code: r.get(1)?,
            full_name: r.get(2)?,
            house_no: r.get(3)?,
            national_id_masked: r.get(4)?,
            phone: r.get(5)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

#[tauri::command]
pub fn list_fund_members(state: State<'_, AppState>, fund_id: i64) -> AppResult<Vec<FundMemberDto>> {
    let conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.members.view")?;
    require_fund_access(&conn, &user, fund_id)?;
    query_fund_members(&conn, fund_id)
}

pub fn query_fund_members(conn: &Connection, fund_id: i64) -> AppResult<Vec<FundMemberDto>> {
    let mut stmt = conn.prepare(
        "SELECT fm.id, fm.uuid, fm.fund_id, fm.resident_id, r.resident_code, fm.member_no,
                r.title_name || r.first_name || ' ' || r.last_name,
                COALESCE(h.house_no, '-'),
                COALESCE(r.national_id_masked, ''),
                COALESCE(r.phone, ''),
                fm.joined_date, fm.status, fm.exit_date, fm.exit_reason, fm.note,
                (SELECT COUNT(*) FROM fund_deposit_accounts da WHERE da.member_id = fm.id AND da.status != 'closed'),
                (SELECT COALESCE(SUM(da.balance_satang), 0) FROM fund_deposit_accounts da WHERE da.member_id = fm.id AND da.status != 'closed'),
                (SELECT COUNT(*) FROM fund_loan_contracts lc WHERE lc.member_id = fm.id AND lc.status != 'closed'),
                (SELECT COUNT(*) FROM fund_loan_guarantors lg
                    JOIN fund_loan_contracts lc ON lc.id = lg.contract_id
                    WHERE lg.guarantor_member_id = fm.id AND lg.status = 'active' AND lc.status != 'closed'),
                fm.created_at
         FROM fund_members fm
         JOIN residents r ON r.id = fm.resident_id
         LEFT JOIN households h ON h.id = r.household_id
         WHERE fm.fund_id = ?1
         ORDER BY fm.member_no ASC",
    )?;
    let rows = stmt.query_map(params![fund_id], |r| {
        Ok(FundMemberDto {
            id: r.get(0)?,
            uuid: r.get(1)?,
            fund_id: r.get(2)?,
            resident_id: r.get(3)?,
            resident_code: r.get(4)?,
            member_no: r.get(5)?,
            full_name: r.get(6)?,
            house_no: r.get(7)?,
            national_id_masked: r.get(8)?,
            phone: r.get(9)?,
            joined_date: r.get(10)?,
            status: r.get(11)?,
            exit_date: r.get(12)?,
            exit_reason: r.get(13)?,
            note: r.get(14)?,
            deposit_account_count: r.get(15)?,
            total_deposit_satang: r.get(16)?,
            active_loan_count: r.get(17)?,
            active_guarantee_count: r.get(18)?,
            created_at: r.get(19)?,
        })
    })?;
    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

pub fn enroll_member_tx(
    tx: &Transaction<'_>,
    input: &EnrollFundMemberInput,
    actor_username: &str,
) -> AppResult<(i64, String)> {
    validate_iso_date(&input.joined_date, "วันที่สมัครสมาชิก")?;
    let note = input.note.clone().unwrap_or_default().trim().to_string();

    // Strictly verify resident exists and is active (Confirmed Q24)
    let res_status: String = tx
        .query_row(
            "SELECT status FROM residents WHERE id = ?1",
            params![input.resident_id],
            |r| r.get(0),
        )
        .map_err(|_| AppError::NotFound("ไม่พบข้อมูลลูกบ้านในทะเบียนประชากร".into()))?;
    if res_status != "active" {
        return Err(AppError::Validation(
            "ไม่สามารถรับสมัครลูกบ้านที่ย้ายออกหรือเสียชีวิตแล้วเข้ากองทุนได้".into(),
        ));
    }

    let entry_fee_satang: i64 = tx
        .query_row(
            "SELECT entry_fee_satang FROM fund_entities WHERE id = ?1",
            params![input.fund_id],
            |r| r.get(0),
        )
        .map_err(|_| AppError::NotFound("ไม่พบกองทุนที่เลือก".into()))?;

    let dup: i64 = tx.query_row(
        "SELECT COUNT(*) FROM fund_members WHERE fund_id = ?1 AND resident_id = ?2",
        params![input.fund_id, input.resident_id],
        |r| r.get(0),
    )?;
    if dup > 0 {
        return Err(AppError::Conflict(
            "ลูกบ้านรายนี้เป็นสมาชิกของกองทุนนี้อยู่แล้ว".into(),
        ));
    }

    let member_no = next_running_code(tx, "FM", false, 4)?;
    let now = Utc::now().to_rfc3339();
    tx.execute(
        "INSERT INTO fund_members (
            uuid, fund_id, resident_id, member_no, joined_date, status, note, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6, ?7, ?7)",
        params![
            Uuid::now_v7().to_string(),
            input.fund_id,
            input.resident_id,
            member_no,
            input.joined_date,
            note,
            now
        ],
    )?;
    let member_id = tx.last_insert_rowid();

    // Post optional entry fee journal (Confirmed Q6)
    if entry_fee_satang > 0 {
        let cash_id = input.cash_account_id.ok_or_else(|| {
            AppError::Validation(
                "กรุณาเลือกบัญชีเงินสด/ธนาคารสำหรับรับชำระค่าธรรมเนียมแรกเข้า".into(),
            )
        })?;
        let idemp = input
            .idempotency_key
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| {
                AppError::Validation("ต้องระบุ Idempotency Key สำหรับค่าธรรมเนียมแรกเข้า".into())
            })?;
        let (acct_type, is_active): (String, i64) = tx.query_row(
            "SELECT account_type, is_active FROM fund_cash_accounts WHERE id = ?1 AND fund_id = ?2",
            params![cash_id, input.fund_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if is_active == 0 {
            return Err(AppError::Validation("บัญชีรับเงินถูกปิดใช้งานแล้ว".into()));
        }
        let spec = build_entry_fee_journal(
            acct_type == "bank",
            entry_fee_satang,
            format!("ค่าธรรมเนียมแรกเข้าสมาชิก {}", member_no),
        )?;
        post_journal_entry(
            tx,
            input.fund_id,
            &input.joined_date,
            "entry_fee",
            &member_no,
            idemp,
            actor_username,
            None,
            &spec,
        )?;
        tx.execute(
            "UPDATE fund_cash_accounts SET balance_satang = balance_satang + ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
            params![entry_fee_satang, now, cash_id],
        )?;
    }

    write_audit_log(
        tx,
        actor_username,
        "FUND_MEMBER_ENROLL",
        "fund_members",
        &member_no,
        None,
        Some(&format!(
            "{{\"fund_id\":{},\"resident_id\":{},\"entry_fee_satang\":{}}}",
            input.fund_id, input.resident_id, entry_fee_satang
        )),
    )?;
    Ok((member_id, member_no))
}

#[tauri::command]
pub fn enroll_fund_member(
    state: State<'_, AppState>,
    input: EnrollFundMemberInput,
) -> AppResult<String> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.members.manage")?;
    require_fund_access(&conn, &user, input.fund_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "enroll_fund_member",
        &user.username,
        |tx| {
            let (_id, member_no) = enroll_member_tx(tx, &input, &user.username)?;
            Ok(member_no)
        },
    )
}

#[tauri::command]
pub fn update_fund_member_note(
    state: State<'_, AppState>,
    member_id: i64,
    note: String,
) -> AppResult<()> {
    let trimmed = note.trim().to_string();
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.members.manage")?;
    require_fund_access_by_query(&conn, &user, "SELECT fund_id FROM fund_members WHERE id = ?1", member_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "update_fund_member_note",
        &user.username,
        |tx| {
            let now = Utc::now().to_rfc3339();
            let affected = tx.execute(
                "UPDATE fund_members SET note = ?1, updated_at = ?2, version = version + 1 WHERE id = ?3",
                params![trimmed, now, member_id],
            )?;
            if affected == 0 {
                return Err(AppError::NotFound("ไม่พบข้อมูลสมาชิกกองทุน".into()));
            }
            write_audit_log(
                tx,
                &user.username,
                "FUND_MEMBER_UPDATE",
                "fund_members",
                &member_id.to_string(),
                None,
                Some(&serde_json::json!({ "note": trimmed }).to_string()),
            )?;
            Ok(())
        },
    )
}

/// Change member status enforcing the Clear-Before-Exit Guard (Confirmed Q8).
pub fn change_member_status_tx(
    tx: &Transaction<'_>,
    input: &ChangeFundMemberStatusInput,
    actor_username: &str,
) -> AppResult<()> {
    if !["active", "suspended", "resigned", "deceased"].contains(&input.status.as_str()) {
        return Err(AppError::Validation("สถานะสมาชิกไม่ถูกต้อง".into()));
    }

    let (old_status, member_no): (String, String) = tx
        .query_row(
            "SELECT status, member_no FROM fund_members WHERE id = ?1",
            params![input.member_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| AppError::NotFound("ไม่พบข้อมูลสมาชิกกองทุน".into()))?;

    let is_exit = input.status == "resigned" || input.status == "deceased";
    if is_exit {
        // Hard Clear-Before-Exit checks (Confirmed Q8)
        let dep_bal: i64 = tx.query_row(
            "SELECT COALESCE(SUM(balance_satang), 0) FROM fund_deposit_accounts WHERE member_id = ?1 AND status != 'closed'",
            params![input.member_id],
            |r| r.get(0),
        )?;
        if dep_bal > 0 {
            return Err(AppError::Validation(format!(
                "ไม่สามารถลาออก/พ้นสภาพได้ เนื่องจากยังมีเงินฝากคงเหลือ {:.2} บาท กรุณาปิดบัญชีเงินฝากก่อน",
                (dep_bal as f64) / 100.0
            )));
        }

        let open_loans: i64 = tx.query_row(
            "SELECT COUNT(*) FROM fund_loan_contracts WHERE member_id = ?1 AND status != 'closed'",
            params![input.member_id],
            |r| r.get(0),
        )?;
        if open_loans > 0 {
            return Err(AppError::Validation(format!(
                "ไม่สามารถลาออก/พ้นสภาพได้ เนื่องจากยังมีสัญญากู้ที่ไม่ปิดบัญชีจำนวน {} สัญญา",
                open_loans
            )));
        }

        let active_guarantees: i64 = tx.query_row(
            "SELECT COUNT(*) FROM fund_loan_guarantors lg
             JOIN fund_loan_contracts lc ON lc.id = lg.contract_id
             WHERE lg.guarantor_member_id = ?1 AND lg.status = 'active' AND lc.status != 'closed'",
            params![input.member_id],
            |r| r.get(0),
        )?;
        if active_guarantees > 0 {
            return Err(AppError::Validation(format!(
                "ไม่สามารถลาออก/พ้นสภาพได้ เนื่องจากยังติดภาระค้ำประกันสัญญาที่ยังไม่ปิดจำนวน {} สัญญา",
                active_guarantees
            )));
        }
    }

    let exit_date = if is_exit {
        let dt = input
            .exit_date
            .clone()
            .unwrap_or_else(|| Utc::now().format("%Y-%m-%d").to_string());
        validate_iso_date(&dt, "วันที่พ้นสภาพ")?;
        Some(dt)
    } else {
        None
    };
    let reason = input.reason.clone().unwrap_or_default().trim().to_string();
    let now = Utc::now().to_rfc3339();

    tx.execute(
        "UPDATE fund_members
         SET status = ?1, exit_date = ?2, exit_reason = ?3, updated_at = ?4, version = version + 1
         WHERE id = ?5",
        params![input.status, exit_date, reason, now, input.member_id],
    )?;

    write_audit_log(
        tx,
        actor_username,
        "FUND_MEMBER_STATUS",
        "fund_members",
        &member_no,
        Some(&format!("{{\"status\":\"{}\"}}", old_status)),
        Some(&format!("{{\"status\":\"{}\",\"reason\":\"{}\"}}", input.status, reason)),
    )?;
    Ok(())
}

#[tauri::command]
pub fn change_fund_member_status(
    state: State<'_, AppState>,
    input: ChangeFundMemberStatusInput,
) -> AppResult<()> {
    let mut conn = state
        .conn
        .lock()
        .map_err(|_| AppError::Database("db lock poisoned".into()))?;
    let user = require_permission(&state, &conn, "fund.members.manage")?;
    require_fund_access_by_query(&conn, &user, "SELECT fund_id FROM fund_members WHERE id = ?1", input.member_id)?;

    with_transaction(
        &mut conn,
        &state.paths.logs_dir,
        "change_fund_member_status",
        &user.username,
        |tx| change_member_status_tx(tx, &input, &user.username),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_connection;

    fn setup_db() -> (Connection, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("village_fund_mem_test_{}", Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let conn = open_connection(&dir.join("test.db")).unwrap();
        (conn, dir)
    }

    #[test]
    fn phase_f3_enroll_cross_fund_entry_fee_and_clear_before_exit_work() {
        let (mut conn, logs_dir) = setup_db();
        let now = Utc::now().to_rfc3339();

        // Seed zone, household, resident
        conn.execute("INSERT INTO zones (uuid, code, name, created_at, updated_at) VALUES ('z1', 'Z1', 'คุ้ม 1', ?1, ?1)", params![now]).unwrap();
        let zid = conn.last_insert_rowid();
        conn.execute("INSERT INTO households (uuid, household_code, house_no, zone_id, house_type, created_at, updated_at) VALUES ('h1', 'HH-1', '1/1', ?1, 'owned', ?2, ?2)", params![zid, now]).unwrap();
        let hid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO residents (uuid, resident_code, household_id, title_name, first_name, last_name, gender, relation_to_head, status, national_id_masked, created_at, updated_at)
             VALUES ('r1', 'RES-1', ?1, 'นาย', 'สมชาย', 'ใจดี', 'male', 'head', 'active', 'x-xxxx-xxxxx-12-3', ?2, ?2)",
            params![hid, now],
        ).unwrap();
        let rid = conn.last_insert_rowid();

        // Seed 2 funds (F1 has 100 THB entry fee; F2 has 0 THB)
        conn.execute("INSERT INTO fund_entities (uuid, code, name, entry_fee_satang, created_at, updated_at) VALUES ('f1', 'F1', 'กองทุน 1', 10000, ?1, ?1)", params![now]).unwrap();
        let f1 = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_cash_accounts (uuid, fund_id, code, name, account_type, balance_satang, created_at, updated_at) VALUES ('c1', ?1, 'CASH-01', 'เงินสด', 'cash', 0, ?2, ?2)", params![f1, now]).unwrap();
        let c1 = conn.last_insert_rowid();

        conn.execute("INSERT INTO fund_entities (uuid, code, name, entry_fee_satang, created_at, updated_at) VALUES ('f2', 'F2', 'กองทุน 2', 0, ?1, ?1)", params![now]).unwrap();
        let f2 = conn.last_insert_rowid();

        // Enroll in F1 with entry fee -> succeeds
        let (m1_id, _) = with_transaction(&mut conn, &logs_dir, "e1", "admin", |tx| {
            enroll_member_tx(
                tx,
                &EnrollFundMemberInput {
                    fund_id: f1,
                    resident_id: rid,
                    joined_date: "2026-01-01".into(),
                    cash_account_id: Some(c1),
                    note: None,
                    idempotency_key: Some("FEE-1".into()),
                },
                "admin",
            )
        })
        .unwrap();

        // Duplicate in F1 MUST fail
        let dup = with_transaction(&mut conn, &logs_dir, "e1_dup", "admin", |tx| {
            enroll_member_tx(
                tx,
                &EnrollFundMemberInput {
                    fund_id: f1,
                    resident_id: rid,
                    joined_date: "2026-01-01".into(),
                    cash_account_id: Some(c1),
                    note: None,
                    idempotency_key: Some("FEE-2".into()),
                },
                "admin",
            )
        });
        assert!(dup.is_err());

        // Same resident in F2 MUST succeed
        let ok_f2 = with_transaction(&mut conn, &logs_dir, "e2", "admin", |tx| {
            enroll_member_tx(
                tx,
                &EnrollFundMemberInput {
                    fund_id: f2,
                    resident_id: rid,
                    joined_date: "2026-01-01".into(),
                    cash_account_id: None,
                    note: None,
                    idempotency_key: None,
                },
                "admin",
            )
        });
        assert!(ok_f2.is_ok());

        // Verify entry fee posted to cash + balanced journal
        let cash_bal: i64 = conn.query_row("SELECT balance_satang FROM fund_cash_accounts WHERE id = ?1", params![c1], |r| r.get(0)).unwrap();
        assert_eq!(cash_bal, 10_000);
        let (dr, cr): (i64, i64) = conn.query_row("SELECT SUM(debit_satang), SUM(credit_satang) FROM fund_journal_lines", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!(dr, cr);
        assert_eq!(dr, 10_000);

        // Add deposit balance -> resignation MUST be blocked
        conn.execute("INSERT INTO fund_deposit_products (uuid, fund_id, code, name, archetype, created_at, updated_at) VALUES ('dp1', ?1, 'SAV', 'ออมทรัพย์', 'savings', ?2, ?2)", params![f1, now]).unwrap();
        let dpid = conn.last_insert_rowid();
        conn.execute("INSERT INTO fund_deposit_accounts (uuid, fund_id, member_id, product_id, account_no, balance_satang, status, opened_date, last_activity_date, created_at, updated_at) VALUES ('da1', ?1, ?2, ?3, 'DEP-1', 50000, 'open', '2026-01-01', '2026-01-01', ?4, ?4)", params![f1, m1_id, dpid, now]).unwrap();
        let da1 = conn.last_insert_rowid();

        let blocked_dep = with_transaction(&mut conn, &logs_dir, "exit1", "admin", |tx| {
            change_member_status_tx(
                tx,
                &ChangeFundMemberStatusInput {
                    member_id: m1_id,
                    status: "resigned".into(),
                    exit_date: Some("2026-02-01".into()),
                    reason: Some("ย้ายถิ่นฐาน".into()),
                },
                "admin",
            )
        });
        assert!(blocked_dep.is_err());

        // Clear deposit -> resignation succeeds
        conn.execute("UPDATE fund_deposit_accounts SET balance_satang = 0, status = 'closed' WHERE id = ?1", params![da1]).unwrap();
        let ok_exit = with_transaction(&mut conn, &logs_dir, "exit2", "admin", |tx| {
            change_member_status_tx(
                tx,
                &ChangeFundMemberStatusInput {
                    member_id: m1_id,
                    status: "resigned".into(),
                    exit_date: Some("2026-02-01".into()),
                    reason: Some("เคลียร์ยอดครบแล้ว".into()),
                },
                "admin",
            )
        });
        assert!(ok_exit.is_ok());
    }
}
