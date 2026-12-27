import type { PlayerCommand, PlayerResult } from '../../features/companion/ytplayer/playerControl';
import { normalizeWeb, type WebActivity } from '../../features/chat/sourceActivity';
import { NetworkError, apiFetch, statusMessage } from './request';

export type Role = "user" | "assistant";
export type Effort = "auto" | "none" | "low" | "medium" | "high" | "xhigh" | "max";
export type WebSearchMode = "auto" | "on" | "off";
/** Tab gửi tin: Companion có persona và mạch trò chuyện riêng. */
export type ConversationMode = "chat" | "companion";
export interface WebSource {
  url: string; title: string; kind?: 'citation' | 'result' | 'image';
  /** Chỉ ảnh từ web (`kind: 'image'`): đường dẫn đã ký trên máy chủ Peto. */
  src?: string;
  access?: 'search' | 'page' | 'tool'; partial?: boolean;
  /** Explicit provider IDs; unrelated to source-array order. Absent in legacy history. */
  citation_ids?: string[];
}
export interface DocumentArtifact {
  id: string; title: string; filename: string; version: number;
  format: 'docx' | 'pdf' | 'pptx' | 'xlsx'; style: 'report' | 'essay' | 'classic' | 'band' | 'minimal' | 'clean' | 'academic' | 'bold' | 'sheet' | 'workbook' | 'wordedit'; pages: number;
  /** Tệp Excel (style 'workbook') hay Word (style 'wordedit') người dùng gửi mà Peto đã sửa: các dòng thay đổi, như
   * 'Lương'!A9:F9: ghi 6 ô hay Chèn sau Đoạn 5: 1 bảng. Máy chủ
   * chỉ gửi 20 dòng đầu; ``change_count`` là tổng số dòng, gồm cả các lần sửa trước của tệp này trong cùng lượt. */
  changes?: string[];
  change_count?: number;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mime: string;
  kind: "image" | "file";
  size: number;
  url: string;
  document?: {
    status: "ready" | "partial" | "no_text" | "encrypted" | "unreadable" | "timeout";
    notice: string;
    characters: number;
    pages?: number;
    pages_processed?: number;
      pages_read?: number;
      ocr_pages?: number;
      reading_method?: "text" | "ocr" | "mixed";
      /** Bảng tính Excel: số trang tính, số trang tính đã đọc, số hàng có dữ liệu. */
      sheets?: number;
      sheets_read?: number;
      rows?: number;
      /** Word: ảnh nhúng và công thức; chỉ là số đếm, không chứa bitmap nội bộ. */
      images?: number;
      images_prepared?: number;
      images_unread?: number;
      formulas?: number;
      formulas_unread?: number;
  } | null;
}

export interface OutgoingAttachment {
  name: string;
  mime: string;
  data: string;
}

export interface EmotionCue { emotion: string; offset: number }

/** A bounded user-selected excerpt; source IDs are scoped and validated by the server. */
export interface QuotedSource { message_id: number | null; text: string; unavailable?: boolean; page?: QuotedPage }
/** Trang trong khung bên phải mà người dùng đang hỏi: ``markdown`` là đoạn chọn, ``before``/``after`` là vài chữ hai bên để tìm lại chỗ. */
export interface QuotedPage { id: string; title: string; markdown: string; before: string; after: string; inline: boolean }
export interface ReplyVariant { conversation_id: string; message_id: number; model?: string; effort?: string }
export interface ReplyVariants { index: number; choices: ReplyVariant[] }

export interface Message {
  id?: number;
  role: Role;
  content: string;
  status?: "complete" | "incomplete";
  created_at?: number;
  attachments?: ChatAttachment[];
  sources?: WebSource[];
  artifacts?: DocumentArtifact[];
  /** Nhật ký "Đang làm" (features/chat/work_log.py): máy chủ gửi từng bước khi đang trả lời, lưu cùng câu trả lời. */
  work?: WorkLog;
  /** Mốc performance.now() lúc gửi, cho đồng hồ chạy khi câu trả lời còn đang viết. */
  workStartedAt?: number;
  /** Bong bóng chỉ có ở trình duyệt (lượt hỏng trước khi có chữ, máy chủ không lưu): giữ lại để thấy Peto đã thử gì. */
  local?: boolean;
  /** Máy chủ đã xác nhận người dùng dừng lượt; giữ nhãn và Thử lại cả khi tải lại trang. */
  stopped?: boolean;
  turn_state?: 'running' | 'complete' | 'stopped' | 'interrupted' | 'timeout' | 'error';
  turn_outcome?: string;
  reply_to?: number;
  /** Tin Companion này trả lời tin có mã đó (Reply như AIRI); trang tự tìm tin đó trong mạch để hiện trích dẫn. */
  quote_id?: number;
  quoted_source?: QuotedSource | null;
  reply_variants?: ReplyVariants;
  /** Các bản của một câu hỏi đã sửa (chỉ ở tin người dùng). */
  question_variants?: ReplyVariants;
  /** Cảm xúc Peto tự chọn cho câu trả lời Companion (emotion_tags.py), để nghe lại tin cũ thì nhân vật làm đúng mặt. */
  emotion?: string | null;
  /** Cảm xúc của câu ở vị trí 0; tin cũ có thể còn nhiều mốc UTF-16, Companion chỉ dùng mặt đầu tiên. */
  emotion_cues?: EmotionCue[];
}

/** Một bước trong nhật ký "Đang làm". ``start``/``end`` là mili giây tính từ đầu lượt, theo đồng hồ máy chủ. */
export interface WorkStep {
  id: string;
  kind: 'wait' | 'read' | 'think' | 'note' | 'compose' | 'tool' | 'lookup' | 'github' | 'search' | 'page' | 'code' | 'chats';
  label: string;
  state: 'live' | 'done' | 'failed' | 'stopped';
  start: number;
  end?: number;
  detail?: string;
  /** Tóm tắt suy nghĩ Grok gửi về (bước think). */
  summary?: string;
  /** Lỗi từng dòng (sửa tệp bị từ chối) hoặc mục chưa đọc được (GitHub). */
  problems?: string[];
  /** Bước chạy mã (Peto/xAI): mã đã chạy và chữ in ra, máy chủ đã cắt. */
  code?: string;
  output?: string;
  /** Bước tìm cuộc trò chuyện cũ: các cuộc tìm thấy, mở lại được; ``at`` tính bằng giây. */
  chats?: { id: string; title: string; at: number | null }[];
  /** Bước tìm web/đọc trang: id các lần tra cứu của bước này trong ``web.calls``. */
  calls?: string[];
}

export interface WorkLog {
  ms: number;
  steps: WorkStep[];
  /** false khi lượt dừng giữa chừng (lỗi, hết giờ, bấm Dừng). */
  complete?: boolean;
  /** Display-only native search calls and result membership, never added to the model prompt. */
  web?: WebActivity;
  /** Lượt Nghiên cứu sâu: kế hoạch, giai đoạn và tiến độ (features/research/run.py). */
  research?: ResearchState;
}

