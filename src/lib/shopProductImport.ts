import type { BulkImportProductRowInput, ShopProductDto } from "../types/shop";

export type ImportFieldKey =
  | "name"
  | "sale_price"
  | "category_name"
  | "barcode"
  | "cost_price"
  | "initial_stock"
  | "unit_name"
  | "min_stock"
  | "description"
  | "measure_group";

export interface ImportFieldDef {
  key: ImportFieldKey;
  label: string;
  required: boolean;
  recommended?: boolean;
  hint: string;
  defaultLabel: string;
  aliases: string[];
}

export const PRODUCT_IMPORT_FIELDS: ImportFieldDef[] = [
  {
    key: "name",
    label: "ชื่อสินค้า",
    required: true,
    hint: "เช่น น้ำดื่ม 600 มล., ข้าวสารหอมมะลิ",
    defaultLabel: "บังคับต้องจับคู่",
    aliases: ["ชื่อสินค้า", "ชื่อ", "รายการ", "สินค้า", "name", "product", "productname", "item", "itemname", "title"],
  },
  {
    key: "sale_price",
    label: "ราคาขาย",
    required: true,
    hint: "ตัวเลขต่อหน่วย (บาท) เช่น 15, 45.50",
    defaultLabel: "บังคับต้องจับคู่",
    aliases: ["ราคาขาย", "ราคา", "ขาย", "price", "saleprice", "sellingprice", "retailprice", "unitprice"],
  },
  {
    key: "category_name",
    label: "หมวดหมู่สินค้า",
    required: false,
    recommended: true,
    hint: "สร้างให้อัตโนมัติได้หากยังไม่มีในระบบ",
    defaultLabel: "ใช้หมวดหมู่ตั้งต้น",
    aliases: ["หมวดหมู่", "หมวด", "ประเภทสินค้า", "ประเภท", "กลุ่มสินค้า", "กลุ่ม", "category", "categoryname", "group", "type"],
  },
  {
    key: "barcode",
    label: "บาร์โค้ด",
    required: false,
    hint: "ใช้ตรวจสอบสินค้าซ้ำและสแกนขาย POS",
    defaultLabel: "เว้นว่าง",
    aliases: ["บาร์โค้ด", "รหัสบาร์โค้ด", "รหัสสินค้า", "barcode", "ean", "ean13", "upc", "sku", "code"],
  },
  {
    key: "cost_price",
    label: "ราคาทุน",
    required: false,
    hint: "ตัวเลขต่อหน่วย (บาท) สำหรับคำนวณกำไร",
    defaultLabel: "0",
    aliases: ["ราคาทุน", "ต้นทุน", "ทุน", "ราคาซื้อ", "cost", "costprice", "buyprice", "purchaseprice"],
  },
  {
    key: "initial_stock",
    label: "จำนวนสต็อก",
    required: false,
    hint: "จำนวนคงเหลือเริ่มต้น (สินค้าใหม่)",
    defaultLabel: "0",
    aliases: ["สต็อก", "คงเหลือ", "จำนวน", "จำนวนคงเหลือ", "จำนวนสต็อก", "stock", "stockqty", "qty", "quantity", "balance", "onhand"],
  },
  {
    key: "unit_name",
    label: "หน่วยนับ",
    required: false,
    hint: "เช่น ชิ้น, ขวด, ถุง, แพ็ค, กก.",
    defaultLabel: "ชิ้น",
    aliases: ["หน่วยนับ", "หน่วย", "unit", "unitname", "uom"],
  },
  {
    key: "min_stock",
    label: "จุดสั่งซื้อขั้นต่ำ",
    required: false,
    hint: "แจ้งเตือนสินค้าใกล้หมดเมื่อต่ำกว่าหรือเท่ากับค่านี้",
    defaultLabel: "5",
    aliases: ["สต็อกขั้นต่ำ", "จุดสั่งซื้อ", "ขั้นต่ำ", "minstock", "reorder", "reorderpoint", "minimum"],
  },
  {
    key: "description",
    label: "รายละเอียดสินค้า",
    required: false,
    hint: "ข้อมูลเพิ่มเติมสำหรับป้ายราคาและค้นหา",
    defaultLabel: "เว้นว่าง",
    aliases: ["รายละเอียด", "รายละเอียดสินค้า", "คำอธิบาย", "หมายเหตุ", "description", "desc", "detail", "note"],
  },
  {
    key: "measure_group",
    label: "ประเภทขาย / หน่วยวัด",
    required: false,
    hint: "ชิ้น / น้ำหนัก / ปริมาตร / ความยาว",
    defaultLabel: "unit (ขายเป็นชิ้น)",
    aliases: ["ประเภทขาย", "หน่วยวัด", "ลักษณะขาย", "salemode", "measure", "measuregroup"],
  },
];

