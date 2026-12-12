/**
 * Returns the known total page count across PDF and Markdown views (0 if unknown).
 */
export function getTotalPages(numPages, markdownPageCount) {
    if (numPages > 0) return numPages
    if (markdownPageCount > 0) return markdownPageCount
    return 0
}

/**
 * Returns the next page number, or null if totalPages is unknown or already at the end.
 */
export function getNextPageNumber(pageNumber, totalPages) {
    if (totalPages <= 0 || pageNumber >= totalPages) return null
    return pageNumber + 1
}

/**
 * Use smooth scrolling only for nearby page jumps; jump instantly across many pages
 * so long smooth animations do not outlast the programmatic-scroll lock.
 */
export function getScrollBehaviorForJump(fromPage, toPage) {
    return Math.abs(toPage - fromPage) <= 5 ? "smooth" : "auto"
}

/**
 * Returns the highest page_number present in a parsed Markdown pages array.
 */
export function getMaxPageNumber(pages) {
    if (!Array.isArray(pages)) return 0
    return pages.reduce((max, page) => Math.max(max, Number(page?.page_number) || 0), 0)
}

/**
 * Resolves whether a citation jump target can be executed now, returning the
 * target page number or null if the viewer isn't ready or the target is invalid.
 */
export function resolveCitationJump({
    targetPage,
    lastHandled,
    viewMode,
    numPages,
    markdownLoading,
    markdownPageCount,
}) {
    if (!targetPage || targetPage === lastHandled) return null
    const isReady = viewMode === "pdf" ? numPages > 0 : !markdownLoading && markdownPageCount > 0
    if (!isReady) return null

    const pageNum = typeof targetPage === "object" ? targetPage.page : targetPage
    const maxPages = viewMode === "pdf" ? numPages : Math.max(numPages, markdownPageCount)
    if (pageNum && pageNum >= 1 && pageNum <= maxPages) {
        return pageNum
    }
    return null
}

const IGNORED_KEY_SELECTOR =
    "input, textarea, select, [contenteditable='true'], [role='separator'], [role='menu'], [role='menuitemradio']"

/**
 * Returns true if a global viewer keydown event should be ignored because it was
 * already handled, uses modifier keys, or originates inside an interactive control.
 */
export function shouldIgnoreViewerKey(event) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
        return true
    }

    const target = event.target
    if (!target) return false

    return Boolean(
        target.isContentEditable ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
        target.closest?.(IGNORED_KEY_SELECTOR)
    )
}
