use std::collections::HashSet;

use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use rand_core::OsRng;
use serde::{Deserialize, Serialize};

use crate::error::{CoreError, CoreResult};

#[derive(Debug, Clone, Serialize)]
pub struct PermissionDef {
    pub key: &'static str,
    pub group: &'static str,
    pub group_label: &'static str,
    pub label: &'static str,
    pub description: &'static str,
    pub default_village_head: bool,
    pub default_registrar: bool,
}

pub const PERMISSIONS: &[PermissionDef] = &[
    PermissionDef {
        key: "dashboard.view",
        group: "dashboard",
        group_label: "ภาพรวมหมู่บ้าน",
        label: "ดูหน้าภาพรวม (Dashboard)",
        description: "เข้าดูหน้าหลัก สรุปจำนวนบ้านเลขที่ ประชากร และรายการเคลื่อนไหวล่าสุด",
        default_village_head: true,
        default_registrar: true,
    },
    PermissionDef {
        key: "zones.view",
        group: "zones",
        group_label: "ข้อมูลคุ้ม / โซน",
        label: "ดูทะเบียนคุ้ม/โซน",
        description: "ดูรายชื่อคุ้มและโซนภายในหมู่บ้าน",
        default_village_head: true,
        default_registrar: true,
    },
    PermissionDef {
        key: "zones.manage",
        group: "zones",
        group_label: "ข้อมูลคุ้ม / โซน",
        label: "เพิ่ม/แก้ไข/ปิดใช้งานคุ้ม",
        description: "จัดการข้อมูลคุ้มและหัวหน้าคุ้ม",
        default_village_head: true,
        default_registrar: true,
    },
    PermissionDef {
        key: "households.view",
        group: "households",
        group_label: "ทะเบียนบ้านเลขที่",
        label: "ดูทะเบียนบ้านเลขที่",
        description: "ค้นหาและดูรายละเอียดครัวเรือนและสมาชิกในบ้าน",
        default_village_head: true,
        default_registrar: true,
    },
    PermissionDef {
        key: "households.create",
        group: "households",
        group_label: "ทะเบียนบ้านเลขที่",
        label: "เพิ่มบ้านเลขที่ใหม่",
        description: "ลงทะเบียนบ้านเลขที่และครัวเรือนใหม่",
        default_village_head: false,
        default_registrar: true,
    },
    PermissionDef {
        key: "households.edit",
        group: "households",
        group_label: "ทะเบียนบ้านเลขที่",
        label: "แก้ไขข้อมูลบ้านเลขที่",
        description: "แก้ไขที่อยู่ คุ้ม และรายละเอียดของครัวเรือน",
        default_village_head: false,
        default_registrar: true,
    },
    PermissionDef {
        key: "households.deactivate",
        group: "households",
        group_label: "ทะเบียนบ้านเลขที่",
        label: "ปิด/เปิดใช้งานบ้านเลขที่",
        description: "ระงับหรือเปิดใช้งานบ้านเลขที่ที่ไม่มีผู้อาศัย",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "residents.view",
        group: "residents",
        group_label: "ทะเบียนประชากร",
        label: "ดูทะเบียนประชากร",
        description: "ค้นหาและดูรายชื่อลูกบ้าน (ปิดบังเลขบัตรประชาชนตาม PDPA)",
        default_village_head: true,
        default_registrar: true,
    },
    PermissionDef {
        key: "residents.view_national_id",
        group: "residents",
        group_label: "ทะเบียนประชากร",
        label: "ดูเลขบัตรประชาชนเต็ม (PDPA)",
        description: "เปิดดูเลขบัตรประชาชน 13 หลักแบบไม่ปิดบังในตารางและรายงานส่งออก",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "residents.create",
        group: "residents",
        group_label: "ทะเบียนประชากร",
        label: "เพิ่มข้อมูลลูกบ้านใหม่",
        description: "ลงทะเบียนประชากรเข้าครัวเรือน",
        default_village_head: false,
        default_registrar: true,
    },
    PermissionDef {
        key: "residents.edit",
        group: "residents",
        group_label: "ทะเบียนประชากร",
        label: "แก้ไขข้อมูลลูกบ้าน",
        description: "แก้ไขชื่อ วันเกิด อาชีพ และสถานะกลุ่มเปราะบาง",
        default_village_head: false,
        default_registrar: true,
    },
    PermissionDef {
        key: "residents.move",
        group: "residents",
        group_label: "ทะเบียนประชากร",
        label: "บันทึกย้ายเข้า-ย้ายออก / เปลี่ยนเจ้าบ้าน",
        description: "ย้ายบ้านเลขที่ ย้ายออก แจ้งเสียชีวิต หรือเปลี่ยนเจ้าบ้าน",
        default_village_head: true,
        default_registrar: true,
    },
    PermissionDef {
        key: "movements.view",
        group: "movements",
        group_label: "ประวัติย้ายเข้า-ย้ายออก",
        label: "ดูประวัติการเคลื่อนไหวประชากร",
        description: "ดูรายการย้ายเข้า ย้ายออก และเปลี่ยนเจ้าบ้านย้อนหลัง",
        default_village_head: true,
        default_registrar: true,
    },
    PermissionDef {
        key: "certificates.view",
        group: "certificates",
        group_label: "หนังสือรับรอง",
        label: "ดูทะเบียนหนังสือรับรอง",
        description: "ค้นหาและเปิดดูไฟล์ PDF ใบทะเบียนครัวเรือนและหนังสือรับรอง",
        default_village_head: true,
        default_registrar: true,
    },
    PermissionDef {
        key: "certificates.issue",
        group: "certificates",
        group_label: "หนังสือรับรอง",
        label: "ออกหนังสือรับรองลูกบ้าน",
        description: "ออกเลขที่หนังสือรับรองและพิมพ์เอกสาร PDF",
        default_village_head: true,
        default_registrar: true,
    },
    PermissionDef {
        key: "certificates.void",
        group: "certificates",
        group_label: "หนังสือรับรอง",
        label: "ยกเลิกหนังสือรับรอง",
        description: "ยกเลิกหนังสือรับรองที่ออกไปแล้วพร้อมระบุเหตุผล",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "reports.view",
        group: "reports",
        group_label: "รายงานและส่งออก",
        label: "ดูกราฟและสถิติประชากร",
        description: "ดูสถิติแยกตามคุ้ม ช่วงอายุ เพศ และกลุ่มเปราะบาง",
        default_village_head: true,
        default_registrar: true,
    },
    PermissionDef {
        key: "reports.export",
        group: "reports",
        group_label: "รายงานและส่งออก",
        label: "ส่งออกไฟล์ Excel / CSV",
        description: "ส่งออกทะเบียนบ้านและทะเบียนประชากรเป็นไฟล์ .xlsx / .csv",
        default_village_head: true,
        default_registrar: true,
    },
    PermissionDef {
        key: "settings.general",
        group: "settings",
        group_label: "ตั้งค่าและระบบ",
        label: "ตั้งค่าข้อมูลหมู่บ้านและผู้ลงนาม",
        description: "แก้ไขชื่อหมู่บ้าน หมู่ที่ ที่อยู่ และชื่อผู้ใหญ่บ้านผู้ลงนามเอกสาร",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "settings.users",
        group: "settings",
        group_label: "ตั้งค่าและระบบ",
        label: "จัดการผู้ใช้งาน",
        description: "สร้าง/แก้ไขบัญชีผู้ใช้ รีเซ็ตรหัสผ่าน และกำหนดสิทธิ์รายบุคคล",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "settings.roles",
        group: "settings",
        group_label: "ตั้งค่าและระบบ",
        label: "จัดการบทบาทและสิทธิ์ (Roles)",
        description: "สร้าง แก้ไข หรือลบบทบาทและตารางสิทธิ์การใช้งาน",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "settings.audit",
        group: "settings",
        group_label: "ตั้งค่าและระบบ",
        label: "ดูประวัติการใช้งาน (Audit & Error Log)",
        description: "ตรวจสอบประวัติการเปลี่ยนแปลงข้อมูลและบันทึกข้อผิดพลาดระบบ",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "settings.backup",
        group: "settings",
        group_label: "ตั้งค่าและระบบ",
        label: "สำรองและกู้คืนฐานข้อมูล",
        description: "สั่งสำรองข้อมูลด้วยตนเองและกู้คืนไฟล์ฐานข้อมูล .db",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "settings.sync",
        group: "settings",
        group_label: "ตั้งค่าและระบบ",
        label: "ตั้งค่า Cloud Sync และแก้ข้อขัดแย้ง",
        description: "เชื่อมต่อ Cloud Server ซิงค์ข้อมูล และจัดการคิวข้อขัดแย้ง",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "settings.reset",
        group: "settings",
        group_label: "ตั้งค่าและระบบ",
        label: "ล้างข้อมูลระบบ (Reset)",
        description: "สิทธิ์ขั้นสูงสำหรับล้างข้อมูลปฏิบัติการหรือรีเซ็ตระบบ",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "water.view",
        group: "water",
        group_label: "ระบบประปาหมู่บ้าน",
        label: "ดูทะเบียนมิเตอร์และบิลค่าน้ำ",
        description: "เข้าดูทะเบียนมิเตอร์ ประวัติการจดเลขมิเตอร์ และใบแจ้งหนี้/ใบเสร็จค่าน้ำ",
        default_village_head: true,
        default_registrar: true,
    },
    PermissionDef {
        key: "water.meters.manage",
        group: "water",
        group_label: "ระบบประปาหมู่บ้าน",
        label: "ลงทะเบียน/แก้ไข/เปลี่ยนมิเตอร์",
        description: "เพิ่ม แก้ไข ปิดใช้งาน และบันทึกการเปลี่ยนมิเตอร์ประปา",
        default_village_head: false,
        default_registrar: true,
    },
    PermissionDef {
        key: "water.rates.manage",
        group: "water",
        group_label: "ระบบประปาหมู่บ้าน",
        label: "จัดการขนาดมิเตอร์และอัตราค่าน้ำ",
        description: "ตั้งค่าขนาดท่อ ค่ารักษามิเตอร์ และชุดอัตราค่าน้ำ (ตายตัว/เหมาจ่าย/ขั้นบันได)",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "water.readings.create",
        group: "water",
        group_label: "ระบบประปาหมู่บ้าน",
        label: "จดเลขมิเตอร์และออกใบแจ้งหนี้",
        description: "พิมพ์ใบจด A4 จดเลขมิเตอร์รายคุ้ม และออกบิลค่าน้ำประจำเดือน",
        default_village_head: false,
        default_registrar: true,
    },
    PermissionDef {
        key: "water.bills.pay",
        group: "water",
        group_label: "ระบบประปาหมู่บ้าน",
        label: "รับชำระค่าน้ำและพิมพ์ใบเสร็จ A5",
        description: "บันทึกรับชำระเงิน (เงินสด/โอน) และออกใบเสร็จรับเงิน A5",
        default_village_head: false,
        default_registrar: true,
    },
    PermissionDef {
        key: "water.bills.void",
        group: "water",
        group_label: "ระบบประปาหมู่บ้าน",
        label: "ยกเลิกใบแจ้งหนี้/ใบเสร็จค่าน้ำ",
        description: "สิทธิ์อ่อนไหวสำหรับยกเลิกบิลหรือใบเสร็จค่าน้ำพร้อมระบุเหตุผล",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "water.reports.export",
        group: "water",
        group_label: "ระบบประปาหมู่บ้าน",
        label: "ดูรายงานประปาและส่งออก Excel/CSV",
        description: "ดูสรุปยอดใช้น้ำ ยอดเก็บได้ ค้างชำระ และส่งออกรายงานประปา",
        default_village_head: true,
        default_registrar: true,
    },
    PermissionDef {
        key: "shop.pos",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "ขายสินค้าหน้าจอ POS",
        description: "สแกนขายสินค้า คำนวณน้ำหนัก กก. ใช้ส่วนลด/คูปอง และพิมพ์ใบเสร็จ",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "shop.members.view",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "ดูทะเบียนสมาชิกร้านค้าและหุ้น",
        description: "ดูรายชื่อสมาชิก มูลค่าหุ้น และยอดเงินเชื่อคงค้าง",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "shop.members.manage",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "จัดการสมาชิกร้านค้าและหุ้น",
        description: "สมัครสมาชิก ซื้อเพิ่ม/ถอนหุ้น และกำหนดวงเงินเชื่อ",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "shop.products.view",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "ดูสินค้าและแจ้งเตือนสต็อก",
        description: "ดูหมวดหมู่ สินค้า คงคลัง และรายการใกล้หมด/หมด/ค้างนาน",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "shop.products.manage",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "จัดการหมวดหมู่และสินค้า",
        description: "เพิ่ม แก้ไข ปิดใช้งานหมวดหมู่และสินค้า",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "shop.stock.adjust",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "รับเข้า/ปรับยอดสต็อกสินค้า",
        description: "บันทึกรับสินค้าเข้าพร้อมราคาทุน ปรับยอดนับจริง หรือตัดเสียหาย",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "shop.coupons.manage",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "จัดการคูปองส่วนลด",
        description: "สร้าง แก้ไข และเปิด/ปิดคูปองส่วนลดร้านค้า",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "shop.sales.view",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "ดูประวัติการขายและพิมพ์ซ้ำ",
        description: "ค้นหาบิลขายย้อนหลัง ดูรายละเอียด และพิมพ์ใบเสร็จสำเนา",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "shop.sales.void",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "ยกเลิกบิลขายและคืนสินค้าบางส่วน",
        description: "สิทธิ์อ่อนไหวสำหรับ Void บิลหรือคืนสินค้าพร้อมตีกลับสต็อก",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "shop.credit.collect",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "รับชำระหนี้เงินเชื่อสมาชิก",
        description: "บันทึกรับชำระเงินเชื่อเต็มจำนวนหรือบางส่วน",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "shop.dividends.manage",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "จัดการปันผลและเฉลี่ยคืน",
        description: "คำนวณ อนุมัติ และบันทึกจ่ายปันผล/เฉลี่ยคืนประจำปี",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "shop.reports.view",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "ดูรายงานและกราฟร้านค้า",
        description: "ดูยอดขาย กำไรขั้นต้น สินค้าขายดี และกราฟวิเคราะห์",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "shop.reports.export",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "ส่งออกรายงานร้านค้า PDF/Excel",
        description: "ส่งออกรายงานร้านค้าและทะเบียนจ่ายปันผลเป็น PDF/Excel/CSV",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "shop.settings",
        group: "shop",
        group_label: "กองทุนร้านค้าหมู่บ้าน",
        label: "ตั้งค่าร้านค้าและเครื่องพิมพ์ 58/80mm",
        description: "ตั้งค่าราคาหุ้น ค่าสมัคร วันสินค้าค้างนาน และเครื่องพิมพ์ใบเสร็จ",
        default_village_head: false,
        default_registrar: false,
    },
    // --- Community Fund Management (Phase F2) ---
    PermissionDef {
        key: "fund.view",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "ดูภาพรวมกองทุนชุมชน",
        description: "เข้าดูข้อมูลกองทุน รอบปีบัญชี และยอดสภาพคล่อง",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.manage",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "จัดการกองทุน รอบบัญชี และบัญชีเงินสด/ธนาคาร",
        description: "สร้าง/แก้ไขกองทุน เปิด/ปิดรอบบัญชี จัดการบัญชีเงินสด/ธนาคาร และเพิ่มทุน/โอนย้ายเงิน",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.members.view",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "ดูทะเบียนสมาชิกกองทุน",
        description: "ค้นหาและดูรายชื่อสมาชิกกองทุน (ปิดบังเลขบัตรประชาชนตาม PDPA)",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.members.manage",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "รับสมัคร/แก้ไข/ลาออกสมาชิกกองทุน",
        description: "สมัครสมาชิกจากทะเบียนลูกบ้าน แนบเอกสาร และปรับสถานะสมาชิก",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.deposits.view",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "ดูบัญชีเงินฝากและรายการเดินบัญชี",
        description: "ดูประเภทบัญชี ยอดคงเหลือ และประวัติฝาก-ถอน",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.deposits.transact",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "เปิดบัญชีและทำรายการฝาก-ถอน",
        description: "เปิดบัญชีเงินฝาก บันทึกฝาก-ถอน และส่งคำขอปิดบัญชี",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.deposits.products.manage",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "จัดการประเภทบัญชีและอัตราดอกเบี้ยเงินฝาก",
        description: "ตั้งค่าประเภทเงินฝาก เงื่อนไขถอน และประวัติอัตราดอกเบี้ยตามวันที่มีผล",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.deposits.interest.run",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "คำนวณและส่งอนุมัติจ่ายดอกเบี้ยเงินฝาก",
        description: "พรีวิวและรันคำนวณดอกเบี้ยเงินฝากประจำงวด",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.loans.view",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "ดูสินเชื่อ คำขอกู้ และสัญญาเงินกู้",
        description: "ดูรายการคำขอกู้ สัญญา ตารางผ่อน และสถานะค้างชำระ",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.loans.products.manage",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "จัดการผลิตภัณฑ์สินเชื่อและนโยบาย",
        description: "สร้างและแก้ไขเงื่อนไขสินเชื่อ อัตราดอกเบี้ย ค่าปรับ และเกณฑ์ผู้ค้ำ",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.loans.apply",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "ยื่นคำขอกู้และจัดทำสัญญา",
        description: "บันทึกคำขอกู้ ตรวจคุณสมบัติ พิมพ์สัญญา PDF และยืนยันการลงนาม",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.loans.approve",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "อนุมัติ/ปฏิเสธคำขอกู้ (Checker)",
        description: "พิจารณาอนุมัติเต็มจำนวน อนุมัติบางส่วน หรือปฏิเสธคำขอกู้",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.loans.disburse",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "เบิกจ่ายเงินกู้ตามสัญญา",
        description: "จ่ายเงินกู้ที่ลงนามแล้วผ่านเงินสด โอนธนาคาร หรือเข้าบัญชีเงินฝาก",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.loans.repay",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "รับชำระค่างวดและปิดบัญชีก่อนกำหนด",
        description: "บันทึกรับชำระหนี้ตามลำดับตัดยอดและปิดสัญญาก่อนกำหนด",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.approvals.act",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "อนุมัติคิวคำขอ Maker-Checker",
        description: "อนุมัติหรือปฏิเสธคำขอลดทุน ถอนเกินเพดาน ปิดบัญชี ดอกเบี้ย และกลับรายการ",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.transactions.reverse",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "ขอกลับรายการธุรกรรม (Reversal)",
        description: "สร้างคำขอกลับรายการธุรกรรมที่บันทึกผิดพลาดเพื่อเข้าคิวอนุมัติ",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.accounting.reconcile",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "สมุดบัญชีคู่ ค่าใช้จ่าย และกระทบยอด",
        description: "บันทึกค่าใช้จ่ายดำเนินงาน ตรวจนับเงินสด/ธนาคาร และกระทบยอด",
        default_village_head: false,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.reports.view",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "ดูรายงานทางการเงินกองทุน",
        description: "ดูรายงานสมาชิก เงินฝาก สินเชื่อ Aging/NPL และงบรายรับ-รายจ่าย",
        default_village_head: true,
        default_registrar: false,
    },
    PermissionDef {
        key: "fund.reports.export",
        group: "fund",
        group_label: "กองทุนชุมชน (ออมทรัพย์/สินเชื่อ)",
        label: "ส่งออกรายงานและเอกสาร PDF/Excel กองทุน",
        description: "พิมพ์ใบเสร็จ สัญญากู้ Statement และส่งออกรายงาน PDF/.xlsx",
        default_village_head: true,
        default_registrar: false,
    },
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionUser {
    pub id: i64,
    pub uuid: String,
    pub username: String,
    pub full_name: String,
    pub role_id: i64,
    pub role_code: String,
    pub role_name: String,
    pub is_super_admin: bool,
    pub must_change_password: bool,
    pub permissions: Vec<String>,
}

impl SessionUser {
    pub fn has_permission(&self, key: &str) -> bool {
        self.is_super_admin || self.permissions.iter().any(|p| p == key)
    }

    pub fn has_any_permission(&self, keys: &[&str]) -> bool {
        self.is_super_admin || keys.iter().any(|k| self.has_permission(k))
    }
}

pub fn hash_password(password: &str) -> CoreResult<String> {
    if password.len() < 6 {
        return Err(CoreError::Validation(
            "รหัสผ่านต้องมีความยาวอย่างน้อย 6 ตัวอักษร".into(),
        ));
    }
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = Argon2::default();
    argon2
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| CoreError::Internal(format!("ไม่สามารถเข้ารหัสรหัสผ่านได้: {e}")))
}

