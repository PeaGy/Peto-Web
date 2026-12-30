import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from 'react-dom';
import { useCompact } from '../../shared/useCompact';
import { ComposerSheet } from './ComposerSheet';
import MobileChatSettings from './MobileChatSettings';
import ComposerMenu, { ResearchIcon } from "./ComposerMenu";
import { isSpreadsheetFile } from "./attachments";
import { AttachmentIcon, filePresentation, formatSize, type DraftFile } from "./files";
import AttachmentRail, { RemoveAttachment } from './AttachmentRail';
import ChatImageViewer from './ChatImageViewer';
import EmojiMenu from '../../shared/emoji/EmojiMenu';
import { recallSent } from './sentHistory';
import { rememberImage } from './sentImageSize';
import ChatSettingsMenu from "./ChatSettingsMenu";
import { joinDraft, MAX_DRAFT_LINKS, pastedLink, splitDraft } from "./draftLinks";
import { ComposerLinkChip } from "./LinkChip";
import type { Effort, ModelOption, WebSearchMode, QuotedSource } from "../../shared/api/api";
import { QuoteExcerpt } from './QuotedFollowup';
import { isPastedTextFile, LONG_PASTE_CHARS, pasteAtSelection, pastedTextFile } from './longPaste';
import PastedTextPreview from './PastedTextPreview';
import DictationMenu from './DictationMenu';
import DictationWave from './DictationWave';
import AiNote from './AiNote';
import { useOneLine } from './useOneLine';
import { appendSpeech, useChatDictation } from './useChatDictation';

const ACCEPT =
  "image/jpeg,image/png,image/webp,image/gif,.txt,.md,.csv,.json,.pdf,.docx,.xlsx,.xlsm,.py,.js,.ts,.tsx,.jsx,.css,.html,.xml,.yml,.yaml,.rs,.go,.java,.c,.cpp,.h,.sql,.log";

export function SendIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5 12h14M13 6l6 6-6 6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MicIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}

interface ComposerProps {
  /** Cuộc đã có tin nhắn. Trên máy tính ô nhắn khi đó gom về một hàng; chat mới giữ hai hàng. */
  inChat: boolean;
  /** Hiện dòng nhắc Peto là AI dưới ô nhắn (máy tính, cột chat đủ rộng). */
  aiNote: boolean;
  projectPicker?: ReactNode;
  draft: string;
  onDraftChange: (value: string) => void;
  files: DraftFile[];
  onAddFiles: (files: FileList | File[]) => boolean | void;
  onRemoveFile: (id: string) => void;
  streaming: boolean;
  stopping: boolean;
  canSend: boolean;
  onSubmit: () => void;
  onStop: () => void;
  effort: Effort;
  efforts: { value: Effort; label: string; hint: string }[];
  onEffortChange: (value: Effort) => void;
  webSearch: WebSearchMode;
  onToggleWeb: () => void;
  /** Nghiên cứu sâu cho tin kế tiếp (nhãn "Nghiên cứu sâu ×"); không truyền thì menu + không có mục này. */
  research?: boolean;
  onResearchChange?: (on: boolean) => void;
  /** Menu dấu cộng tắt khi đang trả lời hoặc khi người dùng đang ở tab khác. */
  menuDisabled: boolean;
  /** Model dùng cho tin sắp gửi. */
  model: string;
  models: ModelOption[];
  onModelChange: (value: string) => void;
  /** Gợi ý ở màn hình trống; mảng rỗng thì không hiện gì. */
  formRef: RefObject<HTMLFormElement | null>;
  boxRef: RefObject<HTMLDivElement | null>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  fileRef: RefObject<HTMLInputElement | null>;
  contextKey?: string;
  quote?: QuotedSource;
  onRemoveQuote?: () => void;
  onJumpQuote?: (messageId: number) => void;
  onOpenPage?: (documentId: string) => void;
  /** Tin đã gửi, mới nhất trước, cho phím ↑ (sentHistory.ts). Là hàm vì chỉ cần tính lúc bấm phím. */
  sentTexts?: () => string[];
}

/**
 * Ô nhắn: chữ đang gõ, tệp đính kèm, nút gửi hoặc dừng, và các gợi ý.
 *
 * Chỉ lo phần hiển thị. Bản nháp, danh sách tệp và luồng gửi vẫn nằm ở App vì
 * chúng dính với quy ước giữ nháp tới khi máy chủ xác nhận. Kéo thả do vùng chat
 * nhận chung, còn chọn tệp và dán ảnh vẫn dùng cùng luồng thêm đính kèm.
 */
