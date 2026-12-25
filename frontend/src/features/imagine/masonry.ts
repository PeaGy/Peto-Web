export type Place = { column: number; above: number; sum: number };

/**
 * Xếp ô ảnh vào cột đang thấp nhất, giữ thứ tự mới nhất trước. Vị trí tính theo bề rộng cột nên CSS tự co theo khung:
 * `above` là số ô phía trên trong cùng cột, `sum` là tổng chiều cao của chúng khi bề rộng cột bằng 1.
 */
export function placeTiles(ratios: number[], columns: number): { places: Place[]; rows: number; tallest: number } {
  const heights = Array.from({ length: columns }, () => ({ above: 0, sum: 0 }));
  const places = ratios.map(ratio => {
    let column = 0;
    // Khoảng cách giữa hai ô nhỏ hơn nhiều so với một ô, nên chỉ so tổng chiều cao; lệch không đáng kể thì lấy cột bên trái.
    heights.forEach((height, index) => { if (height.sum < heights[column].sum - .01) column = index; });
    const place = { column, ...heights[column] };
    heights[column] = { above: place.above + 1, sum: place.sum + 1 / ratio };
    return place;
  });
  const last = heights.reduce((best, height) => height.sum > best.sum ? height : best);
  return { places, rows: last.above, tallest: last.sum };
}
