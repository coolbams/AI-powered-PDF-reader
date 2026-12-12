import { useCallback, useEffect, useRef, useState } from "react"
import { FileText } from "lucide-react"
import { authFetch, readErrorDetail } from "../lib/supabase"
import { computeViewerPageWidth } from "../lib/layoutUtils"
import { getNextPageNumber, getScrollBehaviorForJump, getTotalPages, resolveCitationJump, shouldIgnoreViewerKey } from "../lib/viewerUtils"
import ViewerToolbar from "./viewer/ViewerToolbar"
import PdfViewer from "./viewer/PdfViewer"
import MarkdownViewer from "./viewer/MarkdownViewer"

// This component coordinates the middle panel (toolbar + PDF/Markdown views).
export default function PDFFilereader({ activeDoc, targetPage, docVersion = 0, isVisible = true, isCompact = false, onOpenSources }) {
    const [viewMode, setViewMode] = useState("pdf")
    const [scrollMode, setScrollMode] = useState("vertical")
    const [numPages, setNumPages] = useState(0)
    const [pageNumber, setPageNumber] = useState(1)
    const [pageWidth, setPageWidth] = useState(0)
    const [scale, setScale] = useState(1.0)
    const [markdownState, setMarkdownState] = useState({ loading: false, pageCount: 0 })
    const [pdfUrl, setPdfUrl] = useState(null)
    const [pdfUrlError, setPdfUrlError] = useState("")

    const viewerRef = useRef(null)
    const isProgrammaticScroll = useRef(false)
    const programmaticTimeoutRef = useRef(null)
    const pageNumberRef = useRef(pageNumber)
    const lastHandledTargetRef = useRef(null)
    const pendingViewRestoreRef = useRef(false)

    useEffect(() => {
        pageNumberRef.current = pageNumber
    }, [pageNumber])

    useEffect(() => {
        return () => {
            if (programmaticTimeoutRef.current) {
                clearTimeout(programmaticTimeoutRef.current)
            }
        }
    }, [])

    const markProgrammaticScroll = useCallback(() => {
        isProgrammaticScroll.current = true
        if (programmaticTimeoutRef.current) {
            clearTimeout(programmaticTimeoutRef.current)
        }
        programmaticTimeoutRef.current = setTimeout(() => {
            isProgrammaticScroll.current = false
        }, 700)
    }, [])

    const scrollToPage = useCallback((pageNum) => {
        const behavior = getScrollBehaviorForJump(pageNumberRef.current, pageNum)
        markProgrammaticScroll()
        setPageNumber(pageNum)

        if (scrollMode === "vertical") {
            const id = viewMode === "pdf" ? `pdf-page-${pageNum}` : `md-page-${pageNum}`
            const el = document.getElementById(id)
            if (el) {
                el.scrollIntoView({ behavior, block: "start" })
            }
        } else if (viewerRef.current) {
            viewerRef.current.scrollTop = 0
            viewerRef.current.scrollLeft = 0
        }
    }, [scrollMode, viewMode, markProgrammaticScroll])

    // Reset coordinator state whenever a new document is selected or re-uploaded
    useEffect(() => {
        if (programmaticTimeoutRef.current) {
            clearTimeout(programmaticTimeoutRef.current)
            programmaticTimeoutRef.current = null
        }
        isProgrammaticScroll.current = false
        lastHandledTargetRef.current = null
        pendingViewRestoreRef.current = false
        setPageNumber(1)
        setScale(1.0)
        setNumPages(0)
        setMarkdownState({ loading: false, pageCount: 0 })
        setPdfUrl(null)
        setPdfUrlError("")
        if (viewerRef.current) {
            viewerRef.current.scrollTop = 0
            viewerRef.current.scrollLeft = 0
        }
    }, [activeDoc, docVersion])

    // Fetch a short-lived signed URL for the selected PDF
    useEffect(() => {
        if (!activeDoc) return
        const controller = new AbortController()
        authFetch(`/files/${encodeURIComponent(activeDoc)}`, { signal: controller.signal })
            .then(async (res) => {
                if (!res.ok) {
                    throw new Error(await readErrorDetail(res, "Could not load this PDF."))
                }
                return res.json()
            })
            .then((data) => {
                if (!controller.signal.aborted) {
                    setPdfUrl(data.url || null)
                    setPdfUrlError(data.url ? "" : "Could not load this PDF.")
                }
            })
            .catch((err) => {
                if (err.name !== "AbortError" && !controller.signal.aborted) {
                    setPdfUrl(null)
                    setPdfUrlError(err.message || "Could not load this PDF.")
                }
            })
        return () => controller.abort()
    }, [activeDoc, docVersion])

    const handleMarkdownStateChange = useCallback(({ loading, pageCount }) => {
        setMarkdownState({ loading, pageCount })
        if (pageCount > 0) {
            setNumPages((prev) => (prev > 0 ? prev : pageCount))
        }
    }, [])

    // Jump to page when a new citation badge is clicked in ChatbotPane
    useEffect(() => {
        const resolvedPage = resolveCitationJump({
            targetPage,
            lastHandled: lastHandledTargetRef.current,
            viewMode,
            numPages,
            markdownLoading: markdownState.loading,
            markdownPageCount: markdownState.pageCount,
        })
        if (resolvedPage !== null) {
            lastHandledTargetRef.current = targetPage
            scrollToPage(resolvedPage)
        }
    }, [targetPage, viewMode, numPages, markdownState.loading, markdownState.pageCount, scrollToPage])

    // Auto-scroll on viewMode or scrollMode toggle while preserving current page
    useEffect(() => {
        if (!pendingViewRestoreRef.current) return

        if (scrollMode !== "vertical") {
            pendingViewRestoreRef.current = false
            if (viewerRef.current) {
                viewerRef.current.scrollTop = 0
                viewerRef.current.scrollLeft = 0
            }
            return
        }

        if (viewMode === "markdown" && (markdownState.loading || markdownState.pageCount <= 0)) {
            return
        }

        pendingViewRestoreRef.current = false
        markProgrammaticScroll()
        const rafId = requestAnimationFrame(() => {
            const currentPage = pageNumberRef.current
            const id = viewMode === "pdf" ? `pdf-page-${currentPage}` : `md-page-${currentPage}`
            const el = document.getElementById(id)
            if (el) {
                el.scrollIntoView({ behavior: "auto", block: "start" })
            }
        })
        return () => cancelAnimationFrame(rafId)
    }, [viewMode, scrollMode, markdownState.loading, markdownState.pageCount, markProgrammaticScroll])

    // Deterministic rAF-throttled Scroll-Spy: detect which page crosses ~30% down the viewport
    useEffect(() => {
        if (!activeDoc || scrollMode !== "vertical") return

        const container = viewerRef.current
        if (!container) return

        let rafId = null
        const selector = viewMode === "pdf" ? "[data-pdf-page]" : "[data-md-page]"

        const updateActivePage = () => {
            rafId = null
            if (isProgrammaticScroll.current) return

            const containerRect = container.getBoundingClientRect()
            const anchorY = containerRect.top + containerRect.height * 0.3
            const elements = container.querySelectorAll(selector)
            if (elements.length === 0) return

            let matchedPage = null
            let bestDistance = Infinity

            for (const el of elements) {
                const rect = el.getBoundingClientRect()
                const pageAttr = el.getAttribute("data-page-num")
                const parsed = pageAttr ? parseInt(pageAttr, 10) : 0
                if (!parsed) continue

                if (rect.top <= anchorY && rect.bottom >= anchorY) {
                    matchedPage = parsed
                    break
                }

                const dist = Math.abs(rect.top - anchorY)
                if (dist < bestDistance) {
                    bestDistance = dist
                    matchedPage = parsed
                }
            }

            if (matchedPage) {
                setPageNumber((prev) => (prev === matchedPage ? prev : matchedPage))
            }
        }

        const handleScroll = () => {
            if (rafId === null) {
                rafId = requestAnimationFrame(updateActivePage)
            }
        }

        container.addEventListener("scroll", handleScroll, { passive: true })
        return () => {
            container.removeEventListener("scroll", handleScroll)
            if (rafId !== null) {
                cancelAnimationFrame(rafId)
            }
        }
    }, [activeDoc, scrollMode, viewMode, numPages, markdownState.pageCount])

    // Measure the viewer so page fits available width (debounced after first measurement)
    useEffect(() => {
        const viewer = viewerRef.current
        if (!viewer) return

        let hasMeasured = false
        let timerId = null

        const applyWidth = (nextWidth) => {
            setPageWidth((prev) => (Math.abs(nextWidth - prev) <= 2 ? prev : nextWidth))
        }

        const observer = new ResizeObserver(([entry]) => {
            const styles = window.getComputedStyle(viewer)
            const horizontalPadding =
                (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0)
            const nextWidth = computeViewerPageWidth(entry.contentRect.width, horizontalPadding)
            if (nextWidth === null) {
                if (timerId) {
                    clearTimeout(timerId)
                    timerId = null
                }
                return
            }
            if (!hasMeasured && nextWidth > 0) {
                hasMeasured = true
                applyWidth(nextWidth)
                return
            }
            if (timerId) {
                clearTimeout(timerId)
            }
            timerId = setTimeout(() => {
                timerId = null
                applyWidth(nextWidth)
            }, 100)
        })
        observer.observe(viewer)

        return () => {
            observer.disconnect()
            if (timerId) {
                clearTimeout(timerId)
            }
        }
    }, [])

    const totalPages = getTotalPages(numPages, markdownState.pageCount)

    const prevPage = useCallback(() => {
        const target = Math.max(1, pageNumber - 1)
        scrollToPage(target)
    }, [pageNumber, scrollToPage])

    const nextPage = useCallback(() => {
        const target = getNextPageNumber(pageNumber, totalPages)
        if (target !== null) {
            scrollToPage(target)
        }
    }, [totalPages, pageNumber, scrollToPage])

    // Keyboard arrow keys navigation
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (!isVisible || !activeDoc || shouldIgnoreViewerKey(e)) return

            if (e.key === "ArrowLeft") {
                e.preventDefault()
                prevPage()
            } else if (e.key === "ArrowRight") {
                e.preventDefault()
                nextPage()
            }
        }
        window.addEventListener("keydown", handleKeyDown)
        return () => window.removeEventListener("keydown", handleKeyDown)
    }, [isVisible, activeDoc, prevPage, nextPage])

    const handleViewModeChange = useCallback((nextMode) => {
        pendingViewRestoreRef.current = true
        setViewMode(nextMode)
    }, [])

    const handleScrollModeChange = useCallback((nextMode) => {
        pendingViewRestoreRef.current = true
        setScrollMode(nextMode)
    }, [])

    const renderedWidth = pageWidth > 0 ? Math.floor(pageWidth * scale) : 0
    const zoomIn = () => setScale((s) => Math.min(2.0, +(s + 0.15).toFixed(2)))
    const zoomOut = () => setScale((s) => Math.max(0.6, +(s - 0.15).toFixed(2)))

    return (
        <div className="flex flex-col w-full h-full rounded-2xl bg-[#1F1F1F] overflow-hidden min-h-0" id="pdf-file-reader-container">
            <ViewerToolbar
                activeDoc={activeDoc}
                viewMode={viewMode}
                onViewModeChange={handleViewModeChange}
                scrollMode={scrollMode}
                onScrollModeChange={handleScrollModeChange}
                pageNumber={pageNumber}
                numPages={totalPages}
                onPrevPage={prevPage}
                onNextPage={nextPage}
                scale={scale}
                onZoomIn={zoomIn}
                onZoomOut={zoomOut}
            />

            <div ref={viewerRef} className="flex-1 w-full overflow-auto p-2.5 sm:p-4 min-h-0" id="pdf-viewer-scroll-container">
                {!activeDoc ? (
                    <div className="flex flex-col items-center justify-center text-gray-500 gap-2 h-full w-full px-4 text-center">
                        <FileText className="h-10 w-10 text-gray-600 stroke-[1.5]" />
                        <p className="text-sm">
                            {isCompact
                                ? "Select a document from Sources to view it"
                                : "Select a document from the sidebar to view it"}
                        </p>
                        {isCompact && onOpenSources && (
                            <button
                                type="button"
                                onClick={onOpenSources}
                                className="mt-2 h-8 px-3.5 rounded-full bg-[#2A2A2A] text-xs font-medium text-amber-50 hover:bg-[#353535] transition-colors cursor-pointer"
                            >
                                Open Sources
                            </button>
                        )}
                    </div>
                ) : (
                    <>
                        {/* Keep PDF Document mounted across PDF <-> Markdown toggles to avoid re-fetching */}
                        <PdfViewer
                            activeDoc={activeDoc}
                            docVersion={docVersion}
                            fileUrl={pdfUrl}
                            urlError={pdfUrlError}
                            isVisible={viewMode === "pdf"}
                            scrollMode={scrollMode}
                            pageNumber={pageNumber}
                            numPages={numPages}
                            renderedWidth={renderedWidth}
                            viewerRef={viewerRef}
                            onNumPagesChange={setNumPages}
                            onJumpToPage={scrollToPage}
                        />
                        <MarkdownViewer
                            activeDoc={activeDoc}
                            docVersion={docVersion}
                            isActive={viewMode === "markdown"}
                            scrollMode={scrollMode}
                            pageNumber={pageNumber}
                            onStateChange={handleMarkdownStateChange}
                        />
                    </>
                )}
            </div>
        </div>
    )
}
