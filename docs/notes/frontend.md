# Frontend notes

Scope: Static serving and routing, Settings and the account menu, the Motion setting and frontend conventions. Visual rules are in `DESIGN.md`.

Moved out of `CLAUDE.md` on 2026-11-12 (G0.2). Write new notes for this area here, not in `CLAUDE.md`. Current behaviour comes first, then the dated log, newest first.

# Current behavior

### Two run modes

- **Dev = two processes.** uvicorn serves the API; Vite serves the UI and proxies `/api`.
- **Production = one process.** `static_files.mount()` serves `frontend/dist` from the
  backend itself, so the VPS needs one port for Cloudflare Tunnel and no nginx. It is a
  no-op when `dist` does not exist, which is why dev is unaffected.

Its catch-all route `/{full_path:path}` **must be registered after every API route** — it
is the last statement in `main.py`. Move it earlier and API 404s start returning
`index.html`. The handler also explicitly rejects paths starting with `api/` as a second
line of defense, and blocks path traversal by resolving under `static_dir`.

On 2026-10-09 navigation moved to React Router's BrowserRouter (declarative mode), scoped to the existing App shell.
`app/routes.ts` maps `/`, `/companion`, `/projects`, `/projects/<id>`, `/imagine` and `/imagine/<root>/<version>` (plus the `/companion/settings/…` pages
since 2026-10-13); it does not implement history itself.
App and Imagine read router location and use navigate for user actions. Tab switches push only when the view changes;
legacy `/#companion`, `/#imagine` and image hashes replace the current entry, preserving query parameters.
Chat remains mounted, and visited Imagine/Companion stay mounted with their existing active props and account keys
on the outer LazyBoundary. BrowserRouter uses `useTransitions={false}` so urgent image selection cannot get ahead
of a deferred location commit when Back is pressed immediately; existing component animations are unchanged.
Docs retains its separate entry and anchor navigation. FastAPI serves index only for declared app paths, after real
files; missing API paths, assets, unknown Docs articles and other paths remain 404. The catch-all still runs last.
`playwright.routing.config.ts` verifies browser history/F5/deep links against the production build with this real
fallback, using mocked user/AI data and a loopback-only server without database access.

**Loading screen like Companion (2026-12-01).** The owner asked for the app's full-page loading to match Companion's.
- **Source.** The design comes from the AIRI fork's `packages/ui-loading-screens/src/components/startup-screen.vue`
  and `ui/misc/progress.vue`.
- **Layout.** The Peto logo and "Peto" in Comfortaa 32px (letter-spacing 0.07em) sit at
  `max(safe-top + 48px, 40vh - 82px)`. "Đang tải" and a 16px rounded track sit at `90% - 14px`, `min(220px, 60vw)`
  wide. Background `--bg`-like #141414 / #fff.
- **Two layers.** `#boot-splash` in `index.html` is plain HTML/CSS and shows the moment the HTML arrives. React's
  `LoadingIndicator variant="screen"` uses the same classes (`.startup-*`, defined in `index.html`) and adds the label
  and track in `loading.css`. `#root:not(:empty) ~ #boot-splash` hides the splash, so the two line up pixel for pixel.
- **Motion.** The track grows from a 48×3 line to 16px with the AIRI spring through `@starting-style`. Peto has no
  real progress here, so a pink segment travels with AIRI's white shine instead of a fake percentage. With
  `data-motion="reduced"` the segment stands still at half width, following the app's own Motion setting rather than
  the OS.
- **Font.** Comfortaa is self-hosted from AIRI's `@fontsource-variable/comfortaa` (latin and vietnamese subsets,
  `public/fonts/comfortaa`, OFL licence copied as `OFL.txt`). The latin file is preloaded; `font-display: block` keeps
  "Peto" from swapping shape.
- **Unchanged.** The outer element keeps `role="status"`, its `aria-label` and the `brand-loading--screen` class that
  tests use. The `panel` and `icon` variants are unchanged.

**Peto-style 404 page (2026-12-01).** The owner sent an illustration (Peto slumped on a monitor showing x_x, an "IDIOT"
sticky note, spilled drink) and a reference design. From the mockups they picked "Bàn làm việc".
- **Layout and look.** Text on the left, Peto on the right; on phones Peto comes first. A big rounded "404" in Peto red
  with a sticker-like stroke and shadow, the heading "Ơ… không thấy trang này rồi", "Về trang chủ" and "Quay lại".
- **Links.** A "Có thể bạn đang tìm…" card links to Trò chuyện, Tải Peto Agent (`/download/`), Companion and Hướng dẫn.
  The owner asked for Agent in place of Tạo ảnh so people find the download page. The header has the Peto logo,
  Hướng dẫn and "Mở Peto". Only real pages are linked; there is no fake search.
- **Look and files.** Cream/red in light, warm maroon in dark, following `peto-theme` like before. It uses the Docs fonts
  (Comfortaa, Be Vietnam Pro from Google Fonts, already allowed by the CSP). `frontend/public/404.html` stays
  standalone (no bundle). The illustration is `public/error-assets/peto-404.webp` (840 px, 79 KB, transparent).
- **CSP and test.** "Quay lại" is wired by an inline script, because the CSP hashes inline scripts and refuses inline
  `onclick`. `test_real_404_page_links_only_to_real_pages_and_assets` checks links, assets and the absence of inline
  handlers.
- **Background on phones (2026-12-02, branch `fix-404-background`).** `html { height: 100% }` made the body's two glows
  repeat after one screen, a visible seam on phones. `body` now has `min-height: 100dvh` and `html` grows with the page.

**Companion as the AIRI build (since 2026-11-15, package 5a).** When `PETO_AIRI_DIR` is set, `core/airi_static.py`
registers `/companion` (308 to `/companion/`) and `/companion/{path}` before the catch-all, so the AIRI app answers every
`/companion…` path, and the catch-all itself refuses `/companion…` with a 404 while `airi_static.active()` is true. The
React app learns it from `companion_airi` in `/api/auth/me` and leaves the router for Companion: the sidebar item does
`location.assign('/companion/')`, and any route that resolves to the Companion view is replaced by
`location.replace('/companion/')` (helpers `AIRI_COMPANION_URL` and `openAiriCompanion` in `app/routes.ts`). Without the
variable, routing is exactly as described above. Details: `companion.md`, "AIRI Companion: `/companion/` serving and
gateway". In dev (Vite on 5173), Vite serves `/companion/` itself, so the AIRI app is only reachable through the
backend's own port; React shows a short notice instead of reloading.

The index page is not served verbatim: the handler inserts `og:image` (plus alt text)
from `app_identity.get_app_identity()` — the bot's Discord CDN icon, already the absolute
URL Open Graph requires. That keeps the domain out of the build and makes link previews
follow the bot icon. The other preview tags are static in `frontend/index.html`; crawlers
such as Discordbot never run JS, so they must stay in the HTML. Because the home page now
awaits `get_app_identity`, that function must never raise.

### Settings and the account menu

On 2026-09-29 the owner asked for a compact account row and menu like ChatGPT's and a settings panel like Claude's, then
picked "Từng mục" from three live variants. On 2026-12-24 they picked "Kẻ thoáng" for its look and content (see the dated
log, "Airy Settings with grey placeholders").

- **Account row** (`.account`, bottom of the sidebar): one line since 2026-12-25, like Claude's: a 26px avatar, the
  display name and the plan. `@username` and the sign-in provider are in the menu and in Settings. There is no gear: the
  row opens the menu, not Settings. A thin line separates it from the list.
- **Account menu** (`AccountMenu.tsx`): the account (opens Tài khoản), Cá nhân hóa, Cài đặt, Hướng dẫn (`/docs/` in a new
  tab) and Đăng xuất (disabled while a reply streams).
  - It is fixed-positioned above the row and rendered outside the sidebar, because the sidebar clips overflow.
  - Focus goes to the first item. Arrows, Home and End move; Esc closes and refocuses the row; a pointerdown outside,
    Tab or a resize closes.
  - It fades out for 110 ms before unmounting, with a timer fallback: jsdom and hidden windows fire no animationend.
- **Dialog** (`SettingsDialog.tsx`, still a `<dialog>` opened with `showModal` in a layout effect). A 216px list of
  sections sits on the left and one section shows on the right. App keeps a `SettingsView` of `{open, section, page}`.
  - **Six sections in three clusters**, separated by a hairline and without names (`CLUSTERS`): Tài khoản, Mức dùng |
    Giao diện, Cá nhân hóa, Trí nhớ | Dữ liệu và kết nối.
  - **Sub-pages.** Đã lưu trữ and Link chia sẻ are sections with a `parent` (Dữ liệu và kết nối), opened by its "Quản lý"
    buttons. The parent stays highlighted, the title gets a back arrow on desktop too, focus goes to that arrow and
    comes back to the button (`data-subpage`).
  - **Links.** `?settings=<id>` accepts every id, sub-pages included; `MOVED` in `settingsLink.ts` keeps the old ids
    `agent`, `ho-so` and `ket-noi` working. Add a line there when renaming a section.
  - **No Companion group since 2026-10-13.** Nhân vật, Giọng nói and Tra web moved to the Companion settings page (see
    "Companion settings page"). Trí nhớ stays here and also appears there.
  - **Opening.** "Cài đặt" in the menu opens Giao diện, "Cá nhân hóa" opens that section and the account item opens Tài khoản.
  - **Focus.** On open, focus goes to the current section's item (on a phone page, to the back button). After opening
    from the menu, closing refocuses the account row (`settingsReturn`), since the menu item is gone.
  - **Mounting.** Visited sections stay mounted and are only hidden, so an unsaved Cá nhân hóa edit survives switching
    sections. `render(section, active)` passes `active` (dialog open, section shown) as each component's `open` prop.
    Sections therefore load their data when shown.
  - **Close button.** It has its own `.settings-close`. The shared `.dialog-close` × still belongs to the other
    dialogs (Nhân vật, Bối cảnh, model check, Beat Sync, documents, the Imagine lightbox). Commit 33d52a4 deleted it
    together with the old settings CSS, and those buttons fell back to the browser's grey box until it was restored.
  - **Phones.** Below 720px the dialog fills the screen. The list of sections comes first; picking one slides its page
    in from the right, iOS style, with a back button. Each cluster is a list of its own. This uses `data-motion` push/pop and is skipped under reduced
    motion. `data-page` on the dialog says which screen shows.
