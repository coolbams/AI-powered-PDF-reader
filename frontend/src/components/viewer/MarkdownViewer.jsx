import { useEffect, useMemo, useRef, useState } from "react"
import { marked } from "marked"
import DOMPurify from "dompurify"
import { authFetch } from "../../lib/supabase"
import { getMaxPageNumber } from "../../lib/viewerUtils"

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
    const loadedMarkdownDocRef = useRef(null)
    const docKey = activeDoc ? `${activeDoc}::${docVersion}` : null

    useEffect(() => {
        loadedMarkdownDocRef.current = null
        setMarkdownPages([])
        setMarkdownLoading(false)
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
        authFetch(`/markdown/${encodeURIComponent(activeDoc)}`, {
            signal: controller.signal,
        })
            .then((res) => {
                if (!res.ok) throw new Error("Markdown not found")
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

    const sanitizedMarkdownPages = useMemo(
        () =>
            markdownPages.map((page) => ({
                ...page,
                html: DOMPurify.sanitize(marked.parse(page.text || "")),
            })),
        [markdownPages]
    )

    if (!isActive) return null

    return (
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
    )
}
