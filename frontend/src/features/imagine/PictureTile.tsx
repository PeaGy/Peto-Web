import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ImagineImage } from '../../shared/api/api';
import { HeartIcon } from './ImagineLibrary';
import './pictureTile.css';

export const thumbOf = (image: ImagineImage) => `/api/library/thumbs/imagine/${encodeURIComponent(image.id)}`;

/** Một ô trong lưới. Giữ cùng ô từ lúc chờ tới khi kết quả đã tải xong; không giả lập tiến độ AI. */
export default function PictureTile({ image, sourceUrl, prompt, index, paused, style, jobId, onOpen, onRatio, children }: {
  image?: ImagineImage;
  /** Ảnh nguồn làm nền mờ trong lúc chờ. */
  sourceUrl?: string;
  prompt: string;
  index: number;
  paused: boolean;
  style: CSSProperties;
  jobId?: string;
  onOpen?: () => void;
  /** Tỉ lệ đọc từ ảnh đã hiện (ảnh kết quả, hoặc ảnh nguồn khi còn chờ). */
  onRatio?: (ratio: number) => void;
  children?: ReactNode;
}) {
  const picture = useRef<HTMLImageElement>(null);
  const version = useRef(0);
  const [loaded, setLoaded] = useState('');
  const [failed, setFailed] = useState(false);
  // Ảnh nhỏ hỏng thì thử ảnh gốc một lần rồi mới báo lỗi; "Tải lại ảnh" làm lại từ đầu, không gửi lượt tạo mới.
  const [full, setFull] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const url = image?.url;
  const src = image && (full ? image.url : thumbOf(image));
  useEffect(() => { setFull(false); }, [url]);
  useEffect(() => {
    const token = ++version.current;
    setFailed(false);
    const node = picture.current;
    if (!node || !url) return;
    const error = () => { if (version.current === token) { if (full) setFailed(true); else setFull(true); } };
    const ready = async () => {
      try {
        if (node.decode) await node.decode();
        if (version.current !== token || !(node.naturalWidth > 0)) return;
        setLoaded(url);
        if (node.naturalHeight > 0) onRatio?.(node.naturalWidth / node.naturalHeight);
      } catch { error(); }
    };
    node.addEventListener('load', ready);
    node.addEventListener('error', error);
    if (node.complete) { if (node.naturalWidth > 0) void ready(); else error(); }
    return () => { version.current++; node.removeEventListener('load', ready); node.removeEventListener('error', error); };
  }, [url, full, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = !!url && loaded === url && !failed;
  return <li className="generation-tile" data-job-id={jobId} data-pending={!image} data-ready={ready} data-failed={failed} data-paused={paused} style={style}>
    <div className="generation-surface" aria-hidden="true">
      {!image && <>
        {sourceUrl && <img className="generation-source" src={sourceUrl} alt="" onLoad={event => {
          const { naturalWidth, naturalHeight } = event.currentTarget;
          if (naturalWidth && naturalHeight) onRatio?.(naturalWidth / naturalHeight);
        }} />}
        <span className="generation-grain" />
        <span className="generation-drift"><span /><span /><span /></span>
      </>}
    </div>
    {image && <button type="button" className="generation-result" aria-label={`Xem ảnh ${index + 1}: ${prompt}`} onClick={onOpen}>
      <img ref={picture} key={`${attempt}-${full}`} src={src} alt="" loading="lazy" decoding="async" />
      <span className="tile-caption" aria-hidden="true">{prompt}</span>
    </button>}
    {image?.liked && <span className="tile-liked" role="img" aria-label="Đã thích"><HeartIcon filled /></span>}
    {failed && <div className="generation-image-error"><span>Chưa tải được ảnh</span><button type="button" onClick={() => {
      setFailed(false); setFull(false); setLoaded(''); setAttempt(value => value + 1);
    }}>Tải lại ảnh</button></div>}
    {children}
  </li>;
}
