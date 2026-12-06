import { BookOpen } from "lucide-react"

export default function Header({ activeDoc }) {
    const title = activeDoc || "Bud PDF Reader"

    return (
        <div className="h-16 my-2 flex items-center justify-between">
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
        </div>
    )
}
