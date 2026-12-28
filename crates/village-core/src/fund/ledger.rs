use crate::{CoreError, CoreResult};
use super::models::{AccountCode, JournalEntrySpec, JournalLineSpec};
use super::money::{checked_add_satang, require_positive_satang};

/// Validate that a Double-Entry journal is strictly balanced (`SUM(debit) == SUM(credit) > 0`)
/// and that every line is exclusively Debit or Credit (Confirmed Q19).
pub fn validate_journal_entry(entry: &JournalEntrySpec) -> CoreResult<i64> {
    if entry.lines.len() < 2 {
        return Err(CoreError::Validation(
            "รายการบัญชีคู่ต้องมีอย่างน้อย 2 บรรทัด (เดบิตและเครดิต)".into(),
        ));
    }

    let mut total_debit: i64 = 0;
    let mut total_credit: i64 = 0;

    for line in &entry.lines {
        if line.debit_satang < 0 || line.credit_satang < 0 {
            return Err(CoreError::Validation(
                "ยอดเดบิตและเครดิตต้องไม่ติดลบ".into(),
            ));
        }
        let has_dr = line.debit_satang > 0;
        let has_cr = line.credit_satang > 0;
        if has_dr == has_cr {
            return Err(CoreError::Validation(
                "แต่ละบรรทัดบัญชีต้องมียอดเดบิตหรือเครดิตเพียงด้านเดียวและมากกว่า 0".into(),
            ));
        }
        total_debit = checked_add_satang(total_debit, line.debit_satang)?;
        total_credit = checked_add_satang(total_credit, line.credit_satang)?;
    }

    if total_debit == 0 || total_debit != total_credit {
        return Err(CoreError::Validation(format!(
            "รายการบัญชีคู่ไม่สมดุล (เดบิต {} สตางค์ != เครดิต {} สตางค์)",
            total_debit, total_credit
        )));
    }

    Ok(total_debit)
}

/// Build an immutable mirror Reversal Entry swapping Debit <-> Credit (Confirmed Q27).
pub fn build_reversal_entry(
    original: &JournalEntrySpec,
    reason: &str,
) -> CoreResult<JournalEntrySpec> {
    validate_journal_entry(original)?;
    let trimmed = reason.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation(
            "กรุณาระบุเหตุผลในการกลับรายการธุรกรรม".into(),
        ));
    }

    let reversed_lines = original
        .lines
        .iter()
        .map(|l| JournalLineSpec {
            account_code: l.account_code,
            debit_satang: l.credit_satang,
            credit_satang: l.debit_satang,
        })
        .collect();

    let spec = JournalEntrySpec {
        description: format!("กลับรายการ: {} (เหตุผล: {})", original.description, trimmed),
        lines: reversed_lines,
    };
    validate_journal_entry(&spec)?;
    Ok(spec)
}

pub fn cash_or_bank_account(is_bank: bool) -> AccountCode {
    if is_bank {
        AccountCode::FundBank
    } else {
        AccountCode::CashOnHand
    }
}

pub fn build_deposit_journal(
    is_bank: bool,
    amount_satang: i64,
    description: impl Into<String>,
) -> CoreResult<JournalEntrySpec> {
    require_positive_satang(amount_satang, "ยอดเงินฝาก")?;
    let spec = JournalEntrySpec {
        description: description.into(),
        lines: vec![
            JournalLineSpec {
                account_code: cash_or_bank_account(is_bank),
                debit_satang: amount_satang,
                credit_satang: 0,
            },
            JournalLineSpec {
                account_code: AccountCode::MemberDeposits,
                debit_satang: 0,
                credit_satang: amount_satang,
            },
        ],
    };
    validate_journal_entry(&spec)?;
    Ok(spec)
}

pub fn build_withdrawal_journal(
    is_bank: bool,
    amount_satang: i64,
    description: impl Into<String>,
) -> CoreResult<JournalEntrySpec> {
    require_positive_satang(amount_satang, "ยอดถอนเงิน")?;
    let spec = JournalEntrySpec {
        description: description.into(),
        lines: vec![
            JournalLineSpec {
                account_code: AccountCode::MemberDeposits,
                debit_satang: amount_satang,
                credit_satang: 0,
            },
            JournalLineSpec {
                account_code: cash_or_bank_account(is_bank),
                debit_satang: 0,
                credit_satang: amount_satang,
            },
        ],
    };
    validate_journal_entry(&spec)?;
    Ok(spec)
}

