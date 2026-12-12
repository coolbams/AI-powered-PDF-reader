import { FileText, Form, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, ArrowDownUp, ArrowLeftRight, EllipsisVertical, Check } from "lucide-react"
import { Button } from "@base-ui/react/button"
import { Menu } from "@base-ui/react/menu"

export default function ViewerToolbar({
    activeDoc,
    viewMode,
    onViewModeChange,
    scrollMode,
    onScrollModeChange,
    pageNumber,
    numPages,
    onPrevPage,
    onNextPage,
    scale,
    onZoomIn,
    onZoomOut,
}) {
    return (
        <div className="w-full h-11 px-2.5 sm:px-4 border-b border-zinc-800/80 bg-[#161616] flex items-center justify-between gap-2 text-xs text-gray-300 select-none shrink-0" id="Sub-Bar">
            {/* Left: Page Navigation */}
            <div className="sm:flex-1 flex items-center gap-1 sm:gap-1.5 min-w-0">
                {activeDoc && (
                    <>
                        <Button
                            onClick={onPrevPage}
                            disabled={pageNumber <= 1}
                            className="h-7 w-7 flex items-center justify-center rounded-lg bg-[#222222] hover:bg-[#333333] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                            title="Previous page (Left arrow)"
                        >
                            <ChevronLeft className="h-4 w-4" />
                        </Button>

                        <span className="px-1 sm:px-2 font-mono text-gray-300 whitespace-nowrap">
                            <span className="hidden sm:inline">Page </span>
                            <span className="text-white font-semibold">{pageNumber}</span>
                            <span className="hidden sm:inline"> of </span>
                            <span className="sm:hidden">/</span>
                            <span className="text-white font-semibold">{numPages || "..."}</span>
                        </span>

                        <Button
                            onClick={onNextPage}
                            disabled={numPages <= 0 || pageNumber >= numPages}
                            className="h-7 w-7 flex items-center justify-center rounded-lg bg-[#222222] hover:bg-[#333333] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                            title="Next page (Right arrow)"
                        >
                            <ChevronRight className="h-4 w-4" />
                        </Button>
                    </>
                )}
            </div>

            {/* Center: Zoom Controls */}
            <div className="flex items-center justify-center shrink-0">
                {activeDoc && viewMode === "pdf" && (
                    <div className="flex items-center gap-1 sm:gap-1.5">
                        <Button
                            onClick={onZoomOut}
                            disabled={scale <= 0.6}
                            className="h-7 w-7 flex items-center justify-center rounded-lg bg-[#222222] hover:bg-[#333333] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                            title="Zoom out"
                        >
                            <ZoomOut className="h-3.5 w-3.5" />
                        </Button>

                        <span className="w-10 sm:w-12 text-center font-mono text-[11px] text-gray-400">
                            {Math.round(scale * 100)}%
                        </span>

                        <Button
                            onClick={onZoomIn}
                            disabled={scale >= 2.0}
                            className="h-7 w-7 flex items-center justify-center rounded-lg bg-[#222222] hover:bg-[#333333] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                            title="Zoom in"
                        >
                            <ZoomIn className="h-3.5 w-3.5" />
                        </Button>
                    </div>
                )}
            </div>

            {/* Right: More Options Dropdown (View Mode & Scroll Mode) */}
            <div className="sm:flex-1 flex items-center justify-end shrink-0">
                <Menu.Root>
                    <Menu.Trigger
                        aria-label="More viewer options"
                        title="More options"
                        className="h-7 w-7 flex items-center justify-center rounded-lg bg-[#222222] text-gray-300 hover:bg-[#333333] hover:text-white data-popup-open:bg-[#333333] data-popup-open:text-white transition-colors cursor-pointer outline-none"
                    >
                        <EllipsisVertical className="h-4 w-4" aria-hidden="true" />
                    </Menu.Trigger>

                    <Menu.Portal>
                        <Menu.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
                            <Menu.Popup className="min-w-44 origin-top-right rounded-xl border border-zinc-800 bg-[#1B1B1B] p-1.5 text-xs text-gray-200 shadow-2xl outline-none transition-all duration-150 ease-out data-starting-style:opacity-0 data-starting-style:scale-95 data-ending-style:opacity-0 data-ending-style:scale-95 motion-reduce:transition-none">
                                <Menu.Group>
                                    <Menu.GroupLabel className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 select-none">
                                        View Mode
                                    </Menu.GroupLabel>
                                    <Menu.RadioGroup
                                        value={viewMode}
                                        onValueChange={(val) => {
                                            if (val) onViewModeChange(val)
                                        }}
                                    >
                                        <Menu.RadioItem
                                            value="pdf"
                                            closeOnClick
                                            className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-gray-200 cursor-pointer outline-none data-highlighted:bg-[#2A2A2A] data-highlighted:text-white data-checked:text-white transition-colors"
                                        >
                                            <span className="flex items-center gap-2">
                                                <FileText className="h-3.5 w-3.5 text-zinc-400" />
                                                PDF
                                            </span>
                                            <Menu.RadioItemIndicator>
                                                <Check className="h-3.5 w-3.5 text-white" />
                                            </Menu.RadioItemIndicator>
                                        </Menu.RadioItem>
                                        <Menu.RadioItem
                                            value="markdown"
                                            closeOnClick
                                            className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-gray-200 cursor-pointer outline-none data-highlighted:bg-[#2A2A2A] data-highlighted:text-white data-checked:text-white transition-colors"
                                        >
                                            <span className="flex items-center gap-2">
                                                <Form className="h-3.5 w-3.5 text-zinc-400" />
                                                Markdown
                                            </span>
                                            <Menu.RadioItemIndicator>
                                                <Check className="h-3.5 w-3.5 text-white" />
                                            </Menu.RadioItemIndicator>
                                        </Menu.RadioItem>
                                    </Menu.RadioGroup>
                                </Menu.Group>

                                <Menu.Separator className="my-1.5 h-px bg-zinc-800" />

                                <Menu.Group>
                                    <Menu.GroupLabel className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 select-none">
                                        Scroll Mode
                                    </Menu.GroupLabel>
                                    <Menu.RadioGroup
                                        value={scrollMode}
                                        onValueChange={(val) => {
                                            if (val) onScrollModeChange(val)
                                        }}
                                    >
                                        <Menu.RadioItem
                                            value="vertical"
                                            closeOnClick
                                            className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-gray-200 cursor-pointer outline-none data-highlighted:bg-[#2A2A2A] data-highlighted:text-white data-checked:text-white transition-colors"
                                        >
                                            <span className="flex items-center gap-2">
                                                <ArrowDownUp className="h-3.5 w-3.5 text-zinc-400" />
                                                Vertical
                                            </span>
                                            <Menu.RadioItemIndicator>
                                                <Check className="h-3.5 w-3.5 text-white" />
                                            </Menu.RadioItemIndicator>
                                        </Menu.RadioItem>
                                        <Menu.RadioItem
                                            value="horizontal"
                                            closeOnClick
                                            className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-gray-200 cursor-pointer outline-none data-highlighted:bg-[#2A2A2A] data-highlighted:text-white data-checked:text-white transition-colors"
                                        >
                                            <span className="flex items-center gap-2">
                                                <ArrowLeftRight className="h-3.5 w-3.5 text-zinc-400" />
                                                Horizontal
                                            </span>
                                            <Menu.RadioItemIndicator>
                                                <Check className="h-3.5 w-3.5 text-white" />
                                            </Menu.RadioItemIndicator>
                                        </Menu.RadioItem>
                                    </Menu.RadioGroup>
                                </Menu.Group>
                            </Menu.Popup>
                        </Menu.Positioner>
                    </Menu.Portal>
                </Menu.Root>
            </div>
        </div>
    )
}
