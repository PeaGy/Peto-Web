import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, Switch, readLight, saveLight, useCopied, useMotion, useScrolled } from '../docs/docsShared';
import { DEMO_SHOT, Eyebrow, FeatureRows, Frame, SmartScreen, Waves } from './Showcase';
import {
  formatDate, formatSize, installerLabel, osName, primaryInstaller, useRelease, type Installer, type Release, type ReleaseState,
} from './release';
import { useScrollMotion } from './scrollMotion';
import type { WaveOptions } from './waves';
import '../docs/docs.css';
import './download.css';

/**
 * Trang tải Peto Agent tại /download/. Từ 1/12/2026 theo hướng "Như Terax" chủ dự án chọn từ ba mockup (mẫu là
 * terax.app): nền sóng phủ cả trang, tiêu đề tự gõ, dải số liệu, ảnh chụp Peto Agent thật, bốn mục tính năng đánh số với
 * ảnh chụp đổi bên xen kẽ, ba bước cài, CLI, hỏi đáp, khối kêu gọi tải. Dùng hệ thiết kế của Peto Docs (màu,
 * font, header, hai công tắc dùng chung). Bộ cài nằm ở GitHub Releases; máy chủ đọc bản mới nhất (release.ts). Chưa có
 * bản phát hành thì trang chỉ còn CLI.
 */
const TITLE = 'Tải Peto Agent · Peto';
const UPSTREAM = 'https://github.com/deepseek-ai/deepseek-harness';
const REACT_BITS = 'https://github.com/DavidHDev/react-bits';
const TYPED = ['sửa lỗi build.', 'chạy test.', 'đọc mã nguồn.', 'viết tài liệu.', 'dọn dự án.'];

/** Sóng sáng ánh hồng trên nền tối, sóng mực ánh hồng đậm trên nền sáng; cả hai đều mờ để chữ đè lên vẫn đọc rõ. */
const WAVES_DARK: WaveOptions = {
  colorA: '#ffffff', colorB: '#f7c9d4', brightness: 0.17, rotation: -38, inner: 40, outer: 15, warp: 0.3, speed: 0.35, mouse: 1.6,
};
const WAVES_LIGHT: WaveOptions = { ...WAVES_DARK, colorA: '#4a4458', colorB: '#c0567a', brightness: 0.2 };

function Windows() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M3 5.5 10.5 4.5v7H3zm0 13 7.5 1v-7H3zm8.5 1.1L21 21v-8.5h-9.5zm0-15.2v7.1H21V3z" /></svg>;
}

function Apple() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M16.4 12.6c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9-.7 0-1.8-.9-3-.8-1.5 0-3 .9-3.8 2.3-1.6 2.8-.4 7 1.2 9.3.8 1.1 1.7 2.4 2.9 2.3 1.2 0 1.6-.7 3-.7s1.8.7 3 .7c1.2 0 2-1.1 2.8-2.3.9-1.3 1.2-2.6 1.3-2.6-.1 0-2.5-1-2.5-3.8zM14.1 5.8c.6-.8 1.1-1.8 1-2.8-.9 0-2 .6-2.6 1.4-.6.7-1.1 1.7-1 2.7 1 .1 2-.5 2.6-1.3z" /></svg>;
}

const osIcon = (item: Installer) => (item.os === 'macos' ? <Apple /> : <Windows />);