pub fn verify_password(password: &str, password_hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(password_hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

pub fn all_permission_keys() -> Vec<&'static str> {
    PERMISSIONS.iter().map(|p| p.key).collect()
}

pub fn default_village_head_permissions() -> Vec<&'static str> {
    PERMISSIONS
        .iter()
        .filter(|p| p.default_village_head)
        .map(|p| p.key)
        .collect()
}

pub fn default_registrar_permissions() -> Vec<&'static str> {
    PERMISSIONS
        .iter()
        .filter(|p| p.default_registrar)
        .map(|p| p.key)
        .collect()
}

pub fn default_shop_manager_permissions() -> Vec<&'static str> {
    PERMISSIONS
        .iter()
        .filter(|p| p.key == "dashboard.view" || p.key.starts_with("shop."))
        .map(|p| p.key)
        .collect()
}

pub fn default_shop_staff_permissions() -> Vec<&'static str> {
    vec![
        "dashboard.view",
        "shop.pos",
        "shop.members.view",
        "shop.products.view",
        "shop.sales.view",
        "shop.credit.collect",
    ]
}

pub fn default_fund_admin_permissions() -> Vec<&'static str> {
    PERMISSIONS
        .iter()
        .filter(|p| p.key == "dashboard.view" || p.key == "residents.view" || p.key.starts_with("fund."))
        .map(|p| p.key)
        .collect()
}