export interface ParsedSheetData {
  name: string;
  rows: string[][];
}

export interface ParsedImportWorkbook {
  fileName: string;
  sheets: ParsedSheetData[];
}

export function colIndexToLetter(index: number): string {
  let n = index;
  let out = "";
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

function normalizeToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s_\-./()฿]+/g, "");
}

function cellToString(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v.trim();
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "boolean") return v ? "true" : "false";
  return String(v).trim();
}

export async function parseImportFile(file: File): Promise<ParsedImportWorkbook> {
  const XLSX = await import("xlsx");
  const lowerName = file.name.toLowerCase();
  const isCsv = lowerName.endsWith(".csv") || lowerName.endsWith(".tsv") || lowerName.endsWith(".txt");

  let workbook: import("xlsx").WorkBook;
  if (isCsv) {
    const buffer = await file.arrayBuffer();
    const decoder = new TextDecoder("utf-8");
    const text = decoder.decode(buffer).replace(/^\uFEFF/, "");
    workbook = XLSX.read(text, { type: "string", raw: true });
  } else {
    const buffer = await file.arrayBuffer();
    workbook = XLSX.read(buffer, { type: "array" });
  }

  const sheets: ParsedSheetData[] = workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name];
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: "",
      blankrows: false,
    });
    const rows = rawRows
      .map((r) => (Array.isArray(r) ? r.map(cellToString) : [cellToString(r)]))
      .filter((r) => r.some((cell) => cell !== ""));
    return { name, rows };
  });

  if (sheets.length === 0 || sheets.every((s) => s.rows.length === 0)) {
    throw new Error("ไม่พบข้อมูลตารางในไฟล์ที่เลือก");
  }

  return { fileName: file.name, sheets };
}

export function getSheetHeadersAndData(
  sheet: ParsedSheetData,
  hasHeaderRow: boolean
): { headers: string[]; dataRows: string[][] } {
  const maxCols = sheet.rows.reduce((m, r) => Math.max(m, r.length), 0);
  if (maxCols === 0) return { headers: [], dataRows: [] };

  const padRow = (r: string[]) => {
    if (r.length >= maxCols) return r;
    return [...r, ...Array(maxCols - r.length).fill("")];
  };

  if (hasHeaderRow && sheet.rows.length > 0) {
    const rawHeader = padRow(sheet.rows[0]);
    const headers = rawHeader.map((h, i) => (h.trim() ? h.trim() : `คอลัมน์ ${colIndexToLetter(i)}`));
    const dataRows = sheet.rows.slice(1).map(padRow);
    return { headers, dataRows };
  }

  const headers = Array.from({ length: maxCols }, (_, i) => `คอลัมน์ ${colIndexToLetter(i)}`);
  const dataRows = sheet.rows.map(padRow);
  return { headers, dataRows };
}

/** Returns map of column index -> ImportFieldKey (or null if ignored) */
export function autoMapColumns(headers: string[]): Record<number, ImportFieldKey | null> {
  const mapping: Record<number, ImportFieldKey | null> = {};
  const usedFields = new Set<ImportFieldKey>();

  // Pass 1: exact normalized match
  headers.forEach((h, idx) => {
    const norm = normalizeToken(h);
    if (!norm) {
      mapping[idx] = null;
      return;
    }
    const exact = PRODUCT_IMPORT_FIELDS.find(
      (f) => !usedFields.has(f.key) && f.aliases.some((a) => normalizeToken(a) === norm)
    );
    if (exact) {
      mapping[idx] = exact.key;
      usedFields.add(exact.key);
    } else {
      mapping[idx] = null;
    }
  });

  // Pass 2: substring contains match for unmapped columns
  headers.forEach((h, idx) => {
    if (mapping[idx] !== null) return;
    const norm = normalizeToken(h);
    if (!norm) return;
    const partial = PRODUCT_IMPORT_FIELDS.find(
      (f) =>
        !usedFields.has(f.key) &&
        f.aliases.some((a) => {
          const na = normalizeToken(a);
          return na.length >= 3 && (norm.includes(na) || na.includes(norm));
        })
    );
    if (partial) {
      mapping[idx] = partial.key;
      usedFields.add(partial.key);
    }
  });

  return mapping;
}

