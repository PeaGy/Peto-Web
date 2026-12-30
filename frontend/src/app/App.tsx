import { usePreferencesPersistence } from './usePreferencesPersistence';
import LoginScreen from './LoginScreen';
import EmailLinkScreen from './EmailLinkScreen';
import AgentConnectScreen from './AgentConnectScreen';
import { forgetAgentCode, takeAgentCode } from './agentCode';
import { forgetEmailToken, takeEmailToken } from './emailLink';
import { loginFinished, loginStarted } from './lastLogin';
import { forgetChatLogin, rememberChatLogin, rememberCompanionLogin, takeChatLogin } from './chatLoginReturn';
import { BrowserRouter, useLocation, useNavigate } from 'react-router';
import { AIRI_COMPANION_URL, appPath, appView, chatId, chatRoute, companionSettingsPage, imageRoute, legacyPath, libraryRoute, libraryTab, openAiriCompanion, VIEW_PATHS, projectId, projectRoute } from './routes';
import Sidebar from './Sidebar';
import { useSidebarKeyboard } from './useSidebarKeyboard';
import { ChatReplyStatus } from '../features/chat/ChatReplyStatus';
import { useProjects } from '../features/projects/useProjects';
import ProjectsPage from '../features/projects/ProjectsPage';
import LibraryPage from '../features/library/LibraryPage';
import { showMatch } from '../features/search/searchText';
import type { SearchItem } from '../features/search/searchApi';
import type { LibraryItem } from '../features/library/libraryApi';
import { isPage } from '../features/documents/documentApi';
import { projectActions, renderProjectDialogs, useProjectDialogs, type ProjectActionsContext } from '../features/projects/projectDialogs';
import ProjectChatHeader from '../features/projects/ProjectChatHeader';
import { ConversationTitleButton, ShareButton } from './ChatHeaderActions';
import ComposerProjectPicker from '../features/projects/ComposerProjectPicker';
import { ChatMessage } from '../features/chat/ChatMessage';
import { Notice } from '../shared/ui/Notice';
import { disconnectStream, useReplyRecovery } from '../features/chat/useReplyRecovery';
import { ReplyRecoveryNotice } from '../features/chat/ReplyRecoveryNotice';
import { Greeting } from '../features/chat/Greeting';
import { LoadingIndicator } from '../shared/ui/LoadingIndicator';
import { SidebarIcon } from './navigationIcons';
import { PetoAvatar, AccountAvatar, accountSubtitle } from './accountUi';
import { EFFORTS, readStoredTheme, readStoredCollapsed, type ThemeChoice, type AppView } from './preferences';
import { isReducedMotion, readMotionChoice, type MotionChoice } from '../shared/motion';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import '../shared/styles/styles.css';
import { DiagramContext } from "../features/diagrams/DiagramCard";
import { diagramBlocks } from "../features/diagrams/diagrams";
import { loadCompanion, loadImagine, loadSettings, preload, usePreloadWhenIdle } from './lazyViews';
import AccountMenu from "./AccountMenu";
import SettingsDialog, { CLOSED_SETTINGS, type SettingsSection } from "../features/settings/SettingsDialog";
import { takeSettingsLink } from "../features/settings/settingsLink";
import UsageNotice from "../features/settings/UsageNotice";
import { useCompanionShell } from './useCompanionShell';
import { useSearchShortcut } from './useSearchShortcut';
import { useSettingsMenu } from './useSettingsMenu';
import Composer from "../features/chat/Composer";
import AiNote from '../features/chat/AiNote';
import EmojiMenu from '../shared/emoji/EmojiMenu';
import { useCompact } from '../shared/useCompact';
import { printConversation, saveConversationMarkdown } from "../features/chat/responseExport";
import { opensDisclosure } from "../features/chat/disclosure";
import ChatFileDropZone from '../features/chat/ChatFileDropZone';
import { useChatDrafts } from '../features/chat/useChatDrafts';
import { listDocuments } from '../features/documents/documentApi';
import { useRightPanel } from '../features/panel/useRightPanel';
import { OPENINGS } from '../features/panel/NewTabView';
import { useComposerDock } from '../features/chat/useComposerDock';
import { useDraftFileActions } from '../features/chat/useDraftFileActions';
import { editDraftNotice, useEditDraftCheck, type EditDraftNoticeContext } from '../features/chat/useEditDraftCheck';
import { CHAT_SELECTION_ERROR, useChatSelection } from '../features/chat/useChatSelection';
import { newChatContext, type NewChatContext } from '../features/chat/chatDrafts';
import { renderConversationDialogs, renderFeatureViews } from './appViews';
import { useConversationList, useRefreshConversations, useTitlePolling } from './useConversationList';
import { renderAppSettings, type AppSettingsContext } from './appSettings';
import RightPanel, { RightPanelIcon } from '../features/panel/RightPanel';
import { takeConnectorResult } from '../features/connectors/connectorApi';
import { sendChatTurn, stopChatTurn, type ActiveReply, type ChatRevision, type ChatTurnContext, type StopTicket } from '../features/chat/chatTurn';
import { sentTexts } from '../features/chat/sentHistory';
import { useLiveChat } from '../features/chat/useLiveChat';
import JumpButton from '../features/chat/JumpButton';
import { QuoteSelection } from '../features/chat/QuotedFollowup';
import { validReplyVariants } from '../features/chat/replyVariants';
import type { DraftQuote, PageQuote } from '../features/chat/chatDrafts';
import TooltipLayer from '../shared/ui/TooltipLayer';
import {
  UnauthorizedError,
  deleteConversation,
  isConversation,
  getAppInfo,
  getAuthState,
  getMessages,
  updateConversation,
  logout,
  researchAction,
  type AppInfo,
  type AuthState,
  type Conversation,
  type Message,
  type ReplyVariant,
  type ReplyVariants,
  type WebSearchMode,
} from "../shared/api/api";


// Rê chuột lên mục Companion khi Companion là bản AIRI: không có gì của React để tải trước.
const noPreload = () => {};

// Old messages keep their rendered Markdown while the draft or current reply changes.
export default function App() {
  // Đồng bộ URL cùng state của tab; các animation hiện có vẫn do component quản lý.
  return <BrowserRouter useTransitions={false}><AppContent /></BrowserRouter>;
}

