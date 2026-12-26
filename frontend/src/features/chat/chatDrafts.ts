import type { QuotedPage } from '../../shared/api/api';
import type { DraftFile } from './files';

export const CHAT_DRAFT_PREFIX = 'peto.chat-draft.v1:';
export type NewChatContext = { ownerId: string; projectId: string | null };
export type DraftScope = { ownerId: string; conversationId: string | null; projectId: string | null };
/** Trang đang hỏi ("Hỏi Peto"); xem backend/storage/chat_quotes.py. ``text`` trống là hỏi về cả tài liệu. */
export type PageQuote = { message_id: null; text: string; page: QuotedPage };
export type DraftQuote = { message_id: number; text: string } | PageQuote;
const sameQuote = (a?: DraftQuote, b?: DraftQuote) => JSON.stringify(a) === JSON.stringify(b);
export type EditDraft = { messageId: number; text: string; requestId?: string; conflict?: true };
/** Tin đã bấm gửi mà còn chờ mạng: rời ô nhắn để gõ tiếp được, nhưng vẫn được lưu tới khi máy chủ nhận. */
type HeldDraft = { text: string; files: DraftFile[]; quote?: DraftQuote };
type Draft = { text: string; files: DraftFile[]; revision: number; quote?: DraftQuote; edits: EditDraft[]; held?: HeldDraft };
const joinText = (...parts: string[]) => parts.filter(part => part.trim()).join('\n');
export type DraftSnapshot = { key: string; revision: number; fileIds: string[]; quote?: DraftQuote };

export const MAX_PAGE_QUOTE = 8000;
export function safePageQuote(value: unknown): PageQuote | undefined {
  const { text, page } = value as Partial<PageQuote>;
  if (typeof text !== 'string' || text.length > MAX_PAGE_QUOTE || !page || typeof page !== 'object') return;
  const { id, title, markdown, before, after, inline } = page as Partial<QuotedPage>;
  if (typeof id !== 'string' || !id || typeof title !== 'string' || typeof markdown !== 'string' || typeof before !== 'string' || typeof after !== 'string'
    || typeof inline !== 'boolean' || Boolean(text.trim()) !== Boolean(markdown.trim())) return;
  return { message_id: null, text, page: { id, title, markdown, before, after, inline } };
}
function safeQuote(value: unknown): DraftQuote | undefined {
  if (!value || typeof value !== 'object') return;
  if ((value as Partial<PageQuote>).page) return safePageQuote(value);
  const quote = value as { message_id?: number; text?: string };
  if (Number.isSafeInteger(quote.message_id) && quote.message_id! > 0 && typeof quote.text === 'string'
    && quote.text.trim() && quote.text.length <= 2000) return { message_id: quote.message_id!, text: quote.text };
}

function safeEdit(value: unknown): EditDraft | undefined {
  if (!value || typeof value !== 'object') return;
  const { messageId, text, requestId, conflict } = value as Partial<EditDraft>;
  if (typeof messageId !== 'number' || !Number.isSafeInteger(messageId) || messageId <= 0 || typeof text !== 'string') return;
  if (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(requestId))) return;
  return { messageId, text, requestId, conflict: conflict === true ? true : undefined };
}

export function draftKey(scope: DraftScope): string {
  return CHAT_DRAFT_PREFIX + JSON.stringify(scope.conversationId
    ? [scope.ownerId, 'conversation', scope.conversationId]
    : [scope.ownerId, 'new', scope.projectId]);
}

export function newChatContext(state: unknown, ownerId: string): NewChatContext {
  const value = (state as { chatDraftContext?: NewChatContext } | null)?.chatDraftContext;
  if (value?.ownerId === ownerId && (value.projectId === null || typeof value.projectId === 'string'))
    return { ownerId, projectId: value.projectId };
  return { ownerId, projectId: null };
}

/** Chỉ lưu chữ; File và URL xem trước thuộc bộ nhớ của tab, không đi vào storage. */
export class ChatDraftStore {
  private drafts = new Map<string, Draft>();
  private dirty = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private owner: string | null = null;
  constructor(private storage: () => Storage = () => sessionStorage) {}

