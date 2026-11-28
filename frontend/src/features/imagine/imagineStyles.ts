/**
 * Chip Phong cách của Tạo ảnh (28/11/2026, chủ web chọn mockup "Lưới ảnh"). Bốn kiểu đầu trùng nhãn với cọ chỉnh ảnh;
 * Pixel và 3D là hai kiểu thêm. Máy chủ giữ câu ghép vào mô tả (features/imagine/api.py, IMAGINE_STYLES); ở đây chỉ có
 * mã, nhãn và ảnh mẫu. Ảnh mẫu là ảnh thật tạo bằng xAI cùng một mô tả (mèo mướp ngủ bên cửa sổ), mỗi ảnh một phong cách.
 */
export type ImagineStyle = 'realistic' | 'manga' | 'illustration' | 'painting' | 'pixel' | 'render3d';

export const IMAGINE_STYLES: { value: ImagineStyle; label: string; image: string }[] = [
  { value: 'realistic', label: 'Chân thực', image: '/imagine-styles/realistic.webp' },
  { value: 'manga', label: 'Manga', image: '/imagine-styles/manga.webp' },
  { value: 'illustration', label: 'Minh họa', image: '/imagine-styles/illustration.webp' },
  { value: 'painting', label: 'Tranh vẽ', image: '/imagine-styles/painting.webp' },
  { value: 'pixel', label: 'Pixel', image: '/imagine-styles/pixel.webp' },
  { value: 'render3d', label: '3D', image: '/imagine-styles/render3d.webp' },
];

export function imagineStyle(value: string | null | undefined) {
  return IMAGINE_STYLES.find(item => item.value === value) ?? null;
}
