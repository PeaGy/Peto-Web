import { useEffect, useRef, useState } from 'react';
import { UnauthorizedError } from '../../shared/api/api';
import { GitHubIcon } from '../../shared/ui/GitHubIcon';
import { LoadFailed, LoadingNote, Pending, SettingsGroup, SettingsIcon } from '../settings/settingsUi';
import { checkGitHub, connectGitHub, disconnectGitHub, listConnectors, type Connector } from './connectorApi';
import './connectors.css';

const RESULTS: Record<string, string> = {
  connected: 'Đã kết nối GitHub. Bạn có thể nhờ Peto đọc repo và kiểm tra GitHub Actions trong chat.',
  cancelled: 'Bạn đã hủy cấp quyền GitHub. Kết nối trước đó, nếu có, vẫn được giữ.',
  invalid: 'Phiên cấp quyền không còn hợp lệ. Hãy bấm Kết nối để bắt đầu lại.',
  failed: 'Chưa kết nối được GitHub. Hãy thử lại.',
};

/**
 * Nhóm "Kết nối" của Cài đặt → Dữ liệu và kết nối. Peto chỉ có một kết nối (GitHub) nên là một hàng với nút Quản lý, bấm
 * thì phần quản lý mở ngay bên dưới (24/12/2026; trước đó là một mục riêng với tab, ô tìm và bộ lọc).
 */
export default function ConnectorSettings({ open, result, onUnauthorized }: {
  open: boolean; result: string | null; onUnauthorized: () => void;
}) {
  const [github, setGithub] = useState<Connector | null>(null);
  const [selected, setSelected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(result ? RESULTS[result] : '');
  const [confirm, setConfirm] = useState(false);
  const [revision, setRevision] = useState(0);
  const alive = useRef(true);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; operation.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true); setError('');
    void listConnectors(controller.signal).then(data => {
      if (!controller.signal.aborted) setGithub(data.connectors.find(item => item.id === 'github') ?? null);
    }).catch(err => {
      if (controller.signal.aborted) return;
      if (err instanceof UnauthorizedError) onUnauthorized();
      else setError('Chưa tải được danh sách kết nối. Hãy thử lại.');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, revision, onUnauthorized]);

  async function run(action: 'connect' | 'check' | 'disconnect') {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(action); setError(''); setNotice('');
    try {
      if (action === 'connect') {
        const { authorize_url } = await connectGitHub(controller.signal);
        if (alive.current && !controller.signal.aborted) window.location.assign(authorize_url);
      } else if (action === 'check') {
        const updated = await checkGitHub(controller.signal);
        if (alive.current && !controller.signal.aborted) {
          setGithub(updated); setNotice('Kết nối GitHub đang hoạt động.');
        }
      } else {
        await disconnectGitHub(controller.signal);
        if (alive.current && !controller.signal.aborted) {
          setConfirm(false); setSelected(false); setRevision(value => value + 1);
          setNotice('Đã ngắt kết nối khỏi Peto. Bạn có thể gỡ quyền của ứng dụng trong cài đặt GitHub.');
        }
      }
    } catch (err) {
      if (!alive.current || controller.signal.aborted) return;
      if (err instanceof UnauthorizedError) onUnauthorized();
      else setError(err instanceof Error && !(err instanceof TypeError) ? err.message : 'Chưa xử lý được kết nối. Hãy thử lại.');
    } finally {
      operation.current = null;
      if (alive.current) setBusy('');
    }
  }

  const waiting = loading && !github;
  const status = github?.status ?? 'connected';
  const managing = selected && github && status !== 'not_connected';
  return <SettingsGroup title="Kết nối" className="connectors-settings">
    <LoadingNote on={waiting} label="Đang tải kết nối" />
    {notice && <p className="connectors-notice" role="status">{notice}</p>}
    {error && (github ? <p className="voice-error" role="alert">{error}</p> : <LoadFailed text={error} onRetry={() => setRevision(value => value + 1)} />)}
    {(waiting || github) && <div className="settings-row connector-row">
      <span className="connector-logo"><GitHubIcon size={22} /></span>
      <div className="settings-row-text">
        <span className="settings-row-label">GitHub</span>
        <Pending on={waiting} block width="180px"><span className="settings-row-desc">
          {status === 'connected' ? 'Đã kết nối' : status === 'reconnect' ? 'Cần kết nối lại' : 'Chưa kết nối · đọc repo, tệp và log GitHub Actions'}
          {github?.login && ` · @${github.login}`}
        </span></Pending>
      </div>
      <div className="settings-row-control"><Pending on={waiting} solid>
        {status !== 'connected' && <button type="button" className="settings-button" disabled={!!busy || !github?.configured} onClick={() => void run('connect')}>
          {busy === 'connect' ? 'Đang kết nối…' : status === 'reconnect' ? 'Kết nối lại' : 'Kết nối'}</button>}
        {status !== 'not_connected' && <button type="button" className={`settings-button${status === 'reconnect' ? ' quiet' : ''}`} aria-expanded={!!managing}
          aria-label="Quản lý GitHub" disabled={waiting} onClick={() => { setSelected(value => !value); setConfirm(false); }}>Quản lý</button>}
      </Pending></div>
    </div>}
    {github && !github.configured && <p className="settings-note connector-detail">Kết nối GitHub chưa được quản trị viên bật trên máy chủ.</p>}
    {managing && <div className="connector-detail" role="group" aria-label="Quản lý kết nối GitHub">
      <p>Peto chỉ đọc dữ liệu, không sửa tệp, bình luận hay chạy lại workflow. Repo chưa hiện thì bấm Quản lý repo để cấp quyền
        cho repo đó.</p>
      <div className="connector-actions">
        {github.install_url && <a className="settings-button settings-link" href={github.install_url} target="_blank" rel="noopener noreferrer">Quản lý repo <SettingsIcon name="external" size={14} /></a>}
        <button type="button" className="settings-button" disabled={!!busy} onClick={() => void run('check')}>{busy === 'check' ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}</button>
        {status === 'connected' && <button type="button" className="settings-button" disabled={!!busy || !github.configured} onClick={() => void run('connect')}>Kết nối lại</button>}
        {!confirm && <button type="button" className="settings-button danger" disabled={!!busy} onClick={() => setConfirm(true)}>Ngắt kết nối</button>}
      </div>
      {confirm && <><p>Ngắt kết nối GitHub khỏi Peto? Nội dung đã có trong chat vẫn được giữ.</p><div className="connector-actions">
        <button type="button" className="settings-button" disabled={!!busy} onClick={() => setConfirm(false)}>Giữ kết nối</button>
        <button type="button" className="settings-button danger" disabled={!!busy} onClick={() => void run('disconnect')}>{busy === 'disconnect' ? 'Đang ngắt…' : 'Xác nhận ngắt kết nối'}</button>
      </div></>}
    </div>}
  </SettingsGroup>;
}
