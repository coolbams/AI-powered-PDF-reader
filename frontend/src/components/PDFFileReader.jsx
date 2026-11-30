import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { FileText, Form, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, ArrowDownUp, ArrowLeftRight, EllipsisVertical, Check } from "lucide-react"
import { Button } from "@base-ui/react/button"
import { Menu } from "@base-ui/react/menu"
import { Document, Page, pdfjs } from "react-pdf"
import { marked } from "marked"
import DOMPurify from "dompurify"
import { API_BASE_URL } from "../config"
import "react-pdf/dist/Page/AnnotationLayer.css"
import "react-pdf/dist/Page/TextLayer.css"

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
).toString()

const DEFAULT_ASPECT_RATIO = 11 / 8.5

const PdfPageSlot = memo(function PdfPageSlot({ pageNumber, width, defaultAspectRatio, shouldRender }) {
    const [aspectRatio, setAspectRatio] = useState(null)

    const handlePageLoadSuccess = useCallback((page) => {
        if (page?.originalWidth > 0 && page?.originalHeight > 0) {
            const nextRatio = page.originalHeight / page.originalWidth
            setAspectRatio((prev) => (prev !== null && Math.abs(prev - nextRatio) <= 0.001 ? prev : nextRatio))
        }
    }, [])

    const ratio = aspectRatio ?? defaultAspectRatio
    const estimatedHeight = width > 0 ? Math.max(120, Math.round(width * ratio)) : 0

    return (
        <div
            id={`pdf-page-${pageNumber}`}
            data-pdf-page="true"
            data-page-num={pageNumber}
            className="mb-4 mx-auto w-fit"
            style={width > 0 ? { minWidth: width, minHeight: estimatedHeight } : undefined}
        >
            {shouldRender && width > 0 ? (
                <Page
                    pageNumber={pageNumber}
                    width={width}
                    className="shadow-2xl rounded-sm"
                    onLoadSuccess={handlePageLoadSuccess}
                    loading={
                        <div
                            style={{ width, height: estimatedHeight }}
                            className="bg-[#252525] rounded-sm flex items-center justify-center text-xs text-zinc-500"
                        >
                            Loading page {pageNumber}...
                        </div>
                    }
                />
            ) : width > 0 ? (
                <div
                    style={{ width, height: estimatedHeight }}
                    className="bg-[#252525]/60 rounded-sm shadow-inner flex items-center justify-center text-xs font-mono text-zinc-600 select-none"
                >
                    Page {pageNumber}
                </div>
            ) : null}
        </div>
    )
})