pub fn build_capital_injection_journal(
    is_bank: bool,
    is_donation: bool,
    amount_satang: i64,
    description: impl Into<String>,
) -> CoreResult<JournalEntrySpec> {
    require_positive_satang(amount_satang, "ยอดเพิ่มทุนกองทุน")?;
    let equity = if is_donation {
        AccountCode::DonationsGrants
    } else {
        AccountCode::FundCapital
    };
    let spec = JournalEntrySpec {
        description: description.into(),
        lines: vec![
            JournalLineSpec {
                account_code: cash_or_bank_account(is_bank),
                debit_satang: amount_satang,
                credit_satang: 0,
            },
            JournalLineSpec {
                account_code: equity,
                debit_satang: 0,
                credit_satang: amount_satang,
            },
        ],
    };
    validate_journal_entry(&spec)?;
    Ok(spec)
}

pub fn build_capital_withdrawal_journal(
    is_bank: bool,
    amount_satang: i64,
    description: impl Into<String>,
) -> CoreResult<JournalEntrySpec> {
    require_positive_satang(amount_satang, "ยอดลดทุนกองทุน")?;
    let spec = JournalEntrySpec {
        description: description.into(),
        lines: vec![
            JournalLineSpec {
                account_code: AccountCode::FundCapital,
                debit_satang: amount_satang,
                credit_satang: 0,
            },
            JournalLineSpec {
                account_code: cash_or_bank_account(is_bank),
                debit_satang: 0,
                credit_satang: amount_satang,
            },
        ],
    };
    validate_journal_entry(&spec)?;
    Ok(spec)
}

pub fn build_deposit_interest_journal(
    net_interest_satang: i64,
    description: impl Into<String>,
) -> CoreResult<JournalEntrySpec> {
    require_positive_satang(net_interest_satang, "ยอดดอกเบี้ยเงินฝาก")?;
    let spec = JournalEntrySpec {
        description: description.into(),
        lines: vec![
            JournalLineSpec {
                account_code: AccountCode::DepositInterestExpense,
                debit_satang: net_interest_satang,
                credit_satang: 0,
            },
            JournalLineSpec {
                account_code: AccountCode::MemberDeposits,
                debit_satang: 0,
                credit_satang: net_interest_satang,
            },
        ],
    };
    validate_journal_entry(&spec)?;
    Ok(spec)
}

pub fn build_loan_disbursement_journal(
    credit_account: AccountCode,
    principal_satang: i64,
    description: impl Into<String>,
) -> CoreResult<JournalEntrySpec> {
    require_positive_satang(principal_satang, "ยอดเบิกจ่ายเงินกู้")?;
    if !matches!(
        credit_account,
        AccountCode::CashOnHand | AccountCode::FundBank | AccountCode::MemberDeposits
    ) {
        return Err(CoreError::Validation(
            "ช่องทางเบิกจ่ายเงินกู้ต้องเป็นเงินสด ธนาคาร หรือบัญชีเงินฝากสมาชิกเท่านั้น".into(),
        ));
    }
    let spec = JournalEntrySpec {
        description: description.into(),
        lines: vec![
            JournalLineSpec {
                account_code: AccountCode::LoanPrincipalReceivable,
                debit_satang: principal_satang,
                credit_satang: 0,
            },
            JournalLineSpec {
                account_code: credit_account,
                debit_satang: 0,
                credit_satang: principal_satang,
            },
        ],
    };
    validate_journal_entry(&spec)?;
    Ok(spec)
}

#[allow(clippy::too_many_arguments)]
pub fn build_loan_repayment_journal(
    debit_account: AccountCode,
    total_cash_received_satang: i64,
    prior_advance_applied_satang: i64,
    alloc_penalty_satang: i64,
    alloc_interest_satang: i64,
    alloc_principal_satang: i64,
    new_advance_added_satang: i64,
    description: impl Into<String>,
) -> CoreResult<JournalEntrySpec> {
    let mut lines = Vec::new();

    if total_cash_received_satang > 0 {
        lines.push(JournalLineSpec {
            account_code: debit_account,
            debit_satang: total_cash_received_satang,
            credit_satang: 0,
        });
    }
    if prior_advance_applied_satang > 0 {
        lines.push(JournalLineSpec {
            account_code: AccountCode::LoanAdvanceLiability,
            debit_satang: prior_advance_applied_satang,
            credit_satang: 0,
        });
    }
    if alloc_penalty_satang > 0 {
        lines.push(JournalLineSpec {
            account_code: AccountCode::LatePenaltyIncome,
            debit_satang: 0,
            credit_satang: alloc_penalty_satang,
        });
    }
    if alloc_interest_satang > 0 {
        lines.push(JournalLineSpec {
            account_code: AccountCode::LoanInterestIncome,
            debit_satang: 0,
            credit_satang: alloc_interest_satang,
        });
    }
    if alloc_principal_satang > 0 {
        lines.push(JournalLineSpec {
            account_code: AccountCode::LoanPrincipalReceivable,
            debit_satang: 0,
            credit_satang: alloc_principal_satang,
        });
    }
    if new_advance_added_satang > 0 {
        lines.push(JournalLineSpec {
            account_code: AccountCode::LoanAdvanceLiability,
            debit_satang: 0,
            credit_satang: new_advance_added_satang,
        });
    }

    let spec = JournalEntrySpec {
        description: description.into(),
        lines,
    };
    validate_journal_entry(&spec)?;
    Ok(spec)
}

