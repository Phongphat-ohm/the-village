use thiserror::Error;

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("{0}")]
    Validation(String),

    #[error("ไม่มีสิทธิ์เข้าถึงฟังก์ชันนี้ ({0})")]
    Forbidden(String),

    #[error("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง")]
    InvalidCredentials,

    #[error("บัญชีผู้ใช้นี้ถูกระงับการใช้งาน")]
    AccountInactive,

    #[error("กรุณาเปลี่ยนรหัสผ่านก่อนเริ่มใช้งานระบบ")]
    PasswordChangeRequired,

    #[error("ข้อมูลซ้ำในระบบ: {0}")]
    Conflict(String),

    #[error("ไม่พบข้อมูลที่ต้องการ: {0}")]
    NotFound(String),

    #[error("ไม่สามารถเปลี่ยนสถานะรายการได้: {0}")]
    InvalidTransition(String),

    #[error("เกิดข้อผิดพลาดภายในระบบ: {0}")]
    Internal(String),
}

pub type CoreResult<T> = Result<T, CoreError>;
