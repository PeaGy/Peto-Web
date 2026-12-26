import { useCallback, useEffect, useRef, useState, type FormEvent, type JSX } from 'react';
import type { AuthProvider, AuthState } from '../shared/api/api';
import {
  DISCORD_LOGIN_URL, GITHUB_LOGIN_URL, GOOGLE_LOGIN_URL, emailLoginStatus, enterEmailCode, sendEmailLink,
} from '../shared/api/api';
import { DiscordIcon, GitHubIcon, GoogleIcon } from './accountUi';
import { onSignedInElsewhere } from './emailLink';
import { lastLogin, loginStarted } from './lastLogin';
import { PlaneArt } from './LoginArt';

type LoginScreenProps = {
  auth: AuthState;
  authError: string | null;
  /** Đang đăng nhập cho Peto Agent (liên kết ?agent_code=): tiêu đề nói rõ để không tưởng mở nhầm trang. */
  forAgent?: boolean;
  /** Bấm một lối OAuth: nhớ bookmark chat trước khi trang chuyển đi. */
  onSignIn?: () => void;
  /** Đã đăng nhập bằng email: App đọc lại trạng thái, không chuyển trang. */
  onSignedIn?: () => Promise<void> | void;
};

type Step = 'email' | 'sent' | 'code';
type Message = { text: string; bad: boolean };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_LENGTH = 6;
/** Lúc chờ thư, hỏi máy chủ bấy nhiêu ms một lần, và thôi hỏi sau 15 phút (thư hết hạn sau 10 phút). */
const POLL_MS = 3000;
const POLL_FOR_MS = 15 * 60 * 1000;

/**
 * Trang đăng nhập một cột (chủ web chọn ngày 25/12/2026): Google, Discord và GitHub, rồi email không mật khẩu như Claude.
 * Gõ email → "Kiểm tra email của bạn" → bấm nút trong thư. Mở thư ở chính trình duyệt này thì trang tự vào; mở ở nơi
 * khác thì nơi đó hiện mã 6 số (EmailLinkScreen) và trang này tự chuyển sang ô "Nhập mã".
 */