/** Một bước trong kế hoạch Nghiên cứu sâu. ``added``: bước mới sau khi sửa kế hoạch; ``deep``: câu hỏi đào sâu. */
export interface ResearchStep {
  text: string;
  status: 'wait' | 'live' | 'done' | 'failed';
  sources?: number;
  added?: boolean;
  deep?: boolean;
}

/** Trạng thái lượt Nghiên cứu sâu (5/12/2026): gửi bằng sự kiện "research", lưu trong ``work.research``. Mốc giờ là
 * giây epoch của máy chủ. */
export interface ResearchState {
  phase: 'planning' | 'awaiting' | 'revising' | 'searching' | 'writing' | 'done' | 'cancelled';
  title: string;
  steps: ResearchStep[];
  deadline: number | null;
  can_revise: boolean;
  sources: number;
  searches: number;
  started_at: number | null;
  finished_at: number | null;
  partial: boolean;
  request_id?: string;
  /** Tài liệu Word lưu từ báo cáo (giai đoạn 3); khớp một mục trong ``artifacts`` của câu trả lời. */
  document?: { id: string; version: number };
}

export type ResearchAction = 'start' | 'revise' | 'cancel' | 'stop';

/** Persona của một hội thoại: trợ lý AI, hoặc "roleplay" ở hội thoại nhập vai cũ. Chế độ nhập vai bỏ ngày 2026-10-18;
 * hội thoại ấy chỉ còn để xem (máy chủ từ chối nhắn tiếp). */
export type Persona = "assistant" | "roleplay";

export interface Conversation {
  archived?: boolean;
  project_id?: string | null;
  pinned?: boolean;
  title_state?: 'temporary' | 'pending' | 'generated' | 'locked';
  title_attempts?: number;
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  message_count: number;
  /** Máy chủ cũ chưa trả trường này thì coi như trợ lý. */
  persona?: Persona;
  /** Mọi bản của cuộc trò chuyện này (tạo lại câu trả lời tách bản mới): thanh bên chỉ hiện một dòng cho cả nhóm. */
  version_ids?: string[];
  /** Cuộc có tài liệu hay tệp, hoặc chỉ có ảnh: thanh bên hiện biểu tượng nhỏ. */
  media?: 'document' | 'image' | null;
}

/** Dòng này là cuộc trò chuyện đang mở, kể cả khi đang xem một bản khác của nó (nút ‹ 1/2 › dưới câu trả lời). */
export function isConversation(item: Pick<Conversation, 'id' | 'version_ids'>, id: string | null | undefined): boolean {
  return !!id && (item.id === id || !!item.version_ids?.includes(id));
}

export type ChatEvent =
  | { type: 'player_command'; command: PlayerCommand }
  | { type: 'queue'; position: number }
  | { type: "meta"; conversation_id: string; effort: string; message?: Message; voice_stream?: boolean }
  | { type: "delta"; text: string }
  | { type: "emotion"; emotion: string; offset?: number }
  | { type: "replace"; text?: string }
  | { type: "thinking"; text: string; step?: string }
  | { type: "step"; step: WorkStep }
  | { type: "work"; work: WorkLog }
  | { type: 'research'; research: ResearchState }
  | { type: "reading"; text: string }
  | { type: "search"; status: "searching" | "completed" }
  | { type: "sources"; sources: WebSource[] }
  | { type: 'source_activity'; web: WebActivity }
  | { type: 'artifact'; artifact: DocumentArtifact }
  | { type: 'page_suggestion'; document_id: string }
  | { type: 'document_status'; text: string }
  | { type: "file_lookup"; text: string; live: boolean }
  | { type: "connector_lookup"; text: string; live: boolean }
  | { type: "error"; message: string; status?: number }
  | { type: "stopped" }
  | { type: "done"; message_id?: number | null };

export interface ChatHandlers {
  onPlayerCommand?: (command: PlayerCommand) => Promise<void>;
  onStopped?: () => void;
  /** Lượt còn xếp hàng trên máy chủ: thứ tự của nó (1 là kế tiếp). Chỉ tới trước ``onMeta``, và chỉ khi phải chờ thật. */
  onQueue?: (position: number) => void;
  onMeta?: (conversationId: string, effort: string, message?: Message, voiceStream?: boolean) => void;
  onDelta?: (text: string) => void;
  /** Chỉ lượt Companion: cảm xúc Peto chọn, tới trước chữ để nhân vật đổi nét mặt ngay khi bắt đầu trả lời. */
  onEmotion?: (emotion: string, offset?: number) => void;
  /** Thay cả chữ đang hiện: ``text`` là phần còn lại (bỏ bản nháp trước khi tra web, hay câu dẫn đã vào nhật ký). */
  onReplace?: (text: string) => void;
  /** Tóm tắt suy nghĩ của Grok, nối vào bước ``step`` của nhật ký. */
  onThinking?: (text: string, step?: string) => void;
  /** Một bước của nhật ký "Đang làm" mới bắt đầu hoặc vừa đổi (thay theo id). */
  onStep?: (step: WorkStep) => void;
  /** Bản chốt của nhật ký lúc hết lượt, đúng như bản lưu cùng tin nhắn. */
  onWork?: (work: WorkLog) => void;
  /** Lượt Nghiên cứu sâu đổi giai đoạn hay tiến độ. */
  onResearch?: (research: ResearchState) => void;
  onReading?: (text: string) => void;
  onSearch?: (status: "searching" | "completed" | "failed") => void;
  onSources?: (sources: WebSource[]) => void;
  onSourceActivity?: (web: WebActivity) => void;
  onArtifact?: (artifact: DocumentArtifact) => void;
  /** Peto vừa để gợi ý lên trang này ("Hỏi Peto" ở khung bên phải), chờ người dùng Nhận hoặc Bỏ. */
  onPageSuggestion?: (documentId: string) => void;
  onDocumentStatus?: (text: string) => void;
  /** Peto tìm hoặc đọc thêm trong tệp đã gửi: live khi đang làm, rồi một lần nữa với kết quả. */
  onFileLookup?: (text: string, live: boolean) => void;
  onConnectorLookup?: (text: string, live: boolean) => void;
  onError?: (message: string, status?: number) => void;
  /** ``messageId``: mã câu trả lời vừa lưu (máy chủ cũ không gửi). */
  onDone?: (messageId?: number) => void;
}

export type AuthProvider = "discord" | "google" | "github" | "email";

export interface DiscordMemorySettings {
  enabled: boolean;
  /** Server configuration only; this does not assert that the bot is reachable or contains memories. */
  available: boolean;
}

export async function getDiscordMemorySettings(signal?: AbortSignal): Promise<DiscordMemorySettings> {
  return json(await apiFetch('/api/account/discord-memory', { signal, cache: 'no-store' }));
}

