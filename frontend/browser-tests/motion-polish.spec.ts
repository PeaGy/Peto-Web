import { expect, test, type Page } from '@playwright/test';
import { chatMessages, mockPeto, openSidebar, title } from './fixtures';

// Đợt chỉnh chuyển động 4/12/2026: ngăn kéo thanh bên trên điện thoại, menu ⋯ của hội thoại, hộp Đổi tên, bảng Nguồn và
// dòng báo lỗi trên ô nhắn. Ghi lại mọi chuyển tiếp và hoạt ảnh bắt đầu, rồi so với chế độ Chuyển động: Mượt có trượt,
// Giảm chỉ còn hiện dần.
const WATCHED = ['sidebar-backdrop', 'sidebar', 'conversation-menu-popup', 'text-edit-dialog', 'sources-panel', 'chat-error'];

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
  return {
    take: () => page.evaluate(() => (window as unknown as { motionSeen: string[] }).motionSeen.splice(0)),
  };
}

for (const motion of ['full', 'reduced'] as const) {
  test(`chuyển động thanh bên, menu ⋯, hộp thoại, bảng Nguồn và dòng báo lỗi theo chế độ ${motion}`, async ({ page, isMobile }, testInfo) => {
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

    if (isMobile) {
      // Ngăn kéo: mở trượt vào (hoặc chỉ hiện dần), nền tối hiện dần; đóng thì trượt ra rồi mới ẩn.
      await page.getByRole('button', { name: 'Mở danh sách hội thoại', exact: true }).tap();
      if (motion === 'full') {
        await page.waitForTimeout(90);
        await page.screenshot({ path: testInfo.outputPath('drawer-opening.png') });
      }
      await expect(page.locator('.sidebar')).toBeVisible();
      const opening: string[] = [];
      await expect.poll(async () => { opening.push(...await seen.take()); return opening; }).toEqual(expect.arrayContaining(
        motion === 'full' ? ['sidebar transform', 'sidebar-backdrop opacity'] : ['sidebar opacity', 'sidebar-backdrop opacity']));
      await page.getByRole('button', { name: 'Đóng danh sách hội thoại' }).click({ position: { x: page.viewportSize()!.width - 12, y: 200 } });
      await expect(page.locator('.sidebar')).toBeHidden();
      await expect(page.locator('.sidebar-backdrop')).toBeHidden();
      const closing = await seen.take();
      expect(closing).toContain('sidebar-backdrop opacity');
      expect(closing).toContain(motion === 'full' ? 'sidebar transform' : 'sidebar opacity');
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
    const fade = motion === 'full' ? '' : 'fade';
    expect(await seen.take()).toEqual(expect.arrayContaining([
      `conversation-menu-popup @popup-menu-${fade || 'down'}`,
      `text-edit-dialog @dialog-${fade || 'in'}`,
      'text-edit-dialog::backdrop @dialog-fade',
    ]));
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Đổi tên hội thoại' })).toBeHidden();

    // Bảng Nguồn: máy tính trượt từ phải, điện thoại trồi lên.
    await page.getByRole('button', { name: title, exact: true }).click();
    await page.getByRole('button', { name: 'Mở 1 nguồn tham khảo' }).click();
    await expect(page.locator('.sources-panel')).toBeVisible();
    expect(await seen.take()).toContain(`sources-panel @sources-panel-${fade || (isMobile ? 'up' : 'in')}`);
    await page.getByRole('button', { name: 'Đóng bảng nguồn' }).click();

    // Dòng báo lỗi trên ô nhắn hiện dần (và nhích lên khi Mượt).
    await page.route('**/api/chat', route => route.fulfill({ status: 503, json: { detail: 'Peto đang bảo trì thử.' } }));
    await page.getByLabel('Nhắn cho Peto', { exact: true }).fill('Thử lỗi');
    await page.getByRole('button', { name: 'Gửi', exact: true }).click();
    await expect(page.locator('.chat-error')).toBeVisible();
    expect(await seen.take()).toContain(`chat-error @dock-notice-${fade || 'in'}`);
  });
}

