import { memo, useCallback, useEffect, useRef, useState } from "react"
import { Document, Page, pdfjs } from "react-pdf"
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

export default function PdfViewer({
    activeDoc,
    docVersion = 0,
    fileUrl,
    urlError = "",
    isVisible,
    scrollMode,
    pageNumber,
    numPages,
    renderedWidth,
    viewerRef,
    onNumPagesChange,
    onJumpToPage,
}) {
    const [loadError, setLoadError] = useState("")
    const [loadProgress, setLoadProgress] = useState(null)
    const [pdfLoaded, setPdfLoaded] = useState(false)
    const [defaultAspectRatio, setDefaultAspectRatio] = useState(DEFAULT_ASPECT_RATIO)
    const [visiblePdfPages, setVisiblePdfPages] = useState(() => new Set([1, 2, 3]))
    const activeDocRef = useRef(activeDoc)

    useEffect(() => {
        activeDocRef.current = activeDoc
        setLoadError("")
        setLoadProgress(null)
        setPdfLoaded(false)
        setDefaultAspectRatio(DEFAULT_ASPECT_RATIO)
        setVisiblePdfPages(new Set([1, 2, 3]))
    }, [activeDoc, docVersion])

    // Shared visibility observer for lazy/windowed PDF page rendering in vertical mode
    useEffect(() => {
        if (!activeDoc || !isVisible || !pdfLoaded || scrollMode !== "vertical" || numPages <= 0) return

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
    }, [activeDoc, isVisible, pdfLoaded, scrollMode, numPages, viewerRef])

    let loadingLabel = "Loading PDF..."
    if (loadProgress?.total > 0) {
        const pct = Math.min(100, Math.round((loadProgress.loaded / loadProgress.total) * 100))
        loadingLabel = `Loading PDF... ${pct}%`
    } else if (loadProgress?.loaded > 0) {
        loadingLabel = `Loading PDF... ${(loadProgress.loaded / (1024 * 1024)).toFixed(1)} MB`
    }

    return (
        <div className={isVisible ? "w-max min-w-full" : "hidden"}>
            {urlError ? (
                <p className="text-sm text-red-400 my-8 text-center">{urlError}</p>
            ) : !fileUrl ? (
                <p className="text-sm text-gray-400 my-8 text-center">Loading PDF...</p>
            ) : (
            <Document
                key={`${activeDoc}-${docVersion}`}
                file={fileUrl}
                suspense={false}
                onLoadProgress={({ loaded, total }) => setLoadProgress({ loaded, total })}
                onLoadSuccess={(pdf) => {
                    onNumPagesChange(pdf.numPages)
                    setLoadError("")
                    setLoadProgress(null)
                    setPdfLoaded(true)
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
                    setPdfLoaded(false)
                }}
                onItemClick={({ pageNumber: destPage }) => {
                    if (destPage) onJumpToPage(destPage)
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
            )}
        </div>
    )
}
