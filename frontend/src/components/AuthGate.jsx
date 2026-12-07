import { useEffect, useState } from "react"
import { BookOpen, AlertCircle } from "lucide-react"
import { isSupabaseConfigured, supabase } from "../lib/supabase"

export default function AuthGate({ children }) {
    const [session, setSession] = useState(null)
    const [loading, setLoading] = useState(isSupabaseConfigured)
    const [oauthLoading, setOauthLoading] = useState("")
    const [error, setError] = useState("")

    useEffect(() => {
        if (!supabase) return

        let mounted = true
        supabase.auth.getSession().then(({ data, error: sessionError }) => {
            if (!mounted) return
            if (sessionError) {
                setError(sessionError.message)
            }
            setSession(data?.session ?? null)
            setLoading(false)
        })

        const {
            data: { subscription },
        } = supabase.auth.onAuthStateChange((_event, nextSession) => {
            if (mounted) {
                setSession(nextSession)
                setLoading(false)
            }
        })

        return () => {
            mounted = false
            subscription.unsubscribe()
        }
    }, [])

    const handleOAuthLogin = async (provider) => {
        if (!supabase || oauthLoading) return
        try {
            setError("")
            setOauthLoading(provider)
            const { error: authError } = await supabase.auth.signInWithOAuth({
                provider,
                options: { redirectTo: window.location.origin },
            })
            if (authError) {
                setError(authError.message)
                setOauthLoading("")
            }
        } catch (err) {
            setError(err.message || "Could not start sign-in.")
            setOauthLoading("")
        }
    }

    const handleSignOut = async () => {
        if (!supabase) return
        await supabase.auth.signOut()
    }

    if (!isSupabaseConfigured) {
        return (
            <div className="min-h-screen bg-[#0E0E0E] text-gray-200 flex items-center justify-center p-6">
                <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#1F1F1F] p-8 space-y-4">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-[#161616] border border-zinc-800 flex items-center justify-center text-amber-100">
                            <BookOpen className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <h1 className="text-lg font-medium text-amber-50">Bud PDF Reader</h1>
                    </div>
                    <p className="text-sm text-gray-400">
                        Supabase Auth is not configured. Set{" "}
                        <code className="text-sky-400">VITE_SUPABASE_URL</code> and{" "}
                        <code className="text-sky-400">VITE_SUPABASE_ANON_KEY</code> in{" "}
                        <code className="text-sky-400">frontend/.env</code> and restart the dev server.
                    </p>
                </div>
            </div>
        )
    }

    if (loading) {
        return (
            <div className="min-h-screen bg-[#0E0E0E] text-gray-400 flex items-center justify-center text-sm">
                Checking session...
            </div>
        )
    }

    if (!session) {
        return (
            <div className="min-h-screen bg-[#0E0E0E] text-gray-200 flex items-center justify-center p-6">
                <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-[#1F1F1F] p-8 shadow-2xl space-y-6">
                    <div className="flex flex-col items-center text-center gap-3">
                        <div className="w-12 h-12 rounded-full bg-[#161616] border border-zinc-800 flex items-center justify-center text-amber-100">
                            <BookOpen className="h-6 w-6" aria-hidden="true" />
                        </div>
                        <div>
                            <h1 className="text-xl font-medium text-amber-50">Bud PDF Reader</h1>
                            <p className="mt-1 text-sm text-gray-400">
                                Sign in to upload PDFs and ask questions
                            </p>
                        </div>
                    </div>

                    {error && (
                        <div className="flex items-start gap-2 rounded-md border border-red-900/70 bg-red-950/30 px-3 py-2 text-xs text-red-300" role="alert">
                            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                            <span>{error}</span>
                        </div>
                    )}

                    <div className="flex flex-col gap-3">
                        <button
                            type="button"
                            onClick={() => handleOAuthLogin("google")}
                            disabled={Boolean(oauthLoading)}
                            className="w-full h-11 rounded-xl bg-white text-black text-sm font-medium hover:bg-gray-200 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                            {oauthLoading === "google" ? "Redirecting to Google..." : "Continue with Google"}
                        </button>
                        <button
                            type="button"
                            onClick={() => handleOAuthLogin("github")}
                            disabled={Boolean(oauthLoading)}
                            className="w-full h-11 rounded-xl border border-zinc-700 bg-[#171717] text-gray-100 text-sm font-medium hover:bg-[#262626] disabled:opacity-50 transition-colors cursor-pointer"
                        >
                            {oauthLoading === "github" ? "Redirecting to GitHub..." : "Continue with GitHub"}
                        </button>
                    </div>
                </div>
            </div>
        )
    }

    return children({ user: session.user, onSignOut: handleSignOut })
}