- **Rows** (`settingsUi.tsx`):
  - `SettingsRow` puts the label and description on the left and the control on the right. `SettingsGroup` groups rows
    under a title, with an optional description and one `action` button level with the title (`null` keeps its place).
  - In this dialog rows have no hairlines or cards and groups are 34px apart; those rules are scoped to
    `.settings-dialog`. The Companion settings page uses the same pieces and draws each group as a card.
  - A description is only for what the label does not say. Side buttons in lists are `.settings-button.quiet`.
  - `Segmented` is made of real radio inputs, so arrow keys and `.checked` work. `SettingsSwitch` and `SettingsIcon`
    complete the set.
- **Loading** (`Pending`, `PendingRows`, `LoadingNote`, `LoadFailed` in `settingsUi.tsx`), after Claude's Settings, whose
  loading the owner praised:
  - Everything already known (titles, labels, buttons, empty inputs) is drawn at once. `Pending` wraps only the missing
    piece: its placeholder content keeps its space but is hidden and `inert`, with a grey block over exactly that space.
  - The block appears after 250 ms and then pulses slowly (no pulse under reduced motion); arrived data fades in over
    150 ms. Nothing may move when data arrives: `browser-tests/settings.spec.ts` holds every API back and compares the
    position of a group title on each page, PC and phone. Give placeholders the usual length of the real text.
  - A section already loaded shows its old data while it reloads. `LoadingNote` tells screen readers.
  - Opening the dialog preloads the code of every section, so there is no blank page between sections.
  - Section components render straight into these rows, without their own heading: the dialog shows the section title.
    On phones, inputs and dropdowns drop under their label, while switches stay on the right.
- **Tests:**
  - `App.test.tsx` has a "Menu tài khoản và hộp Cài đặt" group; `browser-tests/settings.spec.ts` walks every page and, with
    `PETO_SHOTS=<folder>`, saves a picture of each one while loading and loaded.
  - The settings helpers in `Companion.test.tsx` and `Hearing.test.tsx` open settings the way a user does: Trí nhớ
    through the account row, the menu and the section; voice, hearing and web search through the gear in the Companion
    chat column, then Mô-đun, then the page.

### Motion setting (Cài đặt → Giao diện → Chuyển động)

Built 2026-10-13, after the owner asked for smooth motion across the web "dù máy đã bật giảm chuyển động". Users who
dislike it reduce it here, like Claude's Appearance → Motion.
- **Choices** (`peto-motion`, `MOTIONS` in `app/preferences.tsx`):
  - "Mượt" (`full`, the default) animates even when the OS asks for reduced motion;
  - "Theo máy" (`system`) follows `prefers-reduced-motion` live;
  - "Giảm" (`reduced`).
- **How it is applied.**
  - The resolved value is `<html data-motion="full|reduced">`. The inline script in `index.html` sets it before React
    runs, so nothing flashes (it runs on /docs too), and `usePreferencesPersistence` keeps it current.
  - `shared/motion.ts` exposes `readMotionChoice`, `resolveMotion`, `applyMotion`, `isReducedMotion` and
    `useReducedMotion`; the last one watches the attribute with a MutationObserver.
- **What follows it.**
  - App CSS: all 25 former `@media (prefers-reduced-motion: reduce)` blocks became `:root[data-motion="reduced"] …`
    rules.
  - JS:
    - the composer's first-send FLIP;
    - phone Settings page slides;
    - the Imagine viewer FLIP;
    - Live2D and VRM "Theo cài đặt chung";
    - the Docs default.
  - The loading logo is still exempt.
- **Tests and checks.**
  - Unit tests: `tests/motion.test.tsx` and an `App.test.tsx` case; Live2D and VRM tests mock `isReducedMotion`.
  - Playwright: `playwright.config.ts` emulates an OS that reduces motion, and `mockPeto` sets `peto-motion=system`, so
    screenshots keep their old meaning. `browser-tests/motion.spec.ts` checks the default and "Giảm" across F5.

## Frontend conventions

- **Visual details live in [DESIGN.md](DESIGN.md)** (English for agents; written 2026-10-11 from the existing CSS):
  colour tokens and the few allowed hard-coded colours, type scale, radii, control heights, breakpoints,
  press/focus/hover/motion rules, the two menu families, select and dialog rules, Vietnamese UI copy (old-style tone
  marks such as xóa, hủy; `…`) and a pre-ship checklist. Read it before frontend work; when code deliberately departs
  from it, update it in the same commit. The same day the owner approved a cleanup of its listed inconsistencies:
  - Action menus (account, conversation/project, avatar, diagram download) share `.popup-menu` in
    `shared/ui/menu.css` on the `--menu-*` tokens. Conversation/project menus gained a separator and a trash icon on
    the delete item, which uses `--danger` instead of `#ef7777`.
  - Appearance-only `:hover` rules moved into `@media (hover: hover) and (pointer: fine)`, so taps no longer leave
    rows highlighted on phones; reveal-on-hover rules keep their focus and touch fallbacks.
  - `button:disabled` moved to `base.css`; unused `.settings-select` and `.conv-delete` CSS was removed.
  - A second pass the same day followed the owner's Grok screenshots:
    - Button hints use the shared `TooltipLayer` (`data-tip`, `data-tip-kbd`, `data-tip-side`) instead of native
      `title`.
    - Ctrl+K opens history search.
    - Hover fills the background (`--panel-3` on `--panel-2` buttons) instead of flashing the border.
    - Bordered inputs share `.text-field`; the archive search was drawn black with the browser focus ring.
    - Every native `<select>` became `Dropdown` (new `ariaLabel`/`className` props, `compact` variant).
    - The Micro row's long note was removed.
- **Stale-response guarding.** Async loads use a monotonically increasing `useRef` counter
  (`loadVersion`, `listVersion`, `authVersion`) plus an `AbortController`; results are
  discarded unless the version still matches. Follow this pattern for any new fetch — fast
  conversation switching is a tested scenario.
- **Notice box** (`shared/ui/Notice.tsx`, `notice.css`, 2026-12-27, "mẫu C" picked by the owner, after Claude): one rounded box,
  exactly as wide as the composer, for everything said above it: offline, a failed turn, reply recovery, usage limits, and the
  same in Imagine and Companion. The icon carries the tone (`warning` yellow, `danger` red, `info` grey); the text keeps the
  normal colour. Never add a second style of banner there. `.error` is left only for the sign-in page.
- **Network errors in Vietnamese** (`shared/api/request.ts`): `fetch` rejects with English "Failed to fetch", which reached the
  screen. Every call to Peto's server goes through `apiFetch`, which throws `NetworkError` ("Mất kết nối. Bạn kiểm tra lại mạng
  nhé."). It still extends `TypeError`, so `instanceof TypeError` checks keep working. New API files must use `apiFetch`. A 5xx
  without a `detail` says the server is busy, not "Yêu cầu không hợp lệ".