function parseNumberCell(raw: string): { ok: true; value: number } | { ok: false } {
  const cleaned = raw.replace(/[,\s฿บาท]/g, "").trim();
  if (cleaned === "") return { ok: true, value: NaN };
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return { ok: false };
  return { ok: true, value: num };
}

function parseMeasureGroup(raw: string): {
  measure_group: "unit" | "weight" | "volume" | "length";
  sale_mode: "unit" | "weight_kg";
  base_unit: "unit" | "kg" | "l" | "m";
} {
  const v = raw.trim().toLowerCase();
  if (v.includes("weight") || v.includes("kg") || v.includes("หนัก") || v.includes("ชั่ง") || v.includes("กก")) {
    return { measure_group: "weight", sale_mode: "weight_kg", base_unit: "kg" };
  }
  if (v.includes("vol") || v.includes("ตวง") || v.includes("ลิตร") || v.includes("ปริมาตร") || v.includes("มล")) {
    return { measure_group: "volume", sale_mode: "weight_kg", base_unit: "l" };
  }
  if (v.includes("len") || v.includes("วัด") || v.includes("เมตร") || v.includes("ยาว") || v.includes("ซม")) {
    return { measure_group: "length", sale_mode: "weight_kg", base_unit: "m" };
  }
  return { measure_group: "unit", sale_mode: "unit", base_unit: "unit" };
}

export type ImportPreviewStatus = "new" | "duplicate_skip" | "duplicate_update" | "invalid";

export interface ImportPreviewRow {
  rowNumber: number;
  status: ImportPreviewStatus;
  reason: string;
  payload: BulkImportProductRowInput | null;
  matchedProductName?: string;
}

export interface ImportPreviewSummary {
  rows: ImportPreviewRow[];
  newCount: number;
  duplicateCount: number;
  invalidCount: number;
  readyPayloads: BulkImportProductRowInput[];
  newCategoryNames: string[];
}