export default function LoginScreen({ auth, authError, forAgent, onSignIn, onSignedIn }: LoginScreenProps) {
  const providers = auth.providers;
  const emailEnabled = auth.login_configured && providers?.email === true;
  const oauth = [
    providers?.google && { id: 'google', name: 'Google', href: GOOGLE_LOGIN_URL, icon: <GoogleIcon /> },
    providers?.discord !== false && { id: 'discord', name: 'Discord', href: DISCORD_LOGIN_URL, icon: <DiscordIcon /> },
    providers?.github && { id: 'github', name: 'GitHub', href: GITHUB_LOGIN_URL, icon: <GitHubIcon /> },
  ].filter((item): item is { id: AuthProvider; name: string; href: string; icon: JSX.Element } => !!item);

  const [previous] = useState(lastLogin);
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  // Mỗi lần gửi thư là một vòng chờ mới.
  const [round, setRound] = useState(0);
  // Đang gửi thư hay thử mã: câu trả lời của lần hỏi trạng thái lúc đó đã cũ, bỏ qua.
  const paused = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const address = email.trim();
  const waiting = step !== 'email';

  // Chuyển bước thì đưa con trỏ tới ô đầu của bước mới (hoặc tiêu đề). Lúc mới mở trang thì không: trên điện thoại bàn
  // phím bật lên sẽ che các nút.
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    const panel = panelRef.current;
    (panel?.querySelector<HTMLElement>('input') ?? panel?.querySelector<HTMLElement>('h2'))?.focus();
  }, [step]);

  const go = useCallback((next: Step, note: Message | null = null) => {
    setMessage(note);
    setCode('');
    setStep(next);
  }, []);

  // Máy chủ biết thư nào là của trình duyệt này qua cookie yêu cầu đặt lúc gửi thư.
  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    let checking = false;
    const check = async (force = false) => {
      if (stopped || checking || paused.current || (!force && document.visibilityState === 'hidden')) return;
      checking = true;
      try {
        const { state } = await emailLoginStatus();
        if (stopped || paused.current || state === 'waiting') return;
        if (state === 'code') {
          if (shownStep.current !== 'code') go('code');
          return;
        }
        stopped = true;
        if (state === 'signed_in') await onSignedIn?.();
        else if (state === 'elsewhere') {
          go('email', { text: 'Bạn đã đăng nhập ở nơi mở thư. Muốn vào cả ở đây thì gửi thư mới nhé.', bad: false });
        } else go('email', { text: 'Thư vừa rồi đã hết hạn. Gửi thư mới giúp mình nhé.', bad: true });
      } catch { /* Lần sau hỏi lại. */ } finally {
        checking = false;
      }
    };
    const timer = window.setInterval(() => void check(), POLL_MS);
    const deadline = window.setTimeout(() => { stopped = true; window.clearInterval(timer); }, POLL_FOR_MS);
    const unsubscribe = onSignedInElsewhere(() => void check(true));
    const onVisible = () => void check();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.clearTimeout(deadline);
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [waiting, round, go, onSignedIn]);

  /** Chạy một việc với máy chủ. Hỏng thì hiện lý do và trả về false. */
  async function run(work: () => Promise<void>, fallback: string): Promise<boolean> {
    paused.current = true;
    setBusy(true);
    setMessage(null);
    try {
      await work();
      return true;
    } catch (reason) {
      setMessage({ text: reason instanceof Error ? reason.message : fallback, bad: true });
      return false;
    } finally {
      paused.current = false;
      setBusy(false);
    }
  }

  function send(event?: FormEvent) {
    event?.preventDefault();
    if (!EMAIL_PATTERN.test(address)) {
      setMessage({ text: 'Email chưa đúng dạng. Kiểm tra lại giúp mình nhé.', bad: true });
      panelRef.current?.querySelector<HTMLElement>('input')?.focus();
      return;
    }
    void run(async () => {
      await sendEmailLink(address);
      setRound(value => value + 1);
      go('sent', waiting ? { text: 'Đã gửi lại thư.', bad: false } : null);
    }, 'Chưa gửi được thư. Thử lại nhé.');
  }

  async function enter(value: string) {
    if (busy) return;
    if (value.length !== CODE_LENGTH) {
      setMessage({ text: `Mã gồm ${CODE_LENGTH} số.`, bad: true });
      return;
    }
    const done = await run(async () => {
      const result = await enterEmailCode(value);
      if (result.state === 'expired') go('email', { text: result.message, bad: true });
      else await onSignedIn?.();
    }, 'Chưa kiểm tra được mã. Thử lại nhé.');
    if (!done) panelRef.current?.querySelector('input')?.select();
  }

  const note = message ?? (step === 'email' && authError ? { text: authError, bad: true } : null);
  const noteLine = note && (
    <p className={note.bad ? 'login-note login-note-bad' : 'login-note'} role={note.bad ? 'alert' : 'status'}>{note.text}</p>
  );
  const busyLabel = (text: string) => <><span className="login-spin" aria-hidden="true" />{text}</>;
  const tag = (short = false) => <span className="login-tag" aria-hidden="true">{short ? 'Lần trước' : 'Đã dùng lần trước'}</span>;
  const others = (
    <div className="login-links">
      {step === 'sent' && <button type="button" className="login-link" onClick={() => go('code')}>Nhập mã</button>}
      <button type="button" className="login-link" disabled={busy} onClick={() => send()}>
        {busy && step === 'sent' ? 'Đang gửi…' : 'Gửi lại thư'}
      </button>
      <button type="button" className="login-link" onClick={() => go('email')}>Dùng email khác</button>
    </div>
  );

  return (
    <div className="login">
      <div className="login-column">
        <h1>{forAgent ? 'Đăng nhập để kết\u00a0nối Peto\u00a0Agent' : 'Trò chuyện cùng Peto'}</h1>
        <div className="login-card">
          <img className="login-peek" src="/account-assets/peto-head.webp" width="112" height="76" alt="" draggable={false} />
          <div ref={panelRef} key={step} className={round || waiting ? 'login-step login-step-in' : 'login-step'}>
            {step === 'sent' && <>
              <PlaneArt />
              <h2 tabIndex={-1}>Kiểm tra email của bạn</h2>
              <p className="login-text">Bấm nút trong thư Peto vừa gửi tới <strong>{address}</strong></p>
              {noteLine}
              {others}
            </>}

            {step === 'code' && <>
              <h2>Nhập mã</h2>
              <p className="login-text">
                Nếu trang mở từ thư hiện mã {CODE_LENGTH} số, nhập mã đó ở đây. <strong>{address}</strong>
              </p>
              {noteLine}
              <form className="login-step" noValidate onSubmit={event => { event.preventDefault(); void enter(code); }}>
                <input className="login-input login-code-input" inputMode="numeric" autoComplete="one-time-code"
                  aria-label={`Mã ${CODE_LENGTH} số`} placeholder={`Mã ${CODE_LENGTH} số`} value={code} readOnly={busy}
                  aria-invalid={note?.bad === true}
                  onChange={event => {
                    // Dán "482 915" cũng được; đủ số thì gửi luôn, khỏi bấm nút.
                    const digits = event.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH);
                    setCode(digits);
                    setMessage(null);
                    if (digits.length === CODE_LENGTH) void enter(digits);
                  }} />
                <button className="login-button login-primary" type="submit" disabled={busy}>
                  {busy ? busyLabel('Đang vào…') : 'Vào Peto'}
                </button>
              </form>
              {others}
            </>}

            {step === 'email' && <>
              {noteLine}
              {/* Gọi /api/auth/me hỏng thì login_configured là false. Không có cờ này thì màn hình bày ra nút bấm không ăn
                  thua mà chẳng báo gì — đúng cái bẫy làm người ta tưởng nút Google bị thiếu. */}
              {auth.login_configured ? <>
                <div className="login-ways">
                  {oauth.map(item => (
                    <a key={item.id} className="login-button" href={item.href}
                      aria-label={`Tiếp tục với ${item.name}${previous === item.id ? ', đã dùng lần trước' : ''}`}
                      onClick={() => { loginStarted(item.id); onSignIn?.(); }}>
                      {item.icon}
                      {item.id === 'google' || oauth.length === 1 ? `Tiếp tục với ${item.name}` : item.name}
                      {previous === item.id && tag(item.id !== 'google')}
                    </a>
                  ))}
                </div>
                {emailEnabled && oauth.length > 0 && <div className="login-divider"><span>hoặc</span></div>}
                {emailEnabled && (
                  <form className="login-step" noValidate onSubmit={send}>
                    <div className="login-field">
                      <input className="login-input" type="email" autoComplete="email" placeholder="Email của bạn"
                        aria-label="Email" value={email} readOnly={busy} aria-invalid={message?.bad === true}
                        onChange={event => { setEmail(event.target.value); setMessage(null); }} />
                      {previous === 'email' && <>{tag()}<span className="sr-only">Đã dùng lần trước</span></>}
                    </div>
                    <button className="login-button login-primary" type="submit" disabled={busy}>
                      {busy ? busyLabel('Đang gửi thư…') : 'Tiếp tục bằng email'}
                    </button>
                  </form>
                )}
              </> : (
                <div className="error">Chưa kết nối được dịch vụ đăng nhập. Thử tải lại trang hoặc báo người quản trị nhé.</div>
              )}
              <p className="login-terms">
                Khi tiếp tục, bạn đồng ý với <a href="/docs/dieu-khoan/" target="_blank" rel="noreferrer">Điều khoản</a> và{' '}
                <a href="/docs/quyen-rieng-tu/" target="_blank" rel="noreferrer">Chính sách quyền riêng tư</a> của Peto.
              </p>
            </>}
          </div>
        </div>
      </div>
    </div>
  );
}
