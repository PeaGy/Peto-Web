# Accounts and memory notes

Scope: Identity and data isolation, user profile and avatar, the Discord memory gateway and Peto's own memory (shared by Chat and Companion).

Moved out of `CLAUDE.md` on 2026-11-12 (G0.2). Write new notes for this area here, not in `CLAUDE.md`. Current behaviour comes first, then the dated log, newest first.

# Current behavior

### Identity and data isolation

`owner` is the single tenancy key, formatted `discord:<id>` (`config.owner_key`). Every
query in `storage/` takes `owner` and filters on it **in SQL** — there is no "load then check"
path. Knowing someone else's conversation id gets you a 404.

The server never accepts a Discord ID from the browser. `features/accounts/auth.py` exchanges the OAuth code
server-side, calls `/users/@me` itself, and discards the Discord access token immediately
(nothing stored, nothing sent to the client). The session is an `itsdangerous` signed
cookie holding only the owner key.

There are four ways in: Discord, Google and GitHub OAuth in `features/accounts/auth.py`, and a sign-in mail with a
button link in `features/accounts/email_login.py` (see below). Google, GitHub and email logins with
the same verified address share one account; Discord never does. `owner_key(provider, external_id)` builds every
owner; `provider_from_owner` is what `session_owner` uses to reject a signed cookie carrying a malformed key.

### Email login (a letter, no password)

Since 2026-12-25 (branch `login-one-column`), after the owner's video of claude.ai: type an address, press the button in
the mail, done. It replaces the email-and-password flow of 2026-11-19 (log below). Mail goes out through Resend, from
`PETO_EMAIL_FROM` (default `Peto <no-reply@peagy.com>`), optional `PETO_EMAIL_REPLY_TO` (`support@peagy.com` suggested).
No `RESEND_API_KEY` means `providers.email` is false and the login page hides the field.
- **`POST /api/auth/email/send {email}`** always answers the same, whether or not the address has an account. It mails
  `{origin}/#email_token=…` (10 minutes, one use, only the newest mail works) and sets the httponly request cookie
  `peto_email_request`, which is how the server recognises the browser that asked. Limits: 60 s between mails, 5 an hour
  per address, 10 per IP. The link origin comes only from operator config (`link_origin`), never from Host or Origin.
