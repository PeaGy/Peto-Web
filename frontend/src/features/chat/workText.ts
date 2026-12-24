import type { WorkStep } from '../../shared/api/api';
import type { DisplaySource, WebActivity, WebCall } from './sourceActivity';
import { sourceHost } from './SourceIcon';

// Chữ của khối suy nghĩ + làm việc (WorkTimeline.tsx, WorkRows.tsx): thời gian, các ý suy nghĩ, chữ của từng hàng.

/** "2:41": đồng hồ khi đang chạy. */
export const clock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** "3 phút 18 giây": thời gian đã xong. */
export function duration(ms: number) {
  const whole = Math.max(1, Math.round(ms / 1000));
  const minutes = Math.floor(whole / 60), rest = whole % 60;
  return minutes ? (rest ? `${minutes} phút ${rest} giây` : `${minutes} phút`) : `${rest} giây`;
}

/** Ngày của cuộc trò chuyện cũ trong bước tìm: "12/10", thêm năm nếu khác năm nay. */
export function chatDate(seconds: number, now = new Date()) {
  const date = new Date(seconds * 1000);
  const day = `${date.getDate()}/${date.getMonth() + 1}`;
  return date.getFullYear() === now.getFullYear() ? day : `${day}/${date.getFullYear()}`;
}

export interface Thought { title: string; detail: string }

/**
 * Chữ suy nghĩ → từng ý một dòng. Ba dịch vụ gửi ba kiểu: Claude gửi sẵn mỗi dòng một câu ngắn; GPT gửi đề mục "**…**" rồi
 * đoạn giải thích; Grok gửi các đoạn, câu đầu nói đang làm gì (đo 30 ngày: câu đầu khoảng 60 chữ cái). Phần còn lại của đoạn
 * nằm ở ``detail``, hiện khi mở hàng. ``writing``: ý cuối chưa viết xong câu đầu thì chưa tính, để dòng chữ không nhảy.
 */
export function thoughts(summary: string | undefined, writing = false): Thought[] {
  const list: Thought[] = [];
  const text = summary ?? '';
  const headed = /\*\*[^*\n]+\*\*/.test(text);
  const lines = text.split('\n');
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    const open = writing && index === lines.length - 1;
    const heading = /^\*\*([^*\n]+)\*\*\s*(.*)$/.exec(line);
    if (heading) { list.push({ title: heading[1].trim(), detail: heading[2] }); return; }
    if (headed && list.length) {
      const last = list[list.length - 1];
      last.detail += (last.detail ? '\n' : '') + line.replace(/\*\*/g, '');
      return;
    }
    const plain = line.replace(/\*\*/g, '').replace(/^[-•]\s+/, '');
    const found = /^(.*?[.!?…])\s+(.*)$/.exec(plain);
    const sentence = found && !/\b(?:vs|e\.g|i\.e|tp|v\.v)\.$/i.test(found[1]) ? found : null;
    if (!sentence && open && !/[.!?…]$/.test(plain)) return;
    list.push(sentence ? { title: sentence[1], detail: sentence[2] } : { title: plain, detail: '' });
  });
  return list;
}

/** Một ý làm dòng đầu của khối: bỏ dấu chấm cuối; lượt đã xong thì bỏ cả "Đang" ("Đang so bảng." → "So bảng"). */
export function headline(title: string, live: boolean) {
  const text = title.replace(/[.:…]+$/, '').trim();
  if (live) return text;
  const rest = text.replace(/^Đang\s+/i, '');
  return rest === text || !rest ? text : rest.charAt(0).toLocaleUpperCase('vi') + rest.slice(1);
}

export const stoppedLabel = (label: string) => `Đã dừng khi ${label.replace(/^Đang /, 'đang ').replace(/…$/, '')}`;

/** Bước không có gì để xem khi thiếu chữ suy nghĩ. */
export const QUIET = new Set<WorkStep['kind']>(['think', 'wait']);

/** Việc đã làm bằng công cụ, để gộp vào dòng đầu. Tệp người dùng gửi kèm (read) và bước soạn (compose) không tính. */
function toolPhrase(step: WorkStep) {
  if (step.state !== 'done') return '';
  if (step.kind === 'search') return 'tìm trên web';
  if (step.kind === 'page') return 'đọc trang';
  if (step.kind === 'code') return 'chạy mã';
  if (step.kind === 'github') return 'đọc GitHub';
  if (step.kind === 'chats') return 'tìm trong cuộc trò chuyện cũ';
  if (step.kind === 'lookup') return /lịch sử/.test(step.label) ? 'đối chiếu lịch sử' : 'tra trong tệp';
  if (step.kind !== 'tool') return '';
  const file = /^Đã (sửa|tạo) /.exec(step.label);
  return file ? `${file[1]} tệp` : step.label.replace(/^Đã /, '');
}

/** "Đã tìm trên web, chạy mã, sửa tệp"; không có việc nào xong thì rỗng. */
export function toolSummary(steps: WorkStep[]) {
  const phrases = [...new Set(steps.map(toolPhrase).filter(Boolean))];
  return phrases.length ? `Đã ${phrases.join(', ')}` : '';
}

