import { expect, test, type Page } from '@playwright/test';
import { chatMessages, closeSources, mockPeto, openSidebar, title } from './fixtures';

// Đợt chỉnh chuyển động 4/12/2026: ngăn kéo thanh bên trên điện thoại, menu ⋯ của hội thoại, hộp Đổi tên, bảng Nguồn,
// dòng báo lỗi trên ô nhắn; thêm menu +, chọn dự án và menu ⋯ dưới câu trả lời (chủ web báo sót sau lần deploy đầu). Ghi
// lại mọi chuyển tiếp và hoạt ảnh bắt đầu, rồi so với chế độ Chuyển động: Mượt có trượt hay phóng, Giảm chỉ còn hiện dần.
const WATCHED = ['sidebar-backdrop', 'sidebar', 'conversation-menu-popup', 'text-edit-dialog', 'sources-panel', 'right-panel', 'chat-error',
  'composer-options', 'composer-sheet', 'response-more-menu'];

async function record(page: Page) {
  await page.addInitScript(watched => {
    const seen: string[] = [];
    Object.assign(window, { motionSeen: seen });
    const name = (target: EventTarget | null) => target instanceof Element ? watched.find(cls => target.classList.contains(cls)) : undefined;
    document.addEventListener('transitionrun', event => {
      const cls = name(event.target);
      if (cls) seen.push(`${cls}${event.pseudoElement} ${event.propertyName}`);
    }, true);
    document.addEventListener('animationstart', event => {
      const cls = name(event.target);
      if (cls) seen.push(`${cls}${event.pseudoElement} @${event.animationName}`);
    }, true);
  }, WATCHED);
  const take = () => page.evaluate(() => (window as unknown as { motionSeen: string[] }).motionSeen.splice(0));
  return {
    take,
    /** Chờ tới khi đã thấy đủ các mục (sự kiện có thể tới sau một khung hình), trả về mọi thứ đã thấy. */
    async saw(expected: string[]) {
      const all: string[] = [];
      await expect.poll(async () => { all.push(...await take()); return all; }).toEqual(expect.arrayContaining(expected));
      return all;
    },
  };
}

