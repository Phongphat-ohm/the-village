use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SetupStatus {
    pub is_initialized: bool,
    pub village_name: String,
    pub app_version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublicBranding {
    pub village_name: String,
    pub moo_no: String,
    pub subdistrict: String,
    pub district: String,
    pub province: String,
    #[serde(default)]
    pub promptpay_id: String,
    #[serde(default)]
    pub promptpay_account_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublicSyncStatus {
    pub mode: String,
    pub state: String,
    pub station_code: String,
    pub pending_count: i64,
    pub conflict_count: i64,
    pub last_sync_at: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VillageSettings {
    pub village_name: String,
    pub moo_no: String,
    pub subdistrict: String,
    pub district: String,
    pub province: String,
    pub postal_code: String,
    pub phone: String,
    pub head_name: String,
    pub head_title: String,
    pub cert_prefix: String,
    #[serde(default)]
    pub promptpay_id: String,
    #[serde(default)]
    pub promptpay_account_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZoneDto {
    pub id: i64,
    pub uuid: String,
    pub code: String,
    pub name: String,
    pub leader_name: String,
    pub description: String,
    pub is_active: bool,
    pub household_count: i64,
    pub resident_count: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HouseholdDto {
    pub id: i64,
    pub uuid: String,
    pub household_code: String,
    pub house_no: String,
    pub zone_id: i64,
    pub zone_code: String,
    pub zone_name: String,
    pub house_type: String,
    pub address_detail: String,
    pub phone: String,
    pub note: String,
    pub is_active: bool,
    pub head_resident_id: Option<i64>,
    pub head_full_name: Option<String>,
    pub active_resident_count: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResidentDto {
    pub id: i64,
    pub uuid: String,
    pub resident_code: String,
    pub household_id: i64,
    pub household_code: String,
    pub house_no: String,
    pub zone_id: i64,
    pub zone_name: String,
    pub title_name: String,
    pub first_name: String,
    pub last_name: String,
    pub full_name: String,
    pub national_id_display: String,
    pub national_id_masked: bool,
    pub has_national_id: bool,
    pub gender: String,
    pub birth_date: Option<String>,
    pub age_years: Option<i32>,
    pub relation_to_head: String,
    pub status: String,
    pub phone: String,
    pub occupation: String,
    pub vulnerability_flags: Vec<String>,
    pub moved_in_date: Option<String>,
    pub moved_out_date: Option<String>,
    pub note: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MovementDto {
    pub id: i64,
    pub uuid: String,
    pub resident_id: i64,
    pub resident_name_snapshot: String,
    pub movement_type: String,
    pub from_household_id: Option<i64>,
    pub from_house_no_snapshot: Option<String>,
    pub to_household_id: Option<i64>,
    pub to_house_no_snapshot: Option<String>,
    pub effective_date: String,
    pub reason: String,
    pub recorded_by: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CertificateDto {
    pub id: i64,
    pub uuid: String,
    pub cert_no: String,
    pub cert_type: String,
    pub resident_id: Option<i64>,
    pub household_id: i64,
    pub resident_name_snapshot: Option<String>,
    pub house_no_snapshot: String,
    pub purpose: String,
    pub issued_date: String,
    pub signer_name_snapshot: String,
    pub signer_title_snapshot: String,
    pub status: String,
    pub void_reason: Option<String>,
    pub voided_at: Option<String>,
    pub voided_by: Option<String>,
    pub created_by: String,
    pub created_at: String,
}
