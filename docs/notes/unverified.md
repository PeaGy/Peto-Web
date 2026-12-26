# Not yet tried for real

Gathered on 2026-11-12 from the notes moved out of `CLAUDE.md`: every place that said unverified, untested, not
checked, no live run, chưa thử, chưa kiểm… One line per thing still to try with real models, keys, apps or devices,
with the note file and section that hold the context. The original passages stay in those files. Tick or delete a
line once it has been tried, and record the result in the area's note file. Paid calls need the owner's go-ahead.

## Agent gateway and Peto Harness (`agent-gateway.md`)

- [x] G2.2 auto effort (checked 2026-11-18 on `7e14586`: low, low, medium, medium as expected, from `meta` and `chat_timing`): after deploying, send on Tự động a greeting, "thanh toán hóa đơn", "so sánh ưu nhược…" and a message with a file, then read `effort` of the newest `turn` rows in `usage_events` (expect low, low, medium, medium) — `chat.md`, "Auto effort by whole words…".
- [x] Install and relaunch through desktop auto-update in the installed ph app (2026-11-17, .20261107.1 → .20261117.1: works in ~42 s when left alone; the first try failed because the app was reopened mid-install; sign-in kept across the domain change) — `agent-gateway.md`, "First real auto-update".
- [ ] What real Grok, Luna and Haiku do with the near-limit notice: finish the piece and end with a summary, without announcing the limit at every step. Needs a non-owner account close to its limit — `agent-gateway.md`, "The agent is told when a usage limit is nearly used up".
- [ ] Real Grok output for Agent web search: does it list sources and keep to JSON — `agent-gateway.md`, "Peto Agent web search".
- [x] DSH's update status window and relaunch with the rc.3 installer, run as an update runs it over .20261117.2 (2026-11-17: window for the whole install, app reopened by itself, still signed in, steps card shown) — `agent-gateway.md`, "DSH 0.2.2-rc.3 merged into ph".
- [ ] The rc.3 update through the Update button once v0.2.2-rc.3.20261117.1 is published, and the status window title reading Peto Agent in that rebuilt installer — `agent-gateway.md`, "DSH 0.2.2-rc.3 merged into ph".
- [ ] Gzip request bodies through Cloudflare on the deployed gateway with a real ph build (tested only through httpx in-process and pi-ai against a local fake gateway), and whether long sessions stop failing with `Connection error` — `agent-gateway.md`, "Gzip request bodies on the agent endpoints".
- [ ] `/download/` against real GitHub Releases and a real installer build (only a mock GitHub was used) — `agent-gateway.md`, "Peto Agent download page".
- [ ] The full-page wave background of `/download/` on a real GPU: smoothness and fan noise on a low-end laptop and a phone, and how it looks with hardware WebGL (only headless SwiftShader was used) — `agent-gateway.md`, "Download page in Terax style".
- [ ] Whether Grok really refuses WebP/GIF images (the gateway converts them to PNG) — `agent-gateway.md`, "Agent gateway for Peto Harness".
- [ ] A long file write in the installed ph app with real Grok/GPT/Claude: no cut at 5 minutes (Grok is silent while writing; empty keepalive deltas every 60 s keep ph waiting), GPT/Claude show tool-call pieces while writing, and a long output really completes behind Cloudflare. First try on `dc25fa0` with Grok: `stalled` after 300 s of silence — `agent-gateway.md`, "Grok goes silent while writing tool calls".

## Admin and operations (`admin-ops.md`)

