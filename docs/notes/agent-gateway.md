# Agent gateway and Peto Harness notes

Scope: Peto Harness (ph, the desktop app forked from DeepSeek Harness), the `/api/agent/v1` gateway, the `/download/` page, desktop auto-update and Agent web search.

Moved out of `CLAUDE.md` on 2026-11-12 (G0.2). Write new notes for this area here, not in `CLAUDE.md`. Current behaviour comes first, then the dated log, newest first.

# Dated log (newest first)

## Interrupted Chat, research and Companion calls are charged (2026-12-25, branch `charge-interrupted`, not merged)

Same idea as for Agent below. In 30 days on the VPS only 3 of 196 Chat calls and 1 Companion call had no token count, so
this closes a way around the limits rather than recovering money.

- **Rule.** A call without a reported token count is charged by estimate when something had arrived (text, thinking, tool
  arguments), or when the user pressed Stop. An error, a timeout or a server shutdown before that costs nothing. Titles,
  summaries, memory and Player checks (`tools_enabled=False`) and calls with the user's own key are never charged.
- **Why the call was cut** is not visible where the model is called: Stop, a timeout and a shutdown all arrive as a
  cancellation. `usage_events.account` yields a dict, `turn_control.stop` marks it (`mark_stopped`) before cancelling,
  and `_ResponsesRun._partial_usage` (`ai/xai.py`, used by Grok, Luna and Haiku) reads `user_stopped()`. Pressing Dừng in
  Nghiên cứu sâu cancels only the running searches, so it uses `usage_events.stopping()` around them.
- **One ledger row per call.** Chat passes `estimate=` to `record("call", …)`, so the row also holds `search_calls`; the
  admin page still sees empty token fields. Companion uses `charge_partial(…, search_calls=)`.
- **Web searches.** `search_calls` was stored but never priced, so Luna and Haiku searches were free. The new ledger column
  `billed_searches` holds the searches to charge, and `limits.row_cost` adds the published price (`fallback_rates.SEARCH`:
  xAI 0.005 USD, OpenAI and Anthropic 0.01 USD each). It is empty when `cost_ticks` is known: xAI's amount already
  includes searches. `ai/base.billed_searches` counts only `search` actions that did not fail; opening a page is free.
  Rows written before this column stay empty and are never charged again: their `search_calls` were inflated.
- **Searches are counted per call.** `search_ids` lives for the whole turn (the search reminders need it), and every
  round used to record its full size, so a second round repeated the first round's searches on the admin page and in the
  ledger. `call_searches` holds the new ones only. Rows written before this fix keep the inflated numbers.
- `response.incomplete` and `response.failed` in Chat now keep the token count the provider reports.
- Companion cannot tell a user's Stop from a closed tab or a shutdown: all three are charged, as in Agent.

## Memory ceiling for request bodies (2026-12-25, branch `agent-body-budget`, not deployed)

A second review by the other session pointed out that waiting requests cost memory. Measured on a local gateway with a
fake model: 20 requests of 20 MB held about 800 MB, twice their size, and 60 peaked at 1.1 GB although 40 of them were
refused, because the whole body was read first. A gzip body of 20 KB is enough to make 20 MB. The VPS has no swap.

- `core/body_budget.BodyBudget` counts decompressed body bytes of every request being read, waiting or running:
  128 MB per account (`PETO_AGENT_OWNER_BODY_MB`), 512 MB in total (`PETO_AGENT_TOTAL_BODY_MB`). One request may still
  be 32 MB. 128 = 4 slots x 32 MB: with less, a free slot could still be refused.
- One instance, `request_bodies` in `features/agent/api.py`, is shared by `/responses`, `/search`, `/step` and the AIRI
  gateway. Chat does not use it: attachments are uploaded separately there.
- **A place is taken before the body is read**, at most 20 per account (its slots plus its queue). Only bytes
  that arrived are counted. `Content-Length` only refuses early when the body cannot fit now: counting it let four
  accounts fill the whole ceiling by declaring 32 MB and sending one byte (found in review, same day).
- **A body that goes silent for 30 s** (`PETO_AGENT_BODY_IDLE_SECONDS`) gets 408 and gives its place back. There is no
  limit on the total time: 50 KB/s must still be able to send a large step. ph resends a 408 by
  itself because the code `request_timeout` contains "timeout" (checked with its real error mapping): keep that word.
- **An account holding at most 4 MB after the addition skips the total ceiling** (`SMALL_BODY_BYTES`), so a few accounts
  that fill it, for example with slow gzip bodies, cannot shut out everyone else. The total can therefore pass 512 MB by
  4 MB per other active account. The sum after adding is checked because one gzip chunk can grow to 32 MB at once.
- Over the ceiling: 429 `rate_limit_exceeded`, `Retry-After` 4. ph resends it by itself. `/step` answers a plain 429.
- The place is given back when the model call ends (`Hold.keep_until`), or at once on an error or a disconnect,
  including while the body is still being read (499). `/search` gives it back before it waits: its body is at most 64 KB
  and ten searches of one step must not take the places of the steps.
- The count is body bytes, not real memory. Building the provider request adds a copy that was not measured (fake model).
- Same measurement on the new code: 20 or 60 requests of 20 MB from one account leave 6 in memory, +135 MB, peak
  +220 MB; the rest get 429.
- An account with four very large calls running cannot queue many more of that size: ph then resends after 4 s, at most
  5 times. Steps in the server log are far smaller (about 90k tokens on average), so this needs many pictures at once.
- `deploy/peto-web.service` has `MemoryMax=3G` as the last line of defence. It is only the template; the owner applies it
  on the VPS.

## Fair slots per account, and broken calls are charged (2026-12-25, deployed the same day)

A review by another session, checked here, found that one account sending 10 calls made every other account get 429, and
that several ways of using Agent were never charged. None of the 1,058 steps in the server log had hit the queue limit.