export async function setDiscordMemorySettings(enabled: boolean): Promise<DiscordMemorySettings> {
  return json(await apiFetch('/api/account/discord-memory', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
  }));
}

export interface AccountUser {
  custom_avatar?: boolean;
  /** Mã băm ổn định do server sinh. KHÔNG phải khóa owner. */
  id: string;
  provider: AuthProvider;
  username: string;
  display_name: string;
  avatar_url: string;
  /** Tên tự đặt trong Cài đặt → Cá nhân hóa; rỗng nếu chưa đặt. */
  nickname?: string;
  /** Model tài khoản này chọn được ở nút cạnh nút Gửi; chỉ một model thì ẩn nút. */
  models?: ModelOption[];
  /** Chủ web (PETO_OWNER_ACCOUNTS): hiện mục Quản trị. Chỉ để hiện giao diện, server vẫn tự kiểm quyền. */
  is_owner?: boolean;
  /** Tên gói cạnh tên ở góc thanh bên, như Claude: "Free", "Plus", hoặc "Owner" cho chủ web. */
  plan?: string;
}

export interface ModelOption {
  efforts?: Exclude<Effort, 'auto'>[];
  key: string;
  label: string;
  description: string;
}

export interface AuthState {
  authenticated: boolean;
  login_configured: boolean;
  /** Cách đăng nhập nào đang dùng được. Thiếu cấu hình thì nút tự ẩn. */
  providers?: Partial<Record<AuthProvider, boolean>>;
  /** Máy chủ phục vụ Companion bản AIRI ở /companion/ (PETO_AIRI_DIR, từ 15/11/2026): mở Companion là điều hướng thật
   * sang trang đó, không dựng Companion React. Thiếu (máy chủ cũ) nghĩa là không. */
  companion_airi?: boolean;
  user?: AccountUser;
}

/** Ném ra khi phiên hết hạn — giao diện quay lại màn hình đăng nhập. */
export class UnauthorizedError extends Error {
  constructor() {
    super("Phiên đăng nhập đã hết hạn.");
  }
}

async function json<T>(response: Response): Promise<T> {
  if (response.status === 401) throw new UnauthorizedError();
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw new Error(typeof detail?.detail === "string" ? detail.detail : statusMessage(response.status));
  }
  return response.json() as Promise<T>;
}

export async function getAuthState(): Promise<AuthState> {
  const response = await apiFetch("/api/auth/me");
  return json<AuthState>(response);
}

export async function logout(): Promise<void> {
  await json(await apiFetch("/api/auth/logout", { method: "POST" }));
}

/** Cài đặt → Tài khoản → Xóa tài khoản: xóa ngay mọi dữ liệu; máy chủ đòi đúng chữ "XÓA" và chặn tài khoản quản trị. */
export async function deleteAccount(confirm: string): Promise<void> {
  await json(await apiFetch("/api/account/delete", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm }),
  }));
}

export const DISCORD_LOGIN_URL = "/api/auth/discord/login";
export const GOOGLE_LOGIN_URL = "/api/auth/google/login";
export const GITHUB_LOGIN_URL = "/api/auth/github/login";

const postJson = (url: string, body: unknown) =>
  apiFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** "Tiếp tục bằng email": máy chủ gửi thư có nút đăng nhập và đặt cho trình duyệt này một cookie yêu cầu, để nhận ra nơi
 * đã gõ email. Trả lời như nhau dù email đã có tài khoản hay chưa. */
export async function sendEmailLink(email: string): Promise<void> {
  await json(await postJson("/api/auth/email/send", { email }));
}

/** `code`: thư được mở ở nơi khác với nơi đã gõ email, nơi đó phải nhập mã; `device` là nơi đang chờ ("Chrome trên
 * Windows"), `requestedAt` là giờ gửi, giây Unix. `expired`: đường dẫn quá hạn, đã dùng hay đã bị thư mới thay. */
export type EmailLinkResult =
  | { kind: 'signed_in' }
  | { kind: 'code'; code: string; device: string; requestedAt: number }
  | { kind: 'expired' };

/** Trang mở từ nút trong thư gửi token lên; `here` là "Đăng nhập ở đây". */
export async function openEmailLink(token: string, here = false): Promise<EmailLinkResult> {
  const response = await postJson("/api/auth/email/link", { token, here });
  if (response.status === 410) return { kind: 'expired' };
  const body = await json<{ state: string; code?: string; device?: string; requested_at?: number }>(response);
  return body.state === 'code'
    ? { kind: 'code', code: body.code ?? '', device: body.device || 'một thiết bị khác', requestedAt: body.requested_at ?? 0 }
    : { kind: 'signed_in' };
}

/** Nơi đang chờ nhập mã 6 số; `signed_in` thì máy chủ vừa đặt phiên, `expired` thì phải gửi thư mới. Mã sai là lỗi. */
export async function enterEmailCode(code: string): Promise<{ state: 'signed_in' } | { state: 'expired'; message: string }> {
  const response = await postJson("/api/auth/email/code", { code });
  if (response.status !== 410) return json(response);
  const body = await response.json().catch(() => null);
  return { state: 'expired', message: typeof body?.detail === 'string' ? body.detail : 'Mã này đã hết hạn. Gửi thư mới giúp mình nhé.' };
}

/** Trang "Kiểm tra email của bạn" hỏi thư của trình duyệt này: `code` là đã được mở ở nơi khác, `signed_in` thì máy chủ
 * vừa đặt phiên cho trình duyệt này, `elsewhere` là đã đăng nhập ở nơi mở thư. */
export async function emailLoginStatus(): Promise<{ state: 'waiting' | 'code' | 'signed_in' | 'elsewhere' | 'expired' }> {
  return json(await apiFetch("/api/auth/email/status", { method: "POST" }));
}

/** Hồ sơ người dùng tự điền trong Cài đặt. Máy chủ ghép nó vào mọi lượt chat. */
export interface Profile {
  full_name: string;
  nickname: string;
  occupation: string;
  instructions: string;
}

export interface ProfileData {
  avatar?: AvatarInfo;
  profile: Profile;
  occupations: { value: string; label: string }[];
  limits: { full_name: number; nickname: number; instructions: number };
}

export async function getProfile(): Promise<ProfileData> {
  return json<ProfileData>(await apiFetch("/api/profile"));
}

