# Peto Docs notes

Scope: The public guides at `/docs/` and how Peto answers from them.

Moved out of `CLAUDE.md` on 2026-11-12 (G0.2). Write new notes for this area here, not in `CLAUDE.md`. Current behaviour comes first, then the dated log, newest first.

# Current behavior

### Peto Docs (`/docs/`)

Public Vietnamese guides, no sign-in. `main.tsx` mounts `Docs.tsx` instead of the app for `/docs` and `/docs/*`. The
backend serves the same `index.html` there with the article's title and description (`core/static_files.py`), and
`/api/docs` returns the articles (`features/docs/api.py`; content in `backend/docs_content/articles.json`, see its README).
Since 2026-09-29 every `/docs` page also carries the `og.png` link preview, through the same `with_preview` as the home
page (the bot avatar when no public https origin is known).

**Peto answers from the docs.** `_build_system_prompt` appends `docs_api.context(...)` of the last 3 user messages on every
Chat and Companion turn (not the Agent CLI).
- It attaches at most 2 articles, whole, with their `/docs/<slug>/` links. It never copies the user's text.
- An article counts only when the text contains its whole title, or one of its keywords as a whole phrase (unaccented,
  whole words). A one-word keyword counts only if it starts with `/` or is in `DISTINCT_WORDS`; other single words only
  serve the docs site's search box. Longer matches rank higher.
- Before 2026-09-29 a message needed "Peto", "Agent"… to get any article, and single syllables of the body picked it
  ("nói" pulled "Giọng nói"). The owner approved the change.
- Keywords live in `articles.json`; `docs_content/README.md` says how to
  write them. `tests/test_docs_api.py` pins questions that must find their article and everyday questions (literature,
  physics, code) that must find none.

- **Companion group** (2026-12-25). `companion`, `nhan-vat` and `giong-noi` were rewritten for the AIRI build at
  `/companion/`, and `khoa-rieng` (own API keys, Ollama) was added. AIRI's docs were used for facts and structure only:
  that repository has no licence file, so no text or images were copied. Character card keywords moved from `companion` to
  `nhan-vat`. The AIRI Companion's own turns go through `/api/companion/v1`, which attaches no docs, so these articles
  reach users through the site and Chat. Labels, menus and the provider lists were compared with the
  live fork on 2026-12-26 (build `db8296a8`, desktop and phone width). The Settings page says "Module", the card editor
  "Mô-đun". Speaking, hearing and own keys were not run (see `unverified.md`).

- **Peto Web group** (2026-12-26). `tro-chuyen` had grown to 8,931 characters, so `context()` cut half of it off for Peto. It is
  now a short guide, and its parts moved to `gui-tep`, `tao-tai-lieu`, `ve-so-do` and `lich-su`. New: `nghien-cuu-sau`,
  `nhap-giong-noi`, `chia-se`, `ket-noi-github`, plus a usage section in `tai-khoan`. Facts were checked against the code.
  - Titles attach articles too, so everyday requests must not equal a title: "Sơ đồ trong trò chuyện", not "Vẽ sơ đồ".
  - `docs_api.search` puts an article whose title equals the query first ("giọng nói" also matches `nhap-giong-noi`).

- **Writing style** (2026-12-26, agreed with the owner after a rewrite sample). Short sentences, numbered steps for actions,
  bold only for buttons and labels, arrows for paths ("Cài đặt → Trí nhớ"), no slogans, semicolons or mid-sentence
  parentheses. `bat-dau`, `tai-khoan`, `lam-slide`, `lam-bang-tinh`, `tao-anh`, `du-an` and `khac-phuc` were rewritten that way.
  Icon-only buttons are described by shape and place ("nút mũi tên ở góc phải ô nhắn"), never by their hidden label, and any
  article that sends people to the sidebar says how to open it on a phone. Yui read all 26 guides as a newcomer on
  2026-12-26 (29 points); each was checked against the code or the live site before editing.
  The legal pages keep their own tone: change them only for facts, when a feature stores or sends data in a new way.

