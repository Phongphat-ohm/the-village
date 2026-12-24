use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use serde::{Deserialize, Serialize};

use crate::error::{CoreError, CoreResult};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "code", rename_all = "snake_case")]
pub enum WaterScanTarget {
    Meter(String),
    Bill(String),
}

fn is_forbidden_ipv4(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        // CGNAT 100.64.0.0/10
        || (octets[0] == 100 && (64..=127).contains(&octets[1]))
}

fn is_forbidden_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_forbidden_ipv4(v4);
    }
    let seg0 = ip.segments()[0];
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        // Unique local fc00::/7
        || (seg0 & 0xfe00) == 0xfc00
        // Link-local fe80::/10
        || (seg0 & 0xffc0) == 0xfe80
}

/// Validates that a URL is a real public HTTPS domain (never HTTP, localhost, LAN IP, or `.local`/`.lan`).
/// Returns the normalized base URL without trailing slash (e.g. `https://water.example.org`).
pub fn validate_public_https_domain(raw: &str) -> CoreResult<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(CoreError::Validation(
            "กรุณาระบุ Public HTTPS Domain (เช่น https://water.village.org)".into(),
        ));
    }

    let lower = trimmed.to_ascii_lowercase();
    let rest = lower.strip_prefix("https://").ok_or_else(|| {
        CoreError::Validation(
            "ระบบสแกนค่าน้ำบังคับใช้ HTTPS ผ่าน Public Domain เท่านั้น (ต้องขึ้นต้นด้วย https://)".into(),
        )
    })?;

    if rest.is_empty()
        || rest.contains('/')
        || rest.contains('?')
        || rest.contains('#')
        || rest.contains('@')
        || rest.contains(char::is_whitespace)
    {
        return Err(CoreError::Validation(
            "รูปแบบ PUBLIC_BASE_URL ไม่ถูกต้อง (ให้ระบุเฉพาะ https://<domain> โดยไม่มี path หรือ query)"
                .into(),
        ));
    }

    // Separate optional port (reject non-numeric ports, disallow bare IPv6 literals)
    let (host, port_opt) = if rest.starts_with('[') {
        return Err(CoreError::Validation(
            "ไม่อนุญาตให้ใช้ IPv6 literal ต้องใช้ชื่อโดเมนสาธารณะเท่านั้น".into(),
        ));
    } else if let Some((h, p)) = rest.rsplit_once(':') {
        let port: u16 = p.parse().map_err(|_| {
            CoreError::Validation("พอร์ตใน PUBLIC_BASE_URL ไม่ถูกต้อง".into())
        })?;
        if port == 0 {
            return Err(CoreError::Validation("พอร์ตใน PUBLIC_BASE_URL ไม่ถูกต้อง".into()));
        }
        (h, Some(port))
    } else {
        (rest, None)
    };

    let host_lower = host.to_ascii_lowercase();
    if host_lower.is_empty() || host_lower.starts_with('.') || host_lower.ends_with('.') {
        return Err(CoreError::Validation("ชื่อโดเมนไม่ถูกต้อง".into()));
    }

    if host_lower == "localhost"
        || host_lower.ends_with(".localhost")
        || host_lower.ends_with(".local")
        || host_lower.ends_with(".lan")
        || host_lower.ends_with(".internal")
        || host_lower.ends_with(".home.arpa")
    {
        return Err(CoreError::Validation(
            "ไม่อนุญาตให้ใช้ localhost หรือโดเมนภายใน LAN (.local / .lan / .internal)".into(),
        ));
    }

    if let Ok(ip) = host_lower.parse::<IpAddr>() {
        let forbidden = match ip {
            IpAddr::V4(v4) => is_forbidden_ipv4(v4) || true,
            IpAddr::V6(v6) => is_forbidden_ipv6(v6) || true,
        };
        if forbidden {
            return Err(CoreError::Validation(
                "ไม่อนุญาตให้ใช้ IP Address โดยตรง กรุณาใช้ Public HTTPS Domain (เช่น https://water.village.org)".into(),
            ));
        }
    }

    if !host_lower.contains('.') {
        return Err(CoreError::Validation(
            "ชื่อโดเมนต้องเป็น FQDN สาธารณะ (มีนามสกุลโดเมน เช่น .com, .org, .th)".into(),
        ));
    }

    for label in host_lower.split('.') {
        if label.is_empty()
            || label.len() > 63
            || label.starts_with('-')
            || label.ends_with('-')
            || !label
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return Err(CoreError::Validation(format!(
                "ชื่อโดเมนไม่ถูกต้อง: {host_lower}"
            )));
        }
    }

    let normalized = match port_opt {
        Some(443) | None => format!("https://{host_lower}"),
        Some(p) => format!("https://{host_lower}:{p}"),
    };
    Ok(normalized)
}

