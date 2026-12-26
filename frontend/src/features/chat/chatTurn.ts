import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { NavigateFunction } from 'react-router';
import { chatRoute } from '../../app/routes';
import {
  UnauthorizedError, getChatTurnReceipt, getMessages, sendMessage, stopChat,
  type ChatAttachment, type ChatSelection, type Message, type OutgoingAttachment, type StopChatResult, type WebSearchMode,
} from '../../shared/api/api';
import { NetworkError } from '../../shared/api/request';
import { fileToBase64, isImageFile } from './attachments';
import type { EditDraft } from './chatDrafts';
import { focusComposerIfOwned } from './ChatReplyStatus';
import { messageText } from './draftLinks';
import { withArtifact, withResearch, withSourceActivity, withSources, withStep, withThinking, withWork } from './replyEvents';
import type { useChatDrafts } from './useChatDrafts';
import type { useChatSelection } from './useChatSelection';
import { networkInterrupted, type useReplyRecovery } from './useReplyRecovery';
import { closeWork } from './WorkTimeline';

// Gửi một lượt chat và Dừng nó. Tách khỏi App.tsx (G3.3, 13/11/2026) mà giữ nguyên thân hàm: App dựng `ChatTurnContext`
// ở mỗi lần render rồi gọi hai hàm này, nên chúng thấy đúng các giá trị như closure cũ.

export type ChatRevision = { target: Message; text: string; inlineEdit?: boolean };
export type ActiveReply = { id: string | null; messages: Message[]; projectId: string | null;
  selection: ChatSelection; retry?: ChatRevision; error?: string };
export type StopTicket = { requestId: string; dispatched: boolean; promise?: Promise<StopChatResult | null>;
  /** Đã bấm Dừng, kể cả khi lệnh dừng không tới được máy chủ. */
  wanted?: boolean;
  /** Tin đang chờ có mạng: sự kiện mất mạng không cắt lượt nữa. */
  held?: boolean };

type Drafts = ReturnType<typeof useChatDrafts>;
type SetState<T> = Dispatch<SetStateAction<T>>;
export type ChatTurnContext = Pick<Drafts, 'draft' | 'draftFiles' | 'editDrafts' | 'snapshotDraft' | 'acceptDraft' | 'holdDraft' | 'releaseDraft' | 'resolveEdit' | 'saveEdit'> & {
  abortRef: RefObject<AbortController | null>;
  authVersion: RefObject<number>;
  composerBoxRef: RefObject<HTMLDivElement | null>;
  composerFrom: RefObject<number | null>;
  conversationIdRef: RefObject<string | null>;
  nearBottom: RefObject<boolean>;
  replyRef: RefObject<ActiveReply | null>;
  retryRevision: RefObject<ChatRevision | undefined>;
  stopTicketRef: RefObject<StopTicket | null>;
  /** Mã các lượt tab này tự gửi; đồng bộ trực tiếp (useLiveChat) không vẽ lại chúng lần nữa. */
  ownRequests: RefObject<Set<string>>;
  /** Nối lại đồng bộ trực tiếp để nhận lại lượt đang chạy từ đầu (useLiveChat.resync). */
  liveResync?: () => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  viewRef: RefObject<string>;
  activeProjectId: string | null;
  conversationId: string | null;
  messages: Message[];
  chosenModel: string;
  effectiveEffort: ChatSelection['effort'];
  webSearch: WebSearchMode;
  /** Tin này là Nghiên cứu sâu (nhãn trên khung nhập); trang tắt nhãn sau khi gửi. */
  research?: boolean;
  clearResearch?: () => void;
  emptyChat: boolean;
  readOnly: boolean;
  loadFailed: boolean;
  loadingConversation: boolean;
  chatSelection: ReturnType<typeof useChatSelection>;
  recovery: ReturnType<typeof useReplyRecovery>;
  navigate: NavigateFunction;
  canResumeEdit: (edit: EditDraft) => boolean;
  isSelectedReply: (reply: ActiveReply) => boolean;
  handleUnauthorized: () => void;
  refreshConversations: () => Promise<void>;
  setConversationId: SetState<string | null>;
  setDocumentRefresh: SetState<number>;
  setEditTarget: SetState<Message | null>;
  setError: SetState<string | null>;
  /** Tin vừa gửi đang chờ có mạng (khung báo trên ô nhắn). */
  setHeld: SetState<boolean>;
  setMessages: SetState<Message[]>;
  setNotice: SetState<string | null>;
  setRetryAvailable: SetState<boolean>;
  setShowJump: SetState<boolean>;
  closeSources: () => void;
  onPageSuggestion?: (documentId: string) => void;
  setStopping: SetState<boolean>;
  setStreaming: SetState<boolean>;
};