- **Slots** (`core/rate_limit.FairAdmission`, for `/responses`, `/step` and `/search`): each account runs up to 4 calls
  and has its own queue of 16; 6 calls run in total. A free slot goes to the waiting account that runs the least. The
  shared queue limit (48) never refuses an account that has nothing waiting. ph runs up to 8 subagents at once, so a
  limit of 2 or a short queue would fail them. `/search` has its own slots (4, 3 per account): ph sends up to 10
  searches at once and does not retry a refused one.
- **Waiting happens before the stream opens** (`_first`). ph reads the HTTP status to decide on a retry; the same error
  inside a stream (`server_error`, `usage_session`) stops the turn. So the queue wait is capped at 45 s, and
  `FIRST_EVENT_SECONDS` starts only when the call has a slot. Keep the sum under Cloudflare's 100 s.
- **`Retry-After` on a busy answer must stay under 10 s**: ph gives up at once on a longer one.
- **Leaving frees the slot.** Until headers are sent Starlette does not watch the connection, so `_until` polls it. Before,
  a stop before the first text held the slot 14 s more, and an abandoned search ran to its end. `_until` looks at the
  result once more before it raises TimeoutError: an event that landed during the last `is_disconnected()` was lost, and
  when it was the final one the stream pinged forever (fixed on `agent-body-budget`).
- **The usage limit is checked again** when a call had to wait for its slot.
- **Broken calls.** Tokens the provider still reports (output limit reached) are recorded as usual, `complete = 0`.
  Otherwise a call that had answered, or was stopped by the user, goes into `usage_ledger` by estimate
  (`partial_usage.py`, without the `anthropic_*` copies, which repeat text and hold signatures), marked `estimated`; an abandoned search costs the measured average, 0.037 USD. Calls that failed
  before any answer, and calls that never got a slot, cost nothing.

Installed ph and `peto` versions need no change. ph still ignores `x-should-retry`, so it resends a 502 five times. Chat
turns stopped midway were still not charged then (see the section above). Deploy: the new `estimated` column and `usage_carry` table are
added at startup. Tests: `tests/test_agent_fair_use.py`, `tests/test_rate_limit.py`. Not tried with a real model.

## Claude keeps its thinking between steps, and thinking text for every model (2026-12-24, deployed `fb2ab6d`)

Branch `agent-thinking-text`. The owner asked whether the web's thinking text (`chat.md`, "Thinking block like Claude,
and thinking text from Luna and Haiku") should reach Peto Agent. The CLI session answered yes and found the first bug.

- **Claude lost its thinking without any error.** `build_messages` (`ai/claude.py`) restores a turn's original blocks,
  thinking included, only when the items after the reasoning item are the ones the server returned, and it compared them
  with `==`. pi-ai (ph and `peto`) rebuilds those items: it adds `status` and `id` to messages, empties `annotations`
  and rewrites tool arguments with `JSON.stringify` (no spaces). So nearly every step through `/api/agent/v1` dropped
  the thinking block, and the old Python CLI (`/api/agent/step`, items returned as they were) did not. `_same_item` now
  compares meaning: role and text for a message; `call_id`, name and parsed arguments for a call. A real change still
  drops the thinking, and the `anthropic_prefix` check is unchanged, so a signature is only sent with its own prefix.
  Expect some more input tokens per Claude step.
- **Thinking text is now requested** in `_responses_step(summary=…)`: `"titles"` for Haiku and Sonnet, `"auto"` for
  Luna, Terra and Sol (not at effort `none`), nothing for Grok, which sends its own. If OpenAI answers 400/403 naming
  the summary, the step is sent again without it (web search kept) and that model is not asked again until a restart
  (`_no_summary`); `ClaudeClient` already had the same fallback. OpenAI's summary parts are separated by a blank line.
- An empty summary is a normal step. Luna often returns none (see `chat.md`); do not treat it as an error.
- What the apps show: `peto` keeps thinking hidden behind Ctrl+O, and its status line reads only `**bold**` headings;
  showing Claude's plain lines there is the CLI session's part (1.0.2). Not looked at in the ph app.
- Tests: `test_claude.py` (two tool steps rewritten like pi-ai, with the simulated signature check; changed history),
  `test_models.py` (request, separator, refusal). The `agent_haiku` entry of `unchanged_requests.json` gained
  `display: "titles"`, nothing else.
- **Live, 2026-12-24**, through a `peto` 1.0.2 test build (the owner allowed one task per model):
  - Haiku at high effort, 5 steps (read three files, edit one, answer): no 400, titles in steps 1 and 4, partly English.
    Cache writes per step were 16662, 327, 249, 252 and 742 tokens. The two steps that follow thinking wrote more than
    the others (327 and 742 against about 250), which fits the thinking being sent back. The log does not record requests.
  - Luna at high effort: right answer, empty summary, no error.

## The agent is told when a usage limit is nearly used up (2026-12-24, not deployed)

The gateway checks the limits before every step, so a long job could stop halfway through an edit, and the model never
knew. Now it gets one notice: finish the piece in progress, leave the files working, and end by saying what is done and
what remains. Text: `prompts/usage.py`, kept out of `prompts/agent.py` because `peto-cu` bundles a copy of that file. It
covers ph and the Rust `peto`; `/api/agent/step` is unchanged.

- **When** (`features/usage/limits.gate`): what is left of the session or week covers fewer than `NEAR_STEPS` (8) steps,
  at the average price of the account's last 5 Agent calls. Percent (90%) decides only when no recent call has a price. A
  fixed 90% would stop work too early on the weekly pool and too late in a long session. For the shared Grok pool: 1
  point before the guard. The owner's accounts are told only at 99% of the real Grok pool, and only on Grok.
- **Where** (`features/agent/usage_notice.py`): a user-role item right after the last tool result. Only a request that ends
  with a tool result gets a new one, so compaction, titles and a user's first message do not.
