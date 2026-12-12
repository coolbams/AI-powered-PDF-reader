import { memo, useEffect, useMemo, useRef, useState } from "react"
import { AlertCircle, Bot, Send, UserRound, FileText, PanelRight } from "lucide-react"
import { Button } from "@base-ui/react/button"
import { renderSafeMarkdown } from "../lib/markdown"
import { authFetch, readErrorDetail } from "../lib/supabase"
import { createMessageId, readSseStream } from "../lib/sse"

const MAX_QUERY_LENGTH = 4000
const MAX_HISTORY_MESSAGES = 40
const MAX_HISTORY_CONTENT_LENGTH = 20000
const STREAM_FLUSH_INTERVAL_MS = 65

const ChatMessage = memo(function ChatMessage({ message, isStreaming, onJumpToPage }) {
    const sanitizedHtml = useMemo(
        () =>
            message.role === "assistant" && message.content
                ? renderSafeMarkdown(message.content)
                : "",
        [message.role, message.content]
    )

    return (
        <article className="flex items-start gap-2.5">
            <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-[#2A2A2A] text-gray-300">
                {message.role === "assistant" ? (
                    <Bot className="size-4" aria-hidden="true" />
                ) : (
                    <UserRound className="size-4" aria-hidden="true" />
                )}
            </span>
            <div className="min-w-0 flex-1">
                {message.content ? (
                    message.role === "assistant" ? (
                        <div className="text-sm leading-6 text-gray-200">
                            <div
                                className="chat-markdown"
                                dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
                            />
                            {isStreaming && (
                                <span className="inline-block w-1.5 h-4 ml-1 bg-gray-400 animate-pulse align-middle" />
                            )}
                        </div>
                    ) : (
                        <p className="whitespace-pre-wrap wrap-break-words text-sm leading-6 text-gray-200">
                            {message.content}
                        </p>
                    )
                ) : isStreaming ? (
                    <div className="flex items-center gap-2 text-xs text-gray-400 py-1" role="status">
                        <span className="inline-block size-2 rounded-full bg-gray-400 animate-ping" />
                        Thinking...
                    </div>
                ) : null}

                {message.sources?.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                        {message.sources.map((source, index) => (
                            <button
                                key={`${source.page}-${index}`}
                                type="button"
                                onClick={() => onJumpToPage?.(source.page)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium bg-zinc-800 hover:bg-zinc-700 text-gray-200 hover:text-gray-300 border border-zinc-700/60 transition-colors cursor-pointer group"
                                title={`Jump to Page ${source.page}`}
                            >
                                <FileText className="size-3 text-gray-400/70 group-hover:text-gray-200" />
                                Page {source.page}
                            </button>
                        ))}
                    </div>
                )}
            </div>
        </article>
    )
})

export default function ChatbotPane({ activeDoc, docVersion = 0, onJumpToPage, isCollapsed = false, isCompact = false, isVisible = true, onToggleCollapse }) {
    const [messages, setMessages] = useState([])
    const [draft, setDraft] = useState("")
    const [isLoading, setIsLoading] = useState(false)
    const [error, setError] = useState("")
    const requestControllerRef = useRef(null)
    const messagesContainerRef = useRef(null)
    const messagesEndRef = useRef(null)
    const shouldAutoScrollRef = useRef(true)

    useEffect(() => {
        setMessages([])
        setDraft("")
        setError("")
        setIsLoading(false)
        shouldAutoScrollRef.current = true

        return () => requestControllerRef.current?.abort()
    }, [activeDoc, docVersion])

    useEffect(() => {
        if (!isCollapsed && isVisible && shouldAutoScrollRef.current) {
            messagesEndRef.current?.scrollIntoView({ behavior: "auto" })
        }
    }, [messages, isLoading, isCollapsed, isVisible])

    const handleMessagesScroll = () => {
        const el = messagesContainerRef.current
        if (!el) return
        shouldAutoScrollRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    }

    const handleSubmit = async (event) => {
        event.preventDefault()

        const query = draft.trim()
        if (!activeDoc || !query || isLoading) return
        if (query.length > MAX_QUERY_LENGTH) {
            setError(`Question must be ${MAX_QUERY_LENGTH} characters or fewer.`)
            return
        }

        const history = messages
            .filter(
                (msg) =>
                    (msg.role === "user" || msg.role === "assistant") &&
                    typeof msg.content === "string" &&
                    msg.content.trim()
            )
            .slice(-MAX_HISTORY_MESSAGES)
            .map(({ role, content }) => ({
                role,
                content: content.slice(0, MAX_HISTORY_CONTENT_LENGTH),
            }))
        const userMessage = {
            id: createMessageId(),
            role: "user",
            content: query,
        }
        const assistantMessageId = createMessageId()
        const assistantPlaceholder = {
            id: assistantMessageId,
            role: "assistant",
            content: "",
            sources: [],
        }

        const controller = new AbortController()
        requestControllerRef.current = controller
        shouldAutoScrollRef.current = true

        // Add user query and placeholder assistant message immediately
        setMessages((currentMessages) => [...currentMessages, userMessage, assistantPlaceholder])
        setDraft("")
        setError("")
        setIsLoading(true)
        let receivedTokens = false
        let pendingTokens = ""
        let flushTimerId = null

        const flushTokens = () => {
            if (flushTimerId !== null) {
                clearTimeout(flushTimerId)
                flushTimerId = null
            }
            if (!pendingTokens) return
            const batch = pendingTokens
            pendingTokens = ""
            setMessages((prev) =>
                prev.map((msg) =>
                    msg.id === assistantMessageId
                        ? { ...msg, content: msg.content + batch }
                        : msg
                )
            )
        }

        try {
            const response = await authFetch("/ask/stream", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ query, doc_name: activeDoc, history }),
                signal: controller.signal,
            })

            if (!response.ok) {
                throw new Error(await readErrorDetail(response, "Failed to connect to the streaming server."))
            }

            await readSseStream(response.body.getReader(), {
                onSources: (sources) => {
                    setMessages((prev) =>
                        prev.map((msg) =>
                            msg.id === assistantMessageId
                                ? { ...msg, sources }
                                : msg
                        )
                    )
                },
                onToken: (token) => {
                    if (!token) return
                    receivedTokens = true
                    pendingTokens += token
                    if (flushTimerId === null) {
                        flushTimerId = setTimeout(() => {
                            flushTimerId = null
                            flushTokens()
                        }, STREAM_FLUSH_INTERVAL_MS)
                    }
                },
            })
            flushTokens()
        } catch (requestError) {
            if (controller.signal.aborted) return

            if (receivedTokens) {
                flushTokens()
            } else {
                setMessages((currentMessages) =>
                    currentMessages.filter(
                        (message) => message.id !== userMessage.id && message.id !== assistantMessageId
                    )
                )
                setDraft(query)
            }
            setError(requestError.message || "Something went wrong. Please try again.")
        } finally {
            if (flushTimerId !== null) {
                clearTimeout(flushTimerId)
                flushTimerId = null
            }
            if (requestControllerRef.current === controller) {
                requestControllerRef.current = null
                setIsLoading(false)
            }
        }
    }

    const handleKeyDown = (event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
        }
    }

    const streamingMessageId = isLoading ? messages[messages.length - 1]?.id : null

    return (
        <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden rounded-2xl bg-[#1F1F1F]" id="chatbot-container">
            {!isCompact && (
                <button
                    type="button"
                    onClick={onToggleCollapse}
                    aria-label="Expand chat panel"
                    title="Expand chat panel"
                    aria-hidden={!isCollapsed}
                    tabIndex={isCollapsed ? 0 : -1}
                    className={`group absolute inset-0 flex h-full w-full flex-col items-center justify-center gap-2 rounded-2xl bg-[#1F1F1F] px-1 hover:bg-[#262626] transition-[opacity,transform,visibility,background-color] duration-200 ease-out motion-reduce:transition-none cursor-pointer select-none ${
                        isCollapsed
                            ? "opacity-100 scale-100 visible pointer-events-auto delay-75"
                            : "opacity-0 scale-95 invisible pointer-events-none"
                    }`}
                >
                    <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-zinc-800 border border-zinc-700/60 text-amber-50 transition-all duration-150 group-hover:scale-105 group-hover:bg-zinc-700/80 group-active:scale-95 motion-reduce:transition-none">
                        <Bot className="h-5 w-5" aria-hidden="true" />
                        {isLoading && (
                            <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-blue-400 animate-pulse ring-2 ring-[#1F1F1F]" />
                        )}
                    </span>
                    <span className="text-[11px] font-medium text-gray-300 group-hover:text-white transition-colors">Chat</span>
                </button>
            )}

            <div
                aria-hidden={isCompact ? undefined : isCollapsed}
                inert={isCompact ? undefined : isCollapsed}
                className={
                    isCompact
                        ? "flex h-full min-h-0 w-full min-w-0 flex-col"
                        : `flex h-full min-h-0 w-full min-w-[260px] flex-col transition-[opacity,visibility] duration-200 ease-out motion-reduce:transition-none ${
                              isCollapsed
                                  ? "opacity-0 invisible pointer-events-none select-none"
                                  : "opacity-100 visible pointer-events-auto delay-75"
                          }`
                }
            >
                {!isCompact && (
                    <div className="flex h-15 shrink-0 items-center justify-between gap-2 border-b border-zinc-800 px-5">
                        <h2 className="shrink-0 text-sm font-medium text-gray-200">Chat</h2>
                        <div className="flex min-w-0 items-center justify-end gap-2">
                            {activeDoc && (
                                <span className="truncate text-xs text-gray-500" title={activeDoc}>
                                    {activeDoc}
                                </span>
                            )}
                            <button
                                type="button"
                                onClick={onToggleCollapse}
                                aria-label="Collapse chat panel"
                                title="Collapse chat panel"
                                className="h-8 w-8 shrink-0 flex items-center justify-center rounded-2xl bg-[#1F1F1F] hover:bg-[#484848] active:scale-95 transition-all cursor-pointer"
                            >
                                <PanelRight className="h-4 w-4 text-amber-50" aria-hidden="true" />
                            </button>
                        </div>
                    </div>
                )}

                <div
                    ref={messagesContainerRef}
                    onScroll={handleMessagesScroll}
                    className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-4 sm:px-4 sm:py-5"
                >
                    {!activeDoc ? (
                        <div className="m-auto max-w-56 text-center text-sm text-gray-500">
                            Select a document to start a conversation.
                        </div>
                    ) : messages.length === 0 && !isLoading ? (
                        <div className="m-auto max-w-64 text-center text-sm text-gray-500">
                            Ask a question about {activeDoc}.
                        </div>
                    ) : (
                        <div className="flex flex-col gap-5">
                            {messages.map((message) => (
                                <ChatMessage
                                    key={message.id}
                                    message={message}
                                    isStreaming={message.id === streamingMessageId}
                                    onJumpToPage={onJumpToPage}
                                />
                            ))}
                        </div>
                    )}
                    <div ref={messagesEndRef} />
                </div>

                {error && (
                    <div className="mx-3 sm:mx-4 mb-3 flex items-start gap-2 rounded-md border border-red-900/70 bg-red-950/30 px-3 py-2 text-xs text-red-300" role="alert">
                        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                <form onSubmit={handleSubmit} className="shrink-0 border-t border-zinc-800 p-2.5 sm:p-3">
                    <div className="flex items-end gap-2 rounded-xl border border-zinc-700 bg-[#171717] p-2 focus-within:border-zinc-500">
                        <textarea
                            value={draft}
                            onChange={(event) => setDraft(event.target.value)}
                            onKeyDown={handleKeyDown}
                            placeholder={activeDoc ? "Ask about this document..." : "Select a document first"}
                            aria-label="Ask a question about the selected document"
                            disabled={!activeDoc || isLoading}
                            maxLength={MAX_QUERY_LENGTH}
                            rows={1}
                            className="field-sizing-content max-h-32 min-h-10 w-full flex-1 resize-none border-0 bg-transparent px-2 py-2 text-sm text-white outline-none placeholder:text-zinc-500 disabled:cursor-not-allowed disabled:opacity-50"
                        />
                        <Button
                            type="submit"
                            aria-label="Send message"
                            title="Send message"
                            disabled={!activeDoc || !draft.trim() || isLoading}
                            className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-gray-400 text-black hover:bg-white disabled:pointer-events-none disabled:opacity-50 transition-colors cursor-pointer"
                        >
                            <Send className="size-4" aria-hidden="true" />
                        </Button>
                    </div>
                    <p className="hidden sm:block mt-2 px-1 text-[11px] text-gray-500">
                        Enter to send · Shift+Enter for a new line
                    </p>
                </form>
            </div>
        </div>
    )
}