pub fn default_fund_manager_permissions() -> Vec<&'static str> {
    vec![
        "dashboard.view",
        "residents.view",
        "fund.view",
        "fund.manage",
        "fund.members.view",
        "fund.members.manage",
        "fund.deposits.view",
        "fund.deposits.products.manage",
        "fund.deposits.interest.run",
        "fund.loans.view",
        "fund.loans.products.manage",
        "fund.loans.approve",
        "fund.approvals.act",
        "fund.transactions.reverse",
        "fund.accounting.reconcile",
        "fund.reports.view",
        "fund.reports.export",
    ]
}

pub fn default_fund_treasurer_permissions() -> Vec<&'static str> {
    vec![
        "dashboard.view",
        "residents.view",
        "fund.view",
        "fund.members.view",
        "fund.deposits.view",
        "fund.deposits.transact",
        "fund.deposits.interest.run",
        "fund.loans.view",
        "fund.loans.disburse",
        "fund.loans.repay",
        "fund.transactions.reverse",
        "fund.accounting.reconcile",
        "fund.reports.view",
        "fund.reports.export",
    ]
}

pub fn default_fund_officer_permissions() -> Vec<&'static str> {
    vec![
        "dashboard.view",
        "residents.view",
        "fund.view",
        "fund.members.view",
        "fund.members.manage",
        "fund.deposits.view",
        "fund.deposits.transact",
        "fund.loans.view",
        "fund.loans.apply",
        "fund.loans.repay",
        "fund.reports.view",
        "fund.reports.export",
    ]
}

