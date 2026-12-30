// Dựng lại src/shared/emoji/emojiList.txt (31/12/2026): node ops/emojiList.mjs
// Mã và thứ tự lấy từ emojibase-data, chữ khóa lấy từ gemoji (bộ claude.ai cũng dùng). Cả hai giấy phép MIT.
// Mỗi dòng: emoji, các mã (mã đầu là mã chính), rồi các chữ khóa; ngăn bằng tab, trong mỗi phần ngăn bằng dấu cách.
import { writeFile } from 'node:fs/promises';

const EMOJIBASE = 'https://cdn.jsdelivr.net/npm/emojibase-data@18.0.0/en';
const GEMOJI = 'https://cdn.jsdelivr.net/npm/gemoji@8.1.0/index.js';
// Emoji mới hơn thì nhiều máy chưa có hình, chỉ hiện ô vuông.
const NEWEST = 16;

const read = async url => { const response = await fetch(url); if (!response.ok) throw new Error(`${response.status} ${url}`); return response; };
const [list, codes, gemoji] = await Promise.all([read(`${EMOJIBASE}/data.json`).then(r => r.json()), read(`${EMOJIBASE}/shortcodes/github.json`).then(r => r.json()),
  read(GEMOJI).then(r => r.text()).then(text => import(`data:text/javascript,${encodeURIComponent(text)}`)).then(module => module.gemoji)]);
const bare = char => char.replaceAll('\ufe0f', '');
const known = new Map(gemoji.map(item => [bare(item.emoji), item]));
const lines = list.filter(item => codes[item.hexcode] && item.version <= NEWEST).sort((a, b) => a.order - b.order).map(item => {
  const old = known.get(bare(item.emoji));
  const names = [...new Set([...(old?.names ?? []), ...[codes[item.hexcode]].flat()])];
  const tags = [...new Set((old?.tags ?? []).flatMap(tag => tag.toLowerCase().split(/[\s-]+/)))].filter(tag => tag && !names.includes(tag));
  return [item.emoji, names.join(' '), tags.join(' ')].join('\t').trimEnd();
});
await writeFile(new URL('../src/shared/emoji/emojiList.txt', import.meta.url), `${lines.join('\n')}\n`);
console.log(`${lines.length} emoji`);
