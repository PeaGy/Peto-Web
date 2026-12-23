import { expect, test, type Page } from '@playwright/test';
import { mockPeto, noPageOverflow, openChat } from './fixtures';

// Trang soạn (23/12/2026): gõ thẳng lên tài liệu trong khung bên phải, tự lưu. Con trỏ, vùng chọn và đo chữ chỉ có thật trong trình duyệt.
const first = `# Báo cáo thư viện

Mở đầu của bài với **chữ đậm** và công thức $C = p \\cdot t$.

## Bảng giá

| Dịch vụ | Đơn giá |
|---|---:|
| Mượn sách | 500 |

$$T = \\sum_{i=1}^{n} p_i$$

* gạch một
* gạch hai
`;
interface Saved { title: string; content: string; base_version?: number; conversation_id?: string | null }
/** Máy chủ giả nhớ các phiên bản, từ chối bản cũ hơn như máy chủ thật. */
async function prepare(page: Page) {
  const versions = [{ title: 'Báo cáo thư viện', content: first, hand: 0 }], sent: Saved[] = [];
  let revision = 0;
  const item = (version = versions.length) => ({ id: 'D1', conversation_id: 'A', version, created_at: 1, format: null, pages: null, style: 'report', revision, ...versions[version - 1],
    versions: versions.map((entry, index) => ({ version: index + 1, title: entry.title, created_at: 1, hand: entry.hand })).reverse() });
  await mockPeto(page);
  await page.route('**/api/documents**', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname.endsWith('/images')) return route.fulfill({ json: { images: [] } });
    if (url.pathname.endsWith('/page')) {
      const body = request.postDataJSON() as Saved; sent.push(body);
      if (body.base_version !== versions.length) return route.fulfill({ status: 409, json: { detail: 'Tài liệu vừa có bản mới.' } });
      const next = { title: body.title, content: body.content, hand: 1 };
      if (versions[versions.length - 1].hand) versions[versions.length - 1] = next; else versions.push(next);
      revision += 1;
      return route.fulfill({ json: item() });
    }
    if (url.pathname.endsWith('/pages') && request.method() === 'POST') {
      const body = request.postDataJSON() as Saved; sent.push(body);
      versions.splice(0, versions.length, { title: body.title, content: body.content, hand: 1 });
      return route.fulfill({ json: { ...item(), conversation_id: 'B' } });
    }
    if (url.pathname.endsWith('/D1')) return route.fulfill({ json: item(Number(url.searchParams.get('version')) || undefined) });
    return route.fulfill({ json: { documents: [item()] } });
  });
  return { versions, sent };
}
const panel = (page: Page) => page.locator('.right-panel');
const body = (page: Page) => page.getByRole('textbox', { name: 'Nội dung tài liệu' });
async function openDocument(page: Page) {
  const server = await prepare(page);
  await openChat(page);
  await page.getByRole('button', { name: 'Mở khung bên phải', exact: true }).click();
  await panel(page).getByRole('button', { name: 'Mở Báo cáo thư viện.docx' }).click();
  await expect(body(page)).toBeVisible();
  return server;
}
const saved = (page: Page) => expect(page.locator('.page-status')).toHaveText('Đã lưu');

test('gõ, định dạng, menu / và danh sách tự lưu; phần không đụng tới giữ nguyên từng chữ', async ({ page, isMobile }, info) => {
  const { versions } = await openDocument(page);
  await body(page).getByText('Mở đầu của bài').click({ position: { x: 20, y: 8 } }); // bấm giữa dòng thì trúng công thức
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); // ra khỏi danh sách
  await page.keyboard.type('Kết **luận** ngắn. ');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/de muc 1');
  await expect(page.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Đề mục mới');
  await page.keyboard.press('Enter');
  await page.keyboard.type('1. việc một');
  await expect.poll(() => versions.at(-1)!.content).toContain('1. việc một');
  await saved(page);
  expect(versions).toHaveLength(2);
  expect(versions[0].content).toBe(first);
  expect(versions[1].content.slice(0, first.trimEnd().length)).toBe(first.trimEnd()); // cả "* gạch", bảng và công thức còn y như Peto viết
  expect(versions[1].content.slice(first.trimEnd().length).trim()).toBe('Kết **luận** ngắn.\n\n## Đề mục mới\n\n1. việc một');
  await page.screenshot({ path: info.outputPath('typed.png') });
  await noPageOverflow(page);
  if (isMobile) await expect(page.getByRole('toolbar', { name: 'Công cụ soạn thảo' }).getByRole('button', { name: 'Đậm' })).toBeVisible();
});

