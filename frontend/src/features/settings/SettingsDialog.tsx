import { useEffect, useLayoutEffect, useRef, useState, type AnimationEvent, type ReactNode } from "react";
import { SettingsIcon, type SettingsIconName } from "./settingsUi";
import { isReducedMotion } from "../../shared/motion";

export type SettingsSection = "tai-khoan" | "muc-dung" | "giao-dien" | "ca-nhan-hoa" | "tri-nho" | "du-lieu" | SettingsSubpage;
/** Trang con mở từ nút Quản lý trong mục Dữ liệu và kết nối; không có tên riêng ở danh sách mục. */
export type SettingsSubpage = "luu-tru" | "chia-se";

export interface SettingsView {
  open: boolean;
  section: SettingsSection;
  /** Điện thoại: đang ở trang của mục (true) hay ở danh sách mục (false). Máy tính luôn thấy cả hai. */
  page: boolean;
}

export const CLOSED_SETTINGS: SettingsView = { open: false, section: "giao-dien", page: false };

interface SectionInfo { id: SettingsSection; title: string; icon: SettingsIconName; parent?: SettingsSection }

/**
 * Sáu mục, ba cụm ngăn nhau bằng một vạch mảnh, không đặt tên cụm (kiểu "Kẻ thoáng" chủ web chọn ngày 24/12/2026): tài
 * khoản, cách Peto trông và cư xử, dữ liệu. Trước đó là tám mục ngang hàng.
 */
const CLUSTERS: SectionInfo[][] = [
  [
    { id: "tai-khoan", title: "Tài khoản", icon: "idcard" },
    { id: "muc-dung", title: "Mức dùng", icon: "chart" },
  ],
  [
    { id: "giao-dien", title: "Giao diện", icon: "palette" },
    { id: "ca-nhan-hoa", title: "Cá nhân hóa", icon: "user" },
    { id: "tri-nho", title: "Trí nhớ", icon: "bookmark" },
  ],
  [{ id: "du-lieu", title: "Dữ liệu và kết nối", icon: "data" }],
];

export const SETTINGS_SECTIONS: SectionInfo[] = [
  ...CLUSTERS.flat(),
  { id: "luu-tru", title: "Đã lưu trữ", icon: "archive", parent: "du-lieu" },
  { id: "chia-se", title: "Link chia sẻ", icon: "share", parent: "du-lieu" },
];

/** Dưới 720px hộp là danh sách mục rồi tới trang của mục, như ngăn kéo thanh bên. */
function narrow(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(max-width: 720px)").matches;
}

/** Trang của mục chỉ trượt vào, trượt ra trên điện thoại, và chỉ khi Cài đặt → Giao diện → Chuyển động không phải Giảm. */
function slides(): boolean {
  return narrow() && !isReducedMotion();
}

/**
 * Hộp Cài đặt theo Cài đặt của Claude: danh sách mục bên trái, mỗi lần một mục bên phải. Dưới 720px hộp phủ kín màn
 * hình: trước là danh sách mục, chạm một mục thì trang của nó trượt vào như Cài đặt của iOS, nút quay lại đưa về danh
 * sách. Trang con (`parent`) có nút quay lại ở cả máy tính.
 *
 * Mục nào đã mở thì giữ nguyên (chỉ ẩn đi) tới khi rời app, nên chữ đang gõ dở ở Cá nhân hóa không mất khi sang mục khác.
 * `render(mục, đang xem)`: mục chỉ tải dữ liệu khi đang được xem, như trước đây khi cả hộp mở.
 */
