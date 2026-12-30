import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { closedEmojiToken, emojiNamed, emojiToken, parseEmojiList, searchEmoji } from '../src/shared/emoji/emojiSearch';

const list = parseEmojiList(readFileSync('src/shared/emoji/emojiList.txt', 'utf8'));
const names = (query: string) => searchEmoji(list, query).map(row => row.name);

describe('mã emoji đang gõ', () => {
  it.each([[':so', 0, 'so'], ['Mệt quá :so', 8, 'so'], ['dòng một\n:la', 9, 'la'], [':+1', 0, '+1'], [':hẻat', 0, 'hẻat']])('%j mở bảng', (text, start, query) => {
    expect(emojiToken(text)).toEqual({ start, query });
  });
  it.each(['', ':', ':s', 'abc:so', '10:30', 'https://a.b', '(:so', ':so ', 'Ghi chú: ab', ':))', ':-)', '😭:so'])('%j không mở', text => {
    expect(emojiToken(text)).toBeNull();
  });
  it('gõ đủ dấu đóng', () => {
    expect(closedEmojiToken('a :sob:')).toEqual({ start: 2, query: 'sob' });
    expect(closedEmojiToken('a:sob:')).toBeNull();
    expect(closedEmojiToken('::')).toBeNull();
  });
});

describe('tìm emoji', () => {
  // Đúng thứ tự soi trên claude.ai ngày 31/12/2026.
  it('đầu mã, theo thứ tự như Claude, nhiều nhất 8 hàng', () => {
    expect(names('so')).toEqual(['sob', 'soccer', 'softball', 'socks', 'sound', 'soap', 'soon', 'sos']);
    expect(names('la')).toEqual(['laughing', 'lady_beetle', 'last_quarter_moon', 'last_quarter_moon_with_face', 'lacrosse', 'lab_coat', 'label', 'ladder']);
    expect(names('heart').slice(0, 3)).toEqual(['heart', 'heart_eyes', 'heart_eyes_cat']);
  });
  it('chữ khóa, chữ hoa, mã phụ và mã có dấu', () => {
    expect(names('happy')).toEqual(['grinning', 'smiley', 'smile', 'laughing']);
    expect(names('THUMBSU')).toEqual(['thumbsup']);
    expect(names('+1')).toEqual(['+1']);
    expect(names('zzq')).toEqual([]);
  });
  // Telex bật thì mã bị sửa ngay lúc gõ.
  it.each([['hẻat', 'heart'], ['ưave', 'wave'], ['fỉe', 'fire'], ['sê_no', 'see_no_evil'], ['thúmbup', 'thumbsup'], ['lảđe', 'ladder'], ['bôm', 'boom'], ['só', 'sos'], ['tâd', 'tada'], ['flơe', 'flower_playing_cards']])(
    'Telex: %s là %s', (typed, name) => { expect(names(typed)).toContain(name); });
  it('đúng mã đủ thì ra đúng một emoji', () => {
    expect(emojiNamed(list, 'sob')).toBe('😭');
    expect(emojiNamed(list, 'hẻat')).toBe('❤️');
    expect(emojiNamed(list, 'só')).toBe('🆘');
    expect(emojiNamed(list, 'so')).toBeUndefined();
    expect(emojiNamed(list, 'happy')).toBeUndefined();
  });
  it('dữ liệu: đủ, mỗi mã một emoji, chỉ chữ thường không dấu', () => {
    expect(list.length).toBeGreaterThan(1800);
    const all = list.flatMap(item => item.names);
    expect(new Set(all).size).toBe(all.length);
    expect(all.filter(name => !/^[a-z0-9_+-]+$/.test(name))).toEqual([]);
  });
});