/** Lưu và trả về hồ sơ ĐÃ chuẩn hóa (máy chủ gộp khoảng trắng, cắt ký tự lạ). */
export async function saveProfile(profile: Profile): Promise<Profile> {
  const response = await apiFetch("/api/profile", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  return (await json<{ profile: Profile }>(response)).profile;
}

export type AvatarInfo = { avatar_url: string; custom_avatar: boolean };

export async function uploadAvatar(file: File): Promise<AvatarInfo> {
  return json(await apiFetch('/api/profile/avatar', { method: 'PUT', headers: { 'Content-Type': file.type }, body: file }));
}

export async function resetAvatar(): Promise<AvatarInfo> {
  return json(await apiFetch('/api/profile/avatar', { method: 'DELETE' }));
}

export function browserTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

export interface AppInfo {
  name: string;
  avatar_url: string | null;
}

/** Tên và avatar của Peto, lấy từ Discord application ở phía máy chủ. */
export async function getAppInfo(): Promise<AppInfo> {
  const response = await apiFetch("/api/app-info");
  if (!response.ok) return { name: "Peto", avatar_url: null };
  return (await response.json()) as AppInfo;
}

export async function listConversations(offset = 0, limit = 50, query = '', filter?: {projectId?: string; archived?: boolean}, signal?: AbortSignal): Promise<{
  conversations: Conversation[]; has_more: boolean;
}> {
  const scope = filter?.projectId ? `&project_id=${encodeURIComponent(filter.projectId)}` : '';
  const response = await apiFetch(`/api/conversations?offset=${offset}&limit=${limit}&q=${encodeURIComponent(query)}${scope}${filter?.archived ? '&archived=true' : ''}`, {signal});
  return json(response);
}

export type ChatSelection = { model: string; effort: Effort };
export type ConversationSettings = Partial<ChatSelection> & { project_id?: string | null; persona?: Persona; archived?: boolean; title?: string; pinned?: boolean; selection_notice?: string | null };

export async function getConversationSettings(id: string, signal?: AbortSignal): Promise<ConversationSettings> {
  return json(await apiFetch(`/api/conversations/${encodeURIComponent(id)}/settings`, { signal, cache: 'no-store' }));
}

export async function updateConversation(id: string, change: { title?: string; pinned?: boolean; project_id?: string | null; archived?: boolean; model?: string; effort?: Effort }): Promise<void> {
  await json(await apiFetch(`/api/conversations/${id}`, {method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(change)}));
}

export async function conversationVersions(id: string): Promise<Conversation[]> {
  const data = await json<{versions:Conversation[]}>(await apiFetch(`/api/conversations/${id}/versions`));
  return data.versions;
}

export async function getMessages(conversationId: string, signal?: AbortSignal, onSettings?: (settings: ConversationSettings) => void, recoveryFor?: number): Promise<Message[]> {
  const query = recoveryFor === undefined ? '' : `?recovery_for=${encodeURIComponent(recoveryFor)}`;
  const response = await apiFetch(`/api/conversations/${encodeURIComponent(conversationId)}/messages${query}`, { signal });
  const data = await json<ConversationSettings & { messages: Message[] }>(response);
  onSettings?.(data);
  return data.messages;
}

export type ChatTurnReceipt =
  | { state: 'missing' | 'pending' | 'unsaved' | 'unavailable' }
  | { state: 'saved'; conversation_id: string; message_id: number; content: string };

export async function getChatTurnReceipt(requestId: string, signal?: AbortSignal): Promise<ChatTurnReceipt> {
  const response = await apiFetch(`/api/chat/turn?request_id=${encodeURIComponent(requestId)}`, { signal, cache: 'no-store' });
  return json(response);
}

/** Link chia sẻ cuộc trò chuyện (28/11/2026): bản chụp công khai, mỗi hội thoại một link (features/chat/sharing.py). */
export interface ShareLink {
  id: string; conversation_id: string; title: string; include_images: boolean;
  created_at: number; updated_at: number; message_count: number;
}
export interface SharedMessage {
  role: 'user' | 'assistant'; content: string; created_at?: number;
  attachments?: { name: string; kind: 'image' | 'file'; id?: string }[];
  documents?: { title: string; filename: string }[];
  sources?: WebSource[];
}
export interface SharedChat { title: string; updated_at: number; include_images: boolean; messages: SharedMessage[] }

export const shareUrl = (id: string) => `${location.origin}/s/${id}`;

export async function getShare(conversationId: string): Promise<ShareLink | null> {
  return (await json<{ share: ShareLink | null }>(await apiFetch(`/api/conversations/${encodeURIComponent(conversationId)}/share`))).share;
}

export async function saveShare(conversationId: string, includeImages: boolean): Promise<ShareLink> {
  return (await json<{ share: ShareLink }>(await apiFetch(`/api/conversations/${encodeURIComponent(conversationId)}/share`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ include_images: includeImages }),
  }))).share;
}

export async function listShares(signal?: AbortSignal): Promise<ShareLink[]> {
  return (await json<{ shares: ShareLink[] }>(await apiFetch('/api/shares', { signal }))).shares;
}

export async function deleteShare(id: string): Promise<void> {
  await json(await apiFetch(`/api/shares/${encodeURIComponent(id)}`, { method: 'DELETE' }));
}

export async function getSharedChat(id: string, signal?: AbortSignal): Promise<SharedChat> {
  return json<SharedChat>(await apiFetch(`/api/shared/${encodeURIComponent(id)}`, { signal, cache: 'no-store' }));
}

export async function deleteConversation(conversationId: string): Promise<void> {
  const response = await apiFetch(`/api/conversations/${conversationId}`, {
    method: "DELETE",
  });
  await json<{ deleted: boolean }>(response);
}

export type MemorySection = "you" | "topic" | "area";

/**
 * Một mục trí nhớ Peto tự ghi từ Chat và Companion (Cài đặt → Trí nhớ), chia nhóm như trang Memory của Claude: Bạn,
 * Chủ đề, Lĩnh vực. Mỗi mục có tên, một dòng tóm tắt và các ý.
 */
export interface CompanionMemory {
  id: number;
  section: MemorySection;
  title: string;
  summary: string;
  details: string[];
  /** Hai mục cố định của nhóm Bạn (Cách trả lời, Hồ sơ): không đổi tên được. */
  fixed: boolean;
  /** Mục "Ghi nhớ cũ": các câu ghi trước khi trí nhớ chia mục, chờ Peto xếp. */
  legacy: boolean;
  created_at: number;
  updated_at: number;
}

export interface CompanionMemoryState {
  /** false khi chủ web tắt trí nhớ trên cả máy chủ. */
  available: boolean;
  enabled: boolean;
  /** "Tìm trong cuộc trò chuyện cũ": Peto được tìm và đọc các cuộc Trò chuyện khác khi bạn nhắc chuyện cũ. */
  past_chats?: boolean;
  /** Còn đang ghi nhớ lượt vừa xong: hỏi lại sau vài giây. */
  pending: boolean;
  /** Peto đang xếp các ghi nhớ cũ vào từng mục: hỏi lại sau vài giây. */
  sorting: boolean;
  /** Số mục tối đa. */
  limit: number;
  memories: CompanionMemory[];
}