function AppContent() {
  const location = useLocation();
  const navigate = useNavigate();
  const view = appView(appPath(location));
  // Đang ở /companion/settings/…: tab vẫn là Companion (thanh bên sáng mục Companion), nhưng sân khấu nhường chỗ cho trang cài đặt.
  const companionSettingsView = view === 'companion' ? companionSettingsPage(appPath(location)) : null;
  const routedConversationId = chatId(location.pathname);
  const viewRef = useRef(view);
  viewRef.current = view;
  // URL cũ đổi ngay trên entry hiện tại; không dựng lại các tab khi đổi địa chỉ.
  useLayoutEffect(() => {
    const path = legacyPath(location);
    if (path) navigate({ pathname: path, search: window.location.search }, { replace: true, state: location.state });
  }, [location, navigate]);
  const [auth, setAuth] = useState<AuthState | null>(null);
  // Companion bản AIRI (cờ của máy chủ, từ 15/11/2026): Companion là trang riêng ở /companion/, Companion React không
  // được dựng và mã của nó không được tải. Cờ tắt thì mọi thứ như cũ.
  const airiCompanion = auth?.companion_airi === true;
  const authChecked = useRef(false);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  // Trang mở từ nút đăng nhập trong thư (/#email_token=…).
  const [emailToken, setEmailToken] = useState<string | null>(takeEmailToken);
  // Nút đăng nhập của Peto Agent mở liên kết mang ?agent_code=; mã được giữ qua lúc đăng nhập chuyển hướng.
  const [agentCode, setAgentCode] = useState<string | null>(takeAgentCode);
  const [connectorResult] = useState<string | null>(takeConnectorResult);
  // Liên kết ?settings=<mục> (Peto Agent bản desktop mở ?settings=agent): mở Cài đặt ở mục đó sau khi vào app.
  const [settingsLink, setSettingsLink] = useState<SettingsSection | null>(takeSettingsLink);

  const conversationList = useConversationList();
  const { conversations, loadingList, resetList } = conversationList;
  const [activeProjectId, setActiveProjectId] = useState<string|null>(null);
  const activeProjectRef = useRef(activeProjectId);
  activeProjectRef.current = activeProjectId;
  const projectDialogs = useProjectDialogs();
  const { projectBusy, setProjectEdit, setProjectName, setProjectError, setProjectMenu, setMoveTarget, reset: resetProjectDialogs } = projectDialogs;
  const [searchOpen, setSearchOpen] = useState(false);
  // fromTitle: menu mở từ tên hội thoại trên thanh trên (4/12/2026), để nút đó báo aria-expanded.
  const [conversationMenu, setConversationMenu] = useState<{item:Conversation; left:number; top:number; fromTitle?:boolean} | null>(null);
  const [renameTarget, setRenameTarget] = useState<Conversation | null>(null);
  const [renameText, setRenameText] = useState('');
  const [editTarget, setEditTarget] = useState<Message | null>(null);
  const [editText, setEditText] = useState('');
  const [retryAvailable, setRetryAvailable] = useState(false);
  const retryRevision = useRef<ChatRevision | undefined>(undefined);
  const [metadataBusy, setMetadataBusy] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;
  const [archived, setArchived] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const messageRowsRef = useRef(messages);
  messageRowsRef.current = messages;
  const submitRevisionRef = useRef<((revision: ChatRevision) => Promise<void>) | null>(null);
  const { panel: rightPanel, panelSession, panelActions, sourcesIndex, closeSources, openSources, documentRefresh,
    setDocumentRefresh, diagramApi, resetPanels } = useRightPanel(view, conversationId);
  const [webSearch, setWebSearch] = useState<WebSearchMode>("auto");
  // Nhãn Nghiên cứu sâu trên khung nhập (5/12/2026): chỉ cho tin kế tiếp, chỉ với model Peto.
  const [research, setResearch] = useState(false);

  const [streaming, setStreaming] = useState(false);
  // Một luồng đang chạy giữ tin riêng khi Back mở hội thoại khác; không hủy yêu cầu AI.
  const replyRef = useRef<ActiveReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Lời báo hết mức dùng đang hiện phía trên ô nhắn (UsageNotice): ô nhắn khóa gửi và lỗi 429 trùng lời không hiện lần nữa.
  const [usageBlocked, setUsageBlocked] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);
  useSidebarKeyboard(sidebarOpen, sidebarRef, closeSidebar);
  const [collapsed, setCollapsed] = useState(readStoredCollapsed);
  /** Nút mở thanh bên ở góc trên bên trái mỗi trang: máy tính thì bỏ thu gọn, điện thoại thì mở ngăn kéo. */
  const openSidebar = useCallback(() => { if (window.innerWidth > 720) setCollapsed(false); else setSidebarOpen(true); }, []);
  // Thu gọn thì nút vừa bấm bị ẩn theo thanh bên: chuyển tiêu điểm sang nút mở của trang, và ngược lại.
  const wasCollapsed = useRef(collapsed);
  useLayoutEffect(() => {
    if (wasCollapsed.current === collapsed) return;
    wasCollapsed.current = collapsed;
    const active = document.activeElement;
    if (active !== document.body && !active?.closest('.sidebar, .menu-btn')) return;
    const next = collapsed ? [...document.querySelectorAll<HTMLElement>('.menu-btn')].find(button => button.getClientRects().length)
      : sidebarRef.current?.querySelector<HTMLElement>('.sidebar-toggle');
    next?.focus({ preventScroll: true });
  }, [collapsed]);
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  // Riêng với `error`: danh sách bên trái cũng ghi vào `error`, có khi đè lên lý do cuộc này không mở được.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Conversation | null>(null);
  // Bảng Chia sẻ thả xuống dưới nút Chia sẻ trên thanh trên: top/right là chỗ đặt bảng (4/12/2026).
  const [shareTarget, setShareTarget] = useState<{item:Conversation; top:number; right:number} | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Hội thoại nhập vai cũ đang mở: chế độ nhập vai bỏ ngày 2026-10-18, các hội thoại ấy chỉ còn để xem.
  const [legacyRoleplay, setLegacyRoleplay] = useState(false);
  const readOnly = archived || legacyRoleplay;
  const localReplyVisible = streaming && Boolean(replyRef.current && isSelectedReply(replyRef.current));
  // Mã các lượt tab này tự gửi: đồng bộ trực tiếp (useLiveChat) bỏ qua chúng.
  const ownRequests = useRef(new Set<string>());
  const rootContext = newChatContext(location.state, auth?.user?.id ?? '');
  const draftConversationId = view === 'chat' ? routedConversationId : conversationId;
  const { draft, setDraft, draftFiles, setDraftFiles, draftQuote, setDraftQuote, editDrafts, saveEdit, resolveEdit,
    snapshotDraft, acceptDraft, holdDraft, releaseDraft, clearDrafts,
    removeConversationDraft, removeProjectDraft } = useChatDrafts(auth?.authenticated && auth.user ? {
      ownerId: auth.user.id, conversationId: draftConversationId,
      projectId: view === 'chat' && !routedConversationId ? rootContext.projectId : activeProjectId,
    } : null, authChecked.current ? auth?.authenticated : undefined);
  const latestEdit = editDrafts.at(-1);
  const [showJump, setShowJump] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [held, setHeld] = useState(false);
  const [theme, setTheme] = useState<ThemeChoice>(readStoredTheme);
  const [motion, setMotion] = useState<MotionChoice>(readMotionChoice);
  const { characterMotion, changeCharacterMotion, characters, characterIds, sceneRequest, playerRequest, setPlayerRequest,
    companionVisited, setCompanionVisited, localVoice, openHearingSettings, openCompanionSettings, openCompanionCards, openCharacters,
    openScenes, openPlayer } = useCompanionShell(view, navigate, companionSettingsView);
  const { settings, setSettings, settingsOpen, closeSettings, accountMenu, setAccountMenu, accountRef, closeAccountMenu, dropAccountMenu,
    toggleAccountMenu, openFromAccountMenu } = useSettingsMenu(auth?.authenticated, connectorResult, settingsLink, setSettingsLink,
    setSidebarOpen);
  const [imageVisited, setImageVisited] = useState(view === "imagine");
  useEffect(() => {
    if (view === 'imagine') setImageVisited(true);
    if (view === 'companion' && !airiCompanion) setCompanionVisited(true);
    setSidebarOpen(false);
  }, [view, airiCompanion]);
  useSearchShortcut(streaming, setSearchOpen);

  const abortRef = useRef<AbortController | null>(null);
  const stopTicketRef = useRef<StopTicket | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const loadRef = useRef<AbortController | null>(null);
  const loadVersion = useRef(0);
  const nearBottom = useRef(true);
  /** scrollTop ở sự kiện cuộn trước, để biết lần cuộn này đi lên (người dùng rời đáy) hay không. */
  const lastScrollTop = useRef(0);
  /**
   * Thôi bám đáy vì người dùng vừa mở một mục trong tin nhắn (28/11/2026, như followPaused của assistant-ui). Chỉ chính
   * người dùng cuộn về đáy (con lăn, vuốt, phím, kéo thanh cuộn: ``userScrolled``) hay bấm "Tin mới nhất" mới gỡ; lần cuộn
   * do trình duyệt neo nội dung khi mục mở ra thì không.
   */
  const followPaused = useRef(false);
  const userScrolled = useRef(false);
  const messagesRef = useRef<HTMLDivElement>(null);
  const editBoxRef = useRef<HTMLTextAreaElement>(null);
  /** Thứ cần mở sau khi tới cuộc trò chuyện (từ Thư viện hay ô Tìm kiếm): một tin nhắn (kèm chữ đã tìm), một tài liệu, trang
   * trống mới, hoặc chữ đặt sẵn vào ô nhắn của cuộc mới. `arrivals` tăng để chạy lại cả khi cuộc đó đang mở sẵn. */
  const [arrivals, setArrivals] = useState(0);
  const arrival = useRef<{ conversationId: string | null; messageId?: number; find?: string; draft?: string; document?: Parameters<typeof panelActions.openDocument>[0] | 'new' } | null>(null);
  // Bấm ‹ › dưới câu trả lời (22/11/2026, như ChatGPT và Claude): chỉ câu trả lời đổi tại chỗ. Mỗi bản là một hội thoại
  // riêng chép cùng các tin phía trên, nên tải ngầm bản kia rồi thay tin nhắn, giữ mép trên câu trả lời đứng yên
  // (anchorTop: khoảng cách tới đỉnh khung tin nhắn) thay vì xóa trắng khung, hiện "Đang mở" rồi cuộn tới.
  const variantSwap = useRef<{ conversationId: string; messageId: number; anchorTop: number | null; loaded: boolean } | null>(null);
  // Lần thay tin nhắn đó không bám đáy: câu trả lời ở cuối mà dài hơn thì vẫn giữ mép trên, không cuộn xuống.
  const keepScroll = useRef(false);
  // Gửi tin như Claude (22/11/2026): câu hỏi vừa gửi trượt lên gần đỉnh khung, câu trả lời viết dần xuống khoảng trống
  // bên dưới, và khung không tự cuộn theo chữ, nên người dùng kéo lên xuống thoải mái trong lúc Peto viết. ``turnPin`` là
  // vị trí (chỉ số dòng) câu hỏi đang được ghim; ``turnRoom`` là khối trống cuối khung (.turn-room) đủ để cuộn câu hỏi
  // lên đỉnh khi câu trả lời còn ngắn. Khối trống giữ sau lượt (như Claude) và được tính lại khi khung đổi cỡ, không
  // đụng tới padding của khung (trên điện thoại padding dưới đi theo chiều cao ô soạn tin); mở cuộc khác thì bỏ.
  const turnPin = useRef<{ index: number; scrolled: boolean; top: number } | null>(null);
  const turnRoom = useRef<{ index: number; room: number } | null>(null);
  const turnRoomRef = useRef<HTMLDivElement>(null);
  const wasStreaming = useRef(false);
  const clearTurnRoom = useCallback(() => {
    turnPin.current = null;
    turnRoom.current = null;
    if (turnRoomRef.current) turnRoomRef.current.style.height = '0px';
  }, []);
  const messageFocusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const jumpToMessage = useCallback((id: number, arriving?: { find?: string }) => {
    if (!Number.isSafeInteger(id) || id <= 0) return;
    const target = messagesRef.current?.querySelector<HTMLElement>(`article[data-message-id="${id}"]`);
    if (!target) return;
    nearBottom.current = false;
    setShowJump(true); closeSources();
    // Vừa tới cuộc trò chuyện thì đứng ngay ở tin đó, không cuộn dài từ đáy lên. Tin dài thì tới đúng chỗ có chữ đã tìm.
    if (!arriving?.find || !showMatch(target, arriving.find)) {
      target.scrollIntoView({ block: 'center', behavior: arriving || isReducedMotion() ? 'instant' : 'smooth' });
    }
    target.tabIndex = -1; target.focus({ preventScroll: true });
    messagesRef.current?.querySelectorAll('.quote-target-highlight').forEach(node => node.classList.remove('quote-target-highlight'));
    target.classList.add('quote-target-highlight');
    clearTimeout(messageFocusTimer.current);
    messageFocusTimer.current = setTimeout(() => target.classList.remove('quote-target-highlight'), 1400);
  }, [closeSources]);
  useEffect(() => () => clearTimeout(messageFocusTimer.current), []);
  const navigationBusy = useRef(false);
  navigationBusy.current = readOnly || streaming || loadingConversation || loadFailed || deleting;
  const openReplyVariant = useCallback((choice: ReplyVariant | undefined, fromMessageId: number) => {
    if (!choice || navigationBusy.current || variantSwap.current) return;
    const container = messagesRef.current;
    const answer = container?.querySelector<HTMLElement>(`article[data-message-id="${fromMessageId}"]`);
    variantSwap.current = { conversationId: choice.conversation_id, messageId: choice.message_id, loaded: false,
      anchorTop: container && answer ? answer.getBoundingClientRect().top - container.getBoundingClientRect().top : null };
    closeSources();
    // Thay địa chỉ, không thêm lịch sử: nút Quay lại rời cuộc trò chuyện chứ không lật lại từng bản.
    navigate({ pathname: chatRoute(choice.conversation_id), search: window.location.search }, { replace: true });
  }, [navigate, closeSources]);
  const regenerateAnswer = useCallback((id: number) => {
    if (navigationBusy.current) return;
    const rows = messageRowsRef.current, index = rows.findIndex(row => row.id === id && row.role === 'assistant');
    const user = rows[index - 1];
    const answer = rows[index];
    if (index < 1 || !answer || answer.local || answer.stopped || answer.status === 'incomplete'
      || (answer.turn_state && answer.turn_state !== 'complete') || user?.role !== 'user' || !user.id) return;
    void submitRevisionRef.current?.({ target: user, text: user.content });
  }, []);
  const variantControls = useRef(new WeakMap<ReplyVariants, { index: number; count: number; onPrevious: () => void; onNext: () => void }>());
  const selectQuotedText = useCallback((quote: DraftQuote) => {
    if (navigationBusy.current || !messageRowsRef.current.some(row => row.id === quote.message_id && row.role === 'assistant'
      && !row.local && !row.stopped && row.status !== 'incomplete' && (!row.turn_state || row.turn_state === 'complete'))) return;
    setDraftQuote(quote);
    textareaRef.current?.focus({ preventScroll: true });
  }, [setDraftQuote]);
  // "Hỏi Peto" trên trang ở khung bên phải. Trang trống vừa lưu thì hội thoại của nó cũng vừa có: đợi bản nháp chuyển sang hội
  // thoại đó rồi mới đặt trích dẫn, không thì nó nằm lại ở bản nháp cũ.
  const [asked, setAsked] = useState<PageQuote | null>(null);
  const [suggestedPage, setSuggestedPage] = useState<string | null>(null);
  useEffect(() => {
    if (!asked || draftConversationId !== conversationIdRef.current) return;
    setAsked(null);
    setDraftQuote(asked);
    textareaRef.current?.focus({ preventScroll: true });
  }, [asked, draftConversationId, setDraftQuote]);
  const openQuotedPage = useCallback((id: string) => panelActions.openDocument({ id }), [panelActions]);
  const cancelEdit = () => {
    const id = editTarget?.id;
    setEditTarget(null);
    requestAnimationFrame(() => messagesRef.current?.querySelector<HTMLButtonElement>(`button[data-revise="${id}"]`)?.focus({ preventScroll: true }));
  };
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const authVersion = useRef(0);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const message = params.get("auth_error");
    if (message) {
      setAuthError(message);
      params.delete('auth_error');
      navigate({ pathname: appPath(location), search: params.toString(), hash: legacyPath(location) ? '' : location.hash },
        { replace: true, state: location.state });
    }
  }, []);

  useEffect(() => {
    const version = authVersion.current;
    void getAuthState()
      // Đăng nhập email xong trong lúc đang hỏi thì câu trả lời "chưa đăng nhập" này đã cũ.
      .then(value => { authChecked.current = true; if (authVersion.current === version) setAuth(value); })
      .catch(() => setAuth({ authenticated: false, login_configured: false }));
  }, []);

  // Avatar và tên lấy từ Discord application. Hỏng thì giữ chữ cái đầu, không
  // để ảnh hưởng tới việc đăng nhập hay chat.
  useEffect(() => {
    void getAppInfo()
      .then(setAppInfo)
      .catch(() => setAppInfo(null));
  }, []);

  usePreferencesPersistence({ collapsed, theme, motion });

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      loadRef.current?.abort();
    };
  }, []);

  /** Đăng nhập bằng thư không chuyển trang: máy chủ vừa đặt cookie phiên, đọc lại trạng thái là vào app ngay, giữ
   * nguyên URL (bookmark chat) và mã agent_code đang chờ. */
  const signedInByEmail = useCallback(async () => {
    authVersion.current += 1;
    const value = await getAuthState();
    authChecked.current = true;
    loginStarted('email');
    setAuthError(null);
    setAuth(value);
  }, []);

  // Nhớ lối đăng nhập vừa dùng cho nhãn "Đã dùng lần trước".
  const loginProvider = auth?.authenticated ? auth.user?.provider : undefined;
  useEffect(() => { if (loginProvider) loginFinished(loginProvider); }, [loginProvider]);

  /** Phiên hết hạn giữa chừng: quay về màn hình đăng nhập thay vì báo lỗi lạ. */
  const handleUnauthorized = useCallback(() => {
    authChecked.current = true;
    setPlayerRequest(0);
    resetPanels();
    authVersion.current += 1;
    loadVersion.current += 1;
    loadRef.current?.abort();
    abortRef.current?.abort();
    // Giữ lại danh sách cách đăng nhập đã biết. Dựng state mới toanh ở đây làm
    // `providers` thành undefined, nên đăng xuất xong là nút Google biến mất
    // tới khi F5 gọi lại /api/auth/me. Đăng xuất không đổi gì ở phía máy chủ.
    setAuth((prev) => ({
      authenticated: false,
      login_configured: true,
      providers: prev?.providers,
    }));
    setMessages([]);
    resetList();
    setOpened(null);
    arrival.current = null;
    setActiveProjectId(null); resetProjectDialogs(); setMetadataBusy(false);
    setSearchOpen(false);
    setConversationMenu(null);
    setRenameTarget(null);
    setRenameText("");
    setEditTarget(null);
    setEditText("");
    setRetryAvailable(false);
    retryRevision.current = undefined;
    setConversationId(null);
    conversationIdRef.current = null;
    replyRef.current = null;
    setArchived(false);
    clearDrafts();
    setNotice(null);
    setWebSearch("auto");
    setLegacyRoleplay(false);
    setLoadingConversation(false);
    // Rác của tài khoản trước. Máy chủ vẫn lọc theo owner nên không lộ nội dung
    // của ai, nhưng người kế tiếp không có lý do gì phải thấy danh sách ảnh cũ
    // nhấp nháy, hay ô soạn bị khóa vì một lần tải hỏng của người trước.
    setLoadFailed(false);
    setError(null);
    setDeleteTarget(null);
    setSettings(CLOSED_SETTINGS);
    setAccountMenu(null);
    setAuthError("Phiên đăng nhập đã hết hạn hoặc tài khoản không còn được cho phép.");
  }, [clearDrafts, resetProjectDialogs, resetPanels, resetList]);

  const chatSelection = useChatSelection(auth?.authenticated ? auth.user?.id ?? 'authenticated' : null,
    auth?.user?.models ?? [], handleUnauthorized,
    message => setError(previous => message ?? (previous === CHAT_SELECTION_ERROR ? null : previous)),
    setNotice, view === 'chat' && !streaming && !loadingConversation && !loadFailed);
  const { model, effort, setModel, setEffort } = chatSelection;
  const projectState = useProjects(auth?.authenticated ? auth.user?.id ?? 'authenticated' : null, handleUnauthorized);
  const refreshProjects = projectState.refresh;
  const refreshProjectChats = projectState.refreshChats;
  const refreshConversations = useRefreshConversations(conversationList, { handleUnauthorized, refreshProjects, refreshProjectChats,
    activeProjectRef, setError });
  // Lượt chat chạy ở tab hay thiết bị khác của cùng tài khoản hiện ở đây, chữ chạy dần (features/chat/live.py). Chỉ mở
  // kết nối ở tab Trò chuyện; quay lại tab này thì máy chủ phát lại ngay lượt đang chạy.
  const live = useLiveChat({
    enabled: Boolean(auth?.authenticated) && view === 'chat', conversationId: view === 'chat' ? conversationId : null, loadingConversation,
    localBusy: streaming, ownRequests, setMessages, refreshConversations, onUnauthorized: handleUnauthorized,
    onDocument: () => setDocumentRefresh(value => value + 1),
  });
  const remoteReply = live.remote;
  const replyVisible = localReplyVisible || Boolean(remoteReply);
  const replyStopping = remoteReply ? remoteReply.stopping : stopping;

  const recovery = useReplyRecovery({
    scope: auth?.authenticated ? auth.user?.id ?? 'authenticated' : null,
    conversationId, enabled: Boolean(auth?.authenticated) && view === 'chat',
    busy: streaming || loadingConversation,
    onDisconnect: () => { if (!stopTicketRef.current?.held) disconnectStream(abortRef.current); },
    onUnauthorized: handleUnauthorized,
    onRecovered: (stored, complete) => {
      setMessages(stored);
      setError(null);
      setRetryAvailable(!complete);
      void refreshConversations();
    },
  });

  // Mở hội thoại hỏng lúc mất mạng: có mạng lại thì tự mở lại, khỏi phải bấm.
  const wasOnline = useRef(recovery.online);
  useEffect(() => {
    const back = recovery.online && !wasOnline.current;
    wasOnline.current = recovery.online;
    if (!back) return;
    void refreshConversations();
    if (loadFailed && conversationIdRef.current) void loadConversation(conversationIdRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ chạy lúc mạng đổi
  }, [recovery.online]);

  const { editCheck, canResumeEdit, checkAgain } = useEditDraftCheck({ latestEdit, routedConversationId, conversationId, view, auth,
    recovery, streaming, loadingConversation, editTarget, resolveEdit, navigate, refreshConversations, handleUnauthorized, authVersion,
    conversationIdRef, viewRef, setArchived, setActiveProjectId, setLegacyRoleplay, setMessages, setLoadFailed, setError });

  /** Cuộc đang mở, theo máy chủ: cuộc cũ hơn 50 cuộc ở thanh bên (mở từ Thư viện, Tìm kiếm hay tải lại trang) vẫn có tên và menu. */
  const [opened, setOpened] = useState<Conversation | null>(null);
  const allConversations = [...conversations,...projectState.projects.flatMap(project => projectState.chats[project.id]?.items ?? []),...(opened ? [opened] : [])];
  // Hội thoại đang mở, nếu có trong danh sách (không có khi là chat mới hay hội thoại đã lưu trữ): thanh trên hiện tên và nút
  // Chia sẻ của nó.
  const openConversationItem = conversationId ? allConversations.find(item => isConversation(item, conversationId)) : undefined;
  const waitingForTitle = allConversations.some(item =>
    item.id === conversationId && (item.title_state === 'pending' ||
      (item.title_state === 'temporary' && (item.title_attempts || 0) < 3)));
  useTitlePolling(conversationList, { authenticated: auth?.authenticated, userId: auth?.user?.id, view, conversationId, streaming,
    waitingForTitle, activeProjectId, refreshProjectChats, refreshConversations });

  usePreloadWhenIdle(auth?.authenticated, !airiCompanion);

  // Mọi đường vào /companion… trong ứng dụng React (thanh bên, liên kết, hash #companion cũ, chuyển hướng) khi Companion
  // là bản AIRI: thay mục lịch sử vừa đẩy bằng trang /companion/ thật, để Back về đúng trang trước đó.
  const leavingForAiri = airiCompanion && view === 'companion';
  // React đang chạy ngay ở /companion/ nghĩa là trang đó không phải bản AIRI (chỉ gặp lúc dev: Vite phục vụ mọi đường
  // dẫn trừ /api). Không chuyển nữa, kẻo trang tự tải lại mãi.
  const airiUnreachable = leavingForAiri && location.pathname === AIRI_COMPANION_URL;
  useLayoutEffect(() => {
    if (leavingForAiri && !airiUnreachable) openAiriCompanion(true);
  }, [leavingForAiri, airiUnreachable]);

  useLayoutEffect(() => {
    const swap = variantSwap.current;
    if (!swap?.loaded || swap.conversationId !== conversationId) return;
    variantSwap.current = null;
    const container = messagesRef.current;
    const answer = container?.querySelector<HTMLElement>(`article[data-message-id="${swap.messageId}"]`);
    if (!container || !answer) return;
    if (swap.anchorTop !== null) {
      container.scrollTop += answer.getBoundingClientRect().top - container.getBoundingClientRect().top - swap.anchorTop;
    } else {
      answer.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    nearBottom.current = container.scrollHeight - container.scrollTop - container.clientHeight < 80;
    setShowJump(!nearBottom.current);
    keepScroll.current = true;
  }, [messages, conversationId]);
  const fitTurn = useCallback(() => {
    const pin = turnPin.current, container = messagesRef.current, spacer = turnRoomRef.current;
    const index = pin?.index ?? turnRoom.current?.index ?? -1;
    const row = container?.querySelectorAll<HTMLElement>(':scope > article')[index];
    if (!container || !spacer || !row) return;
    if (pin && turnRoom.current?.index !== pin.index) {
      turnRoom.current = { index: pin.index, room: 0 };
    }
    if (!turnRoom.current) return;
    // Khối trống vừa đủ để cuộn tối đa đúng tới câu hỏi: bớt dần khi câu trả lời dài ra.
    // Câu hỏi nằm ngay dưới padding trên của khung, như lúc nó là tin đầu tiên: trên điện thoại padding này chừa chỗ
    // cho các nút đầu trang nổi bên trên.
    const gap = parseFloat(getComputedStyle(container).paddingTop) || 0;
    const top = Math.max(0, row.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - gap);
    const maxScroll = container.scrollHeight - container.clientHeight;
    const room = Math.max(0, Math.ceil(turnRoom.current.room + top - maxScroll));
    if (room !== turnRoom.current.room) {
      // Nội dung vừa ngắn lại (hết lượt, bỏ con trỏ đang viết): trình duyệt đã kéo vị trí cuộn xuống theo trước khi khối
      // trống kịp bù, nên người đang đứng ở cuối được đưa về đúng chỗ cũ.
      const clamped = room > turnRoom.current.room && container.scrollTop >= maxScroll - 1;
      turnRoom.current.room = room;
      spacer.style.height = `${room}px`;
      if (clamped && !(pin && !pin.scrolled)) container.scrollTop = top;
    }
    if (pin && !pin.scrolled) {
      pin.scrolled = true;
      pin.top = top;
      nearBottom.current = false;
      container.scrollTo({ top, behavior: isReducedMotion() ? 'instant' : 'smooth' });
    }
  }, []);
  useLayoutEffect(() => {
    const started = streaming && !wasStreaming.current;
    wasStreaming.current = streaming;
    if (started) {
      followPaused.current = false;
      const index = messages.map(message => message.role).lastIndexOf('user');
      turnPin.current = index >= 0 ? { index, scrolled: false, top: 0 } : null;
    }
    // Hết lượt thì thôi ghim (tin đồng bộ từ máy khác lại bám đáy như cũ); khối trống và chỗ đang đứng vẫn giữ, không
    // cuộn xuống đáy lần cuối.
    if (!streaming) {
      if (turnPin.current) keepScroll.current = true;
      turnPin.current = null;
    }
    fitTurn();
  }, [streaming, messages, fitTurn]);
  // Mỗi mảnh chữ mới đổi `messages`. Nút "Tin mới nhất" đã hiện thì không gọi setShowJump(true) nữa: gọi lặp với cùng giá
  // trị vẫn xếp thêm một lượt vẽ lại AppContent sau mỗi mảnh, và câu trả lời dài thì React báo "Maximum update depth"
  // (27/11/2026). `showJump` ở đây là giá trị của lần vẽ vừa xong, đúng lúc effect chạy.
  // Layout effect (28/11/2026): chạy ngay lúc vẽ, trước sự kiện cuộn nào kịp tới. Trước đó là effect thường, chạy sau
  // khi vẽ: lúc lượt xong, hàng nút câu trả lời (82px trên điện thoại) hiện ra, rồi một sự kiện cuộn còn treo từ lần bám
  // đáy trước đo thấy cách đáy 82px (quá ngưỡng 80) nên coi là đã rời đáy, và khung không theo nữa (chat-turn-pin
  // điện thoại hỏng khoảng 1/10 lần).
  // Lượt đang ghim (27/12/2026): đứng ở chỗ ghim thì đo thật xem câu trả lời đã dài quá màn hình chưa. Trước đó cứ ghim
  // là coi như đã rời đáy rồi chờ sự kiện cuộn sửa lại; tin đầu của cuộc mới không có gì để cuộn nên nút hiện suốt.
  useLayoutEffect(() => {
    const container = messagesRef.current, pin = turnPin.current;
    const measure = () => {
      if (!container || followPaused.current) return;
      const near = container.scrollHeight - container.scrollTop - container.clientHeight < 80;
      nearBottom.current = near;
      if (showJump === near) setShowJump(!near);
    };
    if (keepScroll.current) {
      keepScroll.current = false;
      measure();
      return;
    }
    if (pin) {
      // Đang cuộn tới chỗ ghim, hoặc người dùng đã kéo đi chỗ khác: để sự kiện cuộn lo.
      if (container && Math.abs(container.scrollTop - pin.top) < 2) measure();
      return;
    }
    if (nearBottom.current) bottomRef.current?.scrollIntoView({ behavior: "instant", block: "end" });
    else if (!showJump) setShowJump(true);
  }, [messages, streaming]);
  // Chữ đang chạy được vẽ thưa (useStreamingText, 27/11/2026): câu trả lời có khi dài ra theo hẹn giờ, không đi cùng một
  // lần đổi `messages`, và gộp nhiều mảnh nên có thể dài thêm cả trăm px một lúc. Đang bám đáy (không ghim) thì tin cuối
  // cao lên là kéo xuống đáy ngay, trước khi sự kiện cuộn kịp coi là đã rời đáy.
  const replyCount = messages.length;
  useEffect(() => {
    const container = messagesRef.current;
    const last = streaming ? container?.querySelectorAll<HTMLElement>(':scope > article')[replyCount - 1] : undefined;
    if (!last || typeof ResizeObserver === 'undefined') return;
    // Lượt vừa xong thì lần báo cuối (trước khi effect kịp gỡ) không kéo nữa: chỗ đứng sau lượt ghim phải giữ nguyên.
    const observer = new ResizeObserver(() => {
      if (wasStreaming.current && !turnPin.current && !keepScroll.current && nearBottom.current) {
        bottomRef.current?.scrollIntoView({ behavior: "instant", block: "end" });
      }
    });
    observer.observe(last);
    return () => observer.disconnect();
  }, [streaming, replyCount]);
  useLayoutEffect(() => {
    const pending = arrival.current;
    if (!pending?.messageId || view !== 'chat' || loadingConversation || pending.conversationId !== conversationId) return;
    if (messages.some(message => message.id === pending.messageId)) {
      arrival.current = null;
      jumpToMessage(pending.messageId, { find: pending.find });
    }
  }, [messages, loadingConversation, conversationId, jumpToMessage, view, arrivals]);
  // Sau effect của useRightPanel (khai báo trước), nên khung vừa được dọn cho cuộc mới rồi mới mở tài liệu.
  useEffect(() => {
    const pending = arrival.current;
    if (!pending?.document || view !== 'chat' || loadingConversation || pending.conversationId !== conversationId) return;
    arrival.current = null;
    if (pending.document === 'new') panelActions.newPage();
    else panelActions.openDocument(pending.document);
  }, [loadingConversation, conversationId, view, panelActions, arrivals]);
  // "Hỏi Peto …" ở ô Tìm kiếm: chữ vào ô nhắn của cuộc mới chứ không gửi ngay; chữ đang gõ dở ở đó được giữ.
  useEffect(() => {
    const pending = arrival.current;
    if (!pending?.draft || view !== 'chat' || conversationId !== null || routedConversationId) return;
    arrival.current = null;
    setDraft(draft.trim() ? `${draft}\n${pending.draft}` : pending.draft);
    requestAnimationFrame(() => {
      const box = textareaRef.current;
      box?.focus({ preventScroll: true });
      box?.setSelectionRange(box.value.length, box.value.length);
    });
  }, [conversationId, routedConversationId, view, arrivals, draft, setDraft]);

  useEffect(() => {
    if (deleteTarget) deleteDialogRef.current?.showModal();
    else deleteDialogRef.current?.close();
  }, [deleteTarget]);

  const { addFiles, removeDraftFile } = useDraftFileActions(setDraftFiles, abortRef, setError);

  // Cuộc trò chuyện còn trống thì lời chào và ô nhắn đứng chung giữa màn hình như
  // Claude; có tin nhắn là ô nhắn về đáy (CSS .chat.empty-state).
  const emptyChat = messages.length === 0 && !replyVisible && !loadingConversation && !loadFailed;
  // Ô "Tạo mới" ở khung bên phải: đặt câu mở đầu vào ô nhắn. Chữ đang gõ dở thành phần viết tiếp; bấm ô khác thì chỉ đổi
  // câu mở đầu.
  const startFromPanel = (text: string) => {
    const old = OPENINGS.find(text => draft.startsWith(text)) ?? '';
    const next = text + draft.slice(old.length);
    setDraft(next);
    requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true });
      textareaRef.current?.setSelectionRange(next.length, next.length);
    });
  };
  // Các sơ đồ của hội thoại theo thứ tự, để thẻ sơ đồ chuyển qua lại; tin đang viết dở chưa tính.
  const diagramCodes = useMemo(() => messages.flatMap((message, index) =>
    message.role === 'assistant' && !(replyVisible && index === messages.length - 1) ? diagramBlocks(message.content) : []),
  [messages, replyVisible]);
  const models = auth?.user?.models ?? [];
  const chosenModel = models.some((item) => item.key === model) ? model : "peto";
  const supportedEfforts = models.find(item => item.key === chosenModel)?.efforts ?? ['low', 'medium', 'high'];
  const effortOptions = EFFORTS.filter(item => item.value === 'auto' || supportedEfforts.includes(item.value));
  const effectiveEffort = effortOptions.some(item => item.value === effort) ? effort : 'auto';

  const { composerRef, chatDockRef, composerBoxRef, composerFrom, narrow: narrowChat } = useComposerDock(emptyChat, auth?.authenticated, view);
  const noteInMessages = useCompact() || narrowChat;
  // Bàn phím điện thoại (25/11/2026): khung tin nhắn thấp lại và ô nhắn nhảy lên trên bàn phím, nhưng vị trí cuộn đứng
  // yên, nên cuối tin nhắn cuối đang thấy bị ô nhắn che. ``endVisible`` nhớ cuối tin nhắn cuối có đang thấy (ngay trên ô
  // nhắn) không, đo lúc cuộn và sau mỗi lần vẽ; khung hay ô nhắn đổi cỡ mà nó đang thấy thì cuộn vừa đủ để nó lại nằm
  // ngay trên ô nhắn, như Claude và ChatGPT. Đang cuộn lên đọc chỗ khác thì để yên.
  const endVisible = useRef(false);
  // Độ rộng khung tin nhắn lúc đo lần cuối (23/12/2026). Mở, kéo hay đóng khung bên phải làm chữ xuống dòng lại, trình
  // duyệt tự nhích vị trí cuộn và gửi sự kiện cuộn trước khi `settle` kịp bù: đo lúc đó sẽ tưởng người dùng đã rời đáy.
  const notedWidth = useRef(0);
  const endGap = useCallback(() => {
    const container = messagesRef.current;
    const last = container ? [...container.querySelectorAll<HTMLElement>(':scope > article, :scope > .ai-note')].at(-1) : undefined;
    if (!container || !last) return null;
    const box = composerBoxRef.current?.getBoundingClientRect();
    const bottom = Math.min(container.getBoundingClientRect().bottom, box && box.height ? box.top : Infinity) - 8;
    return bottom - last.getBoundingClientRect().bottom;
  }, [composerBoxRef]);
  const noteEnd = useCallback(() => {
    endVisible.current = (endGap() ?? -1) >= -2;
    notedWidth.current = messagesRef.current?.offsetWidth ?? 0;
  }, [endGap]);
  useLayoutEffect(noteEnd, [messages, streaming, conversationId, noteEnd]);
  const keepEnd = useCallback(() => {
    const container = messagesRef.current, gap = endGap();
    if (container && endVisible.current && gap !== null && gap < 0) {
      container.scrollTop += Math.ceil(-gap);
      nearBottom.current = container.scrollHeight - container.scrollTop - container.clientHeight < 80;
      setShowJump(!nearBottom.current);
    }
    noteEnd();
  }, [endGap, noteEnd]);
  // Cột chat hẹp lại thì dòng nhắc Peto là AI chen vào dưới tin cuối, có khi sau lúc `settle` đã giữ chỗ (27/12/2026, khung
  // bên phải mở tức thì khi giảm chuyển động). Giữ lại ngay lúc vẽ, trước khi sự kiện cuộn kịp coi là đã rời đáy.
  useLayoutEffect(keepEnd, [noteInMessages, keepEnd]);
  useEffect(() => {
    const dock = chatDockRef.current;
    // Bàn phím điện thoại, ô soạn tin cao lên (nhiều dòng, thông báo ngoại tuyến; trên điện thoại padding dưới của khung
    // đi theo nó) hay đổi cỡ cửa sổ: tính lại khối trống của lượt đang ghim, rồi giữ cuối tin nhắn cuối trong tầm nhìn ở
    // khung hình sau. Theo dõi ô soạn tin chứ không theo dõi khung tin nhắn: padding của khung đổi ngay trong lượt báo
    // của useComposerDock, theo dõi khung thì trình duyệt báo "ResizeObserver loop".
    let frame = 0;
    const settle = () => {
      fitTurn();
      keepEnd();
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(settle);
    };
    const observer = dock && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    if (dock) observer?.observe(dock);
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
    };
  }, [chatDockRef, fitTurn, keepEnd, view, auth?.authenticated]);

  // /admin chỉ dành cho chủ web; tài khoản khác gõ thẳng địa chỉ thì về trang chủ (API cũng trả 404 cho họ).
  useEffect(() => {
    if (auth?.authenticated && view === 'admin' && !auth.user?.is_owner) navigate('/', { replace: true });
  }, [auth?.authenticated, auth?.user?.is_owner, view, navigate]);
  const leaveAdmin = useCallback(() => navigate('/', { replace: true }), [navigate]);

  // Mở Companion khi chưa đăng nhập: máy chủ đưa về đây, đăng nhập xong thì quay lại Companion.
  useEffect(() => {
    if (auth?.authenticated === false && rememberCompanionLogin()) navigate('/', { replace: true });
  }, [auth?.authenticated, navigate]);

  // Callback đăng nhập về trang chủ thì mở lại bookmark chat đã yêu cầu.
  useEffect(() => {
    if (!auth?.authenticated) return;
    const path = takeChatLogin();
    if (path && window.location.pathname === '/') navigate(path, { replace: true });
  }, [auth?.authenticated, navigate]);

  // URL quyết định hội thoại cần mở. Quay lại cùng chat từ tab khác giữ nguyên tin và nháp.
  useLayoutEffect(() => {
    if (!auth?.authenticated || view !== 'chat') return;
    if (routedConversationId) {
      if (routedConversationId !== conversationIdRef.current) void loadConversation(routedConversationId);
    }
    else if (conversationIdRef.current !== null || activeProjectId !== rootContext.projectId) {
      newConversation(true);
    }
  }, [auth?.authenticated, auth?.user?.id, view, routedConversationId, location.key]);

  if (emailToken !== null) {
    return <EmailLinkScreen token={emailToken} signedIn={auth?.authenticated === true} onSignedIn={signedInByEmail}
      onDone={() => { forgetEmailToken(); setEmailToken(null); }} />;
  }

  if (auth === null) {
    return <LoadingIndicator variant="screen" label="Loading" />;
  }

  if (airiUnreachable) {
    return <div className="loading-chat" role="alert">
      <p>Companion mới chỉ mở được qua máy chủ Peto (địa chỉ /companion/ của backend).</p>
      <a className="load-more" href="/">Về Peto Web</a>
    </div>;
  }

  if (leavingForAiri) {
    return <LoadingIndicator variant="screen" label="Đang mở Companion" />;
  }

  if (!auth.authenticated) {
    return <LoginScreen auth={auth} authError={authError} forAgent={agentCode !== null} onSignIn={rememberChatLogin} onSignedIn={signedInByEmail} />;
  }

  async function openConversation(id: string) {
    // Peto đang trả lời: chỉ quay lại được chính cuộc đó (từ Tạo ảnh hay Dự án).
    const back = view !== 'chat' && isConversation(allConversations.find(item => item.id === id) ?? { id }, conversationIdRef.current);
    if (abortRef.current && !back || deleting) return;
    setSidebarOpen(false);
    if (back && conversationIdRef.current) id = conversationIdRef.current;
    if (chatId(window.location.pathname) === id && view === 'chat') {
      if (loadFailed) await loadConversation(id);
      return;
    }
    navigate({ pathname: chatRoute(id), search: window.location.search });
  }

  /** Mở một mục của Thư viện ở đúng cuộc chứa nó. Khác openConversation: phải đúng bản đó, vì bản khác của cuộc không có tài liệu này. */
  function openFromLibrary(item: LibraryItem, find?: string) {
    const id = item.conversation_id;
    if (!id || deleting || abortRef.current) return;
    if (item.kind === 'chat' && !item.message_id) return void openConversation(id);
    arrival.current = { conversationId: id, ...(item.kind === 'document'
      ? { document: { id: item.id, title: item.title, format: item.format, style: item.style, ...(isPage(item) ? {} : { version: item.version }) } }
      : { messageId: item.message_id, find: item.kind === 'chat' ? find : undefined }) };
    setArrivals(value => value + 1);
    setSidebarOpen(false);
    if (chatId(window.location.pathname) !== id) navigate({ pathname: chatRoute(id), search: window.location.search });
    else if (loadFailed) void loadConversation(id);
  }

  /** Mở một kết quả của ô Tìm kiếm: cuộc trò chuyện ở đúng tin nhắn khớp, còn lại như ở Thư viện, Tạo ảnh và Dự án. */
  function openFound(item: SearchItem, query: string) {
    if (item.kind === 'project') { setSidebarOpen(false); navigate(projectRoute(item.id)); }
    else if (item.kind === 'imagine') { setSidebarOpen(false); setImageVisited(true); navigate(imageRoute(item.id, item.id)); }
    else openFromLibrary(item, query);
  }

  function askNewChat(text: string) {
    if (deleting || abortRef.current) return;
    newConversation();
    arrival.current = { conversationId: null, draft: text };
    setArrivals(value => value + 1);
  }

  function createFromLibrary(what: 'chat' | 'page' | 'image') {
    if (what === 'image') return go('imagine');
    if (deleting || abortRef.current) return;
    newConversation();
    if (what === 'page') arrival.current = { conversationId: null, document: 'new' };
  }

  // Trang trống ở khung bên phải vừa lưu lần đầu khi chưa có hội thoại: máy chủ đã tạo một hội thoại chưa có tên cho nó.
  // Chuyển sang hội thoại đó tại chỗ, giữ khung đang mở và chữ đang gõ ở ô nhắn. Tin nhắn đầu tiên sẽ đặt tên; trước đó danh
  // sách gọi nó bằng tên tài liệu.
  function adoptConversation(id: string) {
    void refreshConversations();
    if (activeProjectId) void refreshProjectChats(activeProjectId);
    if (conversationIdRef.current !== null || abortRef.current) return;
    const unsent = snapshotDraft();
    conversationIdRef.current = id;
    setConversationId(id);
    if (viewRef.current === 'chat') navigate({ pathname: chatRoute(id), search: window.location.search }, { replace: true });
    if (unsent) acceptDraft({ ...unsent, revision: -1, fileIds: [], quote: undefined }, id);
  }

  function documentsChanged() {
    if (messages.length) return;
    void refreshConversations();
    if (activeProjectId) void refreshProjectChats(activeProjectId);
  }

  // Cuộc trò chuyện chỉ có trang tự viết mà không có tin nhắn: mở luôn trang đó, không thì trông như đã mất bài (23/12/2026).
  async function reopenDocument(id: string, version: number, signal: AbortSignal) {
    try {
      const [latest] = (await listDocuments(id, signal)).documents;
      if (latest && version === loadVersion.current && conversationIdRef.current === id && !abortRef.current) panelActions.reopenDocument(latest);
    } catch { /* Không mở lại được thì khung vẫn đóng như thường; nút mở khung vẫn liệt kê tài liệu. */ }
  }

  function restoreReply(live: ActiveReply) {
    chatSelection.restore(live.id, live.selection);
    setMessages(live.messages);
    setLegacyRoleplay(false);
    setActiveProjectId(live.projectId);
    retryRevision.current = live.retry;
    setError(live.error ?? null);
    setRetryAvailable(Boolean(live.error));
  }

  function isSelectedReply(reply: ActiveReply) {
    return conversationIdRef.current === reply.id && (reply.id !== null || activeProjectRef.current === reply.projectId);
  }

  async function loadConversation(id: string) {
    if (arrival.current?.conversationId !== id) arrival.current = null;
    // Đổi bản bằng ‹ ›: giữ khung tin nhắn đang hiện tới khi bản kia tải xong (variantSwap).
    const swap = variantSwap.current?.conversationId === id && !variantSwap.current.loaded ? variantSwap.current : null;
    if (!swap) variantSwap.current = null;
    closeSources();
    recovery.cancel();
    loadRef.current?.abort();
    const controller = new AbortController();
    loadRef.current = controller;
    const version = ++loadVersion.current;
    setError(null);
    setRetryAvailable(false);
    retryRevision.current = undefined;
    setNotice(null);
    // Đổi bản: mã hội thoại mới đi cùng tin nhắn mới, để nút ‹ › của bản đang hiện không mất trong lúc tải.
    if (!swap) setConversationId(id);
    conversationIdRef.current = id;
    chatSelection.restore(id);
    setArchived(Boolean(allConversations.find(item => item.id === id)?.archived));

    setActiveProjectId(allConversations.find(item => item.id === id)?.project_id ?? null);
    setEditTarget(null);
    setLegacyRoleplay(allConversations.find((item) => item.id === id)?.persona === "roleplay");
    if (!swap) {
      clearTurnRoom();
      setMessages([]);
      setLoadingConversation(true);
      nearBottom.current = true;
      setShowJump(false);
    }
    setLoadFailed(false);
    setSidebarOpen(false);
    try {
      const live = replyRef.current;
      if (abortRef.current && live?.id === id) {
        restoreReply(live);
        return;
      }
      await chatSelection.waitForSave(id);
      if (version !== loadVersion.current) return;
      const loaded = await getMessages(id, controller.signal, settings => {
        if (version !== loadVersion.current) return;
        setActiveProjectId(settings.project_id ?? null);
        setLegacyRoleplay(settings.persona === 'roleplay');
        setArchived(Boolean(settings.archived));
        setOpened(settings.archived || settings.title === undefined ? null : { id, title: settings.title, pinned: settings.pinned, project_id: settings.project_id,
          created_at: 0, updated_at: 0, message_count: 0 });
        chatSelection.restore(id, settings);
      });
      if (version !== loadVersion.current) return;
      if (swap) {
        swap.loaded = true;
        setConversationId(id);
      }
      setMessages(loaded);
      if (!loaded.length) void reopenDocument(id, version, controller.signal);
    } catch (err) {
      if (version !== loadVersion.current || controller.signal.aborted) return;
      if (swap) {
        variantSwap.current = null;
        setConversationId(id);
        setMessages([]);
      }
      if (err instanceof UnauthorizedError) return handleUnauthorized();
      setLoadFailed(true);
      // Câu của máy chủ (cuộc đã xóa chẳng hạn) thì giữ; mất mạng thì hiện câu chung ở giữa trang.
      setLoadError(err instanceof Error && !(err instanceof TypeError) ? err.message : null);
    } finally {
      if (version === loadVersion.current) {
        setLoadingConversation(false);
        loadRef.current = null;
      }
    }
  }

  function draftContextState(projectId: string | null) {
    const context: NewChatContext = { ownerId: auth?.user?.id ?? '', projectId };
    return { ...location.state, chatDraftContext: context };
  }

  function newConversation(fromRoute = false, projectId: string | null = null) {
    if (!fromRoute && abortRef.current) return;
    recovery.cancel();
    setEditTarget(null);
    setRetryAvailable(false);
    retryRevision.current = undefined;
    loadRef.current?.abort();
    loadVersion.current += 1;
    clearTurnRoom();
    setLoadingConversation(false);
    setLoadFailed(false);
    nearBottom.current = true;
    setShowJump(false);
    setConversationId(null);
    conversationIdRef.current = null;
    chatSelection.restore(null);
    setArchived(false);
    const context = fromRoute ? rootContext : { projectId };
    setActiveProjectId(context.projectId);
    setLegacyRoleplay(false);
    setMessages([]);
    setError(null);
    setNotice(null);
    setSidebarOpen(false);
    const live = replyRef.current;
    if (fromRoute && abortRef.current && live?.id === null
      && context.projectId === live.projectId) restoreReply(live);
    if (!fromRoute) navigate({ pathname: '/', search: window.location.search },
      { replace: window.location.pathname === '/', state: draftContextState(projectId) });
    textareaRef.current?.focus();
  }

  async function removeConversation(id: string) {
    if (abortRef.current || deleting) return;
    const session = authVersion.current;
    const item: Pick<Conversation, 'id' | 'project_id' | 'version_ids'> = allConversations.find(row => row.id === id) ?? { id };
    const projectId = item.project_id;
    setDeleting(true);
    try {
      // Máy chủ xóa cả nhóm phiên bản (mọi bản "Thử lại" của cuộc trò chuyện này).
      await deleteConversation(id);
      if (session !== authVersion.current) return;
      for (const version of item.version_ids ?? [id]) removeConversationDraft(version);
      if (isConversation(item, conversationIdRef.current)) newConversation();
      setDeleteTarget(null);
      await refreshConversations();
      if (projectId && projectId !== activeProjectRef.current) void refreshProjectChats(projectId);
    } catch (err) {
      if (session !== authVersion.current) return;
      if (err instanceof UnauthorizedError) return handleUnauthorized();
      setError(err instanceof Error ? err.message : "Không xóa được");
      setDeleteTarget(null);
    } finally {
      if (session === authVersion.current) setDeleting(false);
    }
  }


  function openEditor(target: Message) {
    const saved = editDrafts.find(edit => edit.messageId === target.id);
    if (saved && !canResumeEdit(saved)) {
      if (saved !== latestEdit) saveEdit(saved);
      return;
    }
    setEditTarget(target);
    setEditText(saved?.text ?? target.content);
  }

  const noticeContext: EditDraftNoticeContext = { messages, loadingConversation, deleting, recovery, loadFailed, readOnly,
    loadConversation, openEditor, resolveEdit, canResumeEdit, editCheck, checkAgain };

  const turn: ChatTurnContext = {
    abortRef, acceptDraft, activeProjectId, authVersion, canResumeEdit, chatSelection, chosenModel,
    composerBoxRef, composerFrom, conversationId, conversationIdRef, draft, draftFiles, editDrafts, effectiveEffort,
    emptyChat, handleUnauthorized, holdDraft, isSelectedReply, loadFailed, loadingConversation, messages, navigate, nearBottom,
    readOnly, recovery, refreshConversations, releaseDraft, replyRef, resolveEdit, retryRevision, saveEdit, setConversationId,
    setDocumentRefresh, setEditTarget, setError, setHeld, setMessages, setNotice, setRetryAvailable, setShowJump,
    closeSources, setStopping, setStreaming, snapshotDraft, stopTicketRef, textareaRef, viewRef, webSearch, ownRequests,
    liveResync: live.resync, research: research && chosenModel === 'peto', clearResearch: () => setResearch(false),
    onPageSuggestion: setSuggestedPage,
  };
  const submit = (revision?: ChatRevision) => { setSuggestedPage(null); return sendChatTurn(turn, revision); };
  // Dừng trong lượt Nghiên cứu sâu: lúc chờ duyệt là Hủy kế hoạch, lúc đang tra là Dừng để Peto viết bản ngắn; còn lại
  // dừng lượt như thường.
  const stop = () => {
    if (remoteReply) return void live.stopRemote();
    const state = messages[messages.length - 1]?.work?.research;
    if (state?.request_id && (state.phase === 'awaiting' || state.phase === 'searching')) {
      researchAction(state.request_id, state.phase === 'awaiting' ? 'cancel' : 'stop')
        .catch(error => setError(error instanceof Error ? error.message : 'Chưa dừng được lượt nghiên cứu.'));
      return;
    }
    stopChatTurn(turn);
  };

  async function changeConversation(item: Pick<Conversation, 'id' | 'project_id' | 'version_ids'>, change: {title?: string; pinned?: boolean; archived?: boolean}) {
    if (metadataBusy || (change.archived !== undefined && abortRef.current)) return;
    const session = authVersion.current;
    setMetadataBusy(true);
    try {
      await updateConversation(item.id, change);
      if (session !== authVersion.current) return;
      setOpened(current => current && isConversation(item, current.id) ? change.archived ? null : { ...current, ...change } : current);
      if (isConversation(item, conversationIdRef.current) && change.archived !== undefined) {
        if (change.archived) newConversation();
        else setArchived(false);
      }
      setRenameTarget(null);
      await refreshConversations();
      if (item.project_id && item.project_id !== activeProjectRef.current) void refreshProjectChats(item.project_id);
    } catch (err) {
      if (session !== authVersion.current) return;
      if (err instanceof UnauthorizedError) handleUnauthorized();
      else setError(err instanceof Error && !(err instanceof TypeError) ? err.message : 'Chưa lưu được thay đổi. Hãy thử lại.');
    } finally { if (session === authVersion.current) setMetadataBusy(false); }
  }

  /**
   * Menu ⋯ của hội thoại → Tải Markdown / In (28/11/2026). Hội thoại đang mở dùng tin đã có trên trang (kể cả phiên bản
   * câu trả lời đang chọn); hội thoại khác tải tin từ máy chủ. Bản in chỉ có cho hội thoại đang mở.
   */
  function exportConversation(item: Conversation, kind: 'markdown' | 'print') {
    setConversationMenu(null);
    const open = isConversation(item, conversationIdRef.current) && !loadingConversation;
    if (kind === 'print') {
      if (!open || !messagesRef.current) return;
      void printConversation(messagesRef.current, messages, item.title)
        .catch(reason => setError(reason instanceof Error ? reason.message : 'Chưa mở được bản in.'));
      return;
    }
    if (open) {
      saveConversationMarkdown(item.title, messages);
      return;
    }
    const session = authVersion.current;
    void getMessages(item.id).then(list => {
      if (session === authVersion.current) saveConversationMarkdown(item.title, list);
    }).catch(err => {
      if (session !== authVersion.current) return;
      if (err instanceof UnauthorizedError) handleUnauthorized();
      else setError('Chưa tải được hội thoại để xuất. Bạn thử lại nhé.');
    });
  }

  async function leaveAccount() {
    await logout();
    handleUnauthorized();
    setAuthError(null);
    // URL chat/ảnh thuộc tài khoản vừa thoát. Để nguyên thì bấm đăng nhập sẽ ghi nhớ nó làm đích quay về, và
    // tài khoản khác đăng nhập vào gặp "Không tìm thấy hội thoại" (chủ web gặp khi đổi Google ↔ Discord, 2026-10-11).
    // Hết phiên giữa chừng (handleUnauthorized riêng) vẫn giữ URL để đăng nhập lại đúng chỗ.
    forgetChatLogin();
    navigate('/', { replace: true });
  }

  async function signOut() {
    try {
      await leaveAccount();
    } catch {
      setError("Chưa đăng xuất được. Thử lại nhé.");
    }
  }

  /** Cài đặt → Tài khoản → Xóa tài khoản xong: máy chủ đã xóa cookie, về màn hình đăng nhập như khi đăng xuất. */
  function accountDeleted() {
    handleUnauthorized();
    setAuthError(null);
    forgetChatLogin();
    navigate('/', { replace: true });
  }

  submitRevisionRef.current = submit;
  function replyControls(message: Message) {
    const family = validReplyVariants(message.role === 'user' ? message.question_variants : message.reply_variants, conversationId, message.id);
    if (!family) return undefined;
    let controls = variantControls.current.get(family);
    if (!controls) {
      controls = {
        index: family.index, count: family.choices.length,
        onPrevious: () => openReplyVariant(family.choices[family.index - 1], message.id!),
        onNext: () => openReplyVariant(family.choices[family.index + 1], message.id!),
      };
      variantControls.current.set(family, controls);
    }
    return controls;
  }
  const canSend = (draft.trim().length > 0 || draftFiles.length > 0) && !streaming && !remoteReply && !loadingConversation && !loadFailed && !recovery.pending && !usageBlocked;

  // Chừa đủ chỗ cho menu rộng 196px và cao tối đa ~250px (mục 44px trên màn cảm ứng), cách mép 8px.
  function menuPosition(rect:DOMRect) {return {left:Math.max(8,Math.min(rect.left,window.innerWidth-204)),top:Math.max(8,Math.min(rect.bottom+6,window.innerHeight-262))};}
  const projectContext: ProjectActionsContext = {
    dialogs: projectDialogs, authVersion, handleUnauthorized, abortRef, deleting, newConversation, setSidebarOpen, refreshProjects,
    refreshProjectChats, refreshConversations, removeProjectDraft, activeProjectId, setActiveProjectId, conversationId, navigate,
    draftContextState, metadataBusy, setMetadataBusy,
  };
  const projectHandlers = projectActions(projectContext);
  const { newProjectChat } = projectHandlers;
  function openCreateProject() {
    setProjectEdit('create'); setProjectName(''); setProjectError('');
  }

  // Peto đang trả lời thì chưa mở được cuộc mới: từ trang khác, bấm vào là về lại cuộc đang chạy.
  function startNewChat() {
    if (abortRef.current) { if (view !== 'chat') go('chat'); }
    else if (!deleting) newConversation();
  }

  function go(next: AppView) {
    // Companion bản AIRI là trang riêng: điều hướng thật, không qua router của React.
    if (next === 'companion' && airiCompanion) {
      setSidebarOpen(false);
      openAiriCompanion();
      return;
    }
    if (next === "imagine") setImageVisited(true);
    if (next === "companion") setCompanionVisited(true);
    setSidebarOpen(false);
    // Từ trang cài đặt Companion, bấm Companion trên thanh bên là về sân khấu.
    if (next === 'companion' && companionSettingsView) navigate(VIEW_PATHS.companion);
    else if (next !== view) navigate({ pathname: next === 'chat' && conversationIdRef.current
      ? chatRoute(conversationIdRef.current) : VIEW_PATHS[next], search: window.location.search },
      { state: draftContextState(activeProjectId) });
  }

  const settingsContext: AppSettingsContext = {
    auth, connectorResult, handleUnauthorized, streaming, deleting, metadataBusy, closeSettings,
    openSettingsPage: section => setSettings({ open: true, section, page: true }), openConversation,
    removeConversationDraft, conversationIdRef, newConversation, setArchived, refreshConversations, activeProjectRef,
    refreshProjectChats, theme, setTheme, motion, setMotion, setAuth, signOut, accountDeleted,
  };
  const renderSettings = (section: SettingsSection, active: boolean) => renderAppSettings(section, active, settingsContext);

  return (
    <div className={collapsed ? 'app sidebar-hidden' : 'app'}>
      {view === 'chat' && !readOnly && <button className="chat-skip" type="button" onClick={() => textareaRef.current?.focus({ preventScroll: true })}>Đến ô nhắn</button>}
      <Sidebar
        sidebarRef={sidebarRef} sidebarOpen={sidebarOpen} collapsed={collapsed} appInfo={appInfo} auth={auth} view={view}
        accountRef={accountRef} accountMenu={accountMenu} setSearchOpen={setSearchOpen}
        onToggleCollapsed={() => setCollapsed(value => !value)} onCollapsedChange={setCollapsed} onNewChat={startNewChat} go={go}
        preloadImagine={preload(loadImagine)} preloadCompanion={airiCompanion ? noPreload : preload(loadCompanion)}
        preloadSettings={preload(loadSettings)}
        setSidebarOpen={setSidebarOpen} onOpenScenes={openScenes} onOpenCharacters={openCharacters} onOpenPlayer={openPlayer}
        toggleAccountMenu={toggleAccountMenu}
        history={{ conversations, conversationId, loadingList, streaming, deleting,
          onOpen: id => void openConversation(id), onMenu: (item, rect) => setConversationMenu({ item, ...menuPosition(rect) }),
          onPin: (item, pinned) => changeConversation(item, { pinned }),
          onViewAll: () => { setSidebarOpen(false); navigate(libraryRoute('chats')); },
          onOpenArchive: () => { setSidebarOpen(false); setSettings({ open: true, section: 'luu-tru', page: true }); } }}
      />
      {view === 'projects' && <ProjectsPage state={projectState} projectId={projectId(location.pathname)} disabled={streaming || deleting || projectBusy}
        onOpen={id => navigate(projectRoute(id))} onList={replace => navigate(VIEW_PATHS.projects, { replace })} onCreate={openCreateProject}
        onNewChat={newProjectChat} onChat={id => void openConversation(id)}
        onMenu={(item, rect) => setProjectMenu({ item, ...menuPosition(rect) })} onConversationMenu={(item, rect) => setConversationMenu({ item, ...menuPosition(rect) })}
        menuButton={<button type="button" className="menu-btn" aria-label="Mở menu" onClick={openSidebar}><SidebarIcon /></button>} />}
      {view === 'library' && <LibraryPage tab={libraryTab(location.pathname) ?? 'recent'} conversations={conversations} loadingList={loadingList} disabled={streaming || deleting}
        onTab={tab => navigate(libraryRoute(tab))} onOpen={openFromLibrary} onCreate={createFromLibrary} onUnauthorized={handleUnauthorized}
        onOpenImagine={id => { setImageVisited(true); navigate(imageRoute(id, id)); }}
        onConversationMenu={(item, rect) => setConversationMenu({ item, ...menuPosition(rect) })}
        menuButton={<button type="button" className="menu-btn" aria-label="Mở menu" onClick={openSidebar}><SidebarIcon /></button>} />}

      {/* Key nằm ở lớp bọc ngoài cùng để thêm một tab đã ghé không khiến tab bên cạnh bị dựng lại. */}
      {renderFeatureViews({ imageVisited, view, auth, handleUnauthorized, openSidebar, companionVisited: companionVisited && !airiCompanion,
        companionSettingsView: airiCompanion ? null : companionSettingsView, appInfo, localVoice, sceneRequest, playerRequest, characterMotion,
        characters, characterIds, openCharacters, openHearingSettings, openCompanionSettings, openCompanionCards, location, navigate,
        changeCharacterMotion, leaveAdmin })}
      <DiagramContext.Provider value={diagramApi}>
      <ChatFileDropZone className={`chat-layout${rightPanel.open ? ' documents-open' : ''}${rightPanel.open && rightPanel.expanded ? ' documents-expanded' : ''}`} hidden={view !== 'chat'}
        enabled={!streaming && !loadingConversation && !loadFailed && !readOnly && !deleting && !settingsOpen && !searchOpen}
        contextKey={JSON.stringify([auth.user?.id, draftConversationId, rootContext.projectId])}
        onFiles={addFiles}>
      <main className={emptyChat ? "chat empty-state" : "chat"} aria-label="Trò chuyện với Peto">
        <ChatReplyStatus busy={replyVisible} stopping={replyStopping} scope={JSON.stringify([auth.user?.id, conversationId])} last={messages.at(-1)} />
        <div className="chat-tools">
        <button
          type="button"
          className="menu-btn chat-menu"
          aria-label="Mở danh sách hội thoại"
          aria-expanded={sidebarOpen} aria-controls="peto-sidebar"
          onClick={openSidebar}
        >
          <SidebarIcon />
        </button>
        {activeProjectId && <ProjectChatHeader name={projectState.projects.find(project=>project.id===activeProjectId)?.name} onOpen={() => navigate(projectRoute(activeProjectId))}/>}
        {openConversationItem && <ConversationTitleButton title={openConversationItem.title}
          open={Boolean(conversationMenu?.fromTitle)}
          onOpen={rect => setConversationMenu({item: openConversationItem, ...menuPosition(rect), fromTitle: true})} />}
        {openConversationItem && <ShareButton open={Boolean(shareTarget)}
          onOpen={rect => {
            // Canh mép phải theo nút, nhưng không để bảng (rộng tối đa 400px, xem shareDialog.css) tràn mép trái màn hình.
            const width = Math.min(400, window.innerWidth - 24);
            const right = Math.max(12, Math.min(window.innerWidth - rect.right, window.innerWidth - width - 12));
            setShareTarget({item: openConversationItem, top: rect.bottom + 6, right});
          }} />}
        <button type="button" className="artifact-icon document-panel-toggle" aria-label={rightPanel.open ? 'Đóng khung bên phải' : 'Mở khung bên phải'} aria-expanded={rightPanel.open} aria-controls="right-panel" data-tip="Khung bên phải" data-tip-kbd="Ctrl+Alt+B" aria-keyshortcuts="Control+Alt+B" onClick={panelActions.toggle}><RightPanelIcon /></button>
        </div>

        <div className="messages" role="region" aria-label="Nội dung hội thoại" tabIndex={0} ref={messagesRef} onClick={e => {
          const button = (e.target as Element).closest<HTMLButtonElement>('button[data-revise]');
          if (!button || readOnly || streaming || loadingConversation) return;
          const id = Number(button.dataset.revise);
          const target = messages.find(m => m.id === id && m.role === 'user');
          if (!target) return;
          openEditor(target);
        }} onScroll={() => {
          const element = messagesRef.current;
          if (!element) return;
          // Chỉ cuộn lên mới là rời đáy (28/11/2026). Chữ đang chạy dài ra không làm scrollTop giảm, nhưng sự kiện cuộn
          // còn treo từ lần bám đáy trước được trình duyệt gửi trước ResizeObserver trong cùng khung hình: đo lúc đó thấy
          // cách đáy hơn 80px vì đoạn chữ vừa gộp, và khung từng bỏ bám đáy giữa chừng (chat-turn-pin điện thoại).
          const top = element.scrollTop;
          const near = element.scrollHeight - top - element.clientHeight < 80;
          if (followPaused.current && !(near && userScrolled.current)) nearBottom.current = false;
          else {
            followPaused.current = false;
            nearBottom.current = near || (nearBottom.current && top >= lastScrollTop.current - 1);
          }
          lastScrollTop.current = top;
          setShowJump(!nearBottom.current);
          if (element.offsetWidth === notedWidth.current) noteEnd();
        }} onClickCapture={event => {
          // Mở một mục trong tin nhắn ("Đang làm", Xem thêm, khối code…) thì thôi bám đáy (28/11/2026, như assistant-ui):
          // đang bám theo chữ mới thì phần vừa mở bị kéo tuột lên. Cuộn xuống đáy lại hay bấm "Tin mới nhất" thì bám tiếp.
          if (opensDisclosure(event.target)) {
            followPaused.current = true;
            userScrolled.current = false;
            nearBottom.current = false;
            if (!showJump) setShowJump(true);
          }
        }} onWheel={() => { userScrolled.current = true; }} onTouchMove={() => { userScrolled.current = true; }}
        onPointerDown={event => { if (event.target === event.currentTarget) userScrolled.current = true; }}
        onKeyDown={event => { if (/^(Arrow|Page|Home|End| )/.test(event.key)) userScrolled.current = true; }}>
          {loadingConversation && <div className="loading-chat"><LoadingIndicator label="Đang mở hội thoại" /></div>}
          {loadFailed && <div className="loading-chat" role="alert">
            <p>{loadError ?? 'Chưa mở được cuộc trò chuyện này.'}</p>
            <button className="load-more" onClick={() => conversationId && void openConversation(conversationId)}>Thử lại</button>
          </div>}
          {emptyChat && (
            <div className="welcome">
              <PetoAvatar info={appInfo} big />
              <Greeting name={auth.user?.nickname?.trim() || auth.user?.display_name || "bạn"} />
            </div>
          )}

          {messages.map((message, index) => (
            <ChatMessage key={index} message={message}
              researchLabel={message.role === 'user' && Boolean(messages[index + 1]?.work?.research)}
              onRegenerate={regenerateAnswer} variants={replyControls(message)} onJumpQuote={jumpToMessage} onOpenPage={openQuotedPage}
              sourcesExpanded={sourcesIndex === index} onOpenSources={openSources} sourceIndex={index}
              actionsDisabled={readOnly || streaming || loadingConversation || loadFailed}
              editor={editTarget?.id === message.id && editTarget ? <form className="inline-message-editor" onSubmit={e => {e.preventDefault(); void submit({target:editTarget,text:editText,inlineEdit:true});}}>
                <EmojiMenu area={editBoxRef} />
                <textarea ref={editBoxRef} autoFocus aria-label="Sửa tin nhắn" value={editText} onChange={e => setEditText(e.target.value)} rows={Math.min(12,Math.max(3,editText.split('\n').length))} onKeyDown={e => {if(e.key==='Escape') { e.preventDefault(); cancelEdit(); }}}/>
                <div><button type="button" onClick={cancelEdit}>Hủy</button><button type="submit" disabled={streaming || (!editText.trim() && !editTarget.attachments?.length)}>Gửi</button></div>
              </form> : undefined}
              live={replyVisible && !replyStopping && index === messages.length - 1}
              writing={replyVisible && index === messages.length - 1}
              // Lượt cuối đã dừng/hỏng và được lưu: chỉ thử lại khi người dùng bấm, bằng request ID mới.
              onRetry={(message.stopped || (message.id && message.status === 'incomplete' && message.turn_state !== 'running'))
                && index === messages.length - 1 && messages[index - 1]?.role === 'user' && messages[index - 1]?.id
                ? () => void submit({ target: messages[index - 1], text: messages[index - 1].content }) : undefined}
              onPreview={panelActions.openDocument} />
          ))}
          {/* Chờ viết xong mới hiện, để không bị đẩy xuống liên tục. */}
          {noteInMessages && !readOnly && !streaming && !replyVisible && !loadingConversation && messages.at(-1)?.role === 'assistant' && <AiNote />}
          <div ref={bottomRef} />
          <div ref={turnRoomRef} className="turn-room" aria-hidden="true" />
          <QuoteSelection key={`${auth.user?.id}:${conversationId}`} containerRef={messagesRef}
            disabled={view !== 'chat' || readOnly || streaming || loadingConversation || loadFailed || settingsOpen || searchOpen || Boolean(editTarget) || !recovery.online || recovery.pending}
            onQuote={selectQuotedText} />
        </div>

        <JumpButton show={showJump} busy={streaming} onJump={byKeyboard => {
          turnPin.current = null;
          followPaused.current = false;
          nearBottom.current = true;
          setShowJump(false);
          bottomRef.current?.scrollIntoView({ behavior: byKeyboard || isReducedMotion() ? 'instant' : 'smooth', block: "end" });
          if (byKeyboard) messagesRef.current?.focus({ preventScroll: true });
        }} />

        <div className="chat-dock" ref={chatDockRef}>
        <ReplyRecoveryNotice recovery={recovery} held={held && Boolean(replyRef.current && isSelectedReply(replyRef.current))} />
        {latestEdit && draftConversationId && !streaming && editTarget?.id !== latestEdit.messageId
          && editDraftNotice(latestEdit, draftConversationId, noticeContext)}
        {error && !loadFailed && error !== usageBlocked && !recovery.pending && recovery.status !== 'failed' && (
          <Notice tone="danger" className="chat-error" onClose={() => { setError(null); setRetryAvailable(false); }}
            actions={retryAvailable && <button type="button" className="chat-error-retry" disabled={streaming || loadingConversation}
              onClick={() => void submit(retryRevision.current)}>Thử lại</button>}>{error}</Notice>
        )}

        {notice && <Notice tone="info" onClose={() => setNotice(null)} closeLabel="Đóng thông báo trạng thái">{notice}</Notice>}

        {auth?.authenticated && view === 'chat' && !archived && !legacyRoleplay && (
          <UsageNotice refreshKey={`${streaming}:${error ?? ''}`} onOpenUsage={() => openFromAccountMenu('muc-dung', false)}
            onUnauthorized={handleUnauthorized} onBlockedChange={setUsageBlocked} />
        )}
        {archived ? <div className="archived-chat-notice" role="status">
          <span>Hội thoại đã lưu trữ</span>
          <button type="button" disabled={metadataBusy || loadingConversation || loadFailed} onClick={() => conversationId && void changeConversation({id:conversationId, project_id:activeProjectId}, {archived:false})}>Khôi phục để tiếp tục</button>
        </div> : legacyRoleplay ? <div className="archived-chat-notice" role="status">
          <span>Hội thoại nhập vai cũ chỉ còn để xem</span>
          <button type="button" disabled={streaming} onClick={() => newConversation()}>Bắt đầu hội thoại mới</button>
        </div> : <Composer
          inChat={!emptyChat} aiNote={!emptyChat && !noteInMessages}
          projectPicker={emptyChat && !routedConversationId && !conversationId && <ComposerProjectPicker state={projectState} activeId={activeProjectId}
            disabled={streaming || deleting || projectBusy} onSelect={id => id ? newProjectChat(id) : newConversation()} onCreate={openCreateProject} />}
          contextKey={JSON.stringify([auth.user?.id, draftConversationId, rootContext.projectId])}
          sentTexts={() => sentTexts(messages)}
          quote={draftQuote} onRemoveQuote={() => setDraftQuote(null)} onJumpQuote={jumpToMessage} onOpenPage={openQuotedPage}
          draft={draft}
          onDraftChange={setDraft}
          files={draftFiles}
          onAddFiles={addFiles}
          onRemoveFile={removeDraftFile}
          streaming={streaming || Boolean(remoteReply)}
          stopping={replyStopping}
          canSend={canSend}
          onSubmit={submit}
          onStop={stop}
          effort={effectiveEffort}
          efforts={effortOptions}
          onEffortChange={setEffort}
          webSearch={webSearch}
          onToggleWeb={() => setWebSearch((mode) => (mode === "off" ? "auto" : "off"))}
          research={research && chosenModel === 'peto'}
          onResearchChange={chosenModel === 'peto' ? setResearch : undefined}
          menuDisabled={streaming || loadingConversation || loadFailed || view !== "chat"}
          model={chosenModel}
          models={models}
          onModelChange={setModel}
          formRef={composerRef}
          boxRef={composerBoxRef}
          textareaRef={textareaRef}
          fileRef={fileRef}
        />}
        </div>
      </main>
      <RightPanel key={panelSession} panel={rightPanel} actions={panelActions} visible={view === 'chat'}
        conversationId={conversationId} refreshKey={documentRefresh} diagrams={diagramCodes} onCloseSources={closeSources}
        sourcesOf={index => messages[index]?.role === 'assistant' ? { sources: messages[index].sources, web: messages[index].work?.web } : null}
        projectId={activeProjectId} onStart={readOnly ? undefined : startFromPanel}
        asking={readOnly ? undefined : { quote: draftQuote && 'page' in draftQuote ? draftQuote : null, draft, files: draftFiles.length, onAsk: setAsked, onRemoveQuote: () => setDraftQuote(null),
          onDraftChange: setDraft, canSend, busy: replyVisible, stopping: replyStopping, onSubmit: () => void submit(), onStop: stop, reply: messages.at(-1), suggested: suggestedPage, error }}
        onConversation={adoptConversation} onDocumentsChanged={documentsChanged} onUnauthorized={handleUnauthorized} />
      </ChatFileDropZone>
      </DiagramContext.Provider>
      {accountMenu && (
        <AccountMenu
          place={accountMenu}
          avatar={<AccountAvatar user={auth.user} size={24} />}
          name={auth.user?.display_name ?? ""}
          subtitle={accountSubtitle(auth.user)}
          signOutDisabled={streaming}
          onClose={closeAccountMenu}
          onExited={dropAccountMenu}
          onOpenSettings={openFromAccountMenu}
          onOpenAdmin={auth.user?.is_owner ? () => { closeAccountMenu(false); go('admin'); } : undefined}
          onSignOut={() => {
            closeAccountMenu(false);
            setSidebarOpen(false);
            void signOut();
          }}
        />
      )}
      <SettingsDialog view={settings} onView={setSettings} onClose={closeSettings} render={renderSettings} />
      {agentCode && <AgentConnectScreen code={agentCode} user={auth.user} onSwitchAccount={leaveAccount}
        onClose={() => { forgetAgentCode(); setAgentCode(null); }} onUnauthorized={handleUnauthorized} />}
      {renderConversationDialogs({ renameTarget, renameText, setRenameText, metadataBusy, setRenameTarget, changeConversation, searchOpen,
        auth, setSearchOpen, openFound, startNewChat, askNewChat, handleUnauthorized, conversationMenu, setConversationMenu, setMoveTarget, setProjectError,
        refreshProjects, streaming, deleting, setDeleteTarget, deleteDialogRef, deleteTarget, removeConversation,
        conversationId, exportConversation, shareTarget, setShareTarget },
        renderProjectDialogs(projectContext, projectHandlers, { projectState }))}
      <TooltipLayer />
    </div>
  );
}
