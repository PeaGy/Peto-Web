import { expect, test, type Page } from '@playwright/test';
import { mockPeto, noPageOverflow } from './fixtures';
import type { ImagineJob } from '../src/shared/api/api';

const SIZES = [[1024, 1024], [1024, 1536], [1536, 1024], [1024, 1820], [1820, 1024], [1200, 900]];
const COLORS = ['#7a9e87', '#c98b62', '#5b7fa6', '#b5677a', '#d3b35f', '#7c6aa8'];
const svg = (index: number) => {
  const [width, height] = SIZES[index % 6];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${COLORS[index % 6]}"/><circle cx="50%" cy="50%" r="${Math.min(width, height) / 4}" fill="#fff" opacity=".35"/></svg>`;
};
const image = (index: number, liked = false) => ({ id: `anh${index}`, mime: 'image/svg+xml', url: `/api/imagine/images/anh${index}`, liked, width: SIZES[index % 6][0], height: SIZES[index % 6][1] });
const job = (index: number, change: Partial<ImagineJob> = {}): ImagineJob => ({ id: `luot${index}`, prompt: `Bức ảnh số ${index}, ánh sáng dịu`, quality: 'low', resolution: '1k', aspect_ratio: 'auto',
  created_at: 1_800_000_000 - index, status: 'complete', n: 1, images: [image(index, index === 1)], ...change });

async function setup(page: Page, jobs: ImagineJob[]) {
  await mockPeto(page, { preservePreferences: true });
  const posts: Record<string, unknown>[] = [], removed: string[] = [];
  await page.route('**/api/library/thumbs/imagine/**', route => route.fulfill({ contentType: 'image/svg+xml', body: svg(Number(/anh(\d+)/.exec(route.request().url())?.[1] ?? 0)) }));
  await page.route('**/api/imagine**', route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() === 'POST') {
      const body = request.postDataJSON(); posts.push(body);
      const made = job(90 + posts.length, { ...body, status: 'running', images: [], created_at: 1_800_000_100 + posts.length });
      jobs = [made, ...jobs];
      return route.fulfill({ status: 202, json: { job: made } });
    }
    if (request.method() === 'DELETE') { removed.push(url.pathname); return route.fulfill({ json: { deleted: true, job_deleted: true } }); }
    if (url.pathname === '/api/imagine') return route.fulfill({ json: { jobs } });
    const workspace = /images\/(anh\d+)\/workspace$/.exec(url.pathname);
    if (workspace) return route.fulfill({ json: { root_image_id: workspace[1], root_job: jobs.find(item => item.images.some(found => found.id === workspace[1])), jobs: [] } });
    const file = /images\/anh(\d+)$/.exec(url.pathname);
    if (file) return route.fulfill({ contentType: 'image/svg+xml', body: svg(Number(file[1])) });
    const found = jobs.find(item => url.pathname === `/api/imagine/${item.id}`);
    return found ? route.fulfill({ json: { job: found } }) : route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/imagine');
  await expect(page.getByLabel('Bức ảnh bạn muốn tạo')).toBeVisible({ timeout: 20000 });
  return { posts, removed };
}
const many = () => Array.from({ length: 18 }, (_, index) => job(index));
const boxes = (page: Page) => page.locator('.feed-tiles > li').evaluateAll(nodes => nodes.map(node => { const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, right: box.right, bottom: box.bottom }; }));

test('trang chính: ô nhập, hàng mẫu và lưới ảnh đúng tỉ lệ, không ô nào đè nhau', async ({ page }, testInfo) => {
  const { posts } = await setup(page, [job(30, { status: 'running', images: [], n: 2, aspect_ratio: '3:2' }), job(31, { status: 'queued', images: [], aspect_ratio: '1:1' }),
    job(32, { status: 'failed', images: [], error: 'Peto chưa tạo được ảnh. Thử lại nhé.' }), ...many()]);
  const tiles = page.locator('.feed-tiles > li');
  await expect(tiles).toHaveCount(22);
  await expect(page.getByText('Đang tạo 2 ảnh…')).toBeVisible();
  await expect(tiles.nth(4)).toHaveAttribute('data-ready', 'true');
  const all = await boxes(page);
  for (const [index, box] of all.entries()) for (const other of all.slice(index + 1)) {
    expect(box.x < other.right - 1 && other.x < box.right - 1 && box.y < other.bottom - 1 && other.y < box.bottom - 1).toBe(false);
  }
  const wide = all[4 + 4], [width, height] = SIZES[4];
  expect((wide.right - wide.x) / (wide.bottom - wide.y)).toBeCloseTo(width / height, 1);
  await noPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('home.png') });
  expect(posts).toHaveLength(0);
});