/** Kết quả một lần bảo Peto nhớ, đổi hay bỏ điều gì: câu báo, các mục đã đổi (``fresh``: vị trí ý mới) và trí nhớ mới. */
export interface MemoryTellResult {
  message: string;
  changes: { id: number; kind: "new" | "add" | "remove" | "update" | "delete"; fresh: number[] }[];
  memories: CompanionMemory[];
}

/**
 * Kiểm tra khóa API riêng cho bộ não Companion và lấy danh sách model (Cài đặt Companion → Nhà cung cấp). Khóa đi trong
 * header cho đúng lần gọi này; máy chủ không lưu. ``deployment``: Azure OpenAI, người dùng tự gõ tên bản triển khai.
 */
export async function checkProvider(provider: string, key: string, endpoint?: string, signal?: AbortSignal
): Promise<{ models: string[]; deployment: boolean }> {
  return json(await apiFetch("/api/companion/providers/check", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Peto-Provider-Key": key },
    body: JSON.stringify({ provider, ...(endpoint ? { endpoint } : {}) }),
    signal,
  }));
}

export async function getCompanionMemory(signal?: AbortSignal): Promise<CompanionMemoryState> {
  return json(await apiFetch("/api/companion/memory", { signal }));
}

export async function setCompanionMemoryEnabled(enabled: boolean): Promise<void> {
  await json(await apiFetch("/api/companion/memory/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  }));
}

export async function setPastChatsEnabled(past_chats: boolean): Promise<void> {
  await json(await apiFetch("/api/companion/memory/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ past_chats }),
  }));
}

export async function deleteCompanionMemory(id: number): Promise<void> {
  await json(await apiFetch(`/api/companion/memory/${id}`, { method: "DELETE" }));
}

/** Sửa tay một mục: tên (trừ mục cố định), dòng tóm tắt hay các ý. */
export async function updateCompanionMemory(
  id: number, patch: { title?: string; summary?: string; details?: string[] },
): Promise<CompanionMemory> {
  return json(await apiFetch(`/api/companion/memory/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  }));
}

/** Tạo lại một mục vừa xóa (nút Hoàn tác). */
export async function createCompanionMemory(
  entry: Pick<CompanionMemory, "section" | "title" | "summary" | "details">,
): Promise<CompanionMemory> {
  return json(await apiFetch("/api/companion/memory", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(entry),
  }));
}

/** Ô "Bảo Peto…": Peto đổi trí nhớ theo lời người dùng (một lượt gọi model nhỏ trên máy chủ). */
export async function tellCompanionMemory(text: string, entryId?: number): Promise<MemoryTellResult> {
  return json(await apiFetch("/api/companion/memory/tell", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(entryId === undefined ? { text } : { text, entry_id: entryId }),
  }));
}

export async function clearCompanionMemory(): Promise<void> {
  await json(await apiFetch("/api/companion/memory", { method: "DELETE" }));
}

/** Một mạch Companion: mạch được hỏi, hoặc mạch đang mở của thẻ đang dùng; chưa có mạch thì conversation_id là null. */
export interface CompanionThread { conversation_id: string | null; card_id?: string; title?: string; messages: Message[] }

export async function getCompanion(signal?: AbortSignal, conversationId?: string): Promise<CompanionThread> {
  const query = conversationId ? `?conversation_id=${encodeURIComponent(conversationId)}` : "";
  return json(await apiFetch(`/api/companion${query}`, { signal }));
}

/** Một dòng của danh sách hội thoại Companion (như sessions-list của AIRI): mọi thẻ, hoạt động gần nhất trước. */
export interface CompanionConversation {
  id: string; card_id: string; card_name: string; preview: string; message_count: number;
  created_at: number; updated_at: number; active: boolean;
}

export async function listCompanionConversations(signal?: AbortSignal): Promise<{ active_card: string; conversations: CompanionConversation[] }> {
  return json(await apiFetch("/api/companion/conversations", { signal }));
}

/** "Hội thoại mới" cho thẻ (mặc định thẻ đang dùng); mạch mở bằng câu chào của thẻ nếu có. */
export async function newCompanionConversation(cardId?: string): Promise<CompanionThread> {
  return json(await apiFetch("/api/companion/conversations", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ card_id: cardId ?? null }),
  }));
}

/** Mở một mạch cũ: thẻ của mạch thành thẻ đang dùng. */
/** Xóa một tin trong mạch Companion (Xóa trong menu tin nhắn, như AIRI). */
export async function deleteCompanionMessage(messageId: number): Promise<void> {
  await json<{ deleted: boolean }>(await apiFetch(`/api/companion/messages/${messageId}`, { method: "DELETE" }));
}

export async function openCompanionConversation(conversationId: string): Promise<{ conversation_id: string; card_id: string }> {
  return json(await apiFetch("/api/companion/active", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversation_id: conversationId }),
  }));
}

/** Thẻ nhân vật Companion (chuẩn Character Card v3 như thẻ AIRI). Thẻ ``peto`` là thẻ mặc định, công khai prompt gốc. */
export interface CompanionCard {
  id: string; name: string; nickname: string; version: string; description: string; notes: string;
  personality: string; scenario: string; system_prompt: string; post_history: string; display_model: string;
  greetings: string[]; modules: { brain?: Record<string, string>; voice?: Record<string, string> };
  is_default: boolean; modified: boolean; created_at: number; updated_at: number;
}
export type CompanionCardFields = Partial<Omit<CompanionCard, "id" | "is_default" | "modified" | "created_at" | "updated_at">>;

export async function listCompanionCards(signal?: AbortSignal): Promise<{ active_card: string; limit: number; cards: CompanionCard[] }> {
  return json(await apiFetch("/api/companion/cards", { signal }));
}

export async function setActiveCompanionCard(cardId: string): Promise<void> {
  await json(await apiFetch("/api/companion/cards/active", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ card_id: cardId }),
  }));
}

export async function createCompanionCard(fields: CompanionCardFields): Promise<CompanionCard> {
  return json(await apiFetch("/api/companion/cards", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(fields),
  }));
}

export async function updateCompanionCard(cardId: string, fields: CompanionCardFields): Promise<CompanionCard> {
  return json(await apiFetch(`/api/companion/cards/${encodeURIComponent(cardId)}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(fields),
  }));
}

/** Xóa thẻ tự tạo cùng mọi hội thoại của nó; máy chủ trả thẻ đang dùng sau khi xóa. */
export async function deleteCompanionCard(cardId: string): Promise<{ conversations_deleted: number; active_card: string }> {
  return json(await apiFetch(`/api/companion/cards/${encodeURIComponent(cardId)}`, { method: "DELETE" }));
}

/** Thẻ Peto mặc định về bản gốc của máy chủ. */
export async function resetCompanionCard(): Promise<CompanionCard> {
  return json(await apiFetch("/api/companion/cards/peto/reset", { method: "POST" }));
}

