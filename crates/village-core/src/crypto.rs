use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, Mac};
use rand_core::{OsRng, RngCore};
use sha2::{Digest, Sha256};

use crate::error::{CoreError, CoreResult};
use crate::validation::mask_thai_national_id;

type HmacSha256 = Hmac<Sha256>;

const CIPHER_PREFIX: &str = "v1:";
const NONCE_LEN: usize = 12;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProtectedNationalId {
    pub encrypted: String,
    pub blind_index: String,
    pub masked: String,
}

/// Authenticated encryption (AES-256-GCM) + Keyed HMAC-SHA256 blind index for PDPA PII protection.
#[derive(Clone)]
pub struct PiiCipher {
    enc_key: [u8; 32],
    hmac_key: [u8; 32],
}

impl std::fmt::Debug for PiiCipher {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PiiCipher")
            .field("enc_key", &"[REDACTED]")
            .field("hmac_key", &"[REDACTED]")
            .finish()
    }
}

impl PiiCipher {
    /// Derives 32-byte AEAD and HMAC keys from high-entropy secret strings (each >= 32 chars).
    pub fn from_secrets(enc_secret: &str, hmac_secret: &str) -> CoreResult<Self> {
        let enc_trim = enc_secret.trim();
        let hmac_trim = hmac_secret.trim();
        if enc_trim.len() < 32 {
            return Err(CoreError::Validation(
                "PII_ENCRYPTION_KEY ต้องมีความยาวอย่างน้อย 32 ตัวอักษร".into(),
            ));
        }
        if hmac_trim.len() < 32 {
            return Err(CoreError::Validation(
                "PII_HMAC_KEY ต้องมีความยาวอย่างน้อย 32 ตัวอักษร".into(),
            ));
        }
        let enc_key: [u8; 32] = Sha256::digest(enc_trim.as_bytes()).into();
        let hmac_key: [u8; 32] = Sha256::digest(hmac_trim.as_bytes()).into();
        Ok(Self { enc_key, hmac_key })
    }

    pub fn from_raw_keys(enc_key: [u8; 32], hmac_key: [u8; 32]) -> Self {
        Self { enc_key, hmac_key }
    }

    pub fn generate_random_keys() -> ([u8; 32], [u8; 32]) {
        let mut enc_key = [0u8; 32];
        let mut hmac_key = [0u8; 32];
        OsRng.fill_bytes(&mut enc_key);
        OsRng.fill_bytes(&mut hmac_key);
        (enc_key, hmac_key)
    }

    pub fn is_encrypted(value: &str) -> bool {
        value.starts_with(CIPHER_PREFIX)
    }

    /// Encrypts arbitrary UTF-8 string with AES-256-GCM and a fresh 96-bit OS-random nonce.
    pub fn encrypt_string(&self, plaintext: &str) -> CoreResult<String> {
        let key = Key::<Aes256Gcm>::from_slice(&self.enc_key);
        let cipher = Aes256Gcm::new(key);
        let mut nonce_bytes = [0u8; NONCE_LEN];
        OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);

        let ciphertext = cipher
            .encrypt(nonce, plaintext.as_bytes())
            .map_err(|_| CoreError::Internal("ไม่สามารถเข้ารหัสข้อมูลส่วนบุคคลได้".into()))?;