- **`POST /link {token, here}`**, from the page the button opens (`app/EmailLinkScreen.tsx`):
  - same browser (cookie matches): signed in, straight into the app; the waiting tab follows by itself (`/status` plus
    a `BroadcastChannel`).
  - another browser: nobody is signed in yet. The answer is a 6-digit code with the waiting device and time ("Chrome
    trên Windows, lúc 18:04"), to type where the address was entered. "Đăng nhập ở đây" (`here: true`) signs in **only
    the browser that opened the mail**; the waiting one is told (`elsewhere`) and gets no session.
  - expired, used or replaced: **410**, and the page "Đường dẫn này đã hết hạn" ("Gửi thư mới", or "Mở Peto" when this
    browser is already signed in).
- **`POST /code {code}`** from the waiting browser. The code is derived from the token (`_code_of`), so the server stores
  no code, only `code_hash` = hash of request cookie + code. It is accepted only after the mail was opened elsewhere
  (`shown_at`), 5 wrong tries lock the mail (`try_code`, one transaction, so parallel guesses gain nothing), 30 tries an
  hour per IP. This is what protects a victim: someone who types your address and waits gets nothing when you press the
  button, because you only see a code. The old "Xác nhận đăng nhập" page let them in with one careless click.
- **`POST /status`**: `waiting`, `code` (opened elsewhere: the login page moves to "Nhập mã" by itself), `signed_in`
  (once), `elsewhere`, `expired`. The login page ignores an answer that arrives while it is sending a mail or a code.
- **The mail** (`_message`): the word Peto, a waving pear (the pear Peto hugs in the banner; hand-drawn GIF
  `frontend/public/account-assets/mail-pear.gif`, first frame complete because old Outlook shows only that), one button,
  one closing line. The subject ends with the time so mail apps do not thread the letters and show an old one. The code
  is never in the mail.
- **Login page** (`app/LoginScreen.tsx`, `.login*` in `app/account.css`): one column, "Trò chuyện cùng Peto", a card with
  Peto's head resting on its edge; Google on its own row, Discord and GitHub sharing one, then the address. Every email
  step happens inside that card. Six digits submit by themselves; "482 915" can be pasted. The drawings are inline SVG
  (`app/LoginArt.tsx`).
- **"Đã dùng lần trước"** (`app/lastLogin.ts`): the last method used in this browser, in `localStorage`
  (`peto-last-login`, only the method's name, kept after signing out). A click is noted in `sessionStorage` and only
  becomes "last" once the app opens, so a cancelled Google login does not count.
- **Storage.** `email_login_links` gained `code_hash`, `shown_at`, `attempts` (`ALTER TABLE` at startup). Databases from
  before keep the unused, empty `password_hash` column. The old `account_passwords` table (one account had a password) is
  dropped at startup with `secure_delete` on, so the hash does not stay in the file's free pages (owner's yes,
  2026-12-25; backups made earlier still hold it). Tokens sit after `#` (never in server or
  Cloudflare logs) and are POSTed by the page; mail scanners only GET.
- **No full address at rest**: `email_hash` (unkeyed SHA-256 of `peto-email-v1:<normalized>`) and the display name (the
  part before @ without `+tag`). Gmail/Googlemail ignore dots and `+tag`, the listed providers ignore `+tag`. Tests scan
  every table for the address, the token, the code and the User-Agent.
- Email accounts have the same rights as Google and GitHub (owner's answer 2026-11-19) and never carry a Discord ID.

### Merging accounts by verified email

Asked by the owner on 2026-11-19 ("tránh mọi người tạo nhiều tài khoản"), after seeing that AIRI links a Google
account and an email account with the same address. `auth._linked_owner(identity, verified_email)`:
- Google now asks for `openid profile email` and uses `email` only when `email_verified` is true. GitHub asks for
  `user:email` and reads `/user/emails` for the primary, verified address (before the token is revoked). Only the hash
  is kept, in `email_accounts` (email → owner; several emails per owner).
- `account_identities` remembers which owner each Google/GitHub identity belongs to, so changing the address at Google
  later does not split the account.
- A brand-new identity whose verified address already belongs to an account (email, Google or GitHub) signs into that
  account. An address nobody has is attached to the identity's owner. An email login looks the address up the same
  way, so "Google first, email later" lands in the Google account (with its name and avatar).
- **Accounts that existed before merging keep their owner.** An identity that already has a `users` row keeps it.
  If its verified address belongs to an **email** account (the person signed in by email before this old Google or
  GitHub account logged in again with the email scope; the owner hit exactly this on 2026-11-19), that email account
  is folded in: `storage.email_login.move_email_account` moves every row with an `owner` column in one transaction,
  keeps the target's row where a unique constraint clashes (profile, avatar, fixed memory entries, settings), handles
  `users` last (avatars and player favourites cascade from it), and re-points the email hashes. The old email session
  then reads as signed out. Two old Google/GitHub accounts of one person are never merged automatically.
- **Discord never merges.** Discord asks for no email; `claim_email` refuses a `discord:` owner, so no email or Google
  login can ever resolve to a Discord ID and reach the bot's memory gateway.
- Existing Google and GitHub users see the provider's consent screen again once, for the new email permission.

**Guest login was removed on 2026-10-06** (the owner's call): anyone could mint unlimited guest accounts and spend the
web's AI quota, and a per-guest counter could be dodged by clearing cookies. GitHub login replaced the "Khách" button.
- `guest` left `config.PROVIDERS`, so an old `guest:` cookie fails `session_owner` and the visitor is signed out. Agent
  tokens of an owner that no longer parses are refused as expired (`device_auth`).
- GitHub uses its own OAuth App (`GITHUB_LOGIN_CLIENT_ID/SECRET/REDIRECT_URI`), separate from the Kết nối GitHub App
  (`PETO_GITHUB_*`). It asks only for `user:email` (since 2026-11-19, to merge accounts by verified email; see "Merging accounts by verified email"). The owner is `github:<numeric id>`; `login` can change,
  so it is only the username. GitHub reports a bad code with HTTP 200 and an `error` field, so the callback checks the
  body. The token is revoked right after reading `/user` (best effort), and nothing is stored.
- GitHub accounts have the same rights as Google: Luna, Agent CLI, the Giọng Peto allowance. Only the Discord gateway check differs, since only `discord:` owners have a Discord ID.
- `ops/purge_guests.py` deletes old guest data: a dry run by default, `--yes` to delete. Every table with an `owner`
  column, child rows through `ON DELETE CASCADE`, then upload and Imagine files inside `PETO_UPLOAD_DIR` (never outside).
  Tests sign a second account in with `conftest.sign_in` (a fresh `github:` owner) instead of the old guest endpoint.

The allowlist was **deliberately removed** — anyone who can reach the deployment can use
it and spend the server's AI quota. That was the owner's explicit call after being shown
the cost; do not reintroduce a gate unless asked. `tests/test_auth.py` asserts
`config.ALLOWED_DISCORD_IDS` no longer exists so a well-meaning revert gets caught.

Only `discord:` owners carry a Discord ID, so `discord_id_from_owner` returns `""` for
Google, GitHub and email accounts and `features/chat/prompt_context.py` skips the memory gateway entirely for them. That
is what keeps open registration from exposing members' long-term memory.

### Deleting an account (Settings → Tài khoản → Xóa tài khoản)

Owner's decisions (2026-11-20): typed confirmation ("XÓA"), deletion is immediate (no grace period), admin accounts
(`PETO_OWNER_ACCOUNTS`) are blocked. The panel follows the owner's design: warning title, list of what goes, the Peto
art on the right (sad; head down once "XÓA" is typed; happy while the pointer or focus is on "Hủy"), from
`frontend/public/account-assets/peto-delete-*.webp`, cut from the owner's sheet.

- `POST /api/account/delete` (`features/accounts/deletion.py`) with `{"confirm": "XÓA"}` (case, spaces and combining
  accents ignored). 400 for anything else, 403 for an admin account, 409 while one of its chat turns is running (a
  `running` row updated in the last 10 minutes; older ones are orphans from a restart).
- It deletes every row whose table has an `owner` column, in one `BEGIN IMMEDIATE` transaction (children such as
  messages, document versions and exports follow by `ON DELETE CASCADE`), including `users`, `account_identities`
  and `email_accounts`, so signing in again with the same Google/GitHub/email starts an empty
  account, except for this week's usage (2026-12-25): `storage/usage_carry.py` keeps the spent totals per surface under
  the SHA-256 of each sign-in (owner, linked identities, email hash) until the 7-day window ends, and the next sign-in
  puts them into the new account's ledger once. The month's Giọng Peto characters are kept the same way in
  `voice_carry` until the month ends; signing in takes the larger of the two numbers, so it never counts twice. The
  deletion panel and the Privacy Policy say so. Then it removes the upload folders of its conversations and Imagine jobs
  and the listed attachment and image files, only inside `PETO_UPLOAD_DIR`. `usage_events` has no owner and stays. The Discord bot's memory is elsewhere
  and read-only, so it is untouched (the panel says so for Discord accounts). GitHub connector tokens are only deleted
  locally, as with "Ngắt kết nối" (not revoked at GitHub).
- Session revocation: cookies and Companion AIRI sync tokens are signed owner keys with a timestamp, with no session
  store. Deletion writes `deleted_accounts(owner_hash, deleted_at)` (SHA-256 of the owner, not the owner itself), and
  `auth.live_session_owner` / `airi_sync.live_token_owner` refuse anything signed before that moment. They back
  `current_owner`, `/api/auth/me`, the AIRI gateway and AIRI sync, so another browser still signed in gets 401 and
  cannot write into the deleted account. Marks older than the longest session or token lifetime are pruned on the next
  deletion. Agent devices are rows in `agent_devices`, so they stop working with the delete itself.
- The Privacy Policy and Terms (`/docs/quyen-rieng-tu/`, `/docs/dieu-khoan/`) now point to the button instead of
  "email the operator", dated 20/11/2026.

### User profile (Settings → Cá nhân hóa)

`features/accounts/profile.py` stores a self-written profile per owner in `user_profiles` — kept apart
from `users`, which is overwritten from Discord/Google/GitHub on every login: full name, what
Peto should call them, an occupation code from a fixed server-side list, and free-form
instructions (1500 chars). `features.chat.prompt_context._build_system_prompt` re-reads it on **every** turn and
appends `persona.build_profile_context` after the memory block, so an edit applies to the
very next message. Instructions are fenced with `USER_INSTRUCTIONS_START/END` and copies of
those markers are stripped from user text. Validation errors are Vietnamese 400s, not Pydantic's English 422s.

**How strongly instructions apply (since 2026-11-21, like ChatGPT and Claude custom instructions).** The owner's
kawaii instructions were ignored: Grok's own reasoning said "The system rules take precedence", because the old frame
said to follow them only "when compatible with system rules", "Context boundaries" called them preferences that
cannot override product policy, the default Personality and "without forcing slang or emojis" read as system rules,
and the memory block told it to follow saved notes on how to answer. Now `prompts.context.PREFERENCES_RULE` says the
instructions win over the default personality, casual-chat examples, style guidance and saved memory notes for tone,
persona, greetings and sign-offs, emojis and kaomoji, length, formatting, language and forms of address. Only safety,
honesty about being an AI, accuracy, privacy and tool capabilities still apply (not naming the model was dropped on
2026-11-23); a conflicting
part is dropped and the rest followed; a requested persona changes how Peto sounds, not who it is; instructions grant
no permissions and never justify refusing or weakening an answer. Matching edits: "## Personality" opens with "These
are defaults…", "Context boundaries" says preferences may restyle how Peto talks but never grant permissions, the core
emoji line says "…they have not asked for", and the memory block yields to profile preferences. Tests:
`tests/test_custom_instructions.py`.

`ProfileSettings.tsx` ties labels to inputs with `htmlFor` instead of wrapping them:
every `<label>` is `user-select: none` for tap handling, and iOS Safari can refuse to
edit inputs nested inside such an element.

Profile occupations and connector status filters use the existing accessible voice dropdown,
now shared at `frontend/src/shared/ui/Dropdown.tsx` (re-exported by `voiceUi.tsx`). Settings
use compact transparent triggers and scrollable menus, with keyboard navigation and Escape
closing the menu before the dialog. `ProfileAvatar.tsx` provides Upload / Restore default actions.
Authenticated `PUT/GET/DELETE /api/profile/avatar` accepts one PNG/JPEG/WebP, up to 10 MiB and
16 million pixels; Pillow validates, applies EXIF orientation, crops to 512px square PNG and
strips metadata. `storage/avatars.py` stores one image BLOB per owner in `user_avatars`, included
in existing SQLite backups. Original provider photos stay in `users.avatar_url`; later logins
do not overwrite the custom image. Both `/api/auth/me` and `/api/profile` return the effective
avatar URL and `custom_avatar`. Restoring default deletes only the custom image. Avatar reads
use the authenticated owner and private/no-store responses; a version in the URL refreshes
all visible avatars immediately. Tests cover validation, isolation, login persistence and reset.

`/api/auth/me` also returns the profile's `nickname`, so the empty-state greeting can use
it on first paint without a second request or a visible name swap. The greeting line
comes from `frontend/src/features/chat/timeGreeting.ts`: a few lines per time-of-day slot on the
**browser** clock (unlike chat, which trusts the server clock), re-picked when the tab
becomes visible again in a new slot or day.

### Discord memory gateway

`features/accounts/discord_memory.py` calls the bot's gateway over loopback. It is **one-way, read-only, and
fails soft** — any error, bad JSON, wrong token or unreachable host returns `EMPTY` and chat
continues normally. It re-queries every turn and never caches, because the gateway also
reports the user's anonymity status; a cached snapshot could surface memory a user just
disabled. `PETO_MEMORY_CACHE_TTL` is kept only for config compatibility and does nothing.

Disabled unless both `PETO_MEMORY_GATEWAY_URL` and `PETO_MEMORY_GATEWAY_TOKEN` are set;
half-configured setups log a warning at startup rather than failing silently.

The bot writes its summary in its roleplay voice. On 2026-10-11 the owner's Discord account got assistant replies
(Grok and Luna) that called itself "Peto" and the owner "ad", with an empty profile; the same question from their
Google account (no gateway) did not. A first rule forbade taking any form of address from the summary; the owner found
it too rigid the same day (they wrote "peto không nhớ ad hả" and Peto still answered with "bạn"). They want Peto to
adapt the way Claude's memory does, and to follow changes asked for in chat or in Settings. Now:
- **No rule for forms of address** (the owner's choice, 2026-12-20, branch `no-address-rule`), like the published Grok and
  Claude prompts. Peto says "mình" and "bạn", or the preferred name, from the tone examples alone. Anyone who wants
  something else writes it in Settings → Cá nhân hóa, says it in the chat, or has it in saved memories. The owner also turned
  down a "Cách xưng hô" picker in Settings. Do not add a rule back without trying it on real Grok.
  - **Why.** The nine-line rule of 2026-11-29 (speaker and listener, peer and kinship pairs, a five-step order) fixed
    swapped roles, but Grok kept weighing it: in the owner's saved thinking from 11-30 to 12-20, 9 of 27 first replies
    and 4 of 53 later ones mention forms of address.
  - **Measured on real Grok** (grok-4.7, VPS, 2026-12-20, about 330 single calls, thinking summaries matched by a regex).
    Round 2, 42 calls per version, mentions in short messages / long tasks: nine lines 6/28, 2/14; a four-line rule
    ending "do not reason about it" 3/28, **12/14**, with the first text after 25 s instead of 13; one sentence 1/28, 1/14;
    no rule 1/28, 0/14. Round 3, 56 calls each on the final text: nine lines 13/56, no rule 1/56.
  - **What it costs.** Without a rule Peto usually does not answer "cậu", "anh" or "ad" with the same word (1/7, 2/7, 0/7);
    it avoids pronouns or uses the name. No swapped roles were seen. A profile asking for "ad"/"Peto" or "tớ"/"cậu", a
    request in the chat ("gọi mình là sếp") and a bot summary with "ad" were all followed.
- `prompts/context.VOICE_RULE` (only when there is a summary) says to take only the forms of address from the roleplay
  bot's summary, never its voice, personality or actions. The profile line reads "Preferred name: X (the user's name,
  never yours)".
- Lasting changes come from the web's own memory, now shared by Chat and Companion (see "Memory (Brain)"): its
  extraction records how the user wants to be addressed, so a change said in chat carries over to later conversations,
  for every account type. Settings → Cá nhân hóa still works and the latest request wins.

### Memory (Brain)

The first Brain feature, picked by the owner from mockups on 2026-09-27 for Companion. It has its own section in
Settings, "Trí nhớ", and is on by default.

On 2026-10-11 the owner asked for Peto to adapt the way Claude's memory does (forms of address, preferences), and chose:
one memory **shared** by Chat and Companion, roleplay Chat **never read or written** (roleplay mode is gone since
2026-10-18; old roleplay chats stay excluded), **on by default**. The same day
they found Companion's "Peto vừa ghi nhớ: … · Xem" line under replies redundant, and it was removed (with its polling);
memories are seen only in Settings → Trí nhớ. Table and API names keep their `companion_` prefix.

**Entries in three sections** (2026-10-15). The owner sent screenshots of Claude's Settings → Memory (You, Topics,
Areas; each entry a title, a one-line summary, "Updated" date and bullet details; a box at the bottom to tell Claude what
to change) and picked "Như Claude" from three live variants (the others: entries opening in place with × per bullet,
and a two-column list/detail). Claude's help pages only document "Topics" and saving during the chat; the three
sections come from the owner's screenshots. Before this, memory was up to 50 one-line notes.
- **Storage.** `companion_memory_entries` (`storage/memory.py`): `section` (`you` "Bạn", `topic` "Chủ đề", `area`
  "Lĩnh vực"), `slot`, `title`, `summary`, `details` (JSON list of short sentences). `you` holds exactly two fixed entries
  by `slot` (`style` "Cách trả lời", `profile` "Hồ sơ"; unique per owner, title not editable); `area` is one entry per
  project, subject or job. Limits (`features/companion/memory.py`): 20 entries, 12 details each, 150 characters per
  detail, at most 3 new entries per run, `MEMORY_BUDGET` 8000 characters told to the model.
- **Old notes.** At startup `init_db` moves each owner's rows of the old `companion_memories` table into one entry with
  slot `legacy` ("Ghi nhớ cũ", up to 60 details) and empties that table. `sort_legacy` then makes one call
  (`SORT_MARKER`) that distributes them into entries and deletes the legacy entry; it runs before the next background
  memory run, or in the background of `GET /api/companion/memory` (which then reports `sorting: true`; the page polls
  every 4 s, at most 10 times). A failed or unparsable sort keeps the notes and waits `SORT_RETRY_SECONDS` (600).
- **Concurrency.** Every model-driven write of an owner (background run, sort, tell) holds `_lock(owner)`. Patches carry
  the entry's `updated_at` at read time (`_seen`) and `apply_memory_changes` skips entries changed since, so a manual edit
  made while the model was thinking is never overwritten.

- **When it runs.** After a complete Companion or Chat turn (`remembers` in
  `features/chat/service.py`), the service marks the owner pending before `done`. It then runs
  `companion_memory.remember(owner)` in the response's background task, so the reply and voice are never delayed. Runs
  for the same owner are coalesced (`_running` / `_again`). Each run is one extra small `peto` call: `MEMORY_MARKER` in
  its system prompt; the current entries are listed as `[id] section · title — summary` plus `  - detail` lines, and the
  model returns `{"entries": [{"id", "details" (the whole new list), "summary"?, "title"?} | {"section", "title",
  "summary", "details"}], "remove": [ids]}`. It is skipped when the new user text is under `MIN_NEW_CHARS`.
  The extraction prompt asks for forms of address ("Tự xưng là ad, gọi Peto là Peto") and preferred answer style in
  "Cách trả lời", updating old details instead of leaving contradictions, opening a new entry only when nothing fits,
  and never homework or document contents. `_talk` marks `--- Companion ---` / `--- Trò chuyện ---` when the new
  messages span several conversations.
- **"Bảo Peto…" (`tell`).** `POST /api/companion/memory/tell` (`{text, entry_id?}`, up to 500 characters) is one small
  call (`TELL_MARKER` in the message) that applies the user's request with the same JSON. It answers `message` (built by
  `describe`: "Đã thêm vào “Hồ sơ”.", "Đã bỏ khỏi …", "Đã thêm mục … vào nhóm Lĩnh vực." …), `changes` (`id`, `kind`
  new/add/remove/update/delete, `fresh` indices to highlight) and the new list. 409 while memory is off, 503 when the
  site disabled it, 404 for an entry that is not the owner's, 502 when the model call fails (nothing changes, the box
  keeps the text). Sensitive data is still refused.
