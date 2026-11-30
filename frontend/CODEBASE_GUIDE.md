# Frontend Codebase Guide

This guide documents the **Bud PDF Reader** frontend inside `frontend/` (React 19 + Vite 8 + Tailwind CSS v4 + `react-pdf` v11 + `@base-ui/react`): what each file does, how it works internally, and how components coordinate state and backend API calls.

---

## 1. Architecture & Component Tree

```mermaid
flowchart TD
    MAIN["main.jsx (React 19 Root + CSS)"] --> APP["App.jsx (owns activeDoc state)"]
    APP --> HDR["Header.jsx (brand badge + activeDoc title)"]
    APP --> TBP["ThreeBodiedPane.jsx (resizable split panes, collapsed state, targetPage)"]
    TBP --> USB["UploadSidebar.jsx (Sources list, upload, delete, collapsed rail)"]
    TBP -->|lazy + Suspense| PDF["PDFFileReader.jsx (react-pdf, lazy slots, Markdown cache, More menu)"]
    TBP --> CHAT["ChatbotPane.jsx (SSE streaming QA, citations, collapsed rail)"]

    USB <-->|"/list_files, POST /upload, DELETE /files/{name}"| API[(FastAPI Backend)]
    PDF <-->|"GET /files/{name} -> 307 signed PDF, GET /markdown/{name}"| API
    CHAT <-->|"POST /ask/stream (SSE)"| API
```

### Shared State Flow
1. **`activeDoc` (`App.jsx`):** Tracks the currently selected document stem. Selecting a file in `UploadSidebar` updates `activeDoc` across `Header`, `ThreeBodiedPane`, `PDFFileReader`, and `ChatbotPane`; deleting the active file clears it to `null`.
2. **`targetPage` (`ThreeBodiedPane.jsx`):** Timestamped `{ page, timestamp }` object set when a user clicks a `Page X` citation button in `ChatbotPane` (`onJumpToPage`), telling `PDFFileReader` to scroll/turn to that page.
3. **`sizes` & `collapsed` (`ThreeBodiedPane.jsx`):** Persisted in `localStorage` (`bud-panel-sizes` and `bud-panel-collapsed`) so user layout preferences survive reloads while keeping `UploadSidebar` and `ChatbotPane` mounted across collapse/expand transitions.

---

## 2. Build, Lint & Styling Configuration

### [`index.html`](index.html)
- Minimal HTML shell mounting `<div id="root">`, setting `<title>Bud PDF Reader</title>` and `/favicon.svg`, and loading `src/main.jsx`.

### [`package.json`](package.json) & [`package-lock.json`](package-lock.json)
- Defines scripts (`dev`, `build`, `lint`, `preview`) and runtime dependencies (`react`, `react-dom`, `react-pdf`, `@base-ui/react`, `lucide-react`, `marked`, `dompurify`, `class-variance-authority`, `cn`, `@fontsource-variable/figtree`, `@fontsource-variable/space-grotesk`, `tw-animate-css`).

### [`vite.config.js`](vite.config.js)
- Enables `@vitejs/plugin-react` and `@tailwindcss/vite` (Tailwind CSS v4) and maps the `@` import alias to `./src`.

### [`eslint.config.js`](eslint.config.js)
- ESLint 10 flat config combining `@eslint/js` recommended rules, `eslint-plugin-react-hooks` (v7 flat recommended — enforces React Compiler/ref purity rules), `eslint-plugin-react-refresh`, and `eslint-plugin-oxlint`.

### [`jsconfig.json`](jsconfig.json) & [`components.json`](components.json)
- Editor path alias mapping (`@/*` → `./src/*`) and UI component generator metadata (`base-mira`, JS mode, `lucide` icons).

### `public/` ([`favicon.svg`](public/favicon.svg), [`icons.svg`](public/icons.svg))
- Static SVG assets served directly from `/`.

---

## 3. Source Files (`src/`)

### [`src/main.jsx`](src/main.jsx)
- **What it does:** Browser entry point.
- **How it works:** Imports `index.css` and renders `<App />` inside React's `StrictMode`.

### [`src/config.js`](src/config.js)
- **What it does:** Centralizes the backend base URL (`API_BASE_URL`).
- **How it works:** Reads `import.meta.env.VITE_API_URL` at build/dev time and falls back to `"http://localhost:8000"`.
- **How it connects:** Imported by `UploadSidebar.jsx`, `PDFFileReader.jsx`, and `ChatbotPane.jsx`.

