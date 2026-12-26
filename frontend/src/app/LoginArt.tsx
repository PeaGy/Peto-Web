import type { ReactNode } from 'react';

/** Các hình vẽ tay của luồng đăng nhập, cùng nét với quả lê trong thư (public/account-assets/mail-pear.gif). */
function Art({ children }: { children: ReactNode }) {
  return <svg className="login-art" width="88" height="88" viewBox="0 0 64 64" fill="none" stroke="currentColor"
    strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}

/** Máy bay giấy: thư vừa gửi đi. */
export function PlaneArt() {
  return <Art>
    <path className="login-art-fill" d="M57.2 9.1C46.5 17 33.5 26.5 23.4 35.2c5.3 6 11.2 12.2 16.9 17.6C45.5 38.5 52 23.5 57.2 9.1Z" />
    <path d="M57.2 9.1C41 14.7 23 20.8 6.9 27.3c5.2 2.9 11 5.5 16.5 7.9C33.5 26.5 46.5 17 57.2 9.1Z" />
    <path d="M57.2 9.1C52 23.5 45.5 38.5 40.3 52.8c-5.7-5.4-11.6-11.6-16.9-17.6" />
    <path d="M23.4 35.2c-.3 5-.3 9.8-.1 14.7 2.5-2.5 5-4.8 7.7-7" />
  </Art>;
}

/** Ổ khóa với ba chấm: trang hiện mã. */
export function LockArt() {
  return <Art>
    <path className="login-art-fill" d="M15.3 33c.2-3.8 2.2-5.9 6-6 7.2-.4 14.5-.4 21.5 0 3.9.2 5.8 2.3 6 6 .3 5 .3 10-.1 14.8-.3 3.8-2.3 5.9-6
      6.1-7.2.4-14.3.3-21.3 0-3.9-.2-5.9-2.3-6.1-6-.3-5-.3-10 0-14.9Z" />
    <path d="M15.3 33c.2-3.8 2.2-5.9 6-6 7.2-.4 14.5-.4 21.5 0 3.9.2 5.8 2.3 6 6 .3 5 .3 10-.1 14.8-.3 3.8-2.3 5.9-6
      6.1-7.2.4-14.3.3-21.3 0-3.9-.2-5.9-2.3-6.1-6-.3-5-.3-10 0-14.9Z" />
    <path d="M22.2 26.8c-.4-3-.4-5.7.1-8.3 1-5.3 4.7-8.7 9.9-8.7 5.3 0 9 3.5 9.8 8.8.4 2.6.3 5.4 0 8.1" />
    <path d="M24.2 40.6h.01M32.1 40.4h.01M40 40.7h.01" strokeWidth="4.8" />
  </Art>;
}

/** Máy tính: Peto Agent đã được cho phép (dấu tích), hoặc bị từ chối (dấu chéo). */
export function ComputerArt({ refused = false }: { refused?: boolean }) {
  return <Art>
    <path className="login-art-fill" d="M9.2 12.4c15-.9 30.6-.8 45.7.1.5 9.4.4 19-.1 28.4-15 .8-30.4.8-45.4.1-.6-9.5-.6-19.2-.2-28.6Z" />
    <path d="M9.2 12.4c15-.9 30.6-.8 45.7.1.5 9.4.4 19-.1 28.4-15 .8-30.4.8-45.4.1-.6-9.5-.6-19.2-.2-28.6Z" />
    <path d="M27.4 41.6c-.2 3.6-1.6 6.7-5.2 9.6 6.6.5 13.4.4 20-.1-3.6-2.8-5.1-5.9-5.4-9.6" />
    {refused ? <path d="M26.3 21.3c3.7 3.6 7.5 7.3 11.5 10.8M37.6 21.1c-3.9 3.6-7.7 7.3-11.2 11.2" strokeWidth="2.8" />
      : <path d="M23.8 27.2c2 1.9 3.9 3.9 5.7 6.1 3.4-5 7-9.4 11.3-13.5" strokeWidth="2.8" />}
  </Art>;
}

/** Đồng hồ cát, cát chảy: đường dẫn hết hạn. */
export function HourglassArt() {
  return <Art>
    <path className="login-art-fill" d="M20.5 21.5c7-.8 16-.6 23.2-.2C41 25.5 36 28 32.1 32 28.5 28 23 25.8 20.5 21.5Z" />
    <path className="login-art-fill" d="M17.6 55.4c3.6-3.7 9.5-7.4 14.6-9.6 5 2 10.7 5.7 14.3 9.5-9 .7-20 .6-28.9.1Z" />
    <path d="M17.3 8.6c-.4 3-.3 6.5 0 9 .6 6 10 9.2 13.9 14.3C27.2 37 17.7 40.8 17.2 47.2c-.3 2.7-.2 6-.1 8.6" />
    <path d="M46.9 8.4c.4 3 .2 6.7-.1 9.3-.8 5.8-9.9 9-13.7 14.2 3.8 5 13.3 9 13.9 15.2.2 2.8.2 6 0 8.8" />
    <path d="M13.4 8.8c12-.9 25-.8 37.4-.3M13.2 56.2c12.5.6 25.2.5 37.5-.2" />
    <path className="login-art-sand" d="M32.1 33.5v12" />
  </Art>;
}