test('cuộn thì ô nhập thu một dòng mà trang không nhảy; bấm vào mở lại, cuộn tiếp thu lại', async ({ page }, testInfo) => {
  await setup(page, many());
  const gallery = page.locator('.imagine-gallery'), dock = page.locator('.studio-dock');
  const input = page.getByLabel('Bức ảnh bạn muốn tạo');
  const last = page.locator('.feed-tiles > li').last();
  const before = await last.evaluate((node: HTMLElement) => node.getBoundingClientRect().top + document.querySelector('.imagine-gallery')!.scrollTop);
  await gallery.evaluate(node => { node.scrollTop = 420; });
  await expect(dock).toHaveClass(/small/);
  await expect(page.getByRole('group', { name: 'Tùy chọn tạo ảnh' })).toHaveCount(0);
  const after = await last.evaluate((node: HTMLElement) => node.getBoundingClientRect().top + document.querySelector('.imagine-gallery')!.scrollTop);
  expect(after).toBeCloseTo(before, 0);
  expect((await dock.locator('.imagine-composer').boundingBox())!.height).toBeLessThan(60);
  await page.screenshot({ path: testInfo.outputPath('scrolled.png') });
  await input.click();
  await expect(page.getByRole('group', { name: 'Tùy chọn tạo ảnh' })).toBeVisible();
  expect(await gallery.evaluate(node => node.scrollTop)).toBeCloseTo(420, 0);
  if (testInfo.project.name === 'mobile') {
    const menu = (await page.getByRole('button', { name: 'Mở menu', exact: true }).boundingBox())!;
    expect((await dock.locator('.imagine-composer').boundingBox())!.y).toBeGreaterThanOrEqual(menu.y + menu.height);
  }
  await page.waitForTimeout(250);
  await page.screenshot({ path: testInfo.outputPath('scrolled-open.png') });
  await gallery.evaluate(node => { node.scrollTop = 800; });
  await expect(dock).toHaveClass(/small/);
  // Mở ảnh rồi quay lại vẫn ở đúng chỗ đang xem.
  await page.getByRole('button', { name: 'Xem ảnh 1: Bức ảnh số 10, ánh sáng dịu' }).click();
  await page.getByRole('button', { name: 'Quay lại', exact: true }).click();
  await expect.poll(() => gallery.evaluate(node => node.scrollTop)).toBeCloseTo(800, 0);
});

test('các bảng chọn mở trong màn hình và lựa chọn được gửi đi; ảnh đang vẽ hiện trong lưới', async ({ page }, testInfo) => {
  const { posts } = await setup(page, many());
  const inside = async () => {
    const box = (await page.getByRole('menu').boundingBox())!, size = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(size.height);
  };
  await page.getByRole('button', { name: 'Thêm ảnh để chỉnh sửa' }).click(); await inside();
  await page.screenshot({ path: testInfo.outputPath('add.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Tỉ lệ: Tự động' }).click(); await inside();
  await page.getByRole('menuitemradio', { name: '2:3', exact: true }).click();
  await page.getByRole('button', { name: 'Phong cách: Không' }).click(); await inside();
  await page.waitForTimeout(250);
  await page.screenshot({ path: testInfo.outputPath('styles.png') });
  await page.getByRole('menuitemradio', { name: 'Pixel' }).click();
  await page.getByRole('button', { name: 'Số ảnh: 1 ảnh' }).click(); await inside();
  await page.getByRole('menuitemradio', { name: '3 ảnh' }).click();
  if (testInfo.project.name === 'mobile') {
    await page.getByRole('button', { name: 'Chất lượng và cỡ ảnh: Nhanh · 1K' }).click(); await inside();
    await page.getByRole('menuitemradio', { name: 'Chi tiết · 2K' }).click();
  } else {
    await page.getByRole('button', { name: 'Chi tiết', exact: true }).click();
    await page.getByRole('button', { name: '2K', exact: true }).click();
  }
  await noPageOverflow(page);
  // Hàng lựa chọn dài nhất vẫn không chạm nút gửi, và ô nhập không đè nút mở menu lúc cuộn.
  const ratio = (await page.getByRole('button', { name: 'Tỉ lệ: 2:3' }).boundingBox())!, send = (await page.locator('.studio-send').boundingBox())!;
  expect(ratio.x + ratio.width).toBeLessThanOrEqual(send.x);
  await page.getByLabel('Bức ảnh bạn muốn tạo').fill('Con mèo đọc sách');
  await page.getByRole('button', { name: 'Tạo ảnh', exact: true }).last().click();
  await expect(page.getByText('Đang tạo 3 ảnh…')).toBeInViewport();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ prompt: 'Con mèo đọc sách', quality: 'medium', resolution: '2k', aspect_ratio: '2:3', n: 3, style: 'pixel' });
  await page.screenshot({ path: testInfo.outputPath('drawing.png') });
});

