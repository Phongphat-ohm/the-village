use serde::Serialize;
use thiserror::Error;
use village_core::CoreError;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("{0}")]
    Validation(String),

    #[error("กรุณาเข้าสู่ระบบก่อนดำเนินการ")]
    Unauthorized,

    #[error("ไม่มีสิทธิ์เข้าถึงฟังก์ชันนี้ ({0})")]
    Forbidden(String),

    #[error("กรุณาเปลี่ยนรหัสผ่านก่อนเริ่มใช้งานระบบ")]
    PasswordChangeRequired,

    #[error("ข้อมูลซ้ำในระบบ: {0}")]
    Conflict(String),

    #[error("ไม่พบข้อมูลที่ต้องการ: {0}")]
    NotFound(String),

    #[error("ไม่สามารถดำเนินการได้: {0}")]
    InvalidOperation(String),

    #[error("เกิดข้อผิดพลาดของฐานข้อมูล: {0}")]
    Database(String),

    #[error("เกิดข้อผิดพลาดระบบไฟล์: {0}")]
    Io(String),
}

impl From<CoreError> for AppError {
    fn from(err: CoreError) -> Self {
        match err {
            CoreError::Validation(m) => AppError::Validation(m),
            CoreError::Forbidden(m) => AppError::Forbidden(m),
            CoreError::InvalidCredentials => {
                AppError::Validation("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง".into())
            }
            CoreError::AccountInactive => AppError::Forbidden("บัญชีผู้ใช้นี้ถูกระงับการใช้งาน".into()),
            CoreError::PasswordChangeRequired => AppError::PasswordChangeRequired,
            CoreError::Conflict(m) => AppError::Conflict(m),
            CoreError::NotFound(m) => AppError::NotFound(m),
            CoreError::InvalidTransition(m) => AppError::InvalidOperation(m),
            CoreError::Internal(m) => AppError::Database(m),
        }
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(err: rusqlite::Error) -> Self {
        if let rusqlite::Error::SqliteFailure(ref f, ref msg) = err {
            if f.extended_code == 2067 || f.extended_code == 1555 {
                return AppError::Conflict(
                    msg.clone()
                        .unwrap_or_else(|| "ข้อมูลนี้มีอยู่ในระบบแล้ว".into()),
                );
            }
            if f.extended_code == 787 {
                return AppError::InvalidOperation(
                    "ไม่สามารถลบข้อมูลได้เนื่องจากมีการอ้างอิงอยู่ในรายการอื่น".into(),
                );
            }
        }
        AppError::Database(err.to_string())
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        AppError::Io(err.to_string())
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