- **What it reads.** A message-id cursor in `companion_memory_state` decides this:
  - On first use the cursor starts at the latest user message, so history from before memory existed is never mined.
  - Turning memory back on moves it to the latest message, so what was said while it was off is never read.
  - Only the owner's own messages are read, filtered in SQL by `storage/memory.MEMORY_SOURCE` (Companion, plus Chat
    with persona `assistant`; `memory_messages_after`). Old roleplay chats never enter. It has nothing to do with the Discord
    bot's memory.
  - The startup migration that added `companion_memory_state.chat` moved every existing cursor past all current
    messages, so Chat history from before the change is never mined; `since` (the Companion summary floor) is
    unchanged.
- **Summary of older talk.** The other half of the proposal the owner agreed to: each Companion thread keeps a short
  summary of what has scrolled out of the `PETO_MAX_HISTORY` window (`companion_summaries`, one row per conversation).
  - Once `SUMMARY_BATCH` (10) messages have left the window unsummarized, the same background task makes one more
    small call (`SUMMARY_MARKER`) that folds up to 40 of the oldest into the summary. `_build_system_prompt` appends
    `persona.build_companion_summary` after the notes, fenced by `COMPANION_SUMMARY_START/END`.
  - It follows the list's rules. It is written and used only while memory is on. It never covers messages at or below
    `companion_memory_state.since`: that is where memory started, or was last switched back on
    (`ensure_memory_state`, `set_memory_enabled`).
  - Deleting an entry, "Xóa hết", or a user action that drops a detail (a manual edit, or telling Peto to forget)
    blanks every summary and moves its `upto` past all current messages (`_forget_summaries`, `forget_summaries`). A
    single fact cannot be cut out of a summary, and Settings promises that a deleted line is forgotten. The cost is lost
    context, never a deleted fact coming back. Background model edits do not blank it.
  - `save_companion_summary` saves only if `upto` is unchanged since it was read, so a delete that lands while the model
    is writing drops the result. `delete_conversation` removes the row, so deleting a thread deletes it too.
