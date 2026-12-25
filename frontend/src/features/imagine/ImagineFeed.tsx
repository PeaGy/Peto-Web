import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { imaginePending, imagineSources, type ImagineJob } from '../../shared/api/api';
import { placeTiles } from './masonry';
import PictureTile from './PictureTile';
import StudioIcon from './studioIcons';

export type SubmissionPreview = Pick<ImagineJob, 'prompt' | 'aspect_ratio'> & { n: number; sourceUrl?: string };
export const jobCount = (job: ImagineJob) => Math.min(4, Math.max(1, job.n ?? job.images.length));
/** Ảnh quá dài hoặc quá dẹt vẫn chừa đủ chỗ cho chữ và không chiếm cả cột. */
const bounded = (ratio: number) => Math.min(2.4, Math.max(.42, ratio));
function fixedRatio(aspect: string) {
  const [width, height] = aspect.split(':').map(Number);
  return width > 0 && height > 0 ? width / height : null;
}

/**
 * Lưới "Ảnh của bạn" (25/12/2026): mỗi ảnh một ô đúng tỉ lệ, mới nhất trước. Lượt đang chạy, đang chờ và lượt chưa xong đứng
 * ngay trong lưới tại chỗ ảnh sẽ hiện. Các việc của từng lượt (Dùng lại mô tả, Tạo thêm, Xóa) nằm trong khung xem ảnh.
 */
export default function ImagineFeed({ jobs, sending, columns, paused, disconnected, pendingOrder, cancellingId, reuseDisabled, onOpen, onCancel, onReuse, onDelete }: {
  jobs: ImagineJob[];
  sending: SubmissionPreview | null;
  columns: number;
  paused: boolean;
  disconnected: boolean;
  /** Lượt của mình đang chạy và đang chờ, theo thứ tự sẽ chạy. */
  pendingOrder: ImagineJob[];
  cancellingId: string | null;
  reuseDisabled: boolean;
  onOpen: (job: ImagineJob, index: number) => void;
  onCancel: (job: ImagineJob) => void;
  onReuse: (job: ImagineJob) => void;
  onDelete: (job: ImagineJob) => void;
}) {
  // Chỉ dùng khi máy chủ chưa gửi kích thước và lượt để tỉ lệ Tự động.
  const [measured, setMeasured] = useState<Record<string, number>>({});
  const measure = (key: string) => (ratio: number) => setMeasured(previous => previous[key] === ratio ? previous : { ...previous, [key]: ratio });
  const waitingOrder = pendingOrder.filter(job => job.status === 'queued');
  const tiles: { key: string; ratio: number; draw: (style: CSSProperties) => ReactNode }[] = [];
  if (sending) for (let index = 0; index < sending.n; index += 1) {
    const auto = fixedRatio(sending.aspect_ratio) === null;
    tiles.push({ key: `sending-${index}`, ratio: fixedRatio(sending.aspect_ratio) ?? measured.sending ?? 1, draw: style => <PictureTile key={`sending-${index}`}
      style={style} prompt={sending.prompt} index={index} sourceUrl={sending.sourceUrl} paused={paused} onRatio={auto && !index ? measure('sending') : undefined}>
      {!index && <div className="tile-wait"><span role="status">Đang gửi yêu cầu…</span></div>}
    </PictureTile> });
  }
  for (const job of jobs) {
    const pending = imaginePending(job);
    const chosen = fixedRatio(job.aspect_ratio);
    if (job.status === 'failed' || job.status === 'unknown') {
      tiles.push({ key: job.id, ratio: columns > 2 ? 1 : .72, draw: style => <li key={job.id} data-job-id={job.id} className="tile-failed" style={style}>
        <div><strong>{job.prompt}</strong><p>{job.error || 'Chưa có kết quả cho lượt này.'}{job.status === 'unknown' && ' Lượt này không được tự gửi lại.'}</p></div>
        <button type="button" className="tile-reuse" disabled={reuseDisabled} onClick={() => onReuse(job)}>Dùng lại mô tả</button>
        <button type="button" className="tile-cancel" aria-label={'Xóa lượt ảnh: ' + job.prompt} data-tip="Xóa" onClick={() => onDelete(job)}><StudioIcon name="trash" /></button>
      </li> });
      continue;
    }
    const waiting = job.status === 'queued';
    const ahead = pendingOrder.findIndex(item => item.id === job.id);
    const slots = pending ? Math.max(jobCount(job), job.images.length) : job.images.length;
    for (let index = 0; index < slots; index += 1) {
      const image = job.images[index], key = `${job.id}-${index}`;
      const sizeKey = image?.id ?? job.id;
      const known = image?.width && image.height ? image.width / image.height : chosen;
      tiles.push({ key, ratio: known ?? measured[sizeKey] ?? measured[job.id] ?? 1, draw: style => <PictureTile key={key} jobId={job.id} style={style}
        image={image} prompt={job.prompt} index={index} paused={paused || disconnected || waiting}
        sourceUrl={pending ? imagineSources(job)[0]?.url : undefined} onOpen={() => onOpen(job, index)}
        onRatio={known === null && (image || !index) ? measure(sizeKey) : undefined}>
        {!image && !index && <div className="tile-wait">
          {waiting && !disconnected && <strong>Đang chờ · thứ {waitingOrder.findIndex(item => item.id === job.id) + 1}</strong>}
          <span role="status">{disconnected ? 'Đang kết nối lại…' : waiting ? (ahead > 0 ? `Chờ ${ahead} lượt phía trước` : 'Đang chờ đến lượt…') : `Đang tạo ${jobCount(job)} ảnh…`}</span>
          {!waiting && <JobElapsed createdAt={job.status === 'running' ? job.updated_at ?? job.created_at : job.created_at} />}
        </div>}
        {!image && !index && waiting && <button type="button" className="tile-cancel" disabled={cancellingId === job.id} aria-label={'Bỏ lượt đang chờ: ' + job.prompt}
          data-tip={cancellingId === job.id ? 'Đang bỏ…' : 'Bỏ lượt'} onClick={() => onCancel(job)}><StudioIcon name="close" /></button>}
      </PictureTile> });
    }
  }
  const { places, rows, tallest } = placeTiles(tiles.map(tile => bounded(tile.ratio)), columns);
  return <div className="feed"><ul className="feed-tiles" aria-label="Ảnh của bạn" style={{ '--columns': columns, '--rows': rows, '--tallest': tallest } as CSSProperties}>
    {tiles.map((tile, index) => tile.draw({ '--column': places[index].column, '--above': places[index].above, '--sum': places[index].sum, aspectRatio: bounded(tile.ratio) } as CSSProperties))}
  </ul></div>;
}

function JobElapsed({ createdAt }: { createdAt: number | null }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!createdAt) return null;
  const elapsed = Math.max(0, Math.floor(now / 1000 - createdAt));
  return <span className="imagine-elapsed" aria-label={`Đã chờ ${elapsed} giây`}>{elapsed < 60 ? `${elapsed} giây` : `${Math.floor(elapsed / 60)} phút ${elapsed % 60} giây`}</span>;
}