for (const motion of ['full', 'reduced'] as const) {
  test(`chuyển động thanh bên, các menu, hộp thoại, bảng Nguồn và dòng báo lỗi theo chế độ ${motion}`, async ({ page, isMobile }, testInfo) => {
    await mockPeto(page);
    await page.emulateMedia({ reducedMotion: motion === 'full' ? 'no-preference' : 'reduce' });
    const seen = await record(page);
    const sources = [{ url: 'https://example.com/nguon', title: 'Nguồn thử', kind: 'citation', citation_ids: ['web:1'] }];
    await page.route('**/api/conversations/A/messages', route => route.fulfill({ json: { messages: [
      ...chatMessages, { id: 3, role: 'user', content: 'Hỏi có nguồn' },
      { id: 4, role: 'assistant', content: 'Trả lời có nguồn. [web:1]', sources, status: 'complete' },
    ] } }));
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-motion', motion);
    await expect(page.getByLabel('Nhắn cho Peto', { exact: true })).toBeVisible();
    await seen.take();
    const fade = motion === 'full' ? '' : 'fade';
    const moved = motion === 'full' ? 'transform' : 'opacity';

    // Menu + và chọn dự án trong ô nhắn của chat mới: máy tính là menu nổi phóng từ góc nút; điện thoại là bảng trồi lên.
    for (const [name, cls] of [['Thêm ảnh và tùy chọn', 'composer-options'], [/^Chọn dự án:/, 'composer-sheet']] as const) {
      const trigger = page.getByRole('button', { name });
      await trigger.click();
      const target = isMobile ? 'composer-sheet' : cls;
      const opened = await seen.saw([`${target} ${moved}`]);
      if (motion === 'reduced') expect(opened).not.toContain(`${target} transform`);
      await page.keyboard.press('Escape');
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await page.waitForTimeout(250);
      await seen.take();
    }

    if (isMobile) {
      // Ngăn kéo: mở trượt vào (hoặc chỉ hiện dần), nền tối hiện dần; đóng thì trượt ra rồi mới ẩn.
      await page.getByRole('button', { name: 'Mở danh sách hội thoại', exact: true }).tap();
      if (motion === 'full') {
        await page.waitForTimeout(90);
        await page.screenshot({ path: testInfo.outputPath('drawer-opening.png') });
      }
      await expect(page.locator('.sidebar')).toBeVisible();
      await seen.saw([`sidebar ${moved}`, 'sidebar-backdrop opacity']);
      await page.getByRole('button', { name: 'Đóng danh sách hội thoại' }).click({ position: { x: page.viewportSize()!.width - 12, y: 200 } });
      await expect(page.locator('.sidebar')).toBeHidden();
      await expect(page.locator('.sidebar-backdrop')).toBeHidden();
      const closing = await seen.saw(['sidebar-backdrop opacity', `sidebar ${moved}`]);
      if (motion === 'reduced') expect(closing).not.toContain('sidebar transform');
      // Đóng xong thì nút nền không còn bấm hay tab tới được.
      await expect(page.getByRole('button', { name: 'Đóng danh sách hội thoại' })).toHaveCount(0);
    }

    // Menu ⋯ của hội thoại mọc ra từ nút; hộp Đổi tên phóng nhẹ như hộp Cài đặt.
    await openSidebar(page);
    const row = page.locator('.conv').filter({ has: page.getByRole('button', { name: title, exact: true }) });
    await row.hover();
    await page.getByRole('button', { name: `Tùy chọn ${title}`, exact: true }).click();
    await expect(page.locator('.conversation-menu-popup')).toBeVisible();
    await page.getByRole('button', { name: 'Đổi tên', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Đổi tên hội thoại' })).toBeVisible();
    await seen.saw([`conversation-menu-popup @popup-menu-${fade || 'down'}`, `text-edit-dialog @dialog-${fade || 'in'}`,
      'text-edit-dialog::backdrop @dialog-fade']);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Đổi tên hội thoại' })).toBeHidden();

    // Nguồn: máy tính là thẻ trong khung bên phải trượt từ mép phải, điện thoại là bảng trồi lên.
    await page.getByRole('button', { name: title, exact: true }).click();
    await page.getByRole('button', { name: 'Mở 1 nguồn tham khảo' }).click();
    await expect(page.locator('.sources-panel')).toBeVisible();
    await seen.saw([isMobile ? `sources-panel @sources-panel-${fade || 'up'}` : `right-panel @${fade ? 'panel-fade' : 'right-panel-in'}`]);
    await closeSources(page);
    if (!isMobile) await seen.saw([`right-panel @${fade ? 'panel-fade-out' : 'right-panel-out'}`]);
    await expect(page.locator('.sources-panel')).toHaveCount(0);

    // Menu ⋯ dưới câu trả lời.
    await page.locator('article.bubble.assistant').last().getByRole('button', { name: 'Thêm thao tác' }).click();
    await expect(page.getByRole('menu', { name: 'Thao tác câu trả lời' })).toBeVisible();
    await seen.saw([`response-more-menu @response-menu-${fade || 'in'}`]);
    await page.keyboard.press('Escape');

    // Dòng báo lỗi trên ô nhắn hiện dần (và nhích lên khi Mượt).
    await page.route('**/api/chat', route => route.fulfill({ status: 503, json: { detail: 'Peto đang bảo trì thử.' } }));
    await page.getByLabel('Nhắn cho Peto', { exact: true }).fill('Thử lỗi');
    await page.getByRole('button', { name: 'Gửi', exact: true }).click();
    await expect(page.locator('.chat-error')).toBeVisible();
    await seen.saw([`chat-error @dock-notice-${fade || 'in'}`]);
  });
}
