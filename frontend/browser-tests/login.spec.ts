import { test, expect, type Page } from '@playwright/test';
import { mockPeto, noPageOverflow } from './fixtures';

const TOKEN = 'TokenGia_' + 'x'.repeat(34);
const CODE = '482915';

/** `opened`: thư đã được mở ở nơi khác; `approved`: đã bấm nút ở chính trình duyệt này; `elsewhere`: "Đăng nhập ở đây". */
type MailState = { sent: string[]; opened: boolean; approved: boolean; elsewhere: boolean };
const fresh = (): MailState => ({ sent: [], opened: false, approved: false, elsewhere: false });

/** Máy chủ giả cho đăng nhập bằng thư. Trạng thái dùng chung giữa các tab (và cả "điện thoại") như một máy chủ thật;
 * `sameBrowser` cho biết trang này có cookie yêu cầu của lần gửi thư hay không. Không gửi thư thật. */
async function mockEmailLogin(page: Page, state: MailState, sameBrowser: boolean) {
  const providers = { discord: true, google: true, github: true, email: true };
  let signedIn = false;
  await page.route('**/api/auth/me', route => route.fulfill({ json: signedIn
    ? { authenticated: true, login_configured: true, providers,
      user: { id: 'acc-mail', provider: 'email', username: '', display_name: 'an', avatar_url: '' } }
    : { authenticated: false, login_configured: true, providers },
  }));
  await page.route('**/api/auth/email/send', route => {
    state.sent.push(route.request().postDataJSON().email);
    return route.fulfill({ json: { ok: true, resend_after: 60, expires_in: 600 } });
  });
  await page.route('**/api/auth/email/status', route => {
    if (state.approved) signedIn = true;
    return route.fulfill({ json: { state: state.approved ? 'signed_in' : state.elsewhere ? 'elsewhere' : state.opened ? 'code' : 'waiting' } });
  });
  await page.route('**/api/auth/email/code', route => {
    if (route.request().postDataJSON().code !== CODE) {
      return route.fulfill({ status: 400, json: { detail: 'Mã chưa đúng. Xem lại giúp mình nhé.' } });
    }
    signedIn = true;
    return route.fulfill({ json: { state: 'signed_in' } });
  });
  await page.route('**/api/auth/email/link', route => {
    const { token, here } = route.request().postDataJSON();
    if (token !== TOKEN || state.approved || state.elsewhere) {
      return route.fulfill({ status: 410, json: { detail: 'Đường dẫn này đã hết hạn hoặc đã được dùng.' } });
    }
    if (!sameBrowser && !here) {
      state.opened = true;
      return route.fulfill({ json: { state: 'code', code: CODE, device: 'Chrome trên Windows', requested_at: 1795067460 } });
    }
    signedIn = true;
    if (sameBrowser) state.approved = true; else state.elsewhere = true;
    return route.fulfill({ json: { state: 'signed_in' } });
  });
}

async function send(page: Page, email = 'an@vidu.com') {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Tiếp tục bằng email' }).click();
  await expect(page.getByRole('heading', { name: 'Kiểm tra email của bạn' })).toBeFocused();
}

const composer = (page: Page) => page.getByLabel('Nhắn cho Peto', { exact: true });

