use crate::error::{CoreError, CoreResult};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PromptPayTarget {
    /// Thai 10-digit mobile number formatted as `0066xxxxxxxxx` (sub-tag `01`)
    Mobile(String),
    /// 13-digit National ID / Tax ID (sub-tag `02`)
    NationalId(String),
    /// 15-digit e-Wallet ID (sub-tag `03`)
    EWallet(String),
}

impl PromptPayTarget {
    pub fn sub_tag(&self) -> &'static str {
        match self {
            Self::Mobile(_) => "01",
            Self::NationalId(_) => "02",
            Self::EWallet(_) => "03",
        }
    }

    pub fn value(&self) -> &str {
        match self {
            Self::Mobile(v) | Self::NationalId(v) | Self::EWallet(v) => v,
        }
    }
}

/// Validates and normalizes a Thai PromptPay receiver ID.
/// Accepts digits with optional spaces or hyphens:
/// - 10-digit mobile starting with `0` (e.g. `081-234-5678`)
/// - 13-digit National ID / Tax ID
/// - 15-digit e-Wallet ID
pub fn validate_promptpay_id(raw: &str) -> CoreResult<PromptPayTarget> {
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() == 10 && digits.starts_with('0') {
        Ok(PromptPayTarget::Mobile(format!("0066{}", &digits[1..])))
    } else if digits.len() == 13 {
        Ok(PromptPayTarget::NationalId(digits))
    } else if digits.len() == 15 {
        Ok(PromptPayTarget::EWallet(digits))
    } else {
        Err(CoreError::Validation(
            "รหัสพร้อมเพย์ไม่ถูกต้อง (รองรับเบอร์มือถือ 10 หลัก, เลขประจำตัวประชาชน/นิติบุคคล 13 หลัก หรือ e-Wallet 15 หลัก)"
                .into(),
        ))
    }
}

fn tlv(tag: &str, value: &str) -> String {
    format!("{tag}{:02}{value}", value.len())
}

/// Computes CRC16-CCITT (polynomial `0x1021`, initial value `0xFFFF`).
pub fn crc16_ccitt(data: &[u8]) -> u16 {
    let mut crc: u16 = 0xffff;
    for &byte in data {
        crc ^= (byte as u16) << 8;
        for _ in 0..8 {
            if (crc & 0x8000) != 0 {
                crc = (crc << 1) ^ 0x1021;
            } else {
                crc <<= 1;
            }
        }
    }
    crc
}

/// Builds an EMVCo-compliant Thai PromptPay QR payload string.
/// When `amount_thb` is `Some(amount > 0)`, emits a dynamic QR (`010212`) with Tag `54` formatted to 2 decimals.
pub fn build_promptpay_emv_payload(
    promptpay_id: &str,
    amount_thb: Option<f64>,
) -> CoreResult<String> {
    let target = validate_promptpay_id(promptpay_id)?;
    let merchant_sub = format!(
        "{}{}",
        tlv("00", "A000000677010111"),
        tlv(target.sub_tag(), target.value())
    );

    let mut payload = String::new();
    payload.push_str(&tlv("00", "01")); // Payload Format Indicator
    let is_dynamic = matches!(amount_thb, Some(a) if a > 0.0);
    payload.push_str(&tlv("01", if is_dynamic { "12" } else { "11" }));
    payload.push_str(&tlv("29", &merchant_sub));
    payload.push_str(&tlv("58", "TH"));
    payload.push_str(&tlv("53", "764")); // THB (ISO 4217)

    if let Some(amount) = amount_thb {
        if !amount.is_finite() || amount < 0.0 {
            return Err(CoreError::Validation(
                "จำนวนเงินสำหรับ PromptPay QR ไม่ถูกต้อง".into(),
            ));
        }
        if amount > 0.0 {
            let formatted = format!("{amount:.2}");
            payload.push_str(&tlv("54", &formatted));
        }
    }

    payload.push_str("6304");
    let crc = crc16_ccitt(payload.as_bytes());
    payload.push_str(&format!("{crc:04X}"));
    Ok(payload)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_mobile_national_id_and_ewallet() {
        assert_eq!(
            validate_promptpay_id("081-234-5678").unwrap(),
            PromptPayTarget::Mobile("0066812345678".into())
        );
        assert_eq!(
            validate_promptpay_id("1-2345-67890-12-3").unwrap(),
            PromptPayTarget::NationalId("1234567890123".into())
        );
        assert_eq!(
            validate_promptpay_id("123456789012345").unwrap(),
            PromptPayTarget::EWallet("123456789012345".into())
        );
        assert!(validate_promptpay_id("12345").is_err());
    }

    #[test]
    fn builds_valid_emvco_payload_with_crc() {
        let static_qr = build_promptpay_emv_payload("0812345678", None).unwrap();
        assert!(static_qr.starts_with("000201010211"));
        assert!(static_qr.contains("A000000677010111"));
        assert!(static_qr.contains("01130066812345678"));
        assert!(static_qr.contains("5303764"));
        assert!(static_qr.contains("5802TH"));
        assert!(!static_qr.contains("540"));
        assert_eq!(static_qr.len() >= 50, true);

        let body = &static_qr[..static_qr.len() - 4];
        let expected_crc = format!("{:04X}", crc16_ccitt(body.as_bytes()));
        assert!(static_qr.ends_with(&expected_crc));

        let dynamic_qr = build_promptpay_emv_payload("0812345678", Some(125.5)).unwrap();
        assert!(dynamic_qr.starts_with("000201010212"));
        assert!(dynamic_qr.contains("5406125.50"));
        let dyn_body = &dynamic_qr[..dynamic_qr.len() - 4];
        let dyn_crc = format!("{:04X}", crc16_ccitt(dyn_body.as_bytes()));
        assert!(dynamic_qr.ends_with(&dyn_crc));
    }
}