  get(key: string): Draft {
    let draft = this.drafts.get(key);
    if (!draft) {
      let text = '';
      let quote: DraftQuote | undefined;
      let edits: EditDraft[] = [];
      try {
        const saved: unknown = JSON.parse(this.storage().getItem(key) ?? 'null');
        if (saved && typeof saved === 'object') {
          if ('text' in saved && typeof saved.text === 'string') text = saved.text;
          if ('quoted_source' in saved) quote = safeQuote(saved.quoted_source);
          // Tải lại trang lúc tin còn chờ mạng: không còn ai gửi hộ, trả tin về ô nhắn.
          if ('held' in saved && saved.held && typeof saved.held === 'object') {
            const held = saved.held as { text?: unknown; quoted_source?: unknown };
            if (typeof held.text === 'string') text = joinText(held.text, text);
            quote ??= safeQuote(held.quoted_source);
          }
          if ('edit_drafts' in saved && Array.isArray(saved.edit_drafts)) {
            edits = saved.edit_drafts.map(safeEdit).filter(edit => edit !== undefined);
          } else if ('rejected_edit' in saved) {
            const legacy = safeEdit(saved.rejected_edit);
            if (legacy) edits = [{ ...legacy, conflict: true }];
          }
        }
      } catch { /* Storage bị chặn hoặc dữ liệu hỏng: vẫn dùng được ô soạn. */ }
      draft = { text, files: [], revision: 0, quote, edits };
      this.drafts.set(key, draft);
    }
    return draft;
  }

  setOwner(owner: string | null) {
    if (this.owner && this.owner !== owner) this.remove(key => this.parts(key)?.[0] === this.owner);
    this.owner = owner;
    this.removeStored(key => !owner || this.parts(key)?.[0] !== owner);
  }

  setText(key: string, text: string) {
    const draft = this.get(key);
    if (draft.text === text) return;
    draft.text = text;
    draft.revision++;
    this.dirty.add(key);
    if (this.timer === undefined) this.timer = setTimeout(() => this.flush(), 250);
  }

  setFiles(key: string, update: DraftFile[] | ((files: DraftFile[]) => DraftFile[])) {
    const draft = this.get(key);
    draft.files = typeof update === 'function' ? update(draft.files) : update;
  }

  setQuote(key: string, value: DraftQuote | null) {
    const quote = safeQuote(value), draft = this.get(key);
    if (sameQuote(draft.quote, quote)) return;
    draft.quote = quote;
    draft.revision++;
    this.dirty.add(key);
    if (this.timer === undefined) this.timer = setTimeout(() => this.flush(), 250);
  }

  saveEdit(key: string, edit: EditDraft) {
    const draft = this.get(key);
    draft.edits = [...draft.edits.filter(previous => previous.messageId !== edit.messageId), edit];
    this.dirty.add(key);
    this.flush();
  }

  resolveEdit(key: string, edit: EditDraft, replacement?: EditDraft) {
    const draft = this.drafts.get(key);
    if (!draft?.edits.includes(edit)) return false;
    draft.edits = draft.edits.flatMap(previous => previous !== edit ? [previous] : replacement ? [replacement] : []);
    this.dirty.add(key);
    this.flush();
    return true;
  }

  snapshot(key: string): DraftSnapshot {
    const draft = this.get(key);
    return { key, revision: draft.revision, fileIds: draft.files.map(file => file.id), ...(draft.quote ? { quote: { ...draft.quote } } : {}) };
  }

  /** Cất tin đang chờ mạng ra khỏi ô nhắn. ``text`` là nháp lúc bấm gửi, kể cả khi ô nhắn đã được gõ câu khác. */
  hold(snapshot: DraftSnapshot, text: string) {
    const draft = this.drafts.get(snapshot.key);
    if (!draft || draft.held) return;
    draft.held = { text, files: draft.files.filter(file => snapshot.fileIds.includes(file.id)), quote: snapshot.quote };
    if (draft.revision === snapshot.revision) draft.text = '';
    if (snapshot.quote && sameQuote(draft.quote, snapshot.quote)) draft.quote = undefined;
    draft.files = draft.files.filter(file => !snapshot.fileIds.includes(file.id));
    draft.revision++;
    this.dirty.add(snapshot.key);
    this.flush();
  }

