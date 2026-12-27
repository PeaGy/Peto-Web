# Admin and operations notes

Scope: Backend layout and ops tools, the `/admin` dashboard, configuration and the database.

Moved out of `CLAUDE.md` on 2026-11-12 (G0.2). Write new notes for this area here, not in `CLAUDE.md`. Current behaviour comes first, then the dated log, newest first.

# Current behavior

### Backend layout (2026-10-01)

Operational tools live in `backend/ops/`; see `deploy/OPERATIONS.md`. `deploy/update-companion.sh` (2026-11-16)
fetches the newest Companion AIRI build from the fork's GitHub Releases and switches to it without a restart
(`companion.md`, "Deploy"). `ops.backup` requires all writers stopped
(`--offline`), verifies archives and only restores into a new directory. Archives cover SQLite/uploads, not credentials.
`ops.report` aggregates existing timing/provider usage logs; optional rates are operator-supplied, missing usage is
not zero cost. Optional read-only DB aggregates cover Agent/TTS quota, not invoices. Startup configures the `peto_web`
INFO logger once; new timing fields carry only categorical outcomes, never user text/owner identifiers.
`peto-backup.timer` is enabled on the VPS (seen 2026-12-05: daily, 7 kept in `/home/ubuntu/peto-backups`). It runs at
03:30 Vietnam time since 2026-12-05 and, once an age public key is installed, also writes encrypted copies for another
machine to pull (see "Backups at night, encrypted copy for another machine").

See `backend/README.md` for the current directory map. `main.py` is the stable `uvicorn main:app` entry point;
`core/lifespan.py` owns startup. Feature routers and services live under `features/`, shared attachment/time/search
tools under `shared/`, SQLite schema and domain queries under `storage/`, and persona blocks under `prompts/`.
The old flat module names used in historical notes below refer to these feature modules; do not reintroduce flat shims
or import the bootstrap from a feature. `xai_auth.py` remains only as the existing `python -m xai_auth` CLI entry.

### Admin dashboard (`/admin`)

Built 2026-10-11. The owner chose an owner-only page with its own URL (not a Settings section) and picked the
"Tổng quan" mockup (four stat tiles, stacked daily cost by provider, outcome and p50/p95 cards, per-model table) over a
dense ledger and a narrative report. No per-account view, by the owner's call; Agent is included.
- **Data.** Logs only reach journald, so `core/usage_events.py` appends content-free rows to `usage_events` at the
  existing `model_usage` (`ai/xai.py`), `chat_timing` and `agent_timing` points: kind `call` or `turn`, surface,
  purpose (`chat`, `side` for title/memory/summary calls, `agent`, `compact`), service, catalog key and slug, outcome,
  timings, tokens. No owner, conversation id or text. `record` is synchronous, I/O-free and never raises; a lifespan
  task flushes every 5 s (shielded), prunes rows older than 90 days daily, and flushes on shutdown. The queue is
  bounded (oldest dropped and counted). Tests, benchmarks and ops commands never start it, so it stays off there.
  `get_provider` sets `provider.catalog_key`. Claude now reports cache reads as `input_tokens_details.cached_tokens`
  (summed over `pause_turn` requests) and Agent `done` usage carries `cached_tokens`; the CLI reads only
  `input_tokens`/`output_tokens`. No backfill command from journald exists yet.
- **API.** `GET /api/admin/overview?range=24h|7d|30d|90d` (`features/admin/`), `Cache-Control: private, no-store`.
  Non-owners and anonymous visitors get 404 before the range is validated. `stats.summarize` is pure: local-midnight
  day buckets (hourly for 24h) in `PETO_DEFAULT_TIMEZONE`, nearest-rank p50/p95 over completed turns only (first text
  over all turns), outcomes grouped complete/stopped/error/timeout/other, previous-period comparison only when data
  covers it. Missing tokens or prices are `null`, never 0; a provider with calls but no priced call gets `null` in
  `by_service`. Active accounts are one count from user messages plus Agent usage days.
- **Prices.** `PETO_COST_RATES_FILE`, same JSON and validation as `ops.report --rates` (slug → input/cached_input/output
  USD per million), reread on mtime/size change. Missing cached tokens price as uncached and are flagged. Grok is
  not in the rates file: since 2026-10-22 each xAI call stores xAI's own `cost_in_usd_ticks` (`usage_events.cost_ticks`,
  1 USD = 10^10 ticks, after cache discounts, tool calls included), which `stats.call_cost` uses for service `xai`
  (never `byok`); older rows stay "chưa có giá". An optional `long_context`
  tier (`threshold` plus the three prices) prices a whole call whose prompt, cache tokens included, exceeds the threshold
  (OpenAI >272K, Haiku 5.5 >100,000; `ops.report.token_cost` is shared). Claude cache writes (`cache_write_tokens`
  column, added to existing tables at startup) add 0.25 × input price, Anthropic's 5-minute write premium. A dated
  example file is in `deploy/OPERATIONS.md`.
- **Frontend.** `AppView` gained `admin`; `/admin` is served by the static fallback. `features/admin/AdminDashboard.tsx`
  is a lazy chunk mounted only while open; the account menu shows "Quản trị" only when `/api/auth/me` returns
  `is_owner`, and a non-owner on `/admin` is replaced to `/`. Charts are hand-written SVG measured to real width; the
  three provider colours passed the dataviz CVD validator on Peto's light and dark surfaces. Refetch keeps the old
  frame dimmed. The chosen range persists in `peto-admin-range`.
- **Tests.** `backend/tests/test_admin.py` (access, empty data, recorder privacy/overflow/failure/prune, chat and Agent
  rows, statistics, rates file), `test_claude.py` cache reads, `test_static_files.py` paths; frontend
  `AdminDashboard.test.tsx` and two `App.test.tsx` cases. A real-browser run against a mock backend with seeded events
  checked menu entry, F5/Back, tooltip, 90-day coverage, a new chat turn appearing after the flush, phone layout and
  the regular-account redirect.

