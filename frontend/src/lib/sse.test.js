import test from "node:test"
import assert from "node:assert/strict"
import { createMessageId, readSseStream } from "./sse.js"

function makeReader(chunks) {
    const encoder = new TextEncoder()
    let index = 0
    return {
        async read() {
            if (index >= chunks.length) {
                return { value: undefined, done: true }
            }
            const value = encoder.encode(chunks[index++])
            return { value, done: false }
        },
    }
}

test("readSseStream parses sources, split token frames, and done", async () => {
    const reader = makeReader([
        'data: {"type":"sources","sources":[{"page":2}]}\n\n',
        'data: {"type":"tok',
        'en","token":"Hello "}\n\ndata: {"type":"token","token":"world"}\n\n',
        'data: {"type":"done"}\n\n',
    ])

    let sources = null
    let text = ""
    await readSseStream(reader, {
        onSources: (s) => {
            sources = s
        },
        onToken: (t) => {
            text += t
        },
    })

    assert.deepEqual(sources, [{ page: 2 }])
    assert.equal(text, "Hello world")
})

test("readSseStream handles CRLF framing and ignores malformed or non-data lines", async () => {
    const reader = makeReader([
        ": keep-alive\r\n\r\n",
        "data: {not json}\r\n\r\n",
        'data: {"type":"token","token":"ok"}\r\n\r\n',
    ])

    let text = ""
    await readSseStream(reader, {
        onToken: (t) => {
            text += t
        },
    })

    assert.equal(text, "ok")
})

test("readSseStream throws server error event detail", async () => {
    const reader = makeReader([
        'data: {"type":"error","detail":"No relevant content found."}\n\n',
    ])

    await assert.rejects(
        () => readSseStream(reader, {}),
        { message: "No relevant content found." }
    )
})

test("readSseStream throws when stream closes with zero tokens", async () => {
    const reader = makeReader([
        'data: {"type":"sources","sources":[{"page":1}]}\n\n',
        'data: {"type":"done"}\n\n',
    ])

    await assert.rejects(
        () => readSseStream(reader, {}),
        { message: "The assistant returned an empty response. Please try again." }
    )
})

test("createMessageId uses randomUUID when available and falls back safely without it", () => {
    assert.equal(createMessageId({ randomUUID: () => "uuid-123" }), "uuid-123")

    const fallbackA = createMessageId({})
    const fallbackB = createMessageId(undefined)
    assert.equal(typeof fallbackA, "string")
    assert.ok(fallbackA.length > 0)
    assert.equal(typeof fallbackB, "string")
    assert.ok(fallbackB.length > 0)
})
