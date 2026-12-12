# Frontend Codebase Guide

This guide documents the **Bud PDF Reader** frontend inside `frontend/` (React 19 + Vite 8 + Tailwind CSS v4 + `react-pdf` v11 + `@base-ui/react` + `@supabase/supabase-js`): what each file does, how it works internally, and how components coordinate state and backend API calls.

---

## 1. Architecture & Component Tree

```mermaid
flowchart TD
    MAIN["main.jsx (React 19 Root + CSS)"] --> APP["App.jsx (AuthGate + keyed Dashboard)"]
    APP --> AUTH["AuthGate.jsx (Supabase email/OAuth sign-in)"]
    APP --> HDR["Header.jsx (brand badge, activeDoc title, settings/sign-out)"]
    APP --> DLG["AccountSettingsDialog.jsx (profile, password, delete account)"]
    APP --> TBP["ThreeBodiedPane.jsx (desktop 3-pane split + <=1100px PaneTabBar)"]
    TBP --> TAB["PaneTabBar.jsx (<=1100px segmented pill tabs)"]
    TBP --> USB["UploadSidebar.jsx (Sources list, upload, confirm delete, collapsed rail)"]
    TBP -->|lazy + Suspense| PDF["PDFFileReader.jsx (toolbar, PdfViewer, MarkdownViewer)"]
    TBP --> CHAT["ChatbotPane.jsx (SSE streaming QA, citations, collapsed rail)"]

    USB <-->|"/list_files, POST /upload, DELETE /files/{name}"| API[(FastAPI Backend)]
    PDF <-->|"GET /files/{name} -> signed PDF, GET /markdown/{name}"| API
    CHAT <-->|"POST /ask/stream (SSE)"| API
```

### Shared State Flow
1. **`activeDoc` & `settingsOpen` (`App.jsx`):** Owned by `Dashboard` keyed by `user.id` inside `AuthGate`, so switching accounts or signing out resets all UI state cleanly. Selecting a file in `UploadSidebar` updates `activeDoc` across `Header`, `ThreeBodiedPane`, `PDFFileReader`, and `ChatbotPane`; deleting the active file clears it to `null`.
2. **`targetPage` (`ThreeBodiedPane.jsx`):** Timestamped `{ page, timestamp }` object set when a user clicks a `Page X` citation button in `ChatbotPane` (`onJumpToPage`), telling `PDFFileReader` to scroll/turn to that page (and switching to the `Reader` tab in compact mode).
3. **`sizes`, `collapsed` & `activeTab` (`ThreeBodiedPane.jsx`):** Desktop split sizes and collapse booleans persist in `localStorage` (`bud-panel-sizes` and `bud-panel-collapsed`). Below `1100px`, `PaneTabBar` switches between `Sources`, `Reader`, and `Chat` while keeping all three panels mounted without `display: none` so PDF and chat scroll positions stay intact.

---

## 2. Build, Lint & Styling Configuration

### [`index.html`](index.html)
- Minimal HTML shell mounting `<div id="root">`, setting `<title>Bud PDF Reader</title>` and `/favicon.svg`, and loading `src/main.jsx`.

### [`package.json`](package.json) & [`package-lock.json`](package-lock.json)
- Defines scripts (`dev`, `build`, `lint`, `test`, `preview`) and dependencies (`react`, `react-dom`, `react-pdf`, `@base-ui/react`, `@supabase/supabase-js`, `lucide-react`, `marked`, `dompurify`, `@fontsource-variable/figtree`).

### [`vite.config.js`](vite.config.js)
- Enables `@vitejs/plugin-react` and `@tailwindcss/vite` (Tailwind CSS v4).

### [`eslint.config.js`](eslint.config.js)
- ESLint 10 flat config combining `@eslint/js` recommended rules, `eslint-plugin-react-hooks` (v7 flat recommended — enforces React Compiler/ref purity rules), `eslint-plugin-react-refresh`, and `eslint-plugin-oxlint`.

### [`public/favicon.svg`](public/favicon.svg)
- Static SVG favicon served directly from `/`.

---

## 3. Source Files (`src/`)

### [`src/main.jsx`](src/main.jsx)
- **What it does:** Browser entry point.
- **How it works:** Imports `index.css` and renders `<App />` inside React's `StrictMode`.

### [`src/index.css`](src/index.css)
- **What it does:** Configures Tailwind CSS v4, `@fontsource-variable/figtree`, base dark theme styles, and Markdown document/chat typography (`.markdown-body` and `.chat-markdown`, with `overflow-wrap: anywhere` and horizontally scrollable tables).

### [`src/App.jsx`](src/App.jsx)
- **What it does:** Root shell gating the app behind `<AuthGate>` and rendering `<Dashboard key={user.id} />` inside an `h-dvh` container.

