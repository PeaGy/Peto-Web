import type { ImagineStyle } from './imagineStyles';

/**
 * Mẫu bắt đầu nhanh của Tạo ảnh (25/12/2026, chủ web chọn mẫu "Ảnh của bạn trước"). Mỗi mẫu là một phiếu ngắn: phiếu ghép
 * các ô đã điền thành mô tả tiếng Việt, rồi đi qua đúng đường gửi của ô nhập. Không có khả năng nào ngoài tạo và sửa ảnh.
 */
export type TemplateDraft = { what: string; text: string; color: string };
export type ImagineTemplate = {
  id: string;
  label: string;
  image: string;
  hint: string;
  /** Ảnh của người dùng: bắt buộc, thêm nếu có, hoặc không dùng. */
  photo?: 'required' | 'optional';
  /** Có ô chữ hiện trên ảnh. */
  text?: boolean;
  whatLabel: string;
  example: string;
  aspect: string;
  style?: ImagineStyle;
  build: (draft: TemplateDraft) => string;
};

/** Câu người dùng gõ thường không có dấu chấm cuối; thêm vào để không dính với câu sau. */
const sentence = (text: string) => { const value = text.trim(); return !value || /[.!?…]$/.test(value) ? value : `${value}.`; };
const lettering = (text: string) => text.trim() ? `Chữ trên ảnh, viết đúng từng chữ và dấu: “${text.trim()}”. Không thêm chữ khác.` : 'Không có chữ trên ảnh.';
const join = (draft: TemplateDraft, ...parts: string[]) => [...parts, draft.color.trim() && `Màu chủ đạo: ${sentence(draft.color)}`].filter(Boolean).join(' ');

export const IMAGINE_TEMPLATES: ImagineTemplate[] = [
  { id: 'linh-vat', label: 'Linh vật', image: '/imagine-templates/linh-vat.svg', hint: 'Từ một câu tả thành một nhân vật riêng, thấy trọn người.',
    whatLabel: 'Nhân vật của bạn', example: 'Con cáo thích đọc sách, đeo khăn xanh', aspect: '1:1',
    build: draft => join(draft, `Linh vật: ${sentence(draft.what)}`, 'Vẽ trọn thân một nhân vật duy nhất, dáng và màu dễ nhận ra, đứng giữa nền trơn. Không có chữ trên ảnh.') },
  { id: 'ap-phich', label: 'Áp phích', image: '/imagine-templates/ap-phich.svg', hint: 'Một hình chính rõ ràng, thêm chữ của bạn nếu cần.',
    whatLabel: 'Áp phích về điều gì', example: 'Đêm nhạc ngoài trời bên bờ biển', aspect: '2:3', text: true,
    build: draft => join(draft, `Áp phích: ${sentence(draft.what)}`, 'Bố cục thoáng, một hình chính rõ ràng.', lettering(draft.text)) },
  { id: 'doi-phong-cach', label: 'Đổi phong cách', image: '/imagine-styles/painting.webp', hint: 'Vẽ lại ảnh của bạn theo phong cách khác.',
    whatLabel: 'Dặn thêm', example: 'Giữ nguyên nụ cười và chiếc mũ', aspect: 'auto', photo: 'required', style: 'illustration',
    build: draft => join(draft, 'Vẽ lại ảnh theo phong cách khác, giữ nguyên chủ thể, khuôn mặt, dáng và bố cục.', sentence(draft.what)) },
  { id: 'anh-dai-dien', label: 'Ảnh đại diện', image: '/imagine-templates/anh-dai-dien.svg', hint: 'Ảnh chân dung gọn gàng từ một ảnh thường.',
    whatLabel: 'Trang phục và nền', example: 'Áo sơ mi trắng, nền xám nhạt', aspect: '1:1', photo: 'required',
    build: draft => join(draft, 'Ảnh chân dung đại diện của người trong ảnh: giữ đúng khuôn mặt, khung từ ngực trở lên, nhìn về ống kính, ánh sáng mềm.', sentence(draft.what)) },
  { id: 'bo-nhan-dan', label: 'Bộ nhãn dán', image: '/imagine-templates/bo-nhan-dan.svg', hint: 'Sáu biểu cảm của cùng một nhân vật.',
    whatLabel: 'Nhân vật của bạn', example: 'Mèo mập lười biếng', aspect: '3:2', photo: 'optional',
    build: draft => join(draft, `Bộ sáu nhãn dán của cùng một nhân vật: ${sentence(draft.what)}`, 'Sáu biểu cảm khác nhau: vui, buồn, giận, ngạc nhiên, buồn ngủ, yêu thích. Xếp ba cột hai hàng, viền trắng quanh từng nhãn, nền trơn. Không có chữ trên ảnh.') },
  { id: 'anh-bia-video', label: 'Ảnh bìa video', image: '/imagine-templates/anh-bia-video.svg', hint: 'Bìa có chữ lớn, nhìn rõ cả trên điện thoại.',
    whatLabel: 'Video về điều gì', example: 'Cách học bài nhanh gấp đôi', aspect: '16:9', photo: 'optional', text: true,
    build: draft => join(draft, `Ảnh bìa video: ${sentence(draft.what)}`, 'Hình chính lớn ở một bên, tương phản mạnh, chữ lớn dễ đọc khi thu nhỏ.', lettering(draft.text)) },
  { id: 'anh-san-pham', label: 'Ảnh sản phẩm', image: '/imagine-templates/anh-san-pham.svg', hint: 'Đặt món đồ vào một khung cảnh đẹp.',
    whatLabel: 'Món đồ và khung cảnh', example: 'Cốc gốm trắng trên bàn gỗ cạnh cửa sổ', aspect: '1:1', photo: 'optional',
    build: draft => join(draft, `Ảnh chụp sản phẩm: ${sentence(draft.what)}`, 'Ánh sáng tự nhiên, bóng đổ mềm, chất liệu rõ nét, nền gọn. Nếu có ảnh kèm theo thì giữ đúng hình dáng và nhãn của món đồ.') },
  { id: 'thiep-chuc', label: 'Thiệp chúc', image: '/imagine-templates/thiep-chuc.svg', hint: 'Tấm thiệp có lời chúc của bạn.',
    whatLabel: 'Thiệp vẽ gì', example: 'Cây thông nhỏ và tuyết rơi, ấm áp', aspect: '3:4', photo: 'optional', text: true,
    build: draft => join(draft, `Thiệp chúc: ${sentence(draft.what)}`, 'Khung viền nhẹ, chừa chỗ thoáng cho lời chúc.', lettering(draft.text)) },
  { id: 'trang-tri-phong', label: 'Trang trí phòng', image: '/imagine-templates/trang-tri-phong.svg', hint: 'Thử kiểu trang trí cho căn phòng của bạn.',
    whatLabel: 'Kiểu trang trí', example: 'Nhiều cây xanh, đồ gỗ sáng, đèn vàng ấm', aspect: 'auto', photo: 'required',
    build: draft => join(draft, `Trang trí lại căn phòng trong ảnh: ${sentence(draft.what)}`, 'Giữ nguyên hình dáng phòng, cửa, cửa sổ và góc chụp.') },
];

export const imagineTemplate = (id: string | null) => IMAGINE_TEMPLATES.find(item => item.id === id) ?? null;