test('mẫu mở phiếu có đường dẫn riêng, giữ nội dung khi quay lại, chỉ gửi khi bấm Tạo', async ({ page }, testInfo) => {
  const { posts } = await setup(page, many());
  await page.getByRole('button', { name: 'Áp phích', exact: true }).click();
  const sheet = page.getByRole('region', { name: 'Áp phích' });
  await expect(sheet).toBeVisible();
  await expect(page).toHaveURL(/\/imagine\?mau=ap-phich$/);
  const send = sheet.getByRole('button', { name: /^Tạo \d ảnh$/ });
  await expect(send).toBeDisabled();
  await sheet.getByLabel('Áp phích về điều gì').fill('Đêm nhạc bên bờ biển');
  await sheet.getByLabel(/Chữ trên ảnh/).fill('Mơ');
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: 'Áp phích', exact: true }).click();
  await expect(sheet.getByLabel('Áp phích về điều gì')).toHaveValue('Đêm nhạc bên bờ biển');
  await sheet.getByRole('button', { name: 'Tranh vẽ' }).click();
  await sheet.getByRole('button', { name: '2 ảnh', exact: true }).click();
  await noPageOverflow(page);
  await page.waitForTimeout(250);
  await page.screenshot({ path: testInfo.outputPath('sheet.png') });
  expect(posts).toHaveLength(0);
  await send.click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/imagine$/);
  await expect(page.getByText('Đang tạo 2 ảnh…')).toBeInViewport();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ aspect_ratio: '2:3', n: 2, style: 'painting' });
  expect(posts[0].prompt).toContain('viết đúng từng chữ và dấu: “Mơ”');
});

test('mẫu cần ảnh: chọn ảnh đã tạo rồi mới gửi được, Escape đóng phiếu', async ({ page }) => {
  const { posts } = await setup(page, many());
  await page.getByRole('button', { name: 'Đổi phong cách', exact: true }).click();
  const sheet = page.getByRole('region', { name: 'Đổi phong cách' });
  await expect(sheet.getByText('Thêm ảnh của bạn để dùng mẫu này.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Thêm ảnh', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Dùng ảnh đã tạo 2' }).click();
  await expect(sheet.getByRole('img', { name: 'Ảnh bạn đã chọn' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.goto('/imagine?mau=doi-phong-cach');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Quay lại Tạo ảnh' }).click();
  await expect(page).toHaveURL(/\/imagine$/);
  // Mẫu có ô ảnh tùy chọn đứng trước: câu nhắc gọi đúng tên ô bắt buộc.
  await page.goto('/imagine?mau=thiep-chuc');
  await expect(page.getByText('Điền ô “Thiệp vẽ gì” để bắt đầu.')).toBeVisible();
  expect(posts).toHaveLength(0);
});

test('khung xem có Dùng lại mô tả, Tạo thêm và Xóa ảnh', async ({ page }, testInfo) => {
  const { posts, removed } = await setup(page, many());
  const open = async (name: string) => {
    await page.getByRole('button', { name: `Xem ảnh 1: ${name}`, exact: true }).click();
    if (testInfo.project.name === 'mobile') await page.getByRole('button', { name: 'Tùy chọn ảnh', exact: true }).click();
  };
  const first = 'Bức ảnh số 0, ánh sáng dịu';
  await open(first);
  await expect(page.getByRole('button', { name: 'Tạo thêm', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('viewer.png') });
  await page.getByRole('button', { name: 'Dùng lại mô tả', exact: true }).click();
  await expect(page.getByLabel('Bức ảnh bạn muốn tạo')).toHaveValue(first);
  await expect(page.getByLabel('Bức ảnh bạn muốn tạo')).toBeFocused();
  await open(first);
  await page.getByRole('button', { name: 'Xóa ảnh', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Xóa ảnh này?' });
  await confirm.getByRole('button', { name: 'Xóa ảnh', exact: true }).click();
  await expect(page.locator('.feed-tiles > li')).toHaveCount(17);
  await expect(page).toHaveURL(/\/imagine$/);
  expect(removed).toEqual(['/api/imagine/images/anh0']);
  expect(posts).toHaveLength(0);
});

test('chưa có ảnh: các mẫu trải thành lưới, không có mục Ảnh của bạn', async ({ page }, testInfo) => {
  await setup(page, []);
  await expect(page.locator('.studio-templates.wall .studio-template')).toHaveCount(9);
  await expect(page.getByRole('heading', { name: 'Ảnh của bạn' })).toHaveCount(0);
  await noPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('empty.png') });
});