/** Mất mạng mà việc dò lại thấy có mạng ngay: chỉ thử lại chừng này lần, để không gửi mãi một tin không gửi nổi. */
const QUICK_RETRIES = 3;
const RECEIPT_POLL_MS = 1500;
const isLost = (err: unknown) => err instanceof TypeError || (err instanceof DOMException && err.name === 'NetworkError');
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason);
  const stop = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});

export async function sendChatTurn(ctx: ChatTurnContext, revision?: ChatRevision) {
  const { abortRef, acceptDraft, activeProjectId, authVersion, canResumeEdit, chatSelection, chosenModel,
    composerBoxRef, composerFrom, conversationId, conversationIdRef, draft, draftFiles, editDrafts, effectiveEffort,
    emptyChat, handleUnauthorized, holdDraft, isSelectedReply, loadFailed, loadingConversation, messages, navigate, nearBottom,
    readOnly, recovery, refreshConversations, releaseDraft, replyRef, resolveEdit, retryRevision, saveEdit, setConversationId,
    setDocumentRefresh, setEditTarget, setError, setHeld, setMessages, setNotice, setRetryAvailable, setShowJump,
    closeSources, setStopping, setStreaming, snapshotDraft, stopTicketRef, textareaRef, viewRef, webSearch } = ctx;
  // Nghiên cứu sâu chỉ cho câu hỏi mới: sửa lại tin cũ thì gửi như chat thường.
  const research = Boolean(ctx.research) && !revision;
  const text = revision ? revision.text.trim() : messageText(draft);
  const hasAttachments = revision ? Boolean(revision.target.attachments?.length) : draftFiles.length > 0;
  if ((!text && !hasAttachments) || readOnly || abortRef.current || loadingConversation || loadFailed || recovery.pending) return;
  // Sửa tin cũ có đường đối chiếu riêng (useEditDraftCheck) nên không vào hàng chờ mạng.
  if (revision?.inlineEdit && !recovery.online) return;

  const pending = revision ? [] : draftFiles;
  const sentDraft = revision ? null : snapshotDraft();
  const sentQuote = revision ? undefined : sentDraft?.quote;
  const previousMessages = messages;
  const revisionIndex = revision ? messages.findIndex(m => m.id === revision.target.id) : -1;
  if (revision && revisionIndex < 0) {
    setRetryAvailable(false);
    setError("Hãy mở lại cuộc trò chuyện trước khi sửa hoặc tạo lại câu trả lời này.");
    return;
  }
  const previousEdit = revision?.inlineEdit ? editDrafts.find(edit => edit.messageId === revision.target.id) : undefined;
  if (previousEdit && !canResumeEdit(previousEdit)) return;
  const requestId = previousEdit?.requestId ?? crypto.randomUUID();
  ctx.ownRequests.current.add(requestId);
  const pendingEdit = revision?.inlineEdit && revision.target.id
    ? { messageId: revision.target.id, text: revision.text, requestId } : undefined;
  if (pendingEdit) saveEdit(pendingEdit);
  const prefix = revision ? messages.slice(0, revisionIndex) : messages;
  // A revised reply replaces the selected message; its source panel must not attach to the new reply by index.
  if (revision) closeSources();
  recovery.cancel();
  setRetryAvailable(false);
  retryRevision.current = revision;
  setEditTarget(null);
  setError(null);
  setNotice(null);
  // Tin đầu của cuộc mới: nhớ chỗ ô nhắn đang đứng để trượt nó xuống đáy.
  if (emptyChat) composerFrom.current = composerBoxRef.current?.getBoundingClientRect().top ?? null;
  setStreaming(true);
  setStopping(false);
  nearBottom.current = true;
  setShowJump(false);


  const optimistic: ChatAttachment[] = pending.map((item) => ({
    id: item.id,
    name: item.file.name,
    mime: item.file.type || "application/octet-stream",
    kind: isImageFile(item.file) ? "image" : "file",
    size: item.file.size,
    url: item.previewUrl || "",
  }));

  const startedAt = performance.now();
  const reply: ActiveReply = { id: conversationId, projectId: activeProjectId,
    selection: { model: chosenModel, effort: effectiveEffort }, retry: revision, messages: [
    ...prefix,
    { role: "user", content: text, attachments: revision?.target.attachments || optimistic,
      ...((revision?.target.quoted_source ?? sentQuote) ? { quoted_source: revision?.target.quoted_source ?? sentQuote } : {}) },
    // Bước "chờ" chỉ có ở trình duyệt: bước đầu tiên máy chủ gửi thay nó.
    { role: "assistant", content: "", workStartedAt: startedAt,
      work: { ms: 0, steps: [{ id: 'wait', kind: 'wait', label: 'Đang gửi và chờ máy chủ…', state: 'live', start: 0 }] } },
  ] };
  replyRef.current = reply;
  setMessages(reply.messages);

  // Mất mạng thì bộ hủy của lần gửi đó đã bị cắt, nên lần sau dùng bộ mới.
  let controller = new AbortController();
  abortRef.current = controller;
  const stopTicket: StopTicket = { requestId, dispatched: false };
  stopTicketRef.current = stopTicket;
  let activeId = conversationId;
  let accepted = false;
  let completed = false;
  let interrupted = false;
  let serverStopped = false;
  // Máy chủ đã gửi bản chốt của nhật ký "Đang làm" (sự kiện "work").
  let finalWork = false;
  let storedUserId: number | undefined;
  const session = authVersion.current;

  const writeReply = (change: SetStateAction<Message[]>) => {
    if (session !== authVersion.current) return;
    reply.messages = typeof change === 'function' ? change(reply.messages) : change;
    if (isSelectedReply(reply)) setMessages(reply.messages);
  };

  // Câu trả lời đang viết luôn là tin cuối.
  const updateReply = (change: (last: Message) => Message) => {
    if (session !== authVersion.current) return;
    writeReply((prev) => {
      const last = prev[prev.length - 1];
      return last?.role === "assistant" ? [...prev.slice(0, -1), change(last)] : prev;
    });
  };
  // Bước tới sau khi bấm Dừng thì bỏ: nhật ký đã chốt ở lúc dừng (các handler bên dưới kiểm controller.signal).

  const acceptMessage = (id: string, _usedEffort: string, storedMessage?: Message) => {
    if (session !== authVersion.current || (accepted && activeId === id)) return;
    accepted = true;
    storedUserId = storedMessage?.id;
    activeId = id;
    const selected = isSelectedReply(reply);
    reply.id = id;
    if (selected) {
      chatSelection.accepted(id, reply.selection);
      conversationIdRef.current = id;
      setConversationId(id);
      const path = chatRoute(id);
      if (viewRef.current === 'chat' && window.location.pathname !== path) {
        navigate({ pathname: path, search: window.location.search }, { replace: !revision });
      }
    }
    if (sentDraft) acceptDraft(sentDraft, selected ? id : undefined);
    if (pendingEdit && storedMessage?.id && storedMessage.content === text) resolveEdit(pendingEdit);
    if (storedMessage) reply.retry = { target: storedMessage, text: storedMessage.content };
    if (selected) retryRevision.current = reply.retry;
    if (storedMessage) writeReply(prev => [...prev.slice(0, -2), storedMessage, prev[prev.length - 1]]);
    updateReply(last => last.work ? { ...last, work: { ...last.work, steps: last.work.steps.map(step =>
      step.kind === 'wait' ? { ...step, label: 'Đang chuẩn bị câu trả lời…' } : step) } } : last);
  };

  const setWaitLabel = (label: string) => updateReply(last => last.work ? { ...last, work: { ...last.work, steps: last.work.steps.map(step =>
    step.kind === 'wait' ? { ...step, label } : step) } } : last);

  /** Mất mạng trước khi máy chủ xác nhận tin: giữ tin, đợi có mạng, rồi hỏi máy chủ lượt này tới chưa. Trả true khi cần
   * gửi lại (cùng mã lượt, nên hai bản có tới cả hai thì máy chủ cũng chỉ nhận một). */
  let dispatched = false;
  let quick = 0;
  const waitForNetwork = async (): Promise<boolean> => {
    // Vừa bấm Dừng thì mất mạng: coi như đã dừng, đừng tự gửi lại.
    if (stopTicket.promise) await stopTicket.promise;
    if (stopTicket.wanted && !controller.signal.aborted) controller.abort();
    stopTicket.dispatched = false;
    if (controller.signal.aborted && !networkInterrupted(controller)) throw controller.signal.reason;
    controller = new AbortController();
    abortRef.current = controller;
    stopTicket.held = true;
    recovery.lost();
    setHeld(true);
    setWaitLabel('Đang chờ có mạng lại…');
    if (sentDraft) holdDraft(sentDraft, draft);
    try {
      for (;;) {
        const since = Date.now();
        await recovery.whenOnline(controller.signal);
        if (session !== authVersion.current) return false;
        if (Date.now() - since < 2000) {
          quick += 1;
          if (quick > QUICK_RETRIES) throw new Error('Chưa gửi được tin. Bạn thử lại nhé.');
          await pause(quick * 1000, controller.signal);
        } else quick = 0;
        if (!dispatched) return true;
        let receipt;
        try {
          receipt = await getChatTurnReceipt(requestId, controller.signal);
        } catch (err) {
          if (!isLost(err) || controller.signal.aborted) throw err;
          recovery.lost();
          continue;
        }
        if (receipt.state === 'missing') return true;
        if (receipt.state === 'saved') {
          const asked = reply.messages.at(-2);
          acceptMessage(receipt.conversation_id, effectiveEffort, { ...asked, id: receipt.message_id, role: 'user', content: receipt.content });
          // Tin đã tới từ lần trước: phần còn lại là đọc câu trả lời, như khi luồng bị ngắt giữa chừng.
          throw new NetworkError();
        }
        if (receipt.state !== 'pending') throw new Error('Chưa gửi được tin. Bạn thử lại nhé.');
        await pause(RECEIPT_POLL_MS, controller.signal);
      }
    } finally {
      stopTicket.held = false;
      if (session === authVersion.current) setHeld(false);
    }
  };

  try {
    const attachments: OutgoingAttachment[] = await Promise.all(
      pending.map(async (item) => ({
        name: item.file.name,
        mime: item.file.type,
        data: await fileToBase64(item.file),
      })),
    );

    await chatSelection.waitForSave(conversationId);
    if (session !== authVersion.current || (controller.signal.aborted && !networkInterrupted(controller))) return;
    // Nhãn Nghiên cứu sâu chỉ dùng cho một tin, như ChatGPT.
    if (research) ctx.clearResearch?.();
    const canHold = !revision?.inlineEdit;
    let again = false;
    /** Máy chủ báo lượt này đã được nhận: bản gửi trước tới trễ hơn lần hỏi, hỏi lại thay vì báo lỗi. */
    let received = false;
    const deliver = () => sendMessage(
      {
        requestId: stopTicket.requestId,
        message: text,
        projectId:activeProjectId,
        conversationId,
        branchMessageId: revision?.target.id,
        effort: effectiveEffort,
        webSearch,
        attachments,
        model: chosenModel,
        quotedSource: sentQuote,
        research,
      },
      {
        onMeta: acceptMessage,
        // Máy chủ đang đủ lượt chạy: dòng chờ nói rõ đang xếp hàng thay vì "chờ máy chủ" chung chung (2/12/2026).
        onQueue: (position) => {
          if (accepted || controller.signal.aborted) return;
          setWaitLabel(position === 1 ? 'Peto đang bận, sắp tới lượt bạn…' : `Peto đang bận, bạn đứng thứ ${position}…`);
        },
        onStopped: () => { serverStopped = true; },
        onDelta: (chunk) => updateReply(last => ({ ...last, content: last.content + chunk })),
        onReplace: (rest) => updateReply(last => ({ ...last, content: rest })),
        // Nhật ký "Đang làm" do máy chủ dựng (features/chat/work_log.py); cách cập nhật dùng chung với tab nhận lượt
        // của thiết bị khác (replyEvents.ts).
        onStep: (step) => { if (!controller.signal.aborted) updateReply(last => withStep(last, step)); },
        onThinking: (piece, id) => { if (!controller.signal.aborted) updateReply(last => withThinking(last, piece, id)); },
        onWork: (work) => {
          if (controller.signal.aborted) return;
          finalWork = true;
          updateReply(last => withWork(last, work));
        },
        onResearch: (state) => {
          if (!controller.signal.aborted) updateReply(last => withResearch(last, state));
        },
        onSources: (sources) => {
          if (!controller.signal.aborted) updateReply(last => withSources(last, sources));
        },
        onSourceActivity: (web) => {
          if (!controller.signal.aborted) updateReply(last => withSourceActivity(last, web));
        },
        onArtifact: (artifact) => {
          if (controller.signal.aborted) return;
          updateReply(last => withArtifact(last, artifact));
          if (isSelectedReply(reply)) setDocumentRefresh(value => value + 1);
        },
        onPageSuggestion: (documentId) => {
          if (controller.signal.aborted || !isSelectedReply(reply)) return;
          setDocumentRefresh(value => value + 1);
          ctx.onPageSuggestion?.(documentId);
        },
        onError: (message, status) => {
          if (session !== authVersion.current) return;
          if (!accepted && again && status === 409) {
            received = true;
            return;
          }
          if (!accepted && status === 404 && pendingEdit) {
            resolveEdit(pendingEdit, { ...pendingEdit, requestId: previousEdit?.requestId, conflict: true });
            return;
          }
          reply.error = message;
          if (!isSelectedReply(reply)) return;
          setError(message);
          setRetryAvailable(accepted || !pendingEdit);
        },
        onDone: (messageId) => {
          completed = true;
          if (Number.isSafeInteger(messageId) && messageId! > 0) updateReply(last => ({ ...last, id: messageId }));
        },
      },
      controller.signal,
    );
    for (;;) {
      if (canHold && !recovery.isOnline()) {
        if (!await waitForNetwork()) return;
        setWaitLabel('Đang gửi và chờ máy chủ…');
      }
      stopTicket.dispatched = true;
      dispatched = true;
      received = false;
      try {
        await deliver();
        if (!received) break;
      } catch (err) {
        if (!canHold || accepted || !(isLost(err) || networkInterrupted(controller))) throw err;
      }
      again = true;
      if (!await waitForNetwork()) return;
      setWaitLabel('Đang gửi và chờ máy chủ…');
    }
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      handleUnauthorized();
    } else if (!controller.signal.aborted) {
      interrupted = true;
      reply.error = err instanceof Error ? err.message : 'Chưa gửi được tin. Bạn thử lại nhé.';
      if (session === authVersion.current && isSelectedReply(reply)) {
        setError(reply.error);
        setRetryAvailable(accepted || !pendingEdit);
      }
    }
  } finally {
    const stopResult = stopTicket.promise ? await stopTicket.promise : null;
    if (!accepted && stopResult?.conversation_id && stopResult.message) acceptMessage(stopResult.conversation_id, effectiveEffort, stopResult.message);
    if (stopResult?.state === 'complete') completed = true;
    const stoppedByUser = !completed && (serverStopped || stopResult?.stopped === true ||
      (!stopTicket.dispatched && controller.signal.aborted && !networkInterrupted(controller)));
    if (session === authVersion.current) {
      if (!accepted && pendingEdit && !previousEdit?.requestId && (!stopTicket.dispatched || serverStopped || stopResult?.stopped)) {
        resolveEdit(pendingEdit, { messageId: pendingEdit.messageId, text: pendingEdit.text });
      }
      if (!accepted && sentDraft) releaseDraft(sentDraft);
      if (stoppedByUser && !accepted && dispatched && !serverStopped && !stopResult) {
        // Dừng lúc chờ mạng, mà lần gửi trước có thể đã tới máy chủ: có mạng thì báo dừng, để Peto khỏi trả lời.
        ctx.ownRequests.current.delete(requestId);
        void recovery.whenOnline(new AbortController().signal).then(() => stopChat(requestId)).catch(() => {});
      }
      if (stoppedByUser && isSelectedReply(reply)) {
        reply.error = undefined;
        setError(null);
        setRetryAvailable(false);
      }
      if (!accepted) writeReply(previousMessages);
      else {
        const elapsed = Math.round(performance.now() - startedAt);
        writeReply((prev) => {
          const last = prev[prev.length - 1];
          if (last?.role !== "assistant") return prev;
          const work = finalWork ? last.work : closeWork(last.work, completed, elapsed);
          // Lượt hỏng trước khi có chữ giữ nhật ký ở trình duyệt. Lượt chủ động dừng được máy chủ lưu cả khi trống.
          // Lượt hoàn tất có mã tin của máy chủ cũng đã lưu dù rỗng: Peto im lặng có chủ đích (dòng mờ hiện ngay).
          const stored = Boolean(last.content || last.artifacts?.length || (completed && last.id));
          if (!stored && !work?.steps.length && !stoppedByUser) return prev.slice(0, -1);
          return [...prev.slice(0, -1), { ...last, work, workStartedAt: undefined, local: stored || stoppedByUser ? undefined : true,
            status: completed ? "complete" : "incomplete", stopped: stoppedByUser || undefined }];
        });
      }
      // Dừng sau khi máy chủ đã nhận tin thì bong bóng tự ghi "Đã dừng"; chỉ lượt chưa kịp gửi mới cần dòng báo.
      if (stoppedByUser && !accepted && isSelectedReply(reply)) setNotice("Đã dừng gửi. Tin vẫn còn trong ô nhắn.");
      if (activeId || !accepted) void refreshConversations();
      if (accepted && activeId && (revision || (completed && !reply.messages.at(-1)?.id))) {
        // Fetch stable IDs for edit/regenerate; preserve the local progress log.
        try {
          const stored = await getMessages(activeId);
          // Bong bóng chỉ có ở trình duyệt (lượt hỏng) không có trong danh sách đã lưu: bỏ qua khi khớp thứ tự.
          if (session === authVersion.current) writeReply(current => {
            let index = 0;
            return current.map(row => {
              if (row.local) return row;
              const saved = stored[index++];
              if (!saved || saved.role !== row.role || saved.content !== row.content) return revision ? { ...row, id: undefined } : row;
              return { ...row, id: saved.id, reply_variants: saved.reply_variants, question_variants: saved.question_variants, quoted_source: saved.quoted_source };
            });
          });
        } catch { if (revision) writeReply(current => current.map(row => ({ ...row, id: undefined }))); }
      }
      if (!stoppedByUser && (interrupted || networkInterrupted(controller)) && accepted && activeId && storedUserId !== undefined) {
        // Từ 23/11/2026 lượt chạy tiếp trên máy chủ khi luồng của tab đứt: thôi bỏ qua lượt của chính tab trong đồng bộ
        // trực tiếp và nối lại, để chữ tiếp tục chạy; recovery đọc bản đã lưu khi lượt xong.
        ctx.ownRequests.current.delete(requestId);
        ctx.liveResync?.();
        recovery.interrupt({ conversationId: activeId, userMessageId: storedUserId });
      }
    }
    if (accepted) for (const item of pending) if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    setStreaming(false);
    setStopping(false);
    abortRef.current = null;
    if (stopTicketRef.current === stopTicket) stopTicketRef.current = null;
    if (viewRef.current === 'chat' && isSelectedReply(reply)) focusComposerIfOwned(textareaRef.current);
  }
}

export function stopChatTurn(ctx: Pick<ChatTurnContext, 'stopTicketRef' | 'abortRef' | 'setStopping' | 'authVersion' | 'setError'>) {
  const { stopTicketRef, abortRef, setStopping, authVersion, setError } = ctx;
  const ticket = stopTicketRef.current;
  const controller = abortRef.current;
  if (!controller || ticket?.promise) return;
  setStopping(true);
  if (ticket) ticket.wanted = true;
  if (!ticket?.dispatched) { controller.abort(); return; }
  const session = authVersion.current;
  ticket.promise = stopChat(ticket.requestId).then(result => {
    if (result.stopped) controller.abort();
    else if (session === authVersion.current) setStopping(false);
    if (!result.stopped) ticket.wanted = false;
    return result;
  }).catch(() => {
    ticket.promise = undefined;
    if (session === authVersion.current) {
      setStopping(false);
      setError('Chưa xác nhận được Dừng trên máy chủ. Bạn bấm Dừng lại nhé.');
    }
    return null;
  });
}
