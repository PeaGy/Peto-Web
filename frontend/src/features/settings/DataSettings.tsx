import { useEffect, useState, type ReactNode } from 'react';
import { listConversations, listShares, UnauthorizedError } from '../../shared/api/api';
import type { SettingsSubpage } from './SettingsDialog';
import { Pending, SettingsGroup, SettingsRow } from './settingsUi';

const PAGE = 50;

/**
 * Nhóm "Cuộc trò chuyện" của Cài đặt → Dữ liệu và kết nối (24/12/2026): hai hàng Đã lưu trữ và Link chia sẻ kèm số lượng,
 * nút Quản lý mở trang con. Trước đó mỗi thứ là một mục riêng ở danh sách bên trái.
 */
export default function DataSettings({ open, onOpenPage, onUnauthorized }: {
  open: boolean; onOpenPage: (page: SettingsSubpage) => void; onUnauthorized: () => void;
}) {
  // undefined: đang đếm; null: đếm không được, chỉ bỏ con số, nút Quản lý vẫn dùng được.
  const [archived, setArchived] = useState<string | null | undefined>();
  const [shares, setShares] = useState<string | null | undefined>();
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const count = (load: Promise<string | null>, set: (text: string | null) => void) => void load.then(
      text => { if (!controller.signal.aborted) set(text); },
      (err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof UnauthorizedError) onUnauthorized();
        else set(null);
      });
    count(listConversations(0, PAGE, '', { archived: true }, controller.signal)
      .then(result => `${result.conversations.length}${result.has_more ? '+' : ''} cuộc`), setArchived);
    count(listShares(controller.signal).then(list => `${list.length} link`), setShares);
    return () => controller.abort();
  }, [open, onUnauthorized]);

  const row = (page: SettingsSubpage, label: string, count: string | null | undefined): ReactNode => (
    <SettingsRow label={label}>
      <span className="settings-count"><Pending on={count === undefined}>{count === undefined ? '0 cuộc' : count}</Pending></span>
      <button type="button" className="settings-button" data-subpage={page} aria-label={`Quản lý ${label.toLowerCase()}`}
        onClick={() => onOpenPage(page)}>Quản lý</button>
    </SettingsRow>
  );
  return (
    <SettingsGroup title="Cuộc trò chuyện">
      {row('luu-tru', 'Đã lưu trữ', archived)}
      {row('chia-se', 'Link chia sẻ', shares)}
    </SettingsGroup>
  );
}