/** Toàn bộ system prompt máy chủ sẽ gửi ở lượt kế tiếp của thẻ, và thẻ có dùng trí nhớ chung không. */
export async function getCompanionCardPrompt(cardId: string, signal?: AbortSignal): Promise<{ prompt: string; memory: boolean }> {
  return json(await apiFetch(`/api/companion/cards/${encodeURIComponent(cardId)}/prompt`, { signal }));
}

export type ImagineQuality = "low" | "medium";
export type ImagineResolution = "1k" | "2k";

export interface ImagineImage {
  id: string;
  mime: string;
  /** Chỉ ảnh kết quả mới có; ảnh gốc của lượt sửa không thích được. */
  liked?: boolean;
  url: string;
  /** Kích thước thật của ảnh kết quả; thiếu khi máy chủ chưa đọc được tệp. */
  width?: number | null;
  height?: number | null;
  parent_image_id?: string | null;
  parent_job_id?: string | null;
}

export interface ImagineJob {
  id: string;
  prompt: string;
  quality: ImagineQuality;
  resolution: ImagineResolution;
  aspect_ratio: string;
  created_at: number | null;
  images: ImagineImage[];
  source_image?: ImagineImage | null;
  source_images?: ImagineImage[];
  status?: "queued" | "running" | "complete" | "failed" | "unknown";
  error?: string | null;
  n?: number;
  updated_at?: number;
  request_id?: string | null;
  root_image_id?: string | null;
  edit_parent_image_id?: string | null;
  edit_kind?: "ai" | "crop" | "brush" | null;
  /** Chip Phong cách (28/11/2026): mã phong cách, mô tả lưu lại vẫn là chữ người dùng gõ. */
  style?: string | null;
  /** Lượt biến thể từ một ảnh trong thư viện (ảnh đó là ảnh tham chiếu duy nhất). */
  variation?: boolean;
}

export interface ImagineWorkspace {
  root_image_id: string;
  root_job: ImagineJob;
  jobs: ImagineJob[];
}

/** Chỉ giới hạn lần đọc trạng thái; lượt AI vẫn tiếp tục chạy trên máy chủ. */
async function readImagine<T>(url: string, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  const timer = window.setTimeout(() => controller.abort(new DOMException('Chưa nhận được trạng thái ảnh. Peto sẽ kiểm tra lại.', 'TimeoutError')), 10_000);
  try {
    // Trạng thái và lịch sử thay đổi khi AI hoàn tất, không đọc lại bản đang chạy từ cache.
    return await json<T>(await apiFetch(url, { signal: controller.signal, cache: 'no-store' }));
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function getImagineWorkspace(imageId: string, signal?: AbortSignal): Promise<ImagineWorkspace> {
  return readImagine(`/api/imagine/images/${encodeURIComponent(imageId)}/workspace`, signal);
}

export async function saveImagineRevision(imageId: string, data: string, operation: "crop" | "brush", requestId: string): Promise<ImagineJob> {
  let response: Response;
  try { response = await apiFetch(`/api/imagine/images/${encodeURIComponent(imageId)}/revisions`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data: data.split(",")[1], operation, request_id: requestId }),
  }); } catch { throw new Error('Mất kết nối khi lưu bản chỉnh sửa. Bạn thử lưu lại nhé.'); }
  const { job } = await json<{ job: ImagineJob }>(response);
  if (job.status !== 'complete' || !job.images.length) throw new Error(job.error || 'Chưa xác nhận được bản chỉnh sửa đã lưu.');
  return job;
}

export function imagineSources(job: ImagineJob): ImagineImage[] {
  return job.source_images ?? (job.source_image ? [job.source_image] : []);
}
export function imaginePending(job: ImagineJob): boolean {
  return job.status === "queued" || job.status === "running";
}
export async function listImagineJobs(before?: string): Promise<ImagineJob[]> {
  const data = await readImagine<{ jobs: ImagineJob[]; active_edits?: ImagineJob[] }>("/api/imagine" + (before ? `?before=${encodeURIComponent(before)}` : ""));
  return [...data.jobs, ...(data.active_edits ?? [])];
}

export async function createImagineJob(payload: {
  prompt: string;
  quality: ImagineQuality;
  resolution: ImagineResolution;
  aspect_ratio: string;
  n: number;
  source_image?: { data: string };
  source_image_id?: string;
  source_images?: ({ data: string } | { image_id: string })[];
  edit_parent_image_id?: string;
  style?: string;
  variation?: boolean;
}): Promise<ImagineJob> {
  const requestId = crypto.randomUUID();
  try { sessionStorage.setItem("peto-imagine-unconfirmed", requestId); } catch {}
  let response: Response;
  try { response = await apiFetch("/api/imagine", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, background: true, request_id: requestId }),
  }); } catch { throw new ImagineRequestUncertainError(requestId); }
  if (response.status >= 500) throw new ImagineRequestUncertainError(requestId);
  if (response.ok) {
    let data: { job: ImagineJob };
    try {
      data = await json<{ job: ImagineJob }>(response);
      if (!data.job?.id) throw new Error();
    } catch { throw new ImagineRequestUncertainError(requestId); }
    clearImagineReceipt(requestId);
    return data.job;
  }
  clearImagineReceipt(requestId);
  const data = await json<{ job: ImagineJob }>(response);
  return data.job;
}

export class ImagineRequestUncertainError extends Error {
  constructor(public requestId: string) { super("Mất kết nối khi gửi ảnh. Kiểm tra lượt vừa gửi trước khi tạo tiếp nhé."); }
}
export function unconfirmedImagineRequest(): string | null {
  try { return sessionStorage.getItem("peto-imagine-unconfirmed"); } catch { return null; }
}
function clearImagineReceipt(requestId: string) {
  // Phản hồi cũ tới muộn sau đăng xuất không được xóa mã của lượt mới.
  try {
    if (sessionStorage.getItem("peto-imagine-unconfirmed") === requestId) sessionStorage.removeItem("peto-imagine-unconfirmed");
  } catch {}
}
export async function checkImagineRequest(requestId: string): Promise<ImagineJob | null> {
  const response = await apiFetch(`/api/imagine/requests/${encodeURIComponent(requestId)}`, { cache: 'no-store' });
  if (response.status === 404 || response.status === 410) {
    clearImagineReceipt(requestId);
    return null;
  }
  const data = await json<{ job: ImagineJob }>(response);
  clearImagineReceipt(requestId);
  return data.job;
}
export async function getImagineJob(jobId: string, signal?: AbortSignal): Promise<ImagineJob> {
  return (await readImagine<{ job: ImagineJob }>(`/api/imagine/${encodeURIComponent(jobId)}`, signal)).job;
}

/** Xóa một lượt ảnh; lượt còn đang chờ (chưa gửi đi) thì đây là "Bỏ lượt". */
export async function deleteImagineJob(jobId: string): Promise<void> {
  const response = await apiFetch(`/api/imagine/${jobId}`, { method: "DELETE" });
  await json<{ deleted: boolean; cancelled?: boolean }>(response);
}