/** Nút tải chính kèm menu các bản khác (như DeepSeek): mọi bộ cài của bản phát hành, macOS "sắp có" nếu chưa có, và CLI. */
function DownloadMenu({ release, primary }: { release: Extract<Release, { available: true }>; primary: Installer }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const hasMac = release.installers.some(item => item.os === 'macos');

  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled])')?.focus();
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); toggle.current?.focus(); return; }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const items = [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled])') ?? [])];
      const at = items.indexOf(document.activeElement as HTMLElement);
      items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key); };
  }, [open]);

  return <div className="dl-cta" ref={box}>
    <div className="dl-split">
      <a href={primary.url} className="dl-split-main">{osIcon(primary)}Tải cho {osName(primary)}</a>
      <button ref={toggle} type="button" aria-haspopup="menu" aria-expanded={open} aria-label="Các bản tải khác"
        onClick={() => setOpen(value => !value)}><Icon name="chevron" size={16} /></button>
    </div>
    {open && <div className="dl-menu" role="menu" aria-label="Các bản tải">
      {release.installers.map(item => <a key={item.url} role="menuitem" href={item.url} onClick={() => setOpen(false)}>
        {osIcon(item)}<span>{installerLabel(item)}<small>{item.name} · {formatSize(item.size)}</small></span>
      </a>)}
      {!hasMac && <span role="menuitem" aria-disabled="true"><Apple /><span>macOS<small>Sắp có</small></span></span>}
      <a role="menuitem" href="#cli" onClick={() => setOpen(false)}><Icon name="terminal" size={18} />
        <span>Dòng lệnh (CLI)<small>Cài bằng một lệnh PowerShell</small></span></a>
    </div>}
  </div>;
}

function InstallCommand() {
  const command = `irm ${location.origin}/install.ps1 | iex`;
  const [copied, copy] = useCopied();
  return <div className="dl-cmd">
    <code>{command}</code>
    <button type="button" onClick={() => void copy(command)} aria-live="polite">
      <Icon name={copied === 'done' ? 'check' : 'copy'} size={15} />
      {copied === 'done' ? 'Đã chép' : copied === 'failed' ? 'Chép không được' : 'Sao chép'}
    </button>
  </div>;
}

function GitHub() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.6 2.4 1.1 3 .9.1-.7.4-1.1.6-1.4-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.6 9.6 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2Z" /></svg>;
}

/** Trang dự án trên GitHub, suy từ đường dẫn danh sách bản phát hành (…/releases). */
function repoUrl(state: ReleaseState): string | null {
  const url = state.kind === 'ready' ? state.release.releases_url : null;
  return url?.replace(/\/releases\/?$/, '') ?? null;
}

/** Nút tải (có menu các bản khác), nút GitHub và dòng thông tin dưới chúng, theo trạng thái đọc bản phát hành. */
function Hero({ state }: { state: ReleaseState }) {
  const release = state.kind === 'ready' ? state.release : undefined;
  const primary = release?.available ? primaryInstaller(release.installers) : undefined;
  const repo = repoUrl(state);
  const github = repo && <a className="dl-ghost" href={repo} target="_blank" rel="noreferrer"><GitHub />Xem trên GitHub</a>;
  if (release?.available && primary) {
    const date = formatDate(release.published_at);
    return <>
      <div className="dl-ctas"><DownloadMenu release={release} primary={primary} />{github}</div>
      <p className="dl-meta">
        Bản <b>{release.version}</b>{date && <> · {date}</>} · {installerLabel(primary)} · {formatSize(primary.size)}
        {' · '}<a href={release.notes_url} target="_blank" rel="noreferrer">Có gì mới</a>
      </p>
    </>;
  }
  if (!release) {
    return <>
      <div className="dl-ctas"><div className="dl-cta"><span className="dl-split dl-split-wait"><Windows />Tải cho Windows</span></div></div>
      <p className="dl-meta" role="status">Đang tìm bản mới nhất…</p>
    </>;
  }
  return <>
    <div className="dl-ctas">
      <div className="dl-cta"><a className="dl-split dl-split-solo" href="#cli"><Icon name="terminal" size={18} />Cài bản dòng lệnh</a></div>
      {github}
    </div>
    <p className="dl-meta">Bộ cài cho Windows đang được chuẩn bị. Trong lúc chờ, bạn dùng được Peto Agent CLI ngay.</p>
  </>;
}

