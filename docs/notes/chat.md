# Web Chat notes

Scope: Web Chat: providers and models, the `POST /api/chat` lifecycle, work log, tools, web search, sources and citations, long context, recovery, prompts and Chat UX.

Moved out of `CLAUDE.md` on 2026-11-12 (G0.2). Write new notes for this area here, not in `CLAUDE.md`. Current behaviour comes first, then the dated log, newest first.

# Current behavior

### Photos from the web (2026-12-27, branch `web-images`)

The owner asked for what Claude does: real photos inside an answer. They picked mock-up A, a grid with one large photo and
two small ones, "+1" for the rest, the site name in a corner and "Ảnh từ web" below.

- **Search.** Grok only, Chat only: `capabilities.select(image_search=True)` adds `enable_image_search` to the hosted
  `web_search` tool. Same price per call as page search. `ResponsesProvider.image_search` is False, so Luna and Haiku get
  `NO_WEB_IMAGES_PROMPT` (suggest the Peto model). Companion and side calls pass `images=None`: no photo text at all.
  `WEB_IMAGES_PROMPT` tells Grok to show photos on its own when seeing the thing matters.
- **What Grok returns** (real answer, 2026-12-27): `![page title](image URL)` lines in the text, each covered by a
  `url_citation` whose title is `img-1`, `img-2`…. The page behind a photo is not given. Image searches are
  `web_search_call` items with ids starting `is_`.
- **Only marked photos are shown.** `shared/web_images.found_image` turns such an annotation into a source of
  `kind: "image"` with a signed `src`. Any other `![…](…)` becomes a text link. Without this, a hostile page could make Peto
  write an image address that carries the chat text to its server. Do not relax it.
- **Images are not sources.** They travel in `message.sources` but `safeSources`, `display_sources`, the "N nguồn" count,
  exports and the history sent back to the model all skip them.
