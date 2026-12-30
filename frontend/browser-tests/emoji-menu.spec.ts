import { test, expect, type Page } from '@playwright/test';
import { mockPeto, openChat, noPageOverflow } from './fixtures';

// Bảng gợi ý emoji trong ô nhắn (31/12/2026, theo claude.ai): phím thật của trình duyệt, bộ gõ tiếng Việt, vị trí.
const box = (page: Page) => page.getByLabel('Nhắn cho Peto', { exact: true });
const menu = (page: Page) => page.getByRole('listbox', { name: 'Emoji' });

test('gõ :so mở bảng ngay trên ô nhắn, Enter chèn chứ không gửi, Ctrl+Z lùi lại được', async ({ page }, testInfo) => {
  const state = await mockPeto(page);
  await openChat(page);
  await box(page).click();
  await page.keyboard.type('Mệt quá :s');
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.type('o');
  await expect(menu(page).getByRole('option')).toHaveCount(8);
  await expect(menu(page).getByRole('option', { selected: true })).toHaveText('😭:sob:');
  await page.waitForTimeout(250);
  const list = (await menu(page).boundingBox())!, composer = (await page.locator('.composer').boundingBox())!;
  expect(list.y + list.height).toBeLessThanOrEqual(composer.y);
  expect(composer.y - (list.y + list.height)).toBeLessThan(14);
  expect(list.x).toBeGreaterThan(composer.x + 40);
  expect(list.x + list.width).toBeLessThanOrEqual(composer.x + composer.width + 1);
  expect(list.y).toBeGreaterThan(0);
  await noPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('emoji.png') });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(box(page)).toHaveValue('Mệt quá ⚽');
  await expect(menu(page)).toHaveCount(0);
  await expect(box(page)).toBeFocused();
  await page.keyboard.type('!');
  await expect(box(page)).toHaveValue('Mệt quá ⚽!');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(box(page)).toHaveValue(/^Mệt quá :so?$/);
  expect(state.posts).toBe(0);
});

test('bấm chọn, gõ đủ mã, Esc, và mã liền chữ', async ({ page }) => {
  await mockPeto(page);
  await openChat(page);
  await box(page).click();
  await page.keyboard.type(':la');
  await menu(page).getByRole('option').nth(1).click();
  await expect(box(page)).toHaveValue('🐞');
  await expect(box(page)).toBeFocused();
  await page.keyboard.type(' :sob:');
  await expect(box(page)).toHaveValue('🐞 😭');
  await page.keyboard.type(' họp 10:30 abc:so');
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.type(' :la');
  await expect(menu(page)).toBeVisible();
  // Con trỏ rời khỏi mã thì đóng.
  await page.keyboard.press('Home');
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press('End');
  await page.keyboard.type('d');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.type('d');
  await expect(menu(page)).toHaveCount(0);
});

test('ô sửa tin nhắn: bảng mở xuống khi sát mép trên, Esc chỉ đóng bảng', async ({ page }) => {
  await mockPeto(page);
  await openChat(page);
  await page.locator('.messages').evaluate(node => node.scrollTo(0, 0));
  await page.locator('.bubble.user').first().hover();
  await page.getByRole('button', { name: 'Sửa tin nhắn', exact: true }).first().click();
  const edit = page.getByRole('textbox', { name: 'Sửa tin nhắn', exact: true });
  // Mã rơi xuống đầu dòng hai: bảng canh theo nó, không theo cuối dòng một.
  await edit.fill('');
  await page.keyboard.type(`${'chữ '.repeat(3)}\n:heart_`);
  await expect(menu(page)).toBeVisible();
  await page.waitForTimeout(250);
  const list = (await menu(page).boundingBox())!, area = (await edit.boundingBox())!;
  expect(list.y >= area.y + area.height || list.y + list.height <= area.y).toBe(true);
  expect(Math.abs(list.x - area.x)).toBeLessThan(24);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(edit).toBeVisible();
  await page.keyboard.type(' :fire');
  await page.keyboard.press('Enter');
  await expect(edit).toHaveValue(/:heart_ 🔥$/);
  await page.keyboard.press('Escape');
  await expect(edit).toHaveCount(0);
});

test('bộ gõ tiếng Việt: Telex kiểu UniKey và bộ gõ có gạch chân', async ({ page }) => {
  await mockPeto(page);
  await openChat(page);
  await box(page).click();
  // UniKey: gõ "r" thì xóa "a" rồi viết lại "ẻa". Bảng không được chớp tắt giữa hai bước.
  await page.keyboard.type(':hea');
  await expect(menu(page)).toBeVisible();
  await page.evaluate(() => {
    (window as never as { gone: number }).gone = 0;
    new MutationObserver(list => { for (const item of list) for (const node of item.removedNodes) if ((node as Element).getAttribute?.('role') === 'listbox') (window as never as { gone: number }).gone++; })
      .observe(document.querySelector('.composer')!, { childList: true, subtree: true });
  });
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.insertText('ẻa');
  await page.keyboard.type('t');
  await expect(box(page)).toHaveValue(':hẻat');
  await expect(menu(page).getByRole('option', { selected: true })).toHaveText('❤️:heart:');
  expect(await page.evaluate(() => (window as never as { gone: number }).gone)).toBe(0);
  await page.keyboard.press('Tab');
  await expect(box(page)).toHaveValue('❤️');
  // Bộ gõ của Windows, macOS, Android: chữ còn gạch chân lúc bảng hiện.
  await page.keyboard.type(' ');
  const cdp = await page.context().newCDPSession(page);
  for (const text of [':', ':f', ':fi', ':fỉ', ':fỉe']) await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  await expect(menu(page)).toBeVisible();
  await menu(page).getByRole('option').filter({ hasText: /:fire:$/ }).click();
  await expect(box(page)).toHaveValue('❤️ 🔥');
  await cdp.detach();
});