pub fn default_fund_committee_permissions() -> Vec<&'static str> {
    vec![
        "dashboard.view",
        "residents.view",
        "fund.view",
        "fund.members.view",
        "fund.deposits.view",
        "fund.loans.view",
        "fund.loans.approve",
        "fund.approvals.act",
        "fund.reports.view",
        "fund.reports.export",
    ]
}

pub fn default_fund_auditor_permissions() -> Vec<&'static str> {
    vec![
        "dashboard.view",
        "residents.view",
        "fund.view",
        "fund.members.view",
        "fund.deposits.view",
        "fund.loans.view",
        "fund.reports.view",
        "fund.reports.export",
    ]
}

pub fn validate_permission_keys(keys: &[String]) -> CoreResult<()> {
    let valid: HashSet<&str> = PERMISSIONS.iter().map(|p| p.key).collect();
    for k in keys {
        if !valid.contains(k.as_str()) {
            return Err(CoreError::Validation(format!(
                "ไม่พบสิทธิ์การใช้งานที่ระบุ: {k}"
            )));
        }
    }
    Ok(())
}

pub fn ensure_not_escalating(
    actor_is_super_admin: bool,
    actor_permissions: &[String],
    target_granted_permissions: &[String],
) -> CoreResult<()> {
    if actor_is_super_admin {
        return Ok(());
    }
    let held: HashSet<&str> = actor_permissions.iter().map(String::as_str).collect();
    for perm in target_granted_permissions {
        if !held.contains(perm.as_str()) {
            return Err(CoreError::Forbidden(format!(
                "ไม่สามารถมอบสิทธิ์ที่ตนเองไม่มีได้ ({perm})"
            )));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn argon2_hash_and_verify_roundtrip() {
        let hash = hash_password("SecurePass2569!").unwrap();
        assert!(verify_password("SecurePass2569!", &hash));
        assert!(!verify_password("WrongPass!", &hash));
    }

    #[test]
    fn reject_short_password() {
        assert!(hash_password("12345").is_err());
    }

    #[test]
    fn validate_permissions_and_escalation_guard() {
        assert!(validate_permission_keys(&["residents.view".into()]).is_ok());
        assert!(validate_permission_keys(&["unknown.perm".into()]).is_err());

        let actor_perms = vec!["residents.view".into(), "households.view".into()];
        assert!(ensure_not_escalating(false, &actor_perms, &["residents.view".into()]).is_ok());
        assert!(ensure_not_escalating(false, &actor_perms, &["settings.reset".into()]).is_err());
        assert!(ensure_not_escalating(true, &[], &["settings.reset".into()]).is_ok());
    }
}
