import type { SavedDocument } from '../documentApi';

export interface PageDraft { title: string; content: string }
export interface PageBase { id: string; version: number; revision: number }
/** waiting: đang gõ, sắp lưu; retry: mất mạng hoặc máy chủ bận, sẽ tự lưu lại; blocked: máy chủ không nhận bản này, sửa
 * tiếp thì thử lại; conflict: tài liệu có bản mới hơn ở nơi khác, dừng tự lưu tới khi người dùng chọn. */
export type SaveState = 'saved' | 'waiting' | 'saving' | 'retry' | 'blocked' | 'conflict';
export interface PageSaverOptions {
  read: () => PageDraft;
  send: (draft: PageDraft, base: PageBase | null, options: { newVersion?: boolean; keepalive?: boolean }) => Promise<SavedDocument>;
  latest: (id: string) => Promise<SavedDocument>;
  onState: (state: SaveState, message?: string) => void;
  onSaved: (document: SavedDocument) => void;
}
const PAUSE = 1200, LONGEST = 8000, RETRY = [2000, 5000, 10_000, 30_000];
export const MAX_CONTENT = 60_000;
const status = (error: unknown) => (error as { status?: number } | null)?.status ?? 0;
const same = (a: PageDraft, b: PageDraft) => a.title === b.title && a.content === b.content;

/** Tự lưu trang đang soạn: gom các lần gõ, mỗi lúc chỉ một yêu cầu, và không bao giờ ghi đè bản mới hơn của nơi khác. */
export class PageSaver {
  private saved: PageDraft;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private since = 0;
  private failures = 0;
  private closed = false;
  state: SaveState = 'saved';
  constructor(public base: PageBase | null, private options: PageSaverOptions) { this.saved = options.read(); }

  get dirty() { return !same(this.options.read(), this.saved) && !(this.base === null && !this.options.read().title && !this.options.read().content); }
  private show(state: SaveState, message?: string) { this.state = state; if (!this.closed) this.options.onState(state, message); }
  private schedule(delay: number) { clearTimeout(this.timer); this.timer = setTimeout(() => { void this.run(); }, delay); }

  change() {
    if (this.state === 'conflict') return;
    const now = Date.now();
    this.since ||= now;
    if (this.state !== 'saving') this.show('waiting');
    this.schedule(Math.max(0, Math.min(PAUSE, LONGEST - (now - this.since))));
  }
  private async run(options: { newVersion?: boolean; keepalive?: boolean } = {}): Promise<void> {
    clearTimeout(this.timer);
    if (this.running) { await this.running; if (this.dirty && this.state !== 'conflict' && this.state !== 'retry') return this.run(options); return; }
    if (!this.dirty && !options.newVersion) { this.since = 0; if (this.state !== 'conflict') this.show('saved'); return; }
    const draft = this.options.read();
    if ([...draft.content].length > MAX_CONTENT) {
      this.show('blocked', `Tài liệu dài quá ${MAX_CONTENT.toLocaleString('vi-VN')} ký tự nên chưa lưu được phần vừa viết. Bớt lại hoặc tách sang tài liệu khác nhé.`);
      return;
    }
    this.show('saving');
    this.since = 0;
    const draftBase = this.base;
    this.running = this.options.send(draft, draftBase, options).then(document => {
      this.base = { id: document.id, version: document.version, revision: document.revision ?? 0 };
      this.saved = draft; this.failures = 0;
      // Trang trống vừa có trên máy chủ thì báo cả khi thẻ đã đóng, để hội thoại chứa nó hiện ra.
      if (!this.closed || !draftBase) this.options.onSaved(document);
      if (this.dirty) { this.show('waiting'); this.schedule(PAUSE); } else this.show('saved');
    }).catch(error => {
      const code = status(error), message = error instanceof Error ? error.message : undefined;
      if (code === 409) this.show('conflict', message);
      else if (code >= 400 && code < 500 && code !== 429 && code !== 401) this.show('blocked', message);
      else { this.show('retry'); if (!this.closed && code !== 401) this.schedule(RETRY[Math.min(this.failures++, RETRY.length - 1)]); }
    }).finally(() => { this.running = null; });
    await this.running;
  }
  /** Lưu ngay phần đang chờ. Trả về true khi mọi thứ đã nằm trên máy chủ. */
  async flush(keepalive = false): Promise<boolean> {
    if (this.state === 'conflict') return false;
    await this.run({ keepalive });
    return !this.dirty;
  }
  /** Mạng có lại: thử lưu ngay thay vì chờ tới lượt. */
  online() { if (this.state === 'retry') { this.failures = 0; void this.run(); } }
  conflict() { clearTimeout(this.timer); this.show('conflict'); }
  /** Có bản mới ở nơi khác mà người dùng muốn giữ phần của mình: lưu thành phiên bản đứng sau bản mới đó. */
  async keepMine() {
    if (!this.base) return;
    try {
      const latest = await this.options.latest(this.base.id);
      this.base = { id: latest.id, version: latest.version, revision: latest.revision ?? 0 };
      await this.run({ newVersion: true });
    } catch (error) { this.show('conflict', error instanceof Error ? error.message : undefined); }
  }
  /** Rời trang soạn: gửi nốt phần chưa lưu rồi thôi báo về giao diện. */
  close() { const pending = this.state !== 'conflict' && this.dirty; this.closed = true; clearTimeout(this.timer); if (pending) void this.run(); }
}
