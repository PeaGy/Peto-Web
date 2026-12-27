import { EditIcon } from '../../shared/ui/EditIcon';
import { createContext, memo, useContext, useMemo, useRef, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import { normalizeMath } from '../../shared/markdown/mathMarkdown';
import { useMarkdownPlugins, useMathRenders } from '../../shared/markdown/markdownExtras';
import { closePendingFormula, findPendingFormula, rehypeGrowingFormula } from './growingFormula';
import { DiagramCard } from '../diagrams/DiagramCard';
import { hastText } from '../diagrams/diagrams';
import DocumentArtifactCard from '../documents/DocumentArtifactCard';
import MessageAttachments from './MessageAttachments';
import { MessageLink } from './LinkChip';
import WebSources, { safeSources } from './WebSources';
import { CitationGroup, remarkCitations } from './Citations';
import WorkTimeline from './WorkTimeline';
import ResearchCard, { ResearchReport } from './ResearchCard';
import { ResearchIcon } from './ComposerMenu';
import './researchCard.css';
import type { Message, WebSource } from '../../shared/api/api';
import CodeBlock from './CodeBlock';
import MarkdownTable from './MarkdownTable';
import ResponseActions, { VersionArrows, type ResponseVariants } from './ResponseActions';
import { CheckIcon, CopyIcon } from './messageUtilityIcons';
import { useMessageCopy } from './useMessageCopy';
import { mergeDisplaySources } from './sourceActivity';
import { QuoteExcerpt } from './QuotedFollowup';
import UserPlainText from './UserPlainText';
import UserMessageFold from './UserMessageFold';
import { useStreamingText } from './useStreamingText';
import { splitMarkdownBlocks } from '../../shared/markdown/markdownBlocks';
import { FADE_LIMIT, rehypeFadeWords } from './fadeWords';
import { healStreamingMarkdown } from './healStreamingMarkdown';
import WebImages from './WebImages';
import { joinImageLines, remarkWebImages, webImages, type WebImage } from './webImageData';
import { NEW_TAB } from '../../shared/ui/newTab';

const MarkdownRuntime = createContext<{ sources: WebSource[]; images: Map<string, WebImage>; writing: boolean; user: boolean }>({ sources: [], images: new Map(), writing: false, user: false });

// Stable component identities preserve code collapse/wrap/copy state when a stream ends or sources arrive.
const MARKDOWN_COMPONENTS: Components = {
  table: function Table({ children }) {
    const { writing } = useContext(MarkdownRuntime);
    return <MarkdownTable pending={writing}>{children}</MarkdownTable>;
  },
  td: ({ node, children }) => <td className={hastText(node).length > 30 ? 'wide' : undefined}>{children}</td>,
  cite: function Cite({ node, children }) {
    const { sources, writing } = useContext(MarkdownRuntime);
    const refs = node?.properties?.['dataCitationRefs'] ?? node?.properties?.['data-citation-refs'];
    if (typeof refs !== 'string') return <cite>{children}</cite>;
    try { return <CitationGroup refs={JSON.parse(refs)} sources={sources} writing={writing} />; }
    catch { return <cite>{children}</cite>; }
  },
  figure: function Figure({ node, children }) {
    const { images, writing } = useContext(MarkdownRuntime);
    const list = node?.properties?.['dataWebImages'] ?? node?.properties?.['data-web-images'];
    const open = node?.properties?.['dataWriting'] ?? node?.properties?.['data-writing'];
    if (typeof list !== 'string') return <figure>{children}</figure>;
    return <figure className="web-images-figure" data-web-images={list}><WebImages items={JSON.parse(list)} images={images} writing={writing && Boolean(open)} /></figure>;
  },
  img: function Image({ src, alt }) {
    const { images, writing } = useContext(MarkdownRuntime);
    return typeof src === 'string' ? <WebImages items={[{ url: src, alt: alt ?? '' }]} images={images} writing={writing} inline /> : <>{alt}</>;
  },
  a: function Link({ node, children, href }) {
    const { user } = useContext(MarkdownRuntime);
    return user && href && hastText(node) === href && /^https?:\/\//i.test(href)
      ? <MessageLink href={href} />
      : <a href={href} {...NEW_TAB}>{children}</a>;
  },
  pre: function Pre({ node, children }) {
    const { writing } = useContext(MarkdownRuntime);
    const code = node?.children?.[0];
    const names = code?.type === 'element' && Array.isArray(code.properties?.className)
      ? code.properties.className.map(String) : [];
    const tag = names.find(name => name.startsWith('language-'));
    if (tag === 'language-mermaid') return <DiagramCard source={hastText(code)} pending={writing} />;
    return <CodeBlock language={tag ? tag.slice('language-'.length) : ''} source={hastText(code)}>{children}</CodeBlock>;
  },
};

type MarkdownPlugins = NonNullable<import('react-markdown').Options['remarkPlugins']>;

/** Một khối Markdown của câu trả lời đang chạy: chữ và plugin không đổi thì không dựng lại. */
const MarkdownBlock = memo(function MarkdownBlock({ text, remarkPlugins, rehypePlugins }: {
  text: string; remarkPlugins: MarkdownPlugins; rehypePlugins: MarkdownPlugins;
}) {
  return <Markdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={MARKDOWN_COMPONENTS}>{text}</Markdown>;
});

function UserMessageCopy({ text }: { text: string }) {
  const { state, label, copy } = useMessageCopy();
  return <button type="button" className={`user-message-copy${state === 'done' ? ' done' : ''}`}
    aria-label={`${label} tin nhắn`} onClick={() => void copy(text)}>
    {state === 'done' ? <CheckIcon /> : <CopyIcon />}
  </button>;
}


export const ChatMessage = memo(function ChatMessage({ message, live, writing, onPreview, onRetry, onRegenerate, variants, onJumpQuote, onOpenPage, onOpenSources, sourceIndex = 0, sourcesExpanded, actionsDisabled, editor, researchLabel }: {
  message: Message; live: boolean; writing: boolean;
  /** Tin của người dùng mở một lượt Nghiên cứu sâu: nhãn xanh trước câu hỏi, như ChatGPT. */
  researchLabel?: boolean;
  actionsDisabled?: boolean; editor?: ReactNode; onRetry?: () => void;
  onRegenerate?: (messageId: number) => void; variants?: ResponseVariants;
  onJumpQuote?: (messageId: number) => void; onOpenPage?: (documentId: string) => void;
  onOpenSources?: (index: number) => void; sourceIndex?: number; sourcesExpanded?: boolean;
  onPreview: (item: { id: string; version: number }) => void;
}) {
  const hasUserAttachments = message.role === 'user' && Boolean(message.attachments?.length);
  const user = message.role === 'user';
  const contentRef = useRef<HTMLDivElement>(null);
  const sources = useMemo(() => safeSources(message.sources), [message.sources]);
  const exportSources = useMemo(() => mergeDisplaySources(message.sources, message.work?.web), [message.sources, message.work?.web]);
  const complete = message.id !== undefined && !message.local && !message.stopped && message.status !== 'incomplete'
    && (!message.turn_state || message.turn_state === 'complete');
  // Câu trả lời đang chạy: chữ vẽ thưa theo độ nặng (useStreamingText); xong lượt thì hiện đủ ngay.
  const shownContent = useStreamingText(message.content, writing && !user);
  // Công thức đang viết dở ở cuối được đóng tạm để vẽ dần (growingFormula.ts, 5/12/2026). Làm trên chữ gốc, trước
  // normalizeMath, vì bước đó coi `$` chưa đóng là dấu tiền tệ.
  const pendingFormula = useMemo(() => writing && !user ? findPendingFormula(shownContent) : null, [writing, user, shownContent]);
  const renders = useMathRenders(pendingFormula !== null);
  const formula = useMemo(() => closePendingFormula(shownContent, pendingFormula, renders), [shownContent, pendingFormula, renders]);
  const text = useMemo(() => formula.text ? normalizeMath(joinImageLines(formula.text)) : "", [formula.text]);
  const images = useMemo(() => webImages(message.sources), [message.sources]);
  // Peto chạy xong mà không viết gì (ví dụ được bảo "đừng trả lời"): lượt hoàn tất, chỉ ghi một dòng mờ.
  const silent = message.role === 'assistant' && complete && !live && !writing && !message.content.trim()
    && !message.artifacts?.length;
  const { remarkPlugins, rehypePlugins } = useMarkdownPlugins(text);
  // Marker nguồn còn dở chỉ có thể nằm ở cuối chữ, tức khối cuối: chỉ khối đó nhận `writing`. Các khối trước giữ nguyên
  // plugin khi lượt xong, nên không phải dựng lại.
  const citationPlugins = useMemo(() => ({
    done: [...remarkPlugins, [remarkCitations, { sources, writing: false }], [remarkWebImages, { writing: false }]] as MarkdownPlugins,
    live: [...remarkPlugins, [remarkCitations, { sources, writing: true }], [remarkWebImages, { writing: true }]] as MarkdownPlugins,
  }), [remarkPlugins, sources]);
  const runtime = useMemo(() => ({ sources, images, writing, user }), [sources, images, writing, user]);
  // Khối cuối có công thức tạm: sau KaTeX, công thức cuối của khối mang lớp `math-growing` (hiện mờ tới khi xong).
  // Hai khối cuối của câu trả lời đang chạy có chữ hiện dần (fadeWords.ts); khối áp chót giữ thêm một nhịp để từ cuối của
  // nó kịp hiện hết.
  const fadingPlugins = useMemo(() => [...rehypePlugins, rehypeFadeWords] as MarkdownPlugins, [rehypePlugins]);
  const growingPlugins = useMemo(() => [...rehypePlugins, rehypeGrowingFormula] as MarkdownPlugins, [rehypePlugins]);
  const growingFadingPlugins = useMemo(() => [...growingPlugins, rehypeFadeWords] as MarkdownPlugins, [growingPlugins]);
  // Câu trả lời chia khối (28/11/2026, ý từ vercel/streamdown): mỗi khối giữ nguyên khi chữ của nó không đổi, nên mảnh chữ
  // mới chỉ dựng lại khối cuối, và lúc xong lượt cũng chỉ khối cuối đổi. Tin nhắn vẽ lại vì đồng hồ "Đang làm" hay mảnh
  // chữ đang chờ thì React bỏ qua cả phần Markdown.
  // Khối cuối của câu trả lời đang chạy được vá Markdown viết dở (healStreamingMarkdown, 5/12/2026): `**đậm` hiện đậm
  // ngay thay vì hiện dấu sao thô. Các khối trước đã trọn vẹn nên không đổi.
  const assistantMarkdown = useMemo(() => {
    if (user) return null;
    const blocks = splitMarkdownBlocks(text);
    return <MarkdownRuntime.Provider value={runtime}>
      {blocks.map((block, index) => {
        const live = writing && index === blocks.length - 1;
        const fading = writing && index >= blocks.length - 2 && block.length <= FADE_LIMIT;
        const growing = live && formula.growing;
        return <MarkdownBlock key={index} text={live ? healStreamingMarkdown(block) : block}
          remarkPlugins={live ? citationPlugins.live : citationPlugins.done}
          rehypePlugins={growing ? (fading ? growingFadingPlugins : growingPlugins) : fading ? fadingPlugins : rehypePlugins} />;
      })}
    </MarkdownRuntime.Provider>;
  }, [user, runtime, citationPlugins, rehypePlugins, growingPlugins, growingFadingPlugins, fadingPlugins, formula.growing, text, writing]);
  const content = message.content ? <div ref={contentRef} className={`message-markdown${hasUserAttachments ? ' user-message-text' : ''}`} data-message-content>
    {user ? <UserMessageFold text={message.content}><UserPlainText text={message.content} /></UserMessageFold>
      : assistantMarkdown}
  </div> : null;
  // Lượt Nghiên cứu sâu đã xong và báo cáo đã lưu thành tài liệu Word: chữ báo cáo nằm trong thẻ báo cáo (giai đoạn 3),
  // thẻ tài liệu thường của tệp đó không hiện thêm.
  const research = message.work?.research;
  const reportArtifact = research?.phase === 'done' && research.document && !live && !writing
    ? message.artifacts?.find(item => item.id === research.document?.id && item.version === research.document?.version)
    : undefined;
  return (<article aria-label={message.role === 'user' ? 'Bạn' : 'Peto'} data-message-id={message.id} data-role={message.role} data-streaming={writing || live || undefined} aria-busy={!user && (writing || live) || undefined}data-quoteable={user ? undefined : complete} className={`bubble ${message.role}${hasUserAttachments ? ' chat-user-message' : ''}${editor ? ' editing' : ''}`}>
              {message.attachments && message.attachments.length > 0 && (
                <MessageAttachments attachments={message.attachments} sent={message.role === 'user'} />
              )}
              {message.role === "assistant" && message.work?.research ? (
                <ResearchCard research={message.work.research} live={live || writing} />
              ) : message.role === "assistant" && message.work ? (
                <WorkTimeline work={message.work} live={live} startedAt={message.workStartedAt} answering={Boolean(message.content)} />
              ) : null}
              {user && message.quoted_source && <QuoteExcerpt quote={message.quoted_source} onJump={onJumpQuote} onOpenPage={onOpenPage} />}
              {user && researchLabel && <div className="research-label"><ResearchIcon size={15} />Nghiên cứu sâu</div>}
              {editor || (reportArtifact ? <ResearchReport artifact={reportArtifact} onOpen={onPreview}>{content}</ResearchReport> : content)}
              {/* Chưa viết chữ nào thì hàng tìm web của khối trên đã cho biết. */}
              {message.role === "assistant" && (!live || message.content || research) && <WebSources sources={message.sources} web={message.work?.web}
                onOpen={() => onOpenSources?.(sourceIndex)} expanded={sourcesExpanded} />}
              {message.artifacts?.filter(artifact => artifact !== reportArtifact).map(artifact => <DocumentArtifactCard key={`${artifact.id}-${artifact.version}`} artifact={artifact} onOpen={onPreview} />)}
              {silent && <p className="message-status message-silent">Peto không viết gì cho lượt này.</p>}
              {message.stopped ? <p className="message-stopped">Đã dừng theo yêu cầu của bạn.</p>
                : message.status === "incomplete" && <p className="message-status">{message.turn_outcome === 'process_restarted'
                  ? 'Lượt bị ngắt khi máy chủ khởi động lại.'
                  : message.turn_state === 'timeout' ? 'Lượt đã hết thời gian chờ. Câu trả lời chưa hoàn tất.'
                  : message.turn_state === 'running' ? 'Lượt này vẫn đang được xử lý.'
                  : 'Câu trả lời chưa hoàn tất'}</p>}
              {message.role === "assistant" && (message.content || message.stopped || onRetry || variants || silent) && (
                <ResponseActions text={message.content} sources={exportSources} messageId={message.id} contentRef={contentRef}
                  stopped={message.stopped} onRetry={onRetry} onRegenerate={complete ? onRegenerate : undefined} variants={variants}
                  disabled={actionsDisabled || live || writing} />
              )}
              {!writing && !editor && message.role === 'user' && <span className="user-message-actions">
                {message.id && <button type="button" aria-label="Sửa tin nhắn" data-tip disabled={actionsDisabled} data-revise={message.id}><EditIcon /></button>}
                {message.content.trim() && <UserMessageCopy text={message.content} />}
                {variants && <VersionArrows variants={variants} busy={actionsDisabled} group="Phiên bản tin nhắn" previous="Bản trước của tin nhắn" next="Bản sau của tin nhắn" />}
              </span>}
            </article>);
});

