import test from "node:test"
import assert from "node:assert/strict"

import { createAuthFetch, normalizeBaseUrl, readErrorDetail } from "./supabase.js"

function makeMockSupabase({ token = "token-1", refreshResult = null, refreshError = null } = {}) {
    let currentToken = token
    let refreshCalls = 0
    let signOutCalls = []

    const client = {
        auth: {
            async getSession() {
                return { data: { session: currentToken ? { access_token: currentToken } : null } }
            },
            async refreshSession() {
                refreshCalls += 1
                if (typeof refreshResult === "function") {
                    const out = await refreshResult()
                    currentToken = out?.data?.session?.access_token ?? currentToken
                    return out
                }
                if (refreshError) {
                    return { data: { session: null }, error: refreshError }
                }
                currentToken = refreshResult
                return {
                    data: { session: refreshResult ? { access_token: refreshResult } : null },
                    error: null,
                }
            },
            async signOut(options) {
                signOutCalls.push(options)
                currentToken = null
                return { error: null }
            },
        },
        get stats() {
            return { refreshCalls, signOutCalls }
        },
    }

    return client
}

test("createAuthFetch attaches Bearer token and returns 200 without refreshing", async () => {
    const mockSupabase = makeMockSupabase({ token: "valid-jwt" })
    const requests = []
    const authFetch = createAuthFetch({
        apiBaseUrl: "http://api.test",
        supabaseClient: mockSupabase,
        fetchImpl: async (url, options) => {
            requests.push({ url, auth: options.headers.get("Authorization") })
            return new Response("ok", { status: 200 })
        },
    })

    const res = await authFetch("/list_files")
    assert.equal(res.status, 200)
    assert.deepEqual(requests, [{ url: "http://api.test/list_files", auth: "Bearer valid-jwt" }])
    assert.equal(mockSupabase.stats.refreshCalls, 0)
    assert.equal(mockSupabase.stats.signOutCalls.length, 0)
})

test("createAuthFetch refreshes session once on 401 and retries with new token", async () => {
    const mockSupabase = makeMockSupabase({ token: "expired-jwt", refreshResult: "fresh-jwt" })
    const authHeaders = []
    const authFetch = createAuthFetch({
        apiBaseUrl: "http://api.test",
        supabaseClient: mockSupabase,
        fetchImpl: async (_url, options) => {
            const auth = options.headers.get("Authorization")
            authHeaders.push(auth)
            return new Response(null, { status: auth === "Bearer fresh-jwt" ? 200 : 401 })
        },
    })

    const res = await authFetch("/list_files")
    assert.equal(res.status, 200)
    assert.deepEqual(authHeaders, ["Bearer expired-jwt", "Bearer fresh-jwt"])
    assert.equal(mockSupabase.stats.refreshCalls, 1)
    assert.equal(mockSupabase.stats.signOutCalls.length, 0)
})

test("createAuthFetch signs out locally when refresh fails or yields same token", async () => {
    const mockSupabase = makeMockSupabase({
        token: "expired-jwt",
        refreshError: new Error("Refresh token expired"),
    })
    const authFetch = createAuthFetch({
        apiBaseUrl: "http://api.test",
        supabaseClient: mockSupabase,
        fetchImpl: async () => new Response(null, { status: 401 }),
    })

    const res = await authFetch("/list_files")
    assert.equal(res.status, 401)
    assert.equal(mockSupabase.stats.refreshCalls, 1)
    assert.deepEqual(mockSupabase.stats.signOutCalls, [{ scope: "local" }])
})

test("createAuthFetch signs out locally if retried request still returns 401", async () => {
    const mockSupabase = makeMockSupabase({ token: "old-jwt", refreshResult: "revoked-jwt" })
    const authFetch = createAuthFetch({
        apiBaseUrl: "http://api.test",
        supabaseClient: mockSupabase,
        fetchImpl: async () => new Response(null, { status: 401 }),
    })

    const res = await authFetch("/list_files")
    assert.equal(res.status, 401)
    assert.equal(mockSupabase.stats.refreshCalls, 1)
    assert.deepEqual(mockSupabase.stats.signOutCalls, [{ scope: "local" }])
})