pub fn build_entry_fee_journal(
    is_bank: bool,
    amount_satang: i64,
    description: impl Into<String>,
) -> CoreResult<JournalEntrySpec> {
    require_positive_satang(amount_satang, "ค่าธรรมเนียมแรกเข้า")?;
    let spec = JournalEntrySpec {
        description: description.into(),
        lines: vec![
            JournalLineSpec {
                account_code: cash_or_bank_account(is_bank),
                debit_satang: amount_satang,
                credit_satang: 0,
            },
            JournalLineSpec {
                account_code: AccountCode::EntryFeeIncome,
                debit_satang: 0,
                credit_satang: amount_satang,
            },
        ],
    };
    validate_journal_entry(&spec)?;
    Ok(spec)
}

pub fn build_operating_expense_journal(
    is_bank: bool,
    amount_satang: i64,
    description: impl Into<String>,
) -> CoreResult<JournalEntrySpec> {
    require_positive_satang(amount_satang, "ค่าใช้จ่ายดำเนินงาน")?;
    let spec = JournalEntrySpec {
        description: description.into(),
        lines: vec![
            JournalLineSpec {
                account_code: AccountCode::OperatingExpense,
                debit_satang: amount_satang,
                credit_satang: 0,
            },
            JournalLineSpec {
                account_code: cash_or_bank_account(is_bank),
                debit_satang: 0,
                credit_satang: amount_satang,
            },
        ],
    };
    validate_journal_entry(&spec)?;
    Ok(spec)
}

pub fn build_cash_transfer_journal(
    from_is_bank: bool,
    to_is_bank: bool,
    amount_satang: i64,
    description: impl Into<String>,
) -> CoreResult<JournalEntrySpec> {
    require_positive_satang(amount_satang, "ยอดโอนย้ายบัญชี")?;
    let spec = JournalEntrySpec {
        description: description.into(),
        lines: vec![
            JournalLineSpec {
                account_code: cash_or_bank_account(to_is_bank),
                debit_satang: amount_satang,
                credit_satang: 0,
            },
            JournalLineSpec {
                account_code: cash_or_bank_account(from_is_bank),
                debit_satang: 0,
                credit_satang: amount_satang,
            },
        ],
    };
    validate_journal_entry(&spec)?;
    Ok(spec)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_balanced_and_unbalanced_journal_validation() {
        let ok = build_deposit_journal(false, 100_000, "รับฝากเงินสด").unwrap();
        assert_eq!(validate_journal_entry(&ok).unwrap(), 100_000);

        let unbalanced = JournalEntrySpec {
            description: "ไม่สมดุล".into(),
            lines: vec![
                JournalLineSpec {
                    account_code: AccountCode::CashOnHand,
                    debit_satang: 100_000,
                    credit_satang: 0,
                },
                JournalLineSpec {
                    account_code: AccountCode::MemberDeposits,
                    debit_satang: 0,
                    credit_satang: 99_999,
                },
            ],
        };
        assert!(validate_journal_entry(&unbalanced).is_err());
    }

    #[test]
    fn test_reversal_swaps_debit_and_credit() {
        let orig = build_loan_disbursement_journal(
            AccountCode::MemberDeposits,
            500_000,
            "เบิกจ่ายเงินกู้เข้าบัญชีเงินฝาก",
        )
        .unwrap();
        let rev = build_reversal_entry(&orig, "บันทึกผิดสัญญา").unwrap();
        assert_eq!(rev.lines[0].credit_satang, 500_000);
        assert_eq!(rev.lines[1].debit_satang, 500_000);
        assert!(build_reversal_entry(&orig, "   ").is_err());
    }

    #[test]
    fn test_loan_repayment_multi_line_journal_with_advance() {
        let j = build_loan_repayment_journal(
            AccountCode::FundBank,
            600_000, // cash received
            0,       // prior advance applied
            5_000,   // penalty
            30_000,  // interest
            500_000, // principal
            65_000,  // overpayment held as advance installment
            "รับชำระค่างวดและพักยอดชำระล่วงหน้า",
        )
        .unwrap();
        assert_eq!(validate_journal_entry(&j).unwrap(), 600_000);
    }
}
