import { createClient } from "@supabase/supabase-js"

export function normalizeBaseUrl(url) {
    const raw = typeof url === "string" && url.trim() ? url.trim() : "http://localhost:8000"
    return raw.replace(/\/+$/, "")
}

export const API_BASE_URL = normalizeBaseUrl(import.meta.env?.VITE_API_URL)

const supabaseUrl = import.meta.env?.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env?.VITE_SUPABASE_ANON_KEY

export const isSupabaseConfigured = Boolean(
    supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes("your-project-ref") &&
    !supabaseAnonKey.includes("your-supabase")
)

export const supabase = isSupabaseConfigured ? createClient(supabaseUrl, supabaseAnonKey) : null

/**
 * Builds a fetch wrapper that attaches the current Supabase Bearer token,
 * refreshes once on 401 (deduplicating concurrent refreshes), and signs out
 * locally if the session cannot be refreshed or the retry still returns 401.
 */
export function createAuthFetch({
    apiBaseUrl = API_BASE_URL,
    supabaseClient = supabase,
    fetchImpl = fetch,
} = {}) {
    const baseUrl = normalizeBaseUrl(apiBaseUrl)
    let activeRefreshPromise = null

    const refreshAccessToken = () => {
        if (!supabaseClient) return Promise.resolve(null)
        if (!activeRefreshPromise) {
            activeRefreshPromise = Promise.resolve(supabaseClient.auth.refreshSession())
                .then(({ data, error }) => (error ? null : data?.session?.access_token ?? null))
                .catch(() => null)
                .finally(() => {
                    activeRefreshPromise = null
                })
        }
        return activeRefreshPromise
    }

    const signOutLocally = async () => {
        if (!supabaseClient) return
        try {
            await supabaseClient.auth.signOut({ scope: "local" })
        } catch {
            // ignore local sign-out errors
        }
    }

    return async function authFetch(path, options = {}) {
        const headers = new Headers(options.headers || {})
        let initialToken = null

        if (supabaseClient) {
            const { data } = await supabaseClient.auth.getSession()
            initialToken = data?.session?.access_token ?? null
            if (initialToken) {
                headers.set("Authorization", `Bearer ${initialToken}`)
            }
        }

        const res = await fetchImpl(`${baseUrl}${path}`, { ...options, headers })
        if (res.status !== 401 || !supabaseClient) {
            return res
        }

        const refreshedToken = await refreshAccessToken()
        if (!refreshedToken || refreshedToken === initialToken) {
            await signOutLocally()
            return res
        }

        const retryHeaders = new Headers(options.headers || {})
        retryHeaders.set("Authorization", `Bearer ${refreshedToken}`)
        const retryRes = await fetchImpl(`${baseUrl}${path}`, { ...options, headers: retryHeaders })
        if (retryRes.status === 401) {
            await signOutLocally()
        }
        return retryRes
    }
}

export const authFetch = createAuthFetch()

/**
 * Extracts a JSON `detail` string from an error Response, falling back to `fallback`.
 */
export async function readErrorDetail(res, fallback) {
    try {
        const errData = await res.json()
        if (typeof errData?.detail === "string" && errData.detail) {
            return errData.detail
        }
        if (Array.isArray(errData?.detail)) {
            const firstMsg = errData.detail.find(
                (item) => typeof item?.msg === "string" && item.msg
            )?.msg
            if (firstMsg) {
                return firstMsg
            }
        }
    } catch {
        // ignore non-JSON error bodies
    }
    return fallback
}