test('đăng nhập bằng thư: bấm nút ở tab mới cùng trình duyệt, cả hai tab vào app', async ({ page, context }) => {
  await mockPeto(page);
  const state = fresh();
  await mockEmailLogin(page, state, true);
  await page.addInitScript(() => localStorage.setItem('peto-last-login', 'google'));
  await page.goto('/chat/A?source=bookmark');

  await expect(page.getByRole('heading', { name: 'Trò chuyện cùng Peto' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Tiếp tục với Google, đã dùng lần trước' })).toBeVisible();
  await noPageOverflow(page);
  await expect(page).toHaveScreenshot('login.png');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await expect(page).toHaveScreenshot('login-light.png');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });

  await page.getByLabel('Email', { exact: true }).fill('sai-dang');
  await page.getByRole('button', { name: 'Tiếp tục bằng email' }).click();
  await expect(page.getByRole('alert')).toHaveText('Email chưa đúng dạng. Kiểm tra lại giúp mình nhé.');
  await send(page);
  expect(state.sent).toEqual(['an@vidu.com']);
  await noPageOverflow(page);
  await expect(page).toHaveScreenshot('login-sent.png');

  const mailTab = await context.newPage();
  await mockPeto(mailTab);
  await mockEmailLogin(mailTab, state, true);
  await mailTab.goto(`/#email_token=${TOKEN}`);
  await expect(composer(mailTab)).toBeVisible();
  expect(new URL(mailTab.url()).hash).toBe('');
  await expect(composer(page)).toBeVisible();
  await expect(page).toHaveURL(/\/chat\/A\?source=bookmark$/);
});

test('mở thư trên điện thoại: điện thoại hiện mã, máy đang chờ tự sang ô nhập mã rồi vào', async ({ page, browser }) => {
  await mockPeto(page);
  const state = fresh();
  await mockEmailLogin(page, state, true);
  await page.goto('/');
  await send(page);

  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    colorScheme: 'dark', reducedMotion: 'reduce', locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  const phone = await phoneContext.newPage();
  await mockPeto(phone);
  await mockEmailLogin(phone, state, false);
  await phone.goto(`/#email_token=${TOKEN}`);
  await expect(phone.getByRole('heading', { name: 'Dùng mã này để vào' })).toBeVisible();
  await expect(phone.getByText('Nhập mã ở nơi bạn vừa yêu cầu đăng nhập: Chrome trên Windows, lúc 12:51.')).toBeVisible();
  await noPageOverflow(phone);
  await expect(phone).toHaveScreenshot('login-code-page.png');

  await expect(page.getByRole('heading', { name: 'Nhập mã' })).toBeVisible();
  const input = page.getByLabel('Mã 6 số');
  await expect(input).toBeFocused();
  await input.fill('111111');
  await expect(page.getByRole('alert')).toHaveText('Mã chưa đúng. Xem lại giúp mình nhé.');
  await noPageOverflow(page);
  await expect(page).toHaveScreenshot('login-code.png');
  // Gõ đủ 6 số là vào, không phải bấm nút.
  await input.pressSequentially(CODE);
  await expect(composer(page)).toBeVisible();
  await expect(phone.getByText(CODE)).toBeVisible();
  await phoneContext.close();
});

test('Đăng nhập ở đây chỉ cho nơi mở thư vào; nơi đang chờ được báo', async ({ page, context }) => {
  await mockPeto(page);
  const state = fresh();
  await mockEmailLogin(page, state, true);
  await page.goto('/');
  await send(page);
  const other = await context.newPage();
  await mockPeto(other);
  await mockEmailLogin(other, state, false);
  await other.goto(`/#email_token=${TOKEN}`);
  await other.getByRole('button', { name: 'Đăng nhập ở đây' }).click();
  await expect(composer(other)).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Bạn đã đăng nhập ở nơi mở thư. Muốn vào cả ở đây thì gửi thư mới nhé.');
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue('an@vidu.com');
});

test('màn hình thấp vẫn cuộn được cả trang; Dùng email khác giữ email; đường dẫn hết hạn có trang riêng', async ({ page }) => {
  await mockPeto(page);
  await mockEmailLogin(page, fresh(), true);
  await page.setViewportSize({ width: 390, height: 420 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Trò chuyện cùng Peto' })).toBeInViewport();
  await page.getByText('Chính sách quyền riêng tư').scrollIntoViewIfNeeded();
  await expect(page.getByRole('link', { name: 'Chính sách quyền riêng tư' })).toHaveAttribute('href', '/docs/quyen-rieng-tu/');
  await noPageOverflow(page);
  await send(page);
  await page.getByRole('button', { name: 'Dùng email khác' }).click();
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue('an@vidu.com');
  await expect(page.getByLabel('Email', { exact: true })).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('about:blank');
  await page.goto(`/#email_token=${'y'.repeat(43)}`);
  await expect(page.getByRole('heading', { name: 'Đường dẫn này đã hết hạn' })).toBeVisible();
  await noPageOverflow(page);
  await expect(page).toHaveScreenshot('login-expired.png');
  await page.getByRole('button', { name: 'Gửi thư mới' }).click();
  await expect(page.getByRole('heading', { name: 'Trò chuyện cùng Peto' })).toBeVisible();
});
