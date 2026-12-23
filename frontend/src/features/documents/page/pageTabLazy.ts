// Trang soạn (ProseMirror, markdown-it, KaTeX) tải riêng khi mở một tài liệu ở khung bên phải lần đầu.
import { preloadable } from '../../../shared/ui/preloadable';

export const pageTab = preloadable(() => import('./PageTab'));
