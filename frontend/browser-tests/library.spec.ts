import { test, expect, type Page } from '@playwright/test';
import { mockPeto, openSidebar, noPageOverflow } from './fixtures';

const COLORS = [['#355c7d', '#c06c84'], ['#0f2027', '#2c7744'], ['#f7971e', '#a44200'], ['#4568dc', '#b06ab3'], ['#134e5e', '#71b280'], ['#c33764', '#1d2671']];
const picture = (index: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="${index % 2 ? 480 : 320}"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${COLORS[index][0]}"/><stop offset="1" stop-color="${COLORS[index][1]}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`;
const paper = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="480"><rect width="100%" height="100%" fill="#fff"/><rect x="60" y="50" width="240" height="18" fill="#333"/>${Array.from({ length: 14 }, (_, i) => `<rect x="50" y="${100 + i * 22}" width="${i % 4 === 3 ? 170 : 260}" height="8" fill="#bbb"/>`).join('')}</svg>`;

async function libraryFixture(page: Page) {
  await mockPeto(page);
  // Giờ cố định: nhóm theo ngày và ảnh chụp không đổi theo lúc chạy bộ kiểm.
  const noon = new Date(2026, 11, 25, 14).getTime(), now = noon / 1000, day = 86_400;
  await page.clock.setFixedTime(noon);
  const chats = [['A', 'Lịch ôn thi cuối kỳ', 0.01, 'document'], ['C', 'Đổi file Excel sang biểu đồ', 0.1, null], ['D', 'So sánh máy lọc không khí dưới 5 triệu', 1, null],
    ['E', 'Kế hoạch đi Đà Lạt 3 ngày', 4, 'image'], ['F', 'Bài thuyết trình về năng lượng gió', 20, 'document'], ['G', 'Món ăn tối cho 4 người', 40, null]] as const;
  const conversations = chats.map(([id, title, ago, media]) => ({ id, title, media, created_at: 1, updated_at: now - ago * day, message_count: 2, title_state: 'generated' }));
  const document = (id: string, title: string, ago: number, extra: object) => ({ kind: 'document', id, title, at: now - ago * day, conversation_id: 'A', place: 'Lịch ôn thi cuối kỳ',
    version: 1, format: null, style: 'report', preview: false, excerpt: '', ...extra });
  const documents = [document('D1', 'Lịch ôn thi cuối kỳ', 0.02, { format: 'docx', preview: true }), document('D2', 'Ghi chú cuộc họp', 1, { excerpt: 'Người dự: Lan, Minh, Hà\nViệc cần làm trước thứ Sáu\nGửi bản nháp cho cả nhóm rồi hẹn giờ gặp lại' }),
    document('D3', 'Chi tiêu tháng 11', 3, { format: 'xlsx', style: 'sheet' }), document('D4', 'Năng lượng gió', 20, { format: 'pptx', preview: true }),
    { kind: 'file', id: 'F1', title: 'de-cuong-lich-su.pdf', at: now - 21 * day, conversation_id: 'A', place: 'Lịch ôn thi cuối kỳ', message_id: 1 }];
  const images = COLORS.map((_, index) => ({ kind: index % 2 ? 'imagine' : 'image', id: `anh${index}`, title: index % 2 ? 'Mèo đội mũ Giáng sinh' : 'bang-diem.png', at: now - index * day,
    conversation_id: index % 2 ? null : 'A', place: index % 2 ? '' : 'Lịch ôn thi cuối kỳ', message_id: 1 }));
  const state = { conversations, archived: [{ ...conversations[5], id: 'Z', title: 'Công thức bánh flan cũ', archived: true }], patched: null as unknown };
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), query = url.searchParams.get('q') ?? '';
    const svg = (body: string) => route.fulfill({ contentType: 'image/svg+xml', body });
    const match = <T extends { title: string }>(items: T[]) => items.filter(item => item.title.toLowerCase().includes(query.toLowerCase()));
    if (url.pathname === '/api/conversations') return route.fulfill({ json: { has_more: false, conversations: match(url.searchParams.get('archived') ? state.archived : state.conversations) } });
    if (url.pathname === '/api/conversations/Z' && route.request().method() === 'PATCH') { state.patched = route.request().postDataJSON(); state.archived = []; return route.fulfill({ json: { updated: true } }); }
    if (url.pathname === '/api/library') {
      const tab = url.searchParams.get('tab');
      const all = tab === 'documents' ? documents : tab === 'images' ? images
        : [...conversations.map(item => ({ kind: 'chat', id: item.id, title: item.title, at: item.updated_at, conversation_id: item.id, place: '' })), ...documents, ...images].sort((a, b) => b.at - a.at);
      return route.fulfill({ json: { items: match(all as { title: string }[]), has_more: false } });
    }
    if (url.pathname.startsWith('/api/library/thumbs/document/')) return svg(paper);
    const image = url.pathname.match(/anh(\d)$/);
    if (image) return svg(picture(Number(image[1])));
    if (url.pathname === '/api/documents/D2') return route.fulfill({ json: { ...documents[1], created_at: now, updated_at: now, content: 'Nội dung ghi chú đầy đủ', revision: 0, hand: 1, versions: [{ version: 1, title: 'Ghi chú cuộc họp', created_at: now }] } });
    if (url.pathname === '/api/documents/D2/suggestions') return route.fulfill({ json: { suggestions: [] } });
    if (url.pathname === '/api/documents') return route.fulfill({ json: { documents: [] } });
    return route.fallback();
  });
  return state;
}
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Loại mục' });