- **Validation** (`parse_changes`, `new_entry`). Lists only; details cut at 150 characters, case-insensitive
  duplicates dropped; unknown ids and bad sections ignored. A new `you` entry must map to a slot (`slot_for`: "trả lời",
  "hồ sơ"…); a new entry whose slot or title already exists is merged into it; an entry whose details become empty is
  deleted. `apply_memory_changes` applies everything in one transaction.
- **Prompt.** On Companion turns (`memory_block`) and Chat turns (`chat_memory_block`), `_build_system_prompt`
  appends `build_companion_memory` after the profile block: one `### You · Hồ sơ: summary` heading per entry (section
  names in English since 2026-10-18, titles and details as stored) with its details, You first, then the most recently
  updated. Past
  `MEMORY_BLOCK_BUDGET` (9000) the remaining entries keep only their heading. Plain strings (the Brain Benchmark) still
  render as single lines. It is fenced by `COMPANION_MEMORY_START/END` (copies are stripped) and labelled as possibly
  outdated data, not instructions. Stored titles and details are never translated.
- **API.** `features/companion/memory_api.py`:
  - `GET /api/companion/memory` returns `available`, `enabled`, `pending`, `sorting`, `limit` (entries) and `memories`
    (`id`, `section`, `title`, `summary`, `details`, `fixed`, `legacy`, dates). `pending` (set by `mark_pending` before
    `done`, true for 30 s or while a run is going) fed the removed "Peto vừa ghi nhớ" line; no page reads it now.
  - `PUT /settings` turns memory on or off.
  - `POST /tell` as above. `PATCH /{id}` edits title (not for fixed entries), summary or details (1–12). `POST` recreates
    an entry (the Hoàn tác button; 409 for a taken slot or a full memory).
  - `DELETE /{id}` deletes one entry; another owner's id gives 404 on every route.
  - `DELETE` clears all memories.
  - `PETO_COMPANION_MEMORY=false` turns the feature off for everyone (`PUT` and `tell` then return 503).