/** Xóa một ảnh trong thư viện. `job_deleted` báo đó là ảnh cuối nên cả lượt bị xóa theo. */
export async function deleteImagineImage(imageId: string): Promise<{ job_deleted: boolean }> {
  const response = await apiFetch(`/api/imagine/images/${imageId}`, { method: "DELETE" });
  return json<{ deleted: boolean; job_deleted: boolean }>(response);
}

export async function setImagineImageLiked(imageId: string, liked: boolean): Promise<boolean> {
  const response = await apiFetch(`/api/imagine/images/${imageId}/like`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ liked }),
  });
  const data = await json<{ liked: boolean }>(response);
  return data.liked;
}

/** Máy đang chờ được cho phép dùng Peto Agent, theo mã trong liên kết đăng nhập. */
export interface AgentDevicePending {
  user_code: string;
  name: string;
  /** Lúc máy bấm đăng nhập, tính bằng giây. */
  requested_at: number;
  expires_in: number;
}

export interface AgentDevice {
  id: string;
  name: string;
  created_at: number;
  last_used_at: number;
}

export interface AgentDevices {
  devices: AgentDevice[];
}

/** null: yêu cầu đã hết hạn hoặc đã được trả lời. */
export async function getAgentDevice(userCode: string, signal?: AbortSignal): Promise<AgentDevicePending | null> {
  const response = await apiFetch(`/api/agent/device/${encodeURIComponent(userCode)}`, { signal });
  return response.status === 404 ? null : json<AgentDevicePending>(response);
}

