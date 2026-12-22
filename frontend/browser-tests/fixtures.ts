import { expect, type Page } from '@playwright/test';

export const title = 'Kiểm tra giao diện Peto';
const markdown = 'Giá thường là **$0.40** và **$0.20**, không phải công thức.\n\n'
  + '| Hạng mục | Giá | Ghi chú |\n| --- | --- | --- |\n| Input | $2.00 | Nội dung đầu vào |\n| Output | $10.00 | Câu trả lời |\n\n'
  + 'Công thức thật: $x^2 + y^2 = 1$.\n\n```js\nconst greeting = "Xin chào Peto";\n```';
export const chatMessages = [
  { id: 1, role: 'user', content: 'Giúp tôi so sánh giá và công thức nhé.' },
  { id: 2, role: 'assistant', content: markdown, status: 'complete' },
];
export const companionMessages = [
  { id: 21, role: 'user', content: 'Hello Peto!' },
  { id: 22, role: 'assistant', content: 'Hi! It is nice to see you today.' },
  { id: 23, role: 'user', content: 'The new background looks nice.' },
  { id: 24, role: 'assistant', content: 'Make yourself comfortable. What would you like to chat about?' },
];

/** API giả chỉ nằm trong bộ kiểm thử; mọi yêu cầu ra ngoài đều bị chặn. */
export async function mockPeto(page: Page, options: { long?: boolean; broken?: boolean; preservePreferences?: boolean } = {}) {
  const state = {
    playerFavorites: new Map<string, { video_id: string; title: string; artist: string }>(),
    posts: 0,
    recoveryReady: !options.broken,
    messages: options.long ? Array.from({ length: 40 }, (_, i) => ({ id: i + 1, role: i % 2 ? 'assistant' : 'user', content: `Tin nhắn lịch sử ${i + 1}: Nội dung đủ dài để kiểm tra cuộn và nhập liệu.` })) : [...chatMessages],
    companion: [...companionMessages],
  };
  await page.addInitScript(preserve => {
    // Bài kiểm tra lưu cài đặt cần giữ dữ liệu khi F5; lần vào đầu tiên vẫn luôn sạch.
    if (preserve && sessionStorage.getItem('test-peto-initialized') === '1') return;
    localStorage.clear(); sessionStorage.clear();
    localStorage.setItem('peto-theme', 'dark');
    localStorage.setItem('peto-companion-muted', '1');
    // Cấu hình chung giả lập máy giảm chuyển động để ảnh chụp ổn định. Web mặc định "Mượt" (bỏ qua thiết lập đó) từ
    // 13/10/2026, nên bài kiểm tra chọn "Theo máy" để giữ ý cũ; motion.spec.ts kiểm tra riêng mặc định.
    localStorage.setItem('peto-motion', 'system');
    sessionStorage.setItem('test-peto-initialized', '1');
  }, options.preservePreferences ?? false);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:5179') return route.abort();
    // Chỉ thay renderer nhân vật; các component và CSS bố cục dùng mã sản phẩm thật.
    if (/\/characters\/(Live2DStage|VRMStage)\.tsx/.test(url.pathname)) {
      // Vite đang bận (hai worker) đôi khi ngắt kết nối giữa chừng (ECONNRESET, 28/11/2026): thử lại vài lần.
      let source = '';
      for (let attempt = 0; ; attempt++) {
        try { source = await (await route.fetch()).text(); break; }
        catch (error) { if (attempt >= 2) throw error; await new Promise(resolve => setTimeout(resolve, 300)); }
      }
      const reactUrl = source.match(/["'](\/node_modules\/\.vite\/deps\/react\.js[^"']*)["']/)?.[1];
      if (!reactUrl) throw new Error('Chưa tìm thấy module React dùng chung cho sân khấu giả.');
      return route.fulfill({ contentType: 'text/javascript', body: `import React from ${JSON.stringify(reactUrl)}; export default function Stage({onStatusChange}) { React.useEffect(() => { onStatusChange?.('ready'); }, [onStatusChange]); return null; }` });
    }
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const json = (body: unknown) => route.fulfill({ json: body });
    if (url.pathname.startsWith('/api/companion/player/')) {
      const videoId = url.pathname.split('/').at(-1)!;
      const title = ({ Soy4jGPHr3g: 'Tetris', aircAruvnKk: 'But what is a neural network?', e1xCOsgWG0M: 'The Vampire' } as Record<string, string>)[videoId] ?? `Video ${videoId}`;
      const info = { video_id: videoId, title, artist: videoId === 'Soy4jGPHr3g' ? 'Kasane Teto SV' : 'Test channel' };
      if (url.pathname.includes('/videos/')) return json(info);
      if (route.request().method() === 'POST') state.playerFavorites.set(videoId, info);
      if (route.request().method() === 'DELETE') state.playerFavorites.delete(videoId);
      return json({ favorites: Array.from(state.playerFavorites.values()).reverse() });
    }
    if (url.pathname === '/api/auth/me') return json({ authenticated: true, login_configured: true,
      user: { id: 'test-account', provider: 'discord', username: 'demo', display_name: 'Người kiểm thử', avatar_url: '' } });
    // Trang Tài khoản luôn đọc danh sách máy; thiếu câu này thì mọi bài mở trang đó đều thấy thêm một thông báo lỗi.
    if (url.pathname === '/api/agent/devices') return json({ devices: [] });
    if (url.pathname === '/api/app-info') return json({ name: 'Peto', avatar_url: null });
    if (url.pathname === '/api/projects') return json({ projects: [] });
    if (url.pathname === '/api/conversations') return json({ has_more: false, conversations: [
      { id: 'A', title, created_at: 1, updated_at: 2, message_count: state.messages.length, title_state: 'generated' },
      { id: 'B', title: 'Một hội thoại khác', created_at: 1, updated_at: 1, message_count: 2, title_state: 'generated' },
    ] });
    if (/\/api\/conversations\/[AB]\/messages$/.test(url.pathname)) {
      // Giữ tình huống lưu chậm ổn định cả khi máy chạy kiểm thử phản hồi chậm.
      return json({ messages: state.posts && !state.recoveryReady ? state.messages.slice(0, -1) : state.messages });
    }
    if (url.pathname === '/api/companion') return json({ conversation_id: 'A', card_id: 'peto', title: 'Ôn bài', messages: state.companion });
    if (url.pathname === '/api/companion/cards') return json({ active_card: 'peto', limit: 50, cards: [{
      id: 'peto', name: 'Peto', nickname: '', version: '1.0.0', description: '', notes: '', personality: '', scenario: '',
      system_prompt: 'You are Peto.', post_history: '', display_model: 'hiyori', greetings: [], modules: {},
      is_default: true, modified: false, created_at: 1, updated_at: 1 }] });
    if (url.pathname === '/api/companion/conversations') return json({ active_card: 'peto', conversations: [
      { id: 'A', card_id: 'peto', card_name: 'Peto', preview: 'Ôn bài', message_count: state.companion.length, created_at: 1, updated_at: 2, active: true }] });
    if (url.pathname === '/api/companion/memory') return json({ available: false, enabled: false, pending: false, limit: 50, memories: [] });
    if (url.pathname === '/api/voice/health') return json({ ok: false, voices: [], home: { online: false, voices: [] }, official: { allowed: false, voices: [], used: 0, limit: 0 } });
    if (url.pathname === '/api/chat') {
      state.posts++;
      const payload = route.request().postDataJSON();
      const user = { id: 101, role: 'user', content: payload.message };
      const reply = { id: 102, role: 'assistant', content: 'Câu trả lời đã được lưu đầy đủ.', status: 'complete' };
      const base = payload.mode === 'companion' ? state.companion : state.messages;
      // Endpoint đọc lịch sử dùng cùng mã hội thoại giả cho cả hai chế độ.
      state.messages = [...base, user, reply];
      const event = (value: object) => `data: ${JSON.stringify(value)}\n\n`;
      return route.fulfill({ contentType: 'text/event-stream', body:
        event({ type: 'meta', conversation_id: 'A', effort: 'low', message: user })
        + event({ type: 'delta', text: options.broken ? 'Phần đang nhận' : reply.content })
        // Như máy chủ thật (features/chat/service.py): "done" mang mã tin đã lưu, nên trình duyệt không phải tải lại tin.
        + (options.broken ? '' : event({ type: 'done', message_id: reply.id })) });
    }
    if (url.pathname.startsWith('/api/documents')) return json({ documents: [] });
    if (url.pathname === '/api/imagine') return json({ jobs: [] });
    return route.fulfill({ status: 404, json: { detail: 'Endpoint không dùng trong bộ kiểm thử này.' } });
  });
  return state;
}

export async function openSidebar(page: Page) {
  // Điện thoại: ngăn kéo còn hiện trong lúc trượt ra (4/12/2026), nên nhìn lớp "open" chứ đừng nhìn thanh bên có hiện không.
  // Máy tính: thanh bên không phải ngăn kéo (không position: fixed) và luôn hiện.
  const open = await page.locator('.sidebar').evaluate(element => getComputedStyle(element).position !== 'fixed' || element.classList.contains('open'));
  if (!open) await page.getByRole('button', { name: /^(Mở menu|Mở danh sách hội thoại)$/ }).first().click();
  await expect(page.locator('.sidebar')).toBeVisible();
}
export async function openChat(page: Page) {
  await page.goto('/');
  await expect(page.getByLabel('Nhắn cho Peto', { exact: true })).toBeVisible();
  await openSidebar(page);
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(page.locator('.table-scroll').first()).toBeVisible();
  await expect(page.locator('.katex')).toBeVisible();
}
export async function noPageOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}

/** Đóng nguồn: màn rộng nguồn là một thẻ của khung bên phải, màn hẹp là bảng trồi lên. */
export const closeSources = (page: Page) => page.getByRole('button', { name: /^Đóng (thẻ Nguồn|bảng nguồn)$/ }).click();
