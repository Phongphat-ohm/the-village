use chrono::{Datelike, NaiveDate};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgeBand {
    ChildUnder6,
    SchoolAge6To14,
    WorkingAge15To59,
    Elderly60Plus,
    Unknown,
}

impl AgeBand {
    pub fn label_th(self) -> &'static str {
        match self {
            AgeBand::ChildUnder6 => "เด็กแรกเกิด - 5 ปี",
            AgeBand::SchoolAge6To14 => "วัยเรียน (6 - 14 ปี)",
            AgeBand::WorkingAge15To59 => "วัยทำงาน (15 - 59 ปี)",
            AgeBand::Elderly60Plus => "ผู้สูงอายุ (60 ปีขึ้นไป)",
            AgeBand::Unknown => "ไม่ระบุวันเกิด",
        }
    }
}

pub fn calculate_age_years(birth_date_iso: Option<&str>, reference_date: NaiveDate) -> Option<i32> {
    let raw = birth_date_iso?.trim();
    if raw.is_empty() {
        return None;
    }
    let dob = NaiveDate::parse_from_str(raw, "%Y-%m-%d").ok()?;
    if dob > reference_date {
        return Some(0);
    }
    let mut age = reference_date.year() - dob.year();
    if (reference_date.month(), reference_date.day()) < (dob.month(), dob.day()) {
        age -= 1;
    }
    Some(age.max(0))
}

pub fn classify_age_band(age_years: Option<i32>) -> AgeBand {
    match age_years {
        None => AgeBand::Unknown,
        Some(a) if a <= 5 => AgeBand::ChildUnder6,
        Some(a) if a <= 14 => AgeBand::SchoolAge6To14,
        Some(a) if a <= 59 => AgeBand::WorkingAge15To59,
        Some(_) => AgeBand::Elderly60Plus,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn age_and_band_calculation() {
        let ref_date = NaiveDate::from_ymd_opt(2026, 12, 24).unwrap();
        assert_eq!(calculate_age_years(Some("2022-05-01"), ref_date), Some(4));
        assert_eq!(classify_age_band(Some(4)), AgeBand::ChildUnder6);

        assert_eq!(calculate_age_years(Some("2015-12-25"), ref_date), Some(10));
        assert_eq!(classify_age_band(Some(10)), AgeBand::SchoolAge6To14);

        assert_eq!(calculate_age_years(Some("1990-01-01"), ref_date), Some(36));
        assert_eq!(classify_age_band(Some(36)), AgeBand::WorkingAge15To59);

        assert_eq!(calculate_age_years(Some("1960-06-15"), ref_date), Some(66));
        assert_eq!(classify_age_band(Some(66)), AgeBand::Elderly60Plus);

        assert_eq!(classify_age_band(None), AgeBand::Unknown);
    }
}