  /** Thôi chờ (bấm Dừng, gửi hỏng): tin về lại ô nhắn, đứng trước phần gõ thêm. */
  release(snapshot: DraftSnapshot) {
    const draft = this.drafts.get(snapshot.key);
    if (!draft?.held) return;
    draft.text = joinText(draft.held.text, draft.text);
    draft.files = [...draft.held.files, ...draft.files];
    draft.quote ??= draft.held.quote;
    draft.held = undefined;
    draft.revision++;
    this.dirty.add(snapshot.key);
    this.flush();
  }

  accept(snapshot: DraftSnapshot, conversationId?: string) {
    // Không đọc lại storage ở đây: callback của phiên đã đóng không được hồi sinh nháp.
    const draft = this.drafts.get(snapshot.key);
    if (!draft) return;
    if (draft.held) {
      draft.held = undefined;
      this.dirty.add(snapshot.key);
    }
    if (draft.revision === snapshot.revision) {
      draft.text = '';
      draft.revision++;
      this.dirty.add(snapshot.key);
    }
    if (snapshot.quote && sameQuote(draft.quote, snapshot.quote)) {
      draft.quote = undefined;
      this.dirty.add(snapshot.key);
    }
    draft.files = draft.files.filter(file => !snapshot.fileIds.includes(file.id));
    const parts = this.parts(snapshot.key);
    if (conversationId && parts?.[1] === 'new' && typeof parts[0] === 'string') {
      const targetKey = draftKey({ ownerId: parts[0], conversationId, projectId: null });
      const target = this.get(targetKey);
      // Chữ gõ sau lần gửi đầu đi theo ID vừa cấp; không đè một bản nháp đích đã có.
      if (!target.text && !target.files.length && !target.quote) {
        target.text = draft.text;
        target.files = draft.files;
        target.quote = draft.quote;
        target.revision++;
        draft.text = '';
        draft.files = [];
        draft.quote = undefined;
        draft.revision++;
        this.dirty.add(targetKey);
        this.dirty.add(snapshot.key);
      }
    }
    // URL của tệp vừa gửi còn được tin nhắn tạm dùng; App thu hồi khi lượt gửi kết thúc.
    this.flush();
  }

  removeConversation(id: string) { this.remove(key => this.parts(key)?.[1] === 'conversation' && this.parts(key)?.[2] === id); }
  removeProject(id: string) { this.remove(key => this.parts(key)?.[1] === 'new' && this.parts(key)?.[2] === id); }
  clear() { this.remove(() => true); }

  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const key of this.dirty) {
      const draft = this.drafts.get(key);
      try {
        if (draft && (draft.text || draft.quote || draft.edits.length || draft.held)) {
          this.storage().setItem(key, JSON.stringify({
            text: draft.text, quoted_source: draft.quote, edit_drafts: draft.edits.length ? draft.edits : undefined,
            held: draft.held ? { text: draft.held.text, quoted_source: draft.held.quote } : undefined,
          }));
        }
        else this.storage().removeItem(key);
      } catch { /* Hết dung lượng hoặc storage bị chặn: giữ nháp trong bộ nhớ. */ }
    }
    this.dirty.clear();
  }

  releaseFiles() {
    for (const draft of this.drafts.values()) {
      for (const file of [...draft.files, ...draft.held?.files ?? []]) if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
      draft.files = [];
    }
  }

  private parts(key: string): unknown[] | null {
    try { const value: unknown = JSON.parse(key.slice(CHAT_DRAFT_PREFIX.length)); return Array.isArray(value) ? value : null; }
    catch { return null; }
  }

  private removeStored(matches: (key: string) => boolean) {
    try {
      const storage = this.storage();
      const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
      for (const key of keys) if (key?.startsWith(CHAT_DRAFT_PREFIX) && matches(key)) storage.removeItem(key);
    } catch { /* Không để storage ảnh hưởng đăng nhập/đăng xuất. */ }
  }

  private remove(matches: (key: string) => boolean) {
    for (const [key, draft] of this.drafts) if (matches(key)) {
      for (const file of [...draft.files, ...draft.held?.files ?? []]) if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
      this.drafts.delete(key);
      this.dirty.delete(key);
    }
    this.removeStored(matches);
    if (!this.dirty.size) { clearTimeout(this.timer); this.timer = undefined; }
  }
}
