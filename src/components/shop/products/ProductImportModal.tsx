import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Info,
  RefreshCw,
  Sparkles,
  Upload,
} from "lucide-react";
import type {
  BulkImportProductsResult,
  ShopCategoryDto,
  ShopProductDto,
} from "../../../types/shop";
import { shopApi } from "../../../lib/shopApi";
import {
  autoMapColumns,
  buildImportPreview,
  getSheetHeadersAndData,
  parseImportFile,
  PRODUCT_IMPORT_FIELDS,
  type ImportFieldKey,
  type ParsedImportWorkbook,
} from "../../../lib/shopProductImport";
import { formatBaht } from "../../../lib/pdfShopReceipt";
import { swal } from "../../../lib/swal";
import { Modal } from "../../Modal";
import { Autocomplete } from "../../Autocomplete";

type Step = 1 | 2 | 3;
type PreviewFilter = "all" | "new" | "duplicate" | "invalid";

interface ProductImportModalProps {
  open: boolean;
  products: ShopProductDto[];
  categories: ShopCategoryDto[];
  onClose: () => void;
  onImported: () => Promise<void> | void;
}

export function ProductImportModal({
  open,
  products,
  categories,
  onClose,
  onImported,
}: ProductImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<Step>(1);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);

  const [workbook, setWorkbook] = useState<ParsedImportWorkbook | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [hasHeaderRow, setHasHeaderRow] = useState(true);
  const [mapping, setMapping] = useState<Record<number, ImportFieldKey | null>>({});
  const [autoMappedCols, setAutoMappedCols] = useState<Set<number>>(new Set());

  const [defaultCategoryId, setDefaultCategoryId] = useState<number | null>(null);
  const [autoCreateCategories, setAutoCreateCategories] = useState(true);
  const [duplicateMode, setDuplicateMode] = useState<"skip" | "update">("skip");
  const [addStockOnUpdate, setAddStockOnUpdate] = useState(false);

  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>("all");
  const [result, setResult] = useState<BulkImportProductsResult | null>(null);

  // Reset state whenever modal opens fresh
  useEffect(() => {
    if (!open) return;
    setStep(1);
    setWorkbook(null);
    setSheetIdx(0);
    setHasHeaderRow(true);
    setMapping({});
    setAutoMappedCols(new Set());
    setDefaultCategoryId(categories[0]?.id ?? null);
    setAutoCreateCategories(true);
    setDuplicateMode("skip");
    setAddStockOnUpdate(false);
    setPreviewFilter("all");
    setResult(null);
  }, [open, categories]);

  const activeSheet = workbook?.sheets[sheetIdx] ?? null;
  const { headers, dataRows } = useMemo(() => {
    if (!activeSheet) return { headers: [] as string[], dataRows: [] as string[][] };
    return getSheetHeadersAndData(activeSheet, hasHeaderRow);
  }, [activeSheet, hasHeaderRow]);

  // Re-run Auto-Map whenever active sheet or header toggle changes
  useEffect(() => {
    if (!activeSheet || headers.length === 0) return;
    const auto = autoMapColumns(headers);
    setMapping(auto);
    const matched = new Set<number>();
    Object.entries(auto).forEach(([k, v]) => {
      if (v) matched.add(Number(k));
    });
    setAutoMappedCols(matched);
  }, [activeSheet, hasHeaderRow, headers]);

  const requiredMapped = useMemo(() => {
    const vals = new Set(Object.values(mapping).filter(Boolean));
    return {
      hasName: vals.has("name"),
      hasSalePrice: vals.has("sale_price"),
    };
  }, [mapping]);

  const preview = useMemo(() => {
    if (!workbook || step !== 3) return null;
    return buildImportPreview(
      dataRows,
      mapping,
      duplicateMode,
      products,
      categories.map((c) => c.name),
      autoCreateCategories
    );
  }, [workbook, step, dataRows, mapping, duplicateMode, products, categories, autoCreateCategories]);

  const filteredPreviewRows = useMemo(() => {
    if (!preview) return [];
    if (previewFilter === "all") return preview.rows;
    if (previewFilter === "new") return preview.rows.filter((r) => r.status === "new");
    if (previewFilter === "duplicate") {
      return preview.rows.filter(
        (r) => r.status === "duplicate_skip" || r.status === "duplicate_update"
      );
    }
    return preview.rows.filter((r) => r.status === "invalid");
  }, [preview, previewFilter]);

  const categoryOptions = useMemo(
    () =>
      categories.map((c) => ({
        value: c.id,
        label: c.name,
        sublabel: c.code,
        keywords: `${c.code} ${c.name}`,
      })),
    [categories]
  );

  const handleSelectFile = async (file: File | null | undefined) => {
    if (!file) return;
    const ext = file.name.toLowerCase();
    if (!ext.endsWith(".xlsx") && !ext.endsWith(".xls") && !ext.endsWith(".csv") && !ext.endsWith(".tsv")) {
      swal.alertError("รูปแบบไฟล์ไม่รองรับ", "กรุณาเลือกไฟล์ .xlsx, .xls หรือ .csv เท่านั้น");
      return;
    }
    setParsing(true);
    try {
      const parsed = await parseImportFile(file);
      setWorkbook(parsed);
      setSheetIdx(0);
      setResult(null);
    } catch (e) {
      swal.alertError("อ่านไฟล์ไม่สำเร็จ", String(e));
    } finally {
      setParsing(false);
    }
  };

  const handleChangeMapping = (colIdx: number, fieldKey: ImportFieldKey | "") => {
    setMapping((prev) => {
      const next: Record<number, ImportFieldKey | null> = { ...prev };
      // Prevent two columns from mapping to the same system field
      if (fieldKey !== "") {
        for (const k of Object.keys(next)) {
          if (Number(k) !== colIdx && next[Number(k)] === fieldKey) {
            next[Number(k)] = null;
          }
        }
        next[colIdx] = fieldKey;
      } else {
        next[colIdx] = null;
      }
      return next;
    });
    setAutoMappedCols((prev) => {
      const next = new Set(prev);
      next.delete(colIdx);
      return next;
    });
  };

  const handleGoStep2 = () => {
    if (!workbook || !activeSheet || dataRows.length === 0) {
      swal.alertError("ยังไม่มีข้อมูล", "กรุณาเลือกไฟล์ที่มีรายการสินค้าอย่างน้อย 1 แถวก่อน");
      return;
    }
    setStep(2);
  };

  const handleGoStep3 = () => {
    if (!requiredMapped.hasName || !requiredMapped.hasSalePrice) {
      swal.alertError(
        "จับคู่คอลัมน์ไม่ครบ",
        "กรุณาจับคู่คอลัมน์ที่จำเป็นอย่างน้อย 2 คอลัมน์: ชื่อสินค้า และ ราคาขาย"
      );
      return;
    }
    if (!defaultCategoryId) {
      swal.alertError("ยังไม่ได้เลือกหมวดหมู่ตั้งต้น", "กรุณาเลือกหมวดหมู่ตั้งต้นสำหรับรายการที่ไม่ได้ระบุหมวดหมู่");
      return;
    }
    setPreviewFilter("all");
    setStep(3);
  };

  const handleConfirmImport = async () => {
    if (!preview || !defaultCategoryId || preview.readyPayloads.length === 0) return;
    setImporting(true);
    try {
      const res = await shopApi.bulkImportProducts({
        rows: preview.readyPayloads,
        duplicate_mode: duplicateMode,
        default_category_id: defaultCategoryId,
        auto_create_categories: autoCreateCategories,
        add_stock_on_update: duplicateMode === "update" && addStockOnUpdate,
      });
      setResult(res);
      await onImported();
      swal.toastSuccess(
        `นำเข้าสินค้าสำเร็จ: เพิ่มใหม่ ${res.inserted_count} รายการ` +
          (res.updated_count > 0 ? ` / อัปเดต ${res.updated_count} รายการ` : "")
      );
    } catch (e) {
      swal.alertError("นำเข้าสินค้าไม่สำเร็จ", String(e));
    } finally {
      setImporting(false);
    }
  };

  const handleSafeClose = () => {
    if (importing) return;
    onClose();
  };

  const renderFooter = () => {
    if (result) {
      return (
        <div className="flex w-full items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleSafeClose}
            className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
          >
            ปิดหน้าต่าง
          </button>
        </div>
      );
    }
    if (step === 1) {
      return (
        <div className="flex w-full items-center justify-between">
          <button
            type="button"
            onClick={handleSafeClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={!workbook || parsing || dataRows.length === 0}
            onClick={handleGoStep2}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            ถัดไป: จับคู่คอลัมน์ <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      );
    }
    if (step === 2) {
      return (
        <div className="flex w-full items-center justify-between">
          <button
            type="button"
            onClick={() => setStep(1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" /> ย้อนกลับ
          </button>
          <button
            type="button"
            disabled={!requiredMapped.hasName || !requiredMapped.hasSalePrice || !defaultCategoryId}
            onClick={handleGoStep3}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            ถัดไป: ตรวจสอบข้อมูล <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      );
    }
    return (
      <div className="flex w-full items-center justify-between">
        <button
          type="button"
          disabled={importing}
          onClick={() => setStep(2)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <ArrowLeft className="h-4 w-4" /> แก้ไขการจับคู่
        </button>
        <button
          type="button"
          disabled={importing || !preview || preview.readyPayloads.length === 0}
          onClick={handleConfirmImport}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {importing ? (
            <>
              <RefreshCw className="h-4 w-4 animate-spin" /> กำลังนำเข้า...
            </>
          ) : (
            <>
              <CheckCircle2 className="h-4 w-4" /> ยืนยันนำเข้า{" "}
              <span className="font-mono-num">{preview?.readyPayloads.length ?? 0}</span> รายการ
            </>
          )}
        </button>
      </div>
    );
  };

  return (
    <Modal
      open={open}
      onClose={handleSafeClose}
      title="นำเข้าข้อมูลสินค้า (Excel / CSV)"
      subtitle="ใช้ไฟล์สินค้าที่มีอยู่แล้วได้ทันที ไม่ต้องใช้ไฟล์ต้นแบบ — เลือกจับคู่คอลัมน์ได้เอง"
      maxWidth="4xl"
      footer={renderFooter()}
    >
      <div className="space-y-4">
        {/* Stepper */}
        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
          {([
            [1, "1. เลือกไฟล์ & คู่มือคอลัมน์"],
            [2, "2. จับคู่คอลัมน์ & ตั้งค่า"],
            [3, "3. ตรวจสอบ & นำเข้า"],
          ] as Array<[Step, string]>).map(([s, label], idx) => {
            const active = step === s;
            const done = step > s || Boolean(result);
            return (
              <div key={s} className="flex flex-1 items-center gap-2">
                <div
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition-colors ${
                    active
                      ? "bg-blue-700 text-white"
                      : done
                      ? "bg-blue-100 text-blue-800"
                      : "text-slate-500"
                  }`}
                >
                  {done && !active && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
                  <span className="truncate">{label}</span>
                </div>
                {idx < 2 && <div className="h-px w-3 bg-slate-300 shrink-0" />}
              </div>
            );
          })}
        </div>

        {/* Result Summary View */}
        {result && (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-600 mt-0.5" />
              <div>
                <div className="text-base font-semibold text-emerald-900">นำเข้าข้อมูลสินค้าเสร็จสมบูรณ์</div>
                <p className="text-sm text-emerald-700 mt-0.5">
                  ระบบบันทึกข้อมูลและอัปเดตรายการสินค้าเรียบร้อยแล้ว
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-xs text-slate-500">เพิ่มสินค้าใหม่</div>
                <div className="text-2xl font-bold text-blue-700 font-mono-num">{result.inserted_count}</div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-xs text-slate-500">อัปเดตสินค้าเดิม</div>
                <div className="text-2xl font-bold text-amber-600 font-mono-num">{result.updated_count}</div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-xs text-slate-500">ข้ามรายการซ้ำ</div>
                <div className="text-2xl font-bold text-slate-600 font-mono-num">{result.skipped_duplicate_count}</div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-xs text-slate-500">สร้างหมวดหมู่ใหม่</div>
                <div className="text-2xl font-bold text-emerald-700 font-mono-num">{result.created_categories_count}</div>
              </div>
            </div>
            {result.created_category_names.length > 0 && (
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
                <span className="font-semibold">หมวดหมู่ที่สร้างให้อัตโนมัติ:</span>{" "}
                {result.created_category_names.join(", ")}
              </div>
            )}
            {result.errors.length > 0 && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 space-y-1 max-h-40 overflow-y-auto">
                <div className="font-semibold">รายการที่ถูกข้ามเนื่องจากข้อมูลไม่ถูกต้อง ({result.errors.length}):</div>
                {result.errors.map((err, i) => (
                  <div key={i}>• {err}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Step 1: Upload + Column Guide */}
        {!result && step === 1 && (
          <div className="space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                handleSelectFile(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`cursor-pointer rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                dragging
                  ? "border-blue-600 bg-blue-50"
                  : workbook
                  ? "border-emerald-300 bg-emerald-50/50 hover:bg-emerald-50"
                  : "border-slate-300 bg-slate-50 hover:border-blue-400 hover:bg-blue-50/40"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.tsv"
                className="hidden"
                onChange={(e) => {
                  handleSelectFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              {parsing ? (
                <div className="flex flex-col items-center gap-2 text-blue-700">
                  <RefreshCw className="h-8 w-8 animate-spin" />
                  <div className="text-sm font-medium">กำลังอ่านไฟล์...</div>
                </div>
              ) : workbook ? (
                <div className="flex flex-col items-center gap-1.5">
                  <FileSpreadsheet className="h-9 w-9 text-emerald-600" />
                  <div className="text-sm font-semibold text-slate-900">{workbook.fileName}</div>
                  <div className="text-xs text-slate-600">
                    พบข้อมูล <span className="font-mono-num font-semibold">{dataRows.length}</span> แถว •{" "}
                    <span className="font-mono-num font-semibold">{headers.length}</span> คอลัมน์ (คลิกเพื่อเปลี่ยนไฟล์)
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1.5">
                  <Upload className="h-9 w-9 text-blue-700" />
                  <div className="text-sm font-semibold text-slate-800">
                    ลากไฟล์มาวางที่นี่ หรือคลิกเพื่อเลือกไฟล์
                  </div>
                  <div className="text-xs text-slate-500">
                    รองรับไฟล์ <span className="font-mono-num">.xlsx</span>, <span className="font-mono-num">.xls</span> และ{" "}
                    <span className="font-mono-num">.csv</span> (UTF-8 ภาษาไทย)
                  </div>
                </div>
              )}
            </div>

            {workbook && (
              <div className="flex flex-wrap items-center gap-4 rounded-lg border border-slate-200 bg-white px-4 py-3">
                {workbook.sheets.length > 1 && (
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-medium text-slate-700">เลือก Sheet:</label>
                    <select
                      value={sheetIdx}
                      onChange={(e) => setSheetIdx(Number(e.target.value))}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                    >
                      {workbook.sheets.map((sh, i) => (
                        <option key={sh.name} value={i}>
                          {sh.name} ({sh.rows.length} แถว)
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={hasHeaderRow}
                    onChange={(e) => setHasHeaderRow(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  แถวแรกของไฟล์เป็นชื่อหัวคอลัมน์
                </label>
              </div>
            )}

            {/* Required / Optional Column Guide */}
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 mb-2.5">
                <Info className="h-4 w-4 text-blue-700" />
                คู่มือคอลัมน์ที่รองรับ (จัดเรียงลำดับอย่างไรก็ได้)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {PRODUCT_IMPORT_FIELDS.map((f) => (
                  <div
                    key={f.key}
                    className={`rounded-lg border px-3 py-2 text-xs ${
                      f.required
                        ? "border-blue-200 bg-blue-50/70"
                        : "border-slate-200 bg-slate-50/60"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{f.label}</span>
                      {f.required ? (
                        <span className="rounded bg-blue-700 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          จำเป็น
                        </span>
                      ) : f.recommended ? (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          แนะนำ
                        </span>
                      ) : (
                        <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          เพิ่มเติม
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600">{f.hint}</div>
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      ถ้าไม่เลือก: {f.defaultLabel}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Step 2: Column Mapping & Import Settings */}
        {!result && step === 2 && (
          <div className="space-y-4">
            {(!requiredMapped.hasName || !requiredMapped.hasSalePrice) && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>
                  กรุณาจับคู่คอลัมน์จำเป็นให้ครบ:{" "}
                  {!requiredMapped.hasName && <strong>ชื่อสินค้า</strong>}
                  {!requiredMapped.hasName && !requiredMapped.hasSalePrice && ", "}
                  {!requiredMapped.hasSalePrice && <strong>ราคาขาย</strong>}
                </span>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 flex items-center justify-between">
                <span>จับคู่คอลัมน์จากไฟล์ ({headers.length} คอลัมน์)</span>
                <span className="inline-flex items-center gap-1 text-[11px] font-normal text-blue-700">
                  <Sparkles className="h-3.5 w-3.5" /> เดาจับคู่อัตโนมัติแล้ว ปรับเปลี่ยนได้อิสระ
                </span>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                {headers.map((header, idx) => {
                  const samples = dataRows
                    .slice(0, 3)
                    .map((r) => r[idx] || "")
                    .filter((s) => s !== "");
                  const mapped = mapping[idx] ?? null;
                  const isAuto = autoMappedCols.has(idx) && mapped !== null;
                  return (
                    <div
                      key={idx}
                      className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 px-4 py-2.5 text-xs hover:bg-slate-50/70"
                    >
                      <div className="sm:col-span-4 min-w-0">
                        <div className="font-semibold text-slate-900 truncate flex items-center gap-1.5">
                          <span className="truncate">{header}</span>
                          {isAuto && (
                            <span className="shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 border border-emerald-200">
                              Auto
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="sm:col-span-4 text-[11px] text-slate-500 truncate">
                        {samples.length > 0 ? samples.join(" · ") : "(ว่าง)"}
                      </div>
                      <div className="sm:col-span-4">
                        <select
                          value={mapped ?? ""}
                          onChange={(e) =>
                            handleChangeMapping(idx, e.target.value as ImportFieldKey | "")
                          }
                          className={`w-full rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                            mapped
                              ? "border-blue-300 bg-blue-50/60 text-blue-900"
                              : "border-slate-300 bg-white text-slate-600"
                          }`}
                        >
                          <option value="">— ไม่นำเข้าคอลัมน์นี้ —</option>
                          {PRODUCT_IMPORT_FIELDS.map((f) => (
                            <option key={f.key} value={f.key}>
                              {f.label}
                              {f.required ? " *" : ""}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Import Options */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <label className="text-xs font-medium text-slate-700 mb-1 block">
                  หมวดหมู่ตั้งต้น (Fallback) *
                </label>
                <Autocomplete
                  options={categoryOptions}
                  value={defaultCategoryId}
                  onChange={(v) => setDefaultCategoryId(v !== null ? Number(v) : null)}
                  placeholder="เลือกหมวดหมู่ตั้งต้น..."
                  clearable={false}
                  size="sm"
                />
                <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={autoCreateCategories}
                    onChange={(e) => setAutoCreateCategories(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  สร้างหมวดหมู่ใหม่อัตโนมัติถ้าชื่อในไฟล์ยังไม่มีในระบบ
                </label>
              </div>
              <div className="space-y-2">
                <div>
                  <label className="text-xs font-medium text-slate-700 mb-1 block">
                    เมื่อพบสินค้าซ้ำ (บาร์โค้ดหรือชื่อตรงกัน)
                  </label>
                  <select
                    value={duplicateMode}
                    onChange={(e) => setDuplicateMode(e.target.value as "skip" | "update")}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    <option value="skip">ข้ามรายการซ้ำ (นำเข้าเฉพาะสินค้าใหม่)</option>
                    <option value="update">อัปเดตทับข้อมูลเดิม (ราคา/ชื่อ/หมวดหมู่/รายละเอียด)</option>
                  </select>
                </div>
                {duplicateMode === "update" && (
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={addStockOnUpdate}
                      onChange={(e) => setAddStockOnUpdate(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700"
                    />
                    นำจำนวนสต็อกในไฟล์บวกเพิ่มเข้าสต็อกเดิม (รับเข้า stock_in)
                  </label>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Step 3: Preview & Validation */}
        {!result && step === 3 && preview && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2">
                <div className="text-xs text-blue-700">พร้อมเพิ่มใหม่</div>
                <div className="text-xl font-bold text-blue-800 font-mono-num">{preview.newCount}</div>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                <div className="text-xs text-amber-800">
                  {duplicateMode === "update" ? "จะอัปเดตทับ (ซ้ำ)" : "จะข้าม (ซ้ำ)"}
                </div>
                <div className="text-xl font-bold text-amber-700 font-mono-num">{preview.duplicateCount}</div>
              </div>
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2">
                <div className="text-xs text-rose-700">ผิดพลาด (จะถูกข้าม)</div>
                <div className="text-xl font-bold text-rose-700 font-mono-num">{preview.invalidCount}</div>
              </div>
            </div>

            {preview.newCategoryNames.length > 0 && (
              <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-800">
                <span className="font-semibold">จะสร้างหมวดหมู่ใหม่อัตโนมัติ ({preview.newCategoryNames.length}):</span>{" "}
                {preview.newCategoryNames.join(", ")}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              {([
                ["all", `ทั้งหมด (${preview.rows.length})`],
                ["new", `เพิ่มใหม่ (${preview.newCount})`],
                ["duplicate", `ซ้ำ (${preview.duplicateCount})`],
                ["invalid", `ผิดพลาด (${preview.invalidCount})`],
              ] as Array<[PreviewFilter, string]>).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setPreviewFilter(k)}
                  className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                    previewFilter === k
                      ? "border-blue-700 bg-blue-700 text-white"
                      : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="max-h-64 overflow-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold w-12">#</th>
                      <th className="px-3 py-2 text-left font-semibold">สถานะ</th>
                      <th className="px-3 py-2 text-left font-semibold">ชื่อสินค้า / บาร์โค้ด</th>
                      <th className="px-3 py-2 text-left font-semibold">หมวดหมู่</th>
                      <th className="px-3 py-2 text-right font-semibold">ราคาขาย</th>
                      <th className="px-3 py-2 text-right font-semibold">สต็อก</th>
                      <th className="px-3 py-2 text-left font-semibold">หมายเหตุ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPreviewRows.slice(0, 200).map((r) => (
                      <tr key={r.rowNumber} className="hover:bg-slate-50/60">
                        <td className="px-3 py-2 font-mono-num text-slate-500">{r.rowNumber}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {r.status === "new" && (
                            <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800">
                              เพิ่มใหม่
                            </span>
                          )}
                          {r.status === "duplicate_update" && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              อัปเดต
                            </span>
                          )}
                          {r.status === "duplicate_skip" && (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                              ข้ามซ้ำ
                            </span>
                          )}
                          {r.status === "invalid" && (
                            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                              ผิดพลาด
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-900">{r.payload?.name ?? "-"}</div>
                          {r.payload?.barcode && (
                            <div className="text-[10px] text-slate-400 font-mono-num">{r.payload.barcode}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-600">{r.payload?.category_name || "(ตั้งต้น)"}</td>
                        <td className="px-3 py-2 text-right font-mono-num">
                          {r.payload ? formatBaht(r.payload.sale_price) : "-"}
                        </td>
                        <td className="px-3 py-2 text-right font-mono-num">
                          {r.payload?.initial_stock !== undefined ? r.payload.initial_stock : "-"}
                        </td>
                        <td className="px-3 py-2 text-[11px] text-slate-500">{r.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {filteredPreviewRows.length > 200 && (
                  <div className="px-3 py-2 text-center text-[11px] text-slate-500 bg-slate-50 border-t border-slate-100">
                    แสดงตัวอย่าง 200 แถวแรก จากทั้งหมด {filteredPreviewRows.length} แถว
                  </div>
                )}
                {filteredPreviewRows.length === 0 && (
                  <div className="px-3 py-6 text-center text-xs text-slate-400">
                    ไม่มีรายการในตัวกรองนี้
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