- **Do not move it between steps.** The app does not store the notice, so the server remembers it by the `call_id` before
  it and puts it back at the same place in later steps. Otherwise the history changes in the middle on each step: the
  prompt cache misses just when the limit is nearly gone, and Claude's signed thinking blocks are dropped. Each limit is
  announced once per conversation. The memory is process-local (1,000 entries); a restart costs one cache miss.

A single large step can still use up what is left before or right after the notice. Deploy: restart the backend; no
migration, no frontend build, no new app version. Tests: `tests/test_usage_notice.py`. Not tried with a real model.

## The app's persona names the real model (2026-12-24, not deployed)

ph's persona says "powered by the {{model}} model", and `{{model}}` is the catalog key, so the agent only knew it ran
"peto". Asked which model it is, it searched the guides and the web and answered without naming Grok. `_name_model` in
`features/agent/gateway.py` now replaces that phrase with the real vendor and model, for example `powered by xAI's
grok-4.7 model (listed as "Peto" in the app)`. Instructions without the phrase stay unchanged, and nothing else is
added to the app's prompt. It covers the app and the Rust `peto`; own-key models do not use this gateway. If ph changes
the wording of its persona, change the phrase here too. Deploy: restart the backend. Not tried with the real Grok.

## Screenshots upload as compressed images (2026-12-14, not deployed)

On 2026-12-14 a Computer Use turn took 135 s: the tools needed 8.5 s and the model about 18 s; the rest was uploading the
conversation, 2.1 MB gzipped per step and almost all of it images, over a slow path from the owner's network to
Cloudflare (about 50 KB/s; the VPS and tunnel were fast). ph's `llm-peto-account` now caps each request image at 256 KB
(`requestImageMaxBytes`), which turns large screenshots into WebP. `features/agent/gateway_images.py` follows:
- For Grok, WebP becomes JPEG (quality 92, 4:4:4) instead of PNG: about a third of the size and time. A window screenshot
  with only its rounded corners transparent (at most 1% of the pixels) is put on white first; WebP with real transparency
  and GIF still become PNG. The other services get the image as sent.
- Conversions are remembered up to 64 MB instead of 24 entries. With 24, a session with more images converted every one
  of them again on each step.
Deploy before the ph build that compresses (an older Peto Web still works, only slower): restart the backend; no
frontend rebuild, no migration. Tests: `tests/test_gateway_images.py`. Not run against the real Grok.

## Update feed serves the `develop` channel (2026-12-14, not deployed)

DSH 0.3.0 renamed the app's "Development" update channel from `nightly` to `develop` and keeps `nightly` as a separate,
locked channel. `features/agent/desktop_update.py` now answers `develop.yml` with the same newest release as
`stable.yml` and `nightly.yml`; older installs still ask for `nightly`. Builds default to `stable`, so only people who
pick Development need it. Deploy this before publishing the first ph build on 0.3.0: restart the backend, no frontend
rebuild, no migration. Test: `tests/test_desktop_update.py`.

## Download page in Terax style (2026-12-01, not committed)

The owner pointed at terax.app (source: crynta/Terax-website, Apache-2.0) as the look they want for `/download/` and
picked "Như Terax" out of three live mockups (Như Terax, Kể chuyện, Bento; the mockup surface was deleted after the pick).
Layout and section order follow Terax; no Terax asset, screenshot or text was copied.
- Page (`Download.tsx`): fixed full-page wave background; hero with a version pill ("v0.2.2-rc.5 · bản mới nhất", linked
  to the release notes, "Bản xem trước" when there is no release), a headline whose second line types and deletes Peto
  tasks (`Typed`; screen readers get the full sentence from a hidden `.dl-sr` span; motion off holds "sửa lỗi build."),
  the split download button with its menu plus "Xem trên GitHub" (repo derived from `releases_url`), meta line; a band
  of three stats (3 models, 0 API keys, 3 permission modes); "00 Xem thử" with a real screenshot; four numbered
  feature rows 01–04 (`FeatureRows` in `Showcase.tsx`) with text on one side and a framed screenshot on the other,
  alternating; "05 Cài đặt" (three steps, SmartScreen sketch, CLI card still at `#cli` for the menu); "06 Hỏi đáp"
  (five `<details>`; the old "Có bản mới thì sao?" card became the update answer with the all-releases link); closing
  CTA; footer credit adds "nền sóng từ React Bits". Header links: Tính năng, Cài đặt, Hỏi đáp, Hướng dẫn, Có gì mới
  (Peto Web moved to the footer only). The pausable demo cards, the HTML app replica (`AppPreview`, `petoMark.ts`) and
  their CSS are gone.
