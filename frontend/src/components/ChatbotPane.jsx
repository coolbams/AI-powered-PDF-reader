import { useEffect, useRef, useState } from "react"
import { AlertCircle, Bot, Send, UserRound, FileText, PanelRight } from "lucide-react"
import { Button } from "./ui/button"
import { Textarea } from "./ui/textarea"
import { marked } from "marked"
import DOMPurify from "dompurify"
import { API_BASE_URL } from "../config"

export default function ChatbotPane({ activeDoc, onJumpToPage, isCollapsed = false, onToggleCollapse }) {
    const [messages, setMessages] = useState([])
    const [draft, setDraft] = useState("")
    const [isLoading, setIsLoading] = useState(false)
    const [error, setError] = useState("")
    const requestControllerRef = useRef(null)
    const messagesEndRef = useRef(null)

    useEffect(() => {
        setMessages([])
        setDraft("")
        setError("")
        setIsLoading(false)

        return () => requestControllerRef.current?.abort()
    }, [activeDoc])

    useEffect(() => {
        if (!isCollapsed) {
            messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
        }
    }, [messages, isLoading, isCollapsed])

    const handleSubmit = async (event) => {
        event.preventDefault()

        const query = draft.trim()
        if (!activeDoc || !query || isLoading) return

        const history = messages.map(({ role, content }) => ({ role, content }))
        const userMessage = {
            id: crypto.randomUUID(),
            role: "user",
            content: query,
        }
        const assistantMessageId = crypto.randomUUID()
        const assistantPlaceholder = {
            id: assistantMessageId,
            role: "assistant",
            content: "",
            sources: [],
        }

        const controller = new AbortController()
        requestControllerRef.current = controller

        // Add user query and placeholder assistant message immediately
        setMessages((currentMessages) => [...currentMessages, userMessage, assistantPlaceholder])
        setDraft("")
        setError("")
        setIsLoading(true)
        let receivedTokens = false
        try {
            const response = await fetch(`${API_BASE_URL}/ask/stream`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ query, doc_name: activeDoc, history }),
                signal: controller.signal,
            })

            if (!response.ok) {
                throw new Error("Failed to connect to the streaming server.")
            }

            const reader = response.body.getReader()
            const decoder = new TextDecoder("utf-8")
            let buffer = ""

            const handleSsePart = (part) => {
                const trimmed = part.trim()
                if (!trimmed.startsWith("data: ")) return

                let eventData
                try {
                    eventData = JSON.parse(trimmed.slice(6))
                } catch {
                    return
                }

                if (eventData.type === "sources") {
                    setMessages((prev) =>
                        prev.map((msg) =>
                            msg.id === assistantMessageId
                                ? { ...msg, sources: eventData.sources || [] }
                                : msg
                        )
                    )
                } else if (eventData.type === "token") {
                    if (eventData.token) {
                        receivedTokens = true
                    }
                    setMessages((prev) =>
                        prev.map((msg) =>
                            msg.id === assistantMessageId
                                ? { ...msg, content: msg.content + eventData.token }
                                : msg
                        )
                    )
                } else if (eventData.type === "error") {
                    throw new Error(eventData.detail || "Streaming error occurred.")
                }
            }

            while (true) {
                const { value, done } = await reader.read()
                if (done) break

                buffer += decoder.decode(value, { stream: true })
                const parts = buffer.split("\n\n")
                buffer = parts.pop()

                for (const part of parts) {
                    handleSsePart(part)
                }
            }

            if (buffer.trim()) {
                handleSsePart(buffer)
            }
        } catch (requestError) {
            if (controller.signal.aborted) return

            if (!receivedTokens) {
                setMessages((currentMessages) =>
                    currentMessages.filter(
                        (message) => message.id !== userMessage.id && message.id !== assistantMessageId
                    )
                )
                setDraft(query)
            }
            setError(requestError.message || "Something went wrong. Please try again.")
        } finally {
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

    return (
        <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden rounded-2xl bg-[#1F1F1F]" id="chatbot-container">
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

            <div
                aria-hidden={isCollapsed}
                className={`flex h-full min-h-0 w-full min-w-[260px] flex-col transition-[opacity,visibility] duration-200 ease-out motion-reduce:transition-none ${
                    isCollapsed
                        ? "opacity-0 invisible pointer-events-none select-none"
                        : "opacity-100 visible pointer-events-auto delay-75"
                }`}
            >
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

                <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-5">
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
                                <article key={message.id} className="flex items-start gap-2.5">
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
                                                        dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(marked.parse(message.content)) }}
                                                    />
                                                    {isLoading && message.id === messages[messages.length - 1]?.id && (
                                                        <span className="inline-block w-1.5 h-4 ml-1 bg-gray-400 animate-pulse align-middle" />
                                                    )}
                                                </div>
                                            ) : (
                                                <p className="whitespace-pre-wrap wrap-break-words text-sm leading-6 text-gray-200">
                                                    {message.content}
                                                </p>
                                            )
                                        ) : (
                                            <div className="flex items-center gap-2 text-xs text-gray-400 py-1" role="status">
                                                <span className="inline-block size-2 rounded-full bg-gray-400 animate-ping" />
                                                Thinking...
                                            </div>
                                        )}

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
                            ))}
                        </div>
                    )}
                    <div ref={messagesEndRef} />
                </div>

                {error && (
                    <div className="mx-4 mb-3 flex items-start gap-2 rounded-md border border-red-900/70 bg-red-950/30 px-3 py-2 text-xs text-red-300" role="alert">
                        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                <form onSubmit={handleSubmit} className="shrink-0 border-t border-zinc-800 p-3">
                    <div className="flex items-end gap-2 rounded-xl border border-zinc-700 bg-[#171717] p-2 focus-within:border-zinc-500">
                        <Textarea
                            value={draft}
                            onChange={(event) => setDraft(event.target.value)}
                            onKeyDown={handleKeyDown}
                            placeholder={activeDoc ? "Ask about this document..." : "Select a document first"}
                            aria-label="Ask a question about the selected document"
                            disabled={!activeDoc || isLoading}
                            rows={1}
                            className="max-h-32 min-h-10 flex-1 border-0 bg-transparent px-2 py-2 text-sm text-white shadow-none focus-visible:ring-0 md:text-sm"
                        />
                        <Button
                            type="submit"
                            size="icon"
                            aria-label="Send message"
                            title="Send message"
                            disabled={!activeDoc || !draft.trim() || isLoading}
                            className="size-9 rounded-lg bg-gray-400 text-black hover:bg-white"
                        >
                            <Send className="size-4" aria-hidden="true" />
                        </Button>
                    </div>
                    <p className="mt-2 px-1 text-[11px] text-gray-500">
                        Enter to send · Shift+Enter for a new line
                    </p>
                </form>
            </div>
        </div>
    )
}