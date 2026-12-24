import { useEffect, useState } from "react";
import type { ZoneDto } from "../../types/models";
import { api } from "../../lib/api";
import { extractErrorMessage } from "../../lib/format";
import { swal } from "../../lib/swal";
import { Modal } from "../Modal";
import { Spinner } from "../Loading";

interface ZoneFormModalProps {
  open: boolean;
  editing: ZoneDto | null;
  onClose: () => void;
  onSaved: () => void;
}

export function ZoneFormModal({ open, editing, onClose, onSaved }: ZoneFormModalProps) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [leaderName, setLeaderName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCode(editing?.code ?? "");
    setName(editing?.name ?? "");
    setLeaderName(editing?.leader_name ?? "");
    setDescription(editing?.description ?? "");
  }, [open, editing]);

  async function handleSave() {
    if (saving) return;
    if (!code.trim() || !name.trim()) {
      swal.toastError("กรุณาระบุรหัสคุ้มและชื่อคุ้ม");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        leader_name: leaderName.trim(),
        description: description.trim(),
      };
      if (editing) {
        await api.updateZone(editing.id, payload);
        swal.toastSuccess("อัปเดตข้อมูลคุ้มเรียบร้อยแล้ว");
      } else {
        await api.createZone(payload);
        swal.toastSuccess("เพิ่มข้อมูลคุ้มเรียบร้อยแล้ว");
      }
      onSaved();
      onClose();
    } catch (err) {
      swal.alertError("บันทึกไม่สำเร็จ", extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `แก้ไขข้อมูลคุ้ม (${editing.code})` : "เพิ่มคุ้ม / โซนใหม่"}
      subtitle="รหัสคุ้มจะถูกจัดเก็บเป็นตัวพิมพ์ใหญ่และใช้จัดกลุ่มบ้านเลขที่"
      maxWidth="md"
      onSubmit={handleSave}
      footer={
        <>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="h-9 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex h-9 items-center gap-2 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
          >
            {saving && <Spinner className="h-3.5 w-3.5" />}
            <span>{editing ? "บันทึกการแก้ไข" : "เพิ่มคุ้ม"}</span>
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              รหัสคุ้ม <span className="text-red-600">*</span>
            </label>
            <input
              type="text"
              required
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Z01"
              className="font-mono-num h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              ชื่อคุ้ม / โซน <span className="text-red-600">*</span>
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="เช่น คุ้มที่ 1 (บ้านเหนือ)"
              className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">หัวหน้าคุ้ม</label>
          <input
            type="text"
            value={leaderName}
            onChange={(e) => setLeaderName(e.target.value)}
            placeholder="ระบุชื่อหัวหน้าคุ้ม (ไม่บังคับ)"
            className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">หมายเหตุ / ขอบเขตพื้นที่</label>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="รายละเอียดเพิ่มเติม..."
            className="w-full rounded-xl border border-slate-300 p-3 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>
      </div>
    </Modal>
  );
}
