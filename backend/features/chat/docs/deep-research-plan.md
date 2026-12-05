# Deep research plan (2026-12-05)

The owner asked about GPT Researcher (open-source survey, 2026-12-05), wanted it like ChatGPT's Deep research (a separate
item in the composer "+" menu, not merged with web search), sent screenshots of ChatGPT's flow, and picked
**"Duyệt kế hoạch"** from the second mockup round (plan card with Edit / Cancel / Start and a 60-second auto-start,
progress inside the card, a report card that expands into the side panel). The mockups were deleted after the pick.

## Flow

1. **Choose.** The composer "+" menu gets "Nghiên cứu sâu · Báo cáo chi tiết, mất vài phút" under "Tìm kiếm web". It
   adds a chip "Nghiên cứu sâu ×" for the next message only. The sent bubble shows a blue "Nghiên cứu sâu" label
   before the question. It works even when web search is switched off.
2. **Plan (short normal turn).** `POST /api/chat` with `research: "plan"`. One Grok call with a planning prompt returns
   `{title, steps[3–6]}`; the assistant message stores `research = {state: "awaiting", title, steps, auto_start_at}`
   and a short Vietnamese text ("Mình sẽ nghiên cứu theo kế hoạch trên…"). New SSE event `research_plan`.
3. **Approve.** On the plan card:
   - **Bắt đầu** → `POST /api/research/{message_id}/start`;
   - **Sửa** → `POST …/revise {feedback}`: one short call rewrites the steps (new steps highlighted) and restarts the
     countdown;
   - **Hủy** → `POST …/cancel`.
   - **Auto-start:** the server starts the run at `auto_start_at` (60 s after the plan, reset by a revision) with a
     process-local timer, like other in-memory state (single process). After a restart, overdue plans stay
     "awaiting" and show Bắt đầu.
   - Endpoints check ownership (another owner's message → 404) and state (start twice → 409).
4. **Run.** Same assistant message, `research.state = "running"`, inside the existing detached-turn machinery (survives
   a closed tab, Stop works, live sync to other tabs). `PETO_TURN_TIMEOUT_SECONDS` is 900 s, enough for a 3–8 minute
   run; the engine keeps its own budget (default 420 s) and leaves time to write.
   - **Own admission** like Imagine (`PETO_RESEARCH_MAX_CONCURRENT`, default 2, plus a queue), so long runs never hold
     Chat's three slots.
   - **Search rounds** (`features/research/engine.py`): each plan step is one Grok call with web search forced on and
     a prompt that returns `{learnings: [{text, source_url}], follow_ups: [...]}`; two steps at a time; then at most
     two follow-up queries (depth 2, as GPT Researcher's defaults). Sources go through `normalize_sources`.
   - **Writer:** Grok writes the report in Markdown in parts (Chat's xAI cap is 8,192 visible tokens per call), citing
     only collected sources with the existing `[web:n]` markers, and marking unsupported points as "Chưa kiểm chứng
     được". With too few sources it says so instead of guessing (ChatGPT's report on Peto guessed "Shopify").
   - **Output:** the report becomes a Word document artifact through `DocumentSession` (existing panel, Word/PDF
     export); the message text is a 2–4 sentence summary; `message.sources` holds every source.
   - **Progress:** steps go through `WorkLog` and a new SSE `research_progress` (step states, sources read, elapsed),
     stored on the message so a reload shows the same card.
   - **Stop:** writes a short report from the learnings so far, labelled "Chưa đầy đủ" (owner to confirm).
5. **Frontend.** Menu item and chip; bubble label; `ResearchCard` (awaiting with countdown ring from `auto_start_at`,
   revising, running with Chỉnh hướng and ■, stopped, done); report card with a preview of the document, download menu
   and ⤢ opening the document panel; "Đang mở báo cáo ở bảng bên ›" while it is open. Phone layout: the card is
   full width and the panel is the existing full-screen document view.
6. **Limits and cost.** Every call is already measured by `usage_events` / the usage ledger. Until the weekly pool
   blocks, a per-account daily cap `PETO_RESEARCH_DAILY` (owner to decide; owner accounts exempt). Peto (Grok) only at
   first; Luna and Haiku later.
7. **Tests.** Engine with `MockProvider` (fake searches and sources, magic word `__nghiencuu__`), endpoints (start,
   revise, cancel, auto-start, ownership, double start), SSE and persistence across reload, stop with a partial report,
   daily cap, admission; frontend unit tests for the card states; Playwright PC and phone for the whole flow.

## Decisions (owner, 2026-12-05)

- Stop mid-run writes a short report from what was found, labelled "Chưa đầy đủ".
- No daily cap at first: `PETO_RESEARCH_DAILY` exists with default 0 (unlimited); the owner sets 5 if the usage
  ledger shows it is costly.

## Architecture as built (revised after reading `features/chat/live.py`)

Planning and research are **one chat turn** that waits for the owner's decision, the way Stop already reaches a running
turn. This reuses the SSE stream of the sending tab, the live hub for other tabs, detached execution, timeouts and
persistence, instead of a second background job.

- `ChatRequest.research: bool` (Chat tab, a model with web search; otherwise a Vietnamese 400).
- `_ChatTurn.events()` takes a slot from `research_admission` (own `Admission`, `PETO_RESEARCH_MAX_CONCURRENT` 2,
  `PETO_RESEARCH_MAX_QUEUE`) instead of Chat's when `research` is set.
- `_ChatTurn._reply()` runs `features/research/run.py` instead of one `_stream_reply` call:
  1. plan call (no web) → SSE `{"type": "research", "research": state}` with `state.phase = "awaiting"`,
     `deadline` (epoch seconds);
  2. waits on `features/research/control.py` (in-memory, keyed by owner and request id) for `start`, `revise`
     (feedback → one re-plan call, new deadline), `cancel`, or the deadline (start);
  3. search calls per step with `web_search="on"` (two at a time), then up to two follow-ups; each emits `research`
     state updates, the usual `sources` events and work-log steps;
  4. writer call streams the report as the message text (`delta`), in parts when long; a `stop` action during
     searching skips to a short "Chưa đầy đủ" report.
- `POST /api/chat/research` `{request_id, action, feedback?}` delivers the action: 404 when the owner has no such
  waiting/running research turn, 409 when the action does not fit the phase.
- The research state is saved inside the message's `work` JSON as `work["research"]`, so a reload draws the same card.
- Prompts in `prompts/research.py` (English), each with a marker the mock provider recognises.

## Stages (each its own branch and commit; merge on the owner's word)

| Stage | What | Visible to users |
| --- | --- | --- |
| 1 | Engine, plan turn, endpoints, auto-start, admission, cap, mock; backend tests | No (no UI entry yet) |
| 2 | "+" item, chip, bubble label, plan card (approve, revise, cancel, countdown), progress | Yes, report as plain text |
| 3 | Word report artifact, report card with preview, side panel, stop with partial report | Yes, complete |
| 4 | Live runs on peto.peagy.com with Grok, fixes, notes | — |
