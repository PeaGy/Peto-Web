# Imagine notes

Scope: Imagine (image generation): jobs, library, viewer, edits, mobile workspace.

Moved out of `CLAUDE.md` on 2026-11-12 (G0.2). Write new notes for this area here, not in `CLAUDE.md`. Current behaviour comes first, then the dated log, newest first.

# Current behavior

**Home page "Ảnh của bạn trước" (2026-12-25, branch `imagine-your-pictures`):** the owner asked for a Grok Imagine style
redo and picked the second of two mock-ups. Where older text below describes the welcome hero, the chips above the box, the
phone bottom bar, per-turn sections in the gallery or `GenerationPreview`, this section wins.

- **Order.** Composer at the top of the page with every option inside its box; "Bắt đầu từ mẫu" (9 templates); "Ảnh của bạn",
  a masonry grid of every picture, newest first; "Xem tất cả" opens the Imagine library (it replaced a button with the
  same name as the sidebar's Thư viện). An account with no jobs sees the templates as a grid and no picture section.
- **Composer.** `.studio-dock.home` is sticky inside `.imagine-gallery`. Scrolling past 70px collapses it to one line;
  focusing it opens it again, scrolling or tapping outside collapses it. The collapsed dock keeps the full height in the flow
  (`--dock-space`) so the content never jumps. On phones quality and size share one chip ("Nhanh · 1K"), the collapsed bar sits
  beside the menu button and the opened one sits below it. The library and viewer keep their own docks.
  "+" (`SourceMenu.tsx`) offers an upload or one of the 8 newest pictures.
- **Grid.** `ImagineFeed.tsx` + `PictureTile.tsx`: every picture is its own tile. `masonry.ts` computes column, rows above and
  the sum of ratios; CSS turns those into positions with `cqw`, so DOM order stays newest first and resizing needs no
  measuring. Ratios come from `width`/`height` on each image: the API measures files once and stores them in
  `imagine_images` (`_with_sizes`); an unreadable file gives null and a square tile. Tiles load the library
  thumbnails and fall back to the full file.
  Running, queued and failed turns are tiles too; the 2026-10-15 rules below on ratios, motion and retries still apply.
- **Per-turn actions live in the viewer** (`JobDetails` in `Imagine.tsx`, passed as `details`): Dùng lại mô tả, Tạo thêm, source
  pictures, edit history, and "Xóa ảnh" for the picture shown. A failed turn has "Dùng lại mô tả" and delete on its tile.
  An edited version offers neither Dùng lại mô tả nor Tạo thêm, because its prompt is an edit instruction.
- **Templates.** `imagineTemplates.ts` holds id, fields and `build(draft)`; `TemplateSheet.tsx` is the form. The address is
  `/imagine?mau=<id>`, Back and Escape close it, and drafts survive closing. Only its "Tạo N ảnh" button sends.
  `public/imagine-templates/*.svg` are interim drawings (Đổi phong cách uses a style picture); real pictures cost usage, so
  generate them only on the owner's go-ahead.
- Not copied from Grok: video, voice input, background removal, object separation.

**Library grid rows (2026-12-25, branch `fix-imagine-grid`):** `.library-grid` needs `grid-auto-rows: max-content`. The tiles
have `overflow: hidden`, so their minimum height is 0 and without it the browser squeezed every row into one screen: with
about 20 images the pictures covered each other on desktop (seen on the live site; phones already had the rule).

### Imagine (image generation)

**Gallery generation UX (owner request, 2026-10-15; `GenerationPreview` is `PictureTile` since 2026-12-25):** the tile keeps the chosen ratio and tile positions
from pending to decoded final images. Auto uses a neutral square unless a pending reference's ratio is available;
read that ratio from the displayed source, never eagerly download reference images across historical jobs.
The provisional Auto frame does not claim an output size.
Subtle grain/dots indicate activity only: never show invented percent or fake intermediate AI images. Pause motion
for queued jobs, failed polling, inactive Imagine or a hidden document; honour `data-motion="reduced"`.
Image download/decode failures offer an image-only retry, never another generation POST.
“Tạo thêm” is an explicit new billed batch using the original prompt, count, quality, resolution, ratio and ordered
source snapshots, independent of the current composer draft. It reuses the existing in-flight lock, background job
and uncertain-receipt recovery, never retries an unknown job automatically, and does not create an edit-history child.
“Dùng lại mô tả” restores count too. Templates send only from their own sheet; keep edit suggestions/reference guidance
removed as previously requested. No provider streaming-preview, video, removal or enhancement capability is implied.

For UI polish, apply the owner's selected `emil-design-eng` and `mobile-native` skills when available
(source: https://github.com/emilkowalski/skills). Keep the owner's Grok screenshots and interaction requests
authoritative. Use the existing motion tokens/press feedback; gate hover by pointer capability, retain
keyboard focus, keep touch inputs at least 16px, and preserve pinch zoom and canvas gestures. Do not add
navigation rails or decorative motion by default. `break-ui` is installed for explicit UI stress reviews.
Emulated mobile tests do not certify Safari keyboard, safe areas, or physical touch feel.

Fully separated from chat: its own router (`features/imagine/api.py`), its own REST call to
`/v1/images/generations` (`ai/imagine.py`), its own `imagine_jobs` / `imagine_images`
tables. Chat **intentionally has no image-generation tool**, so Peto never draws when the
user was just talking.

The current frontend submits `background: true` with a unique `request_id`. The API persists a queued job and
its sources before returning 202, then generates and saves the result independently of the HTTP connection.
`GET /api/imagine/{id}` tracks queued/running/complete/failed/unknown; the frontend resumes polling after reload.
Status reads, workspace history and library reads bypass cache and have a 10-second abortable deadline,
including reading the JSON body. This only cancels the read, never the background AI job. Polling accepts each
job as soon as its response arrives, independently of other stalled/failed reads, then retries transient read
failures without another POST. A completed edit updates history and selects its image only if that root is still
open; closing the viewer must not reopen it on a late result. Sort pending IDs so reordering history does not
restart polling. The library, workspace, status and receipt GET APIs send `Cache-Control: private, no-store`;
image files retain their existing cache policy. Clear the connection notice when no jobs are pending.
`GET /api/imagine/requests/{request_id}` recovers a lost POST response without submitting again. The owner-scoped
`imagine_requests` ledger keeps a fingerprint and job ID even after deletion, so duplicate requests cannot generate
a second billed batch. Conflicting reuse is 409; a deleted original request is 410. An uncertain POST receipt lives
in sessionStorage until checked. No automatic paid retry happens on timeout, restart or lost provider response.

The runner uses Imagine's own `admission` limiter (see "Own limiter" in "Style chip, owner queue and variations")
under `imagine:<owner>` and the batch timeout. SQLite serializes
acceptance, allowing one running plus `PETO_IMAGINE_OWNER_QUEUE` waiting jobs per owner (see "Style chip, owner queue and
variations") and at most `IMAGINE_MAX_CONCURRENT + IMAGINE_MAX_QUEUE` accepted image jobs.
Run the backend as a **single process**, as already required by voice: its background tasks are process-local.
Startup marks orphan queued/running rows unknown, and graceful shutdown cancels tracked tasks without replay.
Outputs are only exposed when complete; partial save failure removes them while retaining source snapshots and
an error state. Old clients may still omit `background` and use the original synchronous response/rollback behavior.

Edits accept up to five ordered `source_images: [{data: base64} | {image_id: owned_id}]`; the old mutually exclusive
`source_image` / `source_image_id` fields remain accepted, but cannot be mixed with the new list. PNG/JPEG/WebP
sources are decoded with Pillow and bounded at 8 MiB each (configurable), 16 MiB combined, and 40 MP each.
The Imagine POST route caps the raw JSON body at 24 MiB before parsing, including chunked requests. Sources are
copied per job with explicit `position`, `parent_image_id` and `parent_job_id`, so deleting a prior output never
breaks later edits. Provider JSON uses `image` for one source and `images` for multiple; no multipart API is used.
The API returns both ordered `source_images` and legacy `source_image` (first source). All 15 fixed xAI ratios plus
auto are accepted. Paid provider calls have not been used to verify the current account's multi-image support.

The composer copies Grok's Imagine at the owner's request. Chips above the box pick Nhanh/Chi tiết, the
count and the ratio (`StudioMenu.tsx`, a popover reusing the `.effort-options` classes). The box holds the
source-image button, 1K/2K where Grok has Image/Video, and a round send button whose accessible name stays
"Tạo ảnh"/"Sửa ảnh". Desktop always shows all of it. Below the 720px breakpoint `.studio-dock` floats over
the gallery and collapses to a bar (a library button showing the newest image, a one-line prompt, an options
button) until the prompt is focused or the options button is pressed. A tap outside or a submit collapses it
and blurs the prompt so the phone keyboard hides.

Reference edits use a compact strip of thumbnail attachments. Do not restore the reference-count guidance,
"Gợi ý chỉnh sửa" section, suggestion buttons or their explanatory text: the owner explicitly removed them.
Desktop thumbnails are 56px with a remove button; numbered badges and an accessible first-source action
appear only for multiple sources. File names stay in tooltips instead of large text cards. Reordering
or removing a reference that renumbers others shows a dismissible reminder to check numbered references in
the prompt. Ratio options include purpose hints. The preview's "Thêm làm tham chiếu" appends the viewed
image to the current draft; "Dùng ảnh này" replaces the draft's sources with the viewed image and fills its
prompt from the saved job. It keeps the viewer and large canvas open, replaces the chip/single edit field
with the shared studio composer, and focuses the prompt. Attachments appear above the text; existing
quality/count/ratio controls sit in its footer, and no request is made until Send. The right panel's ratio
and palette prompt actions operate on this same draft. The suspended library must not render another
composer at the same time, to avoid duplicate input IDs and competing refs. `MeasuredImage.tsx` reads actual
natural dimensions after loading for library tiles, previews and comparison panes; it hides previous-image
metadata when the URL changes, rather than guessing dimensions from requested resolution or aspect ratio.

`ImagineLibrary.tsx` opens as a non-modal `<dialog>` within Imagine on desktop, beside the existing app
sidebar; on mobile it remains a full-screen modal. The real sidebar stays usable and can collapse/expand
in both the desktop library and viewer. The gallery behind either view is hidden from keyboard navigation.
It shows output tiles, searches
loaded prompts ignoring Vietnamese diacritics via a top search toggle, and offers medium/small square tiles
(localStorage), All/Liked tabs and created/edited filters. Desktop tiles stay bounded to 240–360px (medium) or
180–240px (small), even with only one image; mobile retains 2/3 columns. Selection/download/delete actions
live in the top bar. Neither library nor viewer adds its own left sidebar/rail. The extra reference-slot guidance row is removed; limits remain enforced by the reference action. The same composer moves into the library, then hides during selection; a ResizeObserver
keeps the last grid row clear of its floating dock. The API returns 40 jobs per page; `before=<last-job-id>` loads earlier jobs with a stable created_at/id order.
The composer appends uploads/paste/drop sources and selected library images (in selection order), with remove and
"Đặt làm ảnh đầu" controls. "Dùng lại mô tả" restores every source. `ImageComparison.tsx` compares a selectable
source and output side by side without stretching. `EditHistory.tsx` follows saved parent links lazily when opened,
including parents outside the current page, and keeps snapshot fallbacks if an ancestor was deleted. A normal click opens the viewer; "Chọn" or a 500 ms long press enters multi-selection. The click generated by releasing a long press is suppressed only for that tile, with an expiry; moving to scroll or cancelling the pointer cancels the timer. Right click opens a per-image menu without entering selection. Selection can share (Web Share with files, hidden when
unsupported), download or delete. Deletion is per image: `DELETE /api/imagine/images/{id}` removes one output
and deletes the job, source image included, once no output is left. `PUT /api/imagine/images/{id}/like` stores
`imagine_images.liked`. Source images of edits cannot be deleted or liked on their own. The heart button lives
in `ImageWorkspace.tsx`, a desktop viewer inside Imagine beside the real app sidebar (modal on mobile):
a fitted image and wide edit prompt in the central area, existing tools across the top of the right
details/action panel (above the image on mobile), zoom/panel toggles, navigation, and side-by-side
comparison in the central stage. `imageTools.ts` implements local normalized crop and vector brush/eraser
strokes with Canvas, extracts a four-color palette, and encodes a new PNG source without overwriting the
stored original. Undo keeps the original plus at most five recent PNG versions in memory; closing/reloading
loses these local drafts, which are labelled as unsaved. Download/reference/edit uses the working PNG;
unchanged images keep their saved ID. A modified reference obeys the existing 5-source, 8 MiB each/16 MiB
aggregate limits. Palette presets only append an editable prompt; no provider request occurs before Send.

The owner's latest desktop screenshots supersede the earlier interpretation of the left tool strip:
info/palette/crop/brush belong in a horizontal row at the top of the right panel. Keep the actual Peto
sidebar visible and usable; never create another navigation sidebar or hide it with a desktop modal.
Back sits at the top-left of the main area, zoom at the top-right. The composer is centered below the
canvas, up to 760px of usable width in an 800px dock regardless of portrait width. Photos retain their aspect ratio and
fit the available height, with extra top clearance when the central area is narrow. Collapsing the right
panel leaves a 60px rail (72px with a coarse pointer) with the existing aspect/reference/share/like/download actions, and an expand
button; it does not add unavailable Grok actions. The full panel groups actions at its bottom. The reaction
row has like/download only: no X social action or duplicate close button. Back closes the viewer. Mobile gives the
image more height and scrolls the detail panel below; the body grid must use `minmax(0,1fr)` to prevent
its controls expanding beyond narrow screens. Opening the viewer suspends the library dialog without
resetting its search/filter state; Back/Escape restores it. Saved versions now appear in an 80px
rail beside the real sidebar, with 64px thumbnails, independent scrolling and overflow arrows.
The rail contains the selected root image and its persisted edits, never sibling outputs from `job.images`.
On mobile it becomes a horizontal strip. Do not animate version selection or wheel zoom.
`imagine_jobs.root_image_id` groups edit jobs under one original output; `edit_parent_image_id` retains
branch ancestry and `edit_kind` distinguishes AI/crop/brush. Existing rows keep NULL roots and their previous
independent library behavior. `/api/imagine` lists roots plus a separate `active_edits` recovery field; children
stay out of the library/gallery/sidebar. Workspace GET resolves an owner-scoped root and its child jobs.
Confirming a crop persists a new file/job with an idempotency receipt, without an AI call. Brush Apply now
requests an AI edit on both desktop and mobile; legacy brush PNG revisions remain readable. Reference uploads
viewed as sources keep temporary crop drafts; applying their brush sketch requests an AI result. Unapplied strokes/prompts remain drafts.
Deleting a root deletes its child jobs/files and preserves request tombstones; active AI/local saves block root
deletion. Source copies used by independent jobs remain independent. Every lookup/mutation filters by owner.
Viewer URLs use `/imagine/<root-image-id>/<version-image-id>` with browser Back/Forward and reload recovery;
the previous `/#imagine/<root-image-id>/<version-image-id>` links remain supported.
These are authenticated workspace links, not public sharing links. Keep dialog opening dependent on initial
library loading as well as the selected image; deep links can resolve before the dialog exists in the DOM.
Mouse-wheel input within the single-image canvas changes its fitted zoom from 50% to 800%, using a
non-passive native listener. Normalize pixel/line/page wheel deltas and keep the image point under the
pointer in place along scrollable axes. Ignore browser zoom modifiers, horizontal scrolling, active brush
strokes and the comparison view. Clicking the percentage restores 100% (the existing fitted scale) and
clears the canvas scroll offsets; plus/minus retain their 25-point steps. Do not animate wheel zoom.
Library and viewer inherit the project's body font, including native buttons, inputs and selects.
Desktop controls are 38px high; viewer panel text is 14px, metadata 12px, and edit text 16px in a
60px-high composer. The panel is bounded to 280–360px. Keep touch targets at least 44px and touch
input text at least 16px. Escape dismisses one library layer at a time; cancellation of the nested delete
confirmation must not also cancel the selection. Resizing across the desktop/mobile boundary switches
dialog modes without clearing the open library's filters.
The mobile library uses a dedicated fullscreen layout: close/select at the top, edge-to-edge tiles,
and a bottom search/filter dock. Compact defaults to three square columns; Wide uses two columns and
the loaded image's natural aspect ratio. Persist mobile density separately from desktop density.
Use explicit max-content grid rows so opening the selection dock never compresses the thumbnails.
Tap views an image; a 500ms hold enters selection and selects it. Suppress the release click and native
touch context menu. Pointer movement/cancel and a second touch anywhere cancel the pending hold; keep
native vertical scrolling and pinch available. Selection shows a top-right check only on picked images,
with the existing share/download/reference/delete actions at the bottom. Hide the dock with zero picks.
Do not mount the generation composer in the mobile library or add an unavailable Tag action.
Mobile controls have 44px targets, search text is 16px, and the header/footer honor all safe-area insets.
Enable viewport-fit=cover only while this mobile library is visible, restoring the previous viewport meta
when it closes or yields to the viewer, so other screens keep their existing viewport behavior.
The mobile image workspace follows the owner's Grok recording (2026-10-08): the image is centered,
small version thumbnails scroll horizontally above the bottom actions, and the direct edit input stays
compact. Render the original thumbnail even before it has edits. Entering tools replaces that dock with
a tool row, horizontal palette presets, or a floating vertical brush-size slider. Collapse the size/color
controls when a stroke starts; keep undo, redo and eraser available. Mobile send always requests one
AI edit, including stroke-only submissions: send the annotated PNG with the selected parent image ID.
Without typed text, use a Vietnamese instruction to turn the sketch into matching image details and
preserve the subject/composition. Crop confirmation still saves PNG versions locally on the server;
do not route brush Apply or mobile send to that endpoint.
Use a separate bottom sheet for metadata, fitted zoom, aspect ratio, comparison and reference actions;
it supports backdrop/Escape dismissal, focus trapping/restoration, and dragging its handle down to close.
Use a non-passive touchstart listener only on custom drag surfaces (drawing canvas, crop box, sheet
handle) to suppress compatibility taps. Do not cancel native scrolling on the version/palette tracks.
The crop overlay takes focus and makes the underlying mobile workspace inert until it closes.
Keep the mobile viewer layout intact. Pending edits cover PNG preparation, the in-flight HTTP request and
the actual pending job for the blurred image, dotted overlay, pending thumbnail and "Đang tạo…" label;
do not wait for the POST receipt to show progress or use timers that fake success. A rejected submission
restores the editable sketch; uncertain requests still require receipt checking before another send.
New results still belong to their root only.
Desktop brush follows the owner's latest Grok references (2026-10-08). Brush size, eraser/color and Style
live in the right panel; sketch undo/redo/delete sit over the canvas next to the existing zoom controls.
Entering brush hides the central composer before drawing. Once there are strokes, redo history, typed text,
or an explicit style, the right panel replaces its usual bottom actions with a prompt, Apply and Reset.
Typing, the first stroke, and pending updates must not resize/reposition the fitted image; reserve a fixed
40px dock for status below it. Reset clears sketch/redo/prompt/style without a request or saved version.
Style defaults to preserving the original. Manga, Illustration, Painting and Realistic (Vietnamese UI labels)
append an aesthetic instruction to the existing edit prompt only on Apply; never send on selection or add
an unsupported provider `style` field. Official xAI image editing docs describe prompt-based style transfer:
https://docs.x.ai/developers/model-capabilities/images/editing . The four consumer dropdown choices come
from the owner's screenshots; the docs do not specify the consumer drawing tool's internal implementation.
Desktop pending blur applies to both the source image and annotation canvas. Clip the white moving dot
overlay to the picture bounds; only animate transform/opacity, never image layout/filter. The dots continue
from PNG preparation through HTTP acknowledgement and job polling, with disabled editing controls and a
pending version thumbnail. Reduced motion keeps static dots/status instead. Always include the root thumbnail
on desktop too, so the first edit doesn't insert a new rail and shrink the image. Failed sends preserve the
sketch, prompt and style. Keep the uncertain-request receipt checks and parent/root grouping unchanged.
Desktop-specific styles live in `features/imagine/imageWorkspaceDesktop.css`; use project fonts and existing
38px controls. The style menu reuses StudioMenu, with focus restoration without scrolling and Escape closing
just the menu. Do not describe annotated reference uploads as a dedicated mask/inpaint implementation.
Mobile styles live in `features/imagine/imageWorkspaceMobile.css`. Sheet transitions use transform/opacity
(260ms entrance, 160ms exit), tool entrance is 180–220ms, and explicit tool layout changes use a 220ms FLIP
transform captured before the action and measured at the final fitted size before paint. Never restart
picture animations for polling, metadata sheets, color popovers, keystrokes or viewport measurements.
The brush color popover overlays the dock; closing it during a stroke must not resize/move the image.
Measure only nonzero stage dimensions and skip identical measurements; keep an unloaded image hidden
until its real fit is known. Move viewport-fit setup to the viewer lifecycle so selecting a version does
not restore/reapply the viewport meta. Focus restoration uses preventScroll, and thumbnail auto-scroll
only scrolls its own track, never dialog/canvas ancestors. Version navigation and wheel zoom remain instant.
Keyboard actions and reduced motion skip
these transitions. Honor viewport-fit/safe areas, 44px touch targets and 16px inputs; use visualViewport
height/offset for keyboards that shrink only the visible viewport, without resizing during browser pinch.
Chromium emulation covers gestures/layout/animation, but physical-phone keyboard, safe-area and touch
feel still need hardware verification.
The viewer's direct edit field sends one edit result; its "Dùng ảnh này" composer uses the existing studio
controls and request path. Both use
the existing background/idempotency/uncertain-request path, without issuing a request just to attach an image.
Edits submitted from the viewer remain there while pending and select the saved result on completion.
No segmentation, AI mask/inpainting guarantee, transparent-background removal, video or tag manager is
implemented here; do not add placeholder buttons that pretend those features are available.

### Style chip, owner queue and variations (2026-11-28)

The owner asked for a survey of open-source image apps (Fooocus, Easy Diffusion, InvokeAI, LobeHub), then picked
three of the proposed ideas from live mockups (`.claude/skills/prototype`): "Lưới ảnh" for styles, "Trong dòng ảnh"
for the queue and "Trong khung xem" for variations. The mockup harness was deleted after the pick.

- **Style chip.** `StyleMenu.tsx` adds a "Phong cách" chip after Tỉ lệ. It opens a 4-column grid: "Không" plus six
  styles with real sample thumbnails in `frontend/public/imagine-styles/*.webp`. All six are xAI outputs of one prompt
  (an orange cat asleep on a rainy windowsill), generated on 2026-11-28 through the owner's account and shrunk to
  192 px. The first four styles share their labels with the brush styles (`EDIT_STYLES` in `ImageWorkspace.tsx`);
  Pixel and 3D are new. Keys follow StudioMenu: focus starts on the current item, up/down move a whole row, and
  Escape returns to the chip. The menu is anchored to the options row rather than the chip, so on phones it spans
  the composer width. The choice is stored in `peto-imagine-style`. Requests send `style`; the server
  (`IMAGINE_STYLES` in `features/imagine/api.py`) appends the Vietnamese style sentence only to the provider prompt,
  so the saved prompt stays as the user typed it. `imagine_jobs.style` stores the style, the feed shows it as a tag
  with its thumbnail, and "Tạo thêm" / "Dùng lại mô tả" keep it. xAI has no separate style field; this is prompt text.
- **Owner queue.** An account may have one running job plus `PETO_IMAGINE_OWNER_QUEUE` waiting jobs (default 3; 0
  restores the old one-at-a-time rule). The global `IMAGINE_MAX_CONCURRENT + IMAGINE_MAX_QUEUE` cap still applies. Over the cap
  the server returns 429 with "Bạn đã có 4 lượt…". A per-owner `asyncio.Lock` (`_owner_turn`, FIFO) runs one owner's
  jobs in acceptance order. Waiting jobs enter admission with `cooldown=False`, because the cooldown would otherwise
  fail a job that starts right after the previous one.
  - **Claim and cancel.** `claim_imagine_job` atomically moves `queued → running` just before the provider call.
    `DELETE /api/imagine/{id}` on a queued job calls `cancel_queued_imagine_job`, which deletes the job and its
    reference files in one write transaction and returns `cancelled: true`. Only one side can win the race; a job
    that has already started returns 409. A cancelled job never reaches the provider and is never charged.
  - **Not-sent message.** Queued jobs were never sent, so a shutdown or restart now marks them `failed` with
    `QUEUED_NOT_SENT` ("Lượt này dừng trước khi được gửi đi…"). Running and saving jobs stay `unknown` as before.
  - **Frontend.** The composer stays usable while jobs run. The prompt box is `readOnly` (not `disabled`) during a
    POST, so focus stays in it for the next prompt. Sending is blocked only when four of the user's jobs are
    pending (`MAX_PENDING`; the server decides). A waiting job shows "Đang chờ · thứ N" and "Chờ N lượt phía
    trước" (or "Đang chờ đến lượt…" when only other users are ahead), plus a "Bỏ lượt" button in place of
    "Dùng lại mô tả"/"Xóa". The running timer counts from `updated_at`, which is when the job was claimed.
- **Own limiter (2026-12-02, branch `chat-queue-notice`).** Image jobs used to share Chat's `Admission`, so three
  people making images could fill every slot and leave Chat waiting. `features/imagine/api.py` now has its own
  `Admission`, sized by `PETO_IMAGINE_MAX_CONCURRENT` and `PETO_IMAGINE_MAX_QUEUE`. Unset, they equal
  `PETO_MAX_CONCURRENT` and `PETO_MAX_QUEUE`. xAI can therefore get up to both limits added together at once.
  - **Own wait limit (2026-12-05, branch `imagine-queue-wait`).** A background job used to wait at most
    `PETO_QUEUE_TIMEOUT_SECONDS` (60 s, Chat's limit) for a server slot, although one batch may run for up to
    `PETO_IMAGINE_TIMEOUT_SECONDS` (90 s), so in a busy moment a job behind a few others failed with "Đợi lâu quá…".
    Background jobs now wait up to `PETO_IMAGINE_QUEUE_TIMEOUT_SECONDS` (default 300, 30–1800), passed per call as
    `Admission.slot(..., queue_timeout=)`. The page polls the job, so no connection is held open while it waits. The old
    synchronous path (`_generate`, only for tabs from before background jobs) keeps 60 s, because its request is held
    open behind Cloudflare. Waiting behind the owner's own earlier jobs still does not count. Tests:
    `test_rate_limit.py`, `test_imagine_queue_style.py` (a job outlasting the short limit still runs, and its own limit
    still ends it).
- **Variations in the viewer.** `ImageWorkspace` shows a "1 · 2 · 4 + Tạo biến thể" row above "Thêm làm tham chiếu",
  on desktop and in the phone sheet. It is not shown for reference/source images. It is disabled while crop or
  brush edits are unsaved, and while the queue is full.
  - **Request.** A variation is a new root job, not an edit-history child: `variation: true`, `source_image_id` of
    the viewed output, and the original job's quality, resolution, ratio and style. An edit child takes the root
    job's prompt. The server checks that the source is exactly one complete output in the owner's library
    (`_check_variation`) and appends `VARIATION_INSTRUCTION` before the style sentence.
  - **Live xAI test.** Variations were tried for real on 2026-11-28 with a 3:4 café image: the same subject and mood,
    a new angle and details, not a copy.
  - **Display and repeat.** The viewer closes and the gallery scrolls to the new pending job, whose blurred source
    shows behind the tiles. The feed labels it "Biến thể" instead of "Đã chỉnh sửa". "Tạo thêm" repeats the
    variation.
- Tests: `backend/tests/test_imagine_queue_style.py`, `frontend/tests/ImagineQueueStyle.test.tsx`; the old
  "second job is 429" assertion in `test_imagine_studio.py` now expects a queued job that can be cancelled.
