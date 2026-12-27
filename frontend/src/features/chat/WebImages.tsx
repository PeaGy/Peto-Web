import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { ChatAttachment } from '../../shared/api/api';
import { NEW_TAB } from '../../shared/ui/newTab';
import ChatImageViewer from './ChatImageViewer';
import { safeSourceUrl } from './sourceData';
import { imageSite, type WebImage } from './webImageData';
import './webImages.css';

const SHOWN = 3;

/** Tên bài trong trình xem: bỏ phần tên trang ở cuối, vì tên trang đã đứng riêng. */
function pageTitle(image: WebImage): string {
  const site = imageSite(image);
  const cut = image.title.lastIndexOf('|');
  return (cut > 0 && image.title.slice(cut + 1).trim() === site ? image.title.slice(0, cut).trim() : image.title) || site;
}

function ImageLink({ url, alt }: { url: string; alt: string }) {
  const href = safeSourceUrl(url);
  return href ? <a href={href} {...NEW_TAB}>{alt || imageSite({ url: href, title: '' })}</a> : <>{alt}</>;
}

/**
 * Khung ảnh từ web trong câu trả lời, mẫu A chủ web chọn ngày 27/12/2026: một ảnh lớn bên trái, hai ảnh nhỏ bên phải, còn
 * nữa thì ghi "+1"; góc ảnh có tên trang. Bấm vào mở trình xem ảnh của Trò chuyện.
 */
export default function WebImages({ items, images, writing, inline = false }: {
  items: { url: string; alt: string }[]; images: Map<string, WebImage>;
  /** Còn đang viết: ảnh chưa được xác nhận hiện ô chờ thay vì link, và khung giữ sẵn ba ô. */
  writing: boolean;
  /** Ảnh nằm giữa chữ, trong bảng hay danh sách: một ô nhỏ. */
  inline?: boolean;
}) {
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  /** Ảnh đã tải xong; `true` là ảnh dọc. */
  const [ready, setReady] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [viewing, setViewing] = useState<number | null>(null);
  const unique = items.filter((item, index) => items.findIndex(other => other.url === item.url) === index);
  const found = unique.flatMap(item => {
    const image = images.get(item.url);
    return image && !failed.has(item.url) ? [{ ...image, title: item.alt || image.title }] : [];
  });
  const links = writing ? [] : unique.filter(item => !images.has(item.url));
  const waiting = writing ? Math.max(0, SHOWN - found.length) : 0;
  const slots = Math.min(SHOWN, found.length + waiting);
  const extra = found.length - SHOWN;
  const files: ChatAttachment[] = found.map(image => ({ id: image.url, name: pageTitle(image), mime: 'image/webp', kind: 'image',
    size: 0, url: `${image.src}?size=l` }));
  const open = (index: number) => {
    // Ảnh ngoài khung ("+1") chưa ai tải: lấy sẵn để vuốt tới là có ngay.
    for (const file of files.slice(SHOWN)) new Image().src = file.url;
    setViewing(index);
  };
  return <>
    {slots > 0 && <span className={`web-images${inline ? ' inline' : ''}`} data-count={slots} role="group" aria-label="Ảnh từ web">
      <span className="web-images-grid">
        {found.slice(0, SHOWN).map((image, index) => {
          const more = index === SHOWN - 1 && extra > 0;
          const site = imageSite(image);
          return <button type="button" key={image.url} className="web-image" title={image.title || site}
            aria-label={`Xem ảnh: ${image.title || site}${more ? `, còn ${extra} ảnh nữa` : ''}`} onClick={() => open(index)}>
            <img src={image.src} alt="" decoding="async" className={ready.has(image.url) ? `ready${ready.get(image.url) ? ' tall' : ''}` : undefined}
              onLoad={event => {
                const { naturalWidth, naturalHeight } = event.currentTarget;
                setReady(old => new Map(old).set(image.url, naturalHeight > naturalWidth * 0.9));
              }}
              onError={() => setFailed(old => new Set(old).add(image.url))} />
            <span className="web-image-site">{site}</span>
            {more && <span className="web-image-more">+{extra}</span>}
          </button>;
        })}
        {Array.from({ length: slots - Math.min(SHOWN, found.length) }, (_, index) => <span key={`cho-${index}`} className="web-image waiting" />)}
      </span>
      {!inline && <span className="web-images-note">Ảnh từ web</span>}
    </span>}
    {!slots && !links.length && !inline && <span className="web-images-note missing">Không tải được ảnh từ web.</span>}
    {links.length > 0 && <span className="web-image-links">{links.map(item => <span key={item.url}><ImageLink {...item} /></span>)}</span>}
    {viewing !== null && files[viewing] && createPortal(<ChatImageViewer images={files} index={viewing} onIndexChange={setViewing}
      onClose={() => setViewing(null)} label="Xem ảnh từ web" origin={{ label: imageSite(found[viewing]), href: found[viewing].url }} />, document.body)}
  </>;
}
