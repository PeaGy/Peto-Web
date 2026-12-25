import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import { IMAGINE_TEMPLATES, imagineTemplate } from '../src/features/imagine/imagineTemplates';
import { placeTiles } from '../src/features/imagine/masonry';

const draft = (change = {}) => ({ what: '', text: '', color: '', ...change });

it('mỗi mẫu có mã riêng, ảnh có thật và câu mô tả gọn trong giới hạn của máy chủ', () => {
  expect(new Set(IMAGINE_TEMPLATES.map(item => item.id)).size).toBe(IMAGINE_TEMPLATES.length);
  for (const item of IMAGINE_TEMPLATES) {
    expect(existsSync(`public${item.image}`), item.image).toBe(true);
    const text = item.build(draft({ what: item.example, text: 'Mơ', color: 'xanh ngọc' }));
    expect(text).toContain(item.example);
    expect(text).toContain('Màu chủ đạo: xanh ngọc.');
    expect(text).not.toMatch(/ {2}|\.\.|undefined|false/);
  }
  expect(imagineTemplate('khong-co')).toBeNull();
});

it('ô để trống không để lại dấu vết; chữ trên ảnh giữ nguyên từng chữ', () => {
  const poster = imagineTemplate('ap-phich')!;
  expect(poster.build(draft({ what: 'Đêm nhạc' }))).toBe('Áp phích: Đêm nhạc. Bố cục thoáng, một hình chính rõ ràng. Không có chữ trên ảnh.');
  expect(poster.build(draft({ what: 'Đêm nhạc!', text: ' Mơ 2027 ' }))).toContain('“Mơ 2027”. Không thêm chữ khác.');
  expect(imagineTemplate('doi-phong-cach')!.build(draft())).toBe('Vẽ lại ảnh theo phong cách khác, giữ nguyên chủ thể, khuôn mặt, dáng và bố cục.');
});

it('xếp ô vào cột thấp nhất, giữ thứ tự từ trái sang phải ở hàng đầu', () => {
  const { places, rows, tallest } = placeTiles([1, .5, 2, 1, 1], 3);
  expect(places.map(place => place.column)).toEqual([0, 1, 2, 2, 0]);
  expect(places[3]).toEqual({ column: 2, above: 1, sum: .5 });
  expect(tallest).toBe(2);
  expect(rows).toBeGreaterThanOrEqual(1);
  expect(placeTiles([], 2)).toEqual({ places: [], rows: 0, tallest: 0 });
});
