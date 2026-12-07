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
