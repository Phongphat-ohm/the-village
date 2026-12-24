import Swal from "sweetalert2";

const baseSwal = Swal.mixin({
  buttonsStyling: false,
  reverseButtons: true,
  customClass: {
    popup: "village-swal-popup",
    title: "village-swal-title",
    htmlContainer: "village-swal-html",
    actions: "village-swal-actions",
    confirmButton: "village-swal-confirm",
    cancelButton: "village-swal-cancel",
    input: "village-swal-textarea",
  },
});

const toastMixin = Swal.mixin({
  toast: true,
  position: "bottom-end",
  showConfirmButton: false,
  timerProgressBar: true,
  customClass: {
    popup: "village-swal-toast",
  },
});

export const swal = {
  toastSuccess(title: string) {
    return toastMixin.fire({ icon: "success", title, timer: 3200 });
  },
  toastError(title: string) {
    return toastMixin.fire({ icon: "error", title, timer: 4500 });
  },
  toastInfo(title: string) {
    return toastMixin.fire({ icon: "info", title, timer: 3000 });
  },
  alertSuccess(title: string, text?: string) {
    return baseSwal.fire({
      icon: "success",
      title,
      text,
      confirmButtonText: "ตกลง",
    });
  },
  alertError(title: string, text?: string) {
    return baseSwal.fire({
      icon: "error",
      title,
      text,
      confirmButtonText: "รับทราบ",
    });
  },
  async confirm(opts: {
    title: string;
    text?: string;
    confirmText?: string;
    cancelText?: string;
    danger?: boolean;
  }): Promise<boolean> {
    const res = await baseSwal.fire({
      icon: opts.danger ? "warning" : "question",
      title: opts.title,
      text: opts.text,
      showCancelButton: true,
      confirmButtonText: opts.confirmText ?? "ยืนยัน",
      cancelButtonText: opts.cancelText ?? "ยกเลิก",
      customClass: {
        popup: "village-swal-popup",
        title: "village-swal-title",
        htmlContainer: "village-swal-html",
        actions: "village-swal-actions",
        confirmButton: opts.danger ? "village-swal-danger" : "village-swal-confirm",
        cancelButton: "village-swal-cancel",
      },
    });
    return res.isConfirmed;
  },
  async promptReason(title: string, placeholder = "ระบุเหตุผล..."): Promise<string | null> {
    const res = await baseSwal.fire({
      title,
      input: "textarea",
      inputPlaceholder: placeholder,
      showCancelButton: true,
      confirmButtonText: "ยืนยัน",
      cancelButtonText: "ยกเลิก",
      inputValidator: (value) => {
        if (!value || !value.trim()) {
          return "กรุณาระบุเหตุผลก่อนดำเนินการ";
        }
        return null;
      },
      customClass: {
        popup: "village-swal-popup",
        title: "village-swal-title",
        actions: "village-swal-actions",
        confirmButton: "village-swal-danger",
        cancelButton: "village-swal-cancel",
        input: "village-swal-textarea",
      },
    });
    if (!res.isConfirmed || typeof res.value !== "string") return null;
    return res.value.trim();
  },
};