### Weekly usage pool, step 1: measure only (since 2026-11-23)

The owner chose a weekly pool like Grok's Usage page over Flux-style fixed credits per call: a Peto call's cost varies
too much (last week an Agent step read about 157k input tokens, a chat call about 27k). Decisions: reset every 7 days,
Peto (Grok) counts because it spends the owner's xAI weekly limit shared with the Discord bot, and at 100% access is
blocked (step 2). Step 1 only measures.

- **Ledger.** `usage_ledger` (owner, time, surface, service, model, slug, tokens, cached and cache-write tokens, search
  calls, xAI `cost_ticks`, images) gets one row per model call and per Imagine job; no content. `core/usage_events.record`
  writes it for `kind="call"` when an owner is bound: an `owner=` argument where the caller already knows the account
  (Agent step and gateway, AIRI gateway) or the `usage_events.account(owner, surface)` scope around a Chat/Companion
  turn and its after-reply work (title, summary, memory). `charge_images` counts Imagine images. `usage_events` itself
  still has no owner. Rows flush with the same 5-second batch; retention 90 days; account deletion removes them (owner
  column).
- **Window.** `usage_windows(owner, started_at)`: the first use after a window has expired starts a new 7-day window.
- **Cost.** Computed when read, like `/admin`: xAI's reported cost, else the `PETO_COST_RATES_FILE` rates by slug;
  images use `PETO_USAGE_IMAGE_USD` (default 0.06 since 2026-12-25; 0 = counted but unpriced). A model missing from the
  rates file uses `features/usage/fallback_rates.py`, never 0; `/admin` still shows it as unpriced. Own-key (`byok`)
  calls stay out. `estimated = 1` marks a broken Agent call priced by estimate (`agent-gateway.md`, "Fair slots"). `PETO_USAGE_WEEKLY_USD` (default 5) is 100%.
- **Page.** `GET /api/usage` returns only percentages (total and per group: Trò chuyện, Peto Agent, Companion, Tạo
  ảnh), the window start and reset time, `unlimited` for `PETO_OWNER_ACCOUNTS`, and the count of unpriced rows; never
  dollar amounts. Settings → "Mức dùng" (`UsageSettings.tsx`, mockup A picked by the owner) draws one stacked bar,
  "47% đã dùng", "Đặt lại 20:00, thứ Ba 25/11" and "Đang đo thử, chưa giới hạn." Colour classes are prefixed
  (`usage-chat`…): bare `.chat`/`.imagine` are app layout classes with `flex: 1` and stretched the bar to 100%.