/** Các lần tra cứu của một bước, và nguồn không thuộc lần nào. */
export interface StepLookup { groups: { call: WebCall; sources: DisplaySource[] }[]; others: DisplaySource[] }

/**
 * Lần tra cứu nào thuộc bước nào: theo ``step.calls`` của máy chủ. Câu trả lời lưu trước 24/12/2026 không có trường đó, và
 * số nguồn của chúng nằm ở bước tìm web cuối, nên phần chưa gắn cũng về bước cuối.
 */
export function assignCalls(steps: WorkStep[], web: WebActivity | undefined): Map<string, StepLookup> {
  const found = new Map<string, StepLookup>();
  if (!web) return found;
  const last = (kind: WorkStep['kind']) => steps.filter(step => step.kind === kind).at(-1);
  const owners = new Map(steps.flatMap(step => (step.calls ?? []).map(id => [id, step] as const)));
  const byUrl = new Map(web.sources.map(source => [source.url, source]));
  const of = (step: WorkStep) => {
    const old = found.get(step.id);
    if (old) return old;
    const made: StepLookup = { groups: [], others: [] };
    found.set(step.id, made);
    return made;
  };
  const used = new Set<string>();
  for (const call of web.calls) {
    call.source_urls.forEach(url => used.add(url));
    const step = owners.get(call.id) ?? (call.operation === 'fetch' ? last('page') ?? last('search') : last('search') ?? last('page'));
    if (step) of(step).groups.push({ call, sources: call.source_urls.flatMap(url => byUrl.get(url) ?? []) });
  }
  // Nguồn từ GitHub hay công cụ khác không phải kết quả tìm web.
  const others = web.sources.filter(source => !used.has(source.url) && source.access !== 'tool');
  const step = last('search');
  if (step && others.length) of(step).others = others;
  return found;
}

export interface RowText { verb: string; subject?: string; meta?: string; tag?: string }

/** Chữ báo hỏng của máy chủ → việc và một nhãn ngắn, kiểu "Read an artifact  Failed" của Claude. */
function failure(label: string): [string, string] {
  const refused = /^(Sửa tệp(?: Word)?) bị từ chối/.exec(label);
  if (refused) return [refused[1], 'Bị từ chối'];
  const notYet = /^Chưa (\S+) được (.+)$/.exec(label);
  if (notYet) return [`${notYet[1][0].toLocaleUpperCase('vi')}${notYet[1].slice(1)} ${notYet[2]}`, 'Chưa được'];
  const unread = /^Không đọc được (.+)$/.exec(label);
  if (unread) return [`Đọc ${unread[1]}`, 'Không được'];
  if (label === 'Mã chạy quá thời gian') return ['Chạy mã', 'Quá thời gian'];
  if (label === 'Mã chạy lỗi') return ['Chạy mã', 'Lỗi'];
  const extra = /^(Tìm trên web) · (.+)$/.exec(label);
  if (extra) return [extra[1], extra[2][0].toLocaleUpperCase('vi') + extra[2].slice(1)];
  return [label, 'Lỗi'];
}

/** Một hàng: việc (chữ mờ), đối tượng (chữ sáng), phần thêm và nhãn lỗi. */
export function rowText(step: WorkStep, lookup?: StepLookup): RowText {
  const live = step.state === 'live';
  const [verb, tag] = step.state === 'failed' ? failure(step.label)
    : [step.state === 'stopped' ? stoppedLabel(step.label) : step.label, undefined];
  if (step.kind === 'search') {
    const queries = [...new Set(lookup?.groups.flatMap(group => group.call.queries) ?? [])];
    if (!queries.length) return { verb, meta: step.detail, tag };
    // Đang tìm thì hiện từ khóa mới nhất; xong thì từ khóa đầu.
    return { verb: verb.replace(/ · (?:lần )?\d+(?: lần)?…?$|…$/, ''), subject: live ? queries.at(-1) : queries[0],
      meta: !live && queries.length > 1 ? `và ${queries.length - 1} từ khóa khác` : undefined, tag };
  }
  if (step.kind === 'page') {
    const pages = [...new Set(lookup?.groups.map(({ call, sources }) => sources[0]?.title ?? (call.url ? sourceHost(call.url) : '')).filter(Boolean) ?? [])];
    if (!pages.length) return { verb, tag };
    const [head, ...rest] = verb.split(' · ');
    return { verb: head.replace(/ \d+ trang$/, ' trang'), subject: pages[0],
      meta: [pages.length > 1 ? `và ${pages.length - 1} trang khác` : '', ...rest].filter(Boolean).join(' · ') || undefined, tag };
  }
  if (step.kind === 'github') {
    const [head, ...rest] = verb.split(' · ');
    return { verb: head, subject: rest.join(' · ') || undefined, tag };
  }
  if (step.kind === 'code' || step.kind === 'chats') return { verb, subject: step.detail, tag };
  if (step.kind === 'tool' && step.state === 'failed') return { verb, subject: step.detail, tag };
  const file = step.kind === 'read' || step.kind === 'tool' ? /^(Đã (?:đọc|sửa|tạo)) (.+)$/.exec(verb) : null;
  return file ? { verb: file[1], subject: file[2], meta: step.detail, tag } : { verb, meta: step.detail, tag };
}