/** Nhãn phiên bản ở đầu trang: "v0.2.2-rc.5 · bản mới nhất" (bỏ phần ngày và số bản dựng của số phiên bản). */
function Pill({ release }: { release?: Extract<Release, { available: true }> }) {
  if (!release) return <span className="dl-pill dl-rise"><i />Bản xem trước</span>;
  const short = release.version.split('.').slice(0, 4).join('.');
  return <a className="dl-pill dl-rise" href={release.notes_url} target="_blank" rel="noreferrer">
    <i />v{short} · bản mới nhất<Icon name="arrow" size={13} /></a>;
}

/**
 * Cụm chữ tự gõ rồi xóa, lặp qua các việc Peto làm. Tắt hiệu ứng động thì đứng ở cụm đầu. Trình đọc màn hình đọc câu đầy
 * đủ ở thẻ ẩn bên cạnh, không đọc từng chữ đang gõ.
 */
function Typed({ words, motion }: { words: string[]; motion: boolean }) {
  const [text, setText] = useState(words[0]);
  useEffect(() => {
    setText(words[0]);
    if (!motion) return;
    let word = 0;
    let count = [...words[0]].length;
    let deleting = false;
    let timer = 0;
    const step = () => {
      const chars = [...words[word]];
      if (!deleting && count < chars.length) {
        count += 1;
        setText(chars.slice(0, count).join(''));
        timer = window.setTimeout(step, 62);
      } else if (!deleting) {
        deleting = true;
        timer = window.setTimeout(step, 2200);
      } else if (count > 0) {
        count -= 1;
        setText(chars.slice(0, count).join(''));
        timer = window.setTimeout(step, 34);
      } else {
        deleting = false;
        word = (word + 1) % words.length;
        timer = window.setTimeout(step, 240);
      }
    };
    timer = window.setTimeout(step, 0);
    return () => window.clearTimeout(timer);
  }, [words, motion]);
  return <span className="dl-typed" aria-hidden="true">{text}<i /></span>;
}

function Faq({ releases }: { releases: string | null }) {
  const items: Array<{ q: string; a: ReactNode }> = [
    { q: 'Có cần khóa API không?',
      a: 'Không bắt buộc. Bạn đăng nhập bằng tài khoản Peto Web rồi chọn Peto, Luna hay Haiku; Peto Agent tính chung mức dùng '
        + 'theo phiên 5 giờ và theo tuần với Peto Web. Nếu muốn, bạn vẫn thêm được khóa API riêng trong Settings → Models: DeepSeek, OpenAI, '
        + 'Anthropic, Kimi hay máy chủ tương thích OpenAI, Anthropic, Gemini.' },
    { q: 'Windows báo “Windows protected your PC” thì sao?',
      a: 'Bản xem trước chưa có chữ ký số nên Windows cảnh báo. Chọn “More info” rồi “Run anyway” để cài.' },
    { q: 'Có bản mới thì cập nhật thế nào?',
      a: <>Trên Windows, Peto Agent tự kiểm tra bản mới. Khi có, góc dưới bên trái của ứng dụng sẽ báo: bấm để tải, tải xong
        thì xác nhận khởi động lại. Bản cài trước ngày 7/11/2026 chưa có tính năng này, nên cần tải bộ cài mới ở đây và cài đè
        một lần. Các phiên làm việc và cài đặt của bạn vẫn giữ nguyên.
        {releases && <> <a className="dl-link" href={releases} target="_blank" rel="noreferrer">Xem mọi bản phát hành<Icon name="external" size={14} /></a></>}</> },
    { q: 'Dùng song song với DeepSeek Harness được không?',
      a: 'Được. Peto Agent giữ dữ liệu riêng ở ~/.peto-agent và không gửi thống kê sử dụng hay nội dung phản hồi về máy chủ của DeepSeek. '
        + 'Riêng khi bạn tự thêm khóa API DeepSeek và dùng model của họ, bản 0.4.0-rc.1.20261227.1 trở về trước gửi kèm nhật ký phiên '
        + 'và danh sách plugin đang bật cho DeepSeek. Nhật ký phiên tắt được ở Settings → General.' },
    { q: 'Có bản cho macOS không?', a: 'Sắp có. Hiện có bản Windows 10/11 64-bit và Peto Agent CLI.' },
  ];
  return <div className="dl-faq">
    {items.map(item => <details key={item.q} data-reveal="20">
      <summary>{item.q}<Icon name="chevron" size={16} /></summary>
      <p>{item.a}</p>
    </details>)}
  </div>;
}