test('đi qua các thẻ, tìm, và mở một trang viết ở đúng cuộc trò chuyện', async ({ page }) => {
  await libraryFixture(page);
  await page.goto('/');
  await openSidebar(page);
  await page.locator('.app-nav').getByRole('button', { name: 'Thư viện', exact: true }).click();
  await expect(page).toHaveURL(/\/library$/);
  const library = page.getByRole('main', { name: 'Thư viện' });
  await expect(library.getByRole('region', { name: 'Hôm nay' }).getByRole('listitem')).toHaveCount(4);
  await noPageOverflow(page);
  await expect(page).toHaveScreenshot('library-recent.png');

  await tabs(page).getByRole('button', { name: 'Ảnh' }).click();
  await expect(library.locator('.lib-picture img')).toHaveCount(6);
  await noPageOverflow(page);
  await library.locator('.lib-picture').first().click();
  const viewer = page.getByRole('dialog', { name: 'Xem ảnh đính kèm' });
  await expect(viewer.getByRole('button', { name: 'Mở cuộc trò chuyện' })).toBeVisible();
  await expect(viewer.locator('.chat-image-stage.ready')).toBeVisible();
  // Thanh công cụ không tràn, kể cả trên điện thoại hẹp.
  const close = (await viewer.getByRole('button', { name: 'Đóng ảnh' }).boundingBox())!;
  expect(close.x + close.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);

  await tabs(page).getByRole('button', { name: 'Tài liệu' }).click();
  await expect(library.locator('.lib-card')).toHaveCount(5);
  await noPageOverflow(page);
  await expect(page).toHaveScreenshot('library-documents.png');
  await library.getByRole('searchbox').fill('ghi chú');
  await expect(library.locator('.lib-card')).toHaveCount(1);
  await expect(library.locator('mark')).toHaveText('Ghi chú');
  await library.locator('.lib-card').click();
  await expect(page).toHaveURL(/\/chat\/A$/);
  await expect(page.getByText('Nội dung ghi chú đầy đủ')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/library\/documents$/);
});

test('từ ảnh đang xem sang đúng cuộc trò chuyện', async ({ page }) => {
  await libraryFixture(page);
  await page.goto('/library/images');
  await page.locator('.lib-picture').first().click();
  const viewer = page.getByRole('dialog', { name: 'Xem ảnh đính kèm' });
  await expect(viewer.locator('.chat-image-stage.ready')).toBeVisible();
  await viewer.getByRole('button', { name: 'Mở cuộc trò chuyện' }).click();
  await expect(page).toHaveURL(/\/chat\/A$/);
  await expect(viewer).toHaveCount(0);
  await expect(page.getByText('Giúp tôi so sánh giá')).toBeVisible();
});

test('cuộc đã lưu trữ: lọc rồi khôi phục từ menu', async ({ page }) => {
  const state = await libraryFixture(page);
  await page.goto('/library/chats');
  const library = page.getByRole('main', { name: 'Thư viện' });
  await expect(library.getByRole('listitem')).toHaveCount(6);
  await library.getByRole('button', { name: 'Đang dùng' }).click();
  await page.getByRole('dialog', { name: 'Lọc cuộc trò chuyện' }).getByRole('button', { name: 'Đã lưu trữ' }).click();
  await expect(page).toHaveURL(/\/library\/archived$/);
  await library.getByRole('button', { name: 'Tùy chọn Công thức bánh flan cũ' }).click();
  await page.getByRole('dialog', { name: 'Tùy chọn hội thoại' }).getByRole('button', { name: 'Khôi phục' }).click();
  await expect(library.getByText('Chưa có cuộc trò chuyện nào được lưu trữ.')).toBeVisible();
  expect(state.patched).toEqual({ archived: false });
});

test('Trang mới từ thẻ Tài liệu mở trang trống trong một cuộc trò chuyện mới', async ({ page }) => {
  await libraryFixture(page);
  await page.goto('/chat/A');
  await openSidebar(page);
  await page.locator('.app-nav').getByRole('button', { name: 'Thư viện', exact: true }).click();
  await tabs(page).getByRole('button', { name: 'Tài liệu' }).click();
  await page.getByRole('main', { name: 'Thư viện' }).getByRole('button', { name: 'Trang mới' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('#right-panel').getByText('Chưa đặt tên').first()).toBeVisible();
});

test('đang kéo một cuộc để ghim thì không hiện thẻ tên của hàng bên dưới', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile');
  await libraryFixture(page);
  await page.goto('/');
  const row = page.locator('.conv').filter({ hasText: 'So sánh máy lọc' }), over = page.locator('.conv').filter({ hasText: 'Đổi file Excel' });
  await expect(row).toBeVisible();
  const from = (await row.boundingBox())!, to = (await over.boundingBox())!;
  await page.mouse.move(from.x + 60, from.y + 17);
  await page.mouse.down();
  await page.mouse.move(to.x + 70, to.y + 20, { steps: 8 });
  await page.mouse.move(to.x + 74, to.y + 18, { steps: 3 });
  await expect(page.locator('html.conversation-dragging')).toHaveCount(1);
  await page.waitForTimeout(700);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.mouse.up();
});
