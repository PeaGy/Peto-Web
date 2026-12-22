/**
 * Cỡ hiện ảnh trong tin đã gửi (chủ web chọn mẫu "Gọn như Harness" ngày 22/12/2026): một ảnh thì giữ tỉ lệ trong khung
 * 240 px, nhiều ảnh thì thành ô vuông (chat.css). Máy chủ không lưu kích thước ảnh nên trình duyệt đo lúc ảnh tải xong.
 */
export type ImageDimensions = { width: number; height: number };
type ImageFile = { name: string; size: number };

const LONG_EDGE = 240;
/** Ảnh tí hon vẫn phải đủ to để bấm. */
const SHORTEST = 48;

// Nhớ theo tên và cỡ tệp: ảnh vừa gửi đổi id và địa chỉ khi máy chủ xác nhận nhưng hai thứ này giữ nguyên, nên khung
// không nhảy cỡ. Ô nhắn cũng ghi vào đây, nhờ vậy tin vừa gửi hiện đúng cỡ ngay từ đầu.
const known = new Map<string, ImageDimensions>();
const keyOf = (file: ImageFile) => `${file.size}:${file.name}`;

export function rememberImage(file: ImageFile, image: HTMLImageElement): ImageDimensions | undefined {
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) return undefined;
  const dimensions = { width, height };
  known.set(keyOf(file), dimensions);
  return dimensions;
}

export function knownImage(file: ImageFile): ImageDimensions | undefined {
  return known.get(keyOf(file));
}

/**
 * Chưa biết kích thước thì giữ chỗ bằng khung lớn nhất: ảnh tải xong chỉ làm tin thấp đi, không đẩy cuối hội thoại ra
 * khỏi màn hình. Ảnh quá dài hay quá rộng bị cắt bớt, giữ phần đầu vì đó thường là chỗ có nội dung.
 */
export function singleImageFit(dimensions?: ImageDimensions): ImageDimensions & { objectPosition: string } {
  if (!dimensions) return { width: LONG_EDGE, height: LONG_EDGE, objectPosition: 'center' };
  const natural = dimensions.width / dimensions.height;
  const ratio = Math.min(4, Math.max(0.25, natural));
  const box = ratio >= 1 ? { width: LONG_EDGE, height: LONG_EDGE / ratio } : { width: LONG_EDGE * ratio, height: LONG_EDGE };
  const scale = Math.min(1, dimensions.width / box.width, dimensions.height / box.height);
  return {
    width: Math.max(SHORTEST, Math.round(box.width * scale)),
    height: Math.max(SHORTEST, Math.round(box.height * scale)),
    objectPosition: natural < 0.25 ? 'center top' : natural > 4 ? 'left center' : 'center',
  };
}