- **Offline notice.** `useReplyRecovery` shows "Mất kết nối…" from `navigator.onLine`, which Chrome on Android
  can leave false while the network works (the owner's phone, 2026-10-06, even after F5). While it says offline, the
  hook fetches `/api/auth/me` at once and every 10 s, and any response clears the notice. Playwright still answers
  mocked routes under `setOffline`, so `recovery.spec.ts` aborts that route while offline.
- **Draft preservation.** The composer keeps text and files until the server acknowledges
  the message (the `meta` event). Stop, error and disconnect all keep the draft. A message waiting for the network leaves the
  composer but stays in the draft store (`held`); see "Messages wait for the network" in `chat.md`.
- **Lint.** `npm run lint` runs oxlint with `.oxlintrc.json`, and CI runs it before the tests. `react/rules-of-hooks`
  is an error, `react/exhaustive-deps` a warning (52 at the start, left as they were). ESLint with typescript-eslint
  cannot run here: the project uses TypeScript 7, which has no JavaScript API, and typescript-eslint supports TS
  below 6.1. The React Compiler rules (`set-state-in-effect`, `refs`, …) are off because the app does not use the
  compiler; turning them on reports about 160 places. `no-control-regex` is off (the sanitizers strip control
  characters on purpose), and so is `unicorn/no-new-array`.
- Modals are native `<dialog>` with `showModal()`; `tests/setup.ts` polyfills those methods
  for jsdom.
- An empty chat puts greeting + composer together mid-screen on desktop
  (`.chat.empty-state`); phones keep the composer docked. Only the **first send** slides
  the composer down (FLIP via `element.animate` in `features/chat/useComposerDock.ts`); opening a conversation or
  starting a new one switches instantly on purpose — those are frequent navigation.
- Code blocks only colour the grammars registered in `markdownCode.ts` (with their aliases), and `CODE_LABELS` in
  `features/chat/ChatMessage.tsx` holds the display names. Anything else renders as plain text under an uppercased tag, so a new language
  needs a grammar import **and** a label. Each grammar costs bundle size; add ones Peto actually answers with.
  `markdownCode.ts` walks the tree with lowlight's core itself instead of using `rehype-highlight`, because that
  package always imports lowlight's `common` set, even when given `languages`. The build carried 63 grammars instead
  of 26 until 2026-09-27. A ```mermaid block never reaches `CodeBlock`: `ChatMessage`'s `pre` turns it into a
  `DiagramCard` (see "Diagrams in chat").
- Every finished assistant message has a "Sao chép" button under it (`MessageCopy`, layout A picked by the owner from
  mockups on 2026-09-21: always visible, since phones cannot hover). It copies the **raw Markdown**, not the rendered
  text, so a render problem can be diagnosed from what the model actually wrote. It is hidden while that message is
  still streaming. Code blocks keep their own button; both share `useCopy`. Their accessible names differ ("Sao chép"
  vs "Sao chép câu trả lời"), so tests match the code button's name exactly.
- One KaTeX for the whole app: `package.json` `overrides` pins `katex` to the direct dependency (`"$katex"`), so Chat
  (`rehype-katex`), the Word viewer, Mermaid and `micromark-extension-math` share one copy and one CSS file;
  `tests/katexSingleVersion.test.ts` fails if a second copy comes back (see the G4.2 log entry).
- Math renders with `remark-math` + `rehype-katex` (`trust: false`, `strict: "ignore"`, in `markdownMath.ts`) after
  `mathMarkdown.normalizeMath` turns `\(…\)` / `\[…\]` into dollar delimiters, skipping code. It also runs
  `tildeNegation`: in LaTeX `~` is a non-breaking space, so a model writing negation as `~p` (common in discrete-math
  textbooks) rendered as " p" and a correct answer looked wrong (reported 2026-09-21). Only a `~` in operand position
  (start of the formula, after an opening bracket, a logic operator or another negation) becomes `{\sim}`; `a~b` and
  `\text{…}~x` stay spaces. It scans by hand instead of using lookbehind so older Safari can parse the bundle. The chat
  prompt also asks for `\lnot` or `\overline{…}`.
- Per-user preferences (effort, theme, imagine quality/resolution/ratio/count, voice on/off, source, voices, fallback
  and the user's own TTS/STT keys, hearing source/mic/language/sensitivity/auto-send, Companion mute and web search,
  character motion and view, web motion `peto-motion`) live in
  `localStorage` behind try/catch helpers. In-flight Imagine state lives in component state,
  so it survives switching tabs but not a page reload.
- Frontend code is grouped under `src/app`, `src/features` and `src/shared`; see `frontend/README.md` for ownership,
  CSS order and import rules. `app/App.tsx` owns chat state and the app shell (split under 900 lines in G3.3; see that
  log entry for where each part went); `app/Sidebar.tsx`, `app/LoginScreen.tsx`
  and `features/chat/ChatMessage.tsx` own their presentation. `Imagine.tsx` and `Companion.tsx` are mounted alongside
  it and receive an `active` prop rather than being unmounted — that is what keeps a running generation
  alive when the user switches back to Chat.
- Settings → "Giao diện" contains the theme selector and Chuyển động. Since 2026-10-13 the shared Settings dialog has no Companion
  group: character motion, voice, hearing, web search, Beat Sync, scenes and diagnostics are on `/companion/settings/`
  (character motion on its Nhân vật page). Saved selections and motion values are unchanged.
- Settings → "Dữ liệu và kết nối", group "Kết nối", manages per-owner GitHub App connections (`features/connectors/`, `storage/connectors.py`).
  Configure the five `PETO_GITHUB_*` / `PETO_CONNECTOR_SECRET` variables described in
  `backend/features/connectors/README.md`; no live connection exists until that setup and user consent are complete.
  Tokens/refresh tokens and PKCE verifiers are encrypted with a separate persistent secret; OAuth state is single-use,
  expires in ten minutes, and is bound to both owner and Peto session. Disconnect removes local credentials and pending
  consent, not the remote app installation or existing chat excerpts. Never pass tokens to the frontend/model or log them.
  Only chat receives request-scoped, read-only GitHub tools (repo listing/files and Actions runs/jobs/logs); title and
  Companion calls do not. Progress uses `connector_lookup` SSE, and sources use the existing source cards. Remote content
  is untrusted data, result sizes are bounded, and log download redirects never receive the GitHub Authorization header.
  The initial catalog contains GitHub only; Google Drive and custom MCP are not implemented.
- **What the first load carries.** On 2026-09-27 the owner picked "make the page load faster, especially on phones".
  The entry chunk (then 1.1 MB, 340 KB gzipped) was cut to what the chat screen needs:
  - **Separate chunks.** The chat entry is about 290 KB, plus React at about 190 KB. Everything else loads in its own
    chunk:
    - Imagine, Companion, and the Settings sections (Profile, character motion, Giọng nói, Peto Agent) load on first
      open, through `preloadable.tsx`.
    - Math (`markdownMath.ts`, KaTeX with its CSS) and code colouring (`markdownCode.ts`) load only once a message has
      `$` or a ```/~~~ fence (`markdownExtras.useMarkdownPlugins`). Until then that message shows plain text, and only
      messages that need the chunk re-render when it arrives.
    - Mermaid loads only when a reply has a ```mermaid block, and the diagram panel on its first open.
    - Keep every `import()` in its own arrow function (`loaders` in `markdownExtras.ts`). With both imports in one
      conditional expression, the build preloaded only one branch's dependencies, and KaTeX's CSS never loaded. The
      hidden MathML then showed as duplicated text (caught in a real-browser check on 2026-09-27; jsdom applies no CSS,
      so the tests cannot see it).
  - **Warming.** Hovering or focusing a nav button warms its chunk. Four seconds after sign-in, while idle, all three
    views are warmed, except with Save-Data or 2G. `preloadable` renders a warmed component directly, because
    `React.lazy` suspends on first render even for a loaded module, and React then holds the fallback for about 300 ms.
    Each instance keeps whichever way it first rendered, so the element type never switches mid-life and state
    survives.
  - **LazyBoundary.** It wraps every lazy part, so a chunk that fails to load shows "Tải lại trang" in that spot
    instead of blanking the whole app. This happens when a deploy has removed the old hashed files, since the build
    empties `dist`.
  - **Where these live.** Settings sections render on their first visit (`SettingsDialog` keeps the visited set), each
    in its own `Suspense`, so "Giao diện" never waits for the voice chunk. Keep the icons the sidebar needs in
    `app/navigationIcons.tsx`, independent of lazy feature modules.
  - **React chunk.** `vite.config.ts` puts React in its own chunk (`codeSplitting.groups`), so a deploy changes only
    the app chunk's hash and returning visitors keep React cached. Never widen that group to all of `node_modules`,
    or KaTeX, highlight.js and three.js would be pulled into the first load.
  - **Branded loading.** `shared/ui/LoadingIndicator.tsx` uses the existing `/docs-assets/logo.webp`, gentle logo motion
    and an indeterminate rose bar. Its stylesheet loads with the main entry so the first lazy fallback and auth wait
    share the same full-screen treatment; the logo is preloaded in `index.html`. Panel/icon variants cover conversation,
    view, settings and image waits. Saved light/dark themes are respected. At the owner's request, loading animations
    remain active even with reduced motion enabled, without delaying readiness or fabricating percentage progress.
    The screen caption is "Loading". Companion keeps this screen until its saved character selection and history
    finish loading and the Live2D/VRM renderer has drawn the first frame. The stage remains measurable underneath;
    the stage/chat reveal together, including re-entry and character changes. Model errors release the loading screen
    to the existing retry UI; a retry reports loading again. Renderer callbacks are ignored after disposal.
    Imagine likewise keeps the full-screen loading through its module and initial library request, without an
    intermediate gallery loader/composer frame. Library failure reveals the existing retry UI; retries retain drafts.
    Its dock is measured in a layout effect after loading and when the view becomes active. Docs article/search
    loading text remains unchanged; only the initial Docs module uses the shared splash screen.
  - **Auth preload.** `index.html` preloads `/api/auth/me` (`as="fetch" crossorigin`), and `getAuthState`'s plain
    `fetch` reuses it. This was checked in Chromium: one request, initiator `link`, no console warning.
  - **Measured.** Cold load on an emulated mid-range phone (Lighthouse's slow 4G, 4× CPU, five runs) went from
    2.63 s to 1.36 s until the composer appears. A first open of Imagine, Companion or Settings takes about 45 ms once
    warmed, and about 0.33 s before that.
  - **Tests.** `tests/lazyParts.ts` preloads the lazy modules in `beforeAll`, so their first transform does not land
    inside a test's timeout. Tests look for lazily rendered content with `findBy…`. `vitest.config.ts` raises
    `testTimeout` to 15 s, and `tests/setup.ts` raises testing-library's `asyncUtilTimeout` to 3 s: under a fully
    parallel run, a few heavy tests passed 5 s without being wrong.
- The composer is `Composer.tsx`, presentational only: draft text and the file list stay in `App.tsx` (the send flow is
  `features/chat/chatTurn.ts`, called with a context App builds on every render) because they hang off the
  draft-preservation rule; just the drag
  state is local to it. `files.tsx` holds what the composer and the message bubbles share
  (`DraftFile`, `formatSize`, `FileGlyph`) so `Composer.tsx` never imports from `App.tsx`
  and no import cycle can form.
- `MessageAttachments.tsx` presents sent Chat attachments above and outside the user text bubble. Images
  reserve their space before loading (sizes: "Attachments like Peto Harness" below); document cards wrap in a row with a file
  icon, full accessible filename, type, size and download link. Ordinary successfully read files have no
  "Đã đọc chữ" confirmation line; partial/failed reading and OCR retain their expandable notices. The
  `chat-user-message` class applies only to user messages with attachments, preserving text-only and Companion
  bubble geometry. This presentation is shared by optimistic messages, server receipts and restored history;
  upload limits, the composer and the payload are unchanged. `MessageAttachments.test.tsx` and the mocked
  `browser-tests/chat-attachments.spec.ts` cover mixed attachments, long filenames, maximum file count, receipt
  layout stability, editing, refresh, themes and desktop/mobile layout without paid API calls.
- **Emoji suggestions** (`shared/emoji/`, 2026-12-31, branch `emoji-suggest`). Typing `:` and two letters opens a list of up
  to eight emoji above the box, as measured on claude.ai that day; the owner wanted English codes only. `EmojiMenu` is placed
  next to any `<textarea>` (the Chat composer and the edit box so far) and listens to it directly, so ↑ ↓ Enter Tab Esc never
  reach the send or cancel handlers while the list is open. The `:` must be at the start or after a space ("10:30", links
  and "abc:so" stay plain). Typing the closing `:` of a full code converts it; pasting or undoing does not. Esc keeps the
  list closed for that code. Insertion uses `execCommand('insertText')`, so Ctrl+Z works.
  - Vietnamese input: Telex rewrites codes while typing (":heart" becomes ":hẻat", ":wave" ":ưave"). `emojiSearch.typedKeys`
    works back to the pressed keys. The list closes 60 ms late so it does not blink while UniKey deletes and retypes.
  - Data: `emojiList.txt` (1,870 emoji, 17 KB compressed) is loaded on the first `:`. Rebuild it with `node ops/emojiList.mjs`.
    Order and ranking match claude.ai. Emoji newer than version 16 are left out: many machines cannot draw them.
- Photos from the web inside an answer: `features/chat/WebImages.tsx`, described in `chat.md` ("Photos from the web").
- Swiping in `ChatImageViewer` (2026-12-27): on touch screens the photos next to the current one are rendered in a strip
  (`.chat-image-strip`) and one finger moves it, for web photos, message images, the composer and the library alike. More
  than 30% of the width or a quick flick changes the photo, otherwise it springs back; the first and last photos resist. The
  settling animation (WAAPI, 280 ms) can be caught mid-way. Swiping only works at fit size: a zoomed photo pans. Pinching
  below fit returns to fit. The stage cancels `touchmove`: without that Chrome starts a fling after a flick and swallows the
  next tap. Reduced motion follows the finger but does not animate the rest. The phone layout with the
  caption below (`captioned`) is only for photos that have `origin`; other images keep the toolbar with zoom and download.
- Clicking a Chat image opens `ChatImageViewer.tsx`, a native modal over the current chat, without changing the URL
  or browser history. Close/Escape restores the trigger's focus without scrolling. The viewer provides original
  image downloads, fit-to-window and 25–800% zoom presets, wheel zoom, mouse drag, two-pointer pinch/pan, and
  a compact percentage-only `ImageZoomMenu.tsx` using the Chat menu styles. It has no visible gesture hints or
  native select; fit is a separate menu item. Escape dismisses the menu before the viewer, with keyboard focus
  feedback only when using the keyboard, and the popup stays scrollable in mobile landscape. The viewer also has
  previous/next controls for images in that message. `imageView.ts` keeps the point under the pointer/pinch center
  anchored and bounds panning; transforms have no transitions so gestures track directly. Pointer ownership is
  limited to the viewer stage; browser zoom remains available elsewhere. Opening a preview during upload keeps
  the modal and zoom when metadata replaces the temporary image URL. Unit tests and the mocked browser suite
  `chat-image-viewer.spec.ts` cover geometry, focus, downloads, unchanged history/drafts/scroll, image failures and
  Chromium touch input; this does not substitute for testing touch feel on physical Android/iOS hardware.
- The desktop sidebar has an unobtrusive right-edge resize separator (`useSidebarResize.ts`). Dragging tracks the
  pointer without a width transition between 220 and 420px and leaves 360px for the main view; at or below 128px the
  sidebar hides at once and comes back if the same drag goes out again. Collapsing preserves `peto-sidebar-width`.
  Preferences are saved only on release. Arrow keys/Home/End resize/collapse it; double-click restores 260px.
  See "Left sidebar" below.
  Chat/Imagine scroll containers extend 6px toward the edge while preserving content padding, leaving a gap
  between the native scrollbar and the separator. Resizing does not touch chat state, drafts, routes or history.

### Left sidebar

Like Claude's since 2026-12-25 ("Như Claude"). `app/Sidebar.tsx` is the frame, `app/SidebarHistory.tsx` the lists.
- **Content**: Cuộc trò chuyện mới, Tìm kiếm (Ctrl+K), Dự án (`/projects`), Thư viện (`/library`), Tạo ảnh, Companion; then "Đã ghim" (only when
  something is pinned) and "Gần đây". Both groups fold (`peto-sidebar-closed`). The filter button of Gần đây groups by day
  (`peto-sidebar-by-day`) and opens the archive. Navigation and lists scroll together.
- **Gần đây lists the 50 latest chats**, project chats too, with a small folder icon. A chat with a document or file shows a
  page icon, one with only pictures an image icon (`media` in `/api/conversations`). "Xem tất cả" opens `/library/chats`;
  the sidebar no longer loads older chats. A chat outside the 50 still gets its name and menu in the header, because
  `/messages` returns `title` and `pinned` (`opened` in `App.tsx`). The server's `unassigned` filter is still
  there but the web app no longer sends it.
- **Loading** shows grey bars after 250ms, never "no chats yet". Long titles fade at the edge; hovering shows a card with
  the whole title and the update day (`data-tip-note`, see DESIGN.md "Tooltips").
- **Collapsed means hidden** (width 0, `visibility: hidden`), there is no icon rail. `.app` gets `sidebar-hidden` and each
  view shows its own `.menu-btn` where the toggle was. Focus moves between the two buttons (effect in `App.tsx`). A new
  view needs a `.menu-btn` or there is no way back to the sidebar.
- **Phones**: the drawer covers the whole screen and closes with ✕ or Escape. The search row is sticky at the top;
  `.app-nav` is `display: contents` for that.
- **Row menu**: `⋯`, right click, or a long press of 450ms (`shared/ui/pressMenu.ts`, also used on the Projects page). On
  phones every `ConversationMenu` slides up from the bottom. After a long press the browser still sends a click to
  whatever is under the finger (the menu's backdrop, even "Xóa"), so `pressMenu` swallows that one click on `window`.
- **Drag to pin** (`app/useConversationDrag.ts`, mouse only): dragging a row onto "Đã ghim" pins it, dragging a pinned row
  onto "Gần đây" unpins it. The target group appears while dragging and turns blue when a drop would count. The row stays
  in its new place while the server answers. No name card shows while dragging (`TooltipLayer` checks
  `html.conversation-dragging`). Escape, or releasing elsewhere, cancels. Off while a reply streams.
- **Cuộc trò chuyện mới always starts a new chat**; from another view, click the open conversation to go back to it. While
  a reply streams it goes back to that chat instead.

### Projects page

`features/projects/ProjectsPage.tsx`, `/projects` and `/projects/<id>` (declared in `core/static_files.py` too). The list
shows each project with its chat count; a project shows its chats, "Cuộc trò chuyện mới" and `⋯`. An unknown id returns to
the list. Chats of a project load when it is opened and stay cached (`useProjects.ensureChats`).

### Library page (Thư viện)

`features/library/`: `LibraryPage.tsx`, `useLibrary.ts` (loading), `libraryApi.ts`. It reuses the Projects page's `.hub-*`
frame; its own classes start with `.lib-` because Tạo ảnh already owns `.library-*`.
- **One path per tab**: `/library` (Gần đây), `/library/chats`, `/library/archived` (Trò chuyện filtered to archived),
  `/library/documents`, `/library/images`. A new tab needs `libraryTab()` in `routes.ts` and `_APP_PATH` in
  `core/static_files.py`.
- **Data**: the two chat tabs use `/api/conversations`; the others use `GET /api/library?tab=recent|documents|images`
  (`storage/library.py`): one UNION over chats, documents, sent files, sent images and Tạo ảnh results, newest first, 40 per
  page, accent-insensitive search. Archived chats and their contents stay out. Tạo ảnh gives only finished originals, like
  that page's own library.
- **Copies count once.** "Thử lại" copies documents and files into the new branch with new ids but the same creation time,
  so rows are grouped by branch group + creation time and the last edited copy wins. A document that exists only in an older
  branch is still listed, and opens that exact branch.
- **Small pictures**: `/api/library/thumbs/{image|imagine}/<id>` and `/thumbs/document/<id>/<version>` give a WebP of at most
  480px, cached by the browser for a day, made on request (two at a time) and not stored.
- **Opening**: `openFromLibrary` in `App.tsx` sets `arrival`, then navigates; when the chat has loaded, effects open the
  document in the right panel or scroll to the message holding the file or image. "Trang mới" uses the same way.
- Images open in the chat's image viewer over the page; its extra button goes to the chat or to Tạo ảnh.
- Switching tabs shows what was loaded before and refreshes it; while typing, the old rows stay until the answer comes. A
  change of the sidebar list (rename, pin, archive, delete) reloads the current tab.

### Search box (Tìm kiếm, Ctrl+K)

`features/search/`: `SearchDialog.tsx`, `searchApi.ts`, `searchText.ts`, `search.css`. One column like Claude's, since 2026-12-25.
- **Data**: `GET /api/library/search?kind=all|chats|documents|images|projects&q=&offset=&limit=` (`storage/search.py`). Same
  scope as the Library (no archived chats, one row per version group, copies counted once) plus projects and the text of
  documents. An empty box lists the newest things without reading any message.
- **Matching** ignores accents and case: the phrase as whole words, then the phrase as part of longer words, then every word
  within 80 letters of each other. Separate words must match whole; only the last one, from three letters on, may be
  unfinished. A match in the name always comes before one inside; newest first within each group. `searchText.ts` follows the
  same rule in the browser to mark the matches: change both together.
- **Snippet and place**: a chat row carries the newest matching message (`message_id`) and one line around the match, without
  Markdown or citation marks. Opening it sets `arrival` (with `find`), and `showMatch` puts the matched words in the middle
  of the screen, opens a folded long user message if it hides them, and tints them for 4 s with the CSS Highlight API (no DOM
  change; older browsers only get the message outline). `arrivals` makes this work for a chat that is already open.
- **Keyboard**: the caret stays in the input (combobox pattern). ↑ ↓ choose, Enter opens, Tab changes the kind, Esc closes.
  Enter pressed before the answer for the current text has arrived waits for it. On touch screens Enter only hides the
  keyboard.
- **"Hỏi Peto “…”"** starts a new chat with the text in the composer, after any draft already there. It never sends.
- No opening animation, on purpose: it is opened very often. Phones get the full screen.

### Right panel of Chat

One panel with tabs on the right of Chat (`features/panel/`, 2026-12-23) holds documents, diagrams, sources and "Thẻ mới".
- **State** is `useRightPanel` over the pure functions in `panelTabs.ts`. Opening something that has a tab goes to that
  tab. Opening a file from "Thẻ mới" replaces that tab. Closing the panel (Ctrl+Alt+B, Esc, its button) keeps the tabs;
  closing the last tab closes the panel; switching conversations forgets all of them. A new chat that gets its id from
  its first message or first saved blank page keeps the panel open. Diagram tab keys are per opening,
  not per code, since ‹ › changes the code of a tab.
- **A chat with no messages but a document** opens with that document in the panel, and the list calls it by the document's
  title until the first message names it (`reopenDocument`, `SHOWN_TITLE` in `storage/conversations.py`).
- **Contents stay mounted** behind the selected tab, so the page being read and the diagram's zoom survive. A document
  tab reloads after `documentRefresh` only once it is the visible one. Sources are the exception: rendered only while
  shown, so there is never a second `#chat-sources-panel`.
- **1100px and below** the panel is a modal dialog over the whole screen, and sources stay the 85dvh sheet
  (`SourcesPanel`, also used by the shared-chat page). Closing the sheet returns to the chat, never to another tab.
- **The "···" button** on the selected document tab: rename, duplicate, version history (written documents), delete.
- **"Thẻ mới"** has four "Tạo mới" tiles. "Tài liệu" opens a blank page (`documents.md`, "Writing on the page"); the others put an opening phrase in the composer (`STARTERS`, `startFromPanel` in
  `App.tsx`): typed text becomes the rest of the sentence, and another tile swaps only the phrase. On narrow screens this
  runs after the modal dialog has closed, because it makes the composer inert. The tiles are hidden in read-only chats.
  Below them: the conversation's files and diagrams.
- **Document tab keys** never come from a new page's id, which exists only after its first save (`page:N`, never reused).
- **Width** (`usePanelResize`): 58% by default, or `min(33.333vw, 480px)` with only sources; each remembers its own width
  (`peto-panel-width`, `peto-sources-width`). The panel keeps 380px and leaves the chat 360px; CSS clamps, so a small
  window does not lose the saved width. Arrow keys 20px (Shift 60), Home/End, double-click resets.
- **"Hỏi Peto"** on a written document un-widens the panel and focuses the composer; on narrow screens it opens a box under the
  page instead (`documents.md`, "Asking Peto about the page").
- **Widening** covers the chat with a negative left margin instead of hiding it with `display: none`, so the chat keeps
  its width and reading position.

# Dated log (newest first)

## Composer laid out like Claude's, "Peto là AI" note (2026-12-27, branch `composer-like-claude`)

The owner asked for Claude's "Claude is AI and can make mistakes." line and picked mock-up A: copy Claude's whole composer layout.
This replaces mock-up B of 2026-11-24 ("Composer pickers inside the box"), which had nothing under the box.
- **Computer.** `.composer-foot` under the box: model button on the right (`ChatSettingsMenu`), and on the left the project
  picker (new chats) or the note (`AiNote.tsx`, opens the "Câu trả lời của AI" part of the terms). In a conversation the box is
  one row (`.composer.one-line`, `useOneLine.ts`) while the text fits; long text, a line break, files, links, a quote or
  dictation bring back two rows. Both layouts use the same elements, so the caret survives the switch. Text width is measured
  on a canvas, never the textarea's height: the two layouts have different widths, so a height check flips back and forth.
- **Why there was nothing under the box before**: the dock has no background, so messages showed through. Now
  `.chat-dock::before` paints the panel colour with a fade behind the row, leaving the scrollbar free.
- **Where the note goes** depends on the width of the chat column, not the device: `useComposerDock` returns `narrow` below
  696px (the composer's full width). Narrow or phone: under the last answer inside `.messages`, only when no reply is being
  written. `endGap` counts it as the end of the chat. Phones keep the two-row box, as Claude does. Read-only chats show none.
- `keepEnd` in `App.tsx` also runs when the note changes place: with reduced motion the panel opens at once and the note was added
  after the scroll position had been kept, so the chat lost its end.
- Claude's exact breakpoint is unknown; the owner's screenshots showed it under the answer at a 525px column and on phones.
- Also fixed: the "Bảng tính" icon in the right panel's new tab stretched, because `studio.css` has a global `.sheet`.
- Also fixed (older bug): leaving Chat for another page hid the dock, which then measured 0, so on return the last message sat
  123px behind the composer. `useComposerDock` ignores a hidden dock.
- Tests: `browser-tests/composer-one-line.spec.ts`, `layout.spec.ts` (row, cover and menu order), `App.test.tsx`.

## Pull to refresh on phones (2026-12-26, branch `pull-to-refresh`)

The owner noticed that pulling down reloads claude.ai but not Peto. `html, body { overscroll-behavior: none }` and `contain` on
`.chat .messages` had blocked it on purpose since 2026-10. In `shared/styles/interactions.css`, touch devices
(`hover: none` and `pointer: coarse`) now get `overscroll-behavior-y: auto` on the page and on the message list: both are needed,
because the browser only reloads when the swipe chains from the inner scroller to the page. Desktop is unchanged.
- It switches off through `html:has(…)` while a `<dialog>` or the sidebar is open, while unsent files are attached, while an
  image prompt is being written, and during the "check your mail" and code steps of login: a reload would lose those. Composer
  text is kept as a draft in `sessionStorage`, and a running answer continues on the server.
- New overlays that are not a `<dialog>` must be added to that selector.
- Chromium cannot simulate the gesture, so `browser-tests/pull-to-refresh.spec.ts` checks the computed values; the real swipe
  needs a phone.

## Search: fewer false hits (2026-12-25, branch `search-fewer-false-hits`)

Found while checking the new search box on the live site:
- Words matched at the start of any word, so "tieng on" listed chats with "tiền" and "ông" anywhere in a long reply: 17 of
  the owner's chats, now 2; "trang web mau" 6, now 1. Vietnamese words are short, so whole words close together are needed.
- The snippet put 40 letters before the match, which cut the match off on phones. Now 16.
- A message opened from search kept the browser's white focus outline until the next click.

## Search box in one column (2026-12-25, branch `search-one-column`)

The search from November showed only chat names, with a preview of the end of the chat rather than the match, no dates, and
opened the chat at its end. After a look at Claude, ChatGPT and Grok the owner picked "Một cột như Claude" over a two-column
mock-up that kept a preview.
- Taken from Claude: one column, kinds as tabs, bold matches, key hints. From ChatGPT: the snippet on its own line, dates on
  the right. From Grok: "Hỏi Peto …" when nothing fits.
- Removed: `app/HistorySearch.tsx`, `getConversationPreview` and `/api/conversations/{id}/preview` (nothing else used them).
- `storage.conversations.fold` now folds letter by letter through `str.translate`, which also speeds up the Library and
  archive searches. Made-up account of 4,000 messages, 1.2 million characters: about 90 ms per search on the owner's PC.
- Tests: `backend/tests/test_search.py`, `SearchDialog.test.tsx`, two cases in `App.test.tsx`, browser spec `search`.

## Library page (2026-12-25, branch `library-page`)

Second package of the sidebar work, after the owner's "Như Claude" choice. Behaviour: "Library page" above.
- Added in the same package: small icons on chats with a document or image, "Xem tất cả", restoring an archived chat from its
  `⋯` menu, and the header title of chats older than the 50 in the sidebar (missing before, also when opened by search).
- Bug found on the live site and fixed: the name card of another row appeared while dragging a chat to pin it.
- First version listed only the newest branch's documents. Reading `fork()` showed that a document made in an older branch
  would vanish from the page, hence the grouping by creation time.
- On phones the viewer's "Mở cuộc trò chuyện" button was centred with `transform`, which the pressed state in
  `interactions.css` replaces, so it jumped away from the finger and the tap missed. Never place a button with `transform`.
- Not built: deleting or renaming a document from the page (open it first), and previews of spreadsheets, uploaded files and
  edited Word files, which show an icon.

## Left sidebar like Claude's, Projects page (2026-12-25, branch `sidebar-like-claude`)

The owner recorded Claude's sidebar on PC and phone and picked "Như Claude" from two clickable mock-ups. Two packages: this
one, then a "Thư viện" page (chats, documents and images in tabs), which needs a server list of documents over all chats.
While it was being built they asked for long press on phones and sent a video of dragging a chat to pin it.
- Current behaviour: "Left sidebar" and "Projects page" above.
- Gone: the 64px icon rail, project folders in the sidebar (and preloading their chats), the image column beside Tạo ảnh
  (the page has its own Thư viện button), the dark backdrop of the phone drawer.
- Not copied from Claude: custom sections ("New section" while dragging) and "Mark as unread".
- Found by the browser test, not by reading: after a long press, lifting the finger clicked the menu's backdrop and closed it.
- `ui`: the menu buttons of Tạo ảnh, Companion and /admin now use the same sidebar icon as Chat instead of ☰.

## Airy Settings with grey placeholders (2026-12-24, branch `settings-airy`)

The owner asked for new Settings after looking at Claude, ChatGPT and Grok together, and picked "Kẻ thoáng" (Claude's
style) over "Khung bo góc" from two clickable mock-ups. Current behaviour is under "Settings and the account menu".

- **Eight flat sections became six.** Hồ sơ is now Cá nhân hóa; Hội thoại đã lưu trữ, Link chia sẻ and Kết nối became one
  section, Dữ liệu và kết nối. "Trí nhớ từ bot Discord" moved from Tài khoản to Trí nhớ. Đăng xuất sits on the account row.
- **Peto Agent machines** are rows instead of a table with a ⋯ menu: last use and connection date under the name, "Dùng gần
  nhất" on the newest (machines often share a name), "Ngắt" pressed twice.
- **Trí nhớ**: the "bảo Peto nhớ" box opens the group "Peto đang nhớ" instead of sticking to the bottom, where it covered the
  end of the list. The undo message floats at the bottom of the view.
- **GitHub** is one row whose "Quản lý" opens its controls below. The tabs, search and filter are gone: there is only one
  connector. Bring them back when there are several.
- **Archived and shared counts** come from the existing lists (`DataSettings.tsx`): at most 50, then "50+".
- Server texts, the Chat prompt line for a missing GitHub connection and the public guides name the new places.

## npm security updates (2026-12-23, branch `npm-security`, cut from `document-editor`)

`npm audit` listed 6 packages; `npm audit fix` (no `--force`, no override) brought it to 0: `react-router` 7.18.8 (also the
new minimum in `package.json`), `dompurify` 3.5.2 and `es-toolkit` 1.54.0 (both ship with Mermaid), `parse5` 8.1.1 through
`hast-util-from-html` 2.1.0 (rehype-katex) and jsdom, `semver` 6.3.2 (install tooling of pixi-live2d-display). None looked
reachable on the live site: the router advisories need server rendering and the app is a plain `BrowserRouter`; Mermaid
calls neither `SAFE_FOR_TEMPLATES` nor `template` from es-toolkit; the browser build of rehype-katex parses with the DOM,
not parse5; `semver` never enters the bundle.

## The chat stays at its end when the right panel changes its width (2026-12-23, branch `panel-keep-bottom`)

- Seen on the live site: at the end of a long chat, opening the panel left the reader hundreds of px above the end.
  `settle` in `App.tsx` already keeps a visible end in view, but the reflow makes the browser anchor the scroll position,
  and that scroll event came before `settle` and cleared `endVisible`. The scroll handler now skips `noteEnd` while the
  width of `.messages` differs from the one last measured (`notedWidth`); `settle` measures it again.
- Reading higher up is left alone. Browser test in `right-panel.spec.ts`: open, drag and close, with and without motion.
- CI on `main` failed once in `Live2DStage.test.tsx` (MAGIC head angle 31.17 > 30): the spring overshoots for some random
  seeds. The Live2D library clamps to the model's range, the fake model does not, so the test now uses a fixed seed.
- `discord-memory.spec.ts` failed once locally: `uncheck()` wants to see the switch off, but the mocked 503 can roll it
  back first. It clicks instead.

## One right panel with tabs, like Claude's (2026-12-23, branch `right-panel-tabs`)

The owner asked whether the right sidebar could work like claude.ai's. After an audit of it (screenshots by the owner)
and three clickable mockups they picked "Như Claude", in three packages: this one (the frame), writing directly on the
page, and asking Peto about a selected passage. Left out: Design, 3D, whiteboard, comments, sharing, hand-edited slides.
- Before, documents, diagrams and sources were three separate dialogs and opening one closed the others. The document
  panel appeared without animation, which the owner pointed out.
- Current behaviour is in "Right panel of Chat" above. The document view lost its own header and file list; downloads
  moved into one "Tải xuống" menu (`PanelMenu`), a plain link when a file has one format.
- The version picker shows only when there is more than one version. Deleting a document closes its tab
  (`DocumentWorkspace.onDeleted`).
- Files: `features/panel/` replaces `chat/useChatPanels.ts`; `DocumentPanel.tsx` became `DocumentView.tsx`; `SourcesPanel`
  now shares `SourcesList` with the tab.
- Tests: `RightPanel.test.tsx` (was `DocumentPanel.test.tsx`), `DiagramPanel.test.tsx`, and `browser-tests/
  right-panel.spec.ts` (tabs, starters, dragging, widening, and the slide measured at a tenth of the speed).
- Measured on an 80-message chat of long replies: opening runs at 12–41 ms a frame, closing 12–24 ms. With the CPU slowed
  four times it drops to a few frames, because the chat text is laid out again as it narrows (as with the sidebar).
- The "···" menu on a tab and the blank page came with the editor (`documents.md`, "Writing on the page (2026-12-23)").

## Attachments like Peto Harness, and ↑ recall (2026-12-22, branch `composer-attachments`)

The owner preferred how Peto Harness handles attachments and picked the compact one of three mockups ("Gọn như
Harness"). Frontend only: uploading as soon as a file is added and a message queue were proposed, not asked for.

- **Composer row** (`AttachmentRail.tsx`): links, files and images share one row that never wraps, so the composer keeps
  its height. It scrolls sideways by wheel, swipe or the edge arrows (mouse only), and a newly added item scrolls into
  view. Images are 64px squares, files and links are cards of the same height, and ✕ sits on the corner.
- **Preview before sending**: an image opens `ChatImageViewer`, portalled to `body` so it is outside the form and does
  not inherit the `--panel-2`/`--line` remix of `.chat-dock`.
- **Sent message**: one image keeps its ratio inside 240px (clamped to 1:4 and 4:1, never upscaled), several are 96px
  squares, files are 52px cards that wrap.
- **No jump** (`sentImageSize.ts`): the server stores no image dimensions, so the browser measures on load and remembers
  them by file name and size, which do not change when the server's id and URL replace the local ones. An unknown image
  reserves 240×240, the largest frame, so loading only shrinks it and the end of the chat stays in view.
- **↑ / ↓** (`sentHistory.ts`): from an empty composer, ↑ brings back sent messages of the open conversation, newest
  first. It goes on only while the text is exactly the recalled message, with the caret at the end and no link card, so
  it never overwrites a draft. Attachments are not recalled.
- Tests: `tests/sentHistory.test.tsx`, `browser-tests/chat-attachment-rail.spec.ts`.

## Composer menus take the composer's colour (2026-12-22, branch `composer-attachments`)

The owner found the near-black menus over the lighter composer unpleasant and asked for one colour. The composer had
moved to `--panel-3` on desktop, but its menus still used `--panel` and `--menu-bg`.

- `--composer-bg` is set on `.chat-dock`: `--panel-3` on desktop (`desktopComposer.css`), `--panel-2` with 4% `--text` on
  phones (`mobileComposer.css`). The composer, the "+" menu, project picker, model and effort menus, mic menu and the
  phone sheets all read it.
- The same rule in `composer.css` remixes `--panel-2` (hover, search field) and `--line` (border, dividers) from
  `--composer-bg` inside those boxes. The root values are darker than the new surface, so they would vanish on it.
- Menus outside the composer (Imagine, image zoom, account and conversation menus) are unchanged.
- Checked in a mock browser: computed colours equal the composer's for all four menus and the effort submenu, in both
  themes, on desktop and phone.

## Racy unit tests in `App.test.tsx` (2026-12-22, branch `fix-flaky-unit-tests`)

After the browser specs below were fixed, CI run 50986172106 passed all four browser jobs but the `frontend` job failed on
one unit test; another had failed the same way on 2026-12-10. Both acted between a React commit and its `useEffect`:
- Login steps focus their first field in an effect, and the test read `document.activeElement` as soon as the heading
  appeared. It now uses `waitFor`.
- When a turn ends, `WorkTimeline` resets the open state in an effect (no longer since 2026-12-24). A click before that effect was undone by it. The
  three tests that click "Đã làm trong…" now flush effects first (`await act(async () => {})`). Repeated 60 times on a
  busy PC, the old test failed and the new one passed.

After `findBy…`, use `waitFor` for anything an effect sets, and flush effects before clicking something an effect resets.

## Browser tests green again (2026-12-22, branch `fix-frontend-ci`)

"Kiểm tra frontend" was red on `main` from c80469e (2026-12-11) on. Only the browser specs were wrong, the app was not:
- `archive` and `connectors` (PC): that commit removed Settings → Peto Agent on purpose, but the PC screenshots still
  showed the entry. Regenerated after comparing old and new. `github-filter-pc` was older still (no "Mức dùng" or "Link
  chia sẻ" either); its 0.5% tolerance had hidden that.
- `discord-memory`: Settings → Tài khoản now always loads the Peto Agent devices. `mockPeto` had no answer for
  `/api/agent/devices`, so a second alert appeared. It now returns an empty list.
- `grok-chat-ux` "table, code and compact…" was flaky (red on 2026-12-10, retried on 2026-12-18; 2 of 8 mobile runs
  locally). `focus()` scrolls the ⋯ button into view, and a scroll event landing after the key press closes the menu,
  which closes on scroll by design. The test now scrolls and waits two frames first: 20 of 20 mobile runs pass.

When a change adds or removes a Settings entry, or a request every Settings page makes, run `archive`, `connectors` and
`discord-memory` too, and add the request to `mockPeto`.

Local result: 364 passed and 33 failed with four workers on a PC already at 100% CPU (47 min, mostly timeouts); those 33
all passed when rerun with one worker. Use at most two workers here, and check the load first.

## Motion polish, missed menus (2026-12-04, branch `composer-menu-motion`)

After deploying "Motion polish" the owner saw that the composer's "+" menu and the "Dự án" picker still opened with no
motion. The first audit had read the CSS of Chat and the shared parts file by file and missed menus defined inside the
composer. A second pass listed every menu and popover by its class instead. Three had no motion:

- **"+" menu on desktop** (`.composer-options`, `chat/composer.css`): it now opens like its family `.effort-options`,
  180ms from `scale(0.95)` at the trigger's bottom-left corner, using a transition with `@starting-style`. On phones it
  sits in the composer sheet, which already slides and switches this transition off.
- **"Dự án" picker on desktop** (`.composer-sheet` inside `.composer-tools`, `chat/desktopComposer.css`): the same
  `<dialog>` that is a bottom sheet on phones becomes an anchored popover on desktop. It now fades and scales from its
  bottom-left corner in 180ms, both opening and closing (`display`/`overlay` with `allow-discrete`).
- **"⋯ Thao tác câu trả lời" under each answer** (`.response-more-menu`, `chat/messageUtilities.css`): 160ms from
  `scale(0.97)`. `ResponseActions.tsx` sets `transform-origin` towards the ⋯ button, bottom when the menu sits above it
  and top when below.
- All three only fade under reduced motion. `.effort-options` already covered the effort, model, dictation, image-zoom,
  Imagine studio and library menus. `studio-options` and `library-layout-options` are inline rows, not popovers.
- **Test:** `motion-polish.spec.ts` now also opens "+", "Dự án" (on a new chat, where the picker exists) and the answer
  menu. Each check collects events until the expected one arrives, because an `animationstart` can land a frame later.

## Motion polish (2026-12-04, branch `ui-motion-polish`)

The owner asked whether to improve Peto Web's animations. A read-only audit (repo skill `improve-animations`, against
`DESIGN.md` §7) found the motion mostly right: no `transition: all`, no `scale(0)`, the Motion setting nearly
everywhere, the history search deliberately instant. The problem was unevenness, where some things animated and others
of the same kind appeared out of nowhere. The owner picked five items. The sixth, the only `ease-in` in the app, was
dropped because it is in the old React Companion (`companionChat.css:203`), which the live site no longer uses.
Not reported, because they were settled: the AIRI loading bar's overshoot, the desktop sidebar resize, and the long
motion on `/docs` and `/download`.

- **Phone sidebar drawer** (`app/mobileShell.css`). It slides in from the left in 260ms and out in 220ms with
  `--ease-drawer`. `display` transitions with `allow-discrete` so closing can slide before hiding; browsers without it
  show and hide at once as before. The backdrop `<button>` is now always rendered (class `open`, `aria-hidden` and
  `tabIndex=-1` when closed, `display: none` after its 180ms fade). Reduced motion: the drawer only fades (160ms). The
  backdrop needs its own reduced rule because `interactions.css` turns off transitions on every button in reduced mode.
- **Conversation, project and avatar menus** (`shared/ui/menu.css` keyframes `popup-menu-down`/`popup-menu-fade`): open
  like the account menu, 160ms, 4px and `scale(0.98)`, from the corner nearest the trigger. Entry only: the conversation
  menu unmounts on close.
- **Dialogs** (`shared/ui/dialog.css`): `.text-edit-dialog` (rename, share, move to project), `.confirm-dialog` (every
  delete confirmation, Agent connect) and `.pasted-text-preview` open like Settings (200ms from 0.97, backdrop 180ms);
  the full-screen image viewer only fades. Closing stays instant.
- **Sources panel** (`chat/sources.css`): enters like the Diagram panel beside it, 240ms, 16px from the right on desktop
  and 24px up as a phone sheet, with its backdrop fading.
- **Notices above the composer** (`shared/ui/notice.css`): the error with "Thử lại" and the reply-recovery line fade
  in and rise 4px in 180ms. A text change in the same notice does not replay it.
- **Tests:** `browser-tests/motion-polish.spec.ts` records `transitionrun`/`animationstart` on PC and phone in both
  Motion modes. The drawer stays visible while it slides closed, so "open the sidebar if it is not visible" skipped the
  tap and then lost the sidebar: the shared `openSidebar` helper now checks the `open` class on phones (any ☰ label),
  and `routing.spec.ts` and `companion-player.spec.ts` use it instead of their own copies.
- **Not checked:** feel on a real phone, and Safari, where `transition-behavior: allow-discrete` needs 17.4 or later.

## Flaky browser tests cleaned up (2026-11-28, branch `fix-flaky-browser-tests`)

Every full Playwright run had 4–13 failures that passed when rerun alone, so a red run told nothing. The causes:
- **Cold Vite.** The dev server compiles modules only when a page asks for them, and on the first visit it also
  optimizes dependencies and reloads. With two workers, the first page of a heavy area (the main app, Companion with
  Live2D and three.js, Companion settings, Docs) took more than 8 s. Tests then failed at their first wait: the
  "Loading" splash hung, a settings heading never appeared, and archive or attachment views were missing.
  - Fix: `browser-tests/global-setup.ts` (`globalSetup` in `playwright.config.ts`) opens those pages once with
    `mockPeto` before any test runs. It takes about 20 s per run.
- **One test was simply too long.** The `routing.spec.ts` test "trang Cài đặt Companion…" walked four settings areas
  in a single test and ran 29–34 s against the 30 s limit, so it failed even when run alone.
  - Fix: it is now four tests: Nghe and Mô-đun with Back/Forward, nhà cung cấp and Bộ não, Nhân vật, and thẻ
    nhân vật with the 404 checks.
- **`mockPeto`'s `route.fetch`** for the stage stub sometimes got `ECONNRESET` from a busy Vite.
  - Fix: it retries twice.

- **Slow first page loads under load.** Even when warm, dev mode serves hundreds of separate module files on each
  page load. With two workers on a busy machine, the first wait after a `goto` sometimes exceeded 8 s.
  - The second run after the fixes above still had 4 such failures, all at that first wait, in different tests from
    the first run: projects, profile, recovery Companion, routing Nghe.
  - Fix: `playwright.config.ts` raises the expect timeout from 8 to 15 s and the test timeout from 30 to 45 s. Real
    failures still fail, a few seconds later.

Results:

| Run | Passed | Failed |
| --- | --- | --- |
| Before | 349–363 | 3–13 |
| Warm-up and split | 377 | 1 (the `ECONNRESET`) |
| Plus retry | 374 | 4 (first waits) |
| Plus longer timeouts | 378 | 0 (twice in a row) |

A single spec run alone in parallel also gets the warm-up, so it no longer hangs on "Loading".

## Live work indicator setting (2026-11-27, branch `chat-work-indicator`)

Cài đặt → Giao diện has two new rows under Chuyển động, which the owner asked for after picking from live mockups:
- **Chỉ báo đang làm**: a dropdown with Machine Love - 1 (default), Machine Love - 2 and Tetris. A live preview of the
  current choice sits left of the dropdown.
- **Kích thước chỉ báo**: a segmented control with Nhỏ, Vừa, Lớn and Rất lớn (16, 20, 24, 32px). Vừa (20) is the
  default.

The choices are kept per browser, like the theme: `peto-indicator` and `peto-indicator-size` in
`features/chat/indicator/indicatorSettings.ts`. A `useSyncExternalStore` hook redraws every open indicator at once and
listens to `storage`, so other tabs follow. The rows live in `features/settings/IndicatorSettings.tsx`. What is drawn is
described in `chat.md`, "Live work indicator". `tests/setup.ts` now stubs `HTMLCanvasElement.getContext` to return
`null`: jsdom returned `null` anyway, but logged "Not implemented" on every live turn.

## Composer menu like Claude's (2026-11-25, branch `chat-settings-submenu`)

Live, the merged menu on the new-chat page (composer in the middle of the screen) needed 492px for 3 models and 6
effort levels and was capped at 414px, so "Rất cao" and "Tối đa" had to be scrolled to. The owner sent Claude's model
menu as the model to follow:

- The main menu lists the models, a line, then one row "Mức suy nghĩ · Tự động ›". That row opens a submenu beside the
  menu (click, mouse hover, → or Enter): a short note ("Mức cao hơn nghĩ kỹ hơn nhưng trả lời lâu hơn.") and the levels,
  without icons, 34px rows. It opens to the right like Claude's when there is room, else to the left. ← or Escape
  goes back to the row; hovering a model closes it. With a single model the menu is just the levels.
- The main menu no longer scrolls (`overflow: visible`), so the submenu is not clipped.
- Measured in a mock browser at 1440×900: the new-chat page shows all 7 Luna levels with room to spare.

## Composer pickers inside the box (2026-11-24, branch `composer-pickers-inline`)

The owner's desktop composer (0385895) put the project, model and effort pickers in a row under the box. The chat dock
has no background, so when the chat was scrolled up, message text showed through behind that row. From two mockups the
owner picked B, like Claude:

- (Moved under the box again on 2026-12-27, see the top section.) Computer (≥721px): one button "Peto · Tự động ▾" (`ChatSettingsMenu.tsx`) inside the composer bar, left of the
  microphone. Its menu has a "Model" group (only with two or more models) and a "Mức suy nghĩ" group, separated by a
  line; choosing closes it. Accessible name "Model: X, Mức suy nghĩ: Y", or "Mức suy nghĩ: Y" with a single model.
  Long labels end in "…" (max 240px).
- The project picker ("📁 Dự án ▾", new chats only) moved next to "+". Nothing sits under the box any more.
- `ModelMenu.tsx` and `EffortMenu.tsx` were removed (the effort icons moved into `ChatSettingsMenu.tsx`).
- The dock now stacks above the "Tin mới nhất" button (z-index 6 over 5); before, that button drew on top of menus
  opening upward from the composer. The dock ignores the pointer, so the button still works.
- Phones are unchanged: `MobileChatSettings` row and sheets under the composer. The same text can show behind that row
  when scrolled up on a phone; not changed.
- Test: `layout.spec.ts` "máy tính: nút "Peto · Tự động" trong ô nhắn…" checks the position left of the mic, the menu
  above the jump button, and the jump button still clickable.

## Stale tests fixed (2026-11-24, branch `fix-stale-tests`)

Tests that had been red for days, none of them a product bug:

- `typeScale.test.ts`: the "✓" that marks the chosen option in a composer picker sheet is 18px since the desktop
  composer (0385895). It is a glyph sized like an icon, so it joins the "off the scale on purpose" list in DESIGN.md §3
  and the test's `GRAPHIC` set instead of changing the owner's look.
- `projects.spec.ts` "thu gọn mục Dự án trống…": the composer's project picker also says "Chưa có dự án.", so the text
  matched twice; the test now looks only inside `.sidebar`.
- PC screenshots re-recorded after checking each diff: `archived-settings`, `github-connected` (the new "Mức dùng"
  item in the Settings nav), `sidebar-menu`, `chat-editor`, `long-chat`, `chat-offline`, `dictation-menu`,
  `dictation-listening` (the desktop composer: narrower box, model and effort pickers below it).

Noticed, not changed: the chat dock has no background, so when the chat is scrolled up, message text shows between and
behind the model/effort pickers under the composer (visible in `long-chat-pc-win32.png`). It was already transparent
before; the owner's composer layout decides whether that row should get a backdrop.

## Type scale (G4.3) (2026-11-20, branch `g4.3-type-scale`, not merged)

Audit item #18: a chat page measured 20 font sizes, and controls without a font rule fell back to the browser's
13.33px. Measured again with `getComputedStyle` on a mock stack (chat with a table, menus, every Settings section):
the visible 13.33px text was the composer's "Gửi"/"Dừng" pill; the rest were icon-only buttons, the "⋯" glyph, the
skip link and one Settings input.

- Found while measuring: buttons that set only `font-size` drew in **Arial** (Chromium's button default here), not the
  app's "Segoe UI": conversation titles in the sidebar, action-menu items, the Settings section list, connector cards,
  "Gửi", "⋯", "+".
- `shared/styles/base.css`: `:where(button, input, select, textarea) { font-family: inherit; font-size: inherit; }`.
  Zero specificity, so every existing class still wins. A first try with `font: inherit` also gave those buttons the
  body's 1.6 line height and made rows clearly taller, so line height and weight are left alone. With the family alone
  those rows are still 2–3px taller, because "Segoe UI"'s `normal` line height is larger than Arial's; that is the
  visible change in the updated screenshots. A size-only rule (no Arial fix, no height change) is the fallback if the
  owner prefers it.
- Send/Stop pill: 13.5px like the effort chip beside it, `line-height: 16px` so it stays 34px high.
- Off-scale sizes in the app shell moved onto the `DESIGN.md` scale: Settings "Cài đặt" heading 17 → 19 (same as the
  page title), Dropdown group labels 11.5 → 12, document card details 11.5 → 12, document panel file size and note
  10 → 11, Imagine option descriptions and the mobile tool label 10 → 11, file-drop overlay title 24 → 22.
- Left as is, now listed in `DESIGN.md` §3 as graphic text: file-extension tags (10), Imagine's source badge (10), big
  avatar initials (24), glyph buttons ("×" 24, "+" 20, Imagine 25), and the password reset title (28, from the new
  login page). Scoped areas (Companion, Peto Media Player, Docs, Admin, Imagine's welcome) keep their own sizes.
- `tests/typeScale.test.ts` fails when app-shell CSS (`app/`, `shared/`, chat, Settings, projects, connectors,
  diagrams, the document panel) uses a px size outside the scale, and checks the base rule.
- Tests: Vitest 1,197 passed (2 new), lint 0 errors, build passed. Twelve Playwright baselines re-shot (sidebar menu,
  chat markdown, profile, connectors, project sidebar/chat). Three of the old baselines (`chat-markdown-pc`, `profile-*`,
  `project-chat-pc`) had been taken before the page finished rendering (old "Sao chép" labels, no table actions, the
  pre-load Settings list); they only passed because `toHaveScreenshot` retries until a frame matches. The new ones show
  the finished page. Full local run: 328 passed; the 7 failures were load timing (3 passed on a one-worker rerun; the
  archive and Companion settings routing tests also fail on `main` on this machine). CI not run yet.

## Vite 8.3.8 and Vitest 5.0.5 for security advisories (2026-11-20, branch `vite-security`, not merged)

Vite's critical dev-server advisory GHSA-p4f5-76q4-ffq7 (patched in 8.3.7, 8.2.5, 8.1.7, 7.3.8, 6.4.6) covered the
installed 8.2.2; `npm audit` also listed six other Vite advisories in 8.2.0–8.2.2 (launch-editor on Windows, cross-origin
script through custom middleware, files outside `server.fs.allow`) and Vitest 5.0.0–5.0.2 (`@vitest/mocker` code
injection). Now `vite ^8.3.8` and `vitest ~5.0.5` (5.1.1 was two days old, so the 5.0 patch line was kept), plus
`npm audit fix` within existing ranges for `undici` 7.30.2 (jsdom, high), `qs` 6.17.1 and `dompurify` 3.4.18 (ships with
Mermaid); `npm audit` reports 0. Production serves the built `dist` and never runs the dev server, so the live site was
not exposed; the risk was the dev server on the owner's machine (and the Playwright web server).

## Browser tests back in CI (2026-11-13, branch `ci-browser-tests`, not merged)

Every "Kiểm tra frontend" run from #129 to #147 was cancelled at the job's 15-minute limit while Playwright ran (one,
#134, failed early). On CI the suite runs with one worker and one retry, so each broken test cost two timeouts; #146
reached 131 passed, about 15 PC tests failing and 208 not run before the cut. Nobody saw the failures, and they piled up
as the UI changed. The workflow now runs lint, unit tests, the build and a type check of `browser-tests/` in one job,
and Playwright in a 2×2 matrix (`pc`/`mobile` × `--shard=1/2`, `2/2`), 20 minutes each, with one artifact per job.

What was broken was the specs, not the app. Each fix follows a deliberate UI change:
- e96fd91 (send mode, 2026-10-26): the Companion Send button is `type="button"`; with a draft, Send replaces Stop
  ("send stops the reply and sends", like AIRI); phones hide the round mic while the composer has text (Send stands
  there), so mobile steps go through the "Nghe" sheet; the voice-preparing button merged into Stop; replaying a
  message moved into the message action menu ("Nghe lại", whose touch-opened menu ignores clicks for 400 ms).
- The Companion header no longer shows state as text ("Đang nói…", the brain name); it is only in the
  screen-reader live region `.cchat-head > [aria-live="polite"]`, which the specs now read.
- Companion bubbles are `.cchat-bubble`.
- The shared `/api/chat` mock now ends with `done` carrying `message_id`, like `features/chat/service.py`; without it
  the app correctly re-reads the messages for stable ids and `routing.spec.ts:217` saw one read.
- Stale screenshots (archive, layout, projects, recovery; PC and mobile) were regenerated after reviewing the diffs:
  they showed the current icon-only copy actions, the message action row and the AIRI-style Companion panel.

Local result after the fixes: 320 passed, 5 failed, 45 skipped (two workers). The five failed on the first page load
under load and passed when rerun; `routing.spec.ts:364` fails at varying steps after reloads with two workers and
passes 3/3 with one (CI's setting).

## Lint and App.tsx split (G3.3) (2026-11-13, committed on branch `g3.3-eslint-app-split`, not merged)

Audit package G3.3. oxlint 1.90.0 (pinned) replaces the planned ESLint, for the TypeScript 7 reason under "Lint"; it
found no hook-order violation in app code (three in test mocks, rule off for tests) and a few small issues that were
fixed (a ternary used as a statement, needless escapes, `'\overline'` missing a backslash in a test, unused imports).
`App.tsx` went from 1,877 to 895 lines in steps, each committed with the App tests green. Bodies were moved, not
rewritten: functions that read many render values (`sendChatTurn`, `projectActions`, `renderAppSettings`,
`renderFeatureViews`, `renderConversationDialogs`, `editDraftNotice`) take a context object App builds on every
render and destructure it, so they see the same values as the old closures; render helpers are plain functions, not
components, so the React tree is unchanged. Hooks: `useChatPanels`, `useEditDraftCheck`, `useComposerDock`,
`useDraftFileActions` (`features/chat/`), `useConversationList` / `useRefreshConversations` / `useTitlePolling`,
`useCompanionShell`, `useSettingsMenu`, `useSearchShortcut`, `usePreloadWhenIdle` (`app/`), `useProjectDialogs`
(`features/projects/projectDialogs.tsx`). Cost: the eager App chunk grew 2.8 KB gzipped (108.4 → 111.2 KB, App plus
the former `characterLibrary` chunk it now absorbs), mostly property names of the context objects. Tests: 1,177 vitest
pass, and the build passes. The local Playwright PC/mobile run is not usable as proof: the full run had 68 failures, but
`main` (`144ee85`, built in a temporary worktree) fails the same way. On the five failing spec files, main failed 48 and
the branch 52; the branch-only names were all PC tests whose mobile twins pass, and a 3× rerun of them failed 5/15 on
main and 3/15 on the branch. The screenshot diffs (for example `sidebar-menu.png`) show up on main too. CI on a clean
runner has to confirm the suite. Checked by hand on the built app (backend serving `dist`, mock provider): send and
the URL change, Stop on a `__slow__` reply (kept after reload), the conversation menu and rename dialog, Tạo dự án,
Ctrl+K search, Settings from the account menu with a lazy section, Companion and back to Chat with the same `.messages`
element (no remount); no console errors.

## One KaTeX version (G4.2) (2026-11-12, committed on branch `g4.2-one-katex`, not deployed)

Audit package G4.2. Before it, `katex@0.18.7` (direct dependency, used by `WordView.tsx`) sat next to three nested
`katex@0.16.47` copies under `rehype-katex`, `mermaid` and `micromark-extension-math`, so the build shipped three chunks
of about 260 KB. It also hid a Chat bug: `markdownMath.ts` imports `katex/dist/katex.min.css`, which resolves to 0.18.7,
while `rehype-katex` rendered with 0.16.47. KaTeX 0.18.0 prefixed its internal CSS classes (changelog:
https://github.com/KaTeX/KaTeX/blob/main/CHANGELOG.md, read 2026-11-12), so Chat formulas carried `.base`/`.strut` with no
matching rule: measured in Chromium, both were `display: inline` and `white-space: normal` instead of `inline-block` /
`nowrap` (strut heights ignored, formulas could wrap mid-line).
- Fix: `"overrides": {"katex": "$katex"}` and the lockfile keeps 0.18.7 (npm first picked 0.18.10; pinned back so this
  package changes no version). The lockfile only loses the three nested katex 0.16.47 and their `commander` 8.3.0.
  0.17.0's only breaking change is the internal `__defineFunction`; `rehype-katex` and Mermaid call `renderToString`.
- Build: one `katex-*.js` (259 KB); `markdownMath-*.js` is now 14.7 KB and `WordView-*.js` 4.5 KB; no chunk contains
  `0.16.47`.
- Checked on a temporary Vite page using the app's modules (deleted before commit): Chat and the Word viewer render with
  `.katex-base`/`.katex-strut` at `inline-block`/`nowrap`, no `katex-error`. Mermaid draws the diagram but leaves `$$…$$`
  labels as text, before and after: the app sets `htmlLabels: false` (`docs/notes/documents.md`) and Mermaid only uses
  KaTeX for HTML labels.
- Tests: `tests/katexSingleVersion.test.ts` (2: one copy for the three dependents; the HTML Chat renders uses classes the
  loaded CSS defines). Both fail on `main`'s lockfile. Vitest 1,164 passed before the new file. The Playwright
  screenshots contain no formulas, so they were not rerun.
