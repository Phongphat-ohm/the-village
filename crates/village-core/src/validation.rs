use chrono::NaiveDate;

use crate::error::{CoreError, CoreResult};

pub fn require_trimmed(value: &str, field_label: &str) -> CoreResult<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation(format!(
            "กรุณาระบุ{field_label}"
        )));
    }
    Ok(trimmed.to_string())
}

pub fn normalize_optional(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

pub fn normalize_upper_code(value: &str, field_label: &str) -> CoreResult<String> {
    let trimmed = require_trimmed(value, field_label)?.to_uppercase();
    if trimmed.len() > 24
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(CoreError::Validation(format!(
            "{field_label}ต้องเป็นตัวอักษรภาษาอังกฤษ ตัวเลข หรือ - _ ไม่เกิน 24 ตัวอักษร"
        )));
    }
    Ok(trimmed)
}

pub fn validate_iso_date(value: &str, field_label: &str) -> CoreResult<String> {
    let trimmed = value.trim();
    NaiveDate::parse_from_str(trimmed, "%Y-%m-%d").map_err(|_| {
        CoreError::Validation(format!("{field_label}ไม่ถูกต้อง (รูปแบบ YYYY-MM-DD)"))
    })?;
    Ok(trimmed.to_string())
}

/// Validates a Thai 13-digit National ID using the official Mod-11 checksum.
/// Returns `Ok(None)` when empty/blank (optional for residents without an ID).
pub fn validate_optional_thai_national_id(input: Option<&str>) -> CoreResult<Option<String>> {
    let Some(raw) = input.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() != 13 || raw.chars().any(|c| !c.is_ascii_digit() && c != '-' && c != ' ') {
        return Err(CoreError::Validation(
            "เลขประจำตัวประชาชนต้องเป็นตัวเลข 13 หลัก".into(),
        ));
    }
    if !is_valid_thai_national_id_checksum(&digits) {
        return Err(CoreError::Validation(
            "เลขประจำตัวประชาชน 13 หลักไม่ถูกต้องตามหลักตรวจสอบ (Checksum)".into(),
        ));
    }
    Ok(Some(digits))
}

pub fn is_valid_thai_national_id_checksum(digits: &str) -> bool {
    let bytes = digits.as_bytes();
    if bytes.len() != 13 || !bytes.iter().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let mut sum: u32 = 0;
    for (idx, b) in bytes[..12].iter().enumerate() {
        let digit = (b - b'0') as u32;
        sum += digit * (13 - idx as u32);
    }
    let expected = (11 - (sum % 11)) % 10;
    let actual = (bytes[12] - b'0') as u32;
    expected == actual
}

/// Masks a 13-digit Thai National ID for PDPA compliance: `x-xxxx-xxxxx-12-3`.
pub fn mask_thai_national_id(digits: &str) -> String {
    let clean: String = digits.chars().filter(|c| c.is_ascii_digit()).collect();
    if clean.len() == 13 {
        let last3 = &clean[10..13];
        format!("x-xxxx-xxxxx-{}-{}", &last3[0..2], &last3[2..3])
    } else if clean.is_empty() {
        String::new()
    } else {
        "x-xxxx-xxxxx-xx-x".to_string()
    }
}

pub fn format_thai_national_id(digits: &str) -> String {
    let clean: String = digits.chars().filter(|c| c.is_ascii_digit()).collect();
    if clean.len() == 13 {
        format!(
            "{}-{}-{}-{}-{}",
            &clean[0..1],
            &clean[1..5],
            &clean[5..10],
            &clean[10..12],
            &clean[12..13]
        )
    } else {
        clean
    }
}

pub fn validate_enum<'a>(value: &'a str, allowed: &[&str], field_label: &str) -> CoreResult<&'a str> {
    if allowed.contains(&value) {
        Ok(value)
    } else {
        Err(CoreError::Validation(format!(
            "ค่า{field_label}ไม่ถูกต้อง ({value})"
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thai_national_id_checksum_and_mask() {
        // 1100700000001 -> compute valid check digit:
        // 1*13 + 1*12 + 0 + 0 + 7*9 = 13 + 12 + 63 = 88; 88 % 11 = 0; (11 - 0) % 10 = 1
        let valid = "1-1007-00000-00-1";
        let normalized = validate_optional_thai_national_id(Some(valid)).unwrap().unwrap();
        assert_eq!(normalized, "1100700000001");
        assert_eq!(mask_thai_national_id(&normalized), "x-xxxx-xxxxx-00-1");
        assert_eq!(format_thai_national_id(&normalized), "1-1007-00000-00-1");

        // Invalid checksum
        assert!(validate_optional_thai_national_id(Some("1100700000002")).is_err());
        // Blank allowed
        assert_eq!(validate_optional_thai_national_id(Some("   ")).unwrap(), None);
        assert_eq!(validate_optional_thai_national_id(None).unwrap(), None);
    }

    #[test]
    fn code_and_date_validation() {
        assert_eq!(normalize_upper_code(" z01 ", "รหัสคุ้ม").unwrap(), "Z01");
        assert!(normalize_upper_code("คุ้ม 1", "รหัสคุ้ม").is_err());
        assert!(validate_iso_date("2026-12-24", "วันเกิด").is_ok());
        assert!(validate_iso_date("24/12/2569", "วันเกิด").is_err());
    }
}
