import { useCallback, useEffect, useRef, useState } from 'react';
import { UnauthorizedError } from '../../shared/api/api';
import { percentLabel, resetLabel } from '../settings/usageView';
import { AdminForbiddenError, getAdminUsage, grantAdminUsageReset, setAdminUsageTier, type AdminGrokPool, type AdminUsage, type AdminUsageAccount } from './adminApi';

const PROVIDERS: Record<string, string> = { discord: 'Discord', google: 'Google', github: 'GitHub', email: 'Email' };

function Meter({ value }: { value: number }) {
  const tone = value >= 100 ? 'full' : value >= 80 ? 'high' : '';
  return <span className="adm-usage-meter" aria-hidden="true"><span className={tone} style={{ width: `${Math.min(100, value)}%` }} /></span>;
}

/** Hạn mức Grok thật của cả web (10/12/2026): phần trăm, giờ đặt lại, từng sản phẩm và mốc tạm dừng người dùng. */
function GrokPool({ pool }: { pool: AdminGrokPool }) {
  if (pool.error || pool.percent === null) {
    return <p className="adm-grok-pool adm-grok-pool-error">Chưa đọc được hạn mức Grok{pool.error ? `: ${pool.error}` : '.'}</p>;
  }
  return <div className="adm-grok-pool">
    <div className="adm-grok-pool-head">
      <span>Hạn mức Grok của cả web <b>{percentLabel(pool.percent)}</b></span>
      {pool.resets_at && <span className="adm-grok-pool-reset">Đặt lại {resetLabel(pool.resets_at)}</span>}
    </div>
    <span className="adm-usage-meter adm-grok-pool-meter" aria-hidden="true">
      <span className={pool.percent >= 100 ? 'full' : pool.percent >= 80 ? 'high' : ''} style={{ width: `${Math.min(100, pool.percent)}%` }} />
    </span>
    <small>
      {pool.products.map(item => `${item.name} ${percentLabel(item.percent)}`).join(' · ') || 'Chưa có sản phẩm nào dùng tuần này'}
      {pool.guard_percent > 0 ? ` · tới ${Math.round(pool.guard_percent)}% thì tạm dừng mọi tài khoản không phải chủ web` : ' · chỉ theo dõi, không chặn'}
    </small>
  </div>;
}

/**
 * /admin → Mức dùng theo tài khoản (bước 2 của pool hằng tuần, 10/12/2026): tài khoản đã dùng trong 7 ngày, có hạng Plus
 * hoặc còn lượt đặt lại; chủ web đổi hạng và tặng lượt đặt lại 7 ngày. Chỉ phần trăm, giống trang của người dùng.
 */
export function AdminUsageCard({ onUnauthorized, onForbidden }: { onUnauthorized: () => void; onForbidden: () => void }) {
  const [data, setData] = useState<AdminUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const version = useRef(0);

  const load = useCallback(async () => {
    const current = ++version.current;
    try {
      const next = await getAdminUsage();
      if (current === version.current) { setData(next); setError(null); }
    } catch (err) {
      if (current !== version.current) return;
      if (err instanceof UnauthorizedError) onUnauthorized();
      else if (err instanceof AdminForbiddenError) onForbidden();
      else setError(err instanceof Error ? err.message : 'Chưa tải được mức dùng.');
    }
  }, [onUnauthorized, onForbidden]);

  useEffect(() => { void load(); }, [load]);

  async function act(account: AdminUsageAccount, action: () => Promise<void>, done: string) {
    setBusy(account.owner);
    setNotice(null);
    try {
      await action();
      setNotice(done);
      await load();
    } catch (err) {
      if (err instanceof UnauthorizedError) return onUnauthorized();
      setNotice(err instanceof Error ? err.message : 'Chưa làm được. Thử lại nhé.');
    } finally {
      setBusy(null);
    }
  }

  const aside = data && <span className="adm-usage-global">
    {data.global.limited ? <>Mức chung đã dùng <b>{percentLabel(data.global.used_percent)}</b></> : 'Không giới hạn chung'}
    {!data.enforced && ' · đang chỉ đo'}
  </span>;
  const label = (key: string) => data?.tiers.find(tier => tier.key === key)?.label ?? key;

  return <section className="adm-card adm-usage">
    <header><h2>Mức dùng theo tài khoản</h2>{aside}</header>
    {data?.grok_pool && <GrokPool pool={data.grok_pool} />}
    {error ? <p className="adm-empty" role="alert">{error}</p>
      : !data ? <p className="adm-empty">Đang tải…</p>
      : !data.accounts.length ? <p className="adm-empty">Chưa tài khoản nào dùng trong 7 ngày qua.</p>
      : <div className="adm-table-wrap"><table className="adm-table" aria-label="Mức dùng theo tài khoản">
        <thead><tr>
          <th scope="col">Tài khoản</th><th scope="col">Hạng</th><th scope="col">Tuần này</th><th scope="col">Phiên</th>
          <th scope="col">Đặt lại</th><th scope="col">Lượt đặt lại</th>
        </tr></thead>
        <tbody>{data.accounts.map(account => <tr key={account.owner}>
          <th scope="row"><span className="adm-usage-name">{account.name}<small>{PROVIDERS[account.provider] ?? account.provider}</small></span></th>
          <td>{account.unlimited ? 'Chủ web' : <select aria-label={`Hạng của ${account.name}`} value={account.tier} disabled={busy !== null}
            onChange={event => void act(account, () => setAdminUsageTier(account.owner, event.target.value as 'basic' | 'plus'),
              `Đã đổi ${account.name} sang hạng ${label(event.target.value)}.`)}>
            {data.tiers.map(tier => <option key={tier.key} value={tier.key}>{tier.label}</option>)}
          </select>}</td>
          <td><span className="adm-usage-cell"><Meter value={account.used_percent} />{percentLabel(account.used_percent)}</span></td>
          <td>{percentLabel(account.session_percent)}</td>
          <td>{account.resets_at ? resetLabel(account.resets_at) : '—'}</td>
          <td>{account.unlimited ? '—' : <span className="adm-usage-cell">
            {account.open_resets > 0 && <small>còn {account.open_resets}</small>}
            <button type="button" className="adm-usage-gift" disabled={busy !== null}
              onClick={() => void act(account, () => grantAdminUsageReset(account.owner, 7), `Đã tặng ${account.name} một lượt đặt lại, dùng trong 7 ngày.`)}>
              Tặng 1 lượt
            </button>
          </span>}</td>
        </tr>)}</tbody>
      </table></div>}
    {notice && <p className="adm-usage-notice" role="status">{notice}</p>}
  </section>;
}