        let mut combined = Vec::with_capacity(NONCE_LEN + ciphertext.len());
        combined.extend_from_slice(&nonce_bytes);
        combined.extend_from_slice(&ciphertext);
        Ok(format!("{CIPHER_PREFIX}{}", URL_SAFE_NO_PAD.encode(combined)))
    }

    /// Decrypts a `v1:<base64url>` AES-256-GCM payload.
    pub fn decrypt_string(&self, encoded: &str) -> CoreResult<String> {
        let Some(b64) = encoded.strip_prefix(CIPHER_PREFIX) else {
            return Err(CoreError::Internal(
                "รูปแบบข้อมูลที่เข้ารหัสไม่ถูกต้อง".into(),
            ));
        };
        let combined = URL_SAFE_NO_PAD
            .decode(b64)
            .map_err(|_| CoreError::Internal("ไม่สามารถถอดรหัสข้อมูลได้".into()))?;
        if combined.len() <= NONCE_LEN {
            return Err(CoreError::Internal(
                "ข้อมูลที่เข้ารหัสไม่สมบูรณ์".into(),
            ));
        }
        let (nonce_bytes, ciphertext) = combined.split_at(NONCE_LEN);
        let key = Key::<Aes256Gcm>::from_slice(&self.enc_key);
        let cipher = Aes256Gcm::new(key);
        let plaintext = cipher
            .decrypt(Nonce::from_slice(nonce_bytes), ciphertext)
            .map_err(|_| {
                CoreError::Internal(
                    "ไม่สามารถถอดรหัสข้อมูลส่วนบุคคลได้ (คีย์ไม่ตรงหรือข้อมูลถูกแก้ไข)".into(),
                )
            })?;
        String::from_utf8(plaintext)
            .map_err(|_| CoreError::Internal("ข้อมูลที่ถอดรหัสไม่ใช่ UTF-8 ที่ถูกต้อง".into()))
    }

    /// Computes a deterministic keyed HMAC-SHA256 blind index (64 lowercase hex chars).
    pub fn blind_index(&self, normalized_value: &str) -> String {
        let mut mac = <HmacSha256 as Mac>::new_from_slice(&self.hmac_key)
            .expect("HMAC accepts keys of any size");
        mac.update(normalized_value.trim().as_bytes());
        let bytes = mac.finalize().into_bytes();
        let mut hex = String::with_capacity(bytes.len() * 2);
        for b in bytes {
            use std::fmt::Write;
            let _ = write!(&mut hex, "{b:02x}");
        }
        hex
    }

    /// Encrypts a validated 13-digit Thai National ID and returns AEAD ciphertext + HMAC blind index + PDPA mask.
    pub fn protect_national_id(&self, digits_13: &str) -> CoreResult<ProtectedNationalId> {
        let clean: String = digits_13.chars().filter(|c| c.is_ascii_digit()).collect();
        if clean.len() != 13 {
            return Err(CoreError::Validation(
                "เลขประจำตัวประชาชนต้องเป็นตัวเลข 13 หลัก".into(),
            ));
        }
        Ok(ProtectedNationalId {
            encrypted: self.encrypt_string(&clean)?,
            blind_index: self.blind_index(&clean),
            masked: mask_thai_national_id(&clean),
        })
    }

    pub fn reveal_national_id(&self, encrypted: &str) -> CoreResult<String> {
        self.decrypt_string(encrypted)
    }
}

/// Scrubs sensitive PII and credentials from log messages and audit JSON before persisting.
/// - Redacts 13-digit Thai National IDs (`1100700000001` and `1-1007-00000-00-1`)
/// - Redacts `Bearer <token>` headers
/// - Redacts sensitive JSON string fields (`password`, `access_token`, `refresh_token`, `national_id`, `jwt_secret`)
pub fn redact_pii(input: &str) -> String {
    let mut out = redact_json_secret_fields(input);
    out = redact_bearer_tokens(&out);
    redact_thai_national_ids(&out)
}

fn redact_bearer_tokens(input: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(idx) = rest.find("Bearer ") {
        result.push_str(&rest[..idx]);
        result.push_str("Bearer [REDACTED]");
        let after = &rest[idx + 7..];
        let token_len = after
            .find(|c: char| c.is_whitespace() || c == '"' || c == '\'' || c == ',' || c == '}')
            .unwrap_or(after.len());
        rest = &after[token_len..];
    }
    result.push_str(rest);
    result
}

fn redact_json_secret_fields(input: &str) -> String {
    const SENSITIVE_KEYS: &[&str] = &[
        "\"password\"",
        "\"password_hash\"",
        "\"admin_password\"",
        "\"access_token\"",
        "\"refresh_token\"",
        "\"national_id\"",
        "\"jwt_secret\"",
        "\"pii_encryption_key\"",
        "\"pii_hmac_key\"",
    ];

    let mut current = input.to_string();
    for key in SENSITIVE_KEYS {
        let mut next = String::with_capacity(current.len());
        let mut rest = current.as_str();
        while let Some(pos) = rest.find(key) {
            let after_key = &rest[pos + key.len()..];
            let trimmed = after_key.trim_start();
            if let Some(after_colon) = trimmed.strip_prefix(':') {
                let after_ws = after_colon.trim_start();
                if let Some(after_quote) = after_ws.strip_prefix('"') {
                    // Find closing unescaped quote
                    let mut chars = after_quote.char_indices();
                    let mut escaped = false;
                    let mut end_idx = None;
                    while let Some((i, c)) = chars.next() {
                        if escaped {
                            escaped = false;
                            continue;
                        }
                        if c == '\\' {
                            escaped = true;
                        } else if c == '"' {
                            end_idx = Some(i);
                            break;
                        }
                    }
                    if let Some(end) = end_idx {
                        next.push_str(&rest[..pos + key.len()]);
                        next.push_str(":\"[REDACTED]\"");
                        rest = &after_quote[end + 1..];
                        continue;
                    }
                }
            }
            next.push_str(&rest[..pos + key.len()]);
            rest = after_key;
        }
        next.push_str(rest);
        current = next;
    }
    current
}

