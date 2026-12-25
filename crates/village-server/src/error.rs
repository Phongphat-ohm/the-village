use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;

#[derive(Debug)]
pub struct ApiError {
    pub status: StatusCode,
    pub code: &'static str,
    pub message: String,
}

#[derive(Serialize)]
struct ErrorEnvelope<'a> {
    error: ErrorBody<'a>,
}

#[derive(Serialize)]
struct ErrorBody<'a> {
    code: &'a str,
    message: &'a str,
}

impl ApiError {
    pub fn bad_request(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            code: "BAD_REQUEST",
            message: msg.into(),
        }
    }

    pub fn unauthorized(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::UNAUTHORIZED,
            code: "UNAUTHORIZED",
            message: msg.into(),
        }
    }

    pub fn forbidden(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::FORBIDDEN,
            code: "FORBIDDEN",
            message: msg.into(),
        }
    }

    pub fn conflict(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::CONFLICT,
            code: "CONFLICT",
            message: msg.into(),
        }
    }

    pub fn not_found(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            code: "NOT_FOUND",
            message: msg.into(),
        }
    }

    pub fn too_many_requests() -> Self {
        Self {
            status: StatusCode::TOO_MANY_REQUESTS,
            code: "RATE_LIMITED",
            message: "ส่งคำขอถี่เกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง".into(),
        }
    }

    pub fn internal(err: impl std::fmt::Display) -> Self {
        tracing::error!("internal server error: {err}");
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            code: "INTERNAL_ERROR",
            message: "เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์ กรุณาลองใหม่อีกครั้ง".into(),
        }
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(err: sqlx::Error) -> Self {
        if let sqlx::Error::Database(ref db_err) = err {
            match db_err.code().as_deref() {
                Some("23505") => return Self::conflict("ข้อมูลนี้มีอยู่ในระบบแล้ว"),
                Some("23503") => {
                    return Self::bad_request("ไม่สามารถดำเนินการได้เนื่องจากมีการอ้างอิงข้อมูลอื่นอยู่")
                }
                Some("23514") => return Self::bad_request("ข้อมูลไม่ตรงตามเงื่อนไขที่กำหนด"),
                _ => {}
            }
        }
        Self::internal(err)
    }
}

impl From<village_core::CoreError> for ApiError {
    fn from(err: village_core::CoreError) -> Self {
        match err {
            village_core::CoreError::Validation(m) => Self::bad_request(m),
            village_core::CoreError::Forbidden(m) => Self::forbidden(m),
            village_core::CoreError::InvalidCredentials => {
                Self::unauthorized("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง")
            }
            village_core::CoreError::AccountInactive => {
                Self::forbidden("บัญชีผู้ใช้นี้ถูกระงับการใช้งาน")
            }
            village_core::CoreError::PasswordChangeRequired => Self {
                status: StatusCode::FORBIDDEN,
                code: "PASSWORD_CHANGE_REQUIRED",
                message: "กรุณาเปลี่ยนรหัสผ่านก่อนเริ่มใช้งานระบบ".into(),
            },
            village_core::CoreError::Conflict(m) => Self::conflict(m),
            village_core::CoreError::NotFound(m) => Self {
                status: StatusCode::NOT_FOUND,
                code: "NOT_FOUND",
                message: m,
            },
            village_core::CoreError::InvalidTransition(m) => Self::bad_request(m),
            village_core::CoreError::Internal(m) => Self::internal(m),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let body = ErrorEnvelope {
            error: ErrorBody {
                code: self.code,
                message: &self.message,
            },
        };
        (self.status, Json(body)).into_response()
    }
}

pub type ApiResult<T> = Result<T, ApiError>;
