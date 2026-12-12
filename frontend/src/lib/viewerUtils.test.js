import test from "node:test"
import assert from "node:assert/strict"
import {
    getMaxPageNumber,
    getNextPageNumber,
    getScrollBehaviorForJump,
    getTotalPages,
    resolveCitationJump,
    shouldIgnoreViewerKey,
} from "./viewerUtils.js"

test("resolveCitationJump waits until active view pages are loaded", () => {
    const target = { page: 4, timestamp: 1 }

    assert.equal(
        resolveCitationJump({
            targetPage: target,
            lastHandled: null,
            viewMode: "pdf",
            numPages: 0,
            markdownLoading: false,
            markdownPageCount: 0,
        }),
        null
    )

    assert.equal(
        resolveCitationJump({
            targetPage: target,
            lastHandled: null,
            viewMode: "markdown",
            numPages: 10,
            markdownLoading: true,
            markdownPageCount: 10,
        }),
        null
    )

    assert.equal(
        resolveCitationJump({
            targetPage: target,
            lastHandled: null,
            viewMode: "pdf",
            numPages: 10,
            markdownLoading: false,
            markdownPageCount: 0,
        }),
        4
    )
})

test("resolveCitationJump ignores duplicate targets and out-of-range pages", () => {
    const target = { page: 3, timestamp: 2 }

    assert.equal(
        resolveCitationJump({
            targetPage: target,
            lastHandled: target,
            viewMode: "pdf",
            numPages: 5,
            markdownLoading: false,
            markdownPageCount: 0,
        }),
        null
    )

    assert.equal(
        resolveCitationJump({
            targetPage: { page: 9, timestamp: 3 },
            lastHandled: null,
            viewMode: "pdf",
            numPages: 5,
            markdownLoading: false,
            markdownPageCount: 0,
        }),
        null
    )
})

test("shouldIgnoreViewerKey ignores modified, prevented, and interactive targets", () => {
    assert.equal(shouldIgnoreViewerKey({ defaultPrevented: true }), true)
    assert.equal(shouldIgnoreViewerKey({ metaKey: true }), true)
    assert.equal(shouldIgnoreViewerKey({ ctrlKey: true }), true)
    assert.equal(shouldIgnoreViewerKey({ altKey: true }), true)
    assert.equal(shouldIgnoreViewerKey({ target: { tagName: "TEXTAREA" } }), true)
    assert.equal(shouldIgnoreViewerKey({ target: { isContentEditable: true } }), true)
    assert.equal(
        shouldIgnoreViewerKey({
            target: {
                tagName: "DIV",
                closest: (sel) => sel.includes("[role='separator']"),
            },
        }),
        true
    )
    assert.equal(
        shouldIgnoreViewerKey({
            target: {
                tagName: "DIV",
                closest: () => false,
            },
        }),
        false
    )
})

test("getMaxPageNumber handles gapped pages and enables markdown citation jumps", () => {
    assert.equal(getMaxPageNumber(null), 0)
    assert.equal(getMaxPageNumber([]), 0)

    const maxPage = getMaxPageNumber([
        { page_number: 1, text: "p1" },
        { page_number: 3, text: "p3" },
        { page_number: 5, text: "p5" },
    ])
    assert.equal(maxPage, 5)

    assert.equal(
        resolveCitationJump({
            targetPage: { page: 5, timestamp: 10 },
            lastHandled: null,
            viewMode: "markdown",
            numPages: 0,
            markdownLoading: false,
            markdownPageCount: maxPage,
        }),
        5
    )
})

test("getTotalPages and getNextPageNumber stop navigation when page count is unknown or at the end", () => {
    assert.equal(getTotalPages(0, 0), 0)
    assert.equal(getTotalPages(12, 10), 12)
    assert.equal(getTotalPages(0, 8), 8)

    assert.equal(getNextPageNumber(1, 0), null)
    assert.equal(getNextPageNumber(5, 5), null)
    assert.equal(getNextPageNumber(3, 5), 4)
})

test("getScrollBehaviorForJump uses smooth within 5 pages and auto for distant jumps", () => {
    assert.equal(getScrollBehaviorForJump(10, 10), "smooth")
    assert.equal(getScrollBehaviorForJump(10, 15), "smooth")
    assert.equal(getScrollBehaviorForJump(10, 5), "smooth")
    assert.equal(getScrollBehaviorForJump(1, 7), "auto")
    assert.equal(getScrollBehaviorForJump(60, 1), "auto")
})
