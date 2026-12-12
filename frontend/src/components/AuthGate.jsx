import { useEffect, useState } from "react"
import { BookOpen, AlertCircle, CheckCircle2, Eye, EyeOff } from "lucide-react"
import { isSupabaseConfigured, supabase } from "../lib/supabase"
import { validateDisplayName, validateEmail, validateNewPassword } from "../lib/authValidation"

export default function AuthGate({ children }) {
    const [session, setSession] = useState(null)
    const [loading, setLoading] = useState(isSupabaseConfigured)
    const [mode, setMode] = useState("signin")
    const [email, setEmail] = useState("")
    const [password, setPassword] = useState("")
    const [confirmPassword, setConfirmPassword] = useState("")
    const [displayName, setDisplayName] = useState("")
    const [showPassword, setShowPassword] = useState(false)
    const [submitting, setSubmitting] = useState(false)
    const [oauthLoading, setOauthLoading] = useState(false)
    const [error, setError] = useState("")
    const [notice, setNotice] = useState("")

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

    useEffect(() => {
        const handlePageShow = (event) => {
            if (event.persisted) {
                setOauthLoading(false)
            }
        }
        window.addEventListener("pageshow", handlePageShow)
        return () => window.removeEventListener("pageshow", handlePageShow)
    }, [])

    const switchMode = (nextMode) => {
        if (nextMode === mode) return
        setMode(nextMode)
        setError("")
        setNotice("")
        setPassword("")
        setConfirmPassword("")
    }

    const handleEmailSubmit = async (e) => {
        e.preventDefault()
        if (!supabase || submitting || oauthLoading) return

        setError("")
        setNotice("")

        const emailCheck = validateEmail(email)
        if (!emailCheck.valid) {
            setError(emailCheck.error)
            return
        }

        if (mode === "signin") {
            if (!password) {
                setError("Password is required.")
                return
            }

            try {
                setSubmitting(true)
                const { error: authError } = await supabase.auth.signInWithPassword({
                    email: emailCheck.value,
                    password,
                })
                if (authError) {
                    setError(authError.message)
                }
            } catch (err) {
                setError(err.message || "Could not sign in.")
            } finally {
                setSubmitting(false)
            }
            return
        }

        const nameCheck = validateDisplayName(displayName)
        if (!nameCheck.valid) {
            setError(nameCheck.error)
            return
        }

        const passwordCheck = validateNewPassword(password, confirmPassword)
        if (!passwordCheck.valid) {
            setError(passwordCheck.error)
            return
        }

        try {
            setSubmitting(true)
            const { data, error: authError } = await supabase.auth.signUp({
                email: emailCheck.value,
                password,
                options: {
                    data: nameCheck.value ? { display_name: nameCheck.value } : {},
                    emailRedirectTo: window.location.origin,
                },
            })
            if (authError) {
                setError(authError.message)
                return
            }
            if (Array.isArray(data?.user?.identities) && data.user.identities.length === 0) {
                setError("An account with this email already exists. Try signing in instead.")
                return
            }
            if (!data?.session) {
                setMode("signin")
                setPassword("")
                setConfirmPassword("")
                setNotice("Account created! Check your email for a confirmation link before signing in.")
            }
        } catch (err) {
            setError(err.message || "Could not create account.")
        } finally {
            setSubmitting(false)
        }
    }

    const handleGoogleLogin = async () => {
        if (!supabase || submitting || oauthLoading) return
        try {
            setError("")
            setNotice("")
            setOauthLoading(true)
            const { error: authError } = await supabase.auth.signInWithOAuth({
                provider: "google",
                options: { redirectTo: window.location.origin },
            })
            if (authError) {
                setError(authError.message)
                setOauthLoading(false)
            }
        } catch (err) {
            setError(err.message || "Could not start Google sign-in.")
            setOauthLoading(false)
        }
    }

    const handleSignOut = async () => {
        if (!supabase) return
        await supabase.auth.signOut()
    }

    const handleAccountDeleted = async () => {
        if (supabase) {
            try {
                await supabase.auth.signOut({ scope: "local" })
            } catch {
                // local session cleared below regardless
            }
        }
        setSession(null)
    }

    if (!isSupabaseConfigured) {
        return (
            <div className="min-h-dvh bg-[#0E0E0E] text-gray-200 flex items-center justify-center p-4 sm:p-6">
                <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#1F1F1F] p-6 sm:p-8 space-y-4">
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
            <div className="min-h-dvh bg-[#0E0E0E] text-gray-400 flex items-center justify-center text-sm">
                Checking session...
            </div>
        )
    }

    if (!session) {
        const isBusy = submitting || oauthLoading

        return (
            <div className="min-h-dvh bg-[#0E0E0E] text-gray-200 flex items-center justify-center p-4 sm:p-6">
                <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-[#1F1F1F] p-6 sm:p-8 shadow-2xl space-y-5">
                    <div className="flex flex-col items-center text-center gap-3">
                        <div className="w-12 h-12 rounded-full bg-[#161616] border border-zinc-800 flex items-center justify-center text-amber-100">
                            <BookOpen className="h-6 w-6" aria-hidden="true" />
                        </div>
                        <div>
                            <h1 className="text-xl font-medium text-amber-50">Bud PDF Reader</h1>
                            <p className="mt-1 text-sm text-gray-400">
                                {mode === "signin"
                                    ? "Sign in to upload PDFs and ask questions"
                                    : "Create an account to save and query your PDFs"}
                            </p>
                        </div>
                    </div>

                    <div className="grid grid-cols-2 rounded-xl bg-[#161616] p-1 border border-zinc-800" role="tablist" aria-label="Authentication mode">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={mode === "signin"}
                            onClick={() => switchMode("signin")}
                            disabled={isBusy}
                            className={`h-9 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                                mode === "signin"
                                    ? "bg-[#2A2A2A] text-amber-50 shadow-sm"
                                    : "text-gray-400 hover:text-gray-200"
                            }`}
                        >
                            Sign in
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={mode === "signup"}
                            onClick={() => switchMode("signup")}
                            disabled={isBusy}
                            className={`h-9 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                                mode === "signup"
                                    ? "bg-[#2A2A2A] text-amber-50 shadow-sm"
                                    : "text-gray-400 hover:text-gray-200"
                            }`}
                        >
                            Create account
                        </button>
                    </div>

                    {error && (
                        <div className="flex items-start gap-2 rounded-md border border-red-900/70 bg-red-950/30 px-3 py-2 text-xs text-red-300" role="alert">
                            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                            <span>{error}</span>
                        </div>
                    )}

                    {notice && (
                        <div className="flex items-start gap-2 rounded-md border border-emerald-900/70 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-300" role="status">
                            <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                            <span>{notice}</span>
                        </div>
                    )}

                    <form onSubmit={handleEmailSubmit} className="space-y-3.5" noValidate>
                        {mode === "signup" && (
                            <div className="space-y-1.5">
                                <label htmlFor="auth-display-name" className="block text-xs font-medium text-gray-300">
                                    Display name <span className="text-zinc-500">(optional)</span>
                                </label>
                                <input
                                    id="auth-display-name"
                                    type="text"
                                    autoComplete="name"
                                    value={displayName}
                                    onChange={(e) => setDisplayName(e.target.value)}
                                    disabled={isBusy}
                                    placeholder="Jane Doe"
                                    className="w-full h-10 rounded-xl border border-zinc-800 bg-[#161616] px-3 text-sm text-gray-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none disabled:opacity-50"
                                />
                            </div>
                        )}

                        <div className="space-y-1.5">
                            <label htmlFor="auth-email" className="block text-xs font-medium text-gray-300">
                                Email
                            </label>
                            <input
                                id="auth-email"
                                type="email"
                                autoComplete="email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                disabled={isBusy}
                                placeholder="you@example.com"
                                className="w-full h-10 rounded-xl border border-zinc-800 bg-[#161616] px-3 text-sm text-gray-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none disabled:opacity-50"
                            />
                        </div>

                        <div className="space-y-1.5">
                            <label htmlFor="auth-password" className="block text-xs font-medium text-gray-300">
                                Password
                            </label>
                            <div className="relative">
                                <input
                                    id="auth-password"
                                    type={showPassword ? "text" : "password"}
                                    autoComplete={mode === "signin" ? "current-password" : "new-password"}
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    disabled={isBusy}
                                    placeholder={mode === "signup" ? "At least 8 characters" : "Enter your password"}
                                    className="w-full h-10 rounded-xl border border-zinc-800 bg-[#161616] pl-3 pr-10 text-sm text-gray-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none disabled:opacity-50"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPassword((prev) => !prev)}
                                    disabled={isBusy}
                                    aria-label={showPassword ? "Hide password" : "Show password"}
                                    className="absolute inset-y-0 right-0 flex items-center px-3 text-zinc-500 hover:text-gray-300 cursor-pointer disabled:opacity-50"
                                >
                                    {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                                </button>
                            </div>
                        </div>

                        {mode === "signup" && (
                            <div className="space-y-1.5">
                                <label htmlFor="auth-confirm-password" className="block text-xs font-medium text-gray-300">
                                    Confirm password
                                </label>
                                <input
                                    id="auth-confirm-password"
                                    type={showPassword ? "text" : "password"}
                                    autoComplete="new-password"
                                    value={confirmPassword}
                                    onChange={(e) => setConfirmPassword(e.target.value)}
                                    disabled={isBusy}
                                    placeholder="Re-enter your password"
                                    className="w-full h-10 rounded-xl border border-zinc-800 bg-[#161616] px-3 text-sm text-gray-100 placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none disabled:opacity-50"
                                />
                            </div>
                        )}

                        <button
                            type="submit"
                            disabled={isBusy}
                            className="w-full h-11 rounded-xl bg-amber-100 text-zinc-950 text-sm font-medium hover:bg-amber-200 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                            {submitting
                                ? mode === "signin"
                                    ? "Signing in..."
                                    : "Creating account..."
                                : mode === "signin"
                                    ? "Sign in"
                                    : "Create account"}
                        </button>
                    </form>

                    <div className="relative flex items-center py-0.5">
                        <div className="grow border-t border-zinc-800" />
                        <span className="mx-3 shrink text-[11px] uppercase tracking-wider text-zinc-500">
                            or continue with
                        </span>
                        <div className="grow border-t border-zinc-800" />
                    </div>

                    <button
                        type="button"
                        onClick={handleGoogleLogin}
                        disabled={isBusy}
                        className="w-full h-11 rounded-xl bg-white text-black text-sm font-medium hover:bg-gray-200 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                        {oauthLoading ? "Redirecting to Google..." : "Continue with Google"}
                    </button>
                </div>
            </div>
        )
    }

    return children({
        user: session.user,
        onSignOut: handleSignOut,
        onAccountDeleted: handleAccountDeleted,
    })
}