- **Agent CLI group** (2026-12-24, `peto` 1.0). Six written articles describe the Rust `peto`: `cai-agent`, `dung-peto`,
  `lenh-agent`, `quyen`, `mcp` (MCP, skills, own keys) and `peto-cu` (the old Python CLI). The pages once generated from the
  Python CLI's `command_catalog.json`, the `trial` flag and the "CLI x.y.z" badge are gone. Addresses that moved
  (`peto-moi`, `lenh-peto-moi`, `quyen-peto-moi`, `mo-rong-peto-moi`, `skills`) redirect with 301 through `docs_api.MOVED`.
  "peto moi" with a space is not a keyword, because "Peto mỗi…" folds to the same letters. The Chat guide
  (`features/agent/guide.py`) takes its command list from the "- `/…`" lines of `lenh-agent`.

- **Text for readers without JavaScript** (2026-10-06). Peto's own web search found the docs pages empty, since React
  draws the article. `core/static_files.py` now adds `features/docs/snapshot.docs_text` before `</body>`: the article
  as escaped HTML (a small Markdown subset; links only to `/…` or https) plus the list of all articles.
  Until 2026-12-12 it sat in `<noscript>`, and the Peto Agent desktop app still read an empty page: its HTML-to-Markdown
  step (ph `packages/web/tool-web/src/fetch.ts`, Turndown) drops `<noscript>` and anything hidden by attribute
  (`hidden`, `aria-hidden`, inline `display:none`), as other fetch tools do. It is now a plain `<div id="page-text">`
  (`snapshot.page_text`, shared with `/download/`) hidden only by a stylesheet rule: it lies under `#boot-splash` while
  the bundle loads and goes `display: none` once `#root` has content, so visitors never see it and no frontend build is
  needed. With JavaScript off the splash is removed and the text shows. Checked by running ph's own
  `formatFetchOutput` on the old and new pages (about 170 → 4,100 characters for `/docs/cai-agent/`) and in Chromium
  with a delayed bundle; `reader_text` in `test_static_files.py` strips the same elements. Article pages also link their Markdown (`/api/docs/<slug>.md`). There is no
  `robots.txt` or sitemap on purpose: the owner does not want the site promoted to search engines yet.
- **FastAPI's own API docs are off** (`docs_url`, `redoc_url` and `openapi_url` are `None` in `main.py`). Its Swagger page
  answered `/docs` without the trailing slash, so only `/docs/` reached the guide (reported 2026-09-28).
  `test_static_files.py` checks both spellings on the real app.