// This component shows the selected document in the middle panel.
// It receives the active document name and targetPage as props from the parent.
export default function PDFFilereader({ activeDoc, targetPage }) {
    const [viewMode, setViewMode] = useState("pdf")
    const [scrollMode, setScrollMode] = useState("vertical")
    const [numPages, setNumPages] = useState(0)
    const [pageNumber, setPageNumber] = useState(1)
    const [pageWidth, setPageWidth] = useState(0)
    const [scale, setScale] = useState(1.0)
    const [loadError, setLoadError] = useState("")
    const [loadProgress, setLoadProgress] = useState(null)
    const [defaultAspectRatio, setDefaultAspectRatio] = useState(DEFAULT_ASPECT_RATIO)
    const [visiblePdfPages, setVisiblePdfPages] = useState(() => new Set([1, 2, 3]))
    const [markdownPages, setMarkdownPages] = useState([])
    const [markdownLoading, setMarkdownLoading] = useState(false)

    const viewerRef = useRef(null)
    const isProgrammaticScroll = useRef(false)
    const programmaticTimeoutRef = useRef(null)
    const pageNumberRef = useRef(pageNumber)
    const loadedMarkdownDocRef = useRef(null)
    const lastHandledTargetRef = useRef(null)
    const activeDocRef = useRef(activeDoc)

    useEffect(() => {
        pageNumberRef.current = pageNumber
    }, [pageNumber])

    useEffect(() => {
        activeDocRef.current = activeDoc
    }, [activeDoc])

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
        markProgrammaticScroll()
        setPageNumber(pageNum)

        if (scrollMode === "vertical") {
            const id = viewMode === "pdf" ? `pdf-page-${pageNum}` : `md-page-${pageNum}`
            const el = document.getElementById(id)
            if (el) {
                el.scrollIntoView({ behavior: "smooth", block: "start" })
            }
        } else if (viewerRef.current) {
            viewerRef.current.scrollTop = 0
            viewerRef.current.scrollLeft = 0
        }
    }, [scrollMode, viewMode, markProgrammaticScroll])

    // Reset viewer state whenever a new document is selected
    useEffect(() => {
        if (programmaticTimeoutRef.current) {
            clearTimeout(programmaticTimeoutRef.current)
            programmaticTimeoutRef.current = null
        }
        isProgrammaticScroll.current = false
        loadedMarkdownDocRef.current = null
        lastHandledTargetRef.current = null
        setPageNumber(1)
        setScale(1.0)
        setNumPages(0)
        setLoadError("")
        setLoadProgress(null)
        setDefaultAspectRatio(DEFAULT_ASPECT_RATIO)
        setVisiblePdfPages(new Set([1, 2, 3]))
        setMarkdownPages([])
        setMarkdownLoading(false)
        if (viewerRef.current) {
            viewerRef.current.scrollTop = 0
            viewerRef.current.scrollLeft = 0
        }
    }, [activeDoc])

    // Jump to page when a new citation badge is clicked in ChatbotPane
    useEffect(() => {
        if (!targetPage || targetPage === lastHandledTargetRef.current) return
        const pageNum = typeof targetPage === "object" ? targetPage.page : targetPage
        if (pageNum && pageNum >= 1 && (numPages === 0 || pageNum <= numPages)) {
            lastHandledTargetRef.current = targetPage
            scrollToPage(pageNum)
        }
    }, [targetPage, numPages, scrollToPage])

    // Fetch markdown extract when markdown view is active (cached per activeDoc)
    useEffect(() => {
        if (viewMode !== "markdown" || !activeDoc) return
        if (loadedMarkdownDocRef.current === activeDoc) return

        const controller = new AbortController()
        setMarkdownLoading(true)
        fetch(`${API_BASE_URL}/markdown/${encodeURIComponent(activeDoc)}`, {
            signal: controller.signal,
        })
            .then((res) => {
                if (!res.ok) throw new Error("Markdown not found")
                return res.json()
            })
            .then((data) => {
                if (!controller.signal.aborted) {
                    const pages = data.pages || []
                    loadedMarkdownDocRef.current = activeDoc
                    setMarkdownPages(pages)
                    if (pages.length > 0) {
                        setNumPages((prev) => (prev > 0 ? prev : pages.length))
                    }
                }
            })
            .catch((err) => {
                if (err.name !== "AbortError" && !controller.signal.aborted) {
                    setMarkdownPages([])
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) {
                    setMarkdownLoading(false)
                }
            })
        return () => {
            controller.abort()
        }
    }, [viewMode, activeDoc])

    // Auto-scroll on viewMode or scrollMode toggle while preserving current page
    useEffect(() => {
        if (scrollMode === "vertical") {
            markProgrammaticScroll()
            const timer = setTimeout(() => {
                const currentPage = pageNumberRef.current
                const id = viewMode === "pdf" ? `pdf-page-${currentPage}` : `md-page-${currentPage}`
                const el = document.getElementById(id)
                if (el) {
                    el.scrollIntoView({ behavior: "auto", block: "start" })
                }
            }, 50)
            return () => clearTimeout(timer)
        } else if (viewerRef.current) {
            viewerRef.current.scrollTop = 0
            viewerRef.current.scrollLeft = 0
        }
    }, [viewMode, scrollMode, markProgrammaticScroll])

    // Shared visibility observer for lazy/windowed PDF page rendering in vertical mode
    useEffect(() => {
        if (!activeDoc || viewMode !== "pdf" || scrollMode !== "vertical" || numPages <= 0) return

        const container = viewerRef.current
        if (!container) return

        const observer = new IntersectionObserver(
            (entries) => {
                setVisiblePdfPages((prev) => {
                    let next = null
                    for (const entry of entries) {
                        const pageAttr = entry.target.getAttribute("data-page-num")
                        const parsed = pageAttr ? parseInt(pageAttr, 10) : 0
                        if (!parsed) continue

                        if (entry.isIntersecting) {
                            if (!prev.has(parsed)) {
                                if (!next) next = new Set(prev)
                                next.add(parsed)
                            }
                        } else if (prev.has(parsed)) {
                            if (!next) next = new Set(prev)
                            next.delete(parsed)
                        }
                    }
                    return next || prev
                })
            },
            {
                root: container,
                rootMargin: "1200px 0px",
                threshold: 0,
            }
        )

        const elements = container.querySelectorAll("[data-pdf-page]")
        elements.forEach((el) => observer.observe(el))

        return () => observer.disconnect()
    }, [activeDoc, viewMode, scrollMode, numPages])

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
    }, [activeDoc, scrollMode, viewMode, numPages, markdownPages.length])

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
            const nextWidth = Math.max(0, Math.floor(entry.contentRect.width - 32))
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

    const prevPage = useCallback(() => {
        const target = Math.max(1, pageNumber - 1)
        scrollToPage(target)
    }, [pageNumber, scrollToPage])

    const nextPage = useCallback(() => {
        const max = numPages || (markdownPages.length > 0 ? markdownPages.length : pageNumber + 1)
        const target = Math.min(max, pageNumber + 1)
        scrollToPage(target)
    }, [numPages, markdownPages.length, pageNumber, scrollToPage])

    // Keyboard arrow keys navigation
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (!activeDoc) return
            if (e.metaKey || e.ctrlKey || e.altKey) return

            const target = e.target
            if (
                target instanceof HTMLElement &&
                (target.isContentEditable ||
                    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
                    target.closest("input, textarea, select, [contenteditable='true']"))
            ) {
                return
            }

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
    }, [activeDoc, prevPage, nextPage])

    const sanitizedMarkdownPages = useMemo(
        () =>
            markdownPages.map((page) => ({
                ...page,
                html: DOMPurify.sanitize(marked.parse(page.text || "")),
            })),
        [markdownPages]
    )

    const fileUrl = activeDoc ? `${API_BASE_URL}/files/${encodeURIComponent(activeDoc)}` : null
    const renderedWidth = pageWidth > 0 ? Math.floor(pageWidth * scale) : 0

    let loadingLabel = "Loading PDF..."
    if (loadProgress?.total > 0) {
        const pct = Math.min(100, Math.round((loadProgress.loaded / loadProgress.total) * 100))
        loadingLabel = `Loading PDF... ${pct}%`
    } else if (loadProgress?.loaded > 0) {
        loadingLabel = `Loading PDF... ${(loadProgress.loaded / (1024 * 1024)).toFixed(1)} MB`
    }

    const zoomIn = () => setScale((s) => Math.min(2.0, +(s + 0.15).toFixed(2)))
    const zoomOut = () => setScale((s) => Math.max(0.6, +(s - 0.15).toFixed(2)))

    return (
        <div className="flex flex-col w-full h-full rounded-2xl bg-[#1F1F1F] overflow-hidden min-h-0" id="pdf-file-reader-container">

            {/* Unified Top Control Sub-Bar */}
            <div className="w-full h-11 px-4 border-b border-zinc-800/80 bg-[#161616] flex items-center justify-between text-xs text-gray-300 select-none shrink-0" id="Sub-Bar">
                {/* Left: Page Navigation */}
                <div className="flex-1 flex items-center gap-1.5 min-w-0">
                    {activeDoc && (
                        <>
                            <Button
                                onClick={prevPage}
                                disabled={pageNumber <= 1}
                                className="h-7 w-7 flex items-center justify-center rounded-lg bg-[#222222] hover:bg-[#333333] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                title="Previous page (Left arrow)"
                            >
                                <ChevronLeft className="h-4 w-4" />
                            </Button>

                            <span className="px-2 font-mono text-gray-300">
                                Page <span className="text-white font-semibold">{pageNumber}</span> of{" "}
                                <span className="text-white font-semibold">{numPages || "..."}</span>
                            </span>

                            <Button
                                onClick={nextPage}
                                disabled={numPages > 0 && pageNumber >= numPages}
                                className="h-7 w-7 flex items-center justify-center rounded-lg bg-[#222222] hover:bg-[#333333] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                title="Next page (Right arrow)"
                            >
                                <ChevronRight className="h-4 w-4" />
                            </Button>
                        </>
                    )}
                </div>

                {/* Center: Zoom Controls */}
                <div className="flex items-center justify-center">
                    {activeDoc && viewMode === "pdf" && (
                        <div className="flex items-center gap-1.5">
                            <Button
                                onClick={zoomOut}
                                disabled={scale <= 0.6}
                                className="h-7 w-7 flex items-center justify-center rounded-lg bg-[#222222] hover:bg-[#333333] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                title="Zoom out"
                            >
                                <ZoomOut className="h-3.5 w-3.5" />
                            </Button>

                            <span className="w-12 text-center font-mono text-[11px] text-gray-400">
                                {Math.round(scale * 100)}%
                            </span>

                            <Button
                                onClick={zoomIn}
                                disabled={scale >= 2.0}
                                className="h-7 w-7 flex items-center justify-center rounded-lg bg-[#222222] hover:bg-[#333333] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                title="Zoom in"
                            >
                                <ZoomIn className="h-3.5 w-3.5" />
                            </Button>
                        </div>
                    )}
                </div>

                {/* Right: More Options Dropdown (View Mode & Scroll Mode) */}
                <div className="flex-1 flex items-center justify-end">
                    <Menu.Root>
                        <Menu.Trigger
                            aria-label="More viewer options"
                            title="More options"
                            className="h-7 w-7 flex items-center justify-center rounded-lg bg-[#222222] text-gray-300 hover:bg-[#333333] hover:text-white data-popup-open:bg-[#333333] data-popup-open:text-white transition-colors cursor-pointer outline-none"
                        >
                            <EllipsisVertical className="h-4 w-4" aria-hidden="true" />
                        </Menu.Trigger>

                        <Menu.Portal>
                            <Menu.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
                                <Menu.Popup className="min-w-44 origin-top-right rounded-xl border border-zinc-800 bg-[#1B1B1B] p-1.5 text-xs text-gray-200 shadow-2xl outline-none transition-all duration-150 ease-out data-starting-style:opacity-0 data-starting-style:scale-95 data-ending-style:opacity-0 data-ending-style:scale-95 motion-reduce:transition-none">
                                    <Menu.Group>
                                        <Menu.GroupLabel className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 select-none">
                                            View Mode
                                        </Menu.GroupLabel>
                                        <Menu.RadioGroup
                                            value={viewMode}
                                            onValueChange={(val) => {
                                                if (val) setViewMode(val)
                                            }}
                                        >
                                            <Menu.RadioItem
                                                value="pdf"
                                                closeOnClick
                                                className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-gray-200 cursor-pointer outline-none data-highlighted:bg-[#2A2A2A] data-highlighted:text-white data-checked:text-white transition-colors"
                                            >
                                                <span className="flex items-center gap-2">
                                                    <FileText className="h-3.5 w-3.5 text-zinc-400" />
                                                    PDF
                                                </span>
                                                <Menu.RadioItemIndicator>
                                                    <Check className="h-3.5 w-3.5 text-white" />
                                                </Menu.RadioItemIndicator>
                                            </Menu.RadioItem>
                                            <Menu.RadioItem
                                                value="markdown"
                                                closeOnClick
                                                className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-gray-200 cursor-pointer outline-none data-highlighted:bg-[#2A2A2A] data-highlighted:text-white data-checked:text-white transition-colors"
                                            >
                                                <span className="flex items-center gap-2">
                                                    <Form className="h-3.5 w-3.5 text-zinc-400" />
                                                    Markdown
                                                </span>
                                                <Menu.RadioItemIndicator>
                                                    <Check className="h-3.5 w-3.5 text-white" />
                                                </Menu.RadioItemIndicator>
                                            </Menu.RadioItem>
                                        </Menu.RadioGroup>
                                    </Menu.Group>

                                    <Menu.Separator className="my-1.5 h-px bg-zinc-800" />

                                    <Menu.Group>
                                        <Menu.GroupLabel className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 select-none">
                                            Scroll Mode
                                        </Menu.GroupLabel>
                                        <Menu.RadioGroup
                                            value={scrollMode}
                                            onValueChange={(val) => {
                                                if (val) setScrollMode(val)
                                            }}
                                        >
                                            <Menu.RadioItem
                                                value="vertical"
                                                closeOnClick
                                                className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-gray-200 cursor-pointer outline-none data-highlighted:bg-[#2A2A2A] data-highlighted:text-white data-checked:text-white transition-colors"
                                            >
                                                <span className="flex items-center gap-2">
                                                    <ArrowDownUp className="h-3.5 w-3.5 text-zinc-400" />
                                                    Vertical
                                                </span>
                                                <Menu.RadioItemIndicator>
                                                    <Check className="h-3.5 w-3.5 text-white" />
                                                </Menu.RadioItemIndicator>
                                            </Menu.RadioItem>
                                            <Menu.RadioItem
                                                value="horizontal"
                                                closeOnClick
                                                className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-gray-200 cursor-pointer outline-none data-highlighted:bg-[#2A2A2A] data-highlighted:text-white data-checked:text-white transition-colors"
                                            >
                                                <span className="flex items-center gap-2">
                                                    <ArrowLeftRight className="h-3.5 w-3.5 text-zinc-400" />
                                                    Horizontal
                                                </span>
                                                <Menu.RadioItemIndicator>
                                                    <Check className="h-3.5 w-3.5 text-white" />
                                                </Menu.RadioItemIndicator>
                                            </Menu.RadioItem>
                                        </Menu.RadioGroup>
                                    </Menu.Group>
                                </Menu.Popup>
                            </Menu.Positioner>
                        </Menu.Portal>
                    </Menu.Root>
                </div>
            </div>

            {/* Main Viewer Area (Full Container) */}
            <div ref={viewerRef} className="flex-1 w-full overflow-auto p-4 min-h-0" id="pdf-viewer-scroll-container">
                {!activeDoc ? (
                    // No document selected yet
                    <div className="flex flex-col items-center justify-center text-gray-500 gap-2 h-full w-full">
                        <FileText className="h-10 w-10 text-gray-600 stroke-[1.5]" />
                        <p className="text-sm">Select a document from the sidebar to view it</p>
                    </div>
                ) : (
                    <>
                        {/* Keep PDF Document mounted across PDF <-> Markdown toggles to avoid re-fetching */}
                        <div className={viewMode === "pdf" ? "w-max min-w-full" : "hidden"}>
                            <Document
                                key={activeDoc}
                                file={fileUrl}
                                suspense={false}
                                onLoadProgress={({ loaded, total }) => setLoadProgress({ loaded, total })}
                                onLoadSuccess={(pdf) => {
                                    setNumPages(pdf.numPages)
                                    setLoadError("")
                                    setLoadProgress(null)
                                    const currentDoc = activeDoc
                                    pdf.getPage(1)
                                        .then((firstPage) => {
                                            if (activeDocRef.current !== currentDoc) return
                                            const vp = firstPage.getViewport({ scale: 1 })
                                            if (vp.width > 0 && vp.height > 0) {
                                                setDefaultAspectRatio(vp.height / vp.width)
                                            }
                                        })
                                        .catch(() => {})
                                }}
                                onLoadError={(error) => {
                                    setLoadError(error.message)
                                    setLoadProgress(null)
                                }}
                                onItemClick={({ pageNumber: destPage }) => {
                                    if (destPage) scrollToPage(destPage)
                                }}
                                loading={<p className="text-sm text-gray-400 my-8 text-center">{loadingLabel}</p>}
                                error={<p className="text-sm text-red-400 my-8 text-center">{loadError || "Could not load this PDF."}</p>}
                                className="w-max min-w-full"
                            >
                                {scrollMode === "vertical" ? (
                                    Array.from({ length: numPages || 1 }, (_, index) => {
                                        const pageNum = index + 1
                                        const shouldRender = visiblePdfPages.has(pageNum) || Math.abs(pageNum - pageNumber) <= 2
                                        return (
                                            <PdfPageSlot
                                                key={`pdf_page_${pageNum}`}
                                                pageNumber={pageNum}
                                                width={renderedWidth}
                                                defaultAspectRatio={defaultAspectRatio}
                                                shouldRender={shouldRender}
                                            />
                                        )
                                    })
                                ) : (
                                    <div
                                        key={`pdf_page_${pageNumber}`}
                                        id={`pdf-page-${pageNumber}`}
                                        data-pdf-page="true"
                                        data-page-num={pageNumber}
                                        className="mx-auto w-fit"
                                    >
                                        {renderedWidth > 0 && (
                                            <Page
                                                pageNumber={pageNumber}
                                                width={renderedWidth}
                                                className="shadow-2xl rounded-sm"
                                            />
                                        )}
                                    </div>
                                )}
                            </Document>
                        </div>

                        {viewMode === "markdown" && (
                            <div className="w-full px-2 py-2 flex flex-col items-center">
                                {markdownLoading ? (
                                    <p className="text-sm text-gray-400 my-8">Loading markdown preview...</p>
                                ) : sanitizedMarkdownPages.length === 0 ? (
                                    <div className="text-gray-400 text-sm my-8">No markdown extract found for this document.</div>
                                ) : scrollMode === "vertical" ? (
                                    <div className="w-full max-w-4xl flex flex-col gap-6 pb-12">
                                        {sanitizedMarkdownPages.map((page) => (
                                            <section
                                                key={page.page_number}
                                                id={`md-page-${page.page_number}`}
                                                data-md-page="true"
                                                data-page-num={page.page_number}
                                                className="p-8 bg-[#181818] rounded-2xl border border-zinc-800 shadow-xl"
                                            >
                                                <div className="border-b border-zinc-800/80 pb-2 mb-4 select-none">
                                                    <span className="text-xs font-mono text-zinc-500 tracking-wider">
                                                        PAGE {page.page_number}
                                                    </span>
                                                </div>
                                                <div
                                                    className="markdown-body"
                                                    dangerouslySetInnerHTML={{ __html: page.html }}
                                                />
                                            </section>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="w-full max-w-4xl flex flex-col gap-6">
                                        {(() => {
                                            const curPage = sanitizedMarkdownPages.find((p) => p.page_number === pageNumber)
                                            if (!curPage) {
                                                return (
                                                    <div className="p-8 bg-[#181818] rounded-2xl border border-zinc-800 text-sm text-gray-400 text-center">
                                                        No markdown extract available for page {pageNumber}.
                                                    </div>
                                                )
                                            }
                                            return (
                                                <section
                                                    key={curPage.page_number}
                                                    id={`md-page-${curPage.page_number}`}
                                                    data-md-page="true"
                                                    data-page-num={curPage.page_number}
                                                    className="p-8 bg-[#181818] rounded-2xl border border-zinc-800 shadow-xl"
                                                >
                                                    <div className="border-b border-zinc-800/80 pb-2 mb-4 select-none">
                                                        <span className="text-xs font-mono text-zinc-500 tracking-wider">
                                                            PAGE {curPage.page_number}
                                                        </span>
                                                    </div>
                                                    <div
                                                        className="markdown-body"
                                                        dangerouslySetInnerHTML={{ __html: curPage.html }}
                                                    />
                                                </section>
                                            )
                                        })()}
                                    </div>
                                )}
                            </div>
                        )}
                    </>
                )}
            </div>

        </div>
    )
}
