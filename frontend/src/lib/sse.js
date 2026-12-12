/**
 * Generates a unique client message ID, falling back when crypto.randomUUID
 * is unavailable (for example over plain HTTP on a LAN IP).
 */
export function createMessageId(cryptoObj = globalThis.crypto) {
    if (typeof cryptoObj?.randomUUID === "function") {
        return cryptoObj.randomUUID()
    }
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Reads an SSE response body stream, invokes callbacks for sources/tokens,
 * throws on SSE error events, and throws if the stream finishes with no tokens.
 */
export async function readSseStream(reader, { onSources, onToken } = {}) {
    const decoder = new TextDecoder("utf-8")
    let buffer = ""
    let receivedTokens = false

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
            onSources?.(eventData.sources || [])
        } else if (eventData.type === "token") {
            if (eventData.token) {
                receivedTokens = true
            }
            onToken?.(eventData.token || "")
        } else if (eventData.type === "error") {
            throw new Error(eventData.detail || "Streaming error occurred.")
        }
    }

    while (true) {
        const { value, done } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split(/\r?\n\r?\n/)
        buffer = parts.pop()

        for (const part of parts) {
            handleSsePart(part)
        }
    }

    buffer += decoder.decode()
    if (buffer.trim()) {
        handleSsePart(buffer)
    }
    if (!receivedTokens) {
        throw new Error("The assistant returned an empty response. Please try again.")
    }
}
