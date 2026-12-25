import { useEffect, useRef, useState, type ReactNode } from 'react';
import { openEmailLink, type EmailLinkResult } from '../shared/api/api';
import { LoadingIndicator } from '../shared/ui/LoadingIndicator';
import { announceSignedIn } from './emailLink';
import { HourglassArt, LockArt } from './LoginArt';

const SUPPORT = 'support@peagy.com';

type Props = {
  token: string;
  /** Trình duyệt này đang đăng nhập sẵn (ví dụ bấm lại một thư đã dùng). */
  signedIn: boolean;
  /** Đã đăng nhập: App đọc lại trạng thái đăng nhập. */
  onSignedIn: () => Promise<void> | void;
  /** Xong việc với đường dẫn này: vào app, hoặc về trang đăng nhập khi chưa đăng nhập. */
  onDone: () => void;
};

type View = { kind: 'checking' } | EmailLinkResult | { kind: 'failed'; error: string };

// StrictMode chạy effect hai lần; mỗi token chỉ gửi đúng một yêu cầu đầu tiên.
const firstAnswers = new Map<string, Promise<EmailLinkResult>>();

const timeOf = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

/**
 * Trang mở từ nút trong thư, như Claude (chủ web chọn ngày 25/12/2026). Mở ở chính trình duyệt đã gõ email thì vào Peto
 * luôn. Mở ở nơi khác thì hiện mã 6 số để nhập ở nơi đang chờ, hoặc "Đăng nhập ở đây" cho riêng trình duyệt này. Đường
 * dẫn quá 10 phút, đã dùng hay đã bị thư mới thay thì có trang riêng.
 */
export default function EmailLinkScreen({ token, signedIn, onSignedIn, onDone }: Props) {
  const [view, setView] = useState<View>({ kind: 'checking' });
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [tries, setTries] = useState(0);
  const codeRef = useRef<HTMLParagraphElement>(null);

  async function show(result: EmailLinkResult) {
    if (result.kind !== 'signed_in') {
      setView(result);
      return;
    }
    announceSignedIn();
    await onSignedIn();
    onDone();
  }

  const fail = (reason: unknown) =>
    setView({ kind: 'failed', error: reason instanceof Error ? reason.message : 'Chưa mở được đường dẫn. Thử lại nhé.' });

  useEffect(() => {
    let alive = true;
    let request = firstAnswers.get(token);
    if (!request) {
      request = token ? openEmailLink(token) : Promise.resolve({ kind: 'expired' });
      firstAnswers.set(token, request);
    }
    request.then(result => alive ? show(result) : undefined).catch((reason: unknown) => { if (alive) fail(reason); });
    return () => { alive = false; };
    // show/fail chỉ đổi state của chính trang này.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, tries]);

  async function signInHere() {
    setBusy(true);
    try {
      await show(await openEmailLink(token, true));
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(false);
    }
  }

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      // Trình duyệt trong ứng dụng thư hay chặn chép: bôi đen sẵn mã để chép bằng tay.
      if (codeRef.current) window.getSelection()?.selectAllChildren(codeRef.current);
    }
  }

  if (view.kind === 'checking') return <LoadingIndicator variant="screen" label="Đang đăng nhập" />;

  const page = (children: ReactNode) => (
    <div className="login">
      <div className="login-brand">
        <img src="/docs-assets/logo.webp" width="38" height="26" alt="" draggable={false} />
        Peto
      </div>
      <div className="login-notice">{children}</div>
    </div>
  );

  if (view.kind === 'code') {
    return page(<>
      <LockArt />
      <h1>Dùng mã này để vào</h1>
      <p className="login-text">
        Nhập mã ở nơi bạn vừa yêu cầu đăng nhập: {view.device}, lúc {timeOf(view.requestedAt)}.
      </p>
      <p ref={codeRef} className="login-code">{view.code}</p>
      <div className="login-actions">
        <button className="login-button login-primary" type="button" onClick={() => void copy(view.code)}>
          {copied ? 'Đã chép' : 'Chép mã'}
        </button>
        <button className="login-button" type="button" disabled={busy} onClick={() => void signInHere()}>
          {busy ? 'Đang vào…' : 'Đăng nhập ở đây'}
        </button>
      </div>
    </>);
  }

  if (view.kind === 'failed') {
    return page(<>
      <h1>Chưa mở được đường dẫn</h1>
      <p className="login-text" role="alert">{view.error}</p>
      <div className="login-actions">
        <button className="login-button login-primary" type="button"
          onClick={() => { firstAnswers.delete(token); setView({ kind: 'checking' }); setTries(value => value + 1); }}>
          Thử lại
        </button>
      </div>
    </>);
  }

  return page(<>
    <HourglassArt />
    <h1>Đường dẫn này đã hết hạn</h1>
    <p className="login-text">
      {signedIn ? 'Không sao, trình duyệt này đang đăng nhập Peto rồi.'
        : 'Mỗi đường dẫn dùng được một lần, trong 10 phút. Nếu bạn nhận nhiều thư, mở thư mới nhất nhé.'}
    </p>
    <div className="login-actions">
      <button className="login-button login-primary" type="button" onClick={onDone}>
        {signedIn ? 'Mở Peto' : 'Gửi thư mới'}
      </button>
    </div>
    {!signedIn && <p className="login-support">Vẫn không vào được? Viết cho <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a></p>}
  </>);
}