- **Step 2 (2026-12-10): limits.** See the next section. The Giọng Peto monthly allowance is unchanged and Giọng
  Peto characters are not in the pool. The Agent daily step cap was removed on 2026-12-11 (owner's call): Agent counts
  only against these limits (`agent-cli.md`, "CLI 0.33.10: usage instead of steps").
- Tests: `tests/test_usage_ledger.py`, `frontend/tests/usageSettings.test.tsx`, `browser-tests/usage-settings.spec.ts`.

### Weekly usage pool, step 2: limits, tiers and gifted resets (since 2026-12-10)

Why: in the week to 2026-12-10 one Google account (a friend of the owner) spent 33.52 USD of Grok through Peto Agent,
31.47 USD of it on 2026-12-05 (590 calls, some reading 300k tokens), and the owner's xAI weekly pool, shared with the
Discord bot, reached 97%. The owner estimates that pool at about 50 USD a week and uses Claude, not Grok, so the pool is
for Peto's users; only the bot and Claude's live checks need room. The daily Agent step cap did not help because a
step's cost varies more than tenfold.

- **Limits checked before every new turn** by `limits.check(owner)`, in this order: the **week** (the
  `usage_windows` 7-day window; 100% = `PETO_USAGE_WEEKLY_USD`, 5, or `PETO_USAGE_PLUS_WEEKLY_USD`, 15, for tier
  Plus), the **session** (`PETO_USAGE_SESSION_PERCENT`, 30, % of the week in `PETO_USAGE_SESSION_HOURS`, 5, like
  Claude's "Current session"; a session starts at the first ledger row after the previous one ended, derived from the
  ledger, no table), then the real Grok pool guard (below). The 40 USD rolling shared cap was removed on 2026-12-11
  (see the log). Unflushed in-memory ledger rows count. A running turn is never cut; only
  the next one is refused, so one turn can overshoot, like Claude. Owner accounts are never blocked;
  `PETO_USAGE_ENFORCE=0` goes back to measuring only.
- **Where.** `POST /api/chat` (Chat, Companion, Deep research) before any message is written, `POST /api/agent/step`
  before the daily step cap, the ph gateway `/api/agent/v1/responses` and `/search`, the AIRI gateway, and
  `POST /api/imagine` (after the idempotent replay check). HTTP surfaces answer 429 with the Vietnamese message,
  `Retry-After` and `X-Peto-Usage-Limit: session|week|global`. The two gateways answer OpenAI-style:
  `{"error": {"type": "insufficient_quota", "code": "usage_session|usage_week|usage_global", "resets_at": <unix>}}`
  with `x-should-retry: false` (Agent gateway) or `Retry-After`.
- **Messages.** Week: "Bạn đã dùng hết mức dùng tuần này. Mức dùng đặt lại lúc 13:00, Chủ nhật 13/12." (plus "Bạn còn
  lượt đặt lại trong Cài đặt → Mức dùng." when one is open); session: "…hết mức của phiên 5 giờ này. Phiên mới bắt đầu
  lúc …"; shared: "Peto đã chạm mức dùng chung của tuần cho mọi tài khoản. Bạn thử lại sau … nhé." Times in
  `PETO_DEFAULT_TIMEZONE`, date added only when not today.
- **Tiers** (`usage_tiers`, no row = `basic`): the owner sets them with `PUT /api/admin/usage/tier`. No payment. Shown in
  English like other apps (the owner's call, 2026-12-10): Free (`basic`), Plus, and Owner for owner accounts
  (`limits.TIERS`, `OWNER_PLAN`). `/api/auth/me` sends `user.plan`, and the sidebar account button shows it next to the
  name like Claude ("Peagy · Owner").
- **Gifted resets** (`usage_resets`): the owner grants one with `POST /api/admin/usage/resets {owner, days 1–30}`; the
  account sees it in `GET /api/usage` (`resets`) and uses it itself with `POST /api/usage/resets/{id}/use`, which
  starts a new 7-day window (and session) now. It does not lift the Grok pool guard.
- **`GET /api/usage`** adds `tier`, `tier_label`, `session {hours, started_at, resets_at, used_percent}`, `blocked
  {scope, resets_at, message}` and `resets`; `measuring` is now `not PETO_USAGE_ENFORCE`. Still percentages only.
  `GET /api/admin/usage/accounts` lists accounts used in 7 days, Plus or holding a reset, with week and session percent
  and the shared-cap percent. Research rows count under "Trò chuyện".
- **UI, mockup "Hai thanh"** (the owner's pick of three on 2026-12-10, after Claude's Usage page):
  - Settings → Mức dùng (`UsageSettings.tsx`, helpers in `usageView.ts`): plan ("Gói Free", "Gói Plus", "Gói Owner"), "Cập
    nhật lúc HH:MM" (reloads), a status line ("Đúng nhịp. Bạn sẽ tới lúc đặt lại vào chủ nhật mà vẫn còn dư." or "Đang
    dùng nhanh hơn nhịp tuần…" when the week is more than 5 points ahead of the elapsed share), two rows "Phiên hiện
    tại" and "Tuần này" with a bar (blue, amber from 80%, red at 100%), a "Bây giờ" tick and caption ("Bây giờ: 2 giờ 0
    phút / 5 giờ", "Bây giờ: ngày 5/7"), the group "Tuần này dùng vào đâu" with one row per part, "Lượt đặt lại" rows with "Dùng ngay", and
    the session rule. Owner accounts and measuring mode show no resets section.
  - Above the Chat composer (`UsageNotice.tsx`, rendered by `App.tsx` for signed-in accounts in the Chat view): a warning
    at 80% and 95% of the week (dismissible, remembered per window and level in localStorage `peto-usage-warn`), and a
    red-bordered notice when blocked, with the reset time and "Dùng lượt đặt lại" (week with an open reset) or "Xem mức
    dùng". While blocked, Send is disabled (`canSend`) and the identical 429 chat error is not shown twice. It reloads
    `/api/usage` when a turn starts or ends, on errors, when the tab becomes visible and at the reset time.
  - `/admin` → "Mức dùng theo tài khoản" (`AdminUsage.tsx`): name and provider, a tier select (Free/Plus; "Owner"
    for owner accounts), week bar and percent, session percent, reset time, open resets and "Tặng 1 lượt" (7 days); the
    header shows the shared-cap percent and "đang chỉ đo" when enforcement is off.
  - ph and the Agent CLI show the server message (ph's handling is a separate task in `peto-harness`).
- Tests: `tests/test_usage_limits.py` (12); frontend `usageSettings.test.tsx` (10), `AdminDashboard.test.tsx` (usage
  card), `browser-tests/usage-settings.spec.ts` (page and blocked composer, PC and phone).

### The real Grok pool (`features/usage/grok_pool.py`, since 2026-12-10)

Peto signs in to xAI with the Grok CLI's OAuth client, and that token reads the same numbers as grok.com's Usage page:
`GET https://cli-chat-proxy.grok.com/v1/billing?format=credits` (`PETO_GROK_POOL_URL`; found by reading the strings of
the owner's Grok CLI 1.0.106, whose `/usage` calls it) returns `config.creditUsagePercent`, `config.currentPeriod`
(`USAGE_PERIOD_TYPE_WEEKLY`, `start`/`end`) and `config.productUsage` (e.g. `GrokBot`). Not documented by xAI, so it may
change; any failure only shows "Chưa đọc được hạn mức Grok" on /admin and skips this guard. The plan itself is 46.15 USD
a week (`cursor.included_usage.weekly_cents: 4615` in grok.com `/rest/plan/profile`, read once in the owner's Chrome).

- Read inside the server with `XaiAuth().get_access_token()` like Imagine, never from another process: the server keeps
  the token in memory, so refreshing it elsewhere could leave the server with a revoked one.
- Cached 120 s (errors 60 s). The per-turn check uses `state(wait=False)`: a stale reading is used at once and the
  refresh runs in the background, so a turn never waits on xAI (only the very first reading after a restart is awaited).
- Guard: when the pool reaches `PETO_GROK_POOL_GUARD_PERCENT` (90; 0 = show only) every non-owner account is blocked
  until the pool's `end`, as scope `global` (code `usage_global` on the gateways): "Peto tạm dừng vì hạn mức Grok
  của cả web sắp hết. Bạn thử lại sau … nhé." Off when `PETO_AI_PROVIDER` is not `xai`.
- Alert mail: when every reading fails for `PETO_GROK_POOL_ALERT_MINUTES` (30) the server sends one mail through Resend
  to `PETO_ALERT_EMAIL` ("Peto không đọc được hạn mức Grok", with the latest error and what still limits accounts), and
  one more when a reading succeeds again. One mail per outage (Resend idempotency key from the outage start). Empty
  address or no `RESEND_API_KEY`: only a log line. The pool is read only when someone uses Peto or opens /admin, so on
  a quiet site the mail can come later than 30 minutes.
- `/admin` → "Mức dùng theo tài khoản" shows "Hạn mức Grok của cả web N%", the reset time, each product and the guard.
- Tests: six in `test_usage_limits.py` (the live reply shape, off without xAI, guard and owner, unreadable never blocks,
  stale reading not awaited, admin payload) and one in `AdminDashboard.test.tsx`.

### Security headers (`core/security_headers.py`)

Every response, including static pages and SSE, gets `X-Content-Type-Options: nosniff`, `Referrer-Policy:
strict-origin-when-cross-origin` and `X-Frame-Options: DENY` (the app never frames itself, printing uses a popup).
**Since 2026-11-20 the full CSP of the main site is enforced** (`Content-Security-Policy`, one header that also carries
`frame-ancestors 'none'`), controlled by `PETO_CSP_ENFORCE` (default on). The VPS logs from 15 to 20/11 had no report
outside `/companion`. If a legitimate source gets blocked, the log shows `csp_violation … mode=enforce`; set
`PETO_CSP_ENFORCE=false` and restart to go back to `Content-Security-Policy-Report-Only` without a code change (then only
`Content-Security-Policy: frame-ancestors 'none'` is enforced, as before). Browsers report to `POST /api/csp-report`
either way, which logs only `csp_violation directive=… blocked=<origin or keyword>
page=/<first path segment> mode=…` (no full URL, query, ids or samples; 16 KB body cap; at most 120 lines a minute per
process). Inline scripts in `index.html`/`404.html` are allowed by SHA-256 hashes computed from the served files and
refreshed when they change, never `'unsafe-inline'`. `'unsafe-eval'` is allowed because PixiJS 6 (Live2D) throws without
it; dropping it needs `@pixi/unsafe-eval` before the CSP is enforced. `script-src` also allows
`https://static.cloudflareinsights.com`: Cloudflare injects its Web Analytics beacon into every page served through
the proxy (its data goes to `cloudflareinsights.com`, covered by `connect-src https:`). `connect-src` allows any `https:` because own-key
voice and hearing providers are called from the browser, custom base URLs included. Middleware is pure ASGI (headers only,
bodies stream untouched).

When `PETO_AIRI_DIR` is set (to a build with an `index.html`), Companion is the AIRI build and `/companion` and
`/companion/…` responses (pages, assets and worker scripts) get a separate policy, `airi_policy`, that stays
report-only even when the main site enforces (its build still loads from `cdn.jsdelivr.net` and `huggingface.co`:
82 reports on the VPS from 16 to 20/11; the Companion side decides whether to allow or self-host them) (since
2026-11-15, at `/airi/` until package 5a); the rest of the site, `/api/companion/…` included, keeps the policy above.
Without it, the React Companion at `/companion` keeps the site policy. It is built from what
the AIRI stage-web build uses: the inline scripts of AIRI's `index.html` by hash, its inline `onclick` by hash with
`'unsafe-hashes'`, `'wasm-unsafe-eval'` (onnxruntime, Silero VAD) and `'unsafe-eval'` (`new Function` in the PixiJS and
onnxruntime bundles), `style-src 'self' 'unsafe-inline'`, `img-src`/`media-src` `'self' data: blob:`, `font-src 'self'
data:`, `connect-src 'self' data: blob:`, `worker-src 'self' blob:`, plus the Cloudflare beacon. It allows no AIRI cloud
host, no font CDN (`cdn.jsdelivr.net` stays reported until the fork self-hosts its fonts) and no blanket `https:`, so a
user who points AIRI at another provider from the browser shows up as `connect-src` reports. Reports from these pages
log `page=/companion`. The AIRI gateway's turns appear on `/admin` under surface `airi` (`companion.md`, "AIRI
Companion: `/companion/` serving and gateway").

### Stopping the server (`core/shutdown.py`, since 2026-12-25)

uvicorn waits for every open request before it runs the lifespan's cleanup, and an open Peto tab holds
`GET /api/chat/live`, a stream that never ends by itself. `shutdown.graceful()` wraps the lifespan's `yield`:
- **At once** (`on_stop`): the live streams close (`live.hub.close`); tabs reconnect by themselves. uvicorn already closes
  the Companion WebSocket (code 1012).
- **After `FINISH_SECONDS` (4)** (`on_deadline`): `stop_detached_turns()` cancels the chat turns still running. Each saves
  what it has as `interrupted` and ends its own stream. A turn that finishes earlier is saved as complete.
- **After `GRACE_SECONDS` (5)**: uvicorn cancels what is left (Peto Agent steps, Companion replies) and logs a
  `CancelledError` traceback for each. They get up to `CLEANUP_SECONDS` (3) to write their usage before the ledger closes.
- **Order matters:** never call `task.cancel()` twice on a turn. The second one breaks into the save, because an anyio
  shield does not stop asyncio's own `cancel()`; `stop_detached_turns()` therefore skips turns already being cancelled.
- The limit is set on uvicorn's config from inside the app (`running_server()` finds the server through its SIGINT
  handler), so a normal deploy is enough: nobody copies `deploy/peto-web.service` again. Keep the sum well under
  `TimeoutStopSec=20`.
- A new endless stream or long poll must close itself in `on_stop`, or each restart waits the full 5 seconds.
- `tests/test_shutdown.py` runs a real uvicorn on a temporary port, so a uvicorn update that changes these internals fails
  there.

### One main domain (`core/canonical_host.py`)

Peto answers on `peto.peagy.com` and the older `peto.pearto.shop`. The session cookie belongs to one domain, so signing
in on one leaves the other signed out. With `PETO_CANONICAL_ORIGIN=https://peto.peagy.com`, a browser opening a page on
any other domain (GET/HEAD, outside `/api/`, `Accept` with `text/html`) gets a 302 to the same path and query on the main
domain. Not redirected: every `/api/…` (Peto Agent, the Peto Harness desktop app whose base is still the old domain,
the voice machine, OAuth), requests that do not ask for HTML (`irm …/install.ps1`), other methods, and loopback hosts
(checks on the VPS). 302 rather than 301 so browsers do not cache it forever; unset the variable to stop. A malformed
value is ignored. It sits inside `SecurityHeaders`, so the redirect carries the same headers. The same setting makes
the one-line installer (`features/agent/install.install_origin`) write the main domain into the script, the wheel URL
and `peto_agent/default_server.txt`, even when `install.ps1` is fetched from the old domain; the `/docs/` install guide
shows `irm https://peto.peagy.com/install.ps1 | iex`. CLIs installed earlier keep the server saved at login (the old
domain), which still works because `/api/` is not redirected; the Peto Harness desktop app moves with its next release
(peto-harness repo).

### Configuration

`core/config.py` is where environment variables are read. Every numeric knob goes through
`_env_int` / `_env_float`, which clamp to a min/max so a bad value degrades instead of
crashing. When adding a setting: declare it in `core/config.py` **and** document it in
`.env.example`. Two exceptions exist: `XAI_API_KEY` is read directly in `ai/xai_auth.py`, and
`PETO_VOICE_WORKER_TOKEN` is read on every worker request in `features/voice/api.py` (see the voice relay below).
Variables that only a deploy script reads are documented in `.env.example` but are not in `core/config.py`:
`PETO_AIRI_RELEASE_TOKEN`, `PETO_AIRI_RELEASE_REPO` and `PETO_AIRI_DIST_ROOT` belong to `deploy/update-companion.sh`
(since 2026-11-16; the Companion AIRI build update, see `companion.md`, "Deploy").

`XaiAuth` prefers OAuth tokens (`backend/data/xai_tokens.json`), refreshes them on expiry,
and falls back to `XAI_API_KEY` if refresh fails or no token file exists.

Photos from the web (2026-12-27, `chat.md`): `PETO_WEB_IMAGES_ENABLED` (default on) turns them off for new answers,
`PETO_WEB_IMAGE_DIR` (default `backend/data/web_images`) and `PETO_WEB_IMAGE_CACHE_MB` (300) set the disk cache. The folder
can be deleted at any time: photos are fetched again. It is not part of backups. Addresses are signed with
`PETO_SESSION_SECRET`; stored messages keep the original address and are signed again when read, so changing the secret only
breaks photos on chats that were already shared (their snapshot keeps the old signature).

### Database

aiosqlite, WAL mode, connection per operation. `init_db()` creates tables with
`CREATE TABLE IF NOT EXISTS` and does schema upgrades **manually** via `PRAGMA table_info`
plus `ALTER TABLE` — there is no migration framework and no version table. Add a column the
same way, preserving existing rows. Every backend connection is opened by `storage.connection.connect()`, which turns
on `PRAGMA foreign_keys` when the connection opens (SQLite has it off by default, per connection, and ignores it inside
a transaction) and sets a 5-second busy timeout. Never open `aiosqlite.connect` elsewhere or toggle the pragma by hand;
`tests/test_sqlite_connection.py` scans for both. The one exception is `init_db()`, which opens
`connect(foreign_keys=False)`: rebuilding a table with `DROP TABLE` while foreign keys are on cascades into every child
row (the `users` rebuild would wipe `user_avatars` and `player_favorites`). The sync `ops/` tools use `sqlite3`
directly; `ops/purge_guests.py` turns foreign keys on itself.

Tables: `conversations`, `messages`, `attachments`, `users`, `user_profiles`, `user_avatars`,
`imagine_jobs`, `imagine_images`, `imagine_requests`, `agent_devices`, `agent_usage`, `voice_usage`,
`companion_memory_entries`, `companion_memory_state` (`companion_memories`, the old one-line notes, stays empty after the
startup migration; see "Memory (Brain)"), `companion_chats` and `companion_chat_messages` (chats of the AIRI Companion page synced
between devices, since 2026-11-17; `companion.md`, "AIRI Companion: chat sync between devices"), `companion_sync_users` (the
fixed sync user id of each account, since 2026-11-18, so a new `PETO_SESSION_SECRET` does not change it; all three were
`airi_*` until 2026-11-18)
(`features/voice/cloud.py` also creates its own `speech_budget` on first use). `users` is the only place mapping
a web account to a Discord ID.
`conversations.mode` (`chat` or `companion`) was added with the same manual migration; older rows
default to `chat`. `conversations.persona` (`assistant` or `roleplay`) was added the same way; older rows default to
`assistant`. Since 2026-10-18 only old conversations carry `roleplay` (read-only), and `roleplay_consents` is no longer
created (old databases keep it, unused).

# Dated log (newest first)

## The server stops without being killed (2026-12-25, branch `graceful-shutdown`)

The Companion session read the VPS log: 23 of 41 restarts in a week waited the full 20 seconds and ended in SIGKILL, with
the site down for about 21 seconds. See "Stopping the server". Measured with the VPS's own command, the mock provider and a
temporary database, the process capped at 22 seconds as systemd would:

| Open at the time | Before | After |
| --- | --- | --- |
| nothing | 0.2 s | 0.3 s |
| Companion WebSocket | 0.2 s | 0.3 s |
| one Peto tab | killed at 22 s | 0.3 s |
| a chat turn that never ends | killed, turn left `running`, no usage event | 4.4 s, `interrupted`, event written |

The WebSocket was suspected first and was never the cause. Not tried yet: a real restart on the VPS (Linux, uvloop). The
restart that brings this version in still stops the old one, so it takes 20 seconds one last time.

## Mail when the Grok pool cannot be read (2026-12-11, branch `grok-pool-alert`, built on `usage-drop-global`)

With the shared cap gone, nothing shared limits non-owner accounts while the pool cannot be read. The owner asked how
to be told; offered a server mail or Yui reading `peto-logs`, and picked the mail. `grok_pool._watch` runs after
each reading: it notes when an outage started, mails once after 30 minutes and once on recovery (see the Grok pool
section). A reading that parses but has the wrong shape now also logs a warning. Needs `PETO_ALERT_EMAIL` in the VPS
`.env`, which the owner sets. Tests: two in `test_usage_limits.py` (one mail after 30 minutes, none for a second
reading, a recovery mail, a new outage gets a new key; a short glitch or no address sends nothing).

## Shared cap removed, the real Grok pool decides (2026-12-11, branch `usage-drop-global`)

`/admin` showed "Mức chung đã dùng 85%" while the real Grok pool stood at 4%. The shared cap summed non-owner spend
over a rolling 7 days, so about 33.5 USD one account spent on 12-05/06 still counted, although the Grok pool had
reset at 21:11 on 12-09. At 100% it would have blocked every non-owner account with the real pool nearly empty.
Offered: align the cap to the Grok week, or drop it. The owner dropped it, since the real pool is read already.
`PETO_USAGE_GLOBAL_WEEKLY_USD`, `limits.global_state` and its cache are gone; `/api/admin/usage/accounts` no longer
sends `global`, and `/admin` only says "Đang chỉ đo, chưa chặn ai" when enforcement is off. Scope `global` and code
`usage_global` stay for the Grok pool guard. Trade-off accepted by the owner: when the pool cannot be read (token
error, xAI changes the endpoint) only each account's week and session limit remain. Tests: the old shared-cap test
became one where ten accounts spending 9 USD together block nobody and the admin payload has no `global`;
`AdminDashboard.test.tsx` checks the "Mức chung" line is gone.

## Owner accounts show "Owner", not "Pro" (2026-12-10, branch `usage-owner-label`)

The owner did not want their own account called Pro: it is not a paid plan. Picked "Owner" over no label or "Admin".
`limits.OWNER_PLAN` is now "Owner"; the sidebar shows "Peagy · Owner", and the Settings chip and the /admin owner row
say Owner. Free and Plus are unchanged.

## Plan names in English, next to the account name (2026-12-10, branch `usage-plan-names`)

The owner: no need to translate everything, follow what everyone uses. "Hạng Cơ bản" became Free, owner accounts show
Pro, and the plan sits next to the name in the sidebar account button like Claude ("Peagy · Pro"). Tests: one backend
(`/api/auth/me` plan Free → Plus → Pro), one App test and one browser screenshot (`usage-settings.spec.ts`).

## The real Grok pool on /admin and as a guard (2026-12-10, branch `grok-pool`)

The owner asked whether xAI's weekly pool could be shown on /admin. xAI documents no API for it. In the owner's Chrome,
grok.com's Usage page and `/rest/plan/profile` gave the plan size (46.15 USD/week) and the service names
(`grok_api_v2.GrokBuildBilling`), but only with the browser cookie. The owner's Grok CLI binary named the endpoint its
`/usage` uses; with the owner's go-ahead it was called once on the VPS with Peto's token after a one-word Chat turn made
the server refresh that token: HTTP 200, 1%, week 2026-12-09 14:11 → 2026-12-16 14:11 UTC, GrokBot 1%. Built as described
under "The real Grok pool". The test chat "Chào." stays in the owner's account.

## Reset labels always carry the date (2026-12-10, branch `usage-reset-dates`)

Live check after deploy: the week row read "Đặt lại 10:32, Thứ Năm" on a Thursday whose window resets the next
Thursday. The week row and the status line now use `dayLabel` ("thứ Năm 17/12"), and `/admin` says "Mức chung đã dùng
85%" (100% is the cap, as the owner asked). The live check also showed the shared cap at 85% on 2026-12-10: the
31 USD spent on 2026-12-05 stays in the rolling 7 days until about 2026-12-12 evening.

## Weekly usage pool, step 2: limits (2026-12-10, branch `usage-limits`)

Backend of step 2, described under "Weekly usage pool, step 2" above. Numbers are the owner's: 5 USD a week per
account (Plus 15), 30% per 5-hour session, 40 USD shared cap (about 80% of a ~50 USD Grok pool, leaving room for the
Discord bot and Claude's checks). Tiers and gifted resets were the owner's pick from Claude's and Grok's usage pages;
paid tiers and "usage credits" were left out because Peto takes no payments. UI: the owner picked mockup "Hai thanh"
of three ("Đồng hồ" with rings and a countdown, "Gọn" keeping the old card) and it was built the same day.

## Separate deploy account for the backup puller (2026-12-10, branch `backup-offsite-reader`)

Yui (the owner's Grok Bot) deploys and pulls the encrypted backups over SSH as `ubuntu`, which has passwordless sudo,
from a cloud machine shared by every bot in that xAI account. The owner asked Yui to move to a `peto-deploy` account
that may only run a root-owned `/usr/local/sbin/peto-deploy` (pull, install, build, restart, print the last 30 log
lines) and read `peto-backups-offsite`. Because `backup-peto.sh` runs with `umask 077`, new `.age`/`.sha256` files are
mode 600 and a default ACL on the folder would be masked off, so `grant_reader` runs `setfacl -m u:peto-deploy:r` on
each file while it still has its dot name; with no `peto-deploy` account it does nothing, and with the account but no
`setfacl` (package `acl`, not installed on the VPS on 2026-12-10) the offsite step fails loudly. Tests: two in
`test_operations.py`. The offsite folder moved from `/home/ubuntu/peto-backups-offsite` to `/srv/peto-backups-offsite`:
`/home/ubuntu` also holds the bot's `peto` folder, an old database copy and `backend/data/peto_web.db` (mode 644), so
giving `peto-deploy` even traverse access there would have let it read them. Yui proposed three more root-owned
wrappers in the same sudoers line, reviewed and approved the same day: `peto-companion-update` (runs
`deploy/update-companion.sh` as `ubuntu` with no arguments, then checks `127.0.0.1:8001/companion/`), `peto-bot-update`
(pulls and restarts the Discord bot `peto`, refuses while `ffmpeg` runs) and `peto-logs <peto-web|peto|peto-backup>
[1–300]`. Checked on 2026-12-10 with masked counts: no secrets or emails in the last 3000 lines of either service; the
bot's log has member Discord IDs and `peto-web`'s access log has client IPs, which Yui can therefore read. The VPS side (account, script, sudoers line, removing Yui's key from `ubuntu`) is Yui's job.

First night (2026-12-11): the `.age` pair of 20:31 UTC (03:31 Vietnam time; the file name carries the UTC date,
12-10) has `user:peto-deploy:r--` and Yui's 04:00 pull fetched it as `peto-deploy`. Yui's older 03:03 job "Sao lưu
database peto-web", a separate database copy pulled with `ssh peto-vps` as `ubuntu`, failed because that key was
removed, leaving a 0-byte file; its last good run was 03:01 on 12-10. Yui removed that job and the 0-byte file the same day.

## Backups at night, encrypted copy for another machine (2026-12-05, branch `backup-offsite-age`)

While surveying open-source projects, a read-only look at the VPS showed two problems with the daily backup:
- **It ran mid-morning.** The timer said `03:30` and the VPS runs UTC, so it ran at 10:30–10:40 Vietnam time and stopped
  `peto-web` for about 35 s (2026-12-05: 03:35:35 → 03:36:10 UTC); running chat turns are cancelled by the shutdown.
  `OnCalendar` now names `Asia/Ho_Chi_Minh`.
- **All copies were on the VPS** (7 archives, 1.3 GB in `/home/ubuntu/peto-backups`). A lost VPS loses the copies too.

The owner first suggested keeping copies on the machine of their Grok Bot "Yui" (xAI's always-on agent, which already
pulls and restarts Peto on the VPS over SSH). I asked Yui through the Grok Bot desktop app (computer use, 2026-12-05). It
answered:
- the machine has a 125 GB disk with 118 GB free;
- files survive restarts and weeks, but xAI sometimes replaces the machine and then drops build and cache folders, and it
  could not say what happens on a plan change;
- every bot of the account shares the machine, and it does not know whether xAI encrypts the disk;
- its SSH key to the VPS (user `ubuntu`) lives on that machine.

Since Yui can already reach everything on the VPS, an encrypted copy there adds little exposure and gives an off-VPS
copy for free. The owner agreed ("Làm đi").
- **`deploy/backup-peto.sh`.** After `ops.backup create` succeeds the script restarts the web first, then (only when
  `/home/ubuntu/.config/peto-backup/age-recipients.txt` exists) re-runs itself as `ubuntu` with `--offsite`. That
  encrypts the newest archive with `age -R` into `/home/ubuntu/peto-backups-offsite/<name>.zip.age`, writes
  `<name>.zip.age.sha256` (`sha256sum -b`, same format on Linux and Git Bash), and keeps the 7 newest pairs. Work files
  start with a dot, so a puller takes only pairs whose `.sha256` exists. No key file: logged and skipped, exit 0. `age`
  missing or failing: exit 1 with "Bản sao trên VPS vẫn tốt…", the web already running. `--offsite` alone encrypts the
  newest archive without touching the web (first test, or a rerun).
- **Keys.** Only the public key is on the VPS; the private key stays on the owner's PC (plus a spare in a safe place),
  never on the VPS or Yui's machine.
- **Privacy page** (`quyen-rieng-tu`, dated 5/12/2026): each backup is also encrypted and copied to another cloud machine
  run by xAI, only the operator holds the key, and that place also keeps only 7, so deleted data still disappears within
  about 7 days. The puller must prune to 7 for this to stay true.
- **Setup** is in `deploy/OPERATIONS.md`, "Bản sao mã hóa chép ra ngoài": the owner makes the key pair with `age-keygen`
  on Windows, installs `age` on the VPS (Ubuntu candidate 1.2.1), saves the public key, copies the new timer and reloads
  systemd, runs `--offsite` once, asks Yui to pull daily after 04:00 Vietnam time, and does one restore drill.
- **Tests** (`tests/test_operations.py`, with fake `systemctl`, `runuser` and `age` under bash): no key skips the step;
  the web starts before `age` runs; the new pair is written, the 8 older copies are cut to 7 and other files are left;
  a missing `age` exits 1 with the web running once; `--offsite` alone touches no service; the timer line names
  `Asia/Ho_Chi_Minh`. The real `age` binary was not run (not installed here or on the VPS).
- **Live setup, same day.** Yui pulled `3dd1163`, restarted the backend, installed the timer (NEXT 20:33 UTC) and saved
  the public key. The owner's key from `age-keygen` v1.4.0 (winget) is post-quantum (`age1pq1…`), which Ubuntu's `age`
  1.2.1 cannot use (support starts at 1.3.0). Yui installed the official v1.4.0 Linux build into `/usr/local/bin` after
  checking its SHA-256 against the GitHub release digest, and removed the apt package. `--offsite` then wrote the first
  pair (185 MB, recipient stanza `mlkem768x25519`). Yui pulls daily at about 04:00 Vietnam time into
  `/workspace/peto-backups`, checks `sha256sum -c`, keeps 7, and reports only failures.
- **Restore drill** (owner's PC): the `.age` file decrypted in 0.8 s; the zip was byte-identical to the archive on the
  VPS; `ops.backup verify` passed (310 files, 46 tables). The first `verify` run printed "Không hoàn thành…" with exit 1
  only because the success line could not be encoded on a cp1252 pipe (Git Bash); `PYTHONIOENCODING=utf-8` fixed it.
  The print sat inside the command's `try`, and `UnicodeEncodeError` is a `ValueError`, so an output-encoding error was
  reported as a failed backup operation.
- **Fixed the same day** (`ops/backup.py` `main`): the success line is printed only after leaving the `try`, and stdout
  is reconfigured with `errors="replace"`, so a non-UTF-8 console shows "?" instead of failing. Tests
  (`test_operations.py`): `verify` returns 0 and prints its success line on a cp1252 and a UTF-8 stdout; a broken archive
  still returns 1 with "Không hoàn thành…".

## Weekly usage pool, step 1 (2026-11-23, branch `usage-measure`, not merged)

See "Weekly usage pool, step 1: measure only". Last week's xAI reported cost was about 9.9 USD (Agent 5.33, Chat
3.15, Companion/AIRI 1.02, side calls 0.38), almost all the owner's; 2 of 19 accounts were active.


## CSP enforced on the main site (2026-11-20, branch `csp-enforce`, not merged)

Read-only check of the VPS journal (kept from 2026-11-15): 82 `csp_violation` lines, all `page=/companion` (AIRI:
`cdn.jsdelivr.net` script and connect, `huggingface.co` connect), none on the main site, none dropped. The main policy
is now sent as `Content-Security-Policy` behind `PETO_CSP_ENFORCE`. Checked on the mock stack serving the build with
the backend: login page, Chat with Mermaid diagrams and a table, Docs (Google fonts), `/download/`, Imagine, the React
Companion with Live2D and every Settings section, no violation; a script injected from `https://evil.example` was
refused and logged with `mode=enforce`. Playwright does not cover this: it runs on Vite's dev server, which sends no
CSP. Backend tests run both modes, and the AIRI pages in both.


## One main domain (2026-11-17, branch `canonical-domain`, not merged)

The owner kept getting signed out when switching between `peto.pearto.shop` and `peto.peagy.com` (each domain has its
own cookie; since 2026-11-13 each also has its own OAuth callback, and the server never revokes sessions). Current
behaviour is under "One main domain" above. Takes effect only after `PETO_CANONICAL_ORIGIN` is set on the VPS.
Tests: `tests/test_canonical_host.py`.

## CSP: Cloudflare Web Analytics beacon (2026-11-13, branch `csp-cloudflare-insights`)

First production read after deploying G3.4 and G3.2 (`8838767`): enforced headers present through Cloudflare on `/`,
`/chat/…`, `/docs/` and `/api/health`; the only `csp_violation` lines were `script-src-elem
blocked=https://static.cloudflareinsights.com` on `/`, `/docs`, `/download` and the 404 page. Cloudflare injects that
script at the edge, so the local stack never saw it; it is now allowed in `script-src`. No errors in the journal since
the deploy. Not yet browsed live while signed in: Chat, Companion (Live2D, player), Imagine.

## Security headers, CSP report-only (G3.4) (2026-11-13, committed on branch `g3.4-security-headers`, not deployed)

Audit package G3.4; current behaviour is under "Security headers" above. Checked with a local production-like stack
(the backend serving `frontend/dist`, mock provider, temp data, a seeded test account): Chat (link chips, the `__sodo__`
diagrams, a table, Word and slide previews), Companion (Live2D stage, settings, a message, the YouTube player playing a
pasted link with `iframe_api` and the embed), Imagine (a mock image), Docs (index and an article), Download and the 404
page produced no report after `'unsafe-eval'` was added for PixiJS; a deliberate image from `example.org` produced the
expected `csp_violation directive=img-src blocked=https://example.org page=/chat mode=report` line. Before enforcing:
read the production journal for `csp_violation` for a while, then decide on `@pixi/unsafe-eval` and on narrowing
`connect-src`. Tests: `tests/test_security_headers.py` (headers on pages, API and SSE; streaming intact; hashes follow a
new build; content-free report logging for both report formats; size, parse and rate caps; the real app).

## One SQLite connection helper (G3.1) (2026-11-12, committed on branch `g3.1-sqlite-connect`, not deployed)

Audit package G3.1. `storage.connection.connect()` passes a `sqlite3.Connection` subclass as `factory` to
`aiosqlite.connect`, so `PRAGMA foreign_keys=ON` runs before any transaction, plus `timeout=5.0` (the sqlite3
default, now explicit: `busy_timeout` 5000 ms). The ten hand-written `PRAGMA foreign_keys=ON` lines in async code are
gone (`features/chat/conversations.py` ×2, `storage/avatars.py`, `storage/chat_turns.py` ×2, `storage/conversations.py`
×2, `storage/documents.py` ×2, `storage/imagine.py`); `features/voice/cloud.py` now opens through `connect(path=DB_PATH)`
(the parameter keeps its tests' separate speech-budget file working). `ops/purge_guests.py` keeps its own pragma.

Every `DELETE` on a parent table, checked before the change:
- `conversations` (`storage/conversations.delete_conversation`) and `chat_documents` (`storage/documents.delete_document`),
  and `messages` in `features/chat/conversations.py`: foreign keys were already on there; unchanged.
- `messages` in `storage/cards.py` (deleting one Companion message): foreign keys were off, so its `chat_lineage` row
  stayed behind; it is now removed with the message, which is what the lineage table is for.
- `imagine_jobs` (`storage/imagine.py`, three delete paths): the old pragma came after `BEGIN IMMEDIATE`, where SQLite
  ignores it, so it never took effect. Each path already deletes `imagine_images` by hand, so the result is the same.
- `projects` (`storage/projects.delete_project`): foreign keys were off; the explicit `DELETE FROM project_files` stays,
  and the cascade now does the same.
- `users`: only `ops/purge_guests.py` (already on) and the schema rebuild in `init_db` (kept off, see above).
- No `INSERT OR REPLACE` touches a parent table (the only one is `chat_contexts`, a child). Inserts of child rows whose
  parent is missing now fail with `IntegrityError` instead of leaving orphans. Checked: project files, Chat messages and
  Companion summaries check the parent in the same transaction; generated images are saved while their job is
  `queued`/`running`/`saving`, which `delete_imagine_job` refuses to delete (a failed insert also removes the file);
  avatars and favourites belong to an owner that `upsert_user` created at sign-in.
- Existing orphan rows in a production database are not checked or removed by this change (`PRAGMA foreign_key_check`
  on the VPS would list them). 2026-11-13: the owner ran it on a backup copy of the VPS database: 0 orphan rows.

Tests: `tests/test_sqlite_connection.py` (5): pragmas on every connection, still on inside `BEGIN IMMEDIATE`, an orphan
favourite is rejected, a source scan for stray `aiosqlite.connect` / `PRAGMA foreign_keys`, the old-`users` rebuild
keeps avatar and favourite rows (fails if `init_db` opens with foreign keys on), and a project delete cascades its files.