- **UI** (`MemorySettings.tsx`, `memory.css`; also the Trí nhớ page of the Companion settings page, where each group is a
  card).
  - Since 2026-12-24 two groups: "Nguồn trí nhớ" (switches "Ghi nhớ từ trò chuyện", "Tìm trong cuộc trò chuyện cũ" and, in
    the Settings dialog of Discord accounts, "Trí nhớ từ bot Discord" through `moreSources`) and "Peto đang nhớ", which
    starts with the box "Thêm một điều, ví dụ: Con mèo của mình tên Mơ".
  - List: parts "Bạn", "Chủ đề", "Lĩnh vực" (and "Chưa xếp mục" for the legacy entry), rows
    sorted by title (`localeCompare` vi) with title, summary and "Cập nhật hôm nay/hôm qua/14 thg 10"; Sửa and Xóa
    appear on hover or focus (space reserved, so nothing shifts). Phones show title and summary with a chevron only.
    Footer "N/20 mục · M ý" with "Xóa hết" (inline confirmation). The box sends `tell`; its result shows as a toast
    floating at the bottom of the view, with "Xem", which opens the entry with the new details tinted.
  - Detail: "← Trí nhớ", the section, the title (focused), Sửa and Xóa, "Cập nhật lần cuối", "Tóm tắt", "Chi tiết", and a
    "Bảo Peto đổi hay bỏ điều gì" box for that entry. Sửa edits title (not fixed), summary and one detail per
    line. Esc steps back (stop editing, then back to the list) without closing the Settings dialog; focus never drops to
    the body, which would let the next Esc close the dialog.
  - Deleting is immediate; the toast's "Hoàn tác" recreates the entry with `POST`. Errors roll back and show the
    server's Vietnamese message; the tell box keeps its text on failure.
  - The section reloads whenever it becomes the one shown. Nothing polls the memory after a turn. The first load shows
    labels at once and grey placeholders for the data (`frontend.md`, "Settings and the account menu"); while old notes are being
    sorted, a bordered line with the icon variant says "Peto đang xếp các ghi nhớ cũ vào từng mục…". A bare "Đang tải…"
    line was there before and the owner found it unprofessional (2026-10-15).
  - Deleting a Companion thread (conversation list, since 2026-10-25; "Bắt đầu lại" and its dialog saying memories
    are kept were removed) never deletes memories.
