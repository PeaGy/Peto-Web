import { useEffect, useRef } from 'react';
import type { Message } from '../../shared/api/api';
import { ChatMessage } from '../chat/ChatMessage';
import { SendIcon } from '../chat/Composer';
import { joinDraft, splitDraft } from '../chat/draftLinks';
import { QuoteExcerpt } from '../chat/QuotedFollowup';
import type { PageQuote } from '../chat/chatDrafts';
import { useKeyboardLift } from './useKeyboardLift';

/** "Hỏi Peto" của khung bên phải. Đoạn đang hỏi và chữ đang gõ là bản nháp của ô nhắn, nên hỏi ở đâu cũng là một. */
export interface PageAsking {
  quote: PageQuote | null; draft: string; files: number;
  onAsk: (quote: PageQuote) => void; onRemoveQuote: () => void; onDraftChange: (draft: string) => void;
  canSend: boolean; busy: boolean; stopping: boolean; onSubmit: () => void; onStop: () => void;
  /** Câu trả lời cuối của hội thoại, và trang mà lượt vừa rồi để gợi ý lên. */
  reply?: Message; suggested: string | null; error: string | null;
}

/** Ô hỏi ngay trong trang ở màn hẹp, nơi khung phủ kín ô nhắn: hỏi, xem Peto đang làm gì, rồi đọc câu trả lời nếu Peto không
 * để gợi ý nào trên trang. */
export function PageAskBox({ asking, sent, onSend, onDone, onOpenChat, onOpenDocument }: {
  asking: PageAsking; /** Lượt đang chạy hay vừa xong được gửi từ ô này. */ sent: boolean;
  onSend: () => void; onDone: () => void; onOpenChat: () => void; onOpenDocument: (item: { id: string; version: number }) => void;
}) {
  const box = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null);
  const { quote, draft, busy, error, reply } = asking;
  const form = Boolean(quote) && !(sent && busy);
  useKeyboardLift(box);
  useEffect(() => { if (form) field.current?.focus({ preventScroll: true }); }, [form, quote]);
  const { text, links } = splitDraft(draft);
  const send = () => { if (asking.canSend) onSend(); };
  const live = reply?.work?.steps.filter(step => step.state === 'live').at(-1);
  return <div className="page-askbox" ref={box}>
    {form && quote ? <form className="composer" onSubmit={event => { event.preventDefault(); send(); }}>
      <QuoteExcerpt quote={quote} onRemove={asking.onRemoveQuote} />
      <textarea ref={field} rows={2} value={text} aria-label="Nhờ Peto" placeholder={quote.text ? 'Nhờ Peto làm gì với đoạn này?' : 'Nhờ Peto làm gì với tài liệu này?'} enterKeyHint="send"
        onChange={event => asking.onDraftChange(joinDraft(event.target.value, links))}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); send(); }
          else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); asking.onRemoveQuote(); }
        }} />
      <div className="page-askbox-row">
        <span role={error && sent ? 'alert' : undefined}>{error && sent ? error : busy ? 'Peto đang trả lời một câu khác.' : links.length + asking.files ? `Gửi kèm ${links.length + asking.files} mục đang đính ở ô nhắn.` : ''}</span>
        <button type="submit" className="send" disabled={!asking.canSend} aria-label="Gửi"><SendIcon /></button>
      </div>
    </form> : sent && busy ? <div className="page-askbox-card page-askbox-row">
      <span role="status" className="work-shimmer">{live?.label ?? 'Peto đang viết…'}</span>
      <button type="button" disabled={asking.stopping} onClick={asking.onStop}>{asking.stopping ? 'Đang dừng…' : 'Dừng'}</button>
    </div> : <div className="page-askbox-card">
      <div className="page-askbox-answer" tabIndex={0} role="region" aria-label="Peto trả lời">
        {error ? <p role="alert">{error}</p> : reply?.role === 'assistant' && <ChatMessage message={{ ...reply, work: undefined }} live={false} writing={false} actionsDisabled onPreview={onOpenDocument} />}</div>
      <div className="page-askbox-row"><button type="button" onClick={onOpenChat}>Xem trong trò chuyện</button><button type="button" onClick={onDone}>Đóng</button></div>
    </div>}
  </div>;
}