export default function Download() {
  const [light, setLight] = useState(readLight);
  const [motion, toggleMotion] = useMotion();
  const scrolled = useScrolled();
  const state = useRelease();
  const page = useRef<HTMLDivElement>(null);
  useScrollMotion(page, motion);
  useEffect(() => { document.title = TITLE; }, []);

  const release = state.kind === 'ready' && state.release.available ? state.release : undefined;
  const primary = release ? primaryInstaller(release.installers) : undefined;
  const releases = state.kind === 'ready' ? state.release.releases_url : null;
  const repo = repoUrl(state);

  function toggleTheme() {
    setLight(!light);
    saveLight(!light);
  }

  return <div ref={page} className={`docs dl${light ? ' docs-light' : ''}${motion ? ' docs-motion' : ''}`}>
    <Waves options={light ? WAVES_LIGHT : WAVES_DARK} motion={motion} />
    <a href="#dl-main" className="docs-skip">Đến nội dung chính</a>
    <header className="docs-top" data-glass={scrolled ? '' : undefined}>
      <div className="docs-top-inner">
        <a className="docs-brand" href="/download/">
          <img src="/docs-assets/logo.webp" alt="" width="144" height="100" />
          <span>Peto</span><em>Agent</em>
        </a>
        <nav className="docs-top-links" aria-label="Liên kết chính">
          <a href="#tinh-nang">Tính năng</a>
          <a href="#cai-dat">Cài đặt</a>
          <a href="#hoi-dap">Hỏi đáp</a>
          <a href="/docs/">Hướng dẫn</a>
          {release && <a href={release.notes_url} target="_blank" rel="noreferrer">Có gì mới<Icon name="external" size={14} /></a>}
        </nav>
        <div className="docs-top-tools dl-tools">
          <Switch label="Hiệu ứng chuyển động" on={motion} icon={motion ? 'motion' : 'still'} onToggle={toggleMotion}
            className="docs-motion-switch" />
          <Switch label="Nền tối" on={!light} icon={light ? 'sun' : 'moon'} onToggle={toggleTheme} />
          <a className="docs-open" href={primary?.url ?? '#cli'}><Icon name="download" size={15} />Tải xuống</a>
        </div>
      </div>
    </header>

    <main id="dl-main">
      <section className="dl-hero">
        <div className="dl-wrap">
          <Pill release={release} />
          <h1 className="dl-rise" data-step="1">
            <span className="dl-sr">Peto Agent giúp bạn {TYPED.join(' ')}</span>
            <span className="dl-dim" aria-hidden="true">Peto Agent giúp bạn</span><br />
            <Typed words={TYPED} motion={motion} />
          </h1>
          <p className="dl-lead dl-rise" data-step="2">Trợ lý làm việc ngay trên máy bạn: đọc và sửa tệp, chạy lệnh, kiểm tra kết quả
            trong đúng thư mục dự án. Đăng nhập bằng tài khoản Peto, không cần khóa API.</p>
          <div className="dl-rise dl-hero-cta" data-step="3"><Hero state={state} /></div>
        </div>
      </section>

      <section className="dl-stats" aria-label="Peto Agent tóm tắt">
        <div className="dl-wrap">
          <div data-reveal="20"><b>3</b><span>model để chọn: Peto, Luna, Haiku</span></div>
          <div data-reveal="20"><b>0</b><span>khóa API phải nhập</span></div>
          <div data-reveal="20"><b>3</b><span>mức quyền do bạn quyết định</span></div>
        </div>
      </section>

      <section className="dl-block" aria-labelledby="xem-thu">
        <div className="dl-wrap">
          <div className="dl-head" data-reveal="20"><Eyebrow index="00" label="Xem thử" /><h2 id="xem-thu">Xem Peto Agent làm việc.</h2>
            <p>Một phiên thật: bạn nhờ sửa 2 test lỗi, Peto đọc mã, sửa 2 dòng, chạy lại test rồi báo 5/5 test đã qua.</p></div>
          <div className="dl-demo"><Frame shot={DEMO_SHOT} /></div>
        </div>
      </section>

      <FeatureRows />

      <section className="dl-block" id="cai-dat" aria-labelledby="cai-dat-title">
        <div className="dl-wrap">
          <div className="dl-head" data-reveal="20"><Eyebrow index="05" label="Cài đặt" /><h2 id="cai-dat-title">Cài trong ba bước.</h2></div>
          <ol className="dl-steps">
            <li data-reveal="30"><span className="dl-step-n">01</span><h3>Tải bộ cài</h3>
              <p>Bấm “Tải cho Windows” rồi mở tệp <code>.exe</code> vừa tải.</p></li>
            <li data-reveal="30"><span className="dl-step-n">02</span><h3>Nếu Windows cảnh báo</h3>
              <p>Bản xem trước chưa có chữ ký số, nên Windows có thể hiện hộp màu xanh. Chọn “More info” rồi “Run anyway”.</p>
              <SmartScreen /></li>
            <li data-reveal="30"><span className="dl-step-n">03</span><h3>Đăng nhập Peto</h3>
              <p>Mở Peto Agent, bấm “Sign in”, rồi bấm “Cho phép” trên Peto Web. Từ đó bạn giao việc được ngay.</p></li>
          </ol>
          <div className="dl-cli" id="cli" data-reveal="30">
            <div><h3>Thích dòng lệnh?</h3>
              <p>Bản dòng lệnh <code>peto</code> chạy trong terminal Windows, không cần Python, dùng chung phiên và tài khoản với ứng dụng. Mở PowerShell rồi dán:</p></div>
            <InstallCommand />
          </div>
        </div>
      </section>

      <section className="dl-block" id="hoi-dap" aria-labelledby="hoi-dap-title">
        <div className="dl-wrap dl-narrow">
          <div className="dl-head" data-reveal="20"><Eyebrow index="06" label="Hỏi đáp" /><h2 id="hoi-dap-title">Câu hỏi thường gặp.</h2></div>
          <Faq releases={releases} />
        </div>
      </section>

      <section className="dl-end">
        <div className="dl-wrap" data-reveal="40" data-blur="10">
          <h2>Sẵn sàng giao việc cho Peto?</h2>
          <p>Đăng nhập bằng tài khoản Peto, không cần khóa API, tự cập nhật khi có bản mới.</p>
          <div className="dl-end-row">
            {primary
              ? <a className="dl-solid" href={primary.url}><Icon name="download" size={18} />Tải cho {osName(primary)}</a>
              : <a className="dl-solid" href="#cli"><Icon name="terminal" size={18} />Cài bản dòng lệnh</a>}
            <a className="dl-ghost" href="/docs/">Đọc hướng dẫn</a>
          </div>
        </div>
      </section>
    </main>

    <footer className="dl-foot">
      <div className="dl-wrap">
        <a className="docs-brand" href="/"><img src="/docs-assets/logo.webp" alt="" width="144" height="100" /><span>Peto</span></a>
        <a href="/docs/">Hướng dẫn</a>
        <a href="/">Peto Web</a>
        {repo && <a href={repo} target="_blank" rel="noreferrer">GitHub</a>}
        <span className="dl-foot-credit">Dựng trên <a href={UPSTREAM} target="_blank" rel="noreferrer">DeepSeek Harness</a> · MIT ·
          nền sóng từ <a href={REACT_BITS} target="_blank" rel="noreferrer">React Bits</a></span>
      </div>
    </footer>
  </div>;
}