- [x] The encrypted copy works end to end (checked 2026-12-05 on `3dd1163`): the timer's NEXT is 20:33 UTC (03:33 Vietnam
  time); `age` v1.4.0 is the only `age` on the VPS (root and `ubuntu`); `--offsite` wrote the first pair (185 MB,
  recipient stanza `mlkem768x25519`, `sha256sum -c` OK on the VPS and on Yui's machine); on the owner's PC it decrypted
  in 0.8 s to a zip byte-identical to the VPS original and `ops.backup verify` said "Bản sao hợp lệ: 310 tệp, 46 bảng".
  The drill files were deleted — `admin-ops.md`, "Backups at night, encrypted copy for another machine".
- [ ] The first night run with encryption (2026-12-05 20:33 UTC): the log shows "Đã mã hóa bản sao để chép ra ngoài",
  the web was down only for the backup itself, and Yui pulled the new pair at about 04:00 Vietnam time and kept 7.
- [ ] The Grok pool alert mail through real Resend: after `PETO_ALERT_EMAIL` is set on the VPS, a real outage (or a
  wrong `PETO_GROK_POOL_URL` for 30 minutes on a test run the owner allows) sends one mail and a recovery mail —
  `admin-ops.md`, "Mail when the Grok pool cannot be read".
- [ ] Grok pool on the VPS (`grok-pool`): /admin shows the same percent and reset as grok.com's Usage page, the reading
  refreshes every couple of minutes, and a pool at 90% pauses a non-owner test account — `admin-ops.md`, "The real Grok
  pool".
- [ ] Usage limits on the VPS (`usage-limits`): a non-owner test account at 100% of its session or week gets the 429
  message in Chat, Agent CLI, ph and Imagine with the right reset time; the owner's account is never blocked; the
  /admin list matches the ledger — `admin-ops.md`, "Weekly usage pool, step 2".
- [ ] The usage ledger on the VPS after deploy: rows appear for Chat, Agent, Companion (AIRI) and Imagine of the signed-in
  account, the 7-day window opens on first use, and Settings → Mức dùng matches the /admin cost for the same week —
  `admin-ops.md`, "Weekly usage pool, step 1".
- [x] G3.1: run `PRAGMA foreign_key_check` on a copy of the VPS database to list orphan rows left from when foreign keys were off, and decide whether to delete them (2026-11-13: the owner ran it on a backup copy; 0 orphan rows, nothing to delete) — `admin-ops.md`, "One SQLite connection helper (G3.1)".

- [x] One main domain (checked 2026-11-17 on `b37be81`: old-domain pages 302 to peagy.com and stay signed in; `/api/health`, `/api/agent/v1/models` and `install.ps1` answer on the old domain): after setting `PETO_CANONICAL_ORIGIN=https://peto.peagy.com` on the VPS and deploying, open `https://peto.pearto.shop/chat/…` in a browser (lands on peagy.com) and check that Peto Agent/Harness and `irm https://peto.pearto.shop/install.ps1` still work — `admin-ops.md`, "One main domain".
- [x] G3.3 (CI #148 green on 2026-11-14: 325 browser tests passed, 0 flaky): the Playwright PC/mobile suite on CI (windows-latest) after the App.tsx split. It had been cancelled at 15 minutes since run #129; branch `ci-browser-tests` splits it into four jobs and fixes the stale specs and screenshots (local: 320 passed, 5 load-related failures that pass on rerun). Confirm the first CI run after merging — `frontend.md`, "Lint and App.tsx split (G3.3)".
- [x] G3.4 (checked 2026-11-13 on `144ee85`: signed in, Chat with web search and Stop, Companion with Live2D, a reply and the YouTube player, Imagine library; 0 `csp_violation`, 0 errors): after deploying, browse the real site (Chat, Companion with Live2D and the player, Imagine, Docs, phone too) and run `sudo journalctl -u peto-web --since today | grep csp_violation`; expect nothing before enforcing the CSP (signed-out pages checked 2026-11-13: only Cloudflare's injected beacon, now allowed; signed-in Chat, Companion and Imagine still to browse) — `admin-ops.md`, "Security headers, CSP report-only (G3.4)".

## Accounts and memory (`accounts-memory.md`)

- [x] The 2026-11-29 forms-of-address rule with real Grok on the live site (checked 2026-11-29 on `fd80848`, owner's
  account, three new chats). "mình muốn chat với cậu" → "Mình tỉnh queo đây nè, cậu…" (15 s). "anh hỏi em…" → "em…
  anh" (14 s). "tớ… cậu" → "tớ… cậu" (22 s). Before, it took 1 min 27 s with Peto calling itself "cậu". The reasoning
  now just notes the pair. Not seen separately: the profile nickname standing in for "cậu" — `accounts-memory.md`,
  "Discord memory gateway" (forms of address).

- [ ] Email login without a password on the live site (2026-12-25): the mail at Outlook (inbox or spam? picture?), the button in the same browser signs in and the waiting tab follows, "Đăng nhập ở đây", a reply reaching `PETO_EMAIL_REPLY_TO`, and Outlook Safe Links not spending the link. Seen live that day: Gmail inbox with the pear, the code on another browser, the expired page — `accounts-memory.md`, "Email login (a letter, no password)".
- [ ] Account merging with real GitHub: the consent screen (email permission) and `/user/emails` (only a mocked provider has run). Google was seen live on 2026-12-25: an email account folded into the old Google account, then an email login landed there — `accounts-memory.md`, "Merging accounts by verified email".
- [ ] The per-IP send limit behind the real Cloudflare Tunnel: two phones on different networks each get their own 10 sends an hour (tested only with a fake `CF-Connecting-IP`) — `accounts-memory.md`, "Email login (a letter, no password)".
- [ ] The login page on a real phone: the mail app's in-app browser opening the button link (no request cookie there, so it shows the code even on the same phone), and "Chép mã" working in it — `accounts-memory.md`, "Email login (a letter, no password)".

- [ ] Deleting a real account on the live site: an email + Google merged account and a Discord account, the second
  browser being signed out, and the deleted account's upload folders gone on the VPS (mock stack only) —
  `accounts-memory.md`, "Deleting an account".
- [ ] How well a real model sorts and routes memory notes into entries (only the mock has run) — `accounts-memory.md`, "Memory (Brain)".
- [ ] Automatic memory extraction under the grounding contract with a real model (fake model/gateway only) — `accounts-memory.md`, "Conservative automatic memory attribution".

## Web Chat (`chat.md`)

- [x] Haiku shows thinking titles (checked 2026-12-24 on `dbc3e96`, in English) — `chat.md`, "Thinking block like Claude,
  and thinking text from Luna and Haiku".
- [ ] Luna shows thinking lines. On 2026-12-24 at effort Cao it used 1034 reasoning tokens and OpenAI sent an empty summary;
  left as is by the owner — `chat.md`, same section.
- [x] A new chat on Haiku is named by topic (checked 2026-12-24 on `f17a2d4`) — `chat.md`, "Chats on Haiku get a title".
- [x] A real Haiku task with several tool steps through `peto` gets no 400, keeps its thinking and shows titles (checked
  2026-12-24 on `fb2ab6d`) — `agent-gateway.md`, "Claude keeps its thinking between steps, and thinking text for every model".
- [ ] Whether Sol, Terra and Sonnet send thinking text in Peto Agent, and how the ph app shows it — same section.
- [x] A real Grok search shows its queries and results in one row, and Grok and Haiku show the new block with fading words
  (checked 2026-12-24 on `91ee2bf`) — `chat.md`, "Two fixes from the first real turns of the new block".
- [ ] The new block with a real search by Luna or Haiku, on a real phone, and on Safari: the text being read stays put when the
  block closes — `chat.md`, "Work block shaped like Grok".
- [x] Deep research with real Grok (checked 2026-12-06 on `3cfce71`): plan in 9 s, run 2 min 18 s, report about 1,000
  words under the output cap, citations drawn, about 0.43 USD per run; the report did not compute the answer, traced to
  source numbering — `chat.md`, "Deep research tried live; cited sources numbered first".
- [x] Deep research stage 3 on the live site (checked 2026-12-06 on `8031bb6`): the report became an 8-page Word
  document with a "Nguồn" list, docx and PDF exports are valid files, ⤢ opened the document panel — `chat.md`,
  "Deep research stage 3 tried live". The table inside Word itself was not opened in Word.
- [x] Yui's `peto-deploy` account (checked 2026-12-10 and 2026-12-11: the pair of 20:31 UTC on 12-10, 03:31 Vietnam
  time on 12-11, carries `user:peto-deploy:r--`, and Yui reports it on their machine): after the VPS change, check read-only that `/usr/local/sbin/peto-deploy` is
  root-owned and not writable by Yui, sudoers allows only that one command, Yui's key is gone from `ubuntu`,
  `peto-deploy` cannot enter `/home/ubuntu`, and the next night's `.age` pair in `/srv/peto-backups-offsite` is
  readable by `peto-deploy` and pulled — `admin-ops.md`, "Separate deploy account".
- [ ] Deep research source quality: after `research-skip-search-pages` deploys, no site-search results page appears
  among a report's sources (the 2026-12-06 run cited one with a spam query) — `chat.md`, "Deep research skips
  site-search pages as sources".
- [x] After `research-cited-sources` deployed (checked 2026-12-06 on `2e4418a`): the VF 5 question gave monthly costs
  with formulas and 25 cited sources, the done line read "30 nguồn", and auto-start fired after 60 s — `chat.md`,
  "Deep research rerun after the source fix".
- [x] Half-written Markdown heals on a real Grok stream (checked 2026-12-05 on `047827f`: 521 renders of a web-search
  answer, no `](` or `[web:`, final answer clean; 4 renders showed a bare trailing `**`, fixed on `chat-remend-dangling`)
  — `chat.md`, "Half-written Markdown heals while streaming".
- [x] After `chat-remend-dangling` deployed (checked 2026-12-05 on `2c0f3c4`, bundle `SourcesPanel-DBAmdjTI.js`): a
  web-search answer with bold titles streamed 517 renders with no `**`, `](` or `[web:` (final: 6 bold, 7 italic,
  13 links, 7 citation groups); a quadratic-formula proof streamed 415 renders with no raw Markdown marker and no
  `.katex-error` (final: 47 formulas, 14 display, 14 bold) — `chat.md`, "Bare opening marker hidden while streaming".
- [x] Formulas grow while being written (checked 2026-12-05 on `10b624c`: 192 renders of a proof, 82 with a dimmed
  growing formula, no `.katex-error`; final 68 formulas, none left dimmed). Fifteen renders showed a raw `$` from inline
  formulas starting with a digit and a bare `$`, fixed on `chat-formula-grow-inline` — `chat.md`, "Formulas grow while
  being written".
- [x] After `chat-formula-grow-inline` deployed (checked 2026-12-05 on `4bc44fc`): digit-start inline formulas grew
  and rendered, prices `$5`, `$12`, `$30`, `$72` stayed text, no `.katex-error`; `$3`-style tails flashed for one render,
  fixed on `chat-formula-digit-tail` — `chat.md`, "A bare `$3` at the end waits for the next chunk".
- [x] The queue notice on the live site (checked 2026-12-02 on `4035d6e`, owner's account, four chats 4 s apart to fill
  the 3 slots). The fourth showed "Peto đang bận, sắp tới lượt bạn…" 1.1 s after sending, waited about 10 s, then changed
  to "Đang chuẩn bị câu trả lời…" and was answered. An image started at once while Chat was full. A send inside the
  cooldown said "Bạn gửi nhanh quá…" — `chat.md`, "Queue notice while a turn waits".
- [x] A place above 1 counting down (checked 2026-12-05 on `aaf7c3f`, five chats 4 s apart from the owner's account). The
  fifth showed "Peto đang bận, bạn đứng thứ 2…" 1.1 s after sending, "sắp tới lượt bạn…" 10 s later, and was answered;
  the fourth showed "sắp tới lượt bạn…" — `chat.md`, "Queue notice while a turn waits".
- [ ] Chat answering while the image slots are full. One account cannot fill them: it runs one image job at a time
  (the owner queue), so this needs three accounts making images at once.
- [x] The title bar and Share on the live site (checked 2026-12-05 on `aaf7c3f`, 660 px pane, the phone layout): the name
  "AI giải khối Rubik" opens the conversation menu right below it without "Chia sẻ", Share opens its panel under the
  button inside the screen, a click outside closes it, no console error. "Tạo link" was not pressed — `chat.md`,
  "Title bar with Share, like Claude".
- [ ] The title bar on a real phone and at desktop width on the live site.
- [x] Stories of "khoảng 1200 từ" with real Grok (checked 2026-12-02 on `96a0111`): four of four long requests came back
  whole. Before the fix 4 of 5 stopped after the opening line. The Rubik chat no longer shows struck-through text, and
  the 404 page has no background seam at 390 px — `chat.md`, "Opening line, then stop".
- [ ] The "Nhắc viết tiếp" reminder with real Grok: it has not fired yet. Search the server log for it after a few weeks.
- [ ] After deploying, ask Chat "peto agent app cơ" and "tải Peto Agent ở đâu": expect the desktop app and a /download/ link first, the CLI second — `chat.md`, "Peto knows the Peto Agent desktop app".
- [ ] Share links on a second device (phone, not signed in) and the link preview when pasted into Discord or
  Messenger. Create, read signed out and revoke were checked live on 2026-11-28 — `chat.md`, "Share links".

- [ ] Rich-text copy pasted into real Word, Google Docs and Gmail: headings, lists, bordered tables and code keep their
  form; formulas arrive as TeX text. Also the "In / lưu PDF" output of a whole chat in the real print dialog — `chat.md`,
  "Whole-chat export and rich-text copy".

- [ ] A long real answer (Grok, with math or code) streaming on a phone after deploy: text should keep flowing without
  long freezes, and the tab should stay responsive. Desktop live check passed on 2026-11-28 (before block rendering);
  the phone is untested — `chat.md`, "Streaming answers redraw less often" and "Answers render in Markdown blocks".

- [ ] On a real phone after deploying: right after a reply, and in an old chat opened at the bottom, tapping the
  composer keeps the end of the last message just above it (Android Chrome; iPhone Safari does not resize the page for
  the keyboard, so it may differ). Only checked with a shrunk browser window — `chat.md`, "Phone keyboard keeps the end
  of the chat in view".
- [ ] Grok, Luna and Haiku not calling past-chat search when nobody refers to an earlier chat. Calling it when asked is
  confirmed on 2026-11-24 for all three: Grok (Regera), Luna ("Dio Brando giết", 9 s) and Haiku ("Steam tổng tiền",
  8 s) each found the right chat, re-read it, named its date and showed one compact "Đã tìm trong cuộc trò chuyện cũ"
  step — `accounts-memory.md`, "Searching past chats".
- [ ] Asking real Grok "địa chỉ web là gì", "ai làm ra bạn" and a feature question after the About block: it gives
  peto.peagy.com, names PeaGy and the model's company, and opens /docs/ instead of searching — `chat.md`, "Peto knows
  Peto Web".
- [ ] A real disconnect on the live site (phone switching networks or airplane mode mid-answer): the turn finishes on
  the server, the tab shows "Peto vẫn đang trả lời", the text resumes through live sync after reconnecting, and the
  stored answer is complete — `chat.md`, "The turn outlives the HTTP request".
- [ ] Asking real Grok, Luna and Haiku "bạn chạy model gì?" after the 2026-11-23 change: each names its own provider
  and model from the runtime block, and the reasoning no longer argues about hiding it — `chat.md`, "Peto names its
  model when asked".
- [ ] The pinned question while streaming on a real phone (iOS Safari and Android Chrome, keyboard open and closing
  after send) and with real Grok streams, where work-log steps and sources appear above the text — `chat.md`,
  "Sending pins the question to the top".
- [ ] One sidebar row per version group on the live site: "Màu sắc Part 4 và Morioh" (three versions) shows once,
  stays highlighted while ‹ 1/2 › opens an older version, and rename, pin, archive, move and delete act on the whole
  group (tested with the mock provider and unit tests only) — `chat.md`, "One sidebar row per version group".
- [ ] The search-promise fix with real Grok in "auto": a price or comparison question either searches in the first
  round (the new prompt rule) or, after a bare "để mình lục xem…", gets one forced search whose answer replaces the
  promise; how often `announces_search` fires on ordinary replies in the VPS log — `chat.md`, "Promise to search,
  then stop".
- [ ] Custom instructions with real models after the 2026-11-21 frame change: the owner's kawaii text (greeting,
  kaomoji, sign-off) followed by Grok, Luna and Haiku on casual messages, while a technical question stays exact and
  identity rules hold (still Peto, an AI, no model name) — `accounts-memory.md`, "User profile".
- [ ] Live sync between two real devices on the live site, behind Cloudflare: the long `GET /api/chat/live` stream
  stays open past 100 s idle (pings), text arrives as it streams (not buffered), a phone that sleeps reconnects and
  catches up, and the 20-tab limit is never hit by normal use (mock stack in two tabs only) — `chat.md`, "Live sync
  of the Chat tab across tabs and devices".
- [ ] Voice input with real speech recognition: Vietnamese accuracy in Chrome and Edge on Windows, Safari on iPhone
  (permission prompt from the mic button, words while speaking) and Chrome on Android (only a fake recognition class
  has run) — `chat.md`, "Voice input in the composer (micro)".
- [ ] Choosing a microphone in real Chrome and Edge on Windows: the chosen headset is the one transcribed (the
  speech service, not just the meter), and Chrome below 133 or Safari keeps the default microphone (only Chromium's
  fake devices and a fake recognition class have run) — `chat.md`, "Micro and language menu".
- [ ] Real Claude prompt-cache hit rates on the admin page after deployment — `chat.md`, "Model choice (Peto and GPT-6)".
- [ ] Grok answer quality and real token counts under the English Chat prompt — `chat.md`, "English model instructions, provider overlays, no roleplay mode".
- [ ] G2.1: first LIVE run of `python -m evals run --suite chat-core --mode live --allow-paid` (covers the personality, log, reassess and stage-4 lines below); check the printed estimate against the real bill, and whether Haiku/Luna answers at the full Chat output cap fit in 300 s — `chat.md`, "LIVE eval suite `chat-core` (G2.1)".
- [ ] LIVE run of `evals/chat-personality-cases.json`; real tone from the owner's chats — `chat.md`, "Web Chat personality".
- [ ] LIVE run of `evals/chat-log-cases.json` (log workflow) — `chat.md`, "Tools survey and log workflow".
- [ ] Real-model use of the document readback `check` — `chat.md`, "Tools survey and log workflow".
- [ ] Grok code interpreter after deploy: tool choice, overuse, cost and latency — `chat.md`, "Tools survey and log workflow".
- [ ] LIVE run of `evals/chat-reassess-cases.json` — `chat.md`, "Tools survey and log workflow".
- [ ] Long-context summaries with a real model (semantic quality; only mocked providers) — `chat.md`, "Web Chat long context — stage 1".
- [ ] Request-context truthfulness of a deployed model (tests check structure only) — `chat.md`, "Web Chat request context — stage 2".
- [ ] Stage 3 recovery: forced production crashes, in-flight memory-deletion races, second owner, project moves/deletes, physical phone/offline network, usage/billing audit — `chat.md`, "Web Chat recovery and data scope — stage 3".
- [ ] Stage 4 UX on a physical phone and with NVDA/VoiceOver/TalkBack; stage-4 model quality — `chat.md`, "Web Chat UX, evidence and quality — stage 4".
- [ ] Runtime Device Context on physical devices — `chat.md`, "Web Chat automatic Runtime Device Context".
- [ ] The tabbed right panel on a physical phone (sliding in, tab strip, sources sheet over it) and with a screen reader — `frontend.md`, "Right panel of Chat".
- [ ] Sources panel with a live provider, a physical phone and a screen reader — `chat.md`, "Web Chat sources panel from Grok".
- [ ] Seven Grok UX improvements on a physical phone, a screen reader, Safari and a live provider/VPS — `chat.md`, "Seven Grok-inspired Web Chat UX improvements".
- [ ] Citation rendering on a physical phone and with real model output — `chat.md`, "Web Chat citation rendering".
- [ ] User-message copy on a real phone and in production — `chat.md`, "User-message copy action".
- [ ] G1.1 real cache hit rates per provider (`cached_tokens` on the admin page: Grok with `prompt_cache_key`, Luna, Haiku) on a second turn and inside a tool loop — `chat.md`, "Web Chat stable prefix (G1.1)". 2026-11-13: Luna and Haiku confirmed on turns 2–3 (about 90% read); Grok and tool loops not checked.
- [x] G4.1 (2026-11-13: checked on the real app, desktop and a 375 px phone viewport): on the real app (desktop and phone), a sent message with `*`, `#`, a numbered list, a link and a fenced code block shows as typed, with a link chip and a code block — `chat.md`, "Plain-text user messages (G4.1)".
- [ ] Silent replies (2026-11-13: no error on the real app; the muted line needed a reload, fixed in `silent-reply-live`, not yet seen live): after deploying, "intelligent test: do not reply" sent a few times shows either a short reply or the muted "Peto không viết gì cho lượt này." line, never the error — `chat.md`, "Intentional empty replies are not errors".
- [x] G1.3 (2026-11-13: confirmed on the real app; the cut turn answered in 3.8 s and the summary ran after it; a follow-up lock wait was fixed in G1.3b): in a real conversation past the cut, the reply starts without the summary wait, and the next turn's envelope carries the new summary — `chat.md`, "Chat summary after the reply (G1.3)".
- [x] G1.2 (2026-11-13: Grok conversation cut once at turn 8 and kept the cut and fingerprint for three more turns at 81–86% cache reads): a real conversation past the budget or 200 messages cuts once and then keeps reading the cache on the following turns (`python -m ops.cache_check`), and answers still use the older messages that are now sent verbatim — `chat.md`, "Budget-based history window with a kept cut (G1.2)".
- [x] G1.1c (2026-11-13: Grok turns 2–4 read 92%, 90%, 90% on the real app, was 9%): after deploying, a new Grok conversation reads most of turns 2–4 from the cache (`python -m ops.cache_check --hours 1`, not 1,152 each turn) — `chat.md`, "Grok replays its runtime blocks (G1.1c)".
- [x] G1.1b (2026-11-13: Luna and Haiku confirmed at 87–93% with a stable fingerprint; the real Agent-guide answer was not tried): after deploying, a Luna and a Haiku conversation whose later messages say "peto" or ask for a diagram keep reading the cache (`python -m ops.cache_check --hours 1` shows no "phần đầu đổi" inside one conversation), and the Agent guide still reaches a real "Peto Agent" question — `chat.md`, "Keyword blocks out of the cached prefix (G1.1b)".
- [ ] G1.1: do Grok, Luna and Haiku still answer the time correctly and use the right tools when the runtime block sits after the user's message (developer item for Luna, mid-conversation system message for Haiku, fenced part of the user message for Grok) — `chat.md`, "Web Chat stable prefix (G1.1)".
- [ ] G1.1: real xAI and OpenAI acceptance of the trailing user/developer runtime items after `function_call_output`, and real Anthropic acceptance of system messages after `tool_result` and of replayed Haiku thinking across tool rounds (only fake services that apply the documented rules) — `chat.md`, "Web Chat stable prefix (G1.1)".
- [ ] G1.1: does a real model resist a user-typed `<peto_runtime>` lookalike and use the newest appended snapshot after a mid-turn manifest change — `chat.md`, "Web Chat stable prefix (G1.1)".
- [ ] The Tetris indicator in the owner's Chrome after `tetris-edges` is deployed: no dashed white line at the right
  and bottom of the Settings preview (the build-up was never reproduced in the in-app browser) — `chat.md`, "Tetris
  indicator: no white edges, game over fades".

## Documents (`documents.md`)

- [x] Diagram titles with a colon (2026-11-13: owner confirmed the earlier Haiku diagram now renders): after deploying, the earlier Haiku diagram "Sơ đồ hoạt động: Quy trình đăng nhập" (and a new one) render in the chat card and the side panel, and PNG/PDF download still works — `documents.md`, "Diagram titles with a colon".
- [ ] Word cover pages in real Word: band rectangle, first-page border, cover heights, pre-filled contents — `documents.md`, "Documents in chat (`create_document`)".
- [ ] Alignment marks inside `m:eqArr` in real Word (currently avoided) — `documents.md`, "Documents in chat (`create_document`)".
- [ ] Generated decks in real PowerPoint — `documents.md`, "Presentations in chat (`create_presentation`)".
- [ ] Generated workbooks in real Excel or LibreOffice — `documents.md`, "Spreadsheets in chat (`create_spreadsheet`)".
- [ ] Edited uploaded workbooks in real Excel — `documents.md`, "Editing uploaded Excel files (`edit_spreadsheet`)".

## Companion (`companion.md`)

- [ ] The seven voice key providers other than Azure Speech with real keys — `companion.md`, "Companion tab and voice relay".
- [ ] CosyVoice through the relay with a real Alibaba key — `companion.md`, "Companion tab and voice relay".
- [ ] Hearing providers with real keys; a real browser recognition service and the owner's physical microphone — `companion.md`, "Companion tab and voice relay".
- [ ] Long-session recovery with a physical Android/iOS lock and live recognition/providers — `companion.md`, "Companion tab and voice relay".
- [ ] Spoken barge-in with physical microphones and real providers — `companion.md`, "Companion tab and voice relay".
- [ ] Push to Talk on a physical phone with a real recognition service (first-syllable loss) — `companion.md`, "Companion tab and voice relay".
- [x] Companion image sync between two real devices on the live site, behind Cloudflare (the owner confirmed on 2026-11-26 that it works)
- [ ] Return to Companion after a real sign-in with Discord, Google, GitHub and email (only a test cookie on the mock backend was tried) — `companion.md`, "AIRI Companion: `/companion/` serving and gateway", "Signed in only".
- [ ] The Companion guides (`companion`, `nhan-vat`, `giong-noi`, `khoa-rieng`) in real use: a voice provider speaking, Web Speech API and Sherpaw hearing Vietnamese, a voice call on a phone, own keys and web search with another provider (names and menus were checked on 2026-12-26) — `docs-site.md`, "Peto Docs (`/docs/`)", "Companion group".
- [ ] Local Ollama from the live Companion with `OLLAMA_ORIGINS=https://peto.peagy.com`, including the browser's local-network prompt — `docs-site.md`, "Companion group".
- [ ] Blurred previews of synced Companion images between two real devices on the live site (only the mock backend with a held-back download was tried) — `companion.md`, "AIRI Companion: chat sync between devices", "Images".
- [ ] A deleted Companion chat removes its image files on the VPS (`ls` of `uploads/companion/<sync user id>` before and after) — `companion.md`, "AIRI Companion: chat sync between devices", "Images".
- [ ] Companion web search with real Grok — `companion.md`, "Companion web search".
- [ ] MAGIC motion on a physical phone — `companion.md`, "Companion MAGIC motion (`characters/magic/`)".
- [ ] The eight brain providers and Tavily with real keys — `companion.md`, "Companion providers (own API keys, `/companion/settings/providers`)".
- [ ] Real model behaviour with user-written character cards, on physical phones and with real provider keys — `companion.md`, "Companion character cards, stage (a): server (2026-10-25)" and "stage (d)".
- [ ] Card packages against real AIRI, on physical phones — `companion.md`, "Companion character cards, stage (e): import/export (2026-10-26)".
- [ ] Full frontend/backend runs and the Playwright companion/layout specs for the AIRI chat UI (`companion.png` baseline) — `companion.md`, "Companion chat UI from AIRI".
- [ ] AIRI gateway with real Grok: a text turn, whether Grok accepts AIRI's 10 tool schemas and a forced `tool_choice` object, a real tool round trip, `cost_ticks` on `/admin` — `companion.md`, "AIRI Companion: `/companion/` serving and gateway".
- [ ] AIRI gateway with a real image from AIRI's chat (only a generated 8×8 PNG and the mock were used) — `companion.md`, "AIRI Companion: `/companion/` serving and gateway".
- [ ] AIRI's stop button during a real streamed reply behind Cloudflare: provider stream closed and slot freed (checked only with httpx closing the stream and raw ASGI disconnects in tests) — `companion.md`, "AIRI Companion: `/companion/` serving and gateway".
- [ ] The enforced main-site CSP on the deployed site: no `csp_violation … mode=enforce` in the journal in the first
  days, including the admin page, Word/PDF export and Docs on a phone (mock stack only) — `admin-ops.md`,
  "Security headers".
- [ ] `/companion/` (AIRI build) CSP reports on the deployed site after the fork's package 2 build (self-hosted fonts, no `localhost:6121`), phone included — `admin-ops.md`, "Security headers".
- [ ] The fork's "Peto build" workflow on GitHub (never run): corepack pnpm 11 on the runner, the filtered install, the package builds, the downloads of the Live2D SDK and sample models from a cold runner, the build within the runner's memory, the release with its asset and tag, the pruning of old releases; and that no upstream workflow runs in the private fork — `companion.md`, "Deploy", and the fork's `PETO.md`.
- [ ] `deploy/update-companion.sh` against GitHub and on the VPS (only `--from-file`, `--list`, `--rollback` and the refusals ran, in Git Bash on Windows against a temporary root): the release JSON through `python3`, the asset redirect, the size and digest checks, `flock`, a real fine-grained token, `/companion/` following the switched symlink behind Cloudflare without a restart — `companion.md`, "Deploy".
- [ ] The `/companion/` switch (package 5a) on the deployed site: `PETO_AIRI_DIR` on the VPS with a copied `dist`, sidebar and phone drawer into AIRI behind Cloudflare, a real phone, the rollback (unset and restart) — `companion.md`, "AIRI Companion: `/companion/` serving and gateway".
- [ ] The AIRI page's error message and no-retry rule with a real provider error (expired login, real 429/503) behind Cloudflare; checked only with the mock words on a local server — `companion.md`, "AIRI Companion: `/companion/` serving and gateway".
- [ ] AIRI gateway cache with real Grok after the append-only change (`[Context]` in instructions): cached share between user turns (expected close to the previous request's full length, with an occasional miss), a user image turn and a tool round from the real page — `companion.md`, "AIRI Companion: `/companion/` serving and gateway".
- [ ] AIRI page web search with the service "Peto" and real Grok: whether Grok searches when it should, the reply time with a search behind Cloudflare, `search_calls` and the search cost on `/admin` (only the mock `__search__` word ran) — `companion.md`, "AIRI Companion: `/companion/` serving and gateway".
- [ ] The AIRI page's new version notice after a real `deploy/update-companion.sh` on the VPS, behind Cloudflare and on a phone (checked only locally, with the served `index.html` pointed at a copy of the entry script under a new name) — the fork's `PETO.md`, "New version notice".
- [ ] AIRI chat sync on the deployed site: the WebSocket `/api/companion/airi-cloud/ws/v2/chat` through Cloudflare Tunnel (idle timeouts, reconnects), a real phone and a computer on one account, rename and delete from the page (checked only against the server), many chats from earlier builds moving on first load — `companion.md`, "AIRI Companion: chat sync between devices".
- [ ] A browser that already used the React Companion, after the switch: old bookmarks, its local Companion settings, and what visitors expect of their old server-side Companion threads, cards and memory (no migration was built) — `companion.md`, "AIRI Companion: `/companion/` serving and gateway".

## Player (`player.md`)

- [ ] Ducking on real speakers/microphone and on the owner's Xiaomi Android 13 Chrome — `player.md`, "Player — giảm nhạc khi trò chuyện, giai đoạn 4 (2026-10-24)".
- [ ] History and Previous on a real Android phone — `player.md`, "Player — lịch sử nghe và Previous, giai đoạn 3 (2026-10-24)".
- [ ] Resume after F5 on a real Android phone and with other videos — `player.md`, "Player — sửa phát tiếp sau F5 (2026-10-24)".
- [ ] Session save/restore on a real Android phone — `player.md`, "Player — lưu/khôi phục phiên nghe, giai đoạn 2 (2026-10-24)".
- [ ] Clear Queue/Clear All/Undo on a real Android phone — `player.md`, "Player — dọn phiên nghe và hoàn tác, giai đoạn 1 (2026-10-24)".
- [ ] Grade Peto's natural Player replies across many cases and models (no real AI eval yet) — `player.md`, "Companion điều khiển Player — nghiệm thu giai đoạn 4 (2026-10-23)" and "Player — lời đáp tự nhiên, đối chiếu biên nhận (2026-10-23)".
- [ ] Stage 2 Player control changes on a real Android phone — `player.md`, "Companion điều khiển Player — giai đoạn 2 (2026-10-23)".
- [ ] Long-run heat/battery and real speaker/microphone with the Player — `player.md`, "Player library — nghiệm thu giai đoạn 4 (2026-10-23)".
- [ ] Minimizing an Edge window by hand while the Player plays — `player.md`, "Player YouTube trong Companion (2026-10-22)".

## Peto Agent CLI (`agent-cli.md`)

- [ ] A real ChatGPT-plan model call (tools, compact, resume, refresh, revoke) and the real-account run of roadmap §7 — `agent-cli.md`, "Multi-source models: M6 release" and "M5 Continue with ChatGPT".
- [ ] A direct OpenAI-key session doing real work (the owner tested only `peto connect openai`) — `agent-cli.md`, "Multi-source models: M0–M3".
- [ ] `/models` and `/connect` dialogs in a real Windows Terminal and VS Code, with a real key — `agent-cli.md`, "Multi-source models: M4 `/models`, `/connect`, `/usage`".
- [ ] Real provider `context_length` overflow and compaction retry (tests mocked) — `agent-cli.md`, "Model-aware context and Sol 6.1".
- [ ] Token counts of the English tool descriptions — `agent-cli.md`, "English Agent tool descriptions".
- [ ] Durable runtime with a live provider and a physical power loss — `agent-cli.md`, "Durable Agent runtime, inbox and acceptance".
- [ ] Model selection of the `run_python` tool after the server offers `python_exec` — `agent-cli.md`, "Post-GTA continuity improvements".
- [ ] Grok's Agent reply voice under the English instructions, measured with evals — `agent-cli.md`, "Peto Agent (CLI)" (English Agent instructions bullet).
- [ ] Claude wrap-up turn (`tool_choice` none) with a real key — `agent-cli.md`, "Peto Agent (CLI)" (0.25.0 bullet).
- [ ] The OpenCode-style TUI in real Windows Terminal, conhost and VS Code, typing with Unikey/EVKey — `agent-cli.md`, "Peto Agent (CLI)" (0.16.0, 0.22.0 and input-line bullets).
- [ ] Whether real VS Code shows stale panel backgrounds after a resize and leaving the alternate screen — `agent-cli.md`, "Peto Agent (CLI)" (0.19.0 bullet).

## Imagine (`imagine.md`)

- [ ] Multi-image edits on the current xAI account (paid call) — `imagine.md`, "Imagine (image generation)".
- [x] New Tạo ảnh page on the live site with real pictures (checked 2026-12-25 on `b43ba56`, desktop and phone size: 23 tiles in
  their real ratios, none overlapping, composer collapse, viewer and back to the same place, a template sheet; no errors).
- [ ] A Tạo ảnh template sent for real (paid) — `imagine.md`, "Home page".
- [ ] Chat summaries on Grok after the 60-second limit: few or no `timeout` rows in `usage_events` (purpose `summary`).
- [ ] Phone keyboard, safe areas and touch feel on physical phones — `imagine.md`, "Imagine (image generation)".
- [x] Style chip, owner queue and variations on the live site with real xAI calls (checked 2026-11-29 on `fd80848`).
  - **Queue:** three prompts sent in a row with Pixel; the feed showed "Đang chờ · thứ 1/2" and "Chờ N lượt phía trước".
  - **Cancel:** "Bỏ lượt" on the third removed it with no error. The other two ran in order and came back as pixel art,
    saved with `style: pixel` and the prompt unchanged.
  - **Variation:** "Tạo 1 biến thể" in the viewer closed it, showed "Pixel · Biến thể" on top, and returned a new angle
    of the same cat — `imagine.md`, "Style chip, owner queue and variations (2026-11-28)".
- [ ] Style thumbnails and the variation row on a real phone (touch, sheet, keyboard) — `imagine.md`, "Style chip,
  owner queue and variations (2026-11-28)".
- [ ] A restart while jobs wait marks them "chưa gửi đi" on the VPS (systemd restart with a real queue) — `imagine.md`, "Style chip, owner queue and variations (2026-11-28)".

## Frontend (`frontend.md`)

- [ ] The airy Settings of 2026-12-24 on a real phone and in Safari: the list and pages slide well, the grey placeholders
  appear only on a slow network, `inert` and `:has()` rules work, the keyboard does not cover the "Peto đang nhớ" box.
  Only Playwright Chromium has run it — `frontend.md`, "Airy Settings with grey placeholders".
- [ ] The motion polish of 2026-12-04 on a real phone and in Safari: the sidebar drawer slides in and out without a
  flash, the backdrop fades, the ⋯ menu, rename dialog, Sources sheet and error notice feel quick rather than slow.
  Only Playwright Chromium has run it — `frontend.md`, "Motion polish".
- [x] The Companion-style loading screen on the live site (checked 2026-12-02 on `4035d6e`, headless Chromium, PC and
  390 px, slowed to 90 KB/s with 200 ms latency). The splash painted about 0.1 s after the 2 KB stylesheet, the logo
  stayed in the same place when React took over, Comfortaa loaded, and there was no console or CSP error.
- [ ] The same screen on a real phone, and in Safari, which supports `@starting-style` only from 17.5 — `frontend.md`,
  "Loading screen like Companion (2026-12-01)".

- [x] The Peto-style 404 on the live site (checked 2026-12-02 on `4035d6e`, headless Chromium, PC and 390 px): status
  404, fonts and both images load, no CSP error, "Quay lại" returns to the previous page, and all four links open. It
  also showed the background repeating after one screen on phones, fixed on branch `fix-404-background` — `frontend.md`,
  "Peto-style 404 page (2026-12-01)".
- [ ] Live work indicator on real screens after deploy. Check that Machine Love - 1/2 at 16 and 20px still read as a
  face on a 1x laptop screen and on a phone. So far it has only been checked in Playwright Chromium at 1x and 2x —
  `chat.md`, "Live work indicator".

- [ ] G4.2: look at a real Chat answer with inline and display formulas (fractions, roots, sums) on desktop and phone after deploy; only a temporary Vite page was checked — `frontend.md`, "One KaTeX version (G4.2)".
- [ ] Chat image viewer touch feel on physical Android/iOS — `frontend.md`, "Frontend conventions".
- [ ] A live GitHub connection once the GitHub App and secrets are set up — `frontend.md`, "Frontend conventions".

- [ ] Library page with the owner's real documents and pictures: memory of making small pictures on the VPS, opening a document of an older "Thử lại" branch, phone size (checked live on 2026-12-25 on desktop: the Recent, Documents and Images tabs, small pictures in under 0.2 s each, opening a generated Word document, a file scrolling to its message) — `frontend.md`, "Library page".
- [ ] Left sidebar on a real phone and in Safari: long press opens the menu without selecting text or the system menu, the
  bottom sheet, scrolling a long list; and dragging to pin with a real mouse. Only Chromium was used — `frontend.md`,
  "Left sidebar".
- [ ] Page editor on a real phone: typing Vietnamese with the phone's keyboard (Telex, suggestions), the bottom bar above
  the keyboard, and selecting text. Only Chromium at phone size was used — `documents.md`, "Writing on the page".
- [ ] Typing Vietnamese on Windows with UniKey in the page editor, especially right after `/`, `**` and in the title.
- [ ] "Hỏi Peto" with real models beyond one short paragraph. Tried with Grok on 2026-12-24: rewriting a selected paragraph and a
  plain question, both right. Not tried: a list, table or formula selection, asking about the whole document (the
  `<page_edits>` JSON), Luna and Haiku (no second call there), and the box above a real phone keyboard — `documents.md`,
  "Asking Peto about the page".
