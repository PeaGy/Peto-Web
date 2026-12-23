/** Trang bìa: khối --- … --- ở đầu nội dung, mỗi dòng "khóa: giá trị" (backend/features/documents/cover.py). */
export interface Member { name: string; code: string; note: string }
export const COVER_FIELDS = [
  ['authority', 'cơ quan', 'Cơ quan chủ quản'], ['school', 'trường', 'Trường'], ['faculty', 'khoa', 'Khoa'], ['kind', 'loại', 'Loại bài'],
  ['course', 'môn', 'Môn học'], ['topic', 'đề tài', 'Đề tài'], ['subtitle', 'phụ đề', 'Phụ đề'], ['instructor', 'giảng viên', 'Giảng viên'],
  ['group', 'nhóm', 'Nhóm'], ['class_name', 'lớp', 'Lớp'], ['place', 'nơi', 'Nơi'], ['date', 'ngày', 'Ngày tháng'],
] as const;
export type CoverField = typeof COVER_FIELDS[number][0];
export interface Cover { fields: Partial<Record<CoverField, string>>; members: Member[]; logo: string }
const KEYS: Record<string, CoverField | 'members' | 'logo'> = {
  'co quan': 'authority', 'co quan chu quan': 'authority', bo: 'authority', authority: 'authority',
  truong: 'school', school: 'school', university: 'school', khoa: 'faculty', vien: 'faculty', faculty: 'faculty', department: 'faculty',
  loai: 'kind', 'loai bai': 'kind', kind: 'kind', type: 'kind', mon: 'course', 'mon hoc': 'course', 'hoc phan': 'course', course: 'course', subject: 'course',
  'de tai': 'topic', 'ten de tai': 'topic', topic: 'topic', 'phu de': 'subtitle', subtitle: 'subtitle',
  'giang vien': 'instructor', 'giang vien huong dan': 'instructor', gvhd: 'instructor', instructor: 'instructor', supervisor: 'instructor',
  nhom: 'group', 'nhom thuc hien': 'group', group: 'group', team: 'group', lop: 'class_name', class: 'class_name',
  'thanh vien': 'members', 'sinh vien': 'members', 'sinh vien thuc hien': 'members', 'nguoi thuc hien': 'members', 'hoc vien': 'members', 'hoc sinh': 'members',
  'tac gia': 'members', members: 'members', students: 'members', authors: 'members', noi: 'place', 'dia diem': 'place', place: 'place', city: 'place',
  ngay: 'date', 'thoi gian': 'date', thang: 'date', date: 'date', logo: 'logo',
};
const fold = (text: string) => text.trim().toLowerCase().replaceAll('đ', 'd').normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ');
const member = (line: string): Member => {
  const text = line.trim().replace(/^[-*+\s]+/, '').replace(/^\d+[.)]\s+/, '').trim();
  const parts = (text.includes('|') ? text.split('|') : text.split(/\s+[-–—]\s+/)).map(part => part.trim()).filter(Boolean);
  return { name: parts[0] ?? text, code: parts[1] ?? '', note: parts.slice(2).join(' – ') };
};

/** Khối bìa nguyên văn và phần còn lại; không có bìa thì ``raw`` là null. */
export function splitCover(content: string): { raw: string | null; rest: string } {
  const lines = content.split('\n'), first = lines.findIndex(line => line.trim());
  if (first < 0 || lines[first].trim() !== '---') return { raw: null, rest: content };
  const end = lines.findIndex((line, index) => index > first && index < first + 80 && line.trim() === '---');
  return end < 0 ? { raw: null, rest: content } : { raw: lines.slice(first, end + 1).join('\n'), rest: lines.slice(end + 1).join('\n') };
}
export function readCover(raw: string): Cover {
  const cover: Cover = { fields: {}, members: [], logo: '' };
  let current: string | undefined;
  for (const line of raw.split('\n').slice(1, -1).map(item => item.trim()).filter(Boolean)) {
    if (current === 'members' && /^([-*+]|\d+[.)]\s)/.test(line)) { cover.members.push(member(line)); continue; }
    const at = line.indexOf(':'), key = at < 0 ? undefined : KEYS[fold(line.slice(0, at))], value = line.slice(at + 1).trim();
    if (!key) continue;
    current = key;
    if (key === 'members') cover.members.push(...value.split(';').filter(item => item.trim()).map(member));
    else if (key === 'logo') cover.logo = value;
    else cover.fields[key] = value;
  }
  return cover;
}
export function writeCover(cover: Cover): string {
  const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
  const lines = COVER_FIELDS.flatMap(([key, name]) => { const value = clean(cover.fields[key] ?? ''); return value ? [`${name}: ${value}`] : []; });
  const people = cover.members.map(item => [item.name, item.code, item.note].map(part => clean(part).replaceAll('|', '/'))).filter(([name]) => name);
  if (people.length) lines.push('thành viên:', ...people.map(([name, code, note]) => `- ${[name, code, note].join(' | ').replace(/( \| )+$/, '')}`));
  if (cover.logo.trim()) lines.push(`logo: ${clean(cover.logo)}`);
  return ['---', ...lines, '---'].join('\n');
}
