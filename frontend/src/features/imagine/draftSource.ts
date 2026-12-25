/** Ảnh gốc của bản nháp: tệp vừa chọn (gửi kèm dữ liệu) hoặc ảnh đã có trên máy chủ (gửi mã ảnh). */
export type DraftSource = { name: string; preview: string; draftId?: string; size?: number; upload?: { data: string }; imageId?: string };

export const MAX_SOURCE_BYTES = 8 * 1024 * 1024;

/** Lý do tiếng Việt nếu có tệp không dùng được, không thì null. */
export function sourceFileProblem(files: File[]): string | null {
  if (files.some(file => !/^image\/(png|jpeg|webp)$/i.test(file.type) && !(file.type === '' && /\.(png|jpe?g|webp)$/i.test(file.name)))) {
    return 'Peto nhận ảnh PNG, JPEG hoặc WebP để chỉnh sửa.';
  }
  if (files.some(file => file.size === 0 || file.size > MAX_SOURCE_BYTES)) return 'Ảnh gốc phải có nội dung và không vượt quá 8 MB.';
  return null;
}

export function readSourceFile(file: File): Promise<DraftSource> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const preview = String(reader.result ?? '');
      const data = preview.split(',')[1];
      if (!data) return reject(new Error('Không đọc được ảnh. Bạn thử chọn lại nhé.'));
      resolve({ name: file.name, preview, draftId: crypto.randomUUID(), size: file.size, upload: { data } });
    };
    reader.onerror = () => reject(new Error('Không đọc được ảnh. Bạn thử chọn lại nhé.'));
    reader.readAsDataURL(file);
  });
}
