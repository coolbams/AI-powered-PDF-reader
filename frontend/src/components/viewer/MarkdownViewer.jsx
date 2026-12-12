import { memo, useEffect, useMemo, useRef, useState } from "react"
import { renderSafeMarkdown } from "../../lib/markdown"
import { authFetch, readErrorDetail } from "../../lib/supabase"
import { getMaxPageNumber } from "../../lib/viewerUtils"

const MarkdownPageCard = memo(function MarkdownPageCard({ page }) {
    const html = useMemo(
        () => renderSafeMarkdown(page.text || ""),
        [page.text]
    )

    return (
        <section
            id={`md-page-${page.page_number}`}
            data-md-page="true"
            data-page-num={page.page_number}
            className="p-4 sm:p-6 md:p-8 bg-[#181818] rounded-2xl border border-zinc-800 shadow-xl"
        >
            <div className="border-b border-zinc-800/80 pb-2 mb-4 select-none">
                <span className="text-xs font-mono text-zinc-500 tracking-wider">
                    PAGE {page.page_number}
                </span>
            </div>
            <div
                className="markdown-body"
                dangerouslySetInnerHTML={{ __html: html }}
            />
        </section>
    )
})

export default function MarkdownViewer({
    activeDoc,
    docVersion = 0,
    isActive,
    scrollMode,
    pageNumber,
    onStateChange,
}) {
    const [markdownPages, setMarkdownPages] = useState([])
    const [markdownLoading, setMarkdownLoading] = useState(false)
    const [markdownError, setMarkdownError] = useState("")
    const loadedMarkdownDocRef = useRef(null)
    const docKey = activeDoc ? `${activeDoc}::${docVersion}` : null

    useEffect(() => {
        loadedMarkdownDocRef.current = null
        setMarkdownPages([])
        setMarkdownLoading(false)
        setMarkdownError("")
    }, [docKey])

    const maxPageNumber = useMemo(() => getMaxPageNumber(markdownPages), [markdownPages])

    useEffect(() => {
        onStateChange?.({ loading: markdownLoading, pageCount: maxPageNumber })
    }, [markdownLoading, maxPageNumber, onStateChange])

    useEffect(() => {
        if (!isActive || !activeDoc) return
        if (loadedMarkdownDocRef.current === docKey) return

        const controller = new AbortController()
        setMarkdownLoading(true)
        setMarkdownError("")
        authFetch(`/markdown/${encodeURIComponent(activeDoc)}`, {
            signal: controller.signal,
        })
            .then(async (res) => {
                if (res.status === 404) {
                    return { pages: [] }
                }
                if (!res.ok) {
                    throw new Error(await readErrorDetail(res, "Could not load markdown preview."))
                }
                return res.json()
            })
            .then((data) => {
                if (!controller.signal.aborted) {
                    const pages = data.pages || []
                    loadedMarkdownDocRef.current = docKey
                    setMarkdownPages(pages)
                }
            })
            .catch((err) => {
                if (err.name !== "AbortError" && !controller.signal.aborted) {
                    setMarkdownPages([])
                    setMarkdownError(err.message || "Could not load markdown preview.")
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
    }, [isActive, activeDoc, docKey])

    if (!isActive) return null

    const isVertical = scrollMode === "vertical"
    const curPage = isVertical ? null : markdownPages.find((p) => p.page_number === pageNumber)
    const pagesToRender = isVertical ? markdownPages : curPage ? [curPage] : []

    return (
        <div className="w-full px-0.5 sm:px-2 py-2 flex flex-col items-center">
            {markdownLoading ? (
                <p className="text-sm text-gray-400 my-8">Loading markdown preview...</p>
            ) : markdownError ? (
                <p className="text-sm text-red-400 my-8 text-center" role="alert">
                    {markdownError}
                </p>
            ) : markdownPages.length === 0 ? (
                <div className="text-gray-400 text-sm my-8">No markdown extract found for this document.</div>
            ) : pagesToRender.length === 0 ? (
                <div className="w-full max-w-4xl flex flex-col gap-6">
                    <div className="p-5 sm:p-8 bg-[#181818] rounded-2xl border border-zinc-800 text-sm text-gray-400 text-center">
                        No markdown extract available for page {pageNumber}.
                    </div>
                </div>
            ) : (
                <div className={`w-full max-w-4xl flex flex-col gap-6 ${isVertical ? "pb-12" : ""}`}>
                    {pagesToRender.map((page) => (
                        <MarkdownPageCard key={page.page_number} page={page} />
                    ))}
                </div>
            )}
        </div>
    )
}
