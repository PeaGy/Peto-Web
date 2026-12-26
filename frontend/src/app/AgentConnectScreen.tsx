import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  UnauthorizedError, answerAgentDevice, getAgentDevice, type AccountUser, type AgentDevicePending,
} from '../shared/api/api';
import { AccountAvatar, accountSubtitle } from './accountUi';
import { forgetAgentCode } from './agentCode';
import { ComputerArt, HourglassArt } from './LoginArt';

/** App Peto Agent trên Windows đăng ký liên kết này; mở nó là đưa cửa sổ app lên trước (peto-harness, desktop/main.ts). */
const OPEN_APP_URL = 'dsh://open';

type Props = {
  code: string;
  user?: AccountUser;
  /** Rời trang này để vào Peto Web. */
  onClose: () => void;
  onUnauthorized: () => void;
  /** Đăng xuất để vào bằng tài khoản khác; mã vẫn còn nên đăng nhập xong thì quay lại đây. */
  onSwitchAccount: () => Promise<void>;
};

type View =
  | { kind: 'loading' }
  | { kind: 'ready'; device: AgentDevicePending }
  | { kind: 'allowed' | 'denied' | 'expired' }
  | { kind: 'failed'; error: string };

const timeOf = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

/**
 * Trang mở từ nút đăng nhập của Peto Agent, app hay terminal (chủ web chọn mẫu ngày 26/12/2026): hỏi cho phép, rồi báo
 * quay lại Peto Agent như Claude. Là một <dialog> phủ kín màn hình để phần app phía sau vẫn dựng như thường, đóng lại là
 * dùng được ngay.
 */
export default function AgentConnectScreen({ code, user, onClose, onUnauthorized, onSwitchAccount }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setView({ kind: 'loading' });
    getAgentDevice(code, controller.signal)
      .then(device => {
        if (!controller.signal.aborted) setView(device ? { kind: 'ready', device } : { kind: 'expired' });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof UnauthorizedError) return onUnauthorized();
        setView({ kind: 'failed', error: reason instanceof Error ? reason.message : 'Chưa kiểm tra được yêu cầu. Thử lại nhé.' });
      });
    return () => controller.abort();
  }, [code, tries, onUnauthorized]);

  // Đổi màn thì đưa con trỏ tới tiêu đề, để trình đọc màn hình đọc màn mới.
  useEffect(() => { titleRef.current?.focus(); }, [view.kind]);

  async function run(work: () => Promise<void>, fallback: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (reason) {
      if (reason instanceof UnauthorizedError) return onUnauthorized();
      setError(reason instanceof Error ? reason.message : fallback);
    } finally {
      setBusy(false);
    }
  }

  const answer = (allow: boolean) => run(async () => {
    const found = await answerAgentDevice(code, allow);
    // Trả lời rồi thì mã hết tác dụng: quên luôn, để tải lại trang không báo "hết hạn".
    forgetAgentCode();
    setView({ kind: !found ? 'expired' : allow ? 'allowed' : 'denied' });
  }, 'Chưa gửi được lựa chọn. Thử lại nhé.');

  const title = (text: string) => <h1 ref={titleRef} id="agent-connect-title" tabIndex={-1}>{text}</h1>;
  const home = <button className="login-button" type="button" onClick={onClose}>Về Peto Web</button>;
  let content: ReactNode;
  if (view.kind === 'loading') {
    content = <>{title('Kết nối Peto Agent')}<p className="login-text" role="status">Đang kiểm tra yêu cầu…</p></>;
  } else if (view.kind === 'ready') {
    content = <>
      {title('Cho Peto Agent dùng tài khoản này?')}
      <div className="agent-connect-card">
        <div className="agent-connect-row">
          <AccountAvatar user={user} size={36} />
          <p><strong>{user?.display_name || 'Tài khoản của bạn'}</strong><span>{accountSubtitle(user)}</span></p>
          <button type="button" className="login-link" aria-label="Đổi tài khoản" disabled={busy}
            onClick={() => void run(onSwitchAccount, 'Chưa đăng xuất được. Thử lại nhé.')}>Đổi</button>
        </div>
        <div className="agent-connect-row">
          <span className="agent-connect-icon"><LaptopIcon /></span>
          <p>
            <strong>{view.device.name}</strong>
            {/* Bản peto cũ in mã ra terminal và dặn so với web, nên mã vẫn nằm ở dòng phụ. */}
            <span>Yêu cầu lúc {timeOf(view.device.requested_at)} · mã {view.device.user_code}</span>
          </p>
        </div>
      </div>
      <p className="login-text">Máy này sẽ dùng model và mức dùng của bạn. Ngắt lúc nào cũng được trong Cài đặt → Tài khoản.</p>
      <div className="agent-connect-answers">
        <button className="login-button" type="button" disabled={busy} onClick={() => void answer(false)}>Từ chối</button>
        <button className="login-button login-primary" type="button" disabled={busy} onClick={() => void answer(true)}>
          {busy ? 'Đang gửi…' : 'Cho phép'}
        </button>
      </div>
      {error && <p className="login-note login-note-bad" role="alert">{error}</p>}
      <p className="login-support">Chỉ cho phép nếu chính bạn vừa đăng nhập từ Peto Agent.</p>
    </>;
  } else if (view.kind === 'allowed') {
    const windows = /Windows/.test(navigator.userAgent);
    content = <>
      <ComputerArt />
      {title('Đã kết nối Peto Agent')}
      <p className="login-text">Quay lại Peto Agent để bắt đầu. Bạn đóng trang này được rồi.</p>
      <div className="login-actions">
        {windows && <a className="login-button login-primary" href={OPEN_APP_URL}>Mở Peto Agent</a>}
        {home}
      </div>
    </>;
  } else if (view.kind === 'failed') {
    content = <>
      {title('Chưa kiểm tra được yêu cầu')}
      <p className="login-text" role="alert">{view.error}</p>
      <div className="login-actions">
        <button className="login-button login-primary" type="button" onClick={() => setTries(value => value + 1)}>Thử lại</button>
        {home}
      </div>
    </>;
  } else {
    const denied = view.kind === 'denied';
    content = <>
      {denied ? <ComputerArt refused /> : <HourglassArt />}
      {title(denied ? 'Đã từ chối kết nối' : 'Yêu cầu này đã hết hạn')}
      <p className="login-text">
        {denied ? 'Máy đó không vào được tài khoản của bạn. Nếu bấm nhầm, hãy đăng nhập lại từ Peto Agent.'
          : 'Mỗi yêu cầu dùng được một lần, trong 10 phút. Hãy đăng nhập lại từ Peto Agent để có yêu cầu mới.'}
      </p>
      <div className="login-actions">{home}</div>
    </>;
  }

  return <dialog ref={dialogRef} className="login agent-connect" aria-labelledby="agent-connect-title"
    onCancel={event => {
      event.preventDefault();
      // Đang hỏi thì phải trả lời bằng nút, để không ai bỏ dở một yêu cầu lạ mà tưởng đã từ chối.
      if (view.kind !== 'ready' && view.kind !== 'loading') onClose();
    }}>
    <div className="login-brand">
      <img src="/docs-assets/logo.webp" width="38" height="26" alt="" draggable={false} />
      Peto
    </div>
    <div className="login-notice">{content}</div>
  </dialog>;
}

function LaptopIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5.5 5.5h13a1 1 0 0 1 1 1V16h-15V6.5a1 1 0 0 1 1-1ZM2.5 19h19" />
  </svg>;
}