### [`src/index.css`](src/index.css)
- **What it does:** Configures Tailwind CSS v4, animation helpers, theme variables, fonts, and Markdown document/chat typography.
- **How it works:**
  - Imports `tailwindcss`, `tw-animate-css`, `shadcn/tailwind.css`, `@fontsource-variable/figtree`, and `@fontsource-variable/space-grotesk`.
  - Defines light/dark oklch CSS custom properties and Tailwind `@theme inline` tokens.
  - Styles `.markdown-body` (used by `PDFFileReader` Markdown view: headings, lists, code blocks, blockquotes, tables) and `.chat-markdown` (compact assistant bubbles in `ChatbotPane`).

### [`src/App.jsx`](src/App.jsx)
- **What it does:** Root shell rendering the full-viewport (`h-screen overflow-hidden bg-[#0E0E0E]`) dashboard.
- **How it works:** Owns `const [activeDoc, setActiveDoc] = useState(null)` and passes `activeDoc` to `<Header />` and `{ activeDoc, onSelectDoc: setActiveDoc }` to `<ThreeBodiedPane />`.

### [`src/components/Header.jsx`](src/components/Header.jsx)
- **What it does:** Top application header bar.
- **How it works:** Renders an offline-safe `BookOpen` icon badge, the truncated `activeDoc` title (or `"Bud PDF Reader"` when none is selected), and an optional right-side `Settings` button when `onOpenSettings` is supplied.

### [`src/components/ThreeBodiedPane.jsx`](src/components/ThreeBodiedPane.jsx)
- **What it does:** Orchestrates the 3-pane layout, drag-to-resize handles, collapsible side rails, and page-jump coordination.
- **How it works:**
  - **Lazy loading:** Imports `PDFFileReader` via `React.lazy` wrapped in `<Suspense>` so `pdfjs-dist` doesn't inflate the initial bundle chunk.
  - **Resizable panels:** Renders `role="separator"` handles (`w-5`) between Left↔Center and Center↔Right panes using `setPointerCapture` + `touch-none` + global `col-resize` cursor during drag. Enforces both pixel (`MIN_LEFT_PX = 200`, `MAX_LEFT_PX = 440`, `MIN_RIGHT_PX = 260`, `MAX_RIGHT_PX = 560`, `MIN_CENTER_PX = 360`) and percentage (`MIN_CENTER_PCT = 28`) bounds, supports double-click or `Enter`/`Home`/Arrow keys to reset/nudge, and persists sizes in `localStorage` (`bud-panel-sizes`).
  - **Collapsible panels:** Persists `{ left, right }` collapsed booleans in `localStorage` (`bud-panel-collapsed`), shrinks collapsed panels to `56px` (`COLLAPSED_WIDTH_PX`) with a smooth `transition-[width] duration-[250ms] ease-out` (automatically switching to `transition-none` while dragging so pointer tracking stays 1:1), disables the collapsed panel's handle pill smoothly, and adjusts resize bounds when the opposite panel is collapsed.
  - **Citation jumps:** Passes `targetPage` (`{ page, timestamp }`) from `ChatbotPane`'s `onJumpToPage` into `PDFFileReader`, clearing it when switching docs.

### [`src/components/UploadSidebar.jsx`](src/components/UploadSidebar.jsx)
- **What it does:** Left **Sources** panel for listing, selecting, uploading, and deleting PDFs.
- **How it works:**
  - Fetches `GET /list_files` on mount using an `AbortController` and renders inline error alerts on failures.
  - Uploads `.pdf` files via `POST /upload` (`FormData`) and refreshes the list afterward.
  - Deletes files on hover/focus Trash button click (`DELETE /files/{file}`) and resets `activeDoc` (`onSelectDoc(null)`) if the deleted document was open.
  - **Animated collapse rail:** Keeps expanded contents mounted inside an `overflow-hidden` wrapper with `min-w-[200px]` (preventing text squishing mid-slide) while cross-fading to a full-height `56px` `"Sources"` rail (`Files` icon badge + upload activity dot). Wired to `PanelLeft` button (`onToggleCollapse`).

