use std::fs;
use std::path::Path;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use village_core::crypto::PiiCipher;

use crate::error::{AppError, AppResult};

const KEY_FILE_NAME: &str = ".master.key";

/// Loads or creates the Desktop 64-byte master key (32-byte AES-256-GCM + 32-byte HMAC-SHA256)
/// inside the private `vault/` directory (or from `VILLAGE_PII_ENCRYPTION_KEY` / `VILLAGE_PII_HMAC_KEY` env vars).
pub fn load_or_create_cipher(vault_dir: &Path) -> AppResult<PiiCipher> {
    if let (Ok(enc), Ok(hmac)) = (
        std::env::var("VILLAGE_PII_ENCRYPTION_KEY"),
        std::env::var("VILLAGE_PII_HMAC_KEY"),
    ) {
        if !enc.trim().is_empty() && !hmac.trim().is_empty() {
            return Ok(PiiCipher::from_secrets(&enc, &hmac)?);
        }
    }

    fs::create_dir_all(vault_dir)?;
    let key_path = vault_dir.join(KEY_FILE_NAME);

    if key_path.exists() {
        let raw = fs::read_to_string(&key_path)?;
        let decoded = URL_SAFE_NO_PAD
            .decode(raw.trim())
            .map_err(|_| AppError::InvalidOperation("ไฟล์คีย์เข้ารหัส vault/.master.key เสียหาย".into()))?;
        if decoded.len() != 64 {
            return Err(AppError::InvalidOperation(
                "ขนาดคีย์เข้ารหัสใน vault/.master.key ไม่ถูกต้อง".into(),
            ));
        }
        let mut enc_key = [0u8; 32];
        let mut hmac_key = [0u8; 32];
        enc_key.copy_from_slice(&decoded[0..32]);
        hmac_key.copy_from_slice(&decoded[32..64]);
        return Ok(PiiCipher::from_raw_keys(enc_key, hmac_key));
    }

    let (enc_key, hmac_key) = PiiCipher::generate_random_keys();
    let mut combined = [0u8; 64];
    combined[0..32].copy_from_slice(&enc_key);
    combined[32..64].copy_from_slice(&hmac_key);
    let encoded = URL_SAFE_NO_PAD.encode(combined);

    write_restricted_key_file(&key_path, &encoded)?;
    Ok(PiiCipher::from_raw_keys(enc_key, hmac_key))
}

fn write_restricted_key_file(path: &Path, content: &str) -> AppResult<()> {
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(path)?;
        file.write_all(content.as_bytes())?;
    }
    #[cfg(not(unix))]
    {
        fs::write(path, content)?;
    }
    Ok(())
}
