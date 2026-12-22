import { expect, test, type Page } from '@playwright/test';
import { chatMessages, mockPeto, noPageOverflow, openChat, openSidebar, title } from './fixtures';

// Đính kèm "Gọn như Harness" (22/12/2026): hàng đính kèm trong ô nhắn, xem ảnh trước khi gửi, ảnh duy nhất giữ tỉ lệ trong
// tin đã gửi và phím ↑ gọi lại tin cũ. Ảnh thử được vẽ thật trong trình duyệt để có tỉ lệ thật.
const picker = '.chat input[type=file]';

async function picture(page: Page, name: string, width: number, height: number, color: string) {
  const data = await page.evaluate(([w, h, c]) => {
    const canvas = document.createElement('canvas'); canvas.width = w as number; canvas.height = h as number;
    const draw = canvas.getContext('2d')!; draw.fillStyle = c as string; draw.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').split(',')[1];
  }, [width, height, color]);
  return { name, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
}
const text = (name: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(`Nội dung ${name}`) });

test('hàng đính kèm luôn một hàng, cuộn tới tệp mới, xem ảnh trước khi gửi và hợp hai theme', async ({ page }, info) => {
  await mockPeto(page);
  await page.goto('/');
  const draft = page.getByLabel('Nhắn cho Peto', { exact: true });
  await expect(draft).toBeVisible();
  const [wide, tall] = [await picture(page, 'ngang.png', 960, 600, '#c9825b'), await picture(page, 'doc.png', 540, 1080, '#4f8fa5')];
  await page.locator(picker).setInputFiles([wide, tall]);
  const rail = page.getByRole('list', { name: 'Đính kèm của tin sắp gửi' });
  await expect(rail.getByRole('listitem')).toHaveCount(2);
  const one = (await page.locator('.composer').boundingBox())!.height;
  await draft.evaluate(node => {
    const data = new DataTransfer(); data.setData('text/plain', 'https://github.com/PeaGy/peto-harness');
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.locator(picker).setInputFiles(Array.from({ length: 6 }, (_, i) => text(`Báo cáo tháng ${i + 1}.txt`)));
  await expect(rail.getByRole('listitem')).toHaveCount(9);
  expect((await page.locator('.composer').boundingBox())!.height).toBe(one);
  await expect(page.getByRole('button', { name: 'Gỡ Báo cáo tháng 6.txt' })).toBeInViewport();
  const back = page.getByRole('button', { name: 'Xem đính kèm phía trước' });
  if (info.project.name === 'pc') {
    await expect(page.getByRole('button', { name: 'Xem đính kèm phía sau' })).toHaveCount(0);
    // Mũi tên tự ẩn khi cuộn tới đầu hàng, có thể đúng lúc sắp bấm: bấm hụt thì đo lại vị trí thay vì chờ nút đã ẩn.
    await expect(async () => {
      if (await rail.evaluate(node => node.scrollLeft) > 1) await back.click({ timeout: 1000 });
      expect(await rail.evaluate(node => node.scrollLeft)).toBeLessThanOrEqual(1);
    }).toPass({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Xem đính kèm phía sau' })).toBeVisible();
  } else {
    await expect(back).toBeHidden();
    await rail.evaluate(node => { node.scrollLeft = 0; });
  }
  await expect(page.getByText('PeaGy/peto-harness')).toBeInViewport();
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath('rail-dark.png') });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.screenshot({ path: info.outputPath('rail-light.png') });

  await page.getByRole('button', { name: 'Xem doc.png' }).click();
  const viewer = page.getByRole('dialog', { name: 'Xem ảnh đính kèm' });
  await expect(viewer.getByRole('button', { name: 'Mức phóng ảnh', exact: true })).toBeEnabled();
  await expect(viewer.getByRole('img')).toHaveAttribute('alt', 'doc.png');
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Xem doc.png' })).toBeFocused();
  await page.getByRole('button', { name: 'Gỡ doc.png' }).click();
  await expect(rail.getByRole('listitem')).toHaveCount(8);
});

test('một ảnh vừa gửi giữ tỉ lệ ngay từ đầu và không đổi cỡ khi máy chủ xác nhận', async ({ page }) => {
  await mockPeto(page);
  let accept!: () => void;
  const receipt = new Promise<void>(resolve => { accept = resolve; });
  let stored: Buffer | undefined;
  await page.route('**/api/attachments/stored', route => route.fulfill({ contentType: 'image/png', body: stored! }));
  await page.route('**/api/chat', async route => {
    const { message, attachments: [file] } = route.request().postDataJSON() as { message: string; attachments: { name: string; mime: string; data: string }[] };
    stored = Buffer.from(file.data, 'base64');
    await receipt;
    const event = (value: object) => `data: ${JSON.stringify(value)}\n\n`;
    await route.fulfill({ contentType: 'text/event-stream', body: event({ type: 'meta', conversation_id: 'A', effort: 'low', message: { id: 101, role: 'user', content: message,
      attachments: [{ id: 'stored', name: file.name, mime: file.mime, kind: 'image', size: stored.length, url: '/api/attachments/stored' }] } })
      + event({ type: 'delta', text: 'Đã xem ảnh.' }) + event({ type: 'done' }) });
  });
  await page.goto('/');
  await expect(page.getByLabel('Nhắn cho Peto', { exact: true })).toBeVisible();
  await page.locator(picker).setInputFiles(await picture(page, 'ngang.png', 960, 600, '#c9825b'));
  await expect.poll(() => page.locator('.attach-image img').evaluate(node => (node as HTMLImageElement).naturalWidth)).toBe(960);
  await page.getByLabel('Nhắn cho Peto', { exact: true }).fill('Xem giúp mình nhé.');
  await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  const sent = page.locator('.message-image-link');
  const size = () => sent.evaluate(node => { const { width, height } = node.getBoundingClientRect(); return [width, height]; });
  await expect(sent).toBeVisible();
  expect(await size()).toEqual([240, 150]);
  accept();
  await expect(sent).toHaveAttribute('href', '/api/attachments/stored');
  expect(await size()).toEqual([240, 150]);
});

test('mở hội thoại cũ: ảnh tải chậm không đẩy cuối hội thoại ra khỏi màn hình', async ({ page }) => {
  await mockPeto(page);
  let release!: () => void;
  const slow = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/attachments/slow', async route => {
    await slow;
    await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="600"><rect width="960" height="600" fill="#c9825b"/></svg>' });
  });
  await page.route('**/api/conversations/A/messages', route => route.fulfill({ json: { messages: [
    ...Array.from({ length: 12 }, (_, i) => ({ id: i + 10, role: i % 2 ? 'assistant' : 'user', content: `Tin cũ ${i + 1}. `.repeat(20), status: 'complete' })),
    { id: 40, role: 'user', content: 'Ảnh cuối', attachments: [{ id: 'slow', name: 'cham.svg', mime: 'image/svg+xml', kind: 'image', size: 999, url: '/api/attachments/slow' }] },
    { id: 41, role: 'assistant', content: 'Câu trả lời cuối cùng.', status: 'complete' },
  ] } }));
  // Không dùng openChat: nó chờ bảng và công thức của hội thoại mẫu, ở đây hội thoại có nội dung khác.
  await page.goto('/');
  await openSidebar(page);
  await page.getByRole('button', { name: title, exact: true }).click();
  const last = page.getByText('Câu trả lời cuối cùng.', { exact: true });
  await expect(last).toBeInViewport();
  release();
  await expect.poll(() => page.locator('.message-image-link').evaluate(node => node.getBoundingClientRect().height)).toBe(150);
  await expect(last).toBeInViewport();
  const gap = await page.locator('.messages').evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight);
  expect(gap).toBeLessThanOrEqual(2);
});

test('phím ↑ và ↓ gọi lại tin đã gửi, không đè chữ đang viết', async ({ page }, info) => {
  test.skip(info.project.name !== 'pc', 'bàn phím ảo không có phím mũi tên');
  await mockPeto(page);
  await page.route('**/api/conversations/A/messages', route => route.fulfill({ json: { messages: [
    { id: 8, role: 'user', content: 'Câu hỏi đầu' }, { id: 9, role: 'assistant', content: 'Đáp', status: 'complete' }, ...chatMessages.map(message => ({ ...message, id: message.id + 10 })),
  ] } }));
  await openChat(page);
  const draft = page.getByLabel('Nhắn cho Peto', { exact: true });
  await draft.press('ArrowUp');
  await expect(draft).toHaveValue(chatMessages[0].content);
  await draft.press('ArrowUp');
  await expect(draft).toHaveValue('Câu hỏi đầu');
  await draft.press('ArrowDown'); await draft.press('ArrowDown');
  await expect(draft).toHaveValue('');
  await draft.fill('Đang viết dở');
  await draft.press('ArrowUp');
  await expect(draft).toHaveValue('Đang viết dở');
});