fn extract_query_param(query: &str, key: &str) -> Option<String> {
    let prefix = format!("{key}=");
    for pair in query.split('&') {
        if let Some(val) = pair.strip_prefix(&prefix) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

/// Parses a scanned QR/barcode string from camera or USB scanner into a meter or bill lookup target.
///
/// Supported formats:
/// 1. Public domain URL: `https://<domain>/scan?m=<meter_code>` or `https://<domain>/scan?b=<bill_no>`
/// 2. Legacy water receipt QR: `WATER|<bill_no>|...`
/// 3. Direct meter code: `M-...` / `WM-...`
/// 4. Direct bill number: `WBL-...`
pub fn parse_water_scan_code(raw: &str) -> CoreResult<WaterScanTarget> {
    let s = raw.trim();
    if s.is_empty() {
        return Err(CoreError::Validation("ไม่พบรหัสจาก QR Code / บาร์โค้ด".into()));
    }

    // Format 1: URL containing ?m=... or ?b=...
    if s.starts_with("https://") || s.starts_with("http://") {
        let query = s
            .split_once('?')
            .map(|(_, q)| q.split('#').next().unwrap_or(q))
            .unwrap_or("");
        if let Some(meter_code) = extract_query_param(query, "m") {
            return Ok(WaterScanTarget::Meter(meter_code.to_ascii_uppercase()));
        }
        if let Some(bill_no) = extract_query_param(query, "b") {
            return Ok(WaterScanTarget::Bill(bill_no.to_ascii_uppercase()));
        }
        return Err(CoreError::Validation(
            "URL ใน QR Code ไม่มีพารามิเตอร์มิเตอร์ (?m=) หรือบิลค่าน้ำ (?b=)".into(),
        ));
    }

    // Format 2: Legacy pipe format `WATER|<bill_no>|...`
    if let Some(rest) = s.strip_prefix("WATER|") {
        let bill_no = rest.split('|').next().unwrap_or("").trim();
        if !bill_no.is_empty() {
            return Ok(WaterScanTarget::Bill(bill_no.to_ascii_uppercase()));
        }
    }

    // Format 3 & 4: Direct code
    let upper = s.to_ascii_uppercase();
    if upper.starts_with("WBL-") {
        return Ok(WaterScanTarget::Bill(upper));
    }
    if upper.starts_with("WM-") || upper.starts_with("M-") || upper.starts_with("MTR-") {
        return Ok(WaterScanTarget::Meter(upper));
    }

    // Default fallback: if alphanumeric with hyphen, treat as meter code if no bill prefix
    Err(CoreError::Validation(format!(
        "ไม่รู้จักรูปแบบรหัส \"{s}\" (รองรับรหัสมิเตอร์ WM-/M-, เลขบิล WBL-, WATER|... หรือ URL /scan?m=... / ?b=...)"
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_valid_public_https_domains() {
        assert_eq!(
            validate_public_https_domain("https://water.banmai.org/").unwrap(),
            "https://water.banmai.org"
        );
        assert_eq!(
            validate_public_https_domain("HTTPS://Village.Example.TH:443").unwrap(),
            "https://village.example.th"
        );
        assert_eq!(
            validate_public_https_domain("https://app.my-village.go.th:8443").unwrap(),
            "https://app.my-village.go.th:8443"
        );
    }

    #[test]
    fn rejects_http_lan_and_localhost() {
        for bad in [
            "",
            "http://water.banmai.org",
            "https://localhost",
            "https://localhost:8080",
            "https://127.0.0.1",
            "https://192.168.1.10",
            "https://10.0.0.5",
            "https://172.16.0.1",
            "https://100.64.0.2",
            "https://server.local",
            "https://server.lan",
            "https://village",
            "https://water.banmai.org/api",
            "https://[::1]",
        ] {
            assert!(
                validate_public_https_domain(bad).is_err(),
                "expected rejection for {bad}"
            );
        }
    }

    #[test]
    fn parses_all_supported_scan_formats() {
        assert_eq!(
            parse_water_scan_code("https://water.banmai.org/scan?m=wm-0001").unwrap(),
            WaterScanTarget::Meter("WM-0001".into())
        );
        assert_eq!(
            parse_water_scan_code("https://water.banmai.org/scan?b=wbl-256912-0001").unwrap(),
            WaterScanTarget::Bill("WBL-256912-0001".into())
        );
        assert_eq!(
            parse_water_scan_code("WATER|WBL-256912-0001|WM-0001|2569-12|125.00|unpaid").unwrap(),
            WaterScanTarget::Bill("WBL-256912-0001".into())
        );
        assert_eq!(
            parse_water_scan_code("wbl-256912-0099").unwrap(),
            WaterScanTarget::Bill("WBL-256912-0099".into())
        );
        assert_eq!(
            parse_water_scan_code("M-101").unwrap(),
            WaterScanTarget::Meter("M-101".into())
        );
        assert!(parse_water_scan_code("random-junk").is_err());
    }
}
