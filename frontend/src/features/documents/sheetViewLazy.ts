// Lưới xem bảng tính (thanh công thức, biểu đồ) tải riêng khi mở bảng tính lần đầu ở khung bên phải.
import { preloadable } from "../../shared/ui/preloadable";

export const sheetView = preloadable(() => import("./SheetView"));
