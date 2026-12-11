import { useEffect, useRef } from 'react';
import { Icon } from '../docs/docsShared';
import { mountWaves, type WaveOptions } from './waves';

/** Nền sóng (waves.ts) đặt sau nội dung; options đổi theo nền sáng hay tối. */
export function Waves({ options, motion }: { options: WaveOptions; motion: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const key = JSON.stringify(options);
  useEffect(() => {
    const node = host.current;
    return node ? mountWaves(node, JSON.parse(key) as WaveOptions, motion) : undefined;
  }, [key, motion]);
  return <div ref={host} className="dl-waves" aria-hidden="true"><div className="dl-waves-fade" /></div>;
}

export type Shot = { src: string; alt: string; caption: string };

/**
 * Khung cửa sổ quanh một ảnh chụp Peto Agent: ba chấm và một dòng chú thích. Ngả theo vị trí cuộn (data-lean, xem
 * scrollMotion.ts). Ảnh 1600×1000 (16:10) chụp từ bản cài thật ngày 1/12/2026, nền tối, giữ màu tối ở cả hai nền trang.
 */
export function Frame({ shot }: { shot: Shot }) {
  return <figure className="dl-frame" data-lean="">
    <div className="dl-frame-halo" aria-hidden="true" />
    <div className="dl-frame-win">
      <div className="dl-frame-bar" aria-hidden="true"><i /><i /><i /><span>{shot.caption}</span></div>
      <img src={shot.src} alt={shot.alt} width="1600" height="1000" loading="lazy" decoding="async" />
    </div>
  </figure>;
}

const ASSETS = '/download-assets';

/** Ảnh cho mục "Xem thử": cả cửa sổ sau khi Peto sửa xong. */
export const DEMO_SHOT: Shot = {
  src: `${ASSETS}/xem-thu.webp`, caption: 'cua-hang-sach · Sửa lỗi test cửa hàng sách',
  alt: 'Peto Agent sau một phiên sửa lỗi: bạn nhờ sửa 2 test lỗi của dự án cua-hang-sach, Peto giải thích nguyên nhân trong '
    + 'tinhTongTien, báo npm test qua 5/5 và hiện thẻ đã sửa gio-hang.ts (+2 −2).',
};

const FEATURES = [
  {
    id: 'thu-muc', eyebrow: 'Thư mục dự án',
    shot: { src: `${ASSETS}/thu-muc.webp`, caption: 'cua-hang-sach · Review src/gio-hang.ts',
      alt: 'Peto Agent với bảng Review bên phải: diff của src/gio-hang.ts, hai dòng cũ màu đỏ và hai dòng mới màu xanh.' },
    title: 'Làm việc ngay trong thư mục dự án của bạn.',
    text: 'Peto đọc mã và tài liệu, sửa đúng chỗ cần sửa, tạo tệp mới khi bạn yêu cầu. Thay đổi nào cũng hiện rõ để bạn duyệt.',
    bullets: ['Đọc mã và tài liệu trước khi sửa', 'Mỗi lần sửa hiện thành diff dễ đọc', 'Tạo tệp mới khi bạn yêu cầu'],
  },
  {
    id: 'lenh', eyebrow: 'Lệnh và kiểm tra',
    shot: { src: `${ASSETS}/lenh.webp`, caption: 'cua-hang-sach · npm test',
      alt: 'Peto Agent mở kết quả lệnh npm test trong dự án cua-hang-sach: 5 test đều qua, 0 lỗi.' },
    title: 'Chạy lệnh, đọc kết quả, sửa tới khi xong.',
    text: 'Peto chạy build, test hay script của bạn, đọc kết quả rồi sửa tiếp, không bắt bạn chép lỗi qua lại.',
    bullets: ['Chạy build, test và script trong dự án', 'Đọc lỗi rồi tự sửa tiếp', 'Báo lại khi mọi thứ đã qua'],
  },
  {
    id: 'tai-khoan', eyebrow: 'Tài khoản Peto',
    shot: { src: `${ASSETS}/tai-khoan.webp`, caption: 'Settings · Account',
      alt: 'Settings, Account của Peto Agent: đã đăng nhập tài khoản Peto, số bước còn lại hôm nay và số bước mỗi model dùng.' },
    title: 'Một tài khoản Peto, không cần khóa API.',
    text: 'Đăng nhập một lần bằng tài khoản Peto Web rồi chọn Peto, Luna hay Haiku. Peto Agent tính chung mức dùng theo phiên 5 giờ và theo tuần với Peto Web.',
    bullets: ['Đăng nhập qua Peto Web, bấm “Cho phép” là xong', 'Chọn Peto, Luna hay Haiku', 'Xem mức dùng ngay trong ứng dụng'],
  },
  {
    id: 'quyen', eyebrow: 'Quyền',
    shot: { src: `${ASSETS}/quyen.webp`, caption: 'cua-hang-sach · Waiting for approval',
      alt: 'Peto Agent dừng lại hỏi trước khi chạy npm test với quyền rộng hơn, kèm lý do, với hai nút Reject và Allow once.' },
    title: 'Bạn quyết định Peto được làm gì.',
    text: 'Read Only để Peto chỉ đọc, Workspace Write để sửa trong thư mục dự án. Việc nào cần quyền rộng hơn, Peto nói lý do và chờ bạn đồng ý.',
    bullets: ['Ba mức quyền: Read Only, Workspace Write, Full access', 'Vượt quyền thì hỏi trước: cho một lần hoặc từ chối', 'Dữ liệu riêng ở ~/.peto-agent'],
  },
];

/** Nhãn nhỏ chữ đơn cách trước tiêu đề mục: số thứ tự, gạch ngang, tên mục (như Terax). */
export function Eyebrow({ index, label }: { index: string; label: string }) {
  return <div className="dl-eyebrow-row"><span>{index}</span><i />{label}</div>;
}

/** Bốn mục tính năng: chữ một bên, ảnh chụp ứng dụng một bên, đổi bên xen kẽ. */
export function FeatureRows() {
  return <div id="tinh-nang">
    {FEATURES.map((feature, index) => <section key={feature.id} className="dl-show" data-reverse={index % 2 ? '' : undefined}
      aria-labelledby={`tinh-nang-${feature.id}`}>
      <div className="dl-show-grid">
        <div className="dl-show-text" data-reveal="16">
          <Eyebrow index={String(index + 1).padStart(2, '0')} label={feature.eyebrow} />
          <h2 id={`tinh-nang-${feature.id}`}>{feature.title}</h2>
          <p>{feature.text}</p>
          <ul>{feature.bullets.map(item => <li key={item}><Icon name="check" size={14} />{item}</li>)}</ul>
        </div>
        <div className="dl-show-shot"><Frame shot={feature.shot} /></div>
      </div>
    </section>)}
  </div>;
}

/** Hộp cảnh báo SmartScreen thu nhỏ cho bước 2. Chữ tiếng Anh như Windows hiện. */
export function SmartScreen() {
  return <div className="dl-smart" aria-hidden="true">
    <b>Windows protected your PC</b>
    Microsoft Defender SmartScreen prevented an unrecognized app from starting.
    <div><span>More info</span><span data-run="">Run anyway</span></div>
  </div>;
}