export default function Composer({
  inChat, aiNote,
  draft, onDraftChange, files, onAddFiles, onRemoveFile,
  streaming, stopping, canSend, onSubmit, onStop,
  effort, efforts, onEffortChange, webSearch, onToggleWeb, menuDisabled, research = false, onResearchChange,
  model, models, onModelChange, formRef, boxRef, textareaRef, fileRef, contextKey, quote, onRemoveQuote, onJumpQuote, onOpenPage, projectPicker, sentTexts,
}: ComposerProps) {
  const compact = useCompact();
  // Nháp gồm chữ đang gõ và các link đã dán (draftLinks.ts); ô chữ chỉ hiện phần chữ, link hiện thành thẻ.
  const { text, links } = splitDraft(draft);
  const [converted, setConverted] = useState<{ file: File; expected: string; restored: string; caret: number } | null>(null);
  const [preview, setPreview] = useState<File | null>(null);
  // Ảnh nháp đang xem to: nhớ theo mã để gỡ ảnh khác không làm nhảy sang ảnh sai.
  const [viewing, setViewing] = useState<string | null>(null);
  const images = files.filter(item => item.previewUrl);
  const viewingAt = images.findIndex(item => item.id === viewing);
  const recalled = useRef(-1);
  useEffect(() => { setConverted(null); setPreview(null); setViewing(null); }, [contextKey]);
  // Micro: chữ nghe được nối vào phần chữ của nháp, link đã dán giữ nguyên.
  const dictation = useChatDictation(text, (value) => onDraftChange(joinDraft(value, links)), contextKey);
  const listening = dictation.phase !== 'off';
  const shown = dictation.interim ? appendSpeech(text, dictation.interim) : text;
  const oneLine = useOneLine(boxRef, shown,
    !compact && inChat && !listening && !quote && !files.length && !links.length && !converted, streaming);
  // Bấm Gửi khi đang nghe: chốt cả phần đang nghe dở vào nháp, đợi App nhận nháp mới rồi mới gửi.
  const [sendAfterDictation, setSendAfterDictation] = useState(false);
  useEffect(() => {
    if (!sendAfterDictation) return;
    setSendAfterDictation(false);
    if (!streaming && canSend) void onSubmit();
  }, [sendAfterDictation, streaming, canSend, onSubmit]);
  const submit = () => {
    if (listening || dictation.interim) {
      const full = dictation.finishForSend();
      if (full !== text) {
        onDraftChange(joinDraft(full, links));
        setSendAfterDictation(true);
        return;
      }
    }
    if (!streaming && canSend) void onSubmit();
  };
  useEffect(() => { if (converted && (streaming || !files.some(item => item.file === converted.file))) setConverted(null); }, [files, streaming, converted]);
  return (
    <form
      ref={formRef}
      className="composer-wrap"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className={oneLine ? 'composer one-line' : 'composer'} ref={boxRef}>
        {quote && <QuoteExcerpt quote={quote} onJump={onJumpQuote} onOpenPage={onOpenPage} onRemove={onRemoveQuote} />}
        {(files.length > 0 || links.length > 0) && (
          <AttachmentRail count={files.length + links.length}>
            {links.map((url) => (
              <ComposerLinkChip key={url} url={url}
                onRemove={() => onDraftChange(joinDraft(text, links.filter((item) => item !== url)))} />
            ))}
            {files.map((item) => {
              const { name } = item.file;
              const presentation = filePresentation({ name, mime: item.file.type, kind: 'file' });
              const card = <>
                <AttachmentIcon kind={presentation.kind} />
                <span><strong>{name}</strong><em>{presentation.label} · {formatSize(item.file.size)}</em></span>
              </>;
              return <li key={item.id} className={`attach-chip${item.previewUrl ? ' image' : ''}`} title={name}>
                {item.previewUrl ? <button type="button" className="attach-image" aria-label={`Xem ${name}`} onClick={() => setViewing(item.id)}>
                  <img src={item.previewUrl} alt="" onLoad={(event) => rememberImage(item.file, event.currentTarget)} />
                </button> : isPastedTextFile(item.file) ? <button type="button" className="attach-pasted-preview" aria-label={`Xem ${name}`} onClick={() => setPreview(item.file)}>
                  {card}
                </button> : card}
                <RemoveAttachment label={`Gỡ ${name}`} disabled={streaming} onClick={() => onRemoveFile(item.id)} />
              </li>;
            })}
          </AttachmentRail>
        )}
        {converted && <p className="paste-conversion" role="status">Đã thêm nội dung dán thành tệp
          <button type="button" disabled={draft !== converted.expected || streaming} title={draft !== converted.expected ? 'Bản nháp đã được sửa; tệp vẫn giữ nội dung đã dán' : undefined} onClick={() => {
            if (draft !== converted.expected || streaming) return;
            const item = files.find(item => item.file === converted.file);
            if (item) onRemoveFile(item.id);
            onDraftChange(converted.restored);
            const caret = converted.caret;
            setConverted(null);
            requestAnimationFrame(() => { textareaRef.current?.focus(); textareaRef.current?.setSelectionRange(caret, caret); });
          }}>Hoàn tác</button>
        </p>}

        <textarea
          ref={textareaRef}
          value={shown}
          readOnly={Boolean(dictation.interim)}
          rows={1}
          className={listening ? 'dictation-listening' : undefined}
          placeholder={listening ? (dictation.phase === 'starting' ? 'Đang mở micro…' : 'Đang nghe…') : quote?.page ? `Nhờ Peto làm gì với ${quote.text ? 'đoạn này' : 'tài liệu này'}?` : 'Nhắn cho Peto…'}
          aria-label="Nhắn cho Peto"
          enterKeyHint="send"
          onChange={(event) => {
            if (dictation.interim) return;
            if (dictation.error) dictation.clearError();
            onDraftChange(joinDraft(event.target.value, links));
          }}
          onPaste={(event) => {
            const pasted = Array.from(event.clipboardData.files);
            if (pasted.length) {
              event.preventDefault();
              onAddFiles(pasted);
              return;
            }
            const incoming = event.clipboardData.getData('text/plain') || event.clipboardData.getData('text');
            if (!streaming && incoming.length > LONG_PASTE_CHARS) {
              const file = pastedTextFile(incoming, files.map(item => item.file.name));
              // Rejected attachments fall back to the browser's normal text paste; never drop the clipboard text.
              if (onAddFiles([file]) !== false) {
                event.preventDefault();
                const inserted = pasteAtSelection(text, incoming, event.currentTarget.selectionStart, event.currentTarget.selectionEnd);
                const expected = joinDraft(inserted.remaining, links);
                onDraftChange(expected);
                setConverted({ file, expected, restored: joinDraft(inserted.restored, links), caret: inserted.caret });
                const caret = Math.min(event.currentTarget.selectionStart, inserted.remaining.length);
                requestAnimationFrame(() => {
                  if (document.activeElement === textareaRef.current) textareaRef.current?.setSelectionRange(caret, caret);
                });
                return;
              }
            }
            // Dán đúng một link thì nó thành thẻ; dán link lẫn với chữ thì vẫn dán chữ như thường.
            const url = pastedLink(event.clipboardData.getData("text"));
            if (!url || links.length >= MAX_DRAFT_LINKS) return;
            event.preventDefault();
            if (!links.includes(url)) onDraftChange(joinDraft(text, [...links, url]));
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              submit();
              return;
            }
            if ((event.key !== "ArrowUp" && event.key !== "ArrowDown") || !sentTexts || listening || dictation.interim
              || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
            // Con trỏ không ở cuối nghĩa là đang đi lại trong tin nhiều dòng: để phím di chuyển như thường.
            const area = event.currentTarget;
            if (links.length || area.selectionStart !== area.value.length || area.selectionEnd !== area.value.length) return;
            const step = recallSent(sentTexts(), text, recalled.current, event.key === "ArrowUp");
            if (!step) return;
            event.preventDefault();
            recalled.current = step.at;
            onDraftChange(step.text);
            requestAnimationFrame(() => area.setSelectionRange(area.value.length, area.value.length));
          }}
        />

        <EmojiMenu area={textareaRef} />

        <div className="composer-bar">
          <div className="composer-tools">
            <input
              ref={fileRef}
              type="file"
              hidden
              multiple
              accept={ACCEPT}
              onChange={(event) => {
                if (event.target.files) onAddFiles(event.target.files);
                event.target.value = "";
              }}
            />
            <ComposerMenu compact={compact} disabled={menuDisabled} webDisabled={webSearch === "off"}
              onAttach={() => fileRef.current?.click()} onToggleWeb={onToggleWeb}
              onResearch={onResearchChange ? () => onResearchChange(true) : undefined} />
            {research && onResearchChange && <span className="research-chip">
              <ResearchIcon size={15} />Nghiên cứu sâu
              <button type="button" aria-label="Bỏ Nghiên cứu sâu" onClick={() => onResearchChange(false)}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
              </button>
            </span>}
          </div>

          <div className="composer-send">
            {listening ? <>
              {/* Đang nghe, như Claude: sóng âm, ✕ bỏ chữ vừa nghe, ✓ giữ chữ và thôi nghe. Enter vẫn gửi cả câu. */}
              <DictationWave stream={dictation.meterStream} />
              <button type="button" className="dictation-action" aria-label="Hủy nhập giọng nói"
                data-tip="Hủy, bỏ chữ vừa nghe" onClick={dictation.cancel}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                  strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
              </button>
              <button type="button" className="dictation-action done" aria-label="Xong nhập giọng nói"
                data-tip="Xong, giữ chữ đã nghe" onClick={() => { dictation.stop(); textareaRef.current?.focus(); }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7" /></svg>
              </button>
            </> : <>
              {dictation.supported && <div className="dictation-group">
                <button type="button" className="dictation-mic" aria-label="Nói để nhập" data-tip="Nói để nhập"
                  onClick={dictation.start}>
                  <MicIcon />
                </button>
                <DictationMenu compact={compact} dictation={dictation} />
              </div>}
            </>}
            {streaming ? (
              <button type="button" className="stop" disabled={stopping} onClick={onStop}>
                {stopping ? "Đang dừng…" : "Dừng"}
              </button>
            ) : !listening && (
              <button type="submit" className="send" disabled={!canSend} aria-label="Gửi">
                <span className="send-text">Gửi</span> <SendIcon />
              </button>
            )}
          </div>
        </div>
      </div>
      {compact ? <div className="mobile-composer-settings">
        {projectPicker}
        <MobileChatSettings key={contextKey} model={model} models={models} onModelChange={onModelChange}
          effort={effort} efforts={efforts} onEffortChange={onEffortChange} disabled={streaming || menuDisabled} />
      </div> : <div className="composer-foot">
        {/* Máy tính, như Claude (27/12/2026, thay mẫu B ngày 24/11): chat mới thì chọn dự án, có tin rồi thì dòng nhắc. */}
        {projectPicker || (aiNote && <AiNote />)}
        <ChatSettingsMenu key={contextKey} model={model} models={models} onModelChange={onModelChange}
          effort={effort} efforts={efforts} onEffortChange={onEffortChange} disabled={streaming || menuDisabled} />
      </div>}
      {compact && dictation.error ? (
        <ComposerSheet label="Nhập giọng nói" onClose={dictation.clearError}>
          <div className="sheet-mic-error">
            <p role="alert">{dictation.error}</p>
            <button type="button" onClick={dictation.clearError}>Đã hiểu</button>
          </div>
        </ComposerSheet>
      ) : (dictation.error || dictation.notice) && (
        <p className={dictation.error ? 'composer-note dictation-note error' : 'composer-note dictation-note'}
          role={dictation.error ? 'alert' : 'status'}>{dictation.error || dictation.notice}</p>
      )}
      {files.some((item) => /\.pdf$/i.test(item.file.name) || item.file.type === "application/pdf") &&
        <p className="composer-note">Peto đọc chữ và dẫn số trang trong PDF, nhận dạng cả trang scan khi máy chủ có OCR. Chữ từ ảnh có thể nhận sai; kết quả đọc sẽ hiện dưới tệp.</p>}
      {files.some((item) => isSpreadsheetFile(item.file)) &&
        <p className="composer-note">Peto đọc dữ liệu, công thức, ghi chú, biểu đồ và bảng tổng hợp trong tệp Excel, và sửa thẳng được trên tệp mà giữ định dạng; chưa xem được hình ảnh và màu ô.</p>}
      {preview && <PastedTextPreview file={preview} onClose={() => setPreview(null)} />}
      {/* Ra khỏi form và khung ô nhắn: màu hộp của .chat-dock không được áp vào khung xem ảnh. */}
      {viewingAt >= 0 && createPortal(<ChatImageViewer index={viewingAt} onIndexChange={(next) => setViewing(images[next].id)} onClose={() => setViewing(null)}
        images={images.map(({ id, file, previewUrl }) => ({ id, name: file.name, mime: file.type, kind: 'image', size: file.size, url: previewUrl! }))} />, document.body)}
    </form>
  );
}