test("createAuthFetch deduplicates concurrent 401 session refreshes", async () => {
    let releaseRefresh
    const refreshGate = new Promise((resolve) => {
        releaseRefresh = resolve
    })

    const mockSupabase = makeMockSupabase({
        token: "expired-jwt",
        refreshResult: async () => {
            await refreshGate
            return { data: { session: { access_token: "fresh-jwt" } }, error: null }
        },
    })

    const authFetch = createAuthFetch({
        apiBaseUrl: "http://api.test",
        supabaseClient: mockSupabase,
        fetchImpl: async (_url, options) => {
            const ok = options.headers.get("Authorization") === "Bearer fresh-jwt"
            return new Response(null, { status: ok ? 200 : 401 })
        },
    })

    const pending = Promise.all([authFetch("/a"), authFetch("/b")])
    await new Promise((r) => setTimeout(r, 10))
    releaseRefresh()
    const [resA, resB] = await pending

    assert.equal(resA.status, 200)
    assert.equal(resB.status, 200)
    assert.equal(mockSupabase.stats.refreshCalls, 1)
    assert.equal(mockSupabase.stats.signOutCalls.length, 0)
})

test("readErrorDetail extracts string and FastAPI 422 array details", async () => {
    const strRes = new Response(JSON.stringify({ detail: "Upload limit reached" }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
    })
    assert.equal(await readErrorDetail(strRes, "Fallback"), "Upload limit reached")

    const arrayRes = new Response(
        JSON.stringify({
            detail: [
                {
                    type: "string_too_long",
                    loc: ["body", "query"],
                    msg: "String should have at most 4000 characters",
                },
            ],
        }),
        { status: 422, headers: { "Content-Type": "application/json" } }
    )
    assert.equal(
        await readErrorDetail(arrayRes, "Fallback"),
        "String should have at most 4000 characters"
    )

    const emptyArrayRes = new Response(JSON.stringify({ detail: [] }), { status: 422 })
    assert.equal(await readErrorDetail(emptyArrayRes, "Fallback"), "Fallback")

    const nonJsonRes = new Response("Internal Server Error", { status: 500 })
    assert.equal(await readErrorDetail(nonJsonRes, "Fallback"), "Fallback")
})

test("createAuthFetch handles null supabaseClient and preserves custom caller headers without mutation", async () => {
    const noClientCalls = []
    const noClientFetch = createAuthFetch({
        apiBaseUrl: "http://api.test",
        supabaseClient: null,
        fetchImpl: async (url, options) => {
            noClientCalls.push({ url, auth: options.headers.get("Authorization") })
            return new Response(null, { status: 401 })
        },
    })
    const noClientRes = await noClientFetch("/list_files")
    assert.equal(noClientRes.status, 401)
    assert.deepEqual(noClientCalls, [{ url: "http://api.test/list_files", auth: null }])

    const mockSupabase = makeMockSupabase({ token: "expired-jwt", refreshResult: "fresh-jwt" })
    const callerHeaders = { "X-Custom": "abc" }
    const seenHeaders = []
    const authFetch = createAuthFetch({
        apiBaseUrl: "http://api.test",
        supabaseClient: mockSupabase,
        fetchImpl: async (_url, options) => {
            seenHeaders.push({
                custom: options.headers.get("X-Custom"),
                auth: options.headers.get("Authorization"),
            })
            return new Response(null, {
                status: options.headers.get("Authorization") === "Bearer fresh-jwt" ? 200 : 401,
            })
        },
    })

    const res = await authFetch("/ask/stream", { headers: callerHeaders })
    assert.equal(res.status, 200)
    assert.deepEqual(callerHeaders, { "X-Custom": "abc" })
    assert.deepEqual(seenHeaders, [
        { custom: "abc", auth: "Bearer expired-jwt" },
        { custom: "abc", auth: "Bearer fresh-jwt" },
    ])
})

test("normalizeBaseUrl and createAuthFetch strip trailing slashes from apiBaseUrl", async () => {
    assert.equal(normalizeBaseUrl("https://api.example.com///"), "https://api.example.com")
    assert.equal(normalizeBaseUrl(""), "http://localhost:8000")

    const urls = []
    const authFetch = createAuthFetch({
        apiBaseUrl: "http://api.test///",
        supabaseClient: makeMockSupabase({ token: "jwt-1" }),
        fetchImpl: async (url) => {
            urls.push(url)
            return new Response("ok", { status: 200 })
        },
    })

    await authFetch("/list_files")
    assert.deepEqual(urls, ["http://api.test/list_files"])
})
