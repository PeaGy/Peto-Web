/** Tìm emoji theo mã tiếng Anh như `:sob:` (31/12/2026, theo claude.ai). Dữ liệu ở emojiList.txt, dựng bằng ops/emojiList.mjs. */
export interface Emoji { char: string; names: string[]; tags: string[] }
export interface EmojiMatch { char: string; name: string }
export interface EmojiToken { start: number; query: string }

export const MAX_EMOJI_ROWS = 8;

export function parseEmojiList(raw: string): Emoji[] {
  return raw.split('\n').filter(Boolean).map(line => {
    const [char, names = '', tags = ''] = line.trimEnd().split('\t');
    return { char, names: names.split(' '), tags: tags ? tags.split(' ') : [] };
  });
}

/** Mã đang gõ dở ngay trước con trỏ. Dấu `:` phải ở đầu hoặc sau khoảng trắng, và có ít nhất hai chữ: "10:30", link hay
 * "Ghi chú:abc" không mở bảng. */
export function emojiToken(before: string): EmojiToken | null {
  const match = /(?:^|\s):([\p{L}\p{M}\p{N}_+-]{2,40})$/u.exec(before);
  return match ? { start: before.length - match[1].length - 1, query: match[1] } : null;
}

/** Vừa gõ dấu `:` đóng: `:sob:`. */
export function closedEmojiToken(before: string): EmojiToken | null {
  return before.endsWith(':') ? emojiToken(before.slice(0, -1)) : null;
}

const TONES: Record<string, string> = { '\u0300': 'f', '\u0301': 's', '\u0309': 'r', '\u0303': 'x', '\u0323': 'j' };
interface Typed { base: string; keys: string }

/**
 * Bộ gõ Telex đang bật sửa mã ngay lúc gõ: ":heart" thành ":hẻat", ":wave" thành ":ưave". Trả về các phím có thể đã gõ:
 * `base` là chữ còn lại theo đúng thứ tự, `keys` là phím dấu đã bị nuốt (không biết đã gõ ở chỗ nào).
 */
function typedKeys(query: string): Typed[] {
  let base = '', keys = '', loneW = '';
  for (const char of query.toLowerCase().replace(/đ/g, 'd\u0111').normalize('NFD')) {
    if (char === '\u0111') keys += 'd';
    else if (TONES[char]) keys += TONES[char];
    else if (char === '\u0302') keys += base.at(-1) ?? '';
    // "ươ" cũng chỉ do một phím w.
    else if (char === '\u0306' || char === '\u031b') { if (!keys.includes('w')) keys += 'w'; }
    else base += char;
  }
  if (!keys) return [{ base, keys }];
  // Chữ "ư" có thể do một mình phím w.
  if (/ư/i.test(query.normalize('NFC'))) loneW = base.replace('u', 'w');
  return [{ base, keys }, ...(loneW ? [{ base: loneW, keys: keys.replace('w', '') }] : [])];
}

const sorted = (text: string) => [...text].sort().join('');
/** `word` bắt đầu bằng những phím này. */
function starts(word: string, { base, keys }: Typed): boolean {
  if (!keys) return word.startsWith(base);
  const head = word.slice(0, base.length + keys.length);
  if (head.length < base.length + keys.length || sorted(head) !== sorted(base + keys)) return false;
  let at = 0;
  for (const char of head) if (char === base[at]) at++;
  return at === base.length;
}

/** Trúng cả mã, rồi đầu mã chính, đầu mã phụ, đầu một chữ trong mã, đầu chữ khóa, cuối cùng là giữa mã; trong mỗi nhóm theo thứ tự Unicode. */
export function searchEmoji(list: Emoji[], query: string, limit = MAX_EMOJI_ROWS): EmojiMatch[] {
  const typed = typedKeys(query);
  const fits = (word: string) => typed.some(keys => starts(word, keys));
  const whole = (word: string) => typed.some(keys => word.length === keys.base.length + keys.keys.length && starts(word, keys));
  const ranked: EmojiMatch[][] = [[], [], [], [], [], []];
  for (const { char, names, tags } of list) {
    const tests: ((name: string) => boolean)[] = [whole, name => name === names[0] && fits(name), fits, name => name.split('_').some(fits)];
    let rank = -1, name: string | undefined;
    for (let at = 0; at < tests.length && !name; at++) { name = names.find(tests[at]); if (name) rank = at; }
    if (!name && tags.some(fits)) { name = names[0]; rank = 4; }
    if (!name) { name = names.find(item => item.includes(typed[0].base) && !typed[0].keys); rank = 5; }
    if (name) ranked[rank].push({ char, name });
  }
  return ranked.flat().slice(0, limit);
}

export function emojiNamed(list: Emoji[], query: string): string | undefined {
  const [first] = searchEmoji(list, query, 1);
  return first && typedKeys(query).some(keys => first.name.length === keys.base.length + keys.keys.length && starts(first.name, keys)) ? first.char : undefined;
}

let loading: Promise<Emoji[]> | null = null;
/** Tải một lần, ở lần đầu có người gõ dấu `:`. Mất mạng thì lần gõ sau thử lại. */
export function loadEmoji(): Promise<Emoji[]> {
  loading ??= import('./emojiList.txt?raw').then(module => parseEmojiList(module.default))
    .catch(error => { loading = null; throw error; });
  return loading;
}