### [`src/components/PDFFileReader.jsx`](src/components/PDFFileReader.jsx)
- **What it does:** Center document viewer supporting both rendered PDF pages (`react-pdf` + `pdfjs-dist`) and LlamaParse Markdown extracts, in Vertical continuous scroll or Horizontal single-page mode.
- **How it works:**
  - **PDF.js worker & Suspense safety:** Configures `pdfjs.GlobalWorkerOptions.workerSrc` using Vite's `new URL(..., import.meta.url)` and sets `suspense={false}` on `<Document>` so `react-pdf` v11 keeps the toolbar mounted during loads, shows download progress (`onLoadProgress`), and renders inline errors cleanly without crashing.
  - **Windowed/lazy page rendering (`PdfPageSlot`):** Extracts page 1's aspect ratio on `<Document onLoadSuccess>` (`defaultAspectRatio`) and uses one shared `IntersectionObserver` (`rootMargin: "1200px 0px"`) plus a `±2` window around `pageNumber` to mount `<Page>` canvases only near the viewport while reserving exact slot height (`minHeight`) so scrollbars never jump on 700-page textbooks.
  - **Zoom & horizontal panning:** Scroll container (`#pdf-viewer-scroll-container`) uses `overflow-auto p-4` with `w-max min-w-full` on `<Document>` and `mx-auto w-fit` on each page slot so zooming (`60%–200%`) pans cleanly to both left and right margins without clipping.
  - **Caching across `PDF ↔ Markdown` toggles:** Keeps `<Document key={activeDoc}>` mounted inside a `hidden` wrapper when switching to Markdown (avoiding repeat `/files/{name}` downloads) and caches fetched Markdown pages per document in `loadedMarkdownDocRef` (aborting stale fetches on quick doc switches). Parses Markdown with `marked.parse` and sanitizes HTML via `DOMPurify.sanitize`.
  - **Scroll-spy & navigation:** Uses a `requestAnimationFrame`-throttled scroll listener checking which page crosses ~30% viewport height; resets `scrollTop`/`scrollLeft` on Horizontal page turns; handles internal PDF links (`onItemClick`), keyboard `ArrowLeft`/`ArrowRight` (ignoring focused inputs/textareas), and `targetPage` citation jumps (tracking `lastHandledTargetRef` so toggling modes never yanks back to an old citation).
  - **Toolbar & More menu:** Page navigation on the left, centered zoom controls, and an icon-only `EllipsisVertical` `@base-ui/react/menu` dropdown (`Menu.Root`/`Portal`/`Positioner`/`Popup`) on the right with `View Mode` (`PDF`/`Markdown`) and `Scroll Mode` (`Vertical`/`Horizontal`) radio groups and smooth scale/fade pop transitions.
  - **Debounced width measurement:** First non-zero `ResizeObserver` width applies immediately; later window/panel resizes debounce by `100ms` (ignoring `<= 2px` scrollbar jitter).

### [`src/components/ChatbotPane.jsx`](src/components/ChatbotPane.jsx)
- **What it does:** Right **Chat** panel for asking questions grounded in `activeDoc` and jumping to cited pages.
- **How it works:**
  - Resets messages, draft, and errors (and aborts in-flight `fetch`) when `activeDoc` changes.
  - Submits `{ query, doc_name: activeDoc, history }` to `POST /ask/stream` and reads the `ReadableStream` SSE frames (`sources`, `token`, `done`, `error`), including flushing any trailing buffer chunk when the stream closes.
  - Tracks `receivedTokens`: if an error happens *before* any token streams, removes the optimistic message pair and restores the user's draft; if a late stream error happens *after* tokens arrive, preserves the partial answer and displays the error alert.
  - Renders assistant answers with `marked` + `DOMPurify` (`.chat-markdown`) and interactive `Page N` buttons calling `onJumpToPage(page)`.
  - **Animated collapse rail:** Mirrors `UploadSidebar`'s dual-layer cross-fade (`min-w-[260px]` expanded container + `56px` `"Chat"` rail with `Bot` badge and pulsing streaming dot) wired to the header `PanelRight` button.

### [`src/components/ui/button.jsx`](src/components/ui/button.jsx) & [`src/components/ui/textarea.jsx`](src/components/ui/textarea.jsx)
- **What they do:** Base UI (`@base-ui/react/button`) + Tailwind variant (`cva`/`cn`) wrappers used for the chat send button and auto-sizing message composer in `ChatbotPane.jsx`.

---

## 4. Development & Verification Commands

```bash
cd frontend
npm install        # install dependencies
npm run dev        # start Vite dev server (http://localhost:5173)
npm run lint       # ESLint + React Hooks v7 + oxlint check
npm run build      # production bundle check into dist/
```