export function buildImportPreview(
  dataRows: string[][],
  mapping: Record<number, ImportFieldKey | null>,
  duplicateMode: "skip" | "update",
  existingProducts: ShopProductDto[],
  existingCategoryNames: string[],
  autoCreateCategories: boolean
): ImportPreviewSummary {
  const colOf = (key: ImportFieldKey): number => {
    const entry = Object.entries(mapping).find(([, v]) => v === key);
    return entry ? Number(entry[0]) : -1;
  };

  const iName = colOf("name");
  const iSalePrice = colOf("sale_price");
  const iCategory = colOf("category_name");
  const iBarcode = colOf("barcode");
  const iCost = colOf("cost_price");
  const iStock = colOf("initial_stock");
  const iUnit = colOf("unit_name");
  const iMinStock = colOf("min_stock");
  const iDesc = colOf("description");
  const iMeasure = colOf("measure_group");

  const byBarcode = new Map<string, ShopProductDto>();
  const byName = new Map<string, ShopProductDto>();
  for (const p of existingProducts) {
    if (p.barcode?.trim()) byBarcode.set(p.barcode.trim(), p);
    byName.set(p.name.trim().toLowerCase(), p);
  }

  const existingCatSet = new Set(existingCategoryNames.map((n) => n.trim().toLowerCase()));
  const newCatSet = new Set<string>();
  const seenBarcodes = new Set<string>();
  const seenNames = new Set<string>();

  const rows: ImportPreviewRow[] = [];
  const readyPayloads: BulkImportProductRowInput[] = [];
  let newCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  const getCell = (row: string[], idx: number) => (idx >= 0 ? (row[idx] ?? "").trim() : "");

  dataRows.forEach((row, idx) => {
    const rowNumber = idx + 1;
    const name = getCell(row, iName);
    const rawSalePrice = getCell(row, iSalePrice);

    if (!name) {
      invalidCount++;
      rows.push({ rowNumber, status: "invalid", reason: "ไม่พบชื่อสินค้า", payload: null });
      return;
    }

    const parsedSalePrice = parseNumberCell(rawSalePrice);
    if (!parsedSalePrice.ok || Number.isNaN(parsedSalePrice.value) || parsedSalePrice.value < 0) {
      invalidCount++;
      rows.push({
        rowNumber,
        status: "invalid",
        reason: rawSalePrice ? `ราคาขายไม่ถูกต้อง (${rawSalePrice})` : "ไม่พบราคาขาย",
        payload: null,
      });
      return;
    }

    const rawCost = getCell(row, iCost);
    let cost_price: number | undefined;
    if (rawCost !== "") {
      const pc = parseNumberCell(rawCost);
      if (!pc.ok || Number.isNaN(pc.value) || pc.value < 0) {
        invalidCount++;
        rows.push({ rowNumber, status: "invalid", reason: `ราคาทุนไม่ถูกต้อง (${rawCost})`, payload: null });
        return;
      }
      cost_price = pc.value;
    }

    const rawStock = getCell(row, iStock);
    let initial_stock: number | undefined;
    if (rawStock !== "") {
      const ps = parseNumberCell(rawStock);
      if (!ps.ok || Number.isNaN(ps.value) || ps.value < 0) {
        invalidCount++;
        rows.push({ rowNumber, status: "invalid", reason: `จำนวนสต็อกไม่ถูกต้อง (${rawStock})`, payload: null });
        return;
      }
      initial_stock = ps.value;
    }

    const rawMinStock = getCell(row, iMinStock);
    let min_stock: number | undefined;
    if (rawMinStock !== "") {
      const pm = parseNumberCell(rawMinStock);
      if (!pm.ok || Number.isNaN(pm.value) || pm.value < 0) {
        invalidCount++;
        rows.push({ rowNumber, status: "invalid", reason: `สต็อกขั้นต่ำไม่ถูกต้อง (${rawMinStock})`, payload: null });
        return;
      }
      min_stock = pm.value;
    }

    const barcode = getCell(row, iBarcode) || null;
    const category_name = getCell(row, iCategory) || undefined;
    const unit_name = getCell(row, iUnit) || undefined;
    const description = getCell(row, iDesc) || undefined;
    const rawMeasure = getCell(row, iMeasure);
    const measure = rawMeasure ? parseMeasureGroup(rawMeasure) : null;

    if (category_name && autoCreateCategories && !existingCatSet.has(category_name.toLowerCase())) {
      newCatSet.add(category_name);
    }

    const payload: BulkImportProductRowInput = {
      barcode,
      name,
      description,
      category_name,
      unit_name,
      cost_price,
      sale_price: parsedSalePrice.value,
      initial_stock,
      min_stock,
      ...(measure ?? {}),
    };

    const existingMatch =
      (barcode ? byBarcode.get(barcode) : undefined) ?? byName.get(name.toLowerCase());
    const dupInFile =
      (barcode ? seenBarcodes.has(barcode) : false) || seenNames.has(name.toLowerCase());

    if (existingMatch || dupInFile) {
      duplicateCount++;
      const matchedName = existingMatch?.name ?? name;
      const reason = existingMatch
        ? barcode && byBarcode.get(barcode)
          ? `บาร์โค้ดซ้ำกับ "${matchedName}"`
          : `ชื่อสินค้าซ้ำกับ "${matchedName}"`
        : "ซ้ำกับแถวก่อนหน้าในไฟล์นี้";
      rows.push({
        rowNumber,
        status: duplicateMode === "update" ? "duplicate_update" : "duplicate_skip",
        reason,
        payload,
        matchedProductName: matchedName,
      });
      if (duplicateMode === "update") {
        readyPayloads.push(payload);
      }
    } else {
      newCount++;
      rows.push({
        rowNumber,
        status: "new",
        reason: "พร้อมเพิ่มใหม่",
        payload,
      });
      readyPayloads.push(payload);
    }

    if (barcode) seenBarcodes.add(barcode);
    seenNames.add(name.toLowerCase());
  });

  return {
    rows,
    newCount,
    duplicateCount,
    invalidCount,
    readyPayloads,
    newCategoryNames: Array.from(newCatSet),
  };
}