### [`src/components/AuthGate.jsx`](src/components/AuthGate.jsx)
- **What it does:** Manages Supabase Auth session state and renders email/password sign-in, account creation, and Google OAuth sign-in when unauthenticated (including resetting `oauthLoading` on `pageshow` bfcache restores).

### [`src/components/AccountSettingsDialog.jsx`](src/components/AccountSettingsDialog.jsx)
- **What it does:** Modal dialog (`@base-ui/react/dialog` + `alert-dialog`) for updating display name, setting/changing password, and permanently deleting the account (`DELETE /account`).

### [`src/components/Header.jsx`](src/components/Header.jsx)
- **What it does:** Top application header bar displaying the `BookOpen` badge, truncated `activeDoc` title (or `"Bud PDF Reader"`), account settings trigger, and sign-out button.

### [`src/components/PaneTabBar.jsx`](src/components/PaneTabBar.jsx)
- **What it does:** Segmented pill tab bar (`Sources | Reader | Chat`) shown between `<Header />` and `#panels-container` at viewports `<= 1100px`, with accessible `tablist`/`tab` roles and arrow/Home/End keyboard navigation.

### [`src/components/ThreeBodiedPane.jsx`](src/components/ThreeBodiedPane.jsx)
- **What it does:** Orchestrates the desktop 3-pane split layout (drag-to-resize handles, collapsible side rails) and the `<= 1100px` compact tabbed layout while keeping all panels mounted in fixed slots.

### [`src/components/UploadSidebar.jsx`](src/components/UploadSidebar.jsx)
- **What it does:** **Sources** panel for listing (`GET /list_files`), uploading (`POST /upload`), keyboard-selecting, and confirmation-guarded deleting (`DELETE /files/{file}`) of PDFs, plus the desktop collapsed rail (`inert={isCollapsed}`).

### [`src/components/PDFFileReader.jsx`](src/components/PDFFileReader.jsx) & `src/components/viewer/`
- **`PDFFileReader.jsx`:** Coordinates signed PDF URL fetching (`GET /files/{name}`), `ResizeObserver` width measurement (preserving width across hidden tabs), scroll-spy, keyboard `ArrowLeft`/`ArrowRight` navigation, view/scroll mode persistence across PDF/Markdown switches, and citation jumps (`getScrollBehaviorForJump`).
- **`viewer/ViewerToolbar.jsx`:** Page navigation (bounded when total pages are unknown or at the end), zoom controls, and `@base-ui/react/menu` dropdown for `View Mode` (`PDF`/`Markdown`) and `Scroll Mode` (`Vertical`/`Horizontal`).
- **`viewer/PdfViewer.jsx`:** `react-pdf` + `pdfjs-dist` viewer with `IntersectionObserver`-windowed page slots (`PdfPageSlot`) re-attached on `<Document onLoadSuccess>`.
- **`viewer/MarkdownViewer.jsx`:** Fetches and caches `GET /markdown/{name}` pages and renders sanitized HTML via `renderSafeMarkdown`.

### [`src/components/ChatbotPane.jsx`](src/components/ChatbotPane.jsx)
- **What it does:** **Chat** panel for streaming Q&A (`POST /ask/stream`) with throttled SSE token batching (`STREAM_FLUSH_INTERVAL_MS`), clickable `Page N` citation badges, safe message ID generation (`createMessageId`), and desktop collapsed rail (`inert={isCollapsed}`).

### `src/lib/`
- **`supabase.js`:** Configures the Supabase client, normalizes `API_BASE_URL` (`normalizeBaseUrl`), and provides `authFetch` (automatic 401 token refresh deduplication + local sign-out fallback) and `readErrorDetail`.
- **`sse.js`:** `readSseStream` parser and `createMessageId` helper.
- **`markdown.js`:** Shared `marked` + `DOMPurify` helper (`parseMarkdownToHtml` / `renderSafeMarkdown`) opening `http`/`https` links in a new tab with `rel="noopener noreferrer"`.
- **`viewerUtils.js`:** Pure viewer helpers (`getTotalPages`, `getNextPageNumber`, `getScrollBehaviorForJump`, `getMaxPageNumber`, `resolveCitationJump`, `shouldIgnoreViewerKey`).
- **`layoutUtils.js` & `useMediaQuery.js`:** Breakpoint/tab helpers, `computeViewerPageWidth`, shared `clampSidePct` / `parseSavedPanelSizes` resize math, and `useSyncExternalStore` media-query hook.
- **`authValidation.js`:** Email, display name, password, and provider helpers.

---

## 4. Development & Verification Commands

```bash
cd frontend
npm install        # install dependencies
npm run dev        # start Vite dev server (http://localhost:5173)
npm test           # run node --test unit tests
npm run lint       # ESLint + React Hooks v7 + oxlint check
npm run build      # production bundle check into dist/
```