/** false: yêu cầu đã hết hạn trước khi kịp trả lời. */
export async function answerAgentDevice(userCode: string, allow: boolean): Promise<boolean> {
  const response = await apiFetch(`/api/agent/device/${encodeURIComponent(userCode)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ allow }),
  });
  if (response.status === 404) return false;
  await json(response);
  return true;
}

/** Mức dùng trong tuần (Cài đặt → Mức dùng). Chỉ phần trăm, không số tiền; thời điểm tính bằng giây. */
export interface WeeklyUsage {
  measuring: boolean;
  unlimited: boolean;
  tier?: 'basic' | 'plus';
  tier_label?: string;
  started_at: number | null;
  resets_at: number | null;
  used_percent: number;
  groups: { key: 'chat' | 'agent' | 'companion' | 'imagine'; label: string; percent: number }[];
  /** Phiên như "Current session" của Claude: mỗi `hours` giờ dùng tối đa `share_percent` % mức tuần. */
  session?: { hours: number; share_percent: number; started_at: number | null; resets_at: number | null; used_percent: number };
  /** Mức đang chặn tài khoản (phiên, tuần hoặc mức chung của cả web), kèm lời báo của máy chủ. */
  blocked?: { scope: 'session' | 'week' | 'global'; resets_at: number; message: string } | null;
  /** Lượt đặt lại chủ web tặng, chưa dùng và còn hạn. */
  resets?: { id: number; granted_at: number; expires_at: number }[];
  unpriced_calls: number;
}

export async function getUsage(): Promise<WeeklyUsage> {
  return json<WeeklyUsage>(await apiFetch("/api/usage"));
}

/** Dùng một lượt đặt lại: tuần và phiên mới tính từ bây giờ. Trả về mức dùng mới. */
export async function applyUsageReset(id: number): Promise<WeeklyUsage> {
  return json<WeeklyUsage>(await apiFetch(`/api/usage/resets/${id}/use`, { method: "POST" }));
}

export async function listAgentDevices(): Promise<AgentDevices> {
  return json<AgentDevices>(await apiFetch("/api/agent/devices"));
}

/** Ngắt mọi máy Peto Agent của tài khoản (Cài đặt → Tài khoản → Ngắt mọi máy). */
export async function revokeAllAgentDevices(): Promise<void> {
  await json(await apiFetch("/api/agent/devices", { method: "DELETE" }));
}

export async function revokeAgentDevice(deviceId: string): Promise<void> {
  await json(await apiFetch(`/api/agent/devices/${encodeURIComponent(deviceId)}`, { method: "DELETE" }));
}

/**
 * Gửi tin nhắn và đọc SSE từ backend.
 *
 * Dùng fetch chứ không dùng EventSource vì endpoint là POST. `signal` cho phép
 * người dùng bấm dừng giữa chừng.
 */
export interface StopChatResult {
  stopped: boolean;
  state: string;
  conversation_id: string | null;
  message: Message | null;
}

export async function stopChat(requestId: string): Promise<StopChatResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15_000);
  try {
    return await json<StopChatResult>(await apiFetch('/api/chat/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_id: requestId }), signal: controller.signal }));
  } finally { window.clearTimeout(timer); }
}

export async function sendMessage(
  payload: {
    projectId?: string | null;
    branchMessageId?: number;
    requestId?: string;
    message: string;
    conversationId: string | null;
    effort: Effort;
    webSearch?: WebSearchMode;
    attachments?: OutgoingAttachment[];
    mode?: ConversationMode;
    /** Model cho tin này; máy chủ kiểm quyền, thiếu thì dùng Peto. */
    model?: string;
    /** Chỉ Companion: bộ não dùng khóa API riêng (features/companion/providers/brain.ts). Khóa đi trong header. */
    provider?: { id: string; model: string; endpoint?: string };
    providerKey?: string;
    /** Khóa Tavily cho nhà cung cấp không có tìm kiếm riêng. */
    searchKey?: string;
    playerControl?: boolean | 1 | 2 | 3 | 4 | 5;
    /** Chỉ Companion: tin trong mạch mà tin này trả lời (Reply như AIRI). */
    quoteId?: number;
    quotedSource?: Pick<QuotedSource, 'message_id' | 'text' | 'page'> | null;
    /** Nghiên cứu sâu: lập kế hoạch, chờ duyệt rồi tra web nhiều bước (chỉ tab Trò chuyện). */
    research?: boolean;
  },
  handlers: ChatHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const response = await apiFetch("/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(payload.provider && payload.providerKey ? { "X-Peto-Provider-Key": payload.providerKey } : {}),
      ...(payload.provider && payload.searchKey ? { "X-Peto-Search-Key": payload.searchKey } : {}),
    },
    body: JSON.stringify({
      request_id: payload.requestId,
      branch_message_id: payload.branchMessageId,
      message: payload.message,
      project_id: payload.projectId,
      conversation_id: payload.conversationId,
      effort: payload.effort,
      web_search: payload.webSearch ?? "auto",
      timezone: browserTimezone(),
      attachments: payload.attachments ?? [],
      mode: payload.mode ?? "chat",
      model: payload.model ?? "peto",
      ...(payload.mode === 'companion' && payload.playerControl ? { player_control: typeof payload.playerControl === 'number' ? payload.playerControl : 1 } : {}),
      ...(payload.provider && payload.providerKey ? { provider: payload.provider } : {}),
      ...(payload.mode === 'companion' && payload.quoteId ? { quote_id: payload.quoteId } : {}),
      ...((payload.mode ?? 'chat') === 'chat' && payload.quotedSource !== undefined ? { quoted_source: payload.quotedSource } : {}),
      ...((payload.mode ?? 'chat') === 'chat' && payload.research ? { research: true } : {}),
    }),
    signal,
  });

  if (response.status === 401) throw new UnauthorizedError();
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    handlers.onError?.(typeof detail?.detail === "string" ? detail.detail : statusMessage(response.status), response.status);
    return;
  }
  if (!response.body) {
    handlers.onError?.("Trình duyệt không đọc được luồng trả lời.");
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  let ended = false;
  try {
    while (!ended) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read().catch(err => { throw err instanceof TypeError ? new NetworkError() : err; });
      signal?.throwIfAborted();
      // Luồng đóng mà chưa có sự kiện kết thúc cũng là mất kết nối.
      if (done) throw new NetworkError();
      buffer += decoder.decode(value, { stream: true });

      // Mỗi sự kiện SSE kết thúc bằng một dòng trống.
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        signal?.throwIfAborted();
        const raw = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");

        const line = raw.split("\n").find((l) => l.startsWith("data: "));
        if (!line) continue;

        const event = JSON.parse(line.slice(6)) as ChatEvent;
        if (await dispatchChatEvent(event, handlers, payload.mode ?? 'chat')) ended = true;
        if (ended) break;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}


/** Chuyển một sự kiện SSE của lượt chat tới đúng handler; true khi đó là sự kiện kết thúc (done, error, stopped).
 * Dùng chung cho luồng của tab gửi (sendMessage) và luồng đồng bộ trực tiếp từ tab khác (watchChatLive). */
export async function dispatchChatEvent(event: ChatEvent, handlers: ChatHandlers, mode: ConversationMode = 'chat'): Promise<boolean> {
  if (event.type === 'player_command') {
    if (mode === 'companion') await handlers.onPlayerCommand?.(event.command);
  } else if (event.type === 'queue') {
    if (Number.isSafeInteger(event.position) && event.position > 0) handlers.onQueue?.(event.position);
  } else if (event.type === "meta") {
    handlers.onMeta?.(event.conversation_id, event.effort, event.message, event.voice_stream === true);
  } else if (event.type === "delta") {
    handlers.onDelta?.(event.text);
  } else if (event.type === "emotion") {
    handlers.onEmotion?.(event.emotion, event.offset);
  } else if (event.type === "replace") {
    handlers.onReplace?.(event.text ?? "");
  } else if (event.type === "thinking") {
    handlers.onThinking?.(event.text, event.step);
  } else if (event.type === "step") {
    handlers.onStep?.(event.step);
  } else if (event.type === "work") {
    handlers.onWork?.(event.work);
  } else if (event.type === 'research') {
    handlers.onResearch?.(event.research);
  } else if (event.type === "reading") {
    handlers.onReading?.(event.text);
  } else if (event.type === "search") {
    handlers.onSearch?.(event.status);
  } else if (event.type === "sources") {
    handlers.onSources?.(event.sources);
  } else if (event.type === 'source_activity') {
    const web = normalizeWeb(event.web);
    if (web) handlers.onSourceActivity?.(web);
  } else if (event.type === 'artifact') {
    handlers.onArtifact?.(event.artifact);
  } else if (event.type === 'page_suggestion') {
    handlers.onPageSuggestion?.(event.document_id);
  } else if (event.type === 'document_status') {
    handlers.onDocumentStatus?.(event.text);
  } else if (event.type === "file_lookup") {
    handlers.onFileLookup?.(event.text, event.live);
  } else if (event.type === "connector_lookup") {
    handlers.onConnectorLookup?.(event.text, event.live);
  } else if (event.type === "error") {
    handlers.onError?.(event.message, event.status);
    return true;
  } else if (event.type === 'stopped') {
    handlers.onStopped?.();
    return true;
  } else if (event.type === "done") {
    handlers.onDone?.(typeof event.message_id === 'number' ? event.message_id : undefined);
    return true;
  }
  return false;
}

/** Một sự kiện của lượt chat đang chạy ở tab hay thiết bị khác (features/chat/live.py). */
export interface LiveEnvelope {
  request_id: string;
  conversation_id: string;
  event: ChatEvent | { type: 'live_end' } | { type: 'live_partial' };
}

/**
 * Đồng bộ trực tiếp tab Trò chuyện: một luồng SSE cho cả tài khoản. Trả về khi luồng đóng (máy chủ khởi động lại, mạng
 * rớt, tab đọc chậm bị ngắt); người gọi tự kết nối lại. ``onReady`` chạy mỗi lần kết nối xong, trước phần phát lại.
 */
export async function watchChatLive(handlers: { onReady: () => void; onLive: (envelope: LiveEnvelope) => void },
  signal: AbortSignal): Promise<void> {
  const response = await apiFetch('/api/chat/live', { signal, headers: { Accept: 'text/event-stream' } });
  if (response.status === 401) throw new UnauthorizedError();
  if (!response.ok || !response.body) throw new Error(`Không mở được đồng bộ trực tiếp (${response.status}).`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const raw = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
        const line = raw.split('\n').find((item) => item.startsWith('data: '));
        if (!line) continue;
        const payload = JSON.parse(line.slice(6)) as { type: string } & Partial<LiveEnvelope>;
        if (payload.type === 'live_ready') handlers.onReady();
        else if (payload.type === 'live_full') throw new Error('Tài khoản đang mở quá nhiều tab Peto.');
        else if (payload.type === 'live' && payload.request_id && payload.conversation_id && payload.event) {
          handlers.onLive(payload as LiveEnvelope);
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function acknowledgePlayer(commandId: string, result: PlayerResult, signal: AbortSignal) {
  const response = await apiFetch(`/api/companion/player/commands/${encodeURIComponent(commandId)}/result`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result), signal,
  });
  if (response.status === 401) throw new UnauthorizedError();
  // An expired/stopped turn is never replayed. Losing acknowledgement must not repeat playback actions.
  if (!response.ok && response.status !== 404) throw new Error('Chưa gửi được kết quả điều khiển Player.');
}


/** Lệnh cho lượt Nghiên cứu sâu đang chờ duyệt hay đang tra: Bắt đầu, Sửa kế hoạch (kèm góp ý), Hủy, Dừng. */
export async function researchAction(requestId: string, action: ResearchAction, feedback = ''): Promise<void> {
  const response = await apiFetch('/api/chat/research', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: requestId, action, feedback }),
  });
  if (response.status === 401) throw new UnauthorizedError();
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw new Error(typeof detail?.detail === 'string' ? detail.detail : 'Chưa gửi được lệnh cho lượt nghiên cứu.');
  }
}