test('bôi đen hiện thanh định dạng, tạo liên kết; phím tắt và hoàn tác', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Màn cảm ứng: các nút định dạng nằm trên thanh dưới.');
  const { versions } = await openDocument(page);
  await body(page).getByText('gạch hai').dblclick({ position: { x: 8, y: 8 } });
  const bubble = page.getByRole('toolbar', { name: 'Định dạng chữ đang chọn' });
  await expect(bubble).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Control+b');
  await expect(bubble.getByRole('button', { name: 'Đậm' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+z');
  await expect(bubble.getByRole('button', { name: 'Đậm' })).toHaveAttribute('aria-pressed', 'false');
  await bubble.getByRole('button', { name: 'Liên kết' }).click();
  await page.keyboard.type('peto.vn'); await page.keyboard.press('Enter');
  await expect(body(page).getByRole('link', { name: 'gạch' })).toHaveAttribute('href', 'https://peto.vn');
  await expect.poll(() => versions.at(-1)!.content).toContain('[gạch](https://peto.vn) hai');
});

test('bảng thêm hàng và gõ vào ô, công thức sửa trong hộp', async ({ page }, info) => {
  const { versions } = await openDocument(page);
  await body(page).getByText('Mượn sách').click();
  await page.getByRole('button', { name: 'Sửa bảng' }).click();
  await expect(page.getByRole('menu', { name: 'Bảng' })).toBeInViewport({ ratio: 1 });
  await page.getByRole('menuitem', { name: 'Thêm hàng dưới' }).click();
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
  await page.keyboard.type('Trả sách');
  await page.locator('.page-math.block').click();
  const box = page.getByRole('textbox', { name: 'Công thức LaTeX' });
  await expect(box).toHaveValue('T = \\sum_{i=1}^{n} p_i');
  await box.fill('T = a + b');
  await page.screenshot({ path: info.outputPath('math.png') });
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await expect(page.locator('.page-math.block .katex')).toBeVisible();
  await expect.poll(() => versions.at(-1)!.content).toMatch(/\| Trả sách \| +\|/);
  expect(versions.at(-1)!.content).toContain('$$T = a + b$$');
});

test('trang trống khi chưa có hội thoại: lưu xong thì chuyển sang hội thoại mới, chữ ở ô nhắn và trang đang gõ còn nguyên', async ({ page, isMobile }, info) => {
  const { sent } = await prepare(page);
  await page.goto('/');
  const box = page.getByRole('textbox', { name: 'Nhắn cho Peto', exact: true });
  await box.fill('câu đang gõ dở');
  await page.getByRole('button', { name: 'Mở khung bên phải', exact: true }).click();
  await panel(page).getByRole('button', { name: /Tài liệu/ }).click();
  await expect(page.getByRole('textbox', { name: 'Tên tài liệu' })).toBeFocused();
  await page.screenshot({ path: info.outputPath('blank.png') });
  await page.keyboard.type('Kế hoạch'); await page.keyboard.press('Enter');
  await page.keyboard.type('Việc đầu tiên');
  await expect(page).toHaveURL(/\/chat\/B$/);
  await expect(body(page)).toBeFocused();
  expect(sent[0]).toMatchObject({ title: 'Kế hoạch', conversation_id: null });
  await page.keyboard.type(' đã xong');
  await expect.poll(() => sent.at(-1)!.content).toContain('Việc đầu tiên đã xong');
  if (isMobile) await panel(page).getByRole('button', { name: 'Đóng khung bên phải' }).click();
  await expect(box).toHaveValue('câu đang gõ dở');
});

test('hội thoại chỉ có trang tự viết: mở lại là thấy trang; hội thoại có tin nhắn thì khung vẫn đóng', async ({ page }) => {
  await prepare(page);
  await page.route('**/api/conversations/B/messages', route => route.fulfill({ json: { messages: [] } }));
  await page.goto('/chat/B');
  await expect(panel(page).getByRole('tab', { name: 'Báo cáo thư viện.docx' })).toBeVisible();
  await expect(panel(page)).toBeFocused(); // khung tự mở thì không tô viền thẻ nào
  await panel(page).getByRole('button', { name: 'Đóng khung bên phải' }).click();
  await expect(panel(page)).toBeHidden();
  await page.goto('/chat/A');
  await expect(page.locator('.katex').first()).toBeVisible();
  await page.waitForTimeout(500);
  await expect(panel(page)).toBeHidden();
});

test('bản mới ở nơi khác: dừng lưu và hỏi; menu của thẻ và hộp trang bìa vừa màn hình', async ({ page }, info) => {
  const { versions } = await openDocument(page);
  versions.push({ title: 'Báo cáo thư viện', content: '# Báo cáo thư viện\n\nBản ở máy khác.\n', hand: 0 });
  await body(page).getByText('Mở đầu của bài').click(); await page.keyboard.type('Của mình ');
  await expect(page.getByRole('alert')).toContainText('Phần bạn đang viết vẫn ở đây');
  await page.screenshot({ path: info.outputPath('conflict.png') });
  await noPageOverflow(page);
  await page.getByRole('button', { name: 'Bỏ phần của mình, xem bản mới' }).click();
  await expect(body(page)).toContainText('Bản ở máy khác.');
  expect(versions).toHaveLength(2);
  await panel(page).getByRole('button', { name: /^Tùy chọn của/ }).click();
  await expect(page.getByRole('menu', { name: 'Tùy chọn tài liệu' })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeVisible();
  await page.getByRole('button', { name: 'Chèn', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Trang bìa' }).click();
  const cover = page.getByRole('dialog', { name: 'Trang bìa' });
  await expect(cover).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('cover.png') });
  await cover.getByRole('textbox', { name: 'Trường', exact: true }).fill('Đại học Thử');
  await cover.getByRole('button', { name: 'Xong' }).click();
  await expect.poll(() => versions.at(-1)!.content).toContain('trường: Đại học Thử');
});

test('chọn ảnh của cuộc trò chuyện để chèn vào trang', async ({ page }, info) => {
  const { versions } = await prepare(page);
  await page.route('**/api/documents/images**', route => route.fulfill({ json: { images: [{ number: 1, id: 'f1', filename: 'so-do.png' }, { number: 2, id: 'f2', filename: 'giao-dien.png' }] } }));
  await page.route('**/api/attachments/f*', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#58c"/></svg>' }));
  await openChat(page);
  await page.getByRole('button', { name: 'Mở khung bên phải', exact: true }).click();
  await panel(page).getByRole('button', { name: 'Mở Báo cáo thư viện.docx' }).click();
  await body(page).getByText('Mở đầu của bài').click({ position: { x: 20, y: 8 } });
  await page.getByRole('button', { name: 'Ảnh', exact: true }).click();
  const box = page.getByRole('dialog', { name: 'Sửa ảnh' });
  await box.getByRole('button', { name: 'Dùng ảnh 2: giao-dien.png' }).click();
  await box.getByRole('textbox', { name: 'Chú thích ảnh' }).fill('Màn hình chính');
  await expect(box).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('picture.png') });
  await box.getByRole('button', { name: 'Xong' }).click();
  await expect(box).toHaveCount(0);
  await expect(page.locator('.page-figure img')).toBeVisible();
  await expect.poll(() => versions.at(-1)!.content).toContain('![Màn hình chính](anh-2)');
});
