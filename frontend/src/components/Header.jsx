import { BookOpen, LogOut, Settings } from "lucide-react"
import { getUserDisplayName } from "../lib/authValidation"

export default function Header({ activeDoc, user, onOpenSettings, onSignOut }) {
    const title = activeDoc || "Bud PDF Reader"
    const displayName = user ? getUserDisplayName(user) : ""

    return (
        <div className="h-14 my-1 sm:h-16 sm:my-2 flex items-center justify-between gap-2 sm:gap-4 shrink-0">
            <div className="flex items-center min-w-0">
                <div
                    className="w-9 h-9 mr-2 sm:w-11 sm:h-11 sm:mr-4 shrink-0 rounded-full bg-[#1F1F1F] border border-zinc-800 flex items-center justify-center text-amber-100"
                    id="logo-avatar"
                    aria-hidden="true"
                >
                    <BookOpen className="h-4 w-4 sm:h-5 sm:w-5" />
                </div>

                <h1 className="text-amber-50 text-base sm:text-xl max-w-xl truncate mx-1 sm:mx-2" title={title}>
                    {title}
                </h1>
            </div>

            {user && (
                <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
                    <button
                        type="button"
                        onClick={onOpenSettings}
                        aria-label="Account settings"
                        title={user.email || displayName}
                        className="h-9 px-2.5 sm:px-3 flex items-center gap-1.5 rounded-xl bg-[#1F1F1F] border border-zinc-800 text-xs text-gray-300 hover:bg-[#2A2A2A] hover:text-white transition-colors cursor-pointer"
                    >
                        <Settings className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="hidden sm:inline max-w-44 truncate">{displayName}</span>
                    </button>
                    <button
                        type="button"
                        onClick={onSignOut}
                        aria-label="Sign out"
                        title="Sign out"
                        className="h-9 px-2.5 sm:px-3 flex items-center gap-1.5 rounded-xl bg-[#1F1F1F] border border-zinc-800 text-xs text-gray-300 hover:bg-[#2A2A2A] hover:text-white transition-colors cursor-pointer"
                    >
                        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="hidden sm:inline">Sign out</span>
                    </button>
                </div>
            )}
        </div>
    )
}