fn redact_thai_national_ids(input: &str) -> String {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        // Match formatted 1-2345-67890-12-3 (17 chars)
        if i + 17 <= len
            && bytes[i].is_ascii_digit()
            && bytes[i + 1] == b'-'
            && bytes[i + 2..i + 6].iter().all(|b| b.is_ascii_digit())
            && bytes[i + 6] == b'-'
            && bytes[i + 7..i + 12].iter().all(|b| b.is_ascii_digit())
            && bytes[i + 12] == b'-'
            && bytes[i + 13..i + 15].iter().all(|b| b.is_ascii_digit())
            && bytes[i + 15] == b'-'
            && bytes[i + 16].is_ascii_digit()
        {
            out.push_str("[REDACTED_NID]");
            i += 17;
            continue;
        }

        // Match raw 13 consecutive digits (not part of a longer number)
        if bytes[i].is_ascii_digit() {
            let prev_is_digit = i > 0 && bytes[i - 1].is_ascii_digit();
            if !prev_is_digit && i + 13 <= len && bytes[i..i + 13].iter().all(|b| b.is_ascii_digit())
            {
                let next_is_digit = i + 13 < len && bytes[i + 13].is_ascii_digit();
                if !next_is_digit {
                    out.push_str("[REDACTED_NID]");
                    i += 13;
                    continue;
                }
            }
        }

        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aead_national_id_roundtrip_and_tamper_detection() {
        let cipher = PiiCipher::from_secrets(
            "test-pii-encryption-secret-key-at-least-32-chars",
            "test-pii-hmac-blind-index-secret-at-least-32-chars",
        )
        .unwrap();

        let p1 = cipher.protect_national_id("1100700000001").unwrap();
        let p2 = cipher.protect_national_id("1100700000001").unwrap();

        // Random per-record nonce -> ciphertext must differ each time
        assert_ne!(p1.encrypted, p2.encrypted);
        assert!(PiiCipher::is_encrypted(&p1.encrypted));
        // Deterministic keyed blind index -> identical for exact duplicate detection
        assert_eq!(p1.blind_index, p2.blind_index);
        assert_eq!(p1.blind_index.len(), 64);
        assert_eq!(p1.masked, "x-xxxx-xxxxx-00-1");

        // Decrypt roundtrip
        assert_eq!(cipher.reveal_national_id(&p1.encrypted).unwrap(), "1100700000001");

        // Tamper detection
        let mut tampered = p1.encrypted.clone();
        let last = tampered.pop().unwrap();
        tampered.push(if last == 'A' { 'B' } else { 'A' });
        assert!(cipher.reveal_national_id(&tampered).is_err());

        // Wrong key fails
        let other = PiiCipher::from_secrets(
            "different-encryption-secret-key-at-least-32-chars",
            "different-hmac-secret-key-at-least-32-chars-long",
        )
        .unwrap();
        assert!(other.reveal_national_id(&p1.encrypted).is_err());
        assert_ne!(other.blind_index("1100700000001"), p1.blind_index);
    }

    #[test]
    fn redacts_pii_and_tokens_from_logs() {
        let raw = r#"Failed auth Bearer eyJhbGciOiJIUzI1NiJ9.abc.def for {"national_id":"1100700000001","password":"secret123"} nid=1-1007-00000-00-1"#;
        let clean = redact_pii(raw);
        assert!(!clean.contains("eyJhbGciOiJIUzI1NiJ9"));
        assert!(!clean.contains("1100700000001"));
        assert!(!clean.contains("1-1007-00000-00-1"));
        assert!(!clean.contains("secret123"));
        assert!(clean.contains("Bearer [REDACTED]"));
        assert!(clean.contains("[REDACTED_NID]"));
    }
}