export default function SettingsDialog({ view, onView, onClose, render }: {
  view: SettingsView;
  onView: (view: SettingsView) => void;
  onClose: () => void;
  render: (section: SettingsSection, active: boolean) => ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [visited, setVisited] = useState<ReadonlySet<SettingsSection>>(() => new Set());
  const [motion, setMotion] = useState<"push" | "pop" | null>(null);
  const latest = useRef({ view, onView });
  latest.current = { view, onView };
  if (view.open && !visited.has(view.section)) setVisited(new Set(visited).add(view.section));

  // useLayoutEffect: hộp đã mở trước effect của các mục bên trong, vì chúng tải dữ liệu ngay khi thấy mình đang được xem.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (view.open && !dialog.open) {
      dialog.showModal();
      // showModal đặt tiêu điểm vào mục đầu danh sách; mở thẳng Cá nhân hóa hay Trí nhớ thì tiêu điểm phải ở mục đó. Điện thoại
      // đang ở trang của mục thì danh sách nằm khuất sau trang, nên vào nút quay lại.
      const target = view.page && narrow()
        ? dialog.querySelector<HTMLElement>(".settings-back")
        : dialog.querySelector<HTMLElement>('.settings-nav-item[aria-current="page"]');
      target?.focus();
    } else if (!view.open && dialog.open) dialog.close();
  }, [view.open]);

  const current = SETTINGS_SECTIONS.find((item) => item.id === view.section) ?? SETTINGS_SECTIONS[0];
  const parent = SETTINGS_SECTIONS.find((item) => item.id === current.parent);

  // Sang mục khác thì đọc từ đầu mục đó. Nút Quản lý vừa bấm ẩn theo trang cũ, nên vào trang con thì tiêu điểm sang nút
  // quay lại, và quay lại thì về đúng nút Quản lý đó.
  const previous = useRef(current);
  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    const from = previous.current;
    previous.current = current;
    if (!view.open || from === current) return;
    if (current.parent === from.id) dialogRef.current?.querySelector<HTMLElement>(".settings-back")?.focus();
    else if (from.parent === current.id && document.activeElement?.closest(".settings-main")) {
      dialogRef.current?.querySelector<HTMLElement>(`[data-subpage="${from.id}"]`)?.focus({ preventScroll: true });
    }
  }, [view.section]);

  // Hiệu ứng trượt xong thì gỡ; phòng khi trình duyệt không báo animationend (cửa sổ bị ẩn), vẫn gỡ sau một lúc.
  useEffect(() => {
    if (!motion) return;
    const timer = window.setTimeout(() => settle(motion), 400);
    return () => window.clearTimeout(timer);
  }, [motion]);

  function settle(done: "push" | "pop") {
    setMotion(null);
    if (done === "pop") latest.current.onView({ ...latest.current.view, page: false });
  }

  function pick(section: SettingsSection) {
    if (!view.page && slides()) setMotion("push");
    onView({ ...view, section, page: true });
  }

  function back() {
    if (parent) onView({ ...view, section: parent.id });
    else if (slides()) setMotion("pop");
    else onView({ ...view, page: false });
  }

  function ended(event: AnimationEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget && motion) settle(motion);
  }

  return (
    <dialog
      ref={dialogRef}
      className="settings-dialog"
      aria-labelledby="settings-title"
      data-page={view.page ? "section" : "list"}
      data-subpage-open={parent ? "" : undefined}
      data-motion={motion ?? undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <nav className="settings-nav" aria-labelledby="settings-title">
        <h2 id="settings-title" className="settings-nav-title">Cài đặt</h2>
        <div className="settings-nav-scroll">
          {CLUSTERS.map((items) => (
            <ul className="settings-nav-list" key={items[0].id}>
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="settings-nav-item"
                    aria-current={item.id === (parent ?? current).id ? "page" : undefined}
                    onClick={() => pick(item.id)}
                  >
                    <SettingsIcon name={item.icon} />
                    <span className="settings-nav-label">{item.title}</span>
                    <span className="settings-nav-chevron"><SettingsIcon name="chevronRight" size={16} /></span>
                  </button>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </nav>

      <div className="settings-main" onAnimationEnd={ended}>
        <div className="settings-page-head">
          <button type="button" className="settings-back" aria-label={parent ? `Quay lại ${parent.title}` : "Quay lại danh sách cài đặt"} onClick={back}>
            <SettingsIcon name="chevronLeft" size={20} />
          </button>
          <h2 className="settings-page-title">{current.title}</h2>
        </div>
        {/* Chỉ phần dưới tiêu đề mục được cuộn. */}
        <div className="settings-page-body" ref={bodyRef}>
          {SETTINGS_SECTIONS.filter((item) => visited.has(item.id)).map((item) => (
            <section key={item.id} className="settings-page" aria-label={item.title} hidden={item.id !== current.id}>
              {render(item.id, view.open && item.id === current.id)}
            </section>
          ))}
        </div>
      </div>

      <button type="button" className="settings-close" aria-label="Đóng cài đặt" data-tip="Đóng" onClick={onClose}>
        <SettingsIcon name="close" size={18} />
      </button>
    </dialog>
  );
}
