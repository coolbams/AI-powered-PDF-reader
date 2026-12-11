import { createClient } from "@supabase/supabase-js"
import { API_BASE_URL } from "../config"

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const isSupabaseConfigured = Boolean(
    supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes("your-project-ref") &&
    !supabaseAnonKey.includes("your-supabase")
)

export const supabase = isSupabaseConfigured ? createClient(supabaseUrl, supabaseAnonKey) : null

/**
 * Wraps fetch with the current Supabase session's Bearer token.
 */
export async function authFetch(path, options = {}) {
    const headers = new Headers(options.headers || {})
    if (supabase) {
        const { data } = await supabase.auth.getSession()
        const token = data?.session?.access_token
        if (token) {
            headers.set("Authorization", `Bearer ${token}`)
        }
    }
    return fetch(`${API_BASE_URL}${path}`, { ...options, headers })
}

/**
 * Extracts a JSON `detail` string from an error Response, falling back to `fallback`.
 */
export async function readErrorDetail(res, fallback) {
    try {
        const errData = await res.json()
        if (typeof errData?.detail === "string" && errData.detail) {
            return errData.detail
        }
    } catch {
        // ignore non-JSON error bodies
    }
    return fallback
}