- **Design.** On 2026-09-28 the owner picked "Bàn làm việc" from three live variants (the repo's `prototype` skill), and
  asked for the look of AIRI's docs on top (airi.moeru.ai/docs; source in `moeru-ai/airi`, `docs/.vitepress`).
  - **Header.** Transparent at the top of an article; once scrolled, the background at 90% plus an 8 px blur, over
    500 ms, as in AIRI's `Layout.vue`. The home page keeps it frosted. The group tab bar below does the same at 80%.
  - **Home** (`DocsHome.tsx`). Peto's art with a pink and a violet silhouette behind it (the same image as a CSS mask),
    plus a pattern tile (`docs-assets/pattern.svg`, a mask tinted by CSS) that drifts diagonally. The text and the three
    layers follow the mouse with the offsets of AIRI's `ParallaxCover.vue`. CSS transitions (1.2 s, outSine) stand in
    for anime.js: each move starts from where the layer is.
  - **Character size** (2026-09-29, the owner asked for it "bigger and wider, like AIRI"). AIRI's cover is landscape;
    Peto's is portrait, so growing it only pushes the face down.
    - The art sits in `.docs-stage`, the space left under the buttons, which is a size container. Its top (hair) tucks
      behind the glass buttons as in AIRI: 9% of its width, at most 80 px.
    - Its width follows the screen (58vw) but shrinks to keep the chin 40 px above the bottom (`338cqh - 135px` and
      `259cqh + 104px`). There is **no px cap**, so like AIRI the character keeps its on-screen size at any browser zoom.
      A 1000 px cap made it shrink at 25% zoom (the owner caught it).
    - `.docs-cover` must keep the image's aspect ratio (`aspect-ratio`, `align-self: flex-start`). The silhouettes are
      `contain` masks sized to that box. A box stretched to the stage's height drew them off the character, again seen
      at 25% zoom.
    - Desktop screens under 780 px high get a tighter title block.
    - The glass buttons dim the art behind them (`--docs-glass-filter`, `brightness(0.72)`), and the slogan has a halo,
      so text over the hair stays readable.
    - Check zoom levels with headless Edge: CSS viewport = physical size / (Windows scale × zoom), and the device scale
      factor = Windows scale × zoom.
  - **Reader** (`DocsReader.tsx`). Group tabs, the group's articles, the article, then the outline (scrollspy) and
    community links. A violet-pink glow sits at the top (`.docs-glow`, gradients, no image). Phones get a "Danh mục"
    drawer (`<dialog>`).
  - **Search** is a combobox in the header (Ctrl K). It ignores diacritics and opens the matching `##` section.
- **Motion.** Once pressed, the header switch decides (`peto-docs-motion`). Until then the docs follow Peto's "Nhân vật
  cử động" (`peto-character-motion`; same origin, so the app setting carries over). Its default ("Theo cài đặt chung")
  follows the web's Chuyển động setting (`data-motion`, set by `index.html` on /docs too). That default is "Mượt", so
  the docs animate even on the owner's Windows with Animation effects off. Before 2026-10-13 it followed
  `prefers-reduced-motion`. Everything that moves sits under `.docs-motion`; without it only opacity fades remain.
- **Assets.** `peto-hero.webp` (263 KB) and `logo.webp` (7 KB) replaced 2.2 MB of PNGs on 2026-09-28. They were made
  with Pillow from the originals, which stay in git history (commit 2ffde96).
- **Names.** Never add a `docs.ts`: Windows resolves `./Docs` to it before `Docs.tsx` (the `LocalVoice` problem above).
  Shared code lives in `docsShared.tsx`.
- **CSS resets sit inside `:where(.docs)`**, so any component class beats them. A plain `.docs a` reset once hid the
  "Mở Peto" label and the track of a switch that is off.
- **Checking it.** A hidden browser pane draws nothing. Use headless Edge with a temporary profile, and emulate
  `prefers-reduced-motion: no-preference`. A capture right after opening something can catch the first frame of its
  fade: a see-through search panel on 2026-09-28 was only that.
- **Tests:** `frontend/tests/Docs.test.tsx`, `backend/tests/test_docs_api.py`, `test_static_files.py`.
- **Terms and Privacy** (2026-11-19, draft). `dieu-khoan` ("Điều khoản sử dụng") and `quyen-rieng-tu` ("Chính sách
  quyền riêng tư") sit in the Trợ giúp group, like AIRI's `/docs/en/about/terms` and `/privacy` (none of AIRI's text
  was copied). The login page links both. They were written from the code and these notes: what each table stores,
  that email addresses are only hashed (Google and GitHub now read the verified address to merge accounts), which providers get data (xAI, OpenAI, Anthropic; StepFun, OpenAI, Alibaba
  Cloud for Giọng Peto; YouTube; Resend; Cloudflare), the read-only Discord gateway, cookies, what users can delete
  themselves, and that whole-account deletion is by request in Discord (there is no button). Second pass the same day, checked against the code: server logs (uvicorn access log behind `--proxy-headers`) do record
  IP addresses and paths, including the history search `q=`; backups are daily with 7 kept (the owner enabled
  `peto-backup.timer`); Agent content passes through the server; data leaves Vietnam with the AI and voice providers;
  the operator can technically read stored data. Sections "Ai xem được dữ liệu của bạn", "Giữ dữ liệu bao lâu",
  "Quyền của bạn", "Sự đồng ý của bạn" (as in AIRI's layout), contact `support@peagy.com` (the owner's choice, also
  the suggested `PETO_EMAIL_REPLY_TO`) next to Discord, and in the Terms "Độ tuổi" and "Luật áp dụng" were added. Still the owner's (and ideally a
  lawyer's) call: the operator's name, where the VPS is, the minimum age (13, parental consent under
  18) against Companion cards that allow adult content with no age gate, and Vietnam's personal-data law (consent,
  cross-border transfer). Update the date line at the top of each page when they
  change, and keep them true when storage or providers change.
