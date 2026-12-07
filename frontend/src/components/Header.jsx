import { BookOpen, LogOut } from "lucide-react"

export default function Header({ activeDoc, user, onSignOut }) {
    const title = activeDoc || "Bud PDF Reader"

    return (
        <div className="h-16 my-2 flex items-center justify-between gap-4">
            <div className="flex items-center min-w-0">
                <div
                    className="w-11 h-11 mr-4 shrink-0 rounded-full bg-[#1F1F1F] border border-zinc-800 flex items-center justify-center text-amber-100"
                    id="logo-avatar"
                    aria-hidden="true"
                >
                    <BookOpen className="h-5 w-5" />
                </div>

                <h1 className="text-amber-50 text-xl max-w-xl truncate mx-2" title={title}>
                    {title}
                </h1>
            </div>

            {user && (
                <div className="flex items-center gap-3 shrink-0">
                    {user.email && (
                        <span className="hidden sm:inline max-w-48 truncate text-xs text-gray-400" title={user.email}>
                            {user.email}
                        </span>
                    )}
                    <button
                        type="button"
                        onClick={onSignOut}
                        aria-label="Sign out"
                        title="Sign out"
                        className="h-9 px-3 flex items-center gap-1.5 rounded-xl bg-[#1F1F1F] border border-zinc-800 text-xs text-gray-300 hover:bg-[#2A2A2A] hover:text-white transition-colors cursor-pointer"
                    >
                        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Sign out</span>
                    </button>
                </div>
            )}
        </div>
    )
}