- Screenshots (`frontend/public/download-assets/*.webp`, 1600×1000, dark, quality 86, 30–100 KB each) are real ph
  0.2.2-rc.5.20261127.1 captures made on 2026-12-01 with the owner's go-ahead: the installed app was launched a second
  time with `DSH_HOME` and `--user-data-dir` in a scratch folder (so no real sessions show and the owner's open app was
  untouched; the single-instance lock is per user-data dir) and `--remote-debugging-port`, driven over CDP with
  Playwright, viewport 1280×800 at 125%. The owner approved the device sign-in; the Windows folder picker was filled
  through UI Automation (`WM_SETTEXT` on edit 1152, `BM_CLICK` on button 1). Demo project: a tiny Node 24 TypeScript
  bookshop with two failing `node --test` tests (quantity not multiplied, percent discount used as a factor); Peto (model
  Peto) fixed both in 57 s and 5 steps. Under `C:\` the Workspace Write sandbox could not write and asked to repair
  ACLs (rejected); under the user profile it worked, but `node --test` still needs to spawn, so Peto asked for one
  danger-full-access run of `npm test` — that prompt is the 04 screenshot. Files: `xem-thu` (finished session),
  `thu-muc` (Review panel, one-column diff), `lenh` (expanded `npm test` output, 5/5), `tai-khoan` (Settings → Account
  of the owner's account: 1986/2000 steps and owner-only Terra/Sol in the steps table; the owner chose to keep it
  as is), `quyen` (Waiting for approval).
  The scratch copy was signed out afterwards so Peto Web revoked its device. To retake: same flow, new demo project.
- Waves (`waves.ts`): the LineWaves shader of React Bits (Copyright 2026 David Haz, MIT + Commons Clause; Terax uses the
  same component), ported to plain WebGL 1 with no library. Full licence text in `waves.LICENSE.md`; the Commons Clause
  allows use as part of a website but not selling or redistributing the component on its own. Peto changes: two colours
  across instead of three averaged, alpha from the squared level so dark ink lines work on the light theme,
  sign-preserving `pow` (negative bases otherwise draw differently per GPU), one canvas per mount (a canvas whose
  context was released cannot be reused, and StrictMode mounts twice), device pixel ratio 1, paused while the tab is
  hidden, still frame when motion is off, no-op without WebGL (jsdom). Dark: white to pale pink at brightness 0.17;
  light: ink to rose at 0.2. Soft radial scrims behind the hero and closing text keep it readable over bright waves.
- Motion (`scrollMotion.ts`): reveals unchanged; every `data-lean` element (the five screenshot frames) tilts
  4° when it enters, 0° mid-screen, −2° as it leaves, and fades in over the first 18% (values from Terax's
  ScreenshotFrame). The old first-900 px tilt and the closing glow were removed. The hero CTA wrapper sits at
  `z-index: 2`: each reveal animation makes its own stacking context, and without it the download menu drew under the
  next block.
- Checked with a mocked release in headless Chromium (SwiftShader WebGL): 1440×900 dark and light, motion off, and
  390×844 phone (no horizontal overflow, no console errors). `tests/Download.test.tsx` covers the pill, GitHub link,
  screen-reader headline, motion-off hold and the update answer; the demo pause test went with the demo cards.

## Gzip request bodies on the agent endpoints (2026-11-22, not deployed)

A long ph session (33 turns, about 120,000 tokens per step) failed one turn at 21:36–21:43 with `Connection error`
(`TRANSPORT`) after five retries. VPS logs (read over `ssh peto-vps`): 18 steps from 21:25 to 21:36:30 returned 200;
then cloudflared logged `Incoming request ended abruptly: context canceled` for `/api/agent/v1/responses` and uvicorn
`ClientDisconnect` inside `_read_body`, three times, while small GETs from the same IP kept answering. Peto Web was not
restarted and the load was idle, so the large uploads were cut between the app and Cloudflare. The same cloudflared
error hit `/responses` 7 times on 11-09, 3 on 11-11, 7 on 11-12 and 4 on 11-22.
- `features/agent/api.py` `_read_body` (shared by `/step`, the gateway and the AIRI gateway) reads
  `Content-Encoding: gzip`: the limit applies to the compressed and the inflated size (a small body that inflates past
  it is refused while inflating, 413), a broken, truncated or trailing-data gzip body answers 400 `BAD_GZIP`, any other
  encoding 415 `BAD_ENCODING`; plain bodies behave as before. Test: `test_agent_gateway.py`
  "reads gzip bodies within the same limit".
- ph `5671a72ac6` compresses every model request body of 16 KiB or more. **Deploy Peto Web before publishing a ph
  build that contains it**: an older Peto Web reads the gzip bytes as JSON and answers 400.

## DSH 0.2.2-rc.3 merged into ph; update status window (2026-11-17)

ph `peto` merged upstream `dsh-v0.2.2-rc.3` (merge `dc1091cd5a`, on `peto` from `2d6ed96254`; details in ph `PETO.md`).
The release built from it is v0.2.2-rc.3.20261117.1; the version keeps upstream's `0.2.2-rc.3` and is newer than every
`0.2.2-rc.1.*` build, so installed apps update to it.
- Account: upstream's account service became one concrete class with Remote namespace `account`. ph's
  `dsh-peto-account` now binds the same service key and namespace without Remote methods of its own, and the base
  bundle has the typert loader register DeepSeek's account descriptors, which call the Peto service. Notifications are
  empty. Peto Web needs no change: the plugin still calls `/api/agent/device/*`, `/api/agent/me` and
  `/api/agent/logout`.
- Upstream's web search and fetch billing can use "the signed-in account" for DeepSeek's own search; the Peto token is
  never sent there, because the Peto account resolves its token only for Peto Web URLs.
- Update window: ph first switched updates to the full installer window (`8c687c8fa2`; on test build
  .20261117.2 the window showed for the whole install and the app reopened 1 s after it). DSH rc.2 had added a small
  status window for silent updates, which ph's change kept from showing; the owner chose DSH's window, so ph reverts
  its change (`69bea0b2c4`). The window's title was hardcoded "DeepSeek Harness"; ph `2781a91ec0` names it Peto Agent.
- Checked on the owner's machine, running the rc.3 installer as an update runs it (`--updated /S --force-run`) over
  .20261117.2: the status window showed from 19:06:08 to 19:07:45, the app reopened by itself at 19:07:47 on
  rc.3.20261117.1, still signed in, Settings → Account showed the steps card, and the update check said up to date.
  That build still had the "DeepSeek Harness" title; the release is rebuilt with the Peto title.

## First real auto-update and the domain move (2026-11-17)

ph `4f9f86ec53` moved the app to `https://peto.peagy.com` (bundle `server`/`baseURL`, packaging `.env.windows` policy
origin and therefore the update feed) and added `formerServers` to the Peto account plugin, so a sign-in stored for
`peto.pearto.shop` is rewritten to the new origin at mount instead of deleted. Release v0.2.2-rc.1.20261117.1 was the
first update delivered through the feed, to the owner's installed .20261107.1 (which still polls the old domain).
- First try failed: DSH runs the installer silently (`quitAndInstall(true, true)`); extracting 1.1 GB into
  `Peto Agent.new-{guid}` took ~55 s with nothing on screen, the owner reopened the app after 44 s, and the final rename
  of the old folder (`installer-directories.nsh`, 10 retries over ~11 s) failed on the folder the running app held.
  The old version stayed; the complete new copy was left in `.new` (silent mode skips `.onGUIEnd` cleanup) and no
  failure report was written. Evidence: folder and `%TEMP%\ns*.tmp` timestamps.
- Second try, left alone (watched every 2 s): app closed within 2 s, `.new` created, swap at +34 s, app reopened by
  itself at +42 s on the new version; still signed in, so the `formerServers` migration works with a real grant.
- Follow-up: the silent install gives no sign of progress, so users can reopen mid-install and lose the update. Done
  the same day with DSH's update status window (next entry).

## Grok goes silent while writing tool calls (2026-11-15, after deploying `dc25fa0`; not committed/deployed)

The owner's first try after deploying `dc25fa0` (same request, model `peto`) ended with `stalled`: the session log shows
reasoning until 64 s, the lead-in sentence, then no event at all for exactly 300 s. Pulses would have fired had xAI sent
anything, so xAI itself was silent. xAI's function-calling docs: "With streaming, the function call is returned in whole
in a single chunk, not streamed across chunks." So Grok writing a long tool call is minutes of total silence, and two
timers cut it at 300 s: the gateway's silence limit, and pi-ai's own idle watchdog in ph (`llm-pi-ai` adapter
`streamIdleTimeoutMs`, default 300,000 ms, reset only by content events, not `: ping`; a cut there is TIMEOUT and resent).
- `PETO_AGENT_XAI_SILENCE_SECONDS` (default 3,600 = the overall cap, 10–14,400): `StepLimits(service)` uses it for xAI;
  OpenAI and Claude stream arguments and keep `AGENT_STEP_TIMEOUT_SECONDS` (300). The xAI agent HTTP client's read
  timeout follows it (`_http_client(read_seconds)`), else httpx would end the read at 300 s of no bytes.
- Gateway keepalive: `_body` sends, after `KEEPALIVE_SECONDS` (60) without a content event, an empty
  `output_text.delta` into the open message slot (or an empty `reasoning_summary_text.delta` when only reasoning is
  open; else it opens a message slot). pi-ai pushes an event even for an empty delta, so ph's 300 s watchdog keeps
  waiting, invisible to the user; an unused message slot closes as an empty item that `_placeholder` drops on replay.
  Works for installed ph builds without a new release.
- `/api/agent/step`: `step_limits.ticking` wraps `agent_step` and yields `tick` every `STEP_PING_SECONDS` (15) of quiet;
  the CLI gets `: ping` (Cloudflare drops silent streams around 100 s) without the tick extending the silence limit.
- Mock `__viettepim__`: lead-in text, 20 s of silence, then the whole call at once (xAI style).
- Tests: `tests/test_agent_step_limits.py` 19 (Grok silence vs Luna `stalled`, keepalive into the open slot, keepalive
  before any output, CLI ticks not extending silence). pi-ai 1.3.0 against the mock backend (general silence 10 s,
  keepalive scaled to 2 s): `__viettepim__` not cut, pi-ai events at most 2.1 s apart during the 20 s silence, the call
  arrived whole at 20.1 s; `__viettep__` unchanged (60 deltas, max gap 0.3 s). Not checked with real Grok yet.
- (Replaced on 2026-12-25 by "Fair slots per account".) Agent admission is one global semaphore (`PETO_AGENT_MAX_CONCURRENT`, queue `PETO_AGENT_MAX_QUEUE` 4); calls can now
  hold a slot for many minutes, so the owner raised the default from 2 to 6 ("Raise to 6"). A value set in the VPS
  `.env` still wins.

## Agent call time limits, live tool calls and big output caps (2026-11-15, owner committed `dc25fa0` and deployed it)

The owner's ph session "Tạo Word từ bài thuyết trình" (model `peto`, Medium) retried 9 times over 45 minutes. Session
log (`~/.peto-agent/sessions/…/session.v4.jsonl.zstd`, concatenated zstd frames): every attempt thought, wrote one
lead-in sentence, then streamed one tool call holding the whole 30-page report as a Python script; the gateway sent tool
calls only at the end, so the app saw ~4 minutes of pings, and `asyncio.timeout(AGENT_STEP_TIMEOUT_SECONDS)` cut the
whole call at 300 s. The failure `timeout: …` matched pi-ai's TIMEOUT class (llm-pi-ai `stream.ts`
`classifyPiAiError` reads the message text), so DSH resent the identical request up to 5 times; each attempt was charged
(output produced). Even uncut, Grok's agent output cap was 8,192 tokens (`XAI_MAX_OUTPUT_TOKENS`, shared with Chat). The
owner asked for the gateway fix and "output caps like the big providers; no interruptions to save money".
- **Output caps (Agent only; Chat keeps its own):** `PETO_XAI_AGENT_MAX_OUTPUT_TOKENS` 128,000 (1,024–500,000; xAI
  publishes no output limit for grok-4.7, only 500K context), `PETO_OPENAI_AGENT_MAX_OUTPUT_TOKENS` 128,000 (catalog
  max), Claude's existing 128,000. `budget.limits` and `_xai_step`/`_openai_step` use them, so `/models` and the CLI's
  context budget report 128,000; requests still clamp to the room left in the context window.
- **Silence, not total time** (`features/agent/step_limits.py`, used by the gateway `_pump` and `/api/agent/step`):
  `asyncio.timeout_at` rescheduled on every `agent_step` event; `AGENT_STEP_TIMEOUT_SECONDS` (300) now means silence,
  `PETO_AGENT_STEP_MAX_SECONDS` (3,600, 60–14,400) caps the whole call. `_responses_step` yields `pulse` every
  `PULSE_SECONDS` (10) while raw provider events flow with nothing to show; the Claude translator's `peto.pulse` counts.
  Failure codes: nothing produced → `timeout` (pi-ai retries, step refunded); output then silence → `stalled`;
  overall cap → `step_too_long` (asks to split the work). The last two messages avoid the word "timeout" so DSH does not
  resend a charged call. `/step` sends `: ping` comments for pulses (the CLI never had keepalives) and drops tool events.
- **Live tool calls:** `AgentEvent` gained `item`; kinds `tool_start` (call_id, name, id if any), `tool_delta`
  (argument JSON piece) and `pulse`. `_responses_step` maps `response.output_item.added` function_call and
  `response.function_call_arguments.delta`; the Claude translator now emits `call_id` on tool_use and
  `input_json_delta` as `response.function_call_arguments.delta` (Chat ignores both). `ResponseWriter` opens the
  function_call slot at `tool_start` with the final item's exact `call_id`/`id` (pi-ai fixes the tool-call id at
  `output_item.added`), streams deltas, and at `finish` reuses that slot and sends only `arguments.done` plus
  `output_item.done` (pi-ai takes the final item's arguments; Claude's streamed JSON differs in spacing from
  `json.dumps`). A live slot missing from the final output is left open on purpose: pi-ai then refuses the unfinished
  call instead of running a tool with `{}`.
- Mock `__viettep__` (agent mock): a `write` call streamed in 60 pieces over ~15 s.
- Tests: `tests/test_agent_step_limits.py` (14 then), `test_agent_budget.py` caps. Checked with pi-ai 1.3.0's own
  openai-responses client against a mock backend (silence limit 10 s): tool call started at 0.1 s with id
  `call_demo_9|fc_demo_9`, 60 deltas over 15.6 s (max gap 0.3 s), not cut at 15.7 s, full arguments at the end. Not
  checked: real Grok/GPT/Claude streams, the installed ph app, Cloudflare in front of a 20-minute call.
- Deploy: restart backend; no migration, frontend or ph change. Envs optional.

## Peto Agent auto-update (2026-11-07; owner committed `e7f43eb`, deployed it and published v0.2.2-rc.1.20261107.1)

Peto Agent (ph) builds are unsigned, which upstream DSH treats as local builds without an update feed, so installs never
updated. The owner picked "like DSH, unsigned": keep DSH's electron-updater flow (lower-left indicator, download, safe
restart) and serve the feed from Peto Web. ph's half is `PETO.md` "Auto-update" (`01a92ee30c`, `85383837c9`, pushed).
- ph: an unsigned Windows build gets the generic feed `<mandatory-policy origin>/api/agent/desktop/update/win-x64/`,
  channel `stable`; `app-update.yml` has no publisher, so only the installer's SHA-512 is checked.
  `apps/desktop/scripts/peto-release-assets.ts <version>` renames installer + blockmap to
  `Peto-Agent-Setup-<version>-x64.exe` and rewrites `stable.yml`; the owner uploads all three to the GitHub Release.
- Peto Web `features/agent/desktop_update.py`, `GET /api/agent/desktop/update/{target}/{channel}` (public, only
  `win-x64` and `stable.yml`/`nightly.yml`, else 404): reads `stable.yml` of the newest non-draft release that has one
  (download via github.com, redirects only to GitHub's asset hosts, 64 KB cap; up to 3 candidates), requires version ==
  tag, one `.exe` file present in the release with equal size, base64 SHA-512; returns a rebuilt YAML (version, files,
  path, sha512, releaseDate) with absolute GitHub URLs, `public, max-age=60`, cached 10 min (2 on none). PyYAML comes
  with `uvicorn[standard]`. `desktop_release.fetch_releases` is now shared. `PETO_DESKTOP_UPDATES=false` → 404.
  Drafting a bad release stops offering it within 10 minutes; installs never downgrade.
- `/download/` "Có bản mới thì sao?" now says Windows updates itself and builds before 7/11/2026 need one manual
  reinstall. `deploy/OPERATIONS.md` release steps and a "Cập nhật tự động" section updated.
- Tests: `tests/test_desktop_update.py` (12); related backend group 203 passed; `Download.test.tsx` 9 passed.
- Built 0.2.2-rc.1.20261107.1 (feed baked in); its real `stable.yml` passes `_feed`. A copy of the packaged app pointed
  at a loopback stand-in found a newer version, downloaded through GitHub-style redirects, passed SHA-512 and reached
  "ready to install"; install/relaunch not run (would overwrite the owner's install). Real check: after deploy and the
  .1 release, the next release should show Update in the installed app.
- Production checked after deploy: the feed returns that release with GitHub URLs (`nightly.yml` too, mac 404); the
  GitHub installer's sha256 equals the build; blockmap downloads, ranges answer 206. The owner installed .1 by hand
  (installed `app-update.yml` = the feed, updater cache holds the .1 installer). Install/relaunch still unverified.
  Deploy: restart backend + rebuild frontend; no migration.

## Peto Agent web search (2026-11-06; owner committed `9f7fd98` and deployed it; first ph build with it: 0.2.2-rc.1.20261106.5)

ph's `web_search` tool only had DeepSeek's providers (DeepSeek sign-in or key), so Peto accounts had no search. The
owner picked "Peto Web searches for it" and asked for it as close to DeepSeek as possible; ph's half is `PETO.md`
"Web search".
- `POST /api/agent/v1/search` (`gateway.search`): device token; body as the DeepSeek Search API (`query` ≤ 500,
  `count` 1–20 default 10, optional `ori_question` cut to 128, `need_content` ignored); reply `{"results": [{url,
  title, snippet, summary?, date}]}` in that API's shape, `no-store`. Counts against the account's usage limits like any other
  call (until 2026-12-11 it cost one daily Agent step); admission slot `agent:<owner>`, 60 s timeout; errors OpenAI-shaped
  like the rest of the gateway. Off with `PETO_AGENT_WEB_SEARCH` / `PETO_WEB_SEARCH_ENABLED` false (503
  `search_disabled`). Usage events: purpose `search`, `search_calls` 1, xAI's reported cost.
- `ai/web_lookup.py`: one xAI Responses call (`AGENT_MODEL`, reasoning low, `tools=[web_search]`,
  `tool_choice="required"`, `include=["web_search_call.action.sources"]`, `store=False`) with a JSON-only prompt.
  Results are only URLs the search returned (`action.sources` plus `url_citation`, normalized, matched ignoring `#…`
  and a trailing `/`); Grok's summary (600 chars) and date (40) are kept, snippet = summary cut to 200; pages the
  search returned but Grok did not list follow with title only. No search call at all is an error. `ai/agent.py`
  `xai_client()` is now shared with `_xai_step`. Mock: two sample results plus an invented URL that must be dropped;
  `__error__` fails.
- Tests: `tests/test_agent_search.py` (14). Real Grok output (whether it lists sources and keeps to JSON) is
  unverified until deploy. Deploy: restart backend; no migration, env or frontend change.

## Peto Agent account card support (2026-11-06; owner committed `8c5fb97` and deployed it)

The owner picked card "B · Thanh hạn mức" (https://claude.ai/artifact/4XMy3XBePSop8KJUthSj1g) for ph's Settings →
Account; the card itself lives in ph (`PETO.md` "Account card"). Peto Web side:
- `GET /api/agent/me` adds `steps_reset_at`: next midnight in `resolve_timezone()` as ISO 8601 with offset
  (`api._steps_reset_at`). The CLI ignores it; ph shows it in the viewer's zone. Test in `test_agent_api.py`.
- `/?settings=<section>` opens Settings at that section after sign-in (`features/settings/settingsLink.ts`, kept in
  sessionStorage across OAuth like `?agent_code=`; unknown sections are dropped). ph's "Manage on Peto Web" opens
  `?settings=agent`, which since 2026-12-11 maps to Tài khoản (its device table; the Peto Agent section is gone).
  Two `App.test.tsx` cases.
- ph builds before 0.2.2-rc.1.20261106.4 have no account card; ph against an older Peto Web shows no reset time and
  "Manage" lands on the home page.

## Peto Agent download page (2026-11-06, committed `105249d`, not deployed)

Owner picked the "Trưng bày" mockup (https://claude.ai/artifact/2mJz9cfrNXKv55LuQ6sYDQ) for a ph download page like
DeepSeek's /harness/, and GitHub Releases for the installers; on 2026-11-06 they made ph's own repo public to host them. Layout and
motion were measured on deepseek.com/en/harness with REA and live scroll readings; no DeepSeek assets or text copied.
Since 2026-12-01 the sections, cards and motion described below are replaced by "Download page in Terax style"; the
serving, release reading, menu, CLI command and backend parts still hold.
- Public `/download/` (`main.tsx` mounts `features/download/Download.tsx`, its own chunk; `core/static_files.py` serves
  index with its own title/description, no `/api/auth/me` preload, a text for readers without JavaScript (`snapshot.page_text`) with cached release links only,
  so the HTML never waits for GitHub; `/download/x` stays 404). Uses Docs tokens, fonts, header and the shared theme and
  motion switches (moved from `Docs.tsx` into `docsShared.tsx`: `readLight`, `saveLight`, `useMotion`, `useScrolled`,
  `Switch`).
- Sections: hero with split download button + menu (every installer, macOS "Sắp có" when no .dmg, CLI), meta line
  (version, date, label, size, GitHub notes link), HTML replica of the app (`Showcase.tsx`, `--u` container units, dark
  in both themes), 4 cards with pausable looping demos (files, terminal, Peto account models, Read Only / Workspace
  Write / Full access), 3 install steps with a SmartScreen sketch ("More info" → "Run anyway"; unsigned), CLI card with
  the real `irm <origin>/install.ps1 | iex`, "Có bản mới thì sao?" (reinstall; the installer never touches the Harness
  home, per ph `installer/uninstall.nsh`), closing CTA, footer credit "Dựng trên DeepSeek Harness · MIT".
- Motion (`scrollMotion.ts`, only under `.docs-motion`): blocks with `data-reveal` fade/rise once in view (20/30/40 px,
  closing block blur 10 px, grid rows stagger 90 ms), app window tilts to 5°/0.985 over the first 900 px with a soft
  follow, closing glow grows from 0.85. Motion off shows everything static. No smooth-scroll library (DeepSeek has none).
- Backend `features/agent/desktop_release.py`, `GET /api/agent/desktop/release` (public, `max-age=60`): reads
  `api.github.com/repos/<PETO_DESKTOP_RELEASES_REPO>/releases?per_page=10` without a token, no redirects, 5 s, 2 MB cap,
  cache 10 min (2 min on failure, single-flight). Picks the newest non-draft release (pre-releases count) with an .exe/
  .msi/.dmg; download URLs must be under `https://github.com/<repo>/releases/download/`; sha256 from GitHub's `digest`.
  Any failure → `{"available": false}` and the page offers the CLI. Config default `PeaGy/peto-harness` (public since
  2026-11-06, no release yet); invalid names count as empty. Release steps: `deploy/OPERATIONS.md` "Phát hành bản Peto Agent".
- Copy claims checked against ph. Since 2026-11-07 Windows builds update from Peto Web ("Peto Agent auto-update").
- `GET /api/v0/check_client_update` (`desktop_release.policy_router`) answers ph's mandatory-update check with
  "no forced update" (`code 0`, `biz_code 0`, `biz_data null`); ph builds name Peto Web as that origin. Without it the
  app only records an error and retries with backoff. Code 40005 with `show_content` would force an update.
- Tests: backend `test_desktop_release.py` (10) and 4 new `test_static_files.py` cases; frontend `Download.test.tsx` (9).
  Checked on a mock stack (fake GitHub through `httpx.MockTransport`) in headless Chromium at 1440 and 390 px, dark and
  light, release present and absent: no console errors, every block revealed, no horizontal overflow. No real GitHub
  call, no real installer build. Deploy: rebuild frontend + restart backend; no migration.

## Agent gateway for Peto Harness (2026-11-05; owner committed `e29858f` and deployed it)

The owner forked DeepSeek Harness as the desktop app for Peto Agent ("ph", `~/Downloads/peto-harness`, private repo
PeaGy/peto-harness, branch `peto`; its `PETO.md` holds the fork's scope). ph writes its own system prompt and tools, so
`/api/agent/step` (server-owned prompt and schemas for the Python CLI) cannot serve it. Owner's decisions: OpenAI
Responses protocol, no Peto prompt injected, steps charged like the CLI, open to every account (no owner-only gate).
- `features/agent/gateway.py`, router `/api/agent/v1`: `GET /models` (account's Agent models, `id` = catalog key,
  `display_name`, `context_window`, `max_output_tokens`, plus Peto's own `reasoning_efforts`, the model's
  `supported_efforts`, added after `e29858f` so ph offers only real levels; not deployed yet) and `POST /responses`
  (stream only). Auth is the CLI's
  `device_auth` (Bearer `peto_…` from the device flow); quota is the account's usage limits (`_usage_guard`; the daily
  step cap and its refunds were removed on 2026-12-11). Calls `ai.agent.agent_step` with the app's instructions/tools, web search off.
  `agent_step` gained an optional `tool_choice` (auto/none/required; Claude only honours none).
- Input: leading `system`/`developer` messages (pi-ai's form) become `instructions`; later ones become a user message
  prefixed `System update:`. Item types message/function_call/function_call_output/reasoning only; function tools only;
  user images checked like `/step`. Efforts clamp to the nearest the model supports (pi-ai has `minimal`).
- Output: the gateway synthesizes standard Responses SSE (`response.created`, `output_item.added/done`,
  `output_text.delta`, `reasoning_summary_text.delta`, `function_call_arguments.*`, `response.completed` with usage)
  from `agent_step` events, identical for xAI, OpenAI and the Claude translator. Live slots open in arrival order, so a
  reasoning item only present in the final output can land after text in the app's history; `_reasoning_first` moves
  reasoning to the front of each model turn on input. Empty slots are closed with `rs_peto_…`/empty items, which the
  gateway drops when sent back.
- Errors are OpenAI-shaped `{"error": {...}}` with `x-should-retry`: quota 429 `insufficient_quota` (no retry),
  queue 429, retryable provider errors 503, context overflow 400 `context_length_exceeded` (DSH compacts on it). The
  handler waits up to 15 s for the first event so early failures get real HTTP statuses, then streams with `: ping`
  comments every 15 s (Cloudflare drops silent connections). Failures after output end in `response.failed`.
- Item cap (2026-11-06, owner committed `55a2d1e` and deployed it): the gateway has its own `MAX_ITEMS` of 10,000;
  `/step` keeps 300. The owner's long ph session failed on 300 items: each tool call adds about 3 items, DSH compacts
  only at 80% of the token window (400K for `peto`), and its overflow-recovery summary resends nearly the whole region,
  so it hit the same cap and the session stayed stuck. Anthropic documents 100,000 messages per request; OpenAI and xAI
  document no item cap, only tokens. Over the cap it is still `context_length_exceeded`, now saying to open a new
  session.
- Images (2026-11-06, owner committed `968f600` and deployed it; owner picked matching ph over lowering it): ph resends every past image
  and offloads the oldest only past its own defaults, 50 images or 20 MB of base64 per request (`llm-pi-ai`
  `DEFAULT_MAX_REQUEST_IMAGES`, `compaction-image-offload`), so the gateway's old 8 (shared with `/step`) stuck any
  session from the 9th pasted image on. The gateway now has `MAX_IMAGES` 50 and `MAX_REQUEST_BYTES` 32 MB
  (`_read_body` takes a limit; `/step` keeps 8 images and `PETO_AGENT_MAX_REQUEST_BYTES`). Providers allow more: xAI no
  image count limit, OpenAI 500, Claude 100 or 600. Images in tool results (pi-ai sends `function_call_output.output` as
  input_text/input_image parts) are now checked like pasted ones (data URL, magic bytes, 3 MB) and counted; before they
  were neither, and `ai/claude.py` passed the parts raw into `tool_result`, which Claude rejects.
  `features/agent/gateway_images.prepare` (run in a worker thread before the step is charged) turns such outputs into
  text and puts their images in one user message right after the run of outputs (the CLI's `tool_images` shape, which
  all three services take), then per service: xAI documents only JPG/PNG, so WebP/GIF become PNG; Claude limits each
  image to 2000×2000 px once a request has more than 20 images, so larger ones are shrunk then. Images Pillow cannot
  read pass unchanged; conversions are cached by hash (24 entries). Web Chat and the CLI still send WebP/GIF to Grok
  unchanged; whether Grok really refuses them is unverified (no live call). More image tokens per step: Luna and Haiku
  bill the owner's API accounts.
- Tests: `tests/test_agent_gateway.py` (26), `tests/test_gateway_images.py` (6); with agent_api, models, agent_tool_features, agent_bundle, claude and
  admin 194 passed. Checked end to end with pi-ai 1.3.0's own `openai-responses` client against a mock backend: text,
  thinking, a tool call and its result round-tripped, replay accepted. Deploy = restart backend; no migration, env or
  frontend change. After deploying, the owner signed in from ph's Welcome (dsh-peto-account) and chatted with `peto`
  through the gateway on 2026-11-05. Tool calls confirmed on 2026-11-06 with the installed app (0.2.2-rc.1.20261106.2):
  model `peto` read two files, edited one and ran a test command in one turn (4 steps, 47.2K tokens, 54% cache hit).