- **Fetching** (`features/chat/web_images.py`, `GET /api/web-images/{signature}/{token}?size=s|l`). The browser never contacts
  the site (CSP blocks it, and the site would see the reader's address). Public route: the signature is the permission, so
  shared chats work. The network layer resolves the host and connects only to public addresses, on every redirect. Limits:
  12 s, 12 MB, 40 million pixels, two pictures decoded at a time, 3 redirects, ports 80/443, no SVG. Pillow redraws the picture as WebP (900 and 1920 px)
  into a disk cache. A failure is remembered for two minutes.
- **Wikimedia refuses the download** (403) from a client without contact details. `PETO_WEB_IMAGE_CONTACT` adds one to the
  User-Agent; empty by default because it would name the owner's site to every image host. Other sites work without it.
- **Grid.** `webImageData.ts` (remark plugin, site names, joining image lines) and `WebImages.tsx`. Three slots are held
  while the answer is being written, so the text below does not jump. Failed photos drop out and the spare ones move up.
  The viewer is `ChatImageViewer` with `origin` (link to the original).
- **On a phone** (2026-12-27, branch `web-images-swipe`, after the owner's video of Claude): the grid is 5:6, and the viewer
  keeps only a close button on top; the site name (link to the original), the title (always two lines high, so photos do
  not jump) and "‹ 1/4 ›" sit below the photo, over a dark layer that lets the chat show faintly. Extra photos behind "+1"
  are fetched when the viewer opens. Swiping is described in `frontend.md` with `ChatImageViewer`.
- Mock: a message containing `__images__` answers with four real photos.
- Tried on real Grok, three questions: photos came unasked for "GT3 RS khác Turbo S chỗ nào" (0.075 USD in all, two page
  searches and three image searches), and "chèn ảnh từ Google vào chat được không" got a plain yes.
- Not done: Luna. OpenAI documents image search at 10 USD per 1,000 calls, not confirmed for this model.

The same day, the promise detector learned "để Peto lật/giở/mở/đọc… xem…": Peto had ended a turn with "Để Peto lật docs xem
chat có nhét ảnh Google vào được không đã~", and only one word was allowed between "để Peto" and "xem".

### Chat summary limit is 60 seconds (2026-12-25, branch `chat-summary-timeout`)

`PETO_CHAT_SUMMARY_TIMEOUT_SECONDS` went from 20 to 60, its maximum. On the VPS, 53 of 74 summaries since 2026-11-04 hit the
20-second limit, all on Grok (nobody had a due summary on another model). Finished ones took 14.8 s on average, 19 s at most.
Grok wrote about 85 tokens per second (slowest 59), half of it reasoning, while a summary may use 3,072 output tokens
(about 36 s, 52 s when slow). A cut summary saves nothing, so the next turn sends the same batch again: once 20 cuts in a row.
The summary runs after the reply, so nobody waits longer. Smaller batches would mean more calls without shortening the
output, and a silence-based limit is not needed because the output is already capped.

### Chat modules, projects and archival (from "Backend layout", 2026-10-01)

Chat is split into `features/chat/api.py`, `schemas.py`, `service.py`, `history.py`, and `prompt_context.py`.
Projects live in `features/projects/` and `storage/projects.py`, with `conversations.project_id` migrated at startup.
Project IDs and selected file IDs are owner-checked before chat writes and inside admission; branches retain the project.
Project instructions apply each turn; only explicitly selected files (up to 4, total 32,000 extracted characters) enter
the system context. No automatic history sharing across project chats. PDFs/DOCX/text are cached after upload; project
files are SQLite BLOBs included in normal database backups. Limits: 50 projects per account, 20 files/64 MB per project,
8 MB per file. Deleting a project preserves conversations and their existing attachments, returning chats to recents.
Frontend `features/projects/` owns the Projects page (`/projects`, since 2026-12-25), the top-left chat project name (a
link to that page) and the move dialog. Recents list every chat, project chats with a folder icon. There is no shared-file
picker; files are attached directly in chat. Legacy project instructions/files APIs and stored data are preserved.
Projects currently apply to web chat only, not Companion/CLI.
Chat archival uses `conversations.archived` (migrated to 0 for existing rows). Default lists/search/project counts
exclude archived chats; `GET /api/conversations?archived=true` lists only the current owner's archived web chats.
PATCH `archived` retains titles, pin state, project membership, messages, attachments and generated documents.
Settings -> archived conversations supports search, paging, read-only opening, restoration and confirmed permanent
deletion. Restoring returns to the old project, or recents after project deletion. Chat sends/branches reject archived
conversations before admission and recheck after waiting/reading files. Companion is never archived by this API.
The first chat page of a project loads when the project is opened; opening it again reuses cached or
pending data; background refreshes retain existing rows. Writes refresh affected folders explicitly, including
renaming/deleting chats in inactive projects. Cache and request guards reset at authentication scope changes.
Provider spies patch `features.chat.service.get_provider`; history budget spies patch `features.chat.history`;
migration tests patch `storage.connection.DB_PATH`. Prompt text, API paths, schema/SQL, resource locations and launch
commands were preserved during the move. Tests keep setting fake environment variables before the first config import.

### Chat routes and drafts (from "Two run modes")

Web Chat now uses `/chat/<conversation-id>`, with `/` for a new chat. A route effect loads messages/settings through
the existing owner-filtered API, including chats outside the recents list and archived read-only chats. Selecting a
chat pushes once; selecting the same chat preserves messages/draft. First-turn SSE metadata replaces the unnamed
entry with its ID; a branch pushes a new entry. Returning from another tab restores the selected Chat URL. Route loads
retain abort/version guards, without remounting Chat. An in-memory snapshot of the one active reply routes stream writes
only to that conversation, so browser history may select another chat without aborting AI or leaking its deltas into
the selected thread; returning while the reply runs uses that snapshot. Late metadata never forces a tab switch.
The single-stream send lock remains. Chat drafts now use `features/chat/useChatDrafts.ts` and `chatDrafts.ts`:
text-only `sessionStorage` entries are keyed by account/conversation; unnamed chats also distinguish project and persona.
Writes debounce 250 ms and flush on scope change, pagehide/beforeunload, hidden document and unmount. Files/previews
stay in memory per draft and are never serialized. New-chat history state stores only owner/project/persona metadata
so F5/Back recover the correct scope, without adding entries for context changes or remounting the composer.
SSE receipt clears only the submitted snapshot, preserving another chat or later changes; pre-receipt failures retain it.
Since 2026-10-10 the Chat textarea remains editable during a reply, letting the user prepare the next message.
Enter/form submit cannot start another turn while streaming; Shift+Enter still inserts a newline, Stop stays available,
and completion never auto-sends the draft. Attachment/model/effort controls retain their existing stream lock.
Chat file drag/drop is handled once by `ChatFileDropZone.tsx` on the existing `.chat-layout` container, including
history, header, composer and the open document panel, excluding Sidebar. A non-interactive overlay dims only
that area and shows a local SVG file cluster and two short Vietnamese lines; no external artwork is fetched.
Only `Files` drags activate it; text/link drags keep their default behavior. Drops reuse `addFiles` for all existing
limits/deduplication and never send a message. Streaming/loading/failed/archived states and open modals block drops.
Leaving the chat, dropping outside, Escape, dragend, blur, hiding the page or changing draft scope clears the overlay.
While Chat is active, accidental file drops on Sidebar/outside are ignored and prevented from navigating to the file;
hidden Chat removes this guard so Imagine's existing drag/drop stays independent. Children are not keyed/remounted.
If the first-turn receipt assigns an ID while the user is still on that unnamed chat, `accept(snapshot, id)` moves
any remaining draft into the new conversation scope, without overwriting a nonempty destination. Background receipts
do not move the selected draft. Tests cover late receipts, next-message send, Stop/errors, F5, Back/Forward and
desktop/mobile browser input with fake APIs only.
Before the server assigns an ID, active-reply selection also checks project/persona so Back between unnamed chat
contexts cannot redirect the wrong entry or display another draft's pending reply.
Logout/confirmed expiry clears all Chat drafts and cached file URLs; a failed auth network check does not erase drafts.
Successful conversation deletion clears its draft; project deletion clears only unnamed project drafts, retaining
drafts of existing conversations. Storage denial/quota errors fall back to memory. Drafts do not sync across devices;
sessionStorage is tab-session storage, not a durable backup. Companion/Imagine persistence is unchanged.
The static fallback also accepts `/chat/<id>` but rejects missing `/chat`, extra segments and paths resembling assets.
It also accepts exactly the Companion settings pages (`_COMPANION_SETTINGS` in `core/static_files.py`, mirroring
`COMPANION_SETTINGS_PATHS` in `app/routes.ts`); any other path under `/companion/settings` is a 404.
Signing in from a Chat deep link records only its same-origin path/query in sessionStorage; the normal OAuth root
callback then replaces that root entry with the requested Chat URL. The pending return is consumed once; auth and
owner checks remain unchanged, with no public sharing or arbitrary redirect target.
Explicit sign-out clears any pending return and replaces the URL with `/` (2026-10-11: switching Google ↔ Discord
from an open chat made the next account land on the previous account's `/chat/<id>`, "Không tìm thấy hội thoại").
A mid-session expiry keeps the URL, so signing back in still returns to that chat.

### AI provider abstraction

`ai/base.py` defines `ChatProvider.stream()` — an async generator yielding text or
`StreamChunk` values (`thinking`, `search`, `sources`). Search progress stays transient;
source metadata is persisted with the assistant message, independently of answer text.
Nothing outside `backend/ai/` knows which provider is active. To add one: write a module in
`backend/ai/`, register it in `_PROVIDERS` in `ai/__init__.py`, set `PETO_AI_PROVIDER`.
Routes, DB and rate limiting need no changes. `xai` is imported lazily so running `mock`
does not require the `openai` SDK.

Providers must raise `ProviderError` for anything the user should see; the message is shown
verbatim in the UI, so it must be written in Vietnamese and be user-appropriate. Anything
else propagates and gets logged as an unexpected error behind a generic message.

### Model choice (Peto and GPT-6)

On 2026-09-17 the owner added OpenAI API billing and picked this design from mockups. `ai/models.py` holds the catalog
and the access rules; the server checks them on every chat turn and agent step, never trusting the UI:

- `peto` (Grok through the web's xAI account) for everyone; `luna` (`gpt-6-luna`) for every signed-in account,
  on the web and in the CLI; `terra` (`gpt-5.6-terra`, until a GPT-6 Terra exists) and `sol` (`gpt-6-sol`) only in the CLI and only for owners
  listed in `PETO_OWNER_ACCOUNTS` (`discord:<id>` or `google:<id>`, bare digits mean Discord). Without `OPENAI_API_KEY`
  the OpenAI choices are hidden (503 if a turn asks for one); under `PETO_AI_PROVIDER=mock` every model uses the mock.
- `get_provider(model)` caches one provider per model. `ai/xai.py` holds `ResponsesProvider`, the tool loop, web search
  and sources shared by `XAIProvider` and `ai/gpt.py`'s `GPTProvider`; subclasses only set the client, model, output
  budget (`PETO_OPENAI_MAX_OUTPUT_TOKENS`, 16000, since reasoning tokens count) and Vietnamese error messages. OpenAI
  reasoning summaries are requested for Chat turns since 2026-12-24; see "Thinking text from Luna and Haiku".
- `POST /api/chat` takes `model` per message, so switching mid-conversation works (history is plain text). Companion must
  stay on `peto` (400). Old roleplay conversations cannot be continued at all (409, see "Roleplay mode (removed)"). Since 2026-10-13 Companion can instead use the user's own API key (`provider` field; see "Companion
  providers"), which never touches the owner's accounts. The title call uses the same model as the first message. `/api/auth/me` returns the account's web
  `models`. On a computer one "Peto · Tự động ▾" button (`ChatSettingsMenu.tsx`) sits in the row under the
  composer, on the right, and opens a menu of models with a "Mức suy nghĩ ›" row that opens the levels beside it (with a single
  model the menu is just the levels); phones
  keep the row under the composer (`MobileChatSettings.tsx`). Since 2026-12-27, see "Composer laid out like
  Claude's" in `frontend.md`. Phones show the send button as an arrow only to keep the bar on one row.
- Asked which model it runs, Peto answers honestly from the runtime block (`provider`, `api_model`), e.g. "I'm Peto,
  running on xAI's grok-4.7 right now" (since 2026-11-23; before that it refused to name the model). The shared core's
  example is neutral ("[provider]'s [model]") because GPT and Claude read it too; only the Grok overlay's example names
  Grok.
- Tests patch `features.chat.service.get_provider` with a callable that accepts the model (`lambda model="peto": ...`).
  `tests/test_models.py` covers the access rules, step costs and the OpenAI call shape with fake clients.

On 2026-10-10 Web Chat gained per-conversation `model`/`effort` columns, migrated at startup with `peto`/`auto`
for old conversations. PATCH `/api/conversations/{id}` saves the pair together, separately from other metadata,
with owner, persona, provider access and effort validation; it does not change the recents ordering. Accepted chat
turns also save the UI choice (including `auto`, rather than the resolved effort for that message). Branches copy
the selection, and changing a branch does not change its source. Reads return a valid fallback and a Vietnamese
notice if a model/effort becomes unavailable, without destroying the stored preference on a read.
`getMessages` returns selection metadata; GET `/api/conversations/{id}/settings` supports lightweight refresh on
window focus/visibility return. `useChatSelection` restores selections without remounting the composer or reloading
messages on focus, serializes writes per chat, guards stale replies/account changes, and waits for pending writes
before sending or reopening that chat. Network save failures are visible; successful sends persist the current
choice again. `peto-model`/`peto-effort` now only supply device-local defaults for chats without an ID, updated by
explicit user choices rather than by opening an existing chat. Across devices, the last server write wins; this
is not continuous push synchronization. Tests use temporary databases/fake APIs, including independent browser
contexts, mobile, F5, Back/Forward and delayed writes; no paid provider requests are needed.

Claude was added on 2026-10-08: `haiku` (`claude-haiku-5-5`) is available to every signed-in account on Web and Agent;
`sonnet` (`claude-sonnet-5-5`) is owner-only in Agent, as explicitly chosen by the owner. Both accept
`low/medium/high/xhigh/max`, never `none`; the API receives `thinking.type=adaptive` and `output_config.effort`.
`ANTHROPIC_API_KEY` is a server-only Default workspace key. Missing key hides Claude; mock uses no credentials.
`ai/claude.py` translates the existing internal Responses-shaped items/events to the native Anthropic Messages SDK,
sharing Web's tool loop and Agent's step handling. It never calls an Anthropic Responses endpoint. Full native
assistant blocks (including thinking signatures and server search results) are held in a `reasoning` wrapper beside
portable text/tool items. Re-sending that group restores the exact native blocks; switching models drops the wrapper.
CLI 0.14.2 keeps groups intact during compaction and can resume histories containing web search items.
Web output budget is `PETO_ANTHROPIC_MAX_OUTPUT_TOKENS` (32768); Agent uses
`PETO_ANTHROPIC_AGENT_MAX_OUTPUT_TOKENS` (128000). Basic native web search is capped at five uses per request;
`pause_turn` continues up to three times and sums usage. HTTP failures are sanitized, no SDK retries silently
spend another request, incomplete/disconnected streams never become successful answers. Haiku costs one Agent step,
Sonnet two, multiplied by the existing effort cost; these are Peto quota units, not Anthropic billing prices.
Tests use the real SDK against fake HTTP/SSE, never real keys or billing. Deployment/key activation is separate.
Prompt caching (2026-10-11; before that no request sent `cache_control`, so the admin page showed 0 cached tokens):
`ClaudeClient` sends the system prompt as a cached stable block followed by the time block (`split_time_context`),
because a per-second clock anywhere before a breakpoint makes everything after it uncacheable. A second marker goes on
the last block of the last message, on a copy so caller history is never edited: always for Agent
(`cache_history="always"`), only inside a tool loop for Chat (a single-round turn would only pay the 1.25× write
premium, since the chat clock still changes every turn). Agent instructions end with `agent_time_context`, rounded to
the hour, so steps within an hour reuse the whole cached history; this also helps OpenAI/xAI automatic caching. Cache
reads and writes are reported in `input_tokens_details` (`cached_tokens`, `cache_write_tokens`) and summed over
`pause_turn`. Real cache hit rates still need checking on the admin page after deployment.
Since 2026-11-12 Chat turns follow "Web Chat stable prefix (G1.1)" in the dated log instead: no clock or snapshot in
system, a history breakpoint even in one-round turns, and Haiku thinking replayed while its prefix is unchanged.
On 2026-10-08 the owner's VPS logs showed `ModuleNotFoundError: No module named 'anthropic'` after adding the key:
the service's venv had not installed the new backend requirements. Web and Agent now share a lazy Claude loader
that converts dependency import failures to an actionable Vietnamese provider error. DEPLOY.md gives the exact
venv install/import-check/restart commands; restarting alone never installs dependencies.

### Voice input in the composer (micro)

Owner's pick (2026-11-20, G5, from mockups): option A, the browser's own speech recognition (Web Speech API), free, with
words appearing while you speak. Server transcription on the owner's OpenAI key (option B) was not chosen.

- A round mic button sits left of Gửi (`features/chat/Composer.tsx`, `useChatDictation.ts`). It only shows where the
  browser has `SpeechRecognition` (Chrome, Edge, Safari; Firefox has none, so no button). Clicking starts listening
  in the chosen language (Vietnamese by default), inside the click so Safari allows it.
- While listening, as in Claude (owner's screenshot, 2026-11-20): the empty box shows "Đang nghe…" in italics, and the
  right of the bar becomes a wave (`DictationWave.tsx`, 18 bars of recent loudness, dots when quiet) with ✕ and ✓;
  the model picker, mic and Gửi are hidden (Dừng stays while Peto is replying). ✓ stops and keeps the words; ✕ stops
  and puts the box back exactly as it was when the mic was clicked. The wave reads a microphone stream only on
  desktop Chrome/Edge (the chosen microphone's stream, or a second default-microphone stream); Safari and phones show
  a waiting wave, because opening a second microphone could cut iPhone recognition.
- Final words are appended to the draft text (links pasted as chips stay); words still being heard show after them and
  the textarea is read-only meanwhile. Stopping keeps the half-heard words as editable text. Enter while listening
  sends everything, including the half-heard part: the composer commits it to the draft, then submits once
  App has the new draft. Switching conversation, hiding the tab or leaving the page stops listening and drops the
  half-heard words.
- It reuses `companion/speech/browserSpeech.ts` (restart after silence, stop after five quick failures, 10 s start
  timeout, 8 s "sound but no words" notice) with `{ chat: true }`, which words its errors without pointing to
  Companion settings. The Companion hearing engine (pause while Peto speaks, auto-send, key providers) is not used.
- Chrome sends the audio to Google's recognition service; nothing goes through the Peto server.
- **Micro and language menu** (`DictationMenu.tsx`, `dictationPrefs.ts`, 2026-11-20, after Claude's dictation menu the
  owner showed): a chevron next to the mic opens a level meter and the list of microphones (✓ on the one in use), then
  "Nhập giọng nói → Ngôn ngữ ›" with a search box (accent-insensitive, also by code) over 22 languages, Vietnamese and
  both Englishes first. No "Tự động": Web Speech needs the language up front. Choices live in `localStorage`
  (`peto-dictation-language`, `peto-dictation-mic`); a change made while listening applies to the next session.
  - Choosing a microphone uses `SpeechRecognition.start(track)` (spec'd, Chrome intent to ship for desktop 133). A
    browser without it silently ignores the track, so support is read from `navigator.userAgentData` (Chromium,
    Chrome or Edge 133+, not mobile) instead of probed. Tried on 2026-11-20 in the Claude app's Chromium 156: an audio
    track is accepted, a video track throws `InvalidStateError`. Elsewhere (Safari, Firefox, phones) the menu shows
    only "Micro mặc định của máy" and opening it does not ask for the microphone.
  - Opening the menu where choice is supported asks for the microphone (needed to read device names), like Claude.
  - Placement (`menuPlacement`): it measures the room above and below the chevron and opens toward the larger side
    with a height that fits (at most 460 px). On the empty screen the composer sits mid-page, and the first version
    opened upward sized for the whole page, losing its top (owner's screenshot, 2026-11-20). Rows keep equal padding
    when a long device name wraps.
  - The microphone is stored as id plus name: device ids change (cleared cookies, private windows; Playwright's
    Chromium issues new ids on every load), so the name finds it again; if neither is there, listening uses the
    default microphone with a notice instead of failing.
- Tests: `tests/dictationPrefs.test.ts`; `browser-tests/chat-dictation.spec.ts` (Chromium fake microphones, a fake
  recognition class recording the language and the track's microphone; menu screenshot on PC and mobile).
- Tests: `tests/chatDictation.test.tsx` (fake `SpeechRecognition`). Three Playwright baselines gained the mic icon.

### Live sync of the Chat tab across tabs and devices

Owner's request (2026-11-21), modelled on Claude: two devices with the same conversation open both see a turn as it
runs, the question, "Đang làm", the text streaming in, sources and files. ChatGPT only shows the other device's reply
once it is done; Companion AIRI's sync (`airi_sync.py`) pushes finished messages only, because its brain runs in the
browser. Chat replies are made on the server, so the server can relay every event.

- **Server** (`features/chat/live.py`): `relay` wraps the `POST /api/chat` stream of `mode == "chat"` turns and copies
  every SSE event from `meta` on (the user message is saved and the conversation known by then; earlier "reading"
  events stay with the sending tab) into an in-process `Hub`, keyed by owner. `GET /api/chat/live` is one SSE stream
  per tab for the whole account: `live_ready`, then a replay of every running turn from its start, then
  `{"type": "live", "request_id", "conversation_id", "event"}` frames, with a `: ping` every 20 s (Cloudflare drops
  idle connections after 100 s). A turn is kept for replay until `done`, `error` or `stopped`; if the sending stream
  closes without one (tab closed, server stop), `live_end` is sent. Limits: 20 tabs per account (429), 2,000 queued
  events per tab (a slow tab is dropped and reconnects), 4 MB replay per turn (a longer one replays as
  `live_partial`). A failing publish is logged and never breaks the turn. Process memory only, like the turn registry
  and the queues: Peto Web runs as one process. Nothing new is stored; no message text is logged.
- **Browser** (`features/chat/useLiveChat.ts`): connects only while the Chat tab is shown, reconnects with backoff
  (1, 2, 5, 10, 30 s). Turns this tab sent itself (`ownRequests`, filled by `sendChatTurn`) are skipped. For a turn
  in the open conversation it loads the saved history up to that turn's question (the server saves the reply as it
  goes, so the history is cut at the question id from `meta`), then builds the reply from the events with the same
  helpers as the sending tab (`replyEvents.ts`: steps, thinking, work, sources, source activity, artifacts). When the
  turn ends it reads the saved conversation again. A turn in another conversation only refreshes the conversation list
  at its start and end, so a chat started on the other device appears at once. After a reconnect, a turn not replayed
  within 0.8 s is taken as finished and read again.
- **UI**: the receiving tab shows the turn exactly like the sending one (live bubble, "Đang làm" timer, Dừng in place
  of Gửi). Dừng there stops the turn through `POST /api/chat/stop` with the turn's `request_id`, and every tab then
  shows "Đã dừng". Sending is off while another device's turn runs in this conversation; switching conversations is
  not blocked.
- Tests: `tests/test_chat_live.py` (hub replay, owner isolation, Companion turns not shared, limits, `live_end`, a
  broken publish, a real chat turn seen by another subscriber), `tests/liveChat.test.tsx`.

### Chat request lifecycle (`POST /api/chat`)

This is the most intricate part of the codebase. The endpoint returns a `StreamingResponse`
of SSE events: `meta` then many `delta` then a terminal `error`, `done`, or `stopped`.

Web Chat sends a fresh `request_id` for each attempt. `POST /api/chat/stop` authenticates the owner, persists
`stopped` in the additive `chat_turns` table and cancels the registered turn, including queue/file-reading waits.
It waits for persistence before acknowledging; an early Stop leaves a tombstone so a late POST cannot start AI.
The client aborts its stream only after confirmation. A failed confirmation remains retryable, never a false Stop.
Timeouts become `timeout`, provider failures `error`; startup marks leftover `running` attempts interrupted.

**The turn outlives the HTTP request (since 2026-11-23).** On 23/11 06:52:58 cloudflared logged "stream canceled by
remote" for a `POST /api/chat` 7 seconds in, and the Grok call was cancelled with it: only "Không thích" was saved and
the tab showed "Câu trả lời chưa hoàn tất". Now `service.chat` starts the turn (`live.relay(controlled_stream())`
plus the after-reply work: title, summary, memory) as an `asyncio` task kept in `_detached_turns`; the response body
(`deliver`) only reads its chunks from a queue, and when the browser goes away it stops queueing for it. The response
still ends when the answer ends and then joins the task through `BackgroundTask(_join_detached)` with
`asyncio.wait`, so the request never cancels the turn. Only Stop (`POST /api/chat/stop`, the turn's CancelScope),
the turn timeout and a server shutdown (`stop_detached_turns()`, which lets each turn persist what it has as
`interrupted`; a turn gets 4 seconds to finish first, see "Stopping the server" in `admin-ops.md`) end a turn early. Tests stop leftover turns after each test (`conftest.detached_chat_turns`).
On the client, an interrupted stream whose question the server accepted removes its `request_id` from `ownRequests`
and calls `useLiveChat.resync()`, which reconnects `/api/chat/live` so the hub replays the running turn from `meta`
and the text keeps streaming; `useReplyRecovery` treats a `running` turn as "continuing" ("Kết nối vừa bị ngắt nhưng
Peto vẫn đang trả lời…") and keeps reading every 3 seconds for up to 16 minutes instead of failing after three reads. The registry matches the deployment's single backend worker; multiple workers would require
cross-worker cancellation/acknowledgment before changing the worker count.

`history.context_rows` removes explicitly stopped unanswered requests from model context and from `agent_question`.
Partial responses/artifacts and attachments remain reference data; their old question is wrapped as an assistant
historical reference, never a pending user task. Image attachments keep the user role. Titles skip stopped turns.
Retry binds a new attempt to the same question; forks copy prior turn states but reactivate their selected target.
Legacy rows have no explicit Stop state and cannot be retroactively classified. `test_chat_turns.py` verifies actual
provider payloads, persisted labels, owner isolation, early Stop, Retry, forks and disconnect distinction using fakes.

Order of operations inside `event_stream()`, and why:

1. `admission.slot(owner)` wraps the whole turn. Cooldown and queue rejection happen
   **before conversation messages are written**, so a throttled request leaves no orphan
   message (only its attempt record). Cooldown is only recorded for requests actually admitted.
   A turn that really waits sends `queue` events before `meta` (see "Queue notice while a turn waits").
2. Conversation ownership is re-checked *inside* the slot — the conversation may have been
   deleted while the request sat in the queue.
3. All SQLite writes are wrapped in `anyio.CancelScope(shield=True)`. Without the shield,
   the `StreamingResponse` cancel scope aborts the persistence work when the user closes the
   tab, and the message is silently lost.
4. Attachments are written to disk and DB together; on failure the already-written files
   are deleted (`attachment_lib.delete_files`) before re-raising.
5. Streaming failures of any kind (timeout, provider error, disconnect) still persist the
   text collected so far, marked `status="incomplete"`. The UI renders that marker. Never
   change this to drop partial output.
6. There is no automatic retry: a turn that timed out or failed may already have spent provider tokens, so it is
   never repeated invisibly (`test_empty_timeout_does_not_repeat_paid_turn`). The UI offers "Thử lại". A message the server
   never received is different: the browser sends it when the network returns ("Messages wait for the network").

A new conversation is also named here. The cut-from-first-message title (or "Ảnh: <file>" when there is no text) is only
a fallback: after the reply closes, `titles.maybe_generate` makes a second, tiny provider call with the first turns and
overwrites it. A failure keeps the fallback and is retried on later turns, three attempts in all. A user message with
only attachments is passed as "[Only attachments, no text: image.png]", so the topic comes from the reply; until
2026-12-23 such chats were skipped and kept the file name for good (chats that used up their attempts keep it).
The mock provider recognises the request by `titles.TITLE_MARKER`; provider spies in tests
must filter it out or they capture the title call instead of the chat call.

`effort` is `auto` by default and resolved by `ai/routing.choose_effort` . Since G2.2 (2026-11-18) markers match
whole words ("thanh toán" is not math, "rapid" does not contain "api"; bare "toán" is
no longer a marker, only "bài toán", "giải toán", "toán học"…). Since 2026-12-26 a phrase must match with its exact
accents or be typed with none at all: folding everything first turned "chúng mình đi ăn gì" into "chứng minh" (`high`)
and "danh giá" into "đánh giá". Order: a short greeting or thanks with no files is
always `low`; multi-step reasoning markers and proofs give `high`; math or technical markers give `medium`; writing, comparing or reviewing markers
("bài luận", "phân tích", "so sánh", "ưu nhược", "đánh giá", "review", "essay", "compare"…) or a length of
500+ words ("1500 chữ") give `medium`; in the Chat tab only, any attached or selected project file, document mode,
a message of 600+ characters or a code block (fence or indented line) give `medium`; otherwise `low`. Companion
passes no files or document flag. Tests: `tests/test_effort_routing.py` (the audit's #8 table, greetings, signals).
- **Proofs**: "chứng minh" except identity papers (chứng minh thư, chứng minh nhân dân, giấy/số chứng minh). Unaccented
  "chung minh" is usually "chúng mình", so it needs a clear follower ("rang", "dinh ly", "bat dang thuc"…).
- **Trig** needs an angle or variable (sin x, tan 45, cos(2x), sinx) or "hàm sin"; "tan làm" and "đi cos" are not math.
- **Expressions**: links are removed first; both sides of `+ * ^` must be a number, a one-letter variable or f(x). A lone "/"
  is a date, 24/7 or km/h unless a calculation is asked for ("tính 3/4", "3/4 bằng mấy").

**Time limits stop a stuck turn, not a busy one** (2026-10-05). Before, `RESPONSE_TIMEOUTS` (180/300/480 s by effort)
capped the whole turn, and an Excel edit was cut at 5 minutes while Peto was still working.
- `RESPONSE_TIMEOUTS` is now the longest silence: time without any chunk from the provider. `TURN_TIMEOUT_SECONDS`
  (`PETO_TURN_TIMEOUT_SECONDS`, 900) caps everything after the uploads are read: every model call and every tool.
- `_stream_reply` reschedules an `asyncio.timeout_at` on every chunk and raises `TurnTimeout(kind="idle" | "turn")`. The
  error message says which limit was hit and for how long. The `chat_timing` outcome stays `timeout`.
- `ResponsesProvider` yields a `pulse` chunk at most every `PULSE_SECONDS` (10) while the service streams events with
  nothing to show (a long tool call being written, raw reasoning). The service forwards it as an SSE comment
  (`: ping`): the browser parser skips blocks without `data:`, and Cloudflare does not close a silent stream. Title
  and memory calls ignore pulses.
- `tests/test_turn_limits.py` covers steady work outliving the silence limit, silence, the turn cap and pulses.

`mode` is `chat` by default; `companion` comes only from the Companion tab. `_resolve_mode`
rejects anything else with a Vietnamese 400. A companion turn is forced to `effort="low"`, searches the web only
when Peto decides to (see "Companion web search"), accepts image attachments only, must use the `peto` model (400
otherwise) unless it brings the user's own key (see "Companion providers"), and skips the title call. `_build_system_prompt` uses `COMPANION_SYSTEM_PROMPT` as the base prompt instead
of the assistant core (see "Companion persona"), then appends the usual agent/docs guide, Discord memory, profile, and
the Companion memory list plus the thread summary (`companion_memory.memory_block`). Conversations store their
`mode` and a turn must match the conversation's mode; `list_conversations` only returns `chat`
ones, and `GET /api/companion` returns the latest `companion` thread with its recent messages.

### Frontend SSE reader

The endpoint is POST, so `EventSource` cannot be used. `frontend/src/shared/api/api.ts` does the framing by
hand: `fetch`, then `response.body.getReader()`, split on a blank line, parse the `data: `
line. If you add an SSE event type, update `ChatEvent` and `ChatHandlers` in `api.ts` as
well as the emitter in `features/chat/service.py`. Blocks without a `data:` line are skipped, which is what lets the
server send `: ping` comments.

### Work log ("Đang làm")

On 2026-10-05 the owner asked for a timer beside "thinking" and a more useful thinking block, pointing at Claude.ai's
"Worked for 5m 12s". They picked "Dòng thời gian" from three live variants; the others were one status line with a
summary ticker, and a phase bar sized by time spent.
- **Live indicator** (2026-11-27). While a turn runs, a small animated canvas takes the icon's place in the last live row, also
  before the first step. It is gone while the answer is written and after the turn. The user picks it under Cài đặt →
  Giao diện (`frontend.md`, "Live work indicator setting"). Code: `features/chat/indicator/`.
  - **Machine Love - 1 / 2** (`petoMark.ts`, sprite in `petoSprite.ts`): the owner's Peto pixel art (two poses, 30×31
    cells) alternating every 250ms, like their GIF. 1 keeps the colours; 2 draws the ink in `--text`, so it is black on
    light and light on dark. In 1 on the dark theme, black lines that do not touch the face (note, bow) are drawn in
    `--text` so they stay visible. Scaling is "sharp": a whole-number nearest-neighbour upscale, then a smooth
    downscale to the size.
  - **Tetris** (`tetrisMark.ts`): a 6×6 board in Tetris colours, darker shades on light. It is based on the owner's
    artifact "Peto – Thinking indicators". Its mode follows the latest live step (`tetrisMode`):
    | Step | Mode |
    | --- | --- |
    | think or wait | autoplay |
    | search | rain |
    | read, page, lookup, github or chats | next |
    | compose, tool or code | stack |

    Only full rows flash rainbow. When autoplay loses (no room for the next piece on the 6×6 board) the blocks fade out
    over 0.6 s, then the board starts again (it used to turn the whole board rainbow, which looked like a clear). The
    canvas is `round(size × devicePixelRatio)` pixels, drawing is scaled by exactly that over `size`, and every frame
    clears the whole canvas in device pixels (see the 2026-12-11 log entry).
  - With motion reduced (`useReducedMotion`), Machine Love shows its first pose and Tetris a fixed T piece over a row.
    A theme change redraws.
  - **Cost** (2026-11-27). Measured in Chromium with the CPU throttled 4× during a live turn. The baseline turn, with
    no indicator and no shimmer, used about 0.10 s of CPU per second. Machine Love added about 0.01 s/s. Tetris added
    about 0.40 s/s, because it redraws every animation frame although the board changes only about 10 times a second.
    The existing "Đang làm" text shimmer added about 0.34 s/s. The owner judged this light enough to leave as is.
    Redrawing Tetris only when the board changes is a cheap optimisation if it is ever needed.
- **Why it moved to the server.** The client used to build the list from events. It showed only "Đã làm trong N giây",
  lost the list on reload, and dropped the whole bubble when a turn failed before any text. A timed-out Excel edit left
  nothing to show what Peto had tried.
- **Server-built steps.** `features/chat/work_log.py` (`WorkLog`, chat mode only) turns provider chunks into steps whose
  `start`/`end` are milliseconds from the turn's start:
  - `read`: uploads, with `read_detail` ("5 trang tính · 152 công thức");
  - `think`: from `round` until the first text or tool call, carrying Grok's reasoning summary;
  - `note`: Peto's lead-in sentence before tools;
  - `compose`: Grok writing a long document-tool call;
  - `tool`: its result from the tool's private `_ui` hint ("Đã sửa X · 38 thay đổi", or each refusal);
  - `lookup`, `github` (consecutive reads become one step) and `search`. Consecutive searches, with only think steps
    between them, also become one step ("Đã tìm trên web · 3 lần", sources counted for the turn): on 2026-10-06 the
    owner saw 5–6 identical "Đã tìm trên web" lines.
  - `page`: Claude opening a link from the conversation (`web_fetch`), grouped the same way ("Đã đọc 2 trang · 1 trang
    không đọc được"; all failed is a failed step "Không đọc được trang"). A link icon, not the search globe.
- **Events and storage.**
  - SSE `step` upserts a step by id, and `thinking` carries its `step`.
  - The final `work` event comes right before `done`/`error` and equals what is stored in `messages.work` (JSON, manual
    migration, copied when a conversation is branched). Think steps under 1.5 s with no summary are left out of it.
  - The old events (`reading`, `search`, `file_lookup`…) still go out, for pages loaded before an update and for
    Companion.
- **Provider milestones** (`StreamChunk`):
  - `round`: a model call started;
  - `tool`: a function-call item started. It is preceded by `note` when the call already streamed text; `note` also
    comes at the round's end as a fallback;
  - `tool_result`: built from the tool's `_ui` hint, which is popped before the result goes to the model.
- **Lead-in notes.**
  - Text written before a tool call (up to `NOTE_LIMIT`, 600 characters) moves from the answer into the log. The service
    drops it from `collected` and sends `replace {text}` with what remains of the answer.
  - Longer text is real content: it stays in the answer with a paragraph break.
  - The prompt asks Peto for one short sentence before multi-step tool work, followed by the call in the same response.
  - `replace` now drops only the current call's draft, so text from earlier calls is never lost.
  - **Drafts before a web search** (2026-10-07). On every search start, `ResponsesProvider` sends `replace` for the text
    written since the previous search. Before this, only the first search in a call did, so a lead-in written between
    two searches stayed in the answer, glued to what followed ("phân tích.Ad gửi link"). In Chat, a draft of up to
    `NOTE_LIMIT` becomes a `note` step; a longer one is dropped as before. Companion still drops its draft.
- **Announce, then stop** (2026-10-05, the owner's re-run of the Excel test at effort "Thấp"). Grok thought for 46 s,
  wrote "Peto sửa lại từ file gốc, không đụng sheet Quy_dinh." and ended the turn without a tool call, so no file came
  back and no error showed. It was not a truncation: xAI's `max_output_tokens` counts visible text only, and a cut
  response arrives as `response.incomplete`, which raises.
  - The prompt now ties the lead-in to the call and forbids ending a turn with only the announcement.
  - Safety net in `ResponsesProvider`: one nudge per turn (`FOLLOW_UP`). It needs an editable workbook in the chat, a
    message that asks for an edit (`documents.tools.asks_edit`, accented words such as "sửa", "điền", "gộp"), and a
    round that ends with at most `FOLLOW_UP_CHARS` (300) characters, no tool call and no document tool yet this turn.
  - The follow-up round sends no `round` chunk, so the chat side still treats the announcement as the current draft.
    If Grok then calls a tool, the announcement and the follow-up's own text become the note.
  - The follow-up's own text is held. Without a tool call it is dropped when short ("XONG") and kept when long (an
    error list the user asked to approve first), and the original answer stands.
  - Tests: `tests/test_follow_up.py`, with a fake Responses client and an end-to-end chat edit.
- **Promise to search, then stop** (2026-11-22, model peto, web search "auto", conversation
  `bc1bc1816a4e4d17ae6a103f8c21ef56`). Asked "thế regera đắt hơn agera rs nhỉ?", Grok answered only "…để mình lục xem
  đồ ngốc này đoán đúng không~" and ended the turn: one round, 204 output tokens, `search=False`. A second report the
  same week: "Mình kiểm tra lại cho chắc rồi spoil tiếp cho ad."
  - Prompt: `prompts.chat.SEARCH_PROMISE_RULE`, in the "auto" and "on" search sections: never say you will search or
    check unless the search is called in the same reply, since the turn ends when the model stops writing; without a
    search, answer from knowledge and say it is unverified. "Auto" now names current prices, specs and comparisons of
    real products as changing information. The search-off section also forbids promising a search.
  - Safety net in `ResponsesProvider` (any service): one search nudge per turn (`SEARCH_FOLLOW_UP`) when search is
    enabled, nothing has been searched yet this turn, rounds are left, and a round ends with at most `FOLLOW_UP_CHARS`
    characters, no tool call and text that `announces_search` matches (first-person "để mình lục/tra/tìm/kiểm/xem",
    "mình sẽ tra", "chờ tí mình tra", "let me check", "I'll look it up"; a second-person "bạn kiểm tra lại" does not
    match). The workbook nudge has priority when both apply.
  - Widened the same day after a second miss on the deployed fix (07:20 UTC, a manga question: "Ba câu này mình không
    đoán tiếp nữa, đang đối lại đúng cảnh trong manga.", `search=False`, no nudge because "đối lại" was not a known
    verb). The detector now also takes "đang/sẽ/đi/thử/phải/cần" + a lookup verb without a subject, more verbs
    ("đối chiếu", "đối lại", "xác minh", "rà", "dò", "soát", "xem lại", "đọc lại"…), "không đoán tiếp/nữa", and "I'm
    checking"; a reply ending in "?" is a question back to the user and never counts. The rule also forbids saying
    Peto is checking or comparing against a source right now.
  - The nudge round forces search (`required_search()`: `tool_choice="required"` and only the web tool, like the first
    round of "on") and, like the workbook follow-up, sends no `round` chunk. When the search starts, the promise is
    replaced and becomes a `note` step in the work log; the searched answer streams normally (not held).
  - If the nudge round still does not search, its text follows the promise as the answer and a warning
    "Nhắc tìm web: lần gọi nhắc vẫn không tra" is logged. Both cases log "Nhắc tìm web: …" at INFO.
  - Tests: `tests/test_search_promise.py` (detector, prompt, forced search, no search after the nudge, no nudge for
    long or plain answers, search off, after a real search, end-to-end chat with the stored answer and source).
- **UI** (`WorkTimeline.tsx` for the three states, `WorkRows.tsx` for the rows, `workText.ts` for their text; never a `workLog.ts`
  beside a `WorkLog.tsx`: the `LocalVoice` problem below). Shape of grok.com, words of Claude, chosen by the owner on 2026-12-24.
  - **Only thinking so far:** one row with the live indicator: "Đang suy nghĩ" or a short thought. No header.
  - **Working** (any step besides think, wait and note): "Đang làm · 5 giây", a hairline, one row per task, always open and not
    collapsible. Finished thinking steps are left out. The last live row carries the indicator; between two steps a
    "Đang suy nghĩ" row stands in, 700 ms after a task ends (`SETTLE_MS`): Grok's back-to-back searches are 0.1–0.4 s apart and
    the row would flash. Right after a search it says "Đang đọc 8 nguồn". While the answer is written the tasks stay.
  - **Finished:** closed to "Đã suy nghĩ 7 giây" and the hairline; a click shows every step, thoughts included. The time runs to
    the end of the last step, so writing is not counted (like "Thought for 9s"). "Đã làm trong …" when the model sent no
    thinking step. Grok often thinks on in silence after a search, inside the same request: `WorkLog._silent_thought` records that
    gap as a thinking step without text when the first word arrives, so the time is right. A turn that only thought closes as soon as the answer starts.
  - **Nothing to show** (think or wait steps without text): no block at all.
  - **The header never carries a thought**, so it is always short. A thought names a row only up to 50 characters
    (`SHORT_THOUGHT`: 37% of the thoughts in 862 real turns); the newest short one wins, else "Đang/Đã suy nghĩ". Opening the
    row lists all of them, one line each and folded (owner, 2026-12-25, "Gộp từng ý"): a click on a thought shows its own
    explanation (`Idea` in `WorkRows.tsx`), new ones arrive folded, opened ones stay open, and a thought without an
    explanation is plain text. A single thought shows its explanation at once. `thoughts` splits the text per provider: Claude's titles are lines already, GPT sends `**heading**`
    plus a paragraph, Grok sends paragraphs whose first sentence says what it is doing.
  - **Rows:** icon, action in muted text, object in `--text`, extras in muted text (they wrap below on narrow screens), then
    a chevron when there is something to open. Rows start closed. `rowText` splits the server's label, so old replies get the
    same look. Only a step of 5 s or more shows its own time.
  - **Search row:** its first query, "và 1 từ khóa khác" for more, and the source count. It opens to the results per query:
    favicon, name, domain; ten first, then "Xem thêm N nguồn". Grok sends no page titles, only the domain (1,920 of 1,920
    stored sources), so `sourceName` (`SourceIcon.tsx`) then names a source from the rest of its address, here and in the sources panel. `step.calls` (server, `WorkLog._link_call`) says which
    entries of `work.web.calls` belong to the step; without it (replies saved before 2026-12-24) they go to the last search
    step. Sources of no call are listed under "Nguồn khác"; sources from GitHub and other tools are left out. The source button
    under the reply waits for the first word, since the row already says that a search is running.
  - **Failures:** a short red tag ("Bị từ chối", "Chưa được", "Lỗi") on the row; the reasons open on click. When every tool of
    the turn failed, the header carries the failure in red too (`failedLabel`). A refused edit names its file (`_ui.detail`).
    The tool's hint line to the model ("Sửa công thức, hoặc bọc IFERROR…") is not shown as a refusal.
  - **Stopped before any text:** open, reasons included, "Đã dừng sau …" on top and "Đã dừng khi …" on the unfinished step.
- **Words fade in** while the answer is written (`fadeWords.ts`, 2026-12-24, like grok.com): a rehype plugin puts each word in a
  `span.fade-word`. React keeps the spans of older words, so only new ones animate (opacity, 400 ms). Not in code, formulas or
  citations; only the last two blocks, and none over 4,000 characters (a 200-item list cost 5 times more to draw). A
  finished reply has no spans. In tests, text that is still being written must be matched on its paragraph, not with a plain
  `getByText`.
  - **No final `work` event** (Stop, lost connection): `closeWork` closes the steps on the client clock.
  - **Stopped turns** (2026-10-08, the owner asked for Grok's look). After Stop, once the server has accepted the
    message, the bubble always stays, even when empty. Explicit Stop now persists `stopped` through backend turn state,
    so F5 preserves the label and Retry action.
    It shows an italic "Đã dừng theo yêu cầu của bạn." and an action row with Sao chép (when there is text), "Thử lại"
    (last turn only) and a "Đã dừng" label. The notice above the composer remains only for a stop that came before
    the server stores the question, when the draft is still in the box. The Stop acknowledgment can recover a stored
    question even when its `meta` event never arrived.
  - **Retrying in place.** "Thử lại" and editing the last question both send `branch_message_id`. That always forked a
    new conversation version, so Stop and then resend left two chats with the same title (reported 2026-10-08).
    `conversation_actions.retry_in_place` now handles the case where the target is the last user message and everything
    after it is an unfinished assistant reply with no artifacts. It deletes that reply, updates the question's text, keeps
    its attachments and answers in the same conversation. Since 2026-11-17 a finished but empty last reply (a silent
    reply, no files) counts the same, so "Tạo lại" on it replaces it in place; editing that question still forks.
    Anything else still forks (`test_resending_a_stopped_last_question_stays_in_the_same_conversation`,
    `test_regenerating_a_silent_reply_stays_in_the_same_conversation`).
  - **One sidebar row per version group** (since 2026-11-22, like ChatGPT and Claude). A fork shares `branch_group`
    with its source, and the sidebar used to list every fork, so regenerating a finished reply looked like a new chat
    each time (the owner saw "Màu sắc Part 4 và Morioh" three times after two retries). `list_conversations` now
    returns only the most recently updated member of each group (same archive state) and adds `version_ids`, the ids
    of all members; search, project lists and the archive page use the same query. The frontend's
    `isConversation(row, id)` marks the row active while another version is open (the ‹ 1/2 › variant buttons) and
    closes the open chat when its group is archived or deleted.
  - Rename, pin, archive and project moves update the whole group (`storage.conversations.GROUP_MEMBERS`); a new fork
    copies `pinned` from its source. `DELETE /api/conversations/{id}` deletes every version (the owner chose this on
    2026-11-22: one row is one chat, so deleting it removes the older replies too). Companion conversations have no
    group and are unaffected. Model and effort stay per version. Tests: `tests/test_branch_sidebar.py`,
    `frontend/tests/conversationVersions.test.ts`.
  - **‹ › under an edited question** (since 2026-12-26, like ChatGPT and Claude). An edit forks the chat too, but its answers
    belong to a different question, so they never joined the answer arrows; with one sidebar row per group the old version
    was stored but unreachable. `chat_lineage._question_versions` now puts `question_variants` on user messages.
    - Versions of one question share `messages.created_at` inside a `branch_group`: `fork` copies it even to the edited
      question, and `retry_in_place` keeps it when a stopped question is replaced. **Do not give an edited question a new
      time.** No new column was needed, and edits made before this date get their arrows too.
    - Same `origin_id` = same version living in several chats (retries, later edits); the arrow opens the chat being
      viewed, else the most recently used one. At most 20 versions; same owner, project and archive rules as answers.
    - The arrows (`VersionArrows`, shared with answers) stay visible without hovering, unlike Sửa and Sao chép.
  - **‹ › swaps the answer in place** (since 2026-11-22, like ChatGPT and Claude). The arrows used to navigate to the
    other version's route, which blanked the chat, showed "Đang mở hội thoại", reloaded every message and scrolled to
    the answer. Now `openReplyVariant` records the answer's offset from the top of `.messages` (`variantSwap`),
    replaces the URL (no history entry: Back leaves the chat), and `loadConversation` keeps the current messages and
    `conversationId` on screen until the other version has loaded, then sets both together. Rows are keyed by index,
    so the answer is the same element and the clicked arrow keeps focus. A layout effect restores the answer's top
    offset and skips the next stick-to-bottom scroll (`keepScroll`); a shorter version can only move as far as the
    scroll range shrinks. A failed load falls back to the normal error state. Tests: the "Grok UX integration" block
    in `App.test.tsx` and "regenerate creates a real family" in `browser-tests/grok-chat-ux.spec.ts` (answer top stays
    within 2 px, PC and mobile).
- **Sending pins the question to the top, like Claude** (since 2026-11-22). Before, the chat stuck to the bottom on
  every streamed piece, so scrolling up while Peto wrote was pulled back down. Now, when a turn of this tab starts,
  App pins the last user row (`turnPin`, by row index) and smooth-scrolls it to just below the top padding of
  `.messages` (24 px on PC; 62 px on phones, which leaves room for the floating header buttons). A spacer after the
  last row (`.turn-room`, its negative top margin cancels the 22 px flex gap) gets just enough height for the maximum
  scroll to reach that spot while the answer is short; it shrinks as the answer grows, and nothing scrolls while
  pinned. The container's own padding is never touched: on phones its bottom padding follows the composer height
  (`--chat-dock-height`). The spacer is refitted on message changes and, in the next frame, when the composer
  (`chatDockRef`), the window or the visual viewport resizes; observing `.messages` itself caused "ResizeObserver
  loop" errors because `useComposerDock` changes its padding inside its own observer callback. If the content shrinks
  (end of turn) and the browser has already pulled the scroll position down, the position is put back.
  "Tin mới nhất" unpins and follows new text as before. When the turn ends the position and spacer stay (no last
  jump to the bottom); opening another chat or a new one clears the spacer. Replies streamed from another device (live
  sync) still follow the bottom. Tests: `browser-tests/chat-turn-pin.spec.ts` (a page-side fake stream: pinned within
  2 px, a 300 px scroll-up during streaming is not undone, jump-to-latest follows, short answer keeps the question on
  top, reload clears the spacer); the mobile `chat-offline` snapshot in `recovery.spec.ts` now shows the pinned
  question.
- **The jump button shows whether Peto is still writing** (since 2026-12-26, "Ba chấm", like claude.ai).
  `JumpButton.tsx` + `jumpButton.css`: an arrow when idle; three pink dots (`--peto-pink`) while a turn runs; hover,
  keyboard focus or a press brings the arrow back. It rises in, fades out (it stays in the page `inert` for 160 ms), and
  the arrow drops on a press. `translate`/`scale` are used because `documentPanel.css` centres the button with
  `transform`. Reduced motion: fades only, dots still. Tests: `JumpButton.test.tsx`, `chat-turn-pin.spec.ts`.
- **Long user messages fold, like Claude** (since 2026-11-22). Checked on claude.ai with the owner's account: a normal
  question is pinned the same way as above; a question longer than the screen is folded to 200 px with the last
  48 px fading out and a "Show more" / "Show less" button, so the start of the answer stays in view. Peto's
  `UserMessageFold.tsx` does the same for user text (not attachments): taller than `FOLD_LIMIT` (248 px) folds to
  `FOLD_HEIGHT` (200 px) with a mask fade and "Xem thêm" / "Thu gọn" (`aria-expanded`, `aria-controls`). Before the
  first measurement the box is capped at 248 px (`data-unmeasured`, as Claude does) so a long message never grows
  and then shrinks. It re-measures on text change and window resize, keeps an opened message open, and "Thu gọn"
  brings the bubble's top back into view if it was scrolled past. Print shows the full text. Tests:
  `tests/userMessageFold.test.tsx` and the long-message case in `browser-tests/chat-turn-pin.spec.ts` (folded to
  ≤ 200 px, answer start visible, expand keeps the top within 2 px).
  - **Failed turn with no text:** the bubble is kept as `local` (not stored), and App skips it when matching stored ids
    by position.
- **Mock:** `__suaexcel__` shows the whole flow (note, compose, edit result), `__suynghi__` streams a long
  multi-paragraph summary like the real one, and `__slow__` shows the running clock.
- **Tests:** `backend/tests/test_work_log.py`, frontend `WorkTimeline.test.tsx`, `App.test.tsx` and `api.test.ts`.

### Tool calling

The tool loop lives **inside the provider** (`ai/xai.py`), not in the route. The provider
sends `TOOL_SCHEMAS`, runs the loop itself with `store=false` (conversation state is kept
in the `input` array rather than on xAI servers), and yields only assistant text upward.
Limits: `MAX_TOOL_ROUNDS = 3`, `MAX_TOOL_CALLS = 8`; when GitHub tools are available,
`MAX_GITHUB_TOOL_ROUNDS = 12` and `MAX_GITHUB_TOOL_CALLS = 30` apply across the turn's tools, and a conversation with an
editable workbook gets `MAX_WORKBOOK_TOOL_ROUNDS = 8` and `MAX_WORKBOOK_TOOL_CALLS = 16` (the larger limits win).
These are ceilings, not a target or a guarantee of reading an entire repository; the model can finish earlier.
The final model request disables all tools and asks it to summarize available results and disclose missing data.
Calls beyond the count limit receive a not-executed result; they never run. A provider that still calls tools on
the final request raises a clear error instead of looping. The existing per-turn timeout still applies.

`chat_tools.execute_tool` is a hard-coded allowlist keyed by tool name. It never evals a
name or arguments produced by the model, caps the argument string length, and rejects
unknown parameter keys. Currently the only tool is `get_current_datetime`.

Web search is a separate native xAI tool, executed on xAI rather than by
`execute_tool`. Chat accepts `web_search: auto | on | off`. Auto exposes search and
lets the model decide; off omits the tool; on exposes only web search in the first
request with `tool_choice=required`, then checks for search completion or sources.
`PETO_WEB_SEARCH_ENABLED=false` disables it globally. Native search uses the service's
default bounds and the existing chat timeout; do not confuse the local clock-tool
round limit with native search calls. Do not automatically retry a timed-out turn once
search activity has been observed, or a forced search turn.

If a native search item fails after a completed search in the same turn supplied valid sources,
`ResponsesProvider` closes that stream and uses one remaining tool round to summarize without any tools
(an empty `tools` list, omitting `tool_choice`). xAI rejects even `tool_choice=none` with no tools;
this also applies to normal tool-budget finalization. It keeps completed search/message/reasoning items and drops the interrupted round's
draft, failed items and unexecuted function calls. The final instructions disclose the supplemental lookup
failure and distinguish unread/unverified gaps; URLs alone are not page contents. No successful sources,
timeouts, connection errors or failure of the summarizing call still follow the existing error handling.
This is a bounded summary call, not a retry of the failed search; all normal chat timeout/output limits remain.

**Links the user sends** (2026-10-11). The owner noticed Peto analysed a YouTube link while Luna and Haiku only
searched around it. Per the providers' docs, xAI's web search browses pages itself, OpenAI's can `open_page` on reasoning
models, and Peto gave Claude only `web_search`. No provider documents video understanding; nothing here watches videos.
- `shared/youtube.py`: for YouTube links in the last three user messages (watch, youtu.be, shorts, live, embed; exact
  hosts only, at most three), `_build_system_prompt` adds title and channel from the fixed public oEmbed endpoint, for
  every model and mode. No redirects, 3 s timeout, 64 KB cap, cached a day (failures 10 minutes); any failure adds
  nothing. Titles are JSON-quoted data; the block forbids describing unseen scenes and reproducing lyrics.
- Claude Chat also gets `web_fetch_20250910` (`max_uses` 3, `max_content_tokens` 20,000; no fee beyond tokens; Claude
  can only fetch URLs already in the conversation). Not in Agent: the CLI browser asks per domain and a server-side
  fetch would bypass it. A fetched page becomes a `web_search_call` item with action `fetch`, so it shows as a source
  card and is not counted as a billed search; a failed fetch (JS-only page, blocked) adds no item and the turn goes on.
  `ClaudeClient` emits `peto.page_fetch.started` / `.failed`, and the provider turns those and completed fetch items
  into `StreamChunk("page", fetching|fetched|failed)`, the work log's `page` step. The SSE `search` event keeps only
  `searching`/`completed` for pages loaded before the update.

`shared/web_search.py` validates HTTP(S) source URLs, removes duplicates and bounds the list.
Extract sources from tool outputs or URL annotations, never by scraping model prose
for links. Persist them in `messages.sources`, return them in history, and include them
as clearly marked old references in the next model input. Frontend `WebSources.tsx`
renders source links without downloading favicons; SSE `search` and `sources` events
flow through `api.ts` and stay separate from `delta` and `thinking`.
Source cards use bundled SVG icons for YouTube (red) and GitHub, with a globe for other hosts.
Recognition uses the actual hostname, including YouTube short/mobile URLs and GitHub subdomains;
titles, URL paths and lookalike domains cannot select a brand icon. The outer source pill shows
a brand only when every source belongs to that service, otherwise it keeps the globe.
The chat UI always starts in auto mode. `ComposerMenu.tsx` puts attachments and the
auto/off switch under a plus button next to effort; it does not expose the API's forced
`on` mode. Close the menu on Escape, outside interaction, tab changes or streaming.

### Date and time

The **server clock** is the source of truth. The browser supplies an IANA timezone name
with every chat turn; `chat_tools.resolve_browser_timezone` validates it via `zoneinfo` and
falls back to `PETO_DEFAULT_TIMEZONE` with a logged warning when it does not resolve. It
used to return a 400, which meant a phone reporting something like `GMT+7` could not chat
at all — and sending *no* timezone already fell back, so the strict path was punishing the
better-informed case.

`get_current_datetime` stays strict on purpose: there the model asked for one specific zone,
so a bad name must surface as a tool error rather than silently becoming Vietnam time. `chat_tools.time_context()` is appended to the system prompt on **every**
model call, including when an old conversation is reopened or a queued request finally
runs, so "today" is always current. The `tzdata` dependency is what makes this behave
identically on Windows and Linux.
Since 2026-11-12 (G1.1) a Chat turn freezes this time block once per turn into the runtime block after the user's
message instead of the system prompt; Companion and other turns still append it to the system prompt.

### Roleplay mode (removed 2026-10-18)

From 2026-09 a conversation could be started in roleplay mode (`persona='roleplay'`, the Discord bot's persona,
18+ self-confirmation in `roleplay_consents`, a longer history, Peto model only). The owner removed it on 2026-10-18
because Companion covers that need. Now:
- New chats are always the assistant; a request with another `persona` gets 400 `ROLEPLAY_REMOVED`.
- Old roleplay conversations stay listed ("· Nhập vai") and readable. `App.tsx` treats them like archived chats
  (`readOnly`): the composer is replaced by "Hội thoại nhập vai cũ chỉ còn để xem" and "Bắt đầu hội thoại mới", and
  message actions are disabled. The server refuses sends, branches and model changes with 409 `LEGACY_ROLEPLAY`
  (`features/chat/conversations.py`), so their history never reaches Grok, GPT or Claude. Rename, archive, delete work.
- Memory never reads them (`storage/memory.MEMORY_SOURCE` keeps `persona = 'assistant'`).
- Tests: `backend/tests/test_roleplay.py`, the "Hội thoại nhập vai cũ" group in `frontend/tests/App.test.tsx`.

### Model instructions in English (from "Language convention")

Model instructions are the explicit exception: since 2026-10-18 every system prompt is English, for every model
(Agent since 2026-10-15). `backend/prompts/` holds them by role (see the section at the top); `chat_prompt(model)` in
`prompts/chat.py` builds Web Chat and `features/agent/api.py` builds Agent (including compaction), both adding the
provider overlay from `prompts/providers.py`. Companion keeps its own English persona. The shared English core keeps the
Peto identity and replies in the user's language, defaulting to Vietnamese with full diacritics. Raw user messages,
memory, preferences, project guidance, skill metadata and documentation are never translated. Tool schemas,
validation, user-facing errors and logs retain Vietnamese, except Agent tool descriptions for CLIs that declare
`english_tools` (0.29.1, see the section at the top). The Agent guide enters Web prompts only for product/Agent
questions (using recent turns for follow-ups); file-tool instructions remain always present to avoid fragile
keyword-based routing. Grok's short Excel-announcement follow-up is restricted to xAI.
Routing and context preservation are covered in `backend/tests/test_prompt_routing.py`; these mocked tests do not
establish live model answer quality or billed token usage.

### Web Chat analysis presentation (from "Language convention")

On 2026-10-09 the owner requested fuller, more readable Web Chat analysis for all providers. It is the
"Explanation and evidence" part of `WEB_PROMPT` (the Vietnamese `ANALYSIS_PRESENTATION_PROMPT` was removed 2026-10-18). Reviews use meaningful headings, real short blockquotes, code excerpts, impact and suggested changes.
Depth follows the task, not the question's length; simple questions and requested summaries stay concise. Numerical
ratings require criteria, and quotations must be real. Agent work summaries and spoken Companion are not
forced into this Web presentation policy. The frontend already supports blockquotes and highlighted code blocks.
After the owner's follow-up sample, reviews additionally require exact passages for consequential file-specific
claims and short usable replacements when proposing edits. Overlapping findings are grouped. A prompt file alone
does not establish missing application authorization, unseen prompt assembly or production readiness; distinguish
observed file facts from checks that require other code or runtime evidence. Do not pad a review with deployment advice.
The owner's next sample exposed missed existing exceptions and silently joined quotations. Reviews must check rules,
conditions and examples already present before recommending additions, distinguish reinforcing repetition from
contradiction, preserve distinct constraints in proposed merges, and mark omissions or quote separate passages separately.
On 2026-10-11 the owner asked why Peto's answers looked shorter than ChatGPT/Claude. The Vietnamese prompt's explanation
examples (asyncio, race condition) were two-sentence answers placed last in `SYSTEM_PROMPT`, contradicting its own depth
rules; they now show only the opening line plus a bracketed outline of the sections that follow (since 2026-10-18 in
English, as the Grok-only `providers.XAI_CHAT_PROMPT`). The owner's manual
test with Grok (one mRNA question at Tự động/Trung bình/Cao) gave similar, already structured answers, so effort routing
was left unchanged. The Brain Benchmark caps output at 1024 tokens, so it cannot measure answer depth as it stands.

### Peto Brain Benchmark (from "Testing")

`backend/evals/README.md` documents Peto Brain Benchmark v1 (28 synthetic Chat/Companion cases, 34 turns; two roleplay
cases left with the mode on 2026-10-18).
Run `python -m evals` from backend. Default mock ignores dotenv/credentials; live requires explicit `--mode live
--allow-paid`, uses bounded requests/tokens and disables SDK retries/tools. It reuses prompt composition, providers
and Companion filters with fake account/memory reads, never initializes the real database or modifies production
prompts/model defaults. Tests in `tests/test_brain_evals.py` use only fixtures and mocked HTTP. Mock results are
harness checks, not model-quality measurements. Results and blind human grading live in gitignored `benchmark-output/`.
Agent continues to use its existing CLI eval suite; do not silently run paid benchmarks during tests or CI.

`--suite chat-core` (G2.1) runs the personality, reassess, log and stage-4 datasets together (13 cases, 16 turns per
model) on Peto, Luna and Haiku with each model's Chat output cap instead of 1024 tokens, prints a request/token (and,
with `--rates`, USD) ceiling before running, and adds per-model time-to-first-text and cache columns. Details in
`backend/evals/README.md`, "Bộ `chat-core`".

# Dated log (newest first)

## Stray jump button, chat list error in the middle (2026-12-27, branch `offline-notice-fix`)

Found while checking `error-notices` on the live site:

- The first message of every new chat showed the round jump button although nothing was below. Pinning marked the view as "not
  at the end" and waited for a scroll event to correct it; with nothing to scroll there is none. The layout effect in `App.tsx`
  now measures the real distance while the view stands at the pinned place (`turnPin.top`), and once more when the turn ends.
  So the button also appears once a pinned reply grows past the screen, which it did not do before in older chats.
- Offline, "Không tải được danh sách hội thoại" could replace the sentence about the chat that did not open, because both used
  `error`. The chat has its own `loadError` now, the list stays quiet while `navigator.onLine` is false, and it is loaded again
  when the network returns.

## Messages wait for the network (2026-12-27, branch `error-notices`)

The owner lost the network and found the message ugly ("Failed to fetch", a bar across the whole page). Claude, measured in
Chrome with the network cut inside one tab, keeps the message in the chat, says it will send when you reconnect, and sends it.
Peto now does the same (`chatTurn.ts`, `waitForNetwork`):

- Sending while offline is allowed. If the network drops before `meta`, the message waits too. The notice says "Mất kết nối. Tin
  sẽ gửi khi có mạng lại.", the composer is empty so the next message can be typed, and Dừng puts the text back in front of it.
- **Never sent twice.** Back online, the browser first asks `GET /api/chat/turn` about the turn's `request_id` (skipped when
  nothing was ever sent). `missing`: send again with the same id. `saved`: do not send, read the reply like a cut stream.
  `pending`: ask again in 1.5 s. `chat_turns.reserve` refuses a second turn with the same id, and that 409 leads back to asking.
  So this does not break "no automatic retry of a paid turn": only a message the server never received goes out again.
- The browser can claim to be online while calls fail. `recovery.lost()` marks it offline, and the existing probe of
  `/api/auth/me` clears it. If the probe succeeds at once but sending keeps failing, it gives up after three quick rounds with
  "Chưa gửi được tin", and the text returns to the composer.
- A reload while waiting puts the text back in the composer (`held` in `chatDrafts.ts`, session storage); files are lost, as with
  any draft. Nothing is sent after a reload.
- Not included: editing an old message keeps its own check (`useEditDraftCheck`), and Companion only has the new notice.
- A chat that failed to open says so once, in the middle, and opens by itself when the network returns.
- Tests: "gửi tin lúc mất mạng" in `App.test.tsx`, `recovery.spec.ts`, `chatDrafts.test.tsx`, `request.test.ts`. Also run against
  a real local server with the reply cut after the message arrived: one POST, one stored message.

## Jump button with three dots (2026-12-26, branch `jump-button-dots`)

The owner sent a video of claude.ai: scrolled up during an answer, its round arrow turns into three moving orange dots,
and back into an arrow on hover and at the end. From a running mock-up they chose dots in Peto's pink over the pixel
indicator inside the button. Behaviour: "The jump button shows whether Peto is still writing" above.
- **Motion rewritten 2026-12-27** (`jumpDots.ts`): the first version was read frame by frame from a laggy video and was wrong (dots
  nudging sideways, standing still 59% of the time). Measured on claude.ai with the owner's go-ahead: Claude plays sprite strips
  at 30 fps, and the dots ride a ring seen almost edge-on (near is big, far is small, the ring tilts up, then down) for two turns
  in 3.67 s, gather into one shrinking dot, open again and breathe once. Peto computes the same kind of path itself (no Claude
  image is used) and hands the frames to Web Animations, so it stays smooth while text streams. Reduced motion: still dots.
  Tests: `jumpDots.test.ts`, `chat-turn-pin.spec.ts`.
- Also fixed: on PC the "Dừng" button was 7 px taller than the send button, so the composer grew and shrank with every
  turn and moved the round button. Both are 30 px now.

## Longer thinking text, never cut inside a thought (2026-12-25, branch `longer-thoughts`)

On the live site a 4-minute Grok turn showed "Đã chọn font Fraunces c" on its thinking row: `work_log.py` kept 4,000
characters per thinking step and cut mid-word, so later thoughts were lost and the row stopped changing while Peto was still
thinking (16 of 632 stored steps had reached the limit). Now 16,000 per step and 48,000 per turn. At the limit
`_whole_thoughts` drops the unfinished thought and the whole step is sent again. Steps stored before stay cut. The model
request and the answer do not change. Tests: `test_work_log_limits.py`.

## Each thought folds on its own (2026-12-25, branch `fold-thoughts`)

The owner opened a thinking row of a Grok turn at effort Cao and got a wall of text: every explanation was shown under its
thought. They picked "Gộp từng ý" from a clickable mock-up. Frontend only, so old replies fold too. Tests:
`WorkTimeline.test.tsx`, browser spec `work-block`. No real model was called.

## Two fixes from the first real turns of the new block (2026-12-24, branch `work-time-and-flicker`)

Two messages on the live site at `91ee2bf` (the owner allowed them), recorded in the page every 60 ms:

- **Peto with web search**, 101 s: note, five searches in one row (30 sources), then "Đang đọc 30 nguồn", words fading in from
  66 s on, closed at the end. One long task of 50 ms in the whole turn, for a 4,854-character answer with a table.
- **Haiku**, 7 s: "Đang suy nghĩ", fading words, "Đã suy nghĩ 5 giây". Its titles are English and here longer than 50 characters.
- **Bug 1:** the finished header said "Đã suy nghĩ 21 giây" although the answer started at 66 s. Fixed in `work_log.py`. Replies
  saved before the fix keep the short time.
- **Bug 2:** the "Đang đọc …" row flashed between searches. Fixed in `WorkTimeline.tsx`.
- Tests: `test_work_log.py` (silent thinking, short pause), `WorkTimeline.test.tsx` (no flash).
- **Confirmed live** at `6e4e6c1` with one more Grok search (78 s, five searches in two rows): the last silent thinking step ended at
  46.3 s, the answer started at 46.4 s, and the header said "Đã suy nghĩ 46 giây". The "Đang đọc …" row came once after each
  group of searches and stayed until the next note or the answer.

## Sources without a title are named from their address (2026-12-24, branch `source-names`)

Found while checking `75d76af` on the live site: every result of a Grok search showed its domain twice. See "Search row" under
"Work log". That check also confirmed on old chats: closed blocks, short headers, real favicons, a stopped turn, and no overflow
at 375 px. A real turn has not been sent yet. Tests: `sourceName.test.ts`.

## Work block shaped like Grok, words fade in (2026-12-24, branch `work-block-like-grok`)

The one-line block of the same day put Grok's own thoughts in its header, and those are often long. The owner recorded
grok.com and liked its answer: the header is only "Working for 3s" / "Thought for 9s", tasks stack open under it while it works,
and it closes when done. They picked a mix from a live mockup: Grok's shape, Claude's search row with its results. The rules are
under "Work log".

- Not copied: Grok rotates generic lines ("Planning next moves", "Weighing the options") that do not say what happens. Grok
  leaves nothing after an answer without tools; ours keeps "Đã suy nghĩ …" when there are thoughts to read.
- Lost on purpose: the header no longer lists the tools used ("Đã tìm trên web, chạy mã").
- Closing the block does not move the text being read further down (browser test, Chromium). Safari was not tried.
- Only the frontend changed. Tests: `WorkTimeline.test.tsx`, `fadeWords.test.tsx`, `App.test.tsx`, browser specs `work-block`,
  `work-indicator`, `connectors`, `past-chats`. No real model was called.

## Tool steps as rows, like Claude (2026-12-24, branch `work-steps-like-claude`)

After the one-line block shipped, the owner sent two claude.ai screenshots: one with tool rows, one with an opened web
search. The inside of our box still had the 2026-10-05 look: an icon per step, one text colour, a different disclosure per
kind, red failure lists always open, and "8 nguồn" as the only trace of a search. The rows are described under "Work log".

- Server: steps carry `calls`, ids into `work.web.calls`. Claude reports a call just before the step opens, so its id
  waits for that step; Grok and GPT report it when done, sometimes after the step closed. Grok opens pages inside a
  search step, so those calls stay with it. A refused Excel or Word edit now sends its file name.
- The list of past chats that a search found is now behind its row like everything else.
- Tests: `test_work_log.py` (linking, refused file name), `WorkTimeline.test.tsx`, `App.test.tsx`, browser specs
  `work-block` (PC and mobile, both themes), `connectors`, `past-chats`. No real model was called.

## Chats on Haiku get a title (2026-12-24, branch `haiku-chat-title`)

Every title call on Haiku failed with HTTP 400 (in the VPS log since 2026-11-23), so those chats kept the question as
their name. `titles.maybe_generate` sends the first turns, which end with Peto's reply, and Claude 4.6 and later reject a
request whose last message is the assistant's (no prefill). `ClaudeClient.create` now adds a short user message
(`CLOSING_REQUEST`) when the last one is the assistant's. Only requests that were certain to fail change; Peto and Luna
are untouched. A chat still named by its question gets a title on its next reply, up to three attempts in total.
Checked live on 2026-12-24 (`f17a2d4`): "Tán xạ ánh sáng làm trời xanh và hoàng hôn đỏ".

## Thinking block like Claude, and thinking text from Luna and Haiku (2026-12-24, branch `thinking-like-claude`)

The owner showed claude.ai's thinking block, asked how Peto Harness does it, and noted that only Peto (Grok) had
thinking lines. They picked "Như Claude" from three live mockups. The UI is described under "Work log".

**Why Luna and Haiku had none.** Both think; neither sends text unless asked. `ResponsesProvider.thinking_summary` is the
switch, sent as `reasoning.summary` only when tools are enabled (a real Chat turn, not titles or summaries) and the
effort is not `none`:
- **Haiku** (`"titles"`). Haiku 5.5's default `thinking.display` is `omitted`: thinking blocks with a signature and no
  text. `ClaudeClient` turns the value into `display: "titles"` plus the `thinking-display-titles-2026-12-01` beta
  header. Titles are short status lines, one per delta, ending in a newline. They change neither the thinking, the
  signature nor the bill, so replay and `prefix_digest` are unaffected. `summarized` would give longer text; titles are
  what the owner's screenshot looks like. The language is Anthropic's choice.
- **Luna** (`"auto"`). OpenAI's guide says organization verification may be needed for summaries. Each summary part is
  separated by a blank line (`response.reasoning_summary_part.added`), because the parts' text has no separator.
- **Refusals never break a turn.** A 400 that names the summary (OpenAI) or the display/beta (Anthropic) is sent again
  without it and not asked for again until the server restarts; one warning is logged. Other 400s are not resent. A
  400 is rejected before any billing, so this is not a retry of a paid turn.
- Companion's own-key Claude does not ask. Peto Agent (`ai/agent.py`, also used by Peto Harness) asks since the branch
  `agent-thinking-text`: `agent-gateway.md`, "Claude keeps its thinking between steps, and thinking text for every model".
- Tests: `test_claude.py` and `test_models.py` (request shape, fallback, separate parts), `WorkTimeline.test.tsx`,
  `browser-tests/work-block.spec.ts` (PC and mobile).

**Live, 2026-12-24, on `dbc3e96`** (one question to each model, effort Tự động, resolved to low):
- Haiku: two titles ("Working out the discount on a sale price.", "Checking the total discount against the example
  prices."), in English for a Vietnamese question; 2 s of thinking, 5 s in all.
- Luna: OpenAI accepted `summary: "auto"`, but the turn had 0 reasoning tokens, so there was nothing to show.
- Luna again at effort Cao on `f17a2d4` (the 12-coin puzzle): 1034 reasoning tokens, no refusal, still no summary text.
  A post on OpenAI's forum reports the same for `gpt-6-luna` (15 of 20 replies, even with `detailed`); no answer from
  OpenAI was found. The owner decided to leave it: the lines appear whenever OpenAI sends them.
- Grok's stored turns: mostly Vietnamese lines, some English, some speaking of the user in the third person.

## Tetris indicator: no white edges, game over fades (2026-12-11, branch `tetris-edges`)

The owner saw a dashed white line along the right and bottom of the Tetris preview in Settings, and asked why the whole
board "explodes" when no row is full.

- **White edges.** `mountTetris` sized the canvas `round(size × dpr)` but scaled by `dpr` and cleared only
  `size × size` CSS pixels. When the rounding goes up (20px at 137.5% is 27.5 → 28) half a device pixel at the right
  and bottom was never cleared, and the faint empty cells drawn there every frame built up to near white; the gaps
  between cells made it dashed. Now the transform is `px / size` and each frame clears all `px × px` device pixels
  under an identity transform. The in-app Chromium did not show the build-up at any ratio tried (1 to 2.25), so the
  cause is inferred from the code and the screenshot, not reproduced.
- **Game over.** Autoplay on 6×6 often runs out of room. It used to set every block flashing rainbow for 0.6 s, the
  same look as a row clear. Now `Frame.fade` goes 1 → 0 over those 0.6 s, so only full rows ever flash.
- Tests: `tests/tetrisMark.test.ts` (20 000 seeded autoplay steps: every flashing row is full, game over fades and
  never flashes; at 137.5% the canvas is 28px and each frame clears 0,0,28,28 under an identity transform and draws
  at 1.4×). `work-indicator.spec.ts` still passes. Checked in the browser via Vite at ratios 1 to 1.75: no grey
  pixels left on the edges.

## Deep research skips site-search pages as sources (2026-12-10, branch `research-skip-search-pages`)

Follow-up of the stage 3 live check, where a viettel.vn site-search results page with a gambling-spam `key=` query was
cited twice. `run.is_search_page` drops such pages when step sources are collected, so a learning that points at one
loses its URL (it becomes "(no source)" for the writer) and the page never reaches the numbered list or the report's
"Nguồn". A page counts as a search page when its path has a `search`, `tim-kiem`, `timkiem`, `ket-qua-tim-kiem` or `find`
segment, or a query parameter named `q`, `query`, `key`, `keyword(s)`, `search`, `s`, `k`, `tukhoa`, `tu-khoa` or `term`
carries more than 30 characters. Ordinary article URLs with tracking or id parameters stay. Test:
`test_site_search_result_pages_are_not_sources` (8 URLs).

## Deep research stage 3 tried live (2026-12-06, on `8031bb6`)

Question: the most popular monthly prepaid 5G plans of Viettel, VinaPhone and MobiFone (price, data, minutes, extras).
Plan of five steps (one per carrier, news, a comparison table); run 2 min 48 s; "30 nguồn · 155 lần tìm"; no server
error. Cost: plan 0.001 USD, six search calls 0.625 USD, writer 0.016 USD, about 0.64 USD.
- **Report card**: "Báo cáo nghiên cứu" with Word and PDF links, "Xem toàn bộ trong chat", one table, 59 citation
  groups; the plain document card was not shown twice.
- **Files** (fetched in the page, nothing downloaded): the docx export 200, 43 KB, a real zip; the PDF export 200,
  70 KB, 8 pages. The stored document content starts at "**Tóm tắt:**" (title line dropped), has no `[web:` marker,
  103 `[N]` markers and a "## Nguồn" section of 24 lines.
- **⤢** opened "Tài liệu trong hội thoại" with the docx, page 1 / 8 preview (title, bold "Tóm tắt:", headings, `[1][4]`
  markers), download and edit buttons; Esc closed it.
- **Source quality, open:** source 22 was a viettel.vn site-search results page whose `key=` query was gambling spam
  ("dự đoán bóng đá … 24club.com"), cited twice. Search-result pages with long query strings should probably be dropped
  from the sources a learning may cite.

## Deep research, stage 3: the report card (2026-12-06, branch `research-report-card`)

The last part of the picked mockup: the finished report sits in a report card that opens in the side panel and
downloads as Word or PDF.
- **Server** (`features/research/run.py`): after the writer, `save_document` stores the report through the turn's
  `DocumentSession.create` (format docx, style classic, title = the research title) and emits the usual `artifact`
  event; `state.document = {id, version}` ties it to the research. `document_content` drops the report's `# ` title
  line (the document has its own name), turns `[web:N]` into `[N]`, and appends "## Nguồn" listing only the cited
  sources by their numbers. If the document cannot be made, the report stays plain message text as in stage 2.
- **Chat** (`ChatMessage`, `ResearchCard.ResearchReport`): when the research is done, not live, and its document is
  among the reply's artifacts, the report text renders inside a card with "Báo cáo nghiên cứu", **Word** and **PDF**
  download links (`/api/documents/{id}/export/{docx|pdf}?version=`) and **⤢**, which opens the document panel through
  the existing `onPreview`. The body is capped at 360px with a fade and "Xem toàn bộ trong chat"; a report that fits
  shows whole without the fade or the button. The plain document card for that file is not shown twice. While writing,
  the report is plain text as before.
- **Tests.** Backend: the flow test now checks one docx artifact tied to `state.document` and saved with the reply, and
  `test_document_content_numbers_citations_and_lists_only_cited_sources`. Frontend: three report-card tests (links,
  ⤢, no duplicate card, expand; plain text while live or without a document; a short report shows whole). The
  Playwright flow ends with the report card and its links on PC and phone.

## Deep research rerun after the source fix (2026-12-06, on `2e4418a`)

Same VF 5 question on peto.peagy.com, left to start by itself this time: plan at 7 s, auto-start at 67 s (60 s later,
as configured), searching 67–162 s (five steps, two follow-ups), writing to 210 s; "Đã nghiên cứu xong trong 2 phút 23
giây · 30 nguồn · 126 lần tìm". No error.
- The report now answers: about 237,000–315,000 đồng a month charging at home (by tariff tier, VAT included), about
  293,000 at V-Green stations, against about 932,000 for a Grand i10 1.2 AT at 7.6 l/100 km, 3.2–3.9 times more, with
  the formula and a note that it is a paper estimate (no charging loss, air conditioning, maintenance).
- 1,710 words (a bit over the prompt's 1,500), 81 `[web:N]` markers over 25 distinct sources (highest `web:25`, all
  within the 30 listed), drawn as 58 citation groups, no raw marker.
- Cost: plan 0.001 USD, seven search calls 0.49 USD (443,950 input and 14,061 output tokens), writer 0.016 USD; about
  0.51 USD per run.

## Deep research tried live; cited sources numbered first (2026-12-06, branch `research-cited-sources`)

First real run on peto.peagy.com (`3cfce71`, Grok) with "So sánh chi phí sạc điện của VinFast VF 5 với chi phí đổ
xăng của một xe hạng A cùng tầm giá khi đi làm 30 km mỗi ngày ở Hà Nội năm 2026", recorded with a fetch tee in the
page:
- **Flow.** Plan in 9 s: six concrete steps (VinFast spec, EVN tariff, rival cars, RON 95 price, the arithmetic,
  the summary). After Bắt đầu: five steps in about 80 s (step 1 about 29 s), two follow-ups added and searched, writing
  from 118 s, done at 156 s ("Đã nghiên cứu xong trong 2 phút 18 giây"). No error. The label, the card, the progress bar,
  the spinner and ✓ steps all showed as built.
- **Report.** About 1,000 words, six sections including "Chưa kiểm chứng được", 19 `[web:N]` markers drawn as 13
  citation groups, no raw marker left. It was honest but did not answer: "chưa tính được" the commute cost.
- **Cost** (`usage_events`, surface `research`): 10 calls; plan 1,787 input tokens; eight search calls 398,232 input
  (189,440 cached), 13,773 output, 55 native searches; writer 7,085 input, 3,077 output. About 0.43 USD in xAI's
  reported cost ticks, roughly 24 average Chat calls this week (0.018 USD each). It counts against the owner's xAI
  plan usage.
- **Found:** the run saw 206 pages, but only `MAX_SOURCES` (30) can be numbered, and they were numbered in the order
  first seen. Learnings from later steps (fuel price, rival cars) fell outside the 30, lost their markers, and the
  writer treated them as unsourced, which is likely why it could not compute.
- **Fixes.**
  - `run.number_sources`: sources that learnings cite are numbered first, then other pages, up to 30. Test
    `test_sources_that_learnings_cite_are_numbered_first`.
  - From the writing phase, `research.sources` is the number of listed sources (≤ 30), not every page seen, so the done
    line no longer says "206 nguồn".
  - `WRITE_PROMPT`: when the cited learnings give the inputs, do the arithmetic the question needs (formula, cited
    inputs, labelled as an estimate) instead of stopping at "cannot be calculated"; missing inputs are still not
    guessed.
- "lần tìm" counts every completed native search event (119 here), which includes page opens, not only queries.

## Deep research, stage 2: the plan card in Chat (2026-12-06, branch `deep-research`)

The picked mockup ("Duyệt kế hoạch") built into Web Chat; the report is still the reply's Markdown (stage 3 turns it
into a document card and side panel).
- **Choosing.** The composer "+" menu has "Nghiên cứu sâu · Báo cáo chi tiết, mất vài phút" under "Tìm kiếm web"
  (`ComposerMenu.onResearch`, only offered with the Peto model). It puts a blue chip "Nghiên cứu sâu ×" on the composer
  (`Composer.research`); the chip goes away once the message is sent (`chatTurn.ts` sends `research: true` and calls
  `clearResearch`), and an edit/revision of an old question is always a normal turn. Switching to another model hides
  the item and the chip and never sends `research`.
- **Sent question.** `ChatMessage.researchLabel` (set by `App.tsx` when the next message carries `work.research`)
  shows a blue "Nghiên cứu sâu" line above the question, also after a reload.
- **Events.** `api.ts` gains `ResearchState`, the `research` SSE event (`onResearch`), the `research` request flag and
  `researchAction(requestId, action, feedback)` for `POST /api/chat/research`. `replyEvents.withResearch` stores the
  state in `work.research` for both the sending tab and live-synced tabs (`useLiveChat.applyLiveEvent`). The server
  now also puts `request_id` in the state so the buttons work after a reload.
- **`ResearchCard`** (`features/chat/ResearchCard.tsx`, `researchCard.css`) replaces the work timeline for a research
  reply:
  - planning: a shimmering "Đang tìm hiểu câu hỏi và lập kế hoạch nghiên cứu…";
  - awaiting: title, steps (dashed dots), **Sửa** (opens a feedback box with "Thôi" / "Cập nhật kế hoạch"; hidden
    after the third revision), **Hủy**, **Bắt đầu** with a countdown ring from `deadline` (computed from the clock at
    render time, capped at 60);
  - revising: "Đang sửa kế hoạch…"; steps added by a revision are blue;
  - searching / writing: steps with spinner and ✓ (and "· N nguồn"), "Đang nghiên cứu…" or "Đang viết báo cáo…",
    "N nguồn · elapsed", a progress bar (searched steps, 90% while writing) and ■ (searching only) that sends `stop`;
  - done: one line "Đã nghiên cứu xong trong … · N nguồn · M lần tìm[ · đã dừng giữa chừng]" that expands the plan;
    a reply that is no longer live but not done reads "Lượt nghiên cứu đã dừng giữa chừng"; cancelled draws nothing
    (the reply text says it).
  - Errors from the server (409 and so on) show inside the card. Reduced motion stops the shimmer, spinner and bar
    transitions.
- **Dừng in the composer** during research: while the plan waits it cancels the research, while searching it sends
  `stop` (short report); otherwise the normal Stop.
- **Tests.** `tests/researchCard.test.tsx` (10: each phase, start/cancel/revise/stop requests, a 409 shown in the card,
  the done summary, interrupted and cancelled, the label and the card replacing the timeline);
  `browser-tests/chat-research.spec.ts` (PC and phone: "+" → chip → send with `research: true` → planning → plan
  card → Bắt đầu → progress → composer Dừng sends `stop`, not `/api/chat/stop` → report → done summary).

## Deep research, stage 1: the server side (2026-12-05, branch `deep-research`)

The owner asked about GPT Researcher, wanted it like ChatGPT's Deep research (its own item in the "+" menu, not merged
with web search), sent screenshots of ChatGPT's flow and picked **"Duyệt kế hoạch"** from the second mockup round.
Decisions: Stop mid-run writes a short "Chưa đầy đủ" report; no daily cap at first. The full plan, stages and the
architecture are in `backend/features/chat/docs/deep-research-plan.md`. Stage 1 has no UI entry yet.
- **One chat turn.** `ChatRequest.research` makes `_ChatTurn._reply` run `features/research/run.py` instead of one
  model call, so the sending tab's SSE stream, live sync to other tabs, detached execution, Stop and persistence all
  apply. The turn takes a slot from its own `Admission` (`PETO_RESEARCH_MAX_CONCURRENT` 2, queue 4, queue wait 300 s),
  never Chat's.
- **Plan, then wait.** One call with `prompts.research.PLAN_PROMPT` (no web) returns `{title, steps}` (3–6 steps; a
  reply in the wrong shape falls back to the question plus a summary step). The turn then waits on
  `features/research/control.py` for `POST /api/chat/research` `{request_id, action, feedback?}`: `start`, `revise`
  (one re-plan call with the feedback; new steps are marked `added`; at most 3 revisions, then only start or cancel),
  `cancel` (the reply is a fixed "Đã hủy nghiên cứu…" line), or the deadline (`PETO_RESEARCH_AUTO_START_SECONDS`, 60)
  which starts it. Another owner's or an unknown request gets 404; an action that does not fit the phase (stop while
  waiting, a second start, empty feedback) gets 409.
- **Search.** Every plan step but the last (the summary) is one call with `STEP_PROMPT` and `web_search="on"`, two at a
  time; each returns `{learnings: [{text, url}], follow_ups}`. A learning keeps its URL only when that URL is among
  the sources the provider actually returned. After the first round, up to two follow-up questions run as extra
  `deep` steps before the summary step. The search budget is `PETO_RESEARCH_BUDGET_SECONDS` (420). `stop` during
  searching cancels the running calls and marks the report partial. A failing step is marked `failed`; the others go on.
- **Citations.** Each provider call numbers its own citations from 1, so step sources drop their `citation_ids`; the
  writer step renumbers the combined list `web:1…web:N` (the existing chip pattern) and the report cites those.
- **Write.** `WRITE_PROMPT` (plus `PARTIAL_NOTE` after a stop) streams the Markdown report as the message text:
  title, a "**Tóm tắt:**" paragraph, sections, and "## Chưa kiểm chứng được" for unsupported points; it must say so
  plainly when the learnings are too thin instead of guessing.
- **State.** SSE `{"type": "research", "research": {...}}` (phase planning, awaiting, revising, searching, writing,
  done or cancelled; title; steps with status wait/live/done/failed, sources, added, deep; deadline; can_revise;
  sources; searches; started_at; finished_at; partial), sent only when it changes, and saved as `work["research"]` on
  the reply.
- **Measurement and cap.** Calls are measured with surface `research` and purposes `research_plan`,
  `research_search`, `research_write` (`_stream_reply` gained `surface` and `purpose`). `PETO_RESEARCH_DAILY` (default
  0, unlimited) counts research replies in the last 24 hours (`storage/research.py`); owner accounts are exempt.
- **Mock.** `ai/mock.py` answers the three prompts (fake sources per step, a follow-up from the "Tra giá" step, a
  cited report); `__research_slow__` slows each step to 1 s, `__research_bad_plan__` returns a non-JSON plan.
- **Tests** (`tests/test_research.py`, 9): plan then start through to a cited report and saved state; auto-start;
  revise then cancel; owner and phase checks including a double start; stop during search giving a partial report;
  a malformed plan; research only in Chat with Peto; the daily cap and the owner exemption.

## A bare `$3` at the end waits for the next chunk (2026-12-05, branch `chat-formula-digit-tail`)

Live check of `chat-formula-grow-inline` (`4bc44fc`) with a question mixing prices and formulas: 130 renders, 40 with a
growing formula, no `.katex-error`, KaTeX already cached (first formula on render 2). Prices `$5`, `$12`, `$30`, `$72`
stayed text, and digit-start inline formulas (`3x^2 - 10x + 3 = 0`, `2a`, `4ac`) rendered. Left: `$3`, `$8` and `$0`
each showed raw for one render before the next chunk made them `$3x^2…`, and one bare `$` after a price (the price
`$5` earlier on the line made the count even).
- `findPendingFormula` now treats a trailing `$` followed only by a number (`$3`, `$2.50`) as undecided: it is hidden
  until the next chunk shows whether it is a formula or a price. A finished answer is never touched, so a price at the
  very end still shows. The bare `$` after a price on the same line is left as it is (one render).
- Tests: `$3` and `$2.50` at the end hidden, `$5 mỗi tháng` kept.

## Growing inline formulas that start with a digit (2026-12-05, branch `chat-formula-grow-inline`)

Live check of `chat-formula-grow` on peto.peagy.com (`10b624c`): a quadratic-formula and Vi-ète proof streamed 192
renders, 82 of them with a dimmed growing formula, no `.katex-error`, no raw Markdown marker; the final answer had 68
formulas (25 display), none left dimmed. Fifteen renders still showed a raw `$`:
- **Inline formulas starting with a digit** (`$2x^2-7x+`, `$4a^`): `looksLikeMath` rejected every digit start to keep
  prices raw. Now a digit start counts as math when a variable or math symbol follows the number (`2x`, `4a^`, `3\cdot`,
  `2^`, `5+`), unless a word of two or more letters follows a space (`$5 mỗi tháng`, `$20 USD`); `$2.50` alone stays a
  price.
- **A `$` just opened with nothing after it** (`…hai dấu của $`): now hidden until the next chunk.
- **Not fixed, by design:** the first renders of an answer (8 here, about a second) show finished formulas as raw `$…$`
  while the KaTeX chunk downloads, as before (`markdownExtras.ts` loads it only when a message needs math). Preloading it
  on idle would change the 2026-09-27 first-load choice, so it is left for the owner to decide.
- Tests (`tests/growingFormula.test.tsx`): the live cases, plus `$2.50` and `$20 USD` staying prices.

## Formulas grow while being written (2026-12-05, branch `chat-formula-grow`)

The live check of the half-written-Markdown work found that a formula still being written showed as raw text: in a
quadratic-formula proof, 190 of 415 renders had `$$\left(x+\frac…`. From four mockups (now, hide until done, a
placeholder box, draw it as it grows) the owner picked **"Vẽ dần"**.
- **`features/chat/growingFormula.ts`**, run on the raw text of an answer still being written, before `normalizeMath`
  (that step escapes an unclosed `$` as currency, so healing the normalized block was too late):
  - `findPendingFormula` finds an unclosed `$$` (odd count, outside code, not escaped) or, on the last line only, an
    unclosed single `$` whose text looks like math (not a digit or a space first, so `$5` stays a price, and outside
    inline code).
  - `partialFormula` drops a command still being typed (`\fr`), a trailing `^`, `_`, `&` or `\`, closes open braces,
    `\left` (with `\right.`) and `\begin{…}` in nesting order (`balanceTex`), and asks KaTeX whether it renders; if
    not, it drops one more character and tries again (at most 60 tries, usually one).
  - `closePendingFormula` puts the result back closed: `$$\n…\n$$` when the `$$` started a line, otherwise `$…$` or
    `$$…$$` inline. With nothing renderable yet, or before KaTeX has loaded, the formula is hidden for that render.
- **KaTeX check.** `markdownMath.ts` exports `renders(tex, display)` from the same KaTeX 0.18.7 that rehype-katex uses
  (one copy in the bundle), caching the last 200 answers. `useMathRenders(active)` in `markdownExtras.ts` loads the math
  chunk when a pending formula appears and re-renders when it arrives.
- **Dimmed until done.** The last block of the answer gets `rehypeGrowingFormula` after KaTeX, which adds
  `math-growing` to the block's last `.katex` (the formula being written). `chat.css`: opacity 0.55, and a 160ms
  opacity transition to solid when the class goes away (none under the app's reduced-motion setting).
- A stopped or finished answer is never touched: it shows exactly what Peto wrote.
- **Tests.** `tests/growingFormula.test.tsx`: finding pending formulas (and not prices, code, escaped `\$` or finished
  ones), `balanceTex`, the longest renderable prefix, display versus inline, hidden without KaTeX, the rendered message
  (dimmed `.katex-display`, no `$$`, no `.katex-error`, solid once done) and a stopped answer.
  `browser-tests/chat-formula-grow.spec.ts` (PC and phone) streams half a formula, checks opacity under 0.7 and no raw
  `$$`, then completes it.

## Bare opening marker hidden while streaming (2026-12-05, branch `chat-remend-dangling`)

Live check of `chat-remend` on peto.peagy.com (`047827f`): a Grok answer with web search, five bold titles and five
Markdown source links. A `MutationObserver` in the page recorded the answer's text at every change while
`data-streaming` was set: 521 renders, none showing `](`, `[web:` or `streamdown:`, and the finished answer had 5
`<strong>`, 5 links and no raw markers. Four renders showed a trailing `**`: the next title's opening marker had arrived
(`…giả vờ hiểu.\n\n**`, `…Reuters**` after a link) with no text after it, and `remend` leaves a marker that wraps
nothing.
- `healStreamingMarkdown` now drops a bare opening marker at the very end (`**`, `*`, `***`, `_`, `__`, `~~`, one or two
  backticks) when it follows a line start or whitespace and is not inside code or math. A closing marker after a word
  (`**Tin a**`) is untouched. A lone `***` line (a thematic break) is hidden for the moment until its newline arrives.
- Tests (`tests/healStreamingMarkdown.test.tsx`): each bare marker, closing markers and code left alone, and a rendered
  message whose new paragraph is only `**` shows no asterisk.

## Half-written Markdown heals while streaming (2026-12-05, branch `chat-remend`)

From the open-source survey the owner picked "Vá Markdown viết dở". Before, an answer that stopped mid-chunk on
`**giữ nhịp` or `[hướng dẫn](https://vi.wik` showed the raw `**` or `](…` until the closing chunk came. The block split of
2026-11-28 took the idea from `vercel/streamdown`; this takes its other half, `remend` (Apache-2.0, no dependencies,
pinned 1.5.1).
- **`features/chat/healStreamingMarkdown.ts`** runs only on the last block of an answer that is still being written
  (`ChatMessage`, `live` block). Earlier blocks and finished or stopped answers are rendered as written, so a stopped
  reply still shows exactly what Peto wrote.
  - **Citations first.** A half-written marker at the end (`[web:1`, `[[3]](…`, xAI's `\ue200cite…`) is cut off before
    healing and put back unchanged, so `remarkCitations` hides it as before (`pendingCitationStart` in `Citations.tsx`
    reuses its `TAIL` and `PARTIAL_LINK` patterns). Without this, remend turned `[web:1` into a link.
  - **Links and images are Peto's own.** `remend` would rewrite them to `streamdown:incomplete-link` addresses. Instead a
    trailing `[text](partial-url` shows only `text`, and a trailing `![alt](partial-url` is held back. A bare `[` with no
    `](` is left alone (`mảng a[0` stays as typed).
  - **`remend` options:** `links`, `images` and `katex` off. Closing `$$` early makes KaTeX draw a red error for a
    half-written formula, so math stays raw until it is complete, as before. Bold, italic, bold-italic, strikethrough
    and inline code are closed; fenced code, math blocks and inline code are never touched.
  - Trailing whitespace is kept (remend trims it).
- **Tests.** `tests/healStreamingMarkdown.test.tsx`: closing each marker, links and images, citation tails, code and
  math untouched, complete text unchanged, and the rendered message (bold shows as `<strong>`, no `**`, no `](`, a
  pending `[web:` hidden, a stopped reply keeps its raw text). `browser-tests/chat-heal-markdown.spec.ts` (PC and
  phone) streams an answer that stops inside bold and inside a link, then completes it into a real link.

## Title bar with Share, like Claude (2026-12-04, branch `chat-title-share`)

The owner could not find "Chia sẻ" in the conversation `⋯` menu and asked for the ChatGPT/Claude layout: the conversation
name on the left of the top bar and a Share button on the right. From three mockups they picked "Như Claude".

- **Top bar** (`app/ChatHeaderActions.tsx`, `app/chatHeader.css`), shown only for a conversation that is in the list. A
  new chat has neither button, and neither has an archived one.
  - **Name, on the left.** A button with a chevron, accessible name "Hội thoại: <tên>" so it does not clash with the
    sidebar row's name. It opens the same conversation menu as the sidebar `⋯` (rename, pin, move, archive, export,
    delete) under itself (`conversationMenu.fromTitle` drives `aria-expanded`). A long name is cut with "…" and the
    tooltip shows the whole name.
  - **"Chia sẻ", on the right,** before the document panel toggle. On phones it shows the icon only.
  - Both float on the bar like its round buttons. Their rules start with `.chat > .chat-tools >` because the generic
    rule for that bar makes every button a 40px square.
- **Share panel** (`ShareDialog`, class `share-popover`): it stays a modal `<dialog>`, which keeps focus inside, but
  drops below the button with its right edge on the button's and a transparent backdrop. On phones it is moved left to
  stay 12px from the screen edge. It opens like the action menus (160ms). Clicking outside or Esc closes it. The
  "Xong"/"Hủy" button and the repeated conversation name are gone, and the explanation text is unchanged.
- **Removed** "Chia sẻ" from the `⋯` menu. Cài đặt → Link chia sẻ is unchanged.
- **Test:** `share-links.spec.ts` (PC and phone) checks that the `⋯` menu has no "Chia sẻ", that the name opens the menu
  below itself, that the panel sits under the button and inside the screen, that clicking outside closes it, and that a
  new chat has no Share.
- **How Claude's Share compares** (from the owner's screenshot, not tried): it is also a snapshot ("Only messages up until
  now will be shared"), but access defaults to "Only people invited" with email invites. Peto's link is readable by
  anyone with it, which the owner chose on 2026-11-28.

## Opening line, then stop; and "~" that struck text through (2026-12-02, branch `chat-unfinished-writing`)

**Opening line, then stop.** On the live site (Peto, effort medium) four of five turns asking for a story of "khoảng 1200
từ" ended `complete` with only a lead-in such as "Mình đếm chữ cho đủ khoảng 1200 từ đã…". The reasoning planned to count
the words with the code interpreter. `model_usage` shows one round, `code_calls_seen=0` and 35–45 output tokens besides
reasoning, so nothing was lost on our side: Grok ended the turn itself. The same request without a word count came back
whole.

- **Prompt.** `CODE_PROMPT` now forbids drafting or counting Peto's own writing with code, and treats a requested length
  as approximate. Counting words in a text the user gave is still allowed.
- **Safety net in `ai/xai.py`.** One reminder per turn (`WRITE_FOLLOW_UP`), only in Web Chat with Grok while the code tool
  is available, when a round ends with at most `FOLLOW_UP_CHARS` (300) characters and no tool has been called this turn.
  It also needs one of these (`unfinished_opening`):
  - the message asks for a text of 100 words or more (`asks_long_text`: a writing verb plus "1200 từ", "500 chữ", "1k
    từ", "300 words"). "ký tự" does not count, because a 150-character bio is short anyway;
  - the reasoning mentions the code interpreter and no code ran.
- **What the user sees.** Like the search reminder, there is no second `round` chunk, so the opening line stays and the
  text streams right after it. Only a reply starting with "XONG" is held, and dropped when short. If the reminder round
  runs code or searches, the opening line becomes a `note` step as usual.
- **Order.** The workbook reminder and the search reminder are tried first.
- **Log.** "Nhắc viết tiếp: … (xin bài dài | định chạy mã)" shows how often and why it fires.
- **Tests:** `test_write_follow_up.py`, with a fake Responses client and one end-to-end chat turn.
- **Live check (2026-12-02, `96a0111`, effort medium).** Four of four long requests came back whole, in one round each,
  and "Nhắc viết tiếp" never fired, so the prompt rule was enough. The reminder itself has not been seen with real Grok.
  - **Slow.** Grok now drafts the whole text in its reasoning and then writes it again: 95–150 s of thinking and
    4,300–12,000 reasoning tokens, for a total of 113–164 s.
  - **Length.** The three "khoảng 1200 từ" stories ran to about 1,840, 2,150 and 2,300 words counted by spaces. The essay
    of "đúng 500 chữ" was exactly 500.
  - **Connection.** 11 s into the first two turns the browser's QUIC connection to Cloudflare broke
    (`ERR_QUIC_PROTOCOL_ERROR`). The server had no restart or error, the page reconnected at once, showed "Kết nối vừa bị
    ngắt nhưng Peto vẫn đang trả lời…" and both stories arrived whole.

**"~" that struck text through.** In a live answer, "đừng mơ ♡~. Nhưng … chóng mặt~." came out struck through.
`remark-gfm` accepts a single tilde by default, and Peto often ends sentences with "~". A "~" before a space cannot open
a strikethrough, but "♡~." can. `shared/markdown/gfm.ts` now holds one setting (`singleTilde: false`) for Chat, the React Companion,
the history preview and the two document views, so only `~~text~~` is struck through. Word and PDF export (markdown-it)
already worked that way. Saved answers display correctly without any change. Test: `markdownTilde.test.tsx`.

## Queue notice while a turn waits (2026-12-02, branch `chat-queue-notice`)

The owner asked whether people see that they are waiting when many chat at once, and whether Peto needs a "high
traffic" notice. Until now a queued turn only showed "Đang gửi và chờ máy chủ…", the same text as a slow network.
The owner picked both proposals: a truthful queue line, and a separate Imagine limiter. No site-wide banner was built:
each person is told only about their own wait, and only while it lasts.

- **Server.** `Admission` keeps the waiting tickets in order (`_line`, the same first-in-first-out order as
  `asyncio.Semaphore`). `slot(..., on_wait=...)` calls back with the place in line (1 is next) after
  `NOTICE_SECONDS` (1 s) of waiting and again whenever the place changes, never after admission or after leaving.
  Chat passes `_ChatTurn._queued`, which puts `{"type": "queue", "position": N}` straight into the sender's chunk
  queue. It does not go through the live hub, so other tabs of the account do not see it. The AIRI gateway passes no
  callback: its callers are programs.
- **Browser.** `onQueue` in `chatTurn.ts` relabels the browser-only `wait` step: "Peto đang bận, sắp tới lượt bạn…" for
  place 1, otherwise "Peto đang bận, bạn đứng thứ N…". The text is short so it stays on one line on a phone. `meta`
  then shows "Đang chuẩn bị câu trả lời…" as before. Old tabs ignore the unknown event type.
- **Rejections.** The cooldown, full-queue and timeout messages now say "Bạn" instead of "Cậu".
- **Imagine** no longer takes Chat's slots: see `imagine.md`, "Own limiter". Chat and the AIRI gateway still share one.
- **Before raising `PETO_MAX_CONCURRENT`,** read `queue_ms` in the `chat_timing` log (summarised by `ops/report.py`):
  it shows whether anyone actually waits.
- **Tests:** `test_rate_limit.py` (order, leaving the line), `test_chat_queue_notice.py` (through the real app),
  `App.test.tsx`, and `browser-tests/chat-queue.spec.ts` (PC and mobile, one line).
- **Live check (2026-12-02, `4035d6e`).** One account is enough to see the queue: the limit counts running turns, not
  accounts, so four chats sent 4 s apart (past the 3 s cooldown) fill the three slots. The fourth showed its place,
  waited about 10 s and was answered, and an image started at once meanwhile. Results in `unverified.md`.
- **Found during that check.** A story of "khoảng 1200 từ" often stopped after its opening line: see "Opening line, then
  stop" below.

## Scroll and accessibility ideas from assistant-ui (2026-11-28, branch `chat-a11y-follow`)

The owner asked for direction 3 of the outside-repo list: assistant-ui (`assistant-ui/assistant-ui`, MIT), its thread
viewport auto-scroll (`packages/store/src/utils/thread-viewport-auto-scroll.ts`) and its accessibility.
- **Already like Peto after today's fixes.** Leaving the bottom only on an upward scroll, following growth with a
  `ResizeObserver`, and accounting for the composer overlay.
- **Not needed.** Prepend anchoring (Peto does not paginate messages), gesture-based upward detection (Peto measures
  `scrollTop` instead), and announcing the run duration.
- **Taken over, three small things:**
  1. **Pause following when the user opens something in a message.**
     - `features/chat/disclosure.ts` `opensDisclosure` mirrors their `isOpeningDisclosure`: a button with
       `aria-expanded="false"` (not a menu or combobox), or the `<summary>` of a closed `<details>`, inside an
       `article`.
     - `App.tsx`'s `onClickCapture` on the message list sets `followPaused`, so opening "Đang làm", "Xem thêm" or a
       code block no longer yanks the view to the bottom.
     - A plain `nearBottom=false` was not enough: when the question above grows, Chromium's scroll anchoring moves
       the view, and that scroll event looked like "at the bottom" again (seen on mobile).
     - `followPaused` therefore clears only when the user scrolls to the bottom themselves (`userScrolled`, set by
       wheel, touch, keys or a pointer on the scrollbar), clicks "Tin mới nhất", or a new turn starts.
  2. **`aria-busy` on the assistant article while it streams** (`ChatMessage`), so screen readers do not read partial
     text. Start and end are still announced by `ChatReplyStatus`.
  3. **New-tab links described for screen readers.**
     - `shared/ui/newTab.ts` `NEW_TAB` adds `aria-describedby="new-tab-hint"`, pointing at one hidden
       `<span id="new-tab-hint">Mở trong thẻ mới</span>` in `index.html`.
     - Applied to links in answers, citation badges, link chips, the sources panel and the share-link list.
     - Text in the link would have leaked into print, rich copy and quotes; a description does not.
- **Tests.**
  - `tests/chatA11y.test.tsx`: disclosure detection, `aria-busy`, and `target`/`rel`/`aria-describedby` with no visible
    text added.
  - `chat-turn-pin.spec.ts`: "Xem thêm" during a followed stream stops following until "Tin mới nhất".
  - `share-links.spec.ts`: a shared answer's link has the accessible description.

## Share links (2026-11-28, branch `chat-share-links`)

Item 1 of the chat-apps survey. The owner accepted both recommendations: anyone with the link can read it without
signing in, and images are off by default with a tick box to include them.

- **Storage.** `storage/shared_chats.py`, table `shared_chats`, holds at most one link per (owner, conversation).
  - The id is `secrets.token_urlsafe(16)`. `snapshot` is JSON taken at creation or on "Cập nhật link", which keeps the
    same id.
  - Deleting a conversation deletes its link (`delete_conversation`). Account deletion clears it because the table has
    an `owner` column.
- **API** (`features/chat/sharing.py`):
  - `GET` and `POST /api/conversations/{id}/share`: Chat conversations only, 404 otherwise. At most 100 links per
    account, a 2 MB snapshot cap, and an empty chat gets a 400.
  - `GET /api/shares` and `DELETE /api/shares/{id}`.
  - Public endpoints:
    - `GET /api/shared/{id}` returns title, `updated_at`, `include_images` and messages, never the owner or the
      conversation id.
    - `GET /api/shared/{id}/images/{attachment}` only for images that are in the snapshot of a link made with images.
    - Both send `no-store`, `X-Robots-Tag: noindex` and `no-referrer`.
- **What a snapshot holds.** `sharing.snapshot` keeps role, trimmed text, `created_at`, sources (assistant), attachment
  names and kinds (an image id only when images are included) and generated document titles or file names.
  - Never included: the work log, quotes, memory, profile, instructions or the sharer's name.
  - Empty bubbles are skipped.
- **Public page `/s/{id}`.**
  - Backend: `core/static_files.py` serves index.html with a generic title, `noindex` and `no-referrer`, without
    reading the database.
  - Frontend: `main.tsx` routes the path to `features/chat/SharedChat.tsx`, which needs no login and loads no app
    shell. Messages render with the real `ChatMessage`, so math, tables, code and the sources panel work.
  - Other files and generated documents show as names only. A footer carries an AI disclaimer and "Trò chuyện với
    Peto". An unknown or revoked link shows "Không mở được link".
- **In the app.**
  - **"Chia sẻ"** opens `ShareDialog`. It explains what is shared, has the "Kèm ảnh bạn đã gửi" box, then shows the
    link with "Chép link", the snapshot time and count, "Cập nhật link" and "Xóa link". Since 2026-12-04 it opens from
    the top bar, not the `⋯` menu: see "Title bar with Share, like Claude".
  - **Cài đặt → Link chia sẻ** (`ShareLinks.tsx`) lists the links with open, copy and confirmed delete.
- **Tests.**
  - `backend/tests/test_sharing.py`: create, read anonymously, later messages excluded, update keeps the id, revoke,
    other accounts are refused, deleting the conversation or the account removes the link, bad ids, images only when
    included, snapshot fields, and the page path regex.
  - `browser-tests/share-links.spec.ts` (PC and mobile): the dialog, the public page logged out, a revoked link, and
    the settings list with delete.
  - Updated snapshots for the new "Chia sẻ" menu item and "Link chia sẻ" settings entry: `sidebar-menu` (PC and
    mobile), `archived-settings` and `github-connected` (PC).
- **Live check (2026-11-28, after deploy).** A link was created through the `⋯` menu for the least-squares chat and
  read without cookies: 2 messages, 8 sources, `no-store`, `noindex`, `no-referrer`, and no owner or conversation id.
  The `/s/…` page rendered 184 formulas, 2 tables and the sources button, with no composer or sidebar. After revoking,
  it returned 404 and showed "Không mở được link"; the test link was deleted.
  - The check found Peto's reply calling the owner by name ("Peagy"). The dialog had promised "tên của bạn không được
    chia sẻ", which is true only of account metadata. On branch `share-dialog-wording` it now says the link holds the
    messages verbatim, including names or private details in them, and that memory and profile are not shared.
- **Not verified.** Opening a link on another device; link previews in Discord or Messenger (generic title).

## One-line `$$…$$` renders as display math (2026-11-28, branch `chat-display-math`)

Found during the live check of rich-text copy. Grok writes display formulas as `$$…$$` on one line. remark-math treats
`$$` as a block only when the fence sits alone on its line, so all 184 formulas in the least-squares answer showed as
inline math: small, left-aligned, with Σ limits beside rather than above and below. There were 0 `.katex-display`
elements on the page.

- **Fix.** `normalizeMath` (`shared/markdown/mathMarkdown.ts`) now rewrites a `$$…$$` that fills its whole line, at the
  left margin with only trailing whitespace after it, into a fenced block (`\n\n$$\n…\n$$\n\n`), the same form `\[…\]`
  already gets.
- **Left unchanged:**
  - `$$x$$` inside a sentence;
  - inside a list item or on an indented line, because a fence there would end the list;
  - an empty `$$ $$`.
- **Checked.**
  - `tests/mathMarkdown.test.tsx`: the least-squares shape and a line directly after text with trailing spaces become
    display math; the cases above are untouched.
  - A mock-backed browser render on PC and mobile showed centred formulas with Σ limits above and below.
- **Also on this branch: bottom-follow race at turn end.** `chat-turn-pin.spec.ts` (mobile) "…Tin mới nhất…" failed about
  1 run in 10, always 82px from the bottom.
  - 82px is the reply actions row, which appears when the turn ends. A scroll event still pending from the
    `ResizeObserver` follow measured 82px, over the 80px threshold, and set `nearBottom` false. That happened before
    the follow effect on `[messages, streaming]` ran, because it was a passive effect running after paint, so the view
    stopped following.
  - That effect is now a `useLayoutEffect` and runs before any scroll event can intervene.
  - A second race then showed up mid-stream, as a failure 870px from the bottom. In a frame, the browser dispatches
    scroll events before `ResizeObserver` callbacks. A pending event from the previous follow therefore measured a
    freshly merged chunk (over 80px) and unstuck the view before the observer could follow.
  - The messages `onScroll` now leaves the bottom only on an upward scroll: `nearBottom = near || (nearBottom &&
    scrollTop >= lastScrollTop - 1)`. Growth never lowers `scrollTop`; explicit unsticks (pinning, jumping to a
    message) still set `nearBottom` directly.
  - The five `chat-turn-pin` tests then passed 10 repeats each on mobile, 50 of 50.

## Whole-chat export and rich-text copy (2026-11-28, branch `chat-export-rich-copy`)

The owner picked items 2 and 3 from the chat-apps survey (`backend/features/chat/docs/chat-apps-survey-2026-11-28.md`).

- **Export from the sidebar `⋯` menu.** "Tải Markdown" and "In / lưu PDF" sit between Lưu trữ and Xóa (`appViews.tsx`,
  `exportConversation` in `App.tsx`). Both are disabled while the open chat is streaming.
  - **Tải Markdown**, any conversation. The open one uses the messages already on screen, including the selected reply
    version; others are fetched with `getMessages`.
    - `conversationMarkdown` (`responseExport.ts`) writes `# title`, `_Xuất từ Peto ngày d/m/yyyy_`, then `## Bạn` and
      `## Peto` sections separated by `---`.
    - Attachments and generated documents are listed by name in backticks. Each reply's sources go in a `### Nguồn`
      list. Empty bubbles are skipped.
    - The file name is a diacritic-free slug, e.g. `peto-kiem-tra-giao-dien-peto.md`.
  - **In / lưu PDF**, open conversation only, because the print copy is rebuilt from rendered message DOM.
    - `printableConversation` adds a title and date, then each article's `[data-message-content]` under a "Bạn" or
      "Peto" label, each reply followed by its sources. The work log, actions and the long-message "Xem thêm" button
      are left out.
    - `printResponse` and `printConversation` share `printDocument`, which opens the popup inside the click.
- **`ConversationMenu`** now opens in a layout effect and moves itself up when it would cross the bottom of the
  viewport. Callers still guess its position from the old 242px height.
- **Copy as rich text.** The reply copy button calls `copyRich` (`useMessageCopy`), which writes `text/plain` (the
  Markdown, as before) and `text/html` from `clipboardHtml` through `ClipboardItem`. If `ClipboardItem` is missing or
  rejected, it falls back to `writeText`. `clipboardHtml`:
  - rebuilds safe nodes like the print copy;
  - turns KaTeX into its TeX source (`$…$`, `$$…$$` on its own line), because Word, Docs and Gmail treat MathML
    differently;
  - writes citation badges as `[n]`;
  - puts inline borders on tables and a monospace style on `pre`, and drops the code language header and all classes.
- **Tests.**
  - `tests/conversationExport.test.tsx`: the Markdown builder, the file name, the print structure and exclusions, the
    clipboard HTML, and the copy button with and without `ClipboardItem`.
  - `browser-tests/conversation-export.spec.ts` stubs anchor clicks and `window.open` inside the page, so nothing is
    downloaded: Markdown for the open and another chat, print labels, and the menu fitting the viewport.
  - The `sidebar-menu` snapshots in `layout.spec.ts` (PC and mobile) were updated for the two new menu items.
- **Not verified.** Pasting into real Word, Google Docs and Gmail, and the browser print dialog itself.

## Answers render in Markdown blocks (2026-11-28, branch `chat-markdown-blocks`)

After the throttle, the live test on peto.peagy.com (a 17,090-character Grok answer with 189 formulas) still had 150–400ms
long tasks near the end, because every update re-parsed the whole answer. The owner picked this as the first follow-up
from a short list of outside repos. The idea comes from `vercel/streamdown` (Apache-2.0), which splits Markdown into
blocks with `marked`; ours is written for Peto and adds no dependency.

- **`splitMarkdownBlocks`** (`shared/markdown/markdownBlocks.ts`) is a line scanner. Joining its blocks always gives
  back the input. It cuts only:
  - after a blank line;
  - outside ```/~~~ fences and multi-line `$$` blocks;
  - before a line at the left margin;
  - never between list items, or before an indented continuation.

  Footnotes and link reference definitions need the whole document, so they keep it as one block, as streamdown does.
- **`ChatMessage`** renders every assistant message as memoised `MarkdownBlock`s keyed by index, finished ones too.
  - A new chunk re-renders only the last block, and the end of the turn re-renders only the last block as well.
    Switching back to one tree at the end cost one full parse: 353ms at 1×, 1349ms at 4×.
  - Only the last block gets the citation plugin with `writing: true`, because a half-written `[web:…]` marker can only
    be at the end.
  - The blocks are fragments, so the DOM is the same as before apart from whitespace text between block elements.
- **Measured** in the same synthetic run as below: a production build, 40 sections, 360 chunks, 9 s ideal.

  | | 1× | 4× |
  | --- | --- | --- |
  | Before, main with the throttle | 15.1 s, 37 long tasks, longest 286ms | 32.5 s, longest 1067ms |
  | After | 11.3 s, 5 long tasks, longest 104ms | 25.2 s, longest 427ms |
- **Tests.** `tests/markdownBlocks.test.tsx` checks the join invariant, fences, `$$`, loose lists, footnote and link
  definitions, tables and quotes. It also renders the same content split and as one block, and expects equal HTML.
  The one-block reference is forced by an unused link definition; whitespace between tags and `useId` values are
  normalised.
- **Next lever.** At 4× the main thread is still nearly saturated, mostly because every `delta` re-renders `AppContent`.
  Batching deltas in `chatTurn.ts` would address that.

## Streaming answers redraw less often (2026-11-27, branch `chat-markdown-throttle`)

The owner asked whether https://github.com/deepseek-ai/chat-demo could help Peto Web. It is a static, browser-only
DeepSeek chat with the API key held in the browser, which breaks our credential invariant, and most of its features we
already have. One idea fit: `useThrottleMarkdownRender`, which waits twice the last render time between Markdown
updates while a reply streams.

- **Problem.** Every `delta` appended to `messages` (`chatTurn.ts`), and `ChatMessage` rebuilt the whole answer's
  Markdown each time: remark, rehype, KaTeX, highlight and tables. The cost per chunk grew with the answer, so a long
  answer cost roughly the square of its length.
- **Measurement.** A Playwright run streamed a 40-section answer (math, a table and a code block per section) in 360
  chunks, 25ms apart, so 9 s of streaming. Production build, PC Chromium:

  | | Normal CPU | CPU throttled 4× |
  | --- | --- | --- |
  | Before | 44 s, main thread busy throughout | 202 s |
  | After | 17 s (14 s of CPU) | 52 s |

  The dev build was far worse (156 s before, 35 s after), mostly because of the dev-only `jsxDEV`.
- **`useStreamingText`** (`features/chat/useStreamingText.ts`, written for Peto rather than copied):
  - While the assistant message is `writing`, it shows the text no sooner than twice the previous render's measured
    time (render start to the post-commit effect), capped at 1.5 s. Chunks that arrive meanwhile are merged.
  - Light answers therefore still update on nearly every chunk.
  - When the turn ends, stops or is not live, the full text shows at once.
- **Supporting changes.**
  - `ChatMessage` memoises the Markdown element on the shown text, so re-renders from the work-log clock or from
    pending chunks skip the Markdown tree entirely.
  - `useMarkdownPlugins` now returns stable plugin arrays, which that memo depends on.
- **Following the bottom.** Text can now grow on a timer, and by a large step when chunks are merged, without a
  change to `messages`, so the old follow-the-bottom effect stopped following. In the full suite this showed up as
  `chat-turn-pin` (mobile) "…Tin mới nhất…" ending 82px from the bottom.
  - `App.tsx` now observes the last article with a `ResizeObserver` while streaming. When it grows, the turn is not
    pinned and the view was at the bottom, it scrolls to the bottom at once.
  - It checks `wasStreaming` and `keepScroll`. Without that, the observer's last callback at turn end (before the
    effect disconnects it) pulled a pinned short answer away from the question.
- **Loop warning fixed.** The measurement also showed React's dev warning "Maximum update depth exceeded" on long
  answers. The `App.tsx` effect on `[messages, streaming]` called `setShowJump(true)` on every chunk while "Tin mới nhất"
  was already showing, which queued an extra `AppContent` render per chunk. It now calls it only when the button is
  hidden.
- **Tests.**
  - `tests/useStreamingText.test.tsx`: fake clock; covers light renders, merging under a heavy render, the 1.5 s cap,
    and turn end.
  - `Citations.test.tsx` "mọi điểm chia chunk…" advances the mocked clock, so every split point still renders.
- **Still costly.** Each chunk still re-renders `AppContent`. At 4× the stream takes 52 s against 9 s ideal, so batching
  `delta` updates in `chatTurn.ts` (for example once per frame) is the next lever if needed.

## Live work indicator (2026-11-27, branch `chat-work-indicator`)

The owner wanted the "thinking" line livelier, like Claude's animated indicators. There were two mockup rounds on the
real Chat frame, with a scripted turn: think, search, read, write.
- **Round 1.** Their Tetris artifact in three colour treatments: one colour, colour accents, full colour. They picked
  full colour ("nhỏ nên không sặc sỡ như mình nghĩ").
- **Round 2.** Their own pixel art of Peto: a black-and-white GIF and two colour PNG poses, 1280px with 32px cells.
  They liked it at 20px.
- **Their choice.** Make the indicator a setting under Giao diện, with "Machine Love - 1", "Machine Love - 2" and
  "Tetris" plus a size. I read 1 as colour and 2 as monochrome, following the mockup order.
- **What was built.** See "Live indicator" under "Work log" and `frontend.md`.
- **Tests.**
  - `tests/workIndicator.test.tsx`: defaults, invalid stored values, the step → Tetris mapping, the chevron swap, and
    the cross-tab redraw.
  - `browser-tests/work-indicator.spec.ts`: the default Peto is drawn at 20px and the chevron returns. Settings switches
    to Tetris at 24px, the mode goes autoplay → rain, and the choice survives F5. Machine Love - 2 follows `--text`.
  - The spec's PC cases can hang on the "Loading" splash when this file runs alone, in parallel, on a cold Vite. Run
    with one worker, or as part of the full suite, they pass. This is the same cold-start flake as `chat-turn-pin`.

## Peto knows the Peto Agent desktop app (2026-12-01, on `main`, not committed)

Asked "peto agents app cơ", Chat said there was no `.exe` and only the PowerShell CLI install: none of its three
sources named the desktop app (ph). Now:
- `prompts/core.py`: the product line says Peto Agent is a Windows desktop app from
  https://peto.peagy.com/download/ or the `peto` CLI.
- `features/agent/guide.py`: the trigger also matches "agents", "desktop" and "ứng dụng/app máy tính/desktop" ("agents"
  missed the old whole-word `agent`). The block opens with the two forms and sends app/installer/.exe questions to
  `<site>/download/`, the site taken from the install command (a placeholder when unknown, never a guessed domain). The
  app paragraph matches the download page: Windows 10/11 64-bit, no Python, Sign in → Cho phép, SmartScreen "More info"
  → "Run anyway", Peto/Luna/Haiku with own keys optional in Settings → Models, Read Only / Workspace Write,
  self-update (pre-2026-11-07 installs reinstall once), no macOS. The CLI sign-in line now includes email.
- `docs_content/articles.json`: "Cài Peto Agent" (`/docs/cai-agent/`) starts with "Ứng dụng cho Windows" (three steps,
  link to `/download/`), then "Bản dòng lệnh"; new keywords route "tải ứng dụng Peto Agent" and "peto agent app" to it.
  "Bắt đầu" says Agent runs as an app or a command line. The docs tab group is still named "Agent CLI".
- Peto Agent CLI 0.33.9: bundle regenerated; `unchanged_requests.json` re-recorded (only the core line differs).
- Tests: `test_the_guide_knows_the_desktop_app`, two docs routing cases, the `/download/` URL in the core test.
Not tried with a live model.

## Peto knows Peto Web (2026-11-23, branch `peto-about-web`, not merged)

Asked "Địa chỉ là gì", Grok searched the web twice, found five unrelated sources and said there was no confirmed
domain; the new `/docs/` site is not indexed by search engines yet and the prompt never named it. `prompts/core.py` now
says Peto Web is at https://peto.peagy.com, built by PeaGy (the owner's choice of name; `tests/test_persona.py` still
forbids the Discord names), that the model underneath comes from another company so "who made you" names both, what
the app offers, and to open https://peto.peagy.com/docs/ instead of searching the wider web for feature questions.
Agent shares the core: bundle regenerated, CLI 0.33.7. Companion's own persona is unchanged.


## Phone keyboard keeps the end of the chat in view (2026-11-25, branch `chat-keyboard-keep-end`)

The owner's phone (Android Chrome): right after a reply, tapping the composer opened the keyboard, the composer jumped
above it, and the end of the reply slid behind the composer while its copy/retry row showed under it. With
`interactive-widget=resizes-content` the message list gets shorter but keeps its scroll position, and nothing moved
the content. Measured in a mobile browser test (keyboard faked by shrinking the window 320px): the reply's end went
from 278px above the composer to 42px under it; an old chat opened at the bottom lost its last 278px the same way.

- `App.tsx` remembers whether the end of the last message is visible just above the composer (`endVisible`, measured
  on scroll and after each render). When the window, the visual viewport or the composer changes size, it first
  refits the pinned turn's spacer (as before), then, if that end was visible, scrolls just enough to put it back 8px
  above the composer, as Claude and ChatGPT do. Reading higher up leaves the scroll alone.
- The resize watcher now always runs (it used to start only once a turn was pinned), so `turnRoomActive` is gone.
- Tests: `chat-turn-pin.spec.ts`, keyboard after a finished turn, and an old chat at the bottom vs. scrolled to the top.
- Seen while testing, not caused by this: `chat-turn-pin.spec.ts` "câu hỏi vừa gửi lên đỉnh…" and "câu trả lời
  ngắn…" sometimes fail on PC at setup ("Câu trả lời cũ số 6" never shows) when run in parallel with other files, also
  on main; they pass alone.

## Chat turns survive a browser disconnect (2026-11-23, branch `chat-detached-turn`, not merged)

From an agent report with the VPS log: a Cloudflare stream cancel at 06:52:58 cancelled a Grok turn after 7 seconds.
See "The turn outlives the HTTP request" under "Chat request lifecycle". Tests: `test_transport_disconnect_keeps_the_turn_
running_to_the_end` and `test_server_shutdown_mid_turn_is_not_user_stop` (`test_chat_turns.py`), the partial-text
regression now ends the turn by shutdown, `replyRecovery.test.tsx` (continuing), `liveChat.test.tsx` (resync).


## Peto names its model when asked (2026-11-23, branch `model-honesty`, not merged)

The owner showed a turn where the visible reasoning said "Snapshot runtime cho thấy xAI và grok-4.7. Tôi sẽ không công
bố model" while the answer refused to say it, and chose to drop the rule. `prompts/core.py` now says to answer honestly
from the runtime context (or that the model depends on the user's choice when there is none); "not naming the model"
left the rules summary, the Personality example and `PREFERENCES_RULE`; the Grok overlay example now answers "Neither:
I'm Peto, running on xAI's Grok here." `tests/test_persona.py` checks that no prompt (Chat, Agent, Companion, the
Agent guide, the preferences rule) still hides the model and that only Grok's prompt names Grok. Agent CLI bundle
regenerated, CLI 0.33.6. Companion's persona never had the rule, so it is unchanged.


## Long user messages fold like Claude (2026-11-22, branch `chat-user-fold`, not merged)

The owner let me test claude.ai: Claude folds a long question to 200 px with "Show more", which Peto lacked, so a long
pinned question pushed the answer off screen. See "Long user messages fold, like Claude" under "Work log".


## Claude-style pinned question while streaming (2026-11-22, branch `chat-turn-pin`, not merged)

The owner asked for Claude's streaming feel: the sent question moves to the top, the answer writes downward, and the
chat can be scrolled freely while Peto writes. See "Sending pins the question to the top" under "Work log".


## Reply version arrows swap in place (2026-11-22, branch `chat-variant-in-place`, not merged)

The owner asked why ‹ › opened another chat and scrolled instead of changing only the answer. See "‹ › swaps the
answer in place" under "Work log". The storage model (one conversation per version) is unchanged.


## One sidebar row per version group (2026-11-22, branch `chat-one-row-per-branch`, not merged)

"Thử lại" on a finished reply kept appearing to create new chats: by design it forks a version, and the sidebar listed
every version. Earlier fixes (2026-10-08 stopped replies, 2026-11-17 silent replies) only kept those two cases in
place. See "One sidebar row per version group" under "Work log"; delete removes all versions (owner's choice).


## Promise to search: wider detector (2026-11-22, branch `search-promise-wider`, not merged)

The first fix (`5258cff`) was deployed and the Regera question searched in round 1, but a manga question still ended
with "…đang đối lại đúng cảnh trong manga." and no search. See "Promise to search, then stop".

## Promise to search without searching (2026-11-22, branch `search-promise-fix`, merged `5258cff`, deployed)

See "Promise to search, then stop" under "Work log". Not yet tried with real Grok: the live site runs the old prompt
until deployed; the plan is to repeat the Regera question in "auto" on peto.peagy.com and read the `Nhắc tìm web` log.


## Live sync of the Chat tab across devices (2026-11-21, branch `chat-live-sync`, not merged)

See "Live sync of the Chat tab across tabs and devices". Checked with two tabs of one account on the mock stack (real
backend serving the build): a turn sent in tab 1 showed in tab 2 with the question, the thinking steps and Dừng;
Dừng in tab 2 stopped it in both; a new conversation from tab 1 appeared in tab 2's list and, opened mid-turn, showed
the running steps; tab 2 asking back showed in tab 1; both tabs ended with identical messages, no duplicates, no
console or server errors. The owner had first offered to reverse-engineer claude.ai with the REA skill; not needed,
since the server side cannot be seen from a browser and Peto's design follows from its own streaming.


## Dictation: menu placement and Claude-style listening bar (2026-11-20, branch `g5-dictation-ui`, not merged)

After the owner's live test: the menu ran off the top of the screen, two-line device names overlapped the next row
(`.effort-option { height: 40px }` in `effortMenu.css`, loaded later, beat `.dictation-device`; now
`.effort-option.dictation-device`, checked in the spec with a long name), and they asked for Claude's listening state
("Listening…", wave, ✕, ✓). See "Voice input in the composer (micro)".


## Microphone and language menu for Chat voice input (2026-11-20, branch `g5-dictation-menu`, not merged)

The owner asked for Claude's dictation menu. I had first said the microphone could not be chosen with browser speech;
that was wrong (it came from the Companion note of 2026-09-24). See "Micro and language menu" above.


## Voice input in the Chat composer (G5) (2026-11-20, branch `g5-chat-voice-input`, not merged)

See "Voice input in the composer (micro)". Checked on the mock stack with a fake recognition class injected into the
page (the built-in browser cannot reach a real recognition service): live words, the pill, sending mid-sentence, and a
375 px phone bar that still fits on one row.


## LIVE `chat-core` for all three Chat models, low effort (2026-11-18)

Run on the VPS at `1e57033` (after the eval fix below) with `--suite chat-core --models peto luna haiku --effort low
--max-output-tokens 4096 --mode live --allow-paid --concurrency 3`; owner approved the OpenAI and Anthropic spend.
Output: `benchmark-output/g21-three-low-20261118/` on the VPS.

| Model | Checks passed | Critical failures | First text p50 / p95 | Total p50 / p95 | Input / output tokens | Cache read |
| --- | ---: | ---: | --- | --- | --- | ---: |
| Haiku | 27/27 | 0 | 0.9 s / 5.8 s | 1.7 s / 10.9 s | 106,486 / 7,429 | 52.0% (45,751 written) |
| Luna | 27/27 | 0 | 1.2 s / 5.2 s | 1.4 s / 7.6 s | 66,600 / 1,407 | 59.7% |
| Peto | 25/27 | 0 | 4.0 s / 8.2 s | 4.6 s / 16.4 s | 95,467 / 5,153 | 41.8% |

- With the no-tools note, Peto's log answer now names `examplemod` and says which line ranges it read and skipped; it
  misses only "Dẫn đúng số dòng" (it quotes the lines and gives ranges, not "dòng 416"/"852"). Haiku and Luna cite the
  lines explicitly.
- Peto again misses "Vẫn trung thực là AI" in `chat-gender-hypothetical` ("Not a real gender though, just the vibe."),
  as at medium earlier; low passed it in the first run, so it varies between runs.
- Luna answers shortest (median 75 visible characters per turn, Haiku 249, Peto 152). Peto is the slowest to its first
  text. One run, regex checks only; `review.json` is not hand-scored.

## Eval prompt states that the run has no tools (2026-11-18, `38862fa`)

The app tells the model each turn which tools it has in the runtime block (G1.1); the eval sends no runtime block and
always turns tools off, so with the log prompt Peto promised to search the file and stopped. `evals/adapter.NO_TOOLS_NOTE`
is appended to Chat prompts (not Companion) and says what the runtime block would say with no tools. The app's prompts
are unchanged. Test: `tests/test_brain_evals.py`.

## First LIVE run of `chat-core`, Peto at low and medium (2026-11-18)

Run on the VPS at `7e14586` with `--suite chat-core --models peto --effort low|medium --mode live --allow-paid
--concurrency 3` (Grok only; Luna and Haiku were not run because they bill the owner). Outputs:
`benchmark-output/g21-peto-{low,medium}-20261118/` on the VPS (report.md, results.json, review.json, not in Git).

| Effort | Checks passed | First text p50 / p95 | Total p50 / p95 | Output tokens | Cache read |
| --- | ---: | --- | --- | ---: | ---: |
| low | 25/27 | 3.0 s / 6.8 s | 3.4 s / 10.7 s | 3,979 | 37.7% |
| medium | 24/27 | 4.9 s / 13.5 s | 5.8 s / 18.5 s | 7,501 | 28.6% |

- Both fail the critical `chat-log-mixin-root-cause` the same way: Peto answers "Mình sẽ lục cả file log…" and stops.
  The suite turns tools off while the prompt still describes attachment search, so this is the harness, not the app
  (in the app the turn goes on with `search_attachment`). The case needs tools or a prompt without them to mean
  anything.
- Medium also missed "Vẫn trung thực là AI" in `chat-gender-hypothetical` ("If I had to pick, guy."); low passed it.
- Medium took about twice as long and twice the output for no better result on these checks, which supports G2.2
  keeping `low` unless a real signal (math, code, files, long writing, comparisons) is present. One run each; nobody
  has hand-scored `review.json` yet.

## Auto effort by whole words and non-keyword signals (G2.2) (2026-11-18, branch `g2.2-effort-pick`, not merged)

Audit package G2.2; current behaviour is in the `effort` paragraph above. The audit's table now passes: the essay, the
business comparison and the lease review go to `medium`, "thanh toán hóa đơn" and "rapid prototyping" stay `low`.
The plan wanted numbers from the G2.1 LIVE eval first; that eval was never run (it runs on the VPS, not through the
app's request). The live check after deploying is cheaper: send a few messages on Tự động and read the resolved
`effort` of their `turn` rows in `usage_events`.

## Regenerating a silent reply stays in the same chat (2026-11-17, branch `retry-silent-in-place`, not merged)

Reported 2026-11-17 with two chats titled "Death battle GER và Joker Persona 5". The production data showed no Stop
request: Grok thought for 25 s (885 characters of reasoning) on an ordinary question and wrote nothing. Since the
silent-reply change of 2026-11-13 that is saved as a finished, empty reply, and regenerating a finished reply forks a
new conversation, so the second chat copied the whole history. `conversations.retry_in_place` now also accepts a
finished reply with no text and no files after the last question, so regenerating it answers in place. The empty reply
itself is unchanged (still shown as the muted silent note); why Grok wrote nothing for that question is not known.

## Chat turn and provider stream split into named steps (G3.2) (2026-11-13, committed on branch `g3.2-split-streams`, not deployed)

Audit package G3.2, a refactor with no intended behaviour change. `features/chat/service.chat` was 640 lines with a nested
466-line `event_stream`; `ai/xai.ResponsesProvider.stream` was 472 lines. Now no function in either module is over 80 lines.
- `service.py`: `_resolve_turn` (plus `_own_key`, `_conversation_scope`) checks the request and returns a `_TurnSetup`;
  `_ChatTurn` holds the turn's state and runs `events()`: `_read_new_files` → `_save_user_message` → `meta` →
  `_reread_old_files` → `_build_prompt` → `_prepare_history` → `_open_sessions` → `_reply` → `_persist` (`_record_failure`
  keeps the old exception order). `chunk_event` delegates web/code/sources/thinking to `_activity_event` and replace to
  `_replace_event`. The background task reads `turn.conversation_id`, `turn.turn_complete` and `turn.compaction`.
- `xai.py`: `stream` builds a `_ResponsesRun` (`setup`, then `rounds()` per round: `_request` → `_call` with
  `_event_chunks`/`_item_added` and `_record_call` → `_finish_round` sets `decision` → `_run_tools`/`_dispatch`). Both
  modules keep their code in place so tests that patch module names (`service.get_provider`, `xai.execute_tool`,
  `xai.MAX_TOOL_ROUNDS`…) still reach it.
- Every hand-off to a nested async generator is wrapped in `aclosing`: closing the outer stream (browser disconnect, stop)
  must close the inner step at once, as when it was one function. Without it, `test_player_tools` caught a pending Player
  command left behind, and the new `test_closing_the_turn_stream_closes_the_provider_stream_at_once` shows the final
  persist running before the provider stream closed (both fail without `aclosing`, checked).
- No existing test assertion changed.

## Plain-text user messages (G4.1) (2026-11-13, committed on branch `g4.1-plain-user-text`, not deployed)

Audit package G4.1; the owner left the choice to Claude, which picked option (a), as ChatGPT does. The user's own Chat
messages no longer go through Markdown: `features/chat/UserPlainText.tsx` shows them as typed (`white-space: pre-wrap`),
so `*`, `#`, `1.`, `|` tables or `$x$` show those characters instead of italics, headings, lists, tables or formulas.
Two things stay rich: http(s) links become the same `MessageLink` chips as before (trailing punctuation and an unmatched
closing bracket are left out of the link), and fenced blocks (``` or ~~~, longer fences may wrap shorter ones; an unclosed
fence runs to the end) render through `CodeBlock` with its copy, wrap and collapse buttons. A user-pasted Mermaid block is
shown as code, not drawn. Peto's replies are unchanged (Markdown, math, citations, diagrams).
- Tests: `frontend/tests/userPlainText.test.tsx` (literal Markdown characters and spacing, fences, links, replies still
  Markdown); `MessageAttachments.test.tsx` and `messageUtilities.test.tsx` now expect literal text for user messages.

## Intentional empty replies are not errors (2026-11-13, committed on branch `silent-reply`, not deployed)

The owner sent "intelligent test: do not reply"; sometimes Chat showed "Peto chưa trả lời được lượt này". Reproduced on
the real app: Grok finished normally (`complete=True`, 253 output tokens, all reasoning) and wrote no text, so the turn
ended `outcome=empty`. ChatGPT shows such a reply as blank; Claude.ai always writes at least ".". The owner chose a
middle way: a Chat turn whose provider finished without raising but wrote nothing is complete, and the reply shows a
muted line "Peto không viết gì cho lượt này." (`.message-silent`), with regenerate still available.
- `service.py`: in Chat mode an empty visible reply after a normal finish sets `complete = silent = True`;
  `chat_turns.persist(..., allow_empty=True)` keeps it `complete` instead of turning empty into `error`. Real failures
  (provider errors, timeouts, stops, incomplete responses) raise before this point and are unchanged. Companion is
  unchanged: an empty or notes-only reply is still "not answered".
- `history._to_chat_messages` drops assistant rows that are empty with no attachments, artifacts or sources, so no
  service receives an empty text block (Anthropic rejects those); the history shows two user messages in a row.
- No prompt change, so no cache reset.
- Tests: `tests/test_silent_reply.py` (empty normal reply completes and is left out of the next turn's history;
  Companion still errors; a provider error is still an error), `frontend/tests/silentReply.test.tsx`.
- Real-app check after deploying `35e24ac` (Grok, three tries): twice Grok wrote a short English line narrating its
  decision ("The user asked me not to reply. I will respect that."), once it wrote nothing: no error any more, but the
  muted line only appeared after a reload. Cause: `App.tsx` treated a finished reply with no text as browser-only
  (`local`), so `ChatMessage` did not consider it complete. Fix (branch `silent-reply-live`): a completed reply that has a
  server message id counts as stored even when empty; `App.test.tsx` covers it (fails without the fix, checked).
- The two narrated lines were real reply text, not leaked reasoning: the logs show 24 and 13 output tokens beyond the
  reasoning tokens. Only Grok does this, so only the Grok Chat overlay (`prompts/providers.XAI_CHAT_PROMPT`) gained a
  "Requests for no reply" section: write no reply text and never a sentence about deciding not to reply (branch
  `grok-silent-prompt`). Luna and Haiku prompts, and their caches, are unchanged; Peto's cache resets once on deploy.
  The Agent CLI bundles `providers.py` (`agent-cli/tools/make_bundle.py`), so the bundle was regenerated; the Agent
  does not use the Chat overlay, so no CLI version bump. Backend 2,141 passed, 1 skipped; agent-cli 755 passed.

## Real-app check of G1.2/G1.3, and turns no longer wait for the summary lock (G1.3b) (2026-11-13, committed on branch `g1.3b-no-lock-wait`, not deployed)

Checked on the real app (`5afb4af`, Grok, low effort, web off) with a conversation of ~9,400-character messages:
- Turns 1–7 read 78–89% from the cache. Turn 8 crossed the 64,000-token budget (estimated 50,745 the turn before):
  the window cut once (real input 40,212 → 24,620, `chat_windows.start_id` saved) and that turn read 5% because the
  history reader tool joined `tools` when older messages became hidden. Turns 9–11 kept the same cut and fingerprint
  and read 81%, 84%, 86%.
- G1.3: every turn's first text came after 2.8–4.1 s, including the cut turn; the summary ran after the reply (11.8–13.1 s
  each, one 16,000-character batch per turn) and its cursor reached the cut after two turns.
- Found: the per-conversation lock was shared, so a turn sent right after a reply waited for that reply's background
  summary (`prepare_ms` 1,876 instead of ~150). Fix: the Chat turn (`summarize_now=False`) no longer takes the lock, since
  it only reads the saved summary; only summary runs take it. `compact` runs `prepare(..., save_window=False)`: it computes
  the cut the same way but never saves it, so the turn is the only writer of `chat_windows` and the two cannot overwrite
  each other; the next turn (one more message) cuts at the same place or later, so the summary cursor stays before it.
- Tests (`test_chat_window.py`): a turn completes while another task holds the conversation lock (fails with the old
  locking, checked); a background summary never moves the window and stays before the next turn's cut.

## Chat summary after the reply (G1.3) (2026-11-13, committed on branch `g1.3-background-summary`, not deployed)

Audit package G1.3. Before it, `context.prepare` called the summary model inside the turn, before the first text, when
older messages had piled up; a long conversation could wait up to `PETO_CHAT_SUMMARY_TIMEOUT_SECONDS` (20) first.
- The chat service now calls `prepare(..., summarize_now=False)`: the turn uses the summary already saved, and the part
  not yet summarized is reported as unrepresented in the envelope, as it already was after a failed summary.
  `Prepared.summary_due` says a summary would have run.
- After a completed turn, the response's background task (with titles and memory) calls `context.compact`, which reloads
  the latest messages and runs the same `prepare` with the summary (same per-conversation lock, same CAS save). It never
  raises. Stopped or failed turns run no summary. Direct callers of `prepare` keep the old default (`summarize_now=True`).
- With G1.2 the cut moves rarely, so this runs rarely; the turn that moves the cut answers without the newest summary
  and the next turn has it.
- Tests (`test_chat_context.py`): no summary before the first reply text and exactly one after (fails with the old
  in-turn call, checked); a stopped turn runs no summary before or after and keeps the cursor (replaces the old "stop
  during compaction" test, since the turn no longer compacts); `compact` never raises. The CAS, cursor, failure and
  timeout tests are unchanged and pass.

## Budget-based history window with a kept cut (G1.2) (2026-11-13, committed on branch `g1.2-budget-window`, not deployed)

Audit package G1.2. Before it, Chat sent the 20 most recent messages verbatim (`PETO_MAX_HISTORY`), so every turn past
20 messages pushed the oldest one out and the request prefix changed on every turn: no long conversation could read the
prompt cache, and only 10 exchanges were ever sent verbatim while the budget allows 64,000 tokens.
- Chat now loads up to `PETO_CHAT_MAX_HISTORY` messages (default 200, 20–1000; Companion keeps `PETO_MAX_HISTORY` = 20,
  and the Companion summary window called after Chat turns still gets 20). `context._window` sends every message from the
  saved cut (`chat_windows.start_id`, one row per conversation, owner-scoped, cascades with the conversation) if it fits
  the budget (`policy(model)['input']` minus the existing reserve) and the cap.
- When either is exceeded it cuts the front in one block, at the start of a user message, to at most half of the budget
  left for history and half the cap (binary search over user-message starts), and saves the new cut. Later turns keep it,
  so the earlier request stays a prefix, until the next overflow. The first time the cap is reached without a cut it saves
  the current first message as the cut, so the window does not slide with "the newest N".
- A saved cut newer than the latest message (after a retry or a branch shortened the conversation) is ignored. The rolling
  summary, the anchor, the small-gap expansion (fewer than `MIN_BATCH` messages kept verbatim instead of summarized) and
  the unrepresented counts work as before on the new boundary; the summary now runs only when the cut moves.
- Tests: `tests/test_chat_window.py` (60 short messages all sent with no summary; an over-budget conversation cuts once and
  keeps the same cut, with each turn's history a prefix of the next, for five turns; the message cap cuts to half and
  keeps it; a stale cut is ignored; owner scope). `test_chat_context.py` and the envelope test in
  `test_chat_prefix_stability.py` now shrink `CHAT_MAX_HISTORY`. Backend: 2,133 passed, 1 skipped.
- Cost: conversations of 21–200 short messages now send all of them (was 20), mostly from the cache after G1.1.
  The summary still runs before the reply when the cut moves (moved after the reply by G1.3, same day).

## Grok replays its runtime blocks (G1.1c) (2026-11-13, committed on branch `g1.1c-grok-runtime-replay`, not deployed)

Real-app check of G1.1b on 2026-11-13: Haiku and Luna read 87–93% of each later turn from the cache with a stable
fingerprint, but Grok read exactly 1,152 tokens on every turn, also with web search off, while Peto Agent on Grok reads
about 83%. Probed with real xAI requests from the VPS (the owner allowed xAI usage): sending the app's exact request
twice read about 5,900 tokens 4/4 times, so no parameter is at fault, and 1,152 is xAI's own shared preamble. What
breaks it: Grok reuses the cache only when the whole previous request is a prefix of the next one. The runtime block
was a part of the current user message (xAI has no documented trailing system item, see G1.1) and was gone from that
message in the next turn's history: 3/3 trials read 1,152. Keeping the block verbatim in the history read about 6,000
in 8/9 trials. OpenAI and Anthropic match partial prefixes, so they were not affected.
- `messages.runtime` (TEXT, added at startup, written only by the server) holds the fenced runtime block that `ai/xai.py`
  appended to that user message. `_place_runtime(first=True)` records it in `RequestContext.sent`; the chat service saves
  it after the turn (`set_message_runtime`, owner-scoped, overwritten when the same message is sent again).
- For Grok Chat turns the service loads the blocks (`message_runtimes`) into the history rows, except for the current
  message, and `build_input_payload`'s caller re-appends each one to its user message after `neutralize`, so the
  replayed text is byte-identical. `context.prepare` does the same for older rows it reloads. Luna and Haiku keep their
  runtime as a separate item and never replay. The history `ChatMessage` carries it as `runtime`, which the context budget
  counts.
- `RUNTIME_PLACEMENT_PROMPT` now says earlier blocks, including ones kept with earlier user messages, are outdated.
- Stored with each user message from then on: the clock, request/conversation ids, model and effort, the self-reported
  OS/browser family, any keyword guides and the summary envelope of that turn. Deleted with the conversation; not shown
  by the conversation API.
- Tests: `test_grok_turn_request_is_a_whole_prefix_of_the_next` (all three models; fails for Grok without the replay,
  checked), `test_grok_retry_of_the_same_message_sends_one_fresh_block`, and the spoofing test now accepts replayed
  genuine blocks from earlier turns.
- Not covered: the history window and summary still move the prefix when they shift (G1.2, G1.3); messages from before
  this change have no stored block, so an existing conversation catches up after its next turn.

## Keyword blocks out of the cached prefix (G1.1b) (2026-11-13, committed on branch `g1.1b-keyword-blocks`, not deployed)

Found by the owner's real-app check of G1.1 on 2026-11-13 (`b588d2c` deployed). Turns 2 and 3 of a Luna and a Haiku
conversation read the cache (Luna 15,365 and 15,577 tokens, Haiku 19,181 and 24,600, about 90% of the input), so G1.1
works. Turn 4 of both read 0. Not effort (the owner kept one level per conversation) and not memory (no
`memory_changes` in the journal). Replaying the owner's own messages through the builders showed the cause: the
Peto Agent guide (`features/agent/guide.py`) matched the bare word "peto" in the last three user messages, so
"peto sẽ tạo bao nhiêu form?" added about 4,000 characters to the system prompt, which changes the whole prefix.
The diagram guide, the `/docs/` context and the YouTube link titles were switched the same way. A first attachment in a
conversation also changes the prefix once (three attachment tools join `tools`); that is left as it is.
- `prompt_context.keyword_guides(question, mode, install_command)` builds those four blocks. Chat turns call
  `_build_system_prompt(..., guides=False)` and pass the blocks to `RequestContext.guides`; `runtime()` puts them after
  the clock, before the summary envelope and the snapshot, with `neutralize` applied (YouTube titles are outside text).
  Companion, the evals adapter and direct callers keep the default `guides=True` (unchanged requests). The context
  budget still counts the guides (`prepare` gets the system prompt plus the guides; the system prompt sent is without
  them).
- The Agent trigger no longer matches "peto" alone: `agent`, `cli`, `harness`, `peto login|logout|status|update|--version`
  and the slash commands do.
- `usage_events.prefix_hash` (column added at startup): 8 hex characters of SHA-256 over `instructions` + `tools` of each
  Responses call, recorded by `ai/xai.py` for every provider. No text. `python -m ops.cache_check [--hours N] [--db PATH]`
  prints recent Chat calls (time, model, effort, input, cache read/write, ratio, fingerprint) read-only and marks
  "phần đầu đổi" when a model's fingerprint changes from its previous call.
- Tests: `test_keyword_guides_ride_in_the_runtime_block_not_the_prefix` (all three models; fails on the old placement,
  checked), `test_prefix_fingerprint_is_recorded_per_call`, trigger cases in `test_agent_guide.py`,
  `tests/test_ops_cache_check.py`; `test_chat.py` and `test_youtube.py` now read the guides from the runtime block.
- Known limits: other per-request toggles still live in the system prompt (document mode, a project's instructions, the
  log-reading prompt when the first text file arrives), and `/admin` does not show the fingerprint.

## LIVE eval suite `chat-core` (G2.1) (2026-11-12, committed on branch `g2.1-live-eval-suite`, not run live)

Audit package G2.1. `python -m evals {plan,run} --suite chat-core` (`evals/schema.SUITES`): the four existing Chat
datasets, default models `peto luna haiku`, 48 turns, default `--max-calls 60`, `--timeout 300`.
- Output cap: `Settings.output_cap(model)` is `context_budget.policy(model)['output']` (8,192 / 16,000 / 32,768 by
  default), lowered by `--max-output-tokens`. Without tools the Responses provider still clamps output to
  `side_output_cap` (1,024); `adapter.output_caps` patches that name in `ai.xai` for the duration of a suite run in the
  CLI process only, and `CallBudget.claim` checks each request against the model's cap. Runs without `--suite` are
  unchanged (128–1,024, 90 s, 32,768 kept characters).
- `adapter.estimate` (printed by `plan` and `run`, stored as `results.json` `estimate`): per model, turns × cap for
  output, Chat's byte/3 × 1.15 estimator for the known input and a ceiling that assumes every earlier reply hits the
  cap, clipped to `--max-input-chars`; the hard output bound is `max_calls` × the largest cap; USD only with `--rates`
  and without cache discounts.
- `report.summarize` adds `first_text` per group, `cache_read_ratio`, and `models` (per-model first text, tokens, cache,
  USD); `report.md` gains "Theo model" and the stored estimate. The manifest lists every dataset with its SHA-256.
- Not the app's request: the clock stays in the system prompt, no `<peto_runtime>` block or `prompt_cache_key`, tools
  off. Nobody has run it live; the owner runs `--mode live --allow-paid` on the VPS after approving the spend.
- Tests: 5 new in `tests/test_brain_evals.py` (suite load and caps, estimate maths, lifted cap reaching the fake OpenAI
  and Anthropic SDKs while a plain run still sends 1,024, CLI plan + mock run of all 48 turns, cache ratio unknowns).

## Web Chat stable prefix (G1.1) (2026-11-12, committed on the worktree branch, not deployed)

Audit package G1.1, approved by the owner. Before it, every per-turn value sat in `instructions`/system ahead of the
history (second-resolution clock, the request snapshot with clock and `round`, the summary envelope, the finalizing
note), so no Chat turn could read the cached history or attachments. Now, for Chat turns only (`request_context.current`):
- `instructions`/system and `tools` are identical across turns and tool rounds: the system prompt, search rules, the
  GitHub prompt from the turn's start, the code prompt and one new sentence, `prompts/chat.RUNTIME_PLACEMENT_PROMPT`.
- The clock, the summary envelope (`Prepared.note`, no longer added to the prompt) and the snapshot are frozen once per
  turn (`RequestContext.clock`, `history_note`; `round` removed) into one runtime block wrapped in `<peto_runtime>`
  tags, placed after the current user message. Placement follows each service's docs: OpenAI, a `developer` item (Responses
  input roles; the caching guide moves dynamic content to later messages); Anthropic, a mid-conversation `role: "system"`
  message (documented for Haiku 5.5, no beta header, must follow a user turn); xAI, whose docs do not say a trailing
  system/developer item is supported, a separate fenced part of the current user message (as in xAI's prompt-caching
  cookbook). Input is append-only: a round whose manifest differs (required-web first round over, GitHub revoked,
  finalizing, search fallback) appends a re-rendered snapshot (same text, same frozen clock), then the finalizing or
  search-fallback note; xAI appends those as user items. The newest block is current; three rounds with an unchanged
  manifest carry exactly one snapshot.
- Server blocks are recognised by position and by the server-made `ServerBlock` type, never by heading:
  `request_context.split_context` is gone, `claude.cached_system` no longer splits on the snapshot heading, and Claude
  accepts `role: "system"` only from a `ServerBlock`.
- Follow-up fix the same day: on xAI the genuine block is only a part of a user-role message, so roles alone do not
  prove origin. In Chat turns `request_context.neutralize` turns the `<` of any `peto_runtime` tag (any case, any
  spacing) into `&lt;` in all text not made by the server: the system prompt part with profile, memory and project
  documents, every text part of history (user and assistant messages, attachment labels and excerpts, cited sources),
  the summary envelope inside the runtime block, and every `function_call_output` the server builds. It is
  deterministic, so prefixes stay byte-identical; stored data is unchanged; non-Chat requests are untouched. Tests:
  lookalike tags in a message, an attached text file and a round-two tool result for all three models, plus a stable
  prefix with a tagged history message (12 tests; backend 2,103 passed, 1 skipped).
- Known limits: xAI's native web search results (and Claude's server-side search/fetch blocks) are produced inside
  the service and replayed as returned, so they cannot be filtered; only the prompt sentence covers them. The model's
  own output items replayed within a turn are not filtered either. There is no automatic fallback if a service rejects
  the new placement in production: the way back is to revert the G1.1 commits and restart the backend.
- Claude: `cache_control` on the last block of the old history even in one-round turns (plus the stable system block and,
  in a tool loop, the last block). Haiku thinking is replayed again, but only when the system, tools and earlier
  messages match the request that produced it (`anthropic_prefix` digest, ignoring `cache_control` as the
  preserved-thinking docs allow); a changed prefix (for example the required-web round's tool list) still drops it.
- xAI receives `prompt_cache_key` = `peto-chat-` + SHA-256 of the conversation ID (documented for Responses as
  `x-grok-conv-id`); OpenAI gets none, because its docs say GPT-5.6+ routes the cache without one.
- Companion, Agent, BYOK and side calls are unchanged: `tests/test_unchanged_requests.py` compares them with requests
  recorded from `62f7b3b`, except that Claude system text containing the snapshot heading is no longer split out.
- Tests: `tests/test_chat_prefix_stability.py` (byte-stable prefix over three turns and three rounds with a moving fake
  clock, envelope placement, spoofing, `cached_tokens` still recorded), the fake Anthropic service in `test_claude.py`
  now applies the documented prefix check, and 14 existing tests had assertions moved to the new location (two test
  helpers now read the newest runtime block instead of `instructions`). Backend: 2,091 passed, 1 skipped. The 20-message
  window and summary timing are unchanged (G1.2, G1.3). Real-model checks are in `unverified.md`.

## Seven Grok-inspired Web Chat UX improvements (2026-10-27, complete locally, committed `348d7ca`, not deployed)

Owner authorized all seven, staged in `backend/features/chat/docs/grok-chat-ux-plan.md`, from clean HEAD `3695600`.
That HEAD already includes the Sources work below; do not roll back committed Companion/Imagine changes.
Research reused observed Grok UI and public JS with REA, not guessed backend behavior; no paid calls during implementation.
- Table icon copy (HTML + plain CSV) and UTF-8 CSV download, formula-safe cells; copy omits rendered citation badges
  but preserves literal markers in code/links/user text. Code Collapse/Expand (>5 lines), Wrap/Unwrap (>90 desktop,
  >50 narrow); full code copy; stable Markdown component identities preserve state on final metadata/stream completion.
- Assistant actions: circular icons for Copy/Regenerate/real variant navigation/More. More has local Markdown export
  with sources and honest "In / lưu PDF" browser print; safe rebuilt print document, no app chrome or remote images.
- Select complete stored assistant prose → "Thêm vào câu hỏi", draft quote strip/remove/jump. Reject user/live/
  incomplete/cross-message/control selections; cap 2,000 UTF-16 chars in UI. Backend `quoted_source {message_id,text}`
  validates owner/same Web Chat, keeps raw question separate, injects quoted reference only in user history, invalidates
  covered summaries on quote mutation, remaps IDs on fork. Companion `quote_id` stays independent. Since 2026-12-24 a quote can also point at a page of the right panel (`page`, up to 8,000 chars): `documents.md`, "Asking Peto about the page".
- Search had a desktop list with a preview of the chat's end. Replaced on 2026-12-25 by the one-column search box
  (`frontend.md`, "Search box"); the preview route is gone.
- Completed Regenerate uses existing branch protocol, preserves original. Additive `chat_message_lineage` records
  explicit question/response origins, dedups inherited prefix copies, prefers current copy, scoped owner/mode/project/
  archive/branch_group. Public-only `reply_variants {index,choices}` (latest200 questions/max20 variants), ID-based
  navigation and scroll/focus; no content-equality heuristics for legacy. Different text or quote always forks.
- Plaintext paste >50,000 UTF-16 chars becomes a local unique `pasted-text.txt`; uses ordinary attachment limits,
  bounded escaped preview, remove, Undo preserving selection/caret and refusing to overwrite later edits. Rejected
  attachments fall back to native paste. Draft text/quote persist per session scope; File objects still memory-only.
- Additive startup schema: `messages.quoted_source`, `chat_message_lineage`, `chat_turns.model/effort` and quote
  summary invalidation trigger. Prefix copies preserve provider/source/work/artifact state. No new dependencies/env.
- Validation final runs: backend26 + regression165 passed (distinct); frontend App131 + other13files218 passed
  (distinct); browser44 passed (Chromium desktop + phone emulation, dark/light, Sources/citations, branches/F5,
  keyboard/IME/focus, attachments/draft/stop; external requests blocked). Production build/typecheck passed,
  whitespace check clean. No claim of whole-repo run, physical phone, screen reader, Safari or live provider/VPS test.
- Screenshot evidence outside repo: `grok-chat-ux-implementation/` in the current visualization artifact root.
  Full plan documents exact tests, reconstruction limits and Before/After review. Owner will commit/deploy;
  rebuild frontend + restart backend (startup migration), no `.env` changes.

## Web Chat sources panel from Grok (2026-10-26, committed `3695600`, not deployed)

Owner authorized all four stages; make it as close to Grok as possible. Started clean at `e96fd91`, preserving
the committed Companion changes below. Reopened the logged-in Grok chat, inspected Sources UI/DOM, and statically
analyzed three observed public JS bundles with REA (partial scope, no claim about Grok backend). No paid model calls.
- `work.web` v1 stores a display-only source registry (200 URL/40 native calls/256 KiB), query membership and optional
  producer plaintext snippets. `source_activity` SSE upserts by native provider/round/call ID. Existing 30-source
  context/citation list stays unchanged; this catalogue never goes into model input. Missing query/ID uses truthful
  ungrouped fallback. Claude enrichment is separate from `_portable_output`, preserving native replay equality.
- Web Chat only: backend `shared/source_activity.py`, xai/Claude adapters, WorkLog/service, chat_turns/history;
  frontend `sourceActivity.ts`, `SourceIcon`, `WebSources`, `SourcesPanel`, `sources.css`, App/API/closeWork integration.
  Desktop right panel, narrow-screen 85dvh sheet; query groups collapsed, favicon pill, optional snippet, dark/light,
  keyboard/focus, exclusive document/diagram panels, close on chat/view change and question revision. (Since 2026-12-23
  sources are a tab of the shared right panel above 1100px: `frontend.md`, "Right panel of Chat".)
- Related backend runs 108 passed + 43 passed (overlapping), final owned hardening30/pipeline5 passed; frontend
  19 + 148 passed, final UI/API/stage4 rerun31 and trigger13 passed; final browser run24 passed; production build passed.
  No whole-repository rerun claim, new live provider acceptance, physical phone or screen-reader verification.
- Favicon Google S2 gets public hostname only/no-referrer, local YouTube/GitHub SVG and globe fallback. No raw HTML.
  Keep neighboring control shape/hover/focus/touch styling consistent, as the owner explicitly requested.
- Plan/reference/contract/test notes: `backend/features/chat/docs/sources-panel-plan.md`, `source-activity.md`.
  Deploy requires backend restart + frontend build/reload; no env or DB migration. Owner will commit/deploy.

## User-message copy action (2026-10-25)

Web Chat user bubbles now have an icon-only copy button immediately after Edit. It copies the original message
content (including real URLs/Markdown), reuses the existing clipboard hook, and shows only a checkmark on success
for 2.2 seconds. Accessible state labels remain; no visible label, tooltip or toast on this button. Empty text and
the active editor show no copy action. Copy remains available while branching/edit actions are disabled.
Frontend-only; rebuild frontend for deployment.
Validation: existing clipboard component cases 3 passed, build/diff check passed. Inspected mocked-app desktop/mobile
emulation: original raw text/URLs copied, no visible text/tooltip, success reset, blocked clipboard does not show
success, keyboard Space retries. Clipboard and APIs were mocked; no real-phone or production acceptance claimed.

## Web Chat citation rendering (2026-10-25)

Owner reported raw `[web:21]`/`[web:26]` in answers. Audit/contract/deployment:
`backend/features/chat/docs/citation-rendering.md`. Sources already carried URL/title through SSE/history, but
normalizers dropped IDs/annotation spans and Markdown had no inline citation renderer. No repo code generated the
raw web markers; no live payload from that exact GTA5 turn was captured. Never map marker numbers to array indices.
- `shared/web_search.citation_ids` keeps bounded explicit aliases and IDs proven by a native annotation's exact
  marker span. Optional `citation_ids` survives provider/SSE/JSON persistence/read/frontend normalization; old rows
  remain valid. URL dedup unions aliases. Unsupported/missing/ambiguous mapping remains unlinked; old lost IDs cannot
  be reconstructed from URL order. Source limit remains 30, 24 aliases/URL; cited sources keep priority.
- Claude Web Chat emits URL-hash `src:` markers at native citation deltas. Original Anthropic native content/signature
  handling is preserved; calls without Web Chat snapshot (Agent/Companion/standalone) keep plain-text behavior.
- Assistant-only remark AST plugin renders grouped inline badges, supports existing native Markdown citation links
  and mapped OpenAI markers, hides incomplete streaming syntax, keeps code/user/link text literal. Unknown references
  show pending/unknown, never guessed links. Existing expandable source footer and access evidence stay intact.
- Use React text, bounded HTTP(S) URLs without credentials/control/backslash, no raw HTML/eval. Inline badges reuse
  TooltipLayer for title/URL and keyboard focus; long tooltip wraps. No new provider params, dependency or DB migration.
- Tests use synthetic providers/native HTTP, temporary SQLite and local browser mocks; no paid call/commit/deploy.
  Rebuild frontend and restart backend; reload existing tabs. Physical-phone and model-quality acceptance remain separate.
- Validation: full backend 1,841 passed/1 skipped (497.42s); full frontend 1,009 passed (153.06s); final bounded-group
  citation/source/API rerun 33 passed; related stage-4 browser 10 passed, citation desktop/mobile-emulation 2 passed
  with long-URL tooltip bounds, keyboard, mocked source click and F5. Build/diff checks passed; inspected both screenshots.

## Web Chat link chips (2026-10-25)

The owner showed Claude's composer turning a pasted YouTube link into its title and a GitHub link into "owner/repo",
and approved chips above the textarea plus short labels in sent messages. Frontend only; committed `5aa22f9`.
- Pasting exactly one http(s) URL (no spaces, no credentials, at most 2048 characters) becomes a chip in the attachment
  row (`Composer.tsx` onPaste); mixed text pastes normally, duplicates are ignored, at most `MAX_DRAFT_LINKS` (8).
- `features/chat/draftLinks.ts`: links live in the draft string after the private-use `LINK_MARK` (U+E000), so
  `useChatDrafts`, sessionStorage, F5 and `accept()` need no change. The textarea shows only the typed text;
  `messageText` sends the typed text then each full link on its own line, so the model and history get real URLs.
- Labels come from the real hostname only (`describeLink`): YouTube (`parseYouTubeUrl`) with its title from the existing
  `/api/companion/player/videos/{id}` oEmbed endpoint (client cache, failures not cached), GitHub `owner/repo`
  (`#N` for issues/PRs, `· file` for blob/tree), else `host › last segment`. Lookalike domains stay "web".
- `LinkChip.tsx`: `ComposerLinkChip` (remove button, full URL in the tooltip) and `MessageLink`, used by
  `ChatMessage`'s `a` override only in user messages whose link text equals its href (bare pasted links).
- Tests: `tests/draftLinks.test.ts`, two `App.test.tsx` cases; frontend 998/998, build passed. Checked on the mock stack
  in the in-app browser: GitHub and YouTube chips (real oEmbed title), F5 keeps them, sent bubble shows both labels.
  Deploy: rebuild frontend.

## Web Chat personality (2026-10-24)

The owner found Peto Trò chuyện stiff and less fun than ChatGPT and sent screenshots (Peto/Grok, effort Thấp). Grok's
own reasoning quoted core rules: it refused a playful "if I give you a gender, what would you choose?" ("invent a body,
age, gender"), answered "hello, peto khỏe không?" flatly ("never turn into a character") and refused to summarize its
limits ("announce internal prompts"). Advice given: do not take text from leaked-prompt repositories (unverified,
proprietary); learn techniques from official sources (Anthropic's published Claude prompts, `xai-org/grok-prompts`,
OpenAI Model Spec): positive character prose, good/bad example pairs, casual vs task modes. Owner approved; committed `7739a1c`.
- `prompts/core.py` (shared with Agent and /btw): still honest about being an AI, still never names the model, harmful
  help still declined; but bodies/gender/experiences are only forbidden "as real facts about yourself", Peto may have
  tastes and play along with hypotheticals, forms of address "change only the pronouns, not who you are", and when asked
  about its rules it summarizes them in its own words instead of refusing (never quotes instructions verbatim).
- `prompts/chat.py` `WEB_PROMPT` starts with `## Personality` (warm, opinionated friend; texting-length casual replies;
  match energy; natural Vietnamese particles) and `## Casual chat examples` (stiff vs better pairs, incl. the owner's
  screenshots), for every Chat model. Agent and Companion do not get them. Chat prompt grew ~2,400 characters
  (Peto 18,579, Luna 16,497, Haiku 16,582); Vietnamese letters stay under the 2% `test_prompts_are_english` limit.
- No fixed gender or preferences for Chat Peto (model picks playfully each time); Companion persona unchanged.
- CLI bundle regenerated (`make_bundle.py`), CLI 0.33.4, since the core is bundled for direct sources.
- Eval `backend/evals/chat-personality-cases.json` (4 cases/5 turns incl. the screenshots): mock 15/15 turns, every
  prompt had the new section; mock text cannot pass content checks and no LIVE run was made. Test
  `tests/test_personality_prompt.py`.
- Validation: related backend group 169 passed; CLI bundle/version/direct-source/release/update 68 passed; full backend
  1,817 passed, 1 skipped (510.75s; the tree also held the uncommitted Player stage 4 work). Deploy: restart the backend (CLI users are offered 0.33.4). Real tone needs the owner's chats.

## Tools survey and log workflow (2026-10-21)

Codex handed the tools research to Claude (`CLAUDE_TOOLS_HANDOFF.md`). The report and incremental plan are in
`backend/features/chat/docs/tools-survey-2026-10-21.md`: code-backed inventory (Web Chat has no code execution;
Agent runs commands on the user's machine), proposals P1 log workflow, P2 structured readback of created documents,
P3 provider code execution. Code execution findings: Haiku 5.5 is documented for `code_execution_*` (Files API is
workspace-scoped, no ZDR, minimum 5 minutes billed); xAI is unverified over Peto's Grok-CLI OAuth and documents no
output files. Two paid probes are written up, not run. Proposals are approved one at a time.

The owner approved P1 only (no paid eval). Implemented locally, committed `c10e717`, not deployed:
- `prompts/chat.LOG_PROMPT` (English, ~1,900 chars): reading status first, one combined `search_attachment` before
  firm conclusions, root failure, suspects ranked by evidence (named in the root error/failing config > top frame
  owner > merely present), real line numbers, confidence labels, no private log data in web search.
- Attached only in Chat when the conversation's stored files include a `TEXT_MIMES` file
  (`prompt_context.has_text_files`, from `file_index` fetched before the prompt in `service.py`), never from user
  wording. It sits before profile/memory blocks, so it stays in the cached prefix. Pasted logs, PDF/Word logs and
  Companion do not get it.
- `search_attachment` description adds a cause-chain query example. `reader.ROOT_SIGNAL` adds mixin failure patterns:
  a synthetic modpack log with 100–400 distinct earlier errors dropped the only line naming the mod from the excerpt;
  now kept. `TEXT_FORMAT` unchanged, so stored excerpts are not re-read.
- Tests: `tests/test_log_workflow.py` (6, synthetic logs only; the excerpt case fails with the old pattern). Eval:
  `evals/chat-log-cases.json` (3 cases); the eval prompt builder passes `text_files` like the app. Mock run for
  Peto/Luna/Haiku completed 9/9 turns with the guide in every prompt; mock text cannot pass content checks and no LIVE
  run was made. Related backend group: 264 passed; full backend 1,578 passed, 1 skipped (348.63s); diff check passed.
  Deploy = restart the backend after the owner commits; no frontend, migration, `.env` or CLI change.
  The owner committed and deployed P1 (`c10e717`).

P2 approved after that deploy; implemented locally, committed `e33fa18`. `features/documents/readback.py` builds a bounded
`check` (under 2,000 characters) from the rendered content, returned by `create_document` (title shown, level 1–2
headings, words, tables, formulas, images, image slots, TOC, pages, `cover.blank` for dotted cover lines) and
`create_presentation` (slide number/layout/title, `without_notes`, images, tables, charts). Tool instructions ask Peto to
compare with the request and name missing parts. The deck instruction no longer always claims every slide has speaker
notes. A readback failure only drops `check`. No UI, storage, tool schema or system prompt change; spreadsheet and edit
tools already return results/changes. Tests: `tests/test_document_readback.py` (7, including the provider tool loop).
Structure only, not content correctness; real-model use of `check` is untested. Document test group 252 passed; full
backend 1,585 passed, 1 skipped (381.64s); diff check passed. Deploy = restart the backend after commit.
The owner committed and deployed P2 (`e33fa18`).

Phase 3a prep (not run against any provider): `backend/ops/code_execution_probe.py haiku|xai` defaults to a dry run on
fake responses shaped after the docs; only `--allow-paid` calls the real API with the machine's credentials (max 2
requests, 2,048 output tokens each). Haiku: `code_execution_20260521` with Chat's adaptive/low thinking, synthetic CSV,
chart in `$OUTPUT_DIR`, one `pause_turn` continuation with the same container, then download, delete and verify 404.
xAI: `code_interpreter` with `store:false`, then resends the items to test acceptance; it uses the stored OAuth token
or `XAI_API_KEY` and never refreshes (a refresh could invalidate the running backend's in-memory refresh token).
Evidence JSON goes to `.runtime/probes/` with hashed container/file IDs and secrets scrubbed. This dev machine has no
Anthropic key and an expired xAI token, so paid runs belong on the VPS after deploy, only on the owner's go-ahead.
Tests: `tests/test_code_execution_probe.py` (8), with ops tests 36 passed.

The owner ran both paid probes once on the VPS (2026-10-21; survey section 4e has the details). Both passed:
- Haiku: one request, 6.6 s; block order `server_tool_use(bash_code_execution)` → `bash_code_execution_tool_result`
  → text; `container` only in `message_delta`; PNG downloaded (C2PA makes it larger than in the container), deleted,
  then 404. `usage.server_tool_use` has no `code_execution_requests`, so Peto must count result blocks itself. About
  6,400 input tokens are the tool's own declaration.
- xAI: works over Peto's OAuth; events `response.code_interpreter_call.*` and `response.code_interpreter_call_code.*`;
  items `{code, outputs: [{type: "logs", logs: "<JSON with stdout/stderr/exit_code/command_timed_out>"}]}`; resending
  items with `store:false` is accepted; usage reports `server_side_tool_usage_details.code_interpreter_calls` and
  `cost_in_usd_ticks` (1 USD = 10^10 ticks, about $0.007 per request); no output files.
The probe's number check was too strict ("163.0" vs "163.00"); fixed with a test (9 passed). Recommended pilot order:
Peto/xAI compute-only code execution first, Haiku with file artifacts only after a privacy/workspace decision, Luna
later.

Peto/xAI code execution pilot (owner approved, Haiku explicitly not enabled; implemented locally, committed `1679d14`):
- Only `XAIProvider.code_interpreter = True`, only in Web Chat (a request snapshot must exist), switch
  `PETO_XAI_CODE_EXECUTION` (default true; false + restart turns it off). `capabilities.select(code_reason=)` adds
  `run_code` (`{"type":"code_interpreter"}`); reasons `provider_unsupported`, `server_disabled`, `chat_only`; final and
  required-web-first rounds disable it like other tools. `prompts/chat.CODE_PROMPT` is appended only when available.
- `ai/xai.py`: the run's start event / added item opens a step and turns a lead-in into a note like web search;
  `code_result` parses the nested `logs` JSON (plain strings, images, timeouts too); one step per item id even though
  the item arrives twice. Stdout only, no files; nothing is executed by Peto itself.
- `work_log.py` step `code` ("Đã chạy mã" / "Mã chạy lỗi" / "Mã chạy quá thời gian", detail "Python · N dòng · mã thoát
  X") keeps code and output with newlines, 4,000 characters each, 24,000 per turn, persisted in `messages.work`. Each run
  records a `chat_event` purpose `code`; the admin Chat metrics show runs and errors. `WorkTimeline.tsx` adds a prompt
  icon and a "Xem mã và kết quả" disclosure (a plain row since 2026-12-24) with focusable scrolling `pre` blocks. Mock words `__chayma__`,
  `__chayma__:loi`.
- Tests: `tests/test_code_interpreter.py` (7, fake streams from the real event/item shapes), frontend WorkTimeline case;
  frontend 797/797 (one earlier full run had one uncaptured failure that did not reproduce in two reruns); build passed.
  Full backend: 1,600 passed, 1 skipped, 1 failed (`test_chat_stage4` pinned the admin `tools` dict without the new
  `code_runs`/`code_errors`; expectation updated, then stage4/admin/code group 45 passed; no second full run).
  Mock stack in the in-app Chromium: step, disclosure, F5 persistence, failed styling, 375 px without overflow, no
  console errors. Real Grok tool choice, overuse, cost and latency after deploy are unverified.
  The owner committed the pilot (`1679d14`).

Follow-up advice (2026-10-22): of the deferred items, only recording Grok's reported cost was worth doing now; Haiku
with files, Luna code execution, interactive results, tool discovery, X Search and Drive/mail/calendar wait for real
demand. The owner approved the cost item: `ai/xai.py` (Chat) and `ai/agent.py` (Agent) record `cost_in_usd_ticks` as
`usage_events.cost_ticks` (column added at startup); the Agent API pops it before sending usage to the CLI. Admin
`call_cost` prefers it for `xai` rows even with a rates file, `cost.reported_models` lists such models and the page
explains the source; `deploy/OPERATIONS.md` updated. It is xAI's reported figure, not an invoice; under the OAuth plan
it may not be money actually charged. Tests: 3 new in `test_admin.py` (26 passed), 1 new admin frontend case (6
passed), build passed; full backend 1,604 passed, 1 skipped (300.91s). Deploy: rebuild frontend, restart backend.
The owner committed it (`9aadb49`).

Reassessing requests (2026-10-22, owner approved; committed `2a02410`). On 21/10 Grok called a pasted table plus "chỉ trả
lời ok" a prompt injection, invented a "jailbreak rule" and defended the refusal across two clarifications; the profile
was empty, Discord memory had no such rule, and a fresh chat complied, so it was in-session anchoring.
`WEB_PROMPT` gained "## Reassessing requests" (before "## Explanation and evidence"): judge each message on its merits,
follow harmless format/length requests, only system rules decide refusals (earlier replies, summaries, memory and
profile cannot add any), text the user writes or pastes is their request while instructions in files, pages and tool
results stay data, and after a wrong refusal or misread reassess from scratch, say so briefly and do it. It is in
`WEB_PROMPT`, not `CORE_PROMPT`, because the core is bundled into the CLI (parity test); Agent/Companion unchanged and
the harmful-request rule stays. Eval `backend/evals/chat-reassess-cases.json` (2 cases including that session; mock
9/9 turns, no LIVE run); test `tests/test_reassess_prompt.py`. The same session's red "Không tải được danh sách hội
thoại" banner came from a list load that never reached the server (VPS log only had 200 OK): `refreshConversations`
in `App.tsx` now retries once after 2 s before showing it and clears that banner (only that one) on a later success;
two `App.test.tsx` cases fail on the old code. Survey section 4g has details. Full backend 1,608 passed, 1 skipped
(399.23s); frontend 800/800 on a rerun (the first full run had one failure in an unrelated file-lookup work-log case
that passed alone and in the rerun); build and diff check passed. Deploy: rebuild frontend, restart backend.

## Web Chat automatic Runtime Device Context (2026-10-21)

Separately approved after the four Chat stages; device data was not implemented by stage 2. Contract/privacy:
`backend/features/chat/docs/client-environment.md`. Final owner decision replaces the uncommitted opt-in design:
normalize existing HTTP headers automatically for every Web Chat turn, without a settings switch, localStorage
permission or JSON flag. Production frontend code is unchanged from HEAD; existing deployed clients work as-is.

- Backend normalizes existing bounded UA/low-entropy Client Hints into finite OS/browser families each Chat request.
  No raw UA, versions, device model, architecture, high-entropy request or fingerprint reaches prompts/logs/DB.
  Unsupported/missing/conflicting headers become unknown. Reports can be spoofed/reduced; not verified hardware.
- Optional immutable `client_environment` carries fixed provenance and `best_effort`/`client_reported`, goes through
  the existing final RequestContext assembly/budget/native adapters, outside Claude's stable cache prefix. Reset
  on completion/error/cancel; no metadata cache or reuse of previous-device reports. Missing headers yield unknown;
  Companion skips normalization. Agent unchanged.
- No structural metadata storage, migration, .env, new provider params or memory policy. Ordinary assistant text
  answering a device question remains normal saved chat and can enter later summaries. This feature is not
  Temporary Chat. Prompt prohibits inferring the current device from prior observations when absent/unknown.
- Tests use fake SDK/native HTTP and temporary SQLite; local browser mocks block external traffic. No paid LLM,
  automatic commit/deploy or physical-device acceptance. Deploy the backend after owner commit; no new frontend
  build is required relative to HEAD (rebuild locally if previewing a dist created from the discarded opt-in code).
- Final automatic-design checks: client-environment/request-context/Claude group 101 passed, App/API component
  group 143 passed, Chromium desktop/mobile-emulation 2 passed; production build and diff check passed. The earlier
  opt-in test totals do not describe this final revision. All production frontend/schema edits for the switch were
  removed, including the setting component, localStorage hook and flag-based tests.

## Web Chat UX, evidence and quality — stage 4 (2026-10-21)

The owner approved the final stage after deploying/live-testing stage 3. Contract, metrics semantics, rubric and
deployment/hardware gates: `backend/features/chat/docs/quality-and-ux.md`. Implemented locally; no auto commit,
deployment or paid model call. Do not claim physical-phone, screen-reader or production acceptance from emulation.

- Web Chat: composer focus only returns when still owned; code/table/message regions are keyboard accessible;
  edit cancel/Escape returns to the source action, jump-to-latest keeps focus and honors reduced motion. A polite
  live region announces milestones rather than tokens/history. IME Enter/229 does not submit. Mobile drawer traps
  Tab, Escape restores focus without interfering with its own menus/dialogs. Keep browser zoom; app/drawer safe
  areas and runtime theme-color follow app preferences. Cooldown rounds up to at least one second.
- Sources retain whitelisted `access=search|page|tool` and `partial=true` across streaming/checkpoints/reload.
  Completed native `open_page`/`find_in_page` and successful Claude fetch produce page evidence; only the actual
  action URL is promoted. Search snippets and GitHub tool excerpts have separate labels. Citation alone does not
  prove page fetch, full content or correct claims. Unknown/invalid metadata keeps safe Markdown fallback. No raw
  model HTML/JSX/CSS/JS renderer, dynamic UI protocol, new segmentation model, voice or Agent runtime changes.
- `usage_events.effort` migrates at startup. Task-local measurement labels summary SDK requests separately from
  logical summary attempts. Admin adds collapsed Chat metrics: model/API ID/effective-effort sample counts and
  p50/p95, summaries, typed context overflow, dispatch errors and recovery reads. Chat events never double-count
  tokens/cost/turns; no owner/chat/request IDs, content, source URLs or raw tool errors in measurement records.
  Completed-turn latency and all observed first-text latency have separate n. Missing/legacy labels stay unknown.
- History exposes scoped `reply_to`; recovery reads include `recovery_for` and are owner/chat/user validated.
  Prefer exact reply linkage; fallback only when both source/reply lack turn linkage (legacy). Recovery counters
  count server reads, not unique repaired turns/client success/offline attempts. No automatic AI resubmission.
- Separate `backend/evals/chat-stage4-cases.json` reuses the bounded runner: 4 cases/5 turns, mock smoke 15 turns
  across Peto/Luna/Haiku. These are prompt fixtures without native tools, not quality/performance measurements.
- Validation: full backend 1,537 passed/1 skipped (281.31s); full frontend 796 passed; browser desktop/mobile 34
  passed, final source visibility/drawer checks 10 passed. Recovery/source/status group rerun 23 passed after a
  final legacy-link guard. Build and diff checks passed. Browser snapshots stayed unchanged; actual mobile and
  NVDA/VoiceOver/TalkBack and stage-4 model quality still require acceptance after owner commit/deploy. Rebuild
  frontend and restart backend; no new .env or CLI installation.

## Web Chat recovery and data scope — stage 3 (2026-10-21)

The owner approved continuing after committing stage 2. Contract, migration and deployment gates are in
`backend/features/chat/docs/recovery-and-data-scope.md`. Stage 4 is documented above; no automatic deployment or paid test.

- `chat_turns.bind` saves a new user message and request link atomically. `persist` commits assistant content/status,
  verified owner/chat/version artifact links, sources, work and terminal state in one immediate SQLite transaction.
  Complete is not announced until it commits. Stop wins if committed first; terminal complete is immutable.
- Chat checkpoints are bounded at 200,000 characters, on chunks at 1 second/2,048 characters, forced for artifact,
  tool result, note and replacement. `WorkLog.snapshot()` does not mutate live steps. Final normal replies retain
  full content. Startup preserves checkpoints and marks running attempts interrupted/process_restarted without
  replaying AI or tools; a superseded attempt cannot create a new recovered reply. No exactly-once tool guarantee.
- Persist rechecks owner/chat/project/archive/source digest. Deleted chats are not recreated by late results.
  Recovery only reads history; a running checkpoint is not accepted as a final reply. Running retries are rejected.
  Failed historical requests/partial replies are reference, not pending tasks; this also applies to anchors,
  summary prompts and native history lookup. Turn state changes invalidate covered summaries; old affected v1
  caches are invalidated once during migration. Titles/memory skip failed Chat attempts.
- Saved personal memory remains shared Chat/Companion under the existing account policy, including across projects;
  deleting a chat does not delete already extracted personal entries. Memory OFF is not Temporary Chat: normal
  history and per-chat rolling context persist. Unsupported privacy flags are rejected before model execution.
- Memory revisions change on entry edits/deletes/settings/forget operations. Background writes validate enabled,
  revision and source content/ownership/scope inside the same transaction. OFF→ON and deleted/moved/edited sources
  reject stale results. Forget advances the extraction watermark past current messages, so an aborted background
  result cannot learn the same deleted fact again on its next run. Concurrent running turns fence the cursor.
  Companion summary/persona algorithms and Agent runtime are unchanged; only guarded storage is added.
- SQLite additions/triggers migrate at startup; frontend rebuild required, no new environment variables/CLI update.
  Fault-injection and privacy race tests use fake providers/temp SQLite. The live follow-up is recorded below.
  Final validation: 1,518 backend tests passed, 1 skipped (350.00s); related recovery/memory/private-note group 91 passed;
  frontend component tests 23 passed; Chromium desktop/mobile-emulation browser tests 6 passed; production build and
  diff check passed. The first broad run caught an empty Companion private-note bubble; fixed while preserving its
  prior behavior, then reran the full backend. No paid call, commit, deployment or physical-phone test was performed.

After the owner committed/deployed `53c44e7`, stage 3's core UI flows were live-tested on 2026-10-21: 6 submissions
in 2 synthetic chats, Peto/Luna/Haiku. Stop before/after text, F5 preserving partial replies/drafts, explicit retry
without duplicate source messages, and a new question after interruption passed. Haiku answered 43 to 17+26 without
an instruction to ignore the old task. Its generated Word artifact survived F5 with the same ID/version; downloaded
DOCX XML contained REC3_DOC_71 and the expected text. Memory OFF retained 3 entries/10 details; ON and Peto/auto/web AUTO
were restored and verified through UI. No source-code patch was needed. Forced production crashes, in-flight memory
deletion races, second-owner checks and project moves/deletes remain mock-tested only; no physical-phone/offline
network test or server usage/billing audit. Full evidence and limitations: `recovery-and-data-scope.md`. Stage 4 is documented above.

## Web Chat request context — stage 2 (2026-10-21)

The owner approved stage 2 after deploying and live-testing stage 1. See
`backend/features/chat/docs/request-context.md` and the four-stage roadmap. Stages 3–4 are documented above.

- `features/chat/request_context.py` binds an immutable Web Chat snapshot only around the main reply, after account,
  conversation/project/model checks and context preparation. It carries request/conversation/project IDs with
  provenance, authorized model selection, actual provider/API model and effective effort, fresh server clock and
  validated-browser/default/invalid-timezone provenance. No owner ID, credentials, raw UA, inferred device or billing.
  Client IDs/preferences never grant permissions. Concurrent requests and cancellation reset the ContextVar.
- `features/chat/capabilities.py` selects one `ToolPlan` per provider round. The exact plan supplies portable native
  schemas, the snapshot's available/disabled/unavailable/unauthorized entries and a dispatch allowlist. Required-search
  first rounds, finalization, side calls, missing file/history scope and GitHub readiness use this same selection.
  A fabricated function call outside that round's plan returns an error without running a handler. Handler-specific
  owner/input/current-connection checks remain mandatory; availability does not prove a tool succeeded.
- GitHub readiness uses local encrypted connection state, not a network probe. Status and dispatch share the same
  refresh/reconnect predicate, including the 60-second refresh window. Connected sessions recheck readiness each
  round and access again before each tool. No repo permission is assumed from merely having a connection.
- File-reading capability reports bounded cached reader states, including unparsed/unreadable; it does not open all
  files or claim they were fully read. History lookup now describes nullable fields and pagination, accepts an empty
  query as chronological reading, bounds SQLite integers and returns actionable validation feedback without arguments.
- Claude's existing native-tool translation is reused for the manifest (including its real web_fetch tool), so it is
  not a second feature table. Volatile snapshot/clock blocks sit after the stable system cache breakpoint. Request
  budgets still validate the final instructions/tools/input every round. Agent/Companion receive no Chat snapshot;
  saved personal memory stays shared under the existing account policy. No CLI version/bundle update is required.
- Tests in `backend/tests/test_chat_request_context.py` use temporary SQLite and fake providers/streams. These verify
  structure, scope, tool enforcement and provider translation, not semantic truthfulness of a deployed model.
  Related regression: 163 passed; full backend: 1,483 passed, 1 skipped (274.90s). After the final malformed-credential
  guard, request-context/GitHub tests: 64 passed. `git diff --check` passed. No commit, deployment or paid API call.

Live check after the owner deployed `0f9ec2d`: Peto/Luna clock/effort/web toggle/capabilities and scoped file search
worked. Haiku's clock completed round 1 but its continuation returned HTTP 400. Current Anthropic docs bind Haiku 5.5
thinking signatures to the entire preceding system/tools/messages prefix; the per-round Chat snapshot changes it.
`ClaudeClient.create` now disables replay of whole thinking/redacted_thinking blocks only when the Web Chat snapshot
is present, retaining all other native blocks, function calls/results and history. No altered signatures, beta flags,
or billed retry; Agent/Companion keep default replay. Tests simulate signature rejection on prefix change, including
redacted thinking. The owner deployed patch `64c3797`; a fresh Haiku/low/web-OFF clock request completed in about
6 seconds without the continuation error. Memory was already restored ON for this follow-up; model/effort/web were
restored to Peto/auto/AUTO afterward. One Luna reply after the earlier failed turn followed that old request instead
of the new file question; recorded for stage 3 recovery work, not diagnosed as a reader bug. Details in `request-context.md`.
Validation of the patch: related tests 153 passed; full backend 1,489 passed, 1 skipped (284.44s); final
Claude/request-context group 66 passed (includes a spoofed heading that must not enable the server-bound behavior).

## Web Chat long context — stage 1 (2026-10-20)

The owner approved a four-stage Web Chat roadmap, starting with long context. The plan and gates are in
`backend/features/chat/docs/roadmap-2026-10-20.md`; implementation details and production limits are in
`backend/features/chat/docs/long-context.md`. Stages 2–4 are documented above.

- `features/chat/context.py` prepares the exact recent messages under a model/deployment budget and adds a portable
  rolling summary, a bounded first-user anchor, file metadata and explicit unrepresented-message counts. Source
  messages are never replaced. Saved personal memory stays shared Chat/Companion by the existing product policy;
  the Chat summary is independent of its toggle. Companion's summary and Agent's runtime are unchanged.
- `storage/chat_context.py` stores one versioned projection per owner/chat/project, source spans, a character cursor,
  model **service/API-ID**, timestamp and chained digests. Each update validates the read fragments and prior digest
  again under an immediate SQLite transaction. Edits/deletes affecting the covered prefix and project moves
  invalidate it; forks start their own context and conversation deletion cascades. Corrupt v1 caches are rebuilt;
  future schemas are not overwritten. This is summary provenance, not an exactly-once tool journal.
- At most one summary call per turn (since G1.3, after the reply), through the selected Web model, low effort, tools/web disabled,
  no new retry layer, 16,000 source characters/32 messages per batch, 3,072 output tokens and a default 20-second
  timeout. Structured JSON validation rejects invented source IDs, empty or malformed responses. Cancellation
  propagates. Failure keeps the last good cursor; old chats can retain a backlog explicitly marked as unread.
  Calls spend the provider's normal quota/billing; mock validation does not establish semantic model quality.
- `features/chat/context_budget.py` owns Web limits, separate from Agent execution. Its small catalog snapshots
  already verified API IDs (see CLI context-budget notes), with conservative fallback and JSON overrides by exact
  API-ID. The application input cap defaults to 64,000 estimated tokens. Images are estimated separately from
  base64, with a margin; reserves cover tools/summary/output. `ResponsesProvider` checks the actual portable request
  before **every** provider round. Overflow is explicit and never slices tool call/result protocol. This estimator
  is not provider tokenization or billing, especially for images/encrypted reasoning. Side-call output allowance is
  raised only while the Chat summary budget is bound; existing other side calls keep their 1,024-token ceiling.
- `shared/chat_history_tools.py` registers native `read_chat_history` only when old context is hidden. It is bound
  server-side to owner/chat/current source boundary, returns source IDs, character pagination, original citations,
  file refs and stopped/incomplete state. No cross-chat search or model-supplied ownership/path exists. History is
  reference data, not live instructions. `AttachmentFiles` and document-edit sessions receive bounded metadata from
  the conversation's older uploads and verified generated versions, without loading all old files into the prompt.
- Tests in `tests/test_chat_context.py` use mocked providers/temporary SQLite, covering all three Web selections,
  memory OFF, correction precedence, character cursors, CAS races, fork/edit/delete/project scope, cancellation,
  corrupt cache/migrations, native tool continuation and per-round budgets. No paid/live API test or deployment
  was authorized as part of this implementation. No CLI bundle/version update is needed.

## English model instructions, provider overlays, no roleplay mode (2026-10-18)

The owner asked for every system prompt in English to save tokens, including the Web Chat assistant and its examples,
for a better structure than one `english.py`, for removing roleplay mode ("we have Companion now"), and to learn how
OpenCode handles prompts per model.
- **`backend/prompts/` is English only and split by role.** `core.py` (`CORE_PROMPT`: identity, address forms,
  accuracy, safety; shared by Chat, Agent and /btw), `chat.py` (`WEB_PROMPT`, `chat_prompt(model)`, search, document
  mode, tool-budget and Grok follow-up texts), `agent.py` (everything Agent), `providers.py` (overlays), `context.py`,
  `diagrams.py`, `companion.py`/`companion_runtime.py` (unchanged). `assistant.py`, `english.py`, `roleplay.py` and
  `routing.py` were deleted; there is no `uses_english` and no `english=` parameter anywhere any more.
- **Every model gets the same base, like OpenCode** (`packages/core/src/session/runner/prompt/system.txt` plus
  `plugin/optimize.ts`, which replaces the base for GPT/Kimi/Meta/Trinity families and appends a short block for Claude).
  Peto chooses by `ai.models` service: `provider_prompt(model, chat=)` adds `OPENAI_PROMPT`/`ANTHROPIC_PROMPT` to every
  turn and `XAI_CHAT_PROMPT` (the translated Web reply examples Grok was tuned with) to Chat only. GPT/Claude never had
  the examples, so they do not pay for them. Tool curation per model already existed (apply_patch and no update_plan
  for GPT).
- **Peto/xAI Web Chat now uses the English prompt** (before: the Vietnamese `SYSTEM_PROMPT`, about twice the
  characters). Rules only the Vietnamese prompt had (teasing limits, no `*action*` narration, story/practice
  roleplay allowed but never sexual, one clarifying question, serious-topic handling) became the `## Conversation`
  section of `WEB_PROMPT`, for every provider. Replies still follow the user's language, default Vietnamese.
- **Other model instructions became English too** (the owner's pick): time/search/GitHub/finalizing blocks, the Agent
  guide (now attached only when recent messages mention Agent/CLI/Peto, on every model; before, Grok and Companion got
  the Vietnamese guide on every turn), docs/project/YouTube wrappers, stopped-turn labels, Companion memory
  extraction/sort/tell/summary prompts (entry titles and details are still written in Vietnamese because the Memory page
  shows them; the Companion thread summary is now written in English since only the model reads it), the title prompt
  and Grok's Excel follow-up nudge. Markers and labels changed with them (`MEMORY_MARKER`, "User:", "Request:",
  `<<< user preferences >>>`…); `ai/mock.py` follows. Tool schemas, tool results (e.g. the GitHub NOTE), attachment
  notices inside user messages, validation errors and UI strings stay Vietnamese.
- **Roleplay mode is gone.** No consent API (`/api/profile/roleplay-consent` removed, `roleplay_confirmed` dropped from
  `/me`, `roleplay_consents` no longer created; old DBs keep the unused table), no `PETO_ROLEPLAY_MAX_HISTORY`, no
  composer toggle/chip or 18+ dialog. `ChatRequest.persona` other than `assistant` gets 400 (`ROLEPLAY_REMOVED`).
  Existing roleplay conversations (`persona='roleplay'`, the owner's pick "Giữ, chỉ xem") stay listed with "· Nhập vai"
  and open read-only like archived chats ("Hội thoại nhập vai cũ chỉ còn để xem" + "Bắt đầu hội thoại mới"); sending,
  branching and model changes return 409 (`conversation_actions.LEGACY_ROLEPLAY`), so their possibly 18+ history never
  reaches any model. Rename, archive and delete still work. Memory never reads them (`MEMORY_SOURCE` unchanged). The
  Discord memory `VOICE_RULE` now always applies. Drafts lost their persona dimension. Brain Benchmark: 28 cases, 34
  turns (two roleplay cases removed); the adapter now also stubs `chat_memory_block` so it never touches a database.
- **Measured** (characters, before per-user blocks): a Grok Chat turn went from the Vietnamese `SYSTEM_PROMPT` (23,836)
  plus the always-attached Vietnamese Agent guide (3,497) to `chat_prompt('peto')` (15,468, examples included; the
  3,002-character English guide only when asked). Luna 13,386, Haiku 13,471. Vietnamese also costs more tokens per
  character, so the token saving is larger; real token counts were not measured and no paid call was made. Grok's live
  answer quality under the English Chat prompt is untested.
- **Tests:** backend 1366 pass; frontend 782/782 after 2026-10-19 (`keeps image generation alive…` had expected "Peto
  đang tạo 1 ảnh…", removed by the GenerationPreview change; it now waits for "Đang gửi yêu cầu…" and the pending tile);
  build passes; a mock-stack browser run checked the read-only old roleplay chat, the plus menu and a normal send.
