import { useEffect } from 'react';
import { Notice, type NoticeTone } from '../../shared/ui/Notice';
import type { useReplyRecovery } from './useReplyRecovery';
import { useMessageCopy } from './useMessageCopy';
import './replyRecovery.css';

/** Báo xong việc thì tự ẩn sau chừng này; vẫn đóng sớm được. */
const DONE_MS = 6000;

/** Khung báo mạng trên ô nhắn. ``held``: tin vừa gửi đang chờ có mạng (chatTurn.ts), Companion không có hàng chờ này. */
export function ReplyRecoveryNotice({ recovery, held = false }: { recovery: ReturnType<typeof useReplyRecovery>; held?: boolean }) {
  const { online, status, cancel } = recovery;
  useEffect(() => {
    if (!online || status !== 'recovered') return;
    const timer = setTimeout(cancel, DONE_MS);
    return () => clearTimeout(timer);
  }, [online, status, cancel]);
  const [tone, text]: [NoticeTone, string | null] = held ? ['info', 'Mất kết nối. Tin sẽ gửi khi có mạng lại.']
    : !online && recovery.pending ? ['warning', 'Mất kết nối. Câu trả lời sẽ hiện tiếp khi có mạng lại.']
    : !online ? ['warning', 'Mất kết nối. Bạn kiểm tra lại mạng nhé.']
    : status === 'waiting' || status === 'syncing' ? ['info', 'Có mạng lại rồi, Peto đang lấy tiếp câu trả lời…']
    : status === 'continuing' ? ['info', 'Peto vẫn đang trả lời. Câu trả lời sẽ hiện đủ khi xong.']
    : status === 'recovered' ? ['info', 'Đã lấy lại đủ câu trả lời.']
    : status === 'partial' ? ['info', 'Đã lấy lại phần Peto viết được. Câu trả lời này chưa xong.']
    : status === 'failed' ? ['danger', 'Chưa lấy lại được câu trả lời. Phần đang có vẫn được giữ.'] : ['info', null];
  if (!text) return null;
  // Một khung giữ nguyên suốt các bước, chỉ đổi chữ: không nháy và trình đọc màn hình đọc đúng phần đổi.
  return <Notice tone={tone} className="reply-recovery" onClose={online && !held && !recovery.pending ? cancel : undefined} closeLabel="Đóng thông báo đồng bộ"
    actions={online && status === 'failed' && <button type="button" onClick={recovery.retry}>Kiểm tra lại</button>}>{text}</Notice>;
}

export function EditDraftNotice({ text, message, action, onDiscard }: {
  text: string; message: string; action?: { label: string; run: () => void; disabled?: boolean }; onDiscard: () => void;
}) {
  const copy = useMessageCopy();
  return <div className="rejected-edit">
    <span role="status">{message}</span>
    {text && <textarea aria-label="Bản sửa chưa gửi" value={text} rows={2} readOnly />}
    <div className="rejected-edit-actions">
      {action && <button type="button" disabled={action.disabled} onClick={action.run}>{action.label}</button>}
      {text && <button type="button" onClick={() => void copy.copy(text)}>{copy.label}</button>}
      <button type="button" onClick={onDiscard}>Bỏ bản sửa</button>
    </div>
  </div>;
}