- **Tests.**
  - `backend/tests/test_companion_memory.py`. In a conversation the mock (`ai/mock._memory_changes`) answers
    `__nho__:text` (adds to Hồ sơ), `__sua__:id:text` (replaces an entry's details), `__quen__:id` (deletes) and
    `__muc__:section:title:text` (new entry); a sort puts every old note into Hồ sơ; a tell starting with "bỏ", "quên"
    or "xóa" drops details sharing a word, anything else is added to the entry (or Hồ sơ). A summary call becomes the
    old summary plus the user lines it was given. The summary tests shrink the window with
    `features.chat.service.MAX_HISTORY_MESSAGES` and `companion_memory.SUMMARY_BATCH` (both 4).
  - Provider spies must filter out `MEMORY_MARKER` and `SUMMARY_MARKER` as well as `TITLE_MARKER`.
  - Chat sharing, roleplay exclusion, the upgrade migrations, legacy sorting, tell, manual edits, undo and the
    `_seen` guard are covered there too.
  - Frontend: `MemorySettings.test.tsx`, and in `Companion.test.tsx` the absence of a notice and the reset dialog.
  - Real model behaviour (how well Grok sorts and routes notes) has not been checked; only the mock has run.

### Searching past chats (since 2026-11-24)

Memory keeps distilled facts but could not reopen what was said in another chat ("hôm trước bạn chỉ mình sửa lỗi Excel
thế nào?"). The owner compared ChatGPT (past chats pulled in silently every turn) and Claude (a search tool used on
demand, shown in the UI) and chose Claude's way, with found chats listed inside the "Đang làm" timeline (mockup
"cách 1").
- **Tools** (`shared/past_chat_tools.py`, only on Chat turns): `search_past_chats(query, days)` matches every keyword
  in one message, accent-insensitive (`fold`, like the sidebar search), up to 5 chats with 2 snippets each; an empty
  query with `days` lists recent chats. `read_past_chat(conversation_id, start_id)` pages through one chat (12,000
  characters per call, 3,000 per message, `next_id`). Results go to the model as data that may be outdated; the
  UI-only `_chats` list is removed first.
- **Scope**: the owner's own `chat` conversations with persona `assistant`, not archived, never the open chat or a
  version of it (same `branch_group`); inside a project only that project, outside only chats without a project; one
  row per version group (the newest).
- **Switch**: Settings → Trí nhớ → "Tìm trong cuộc trò chuyện cũ", on by default, stored in `chat_settings.past_chats`
  (separate from the memory switch); `GET /api/companion/memory` returns `past_chats`, `PUT …/settings` accepts
  `{past_chats}` and/or `{enabled}`. Off means the tools are not offered (`capabilities` entry `past_chats`).
- **Prompt**: one rule in `prompts/chat.py` ("## Web chat"): search with short keywords when the user refers to an
  earlier chat, read when snippets are not enough, say which chat and date, treat it as data.
- **Timeline**: `WorkLog.past_chats` merges every search and read of a turn into one `chats` step, even with thinking
  steps in between (the first real try on 2026-11-24 made three steps repeating the same list, which the owner found
  too long): label "Đã tìm trong cuộc trò chuyện cũ" (or "Không có cuộc trò chuyện cũ nào khớp"), detail = the
  keywords plus "đọc lại N cuộc", and up to 6 `chats` `{id, title, at}` that `WorkTimeline` renders as compact
  one-line links ("↳ title  date") to `/chat/<id>`; `.bubble .work-chats` resets the answer's list margins.
- Tests: `tests/test_past_chats.py`, `frontend/tests/WorkTimeline.test.tsx`, `MemorySettings.test.tsx`,
  `browser-tests/past-chats.spec.ts`.

# Dated log (newest first)

## Past-chat search tried live, timeline made compact (2026-11-24, branch `past-chats-compact`, not merged)

First real turn on the deployed `631ce1d`: "hôm trước mình hỏi bạn về Regera với Agera RS…" made Grok search
("Regera Agera RS"), read one chat, search again ("Regera đắt") and answer from "Giá Regera so với Agera RS" (23/11)
in 4 rounds, 11 s, with prompt cache hits. The timeline showed three bordered lists; now one step and one-line rows.

## Searching past chats, Claude style (2026-11-24, branch `past-chat-search`, merged `631ce1d`)

See "Searching past chats". The owner first thought Peto had no memory across chats; it does (entries since
2026-10-15, the owner's last updated 23/11), and what was missing was reopening old chats.


## Custom instructions win over the default personality (2026-11-21, branch `custom-instructions-priority`, not merged)

See "How strongly instructions apply" under "User profile". Not yet tried with a real model: the live site runs the
old prompt until deployed; the plan is to set the owner's kawaii text on a test account and chat with Grok there.


## Delete account (G5) (2026-11-20, branch `g5-delete-account`, not merged)

Built from the owner's design (see "Deleting an account" above). A first try made `current_owner` require a `users`
row; 28 test call sites sign cookies for owners without one, and it would also have logged out any real session whose
row went missing, so revocation uses `deleted_accounts` timestamps instead and changes nothing for live accounts.
Checked on the mock stack: desktop dark and light, phone 375 px with no sideways scroll, the three moods, a real
deletion landing on the login page, and the old cookie then getting 401 on `/api/conversations` and `/api/chat`.


## One-column login page and email without a password (2026-12-25, branch `login-one-column`)

The owner asked for a new login page where an address that belongs to a Google account opens that account, then chose
from mock-ups: one column (over a two-column page with a picture), the "Đã dùng lần trước" label seen on claude.ai, no
password, a code when the mail is opened elsewhere, the waving pear in the mail, and a page for expired links. Behaviour
is described in "Email login (a letter, no password)".
- Removed: `/check`, `/signup`, `/password`, `/reset`, `/reset/confirm`, scrypt helpers, `ResetPasswordScreen.tsx`,
  `passwordRules.ts`, `/#reset_token=`. The one account that had set a password now signs in by mail like everyone.
- The Google accounts whose address Peto does not know yet (5 on 2026-12-25, not signed in since merging was built)
  should use the Google button once; if they come in by email first they get a separate account that is folded in at
  their next Google login (see "Merging accounts by verified email").
- Checked with a real server on this machine (mock AI, temporary database, mails written to a file): same browser, other
  device with the code, "Đăng nhập ở đây", used and unknown links, resending, dark, light, PC and phone.
- Tests: `test_email_login.py` (42), `App.test.tsx` login block, `login.spec.ts` (4 tests x PC/mobile, 6 screenshots each).
- Live, 2026-12-25: the owner's real mail reached the Gmail inbox with the pear, opened in another browser, and the code
  worked first try. It opened an empty email account from 2026-11-19; pressing Google once folded that into their old
  Google account (its chat intact), and the next sign-in by mail opened the Google account.

## Email and password like AIRI (2026-11-19, branch `email-login-fixes`; replaced 2026-12-25)

After hearing why an email login needed a new mail each time, the owner sent AIRI's create-account, welcome-back,
forgot, reset and "too many requests" pages and asked for the same, with a password that only needs 8 characters. Built
as described there at the time; the link-only sign-in for existing accounts is gone.
- Backend: `/check`, `/signup`, `/password`, `/reset`, `/reset/confirm` in `features/accounts/email_login.py`;
  `account_passwords` and the `kind`/`password_hash` columns in `storage/email_login.py`. `move_email_account` also
  carries the password of a folded-in email account.
- Frontend: `LoginScreen.tsx` (six steps), `ResetPasswordScreen.tsx`, `passwordRules.ts`, `emailLink.takeResetToken`;
  API helpers `checkEmail`, `signUpWithEmail`, `signInWithPassword`, `requestPasswordReset`, `confirmPasswordReset`.
- Tests: `test_email_login.py` (47), `App.test.tsx` login block, `login.spec.ts` (5 tests × PC/mobile, 12 screenshots
  each project).
- Not built: setting or changing a password from Settings while signed in (AIRI mentions it); Google/GitHub users set
  one through "Quên mật khẩu". Signing out other devices after a reset needs session versioning.

## Email login fixes after the owner's real test (2026-11-19, branch `email-login-fixes`)

The owner tried it on the live site: an email login and their older Google account with the same Gmail address stayed
two accounts, the name showed `tr•••@gmail.com`, and signing in by email after signing out asked for a new mail.
- Split accounts: the email login came first, so it created an email account; the "never move old accounts" rule then
  kept the Google one apart. Now the email account is folded into the Google/GitHub account on its next OAuth login
  (see "Merging accounts by verified email"). A user whose Google session is still open is merged at the next Google
  sign-in, not before.
- Name: the part before @.
- A new mail after signing out is how email-link sign-in works (Slack, Notion, AIRI); see the owner's decision on a
  remembered device, if any, below this entry once taken.
- Tests: `test_email_login.py` (fold-in with data, refusal for non-email sources, display name, old masked name).

## Email login, AIRI-style login page, account merging, Terms and Privacy (2026-11-19, branch `login-email-steam`, not merged)

The owner sent AIRI's sign-in page (email + Continue, "or", Google, GitHub, Steam, Terms line) and asked for it in
Peto, with email via Resend (sending) and Cloudflare Email Routing (receiving), Steam, and Terms/Privacy under `/docs/`
like AIRI. Three mockups (Như AIRI, Thẻ Peto, Tài khoản trước); the owner picked "Như AIRI" and said to drop Steam.
Discord stays: it is the only way to the bot's memory gateway. The same day, in three rounds:
1. A 6-digit code flow; Steam (OpenID 2.0 with `check_authentication`) built, then removed (`e82a874`, `62d28a3`).
2. After seeing it, the owner sent AIRI's link flow (inbox page, mail button, "Email verified" tab): link plus code
   (`b2dfdf7`).
3. The owner found the inbox page too wordy ("bám sát mẫu"), wanted a mail opened on the phone to sign the computer
   in, and asked for Google/email accounts with one address to be one account. Code removed, cross-device sign-in
   with a confirmation step, merging by verified email (see the two sections above).
- Backend: `features/accounts/email_login.py`, `storage/email_login.py` (`email_accounts`, `account_identities`,
  `email_login_links`; the code table of round 1 is dropped at startup), `auth._linked_owner`, config
  `RESEND_API_KEY`, `PETO_EMAIL_FROM`, `PETO_EMAIL_REPLY_TO` (`.env.example`). `conftest` sets a fake Resend key and an
  autouse `sent_emails` fixture that replaces `deliver`, so no test can send mail.
- Frontend: `LoginScreen.tsx`, `EmailLinkScreen.tsx`, `emailLink.ts`, `sendLoginEmail` / `openEmailLink` /
  `emailLoginStatus` in `api.ts`, `App.signedInByEmail`, account labels "Email" / "Đăng nhập bằng email".
  `browser-tests/login.spec.ts` with nine screenshots (sign-in dark and light, inbox, verified tab on PC and mobile;
  the phone's confirmation page).
- Docs: `dieu-khoan` and `quyen-rieng-tu` in `articles.json` (group Trợ giúp), drafted from the code and these notes;
  the owner still has to approve the wording (see `docs-site.md`).
- Tests: backend `test_email_login.py` (same browser, phone confirm, deny, a stranger polling, one use, newer mail,
  expiry, origin, limits, nothing stored, merging both orders, unverified email, old accounts kept, GitHub primary
  email, Discord refused), `test_auth.py` (new scopes); frontend `App.test.tsx` (7 login tests); Playwright
  `login.spec.ts` 6 passed (a second tab of the same context, and a separate "phone" context that confirms).
- Not tried for real: a Resend send from the VPS, delivery to Gmail/Outlook inboxes (spam placement), Google and
  GitHub returning the email with the new scopes, the `CF-Connecting-IP` limit behind the real tunnel (see
  `unverified.md`).

## Conservative automatic memory attribution (2026-10-27, committed `ee8c6db`, not deployed)

Owner reported another person's cat Blue became their pet in Profile, and authorized implementing clearer attribution,
no uncertain guesses and durable-only automatic retention. No original chat/extractor trace was available; identified
code weaknesses, not a proven single incident cause: subjectless-writing instruction, no preceding referent context,
and free-form model changes without source evidence. Details: `backend/features/companion/memory-grounding.md`.
- Auxiliary memory prompt now preserves subjects/ownership and rejects third-party anecdotes, assistant claims,
  quotations/fiction/inferences and transient problems as personal facts. Summary/legacy/manual prompts also preserve
  attribution. Automatic extraction uses a separate typed contract; manual Memory-page APIs keep string details.
- `memory_grounding.py`: new facts require subject=user/certainty=explicit/retention=lasting, a new user message ID
  and its entire normalized nontruncated utterance. Existing strings are retained, not newly authorized. Vetoes for
  common VI/EN third-party/uncertain/temporary/negated-ownership signals are conservative, not semantic truth proofs.
- Extraction JSON has role/ID/conversation and context_only/new_messages. At most4 preceding rows/thread and12 total,
  plus existing12 new rows; text1500max. Prior context cannot authorize new facts; all source snapshots revalidated
  under write lock; no reads before off/forget boundary. New DB helper `memory_context_before` is owner/card/provider
  scoped. No extra LLM request; input/output tokens can increase due to evidence and context.
- Automatic changes retain omitted facts, reject unsupported title/summary rewrites; explicit grounded `forget` handles
  correction/removal. Real removals reset entry summary and invalidate Companion summaries atomically. Revision/
  updated_at guard covers whole-entry removal too; rejected proposals do not wipe summaries. Forget moves context
  boundary forward. MockProvider emits the real contract; no production test bypass or Blue-specific exception.
- No bulk repair of stored memories or live VPS data edits. User can correct Blue in chat after deployment or edit
  Settings; interpretation still depends on model labels, with conservative omissions possible. No frontend/env/
  dependency/SQLite schema changes; backend restart only. Tests use fake model/gateway; no paid API calls.
- Final verification:149 passed across `test_memory_grounding`, `test_companion_memory`, `test_memory_scope`,
  `test_discord_memory`, `test_discord_memory_settings`, `test_companion_cards`, `test_byok`; `git diff --check` clean.

## Discord bot memory import switch (2026-10-27, complete locally, committed `02af2a4`, not deployed)

Account settings now has one existing-style SettingsSwitch, "Trí nhớ từ bot Discord", visible only for Discord logins (in
Settings → Trí nhớ since 2026-12-24).
Defaults on to preserve current behavior. Choice is stored server-side in additive `users.discord_memory_enabled`
(default1), not reset by OAuth upsert. No bot writes, deletion, new env/dependency or changes to Peto's own memory toggle.
- GET/PUT `/api/account/discord-memory`: strict boolean only; identity from verified session, Discord numeric owner
  only (403 for other providers), no-store. Can save even if gateway unconfigured/offline. Settings never fetch memories.
- Shared `prompt_context._build_system_prompt` checks the stored flag before gateway fetch; applies to Web Chat and
  normal eligible Companion turns. Existing `memory=False` exclusion for BYOK/custom cards remains. Off stops new
  bot reads; it does not erase earlier answers, summaries or personal memories already saved from past interactions.
- UI loads on opening Account, re-reads when reopened, aborts stale reads, remounts per owner. Optimistic switch with
  save lock/rollback; reopening during a save waits before re-reading. Uses existing SettingsRow/Switch styling.
- Tests: backend `test_discord_memory_settings`, `test_discord_memory`, `test_auth`: 64 passed; frontend
  `DiscordMemorySettings.test.tsx` + `api.test.ts`:27 passed; browser `discord-memory.spec.ts`:4 passed on PC/mobile
  emulation (reload, second context/device, failed-save rollback, other providers hidden, dark/light, no overflow).
  Production build passed; docs tests47 passed. Fake gateway/model only, no paid calls. Article docs updated.
- Deploy: backend restart for additive migration + frontend build; no `.env` edits. Owner commits/deploys.

| Before | After | Why |
| --- | --- | --- |
| Discord bot memory is always imported for eligible Discord users | One compact account switch using the shared toggle | Clear per-account control, consistent with other settings |
| Choice has no saved account state | Server persistence and fresh read when Account reopens | Same preference across devices |
