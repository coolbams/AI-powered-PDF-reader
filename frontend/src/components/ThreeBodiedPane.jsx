import { useState, useRef, useEffect, useCallback, lazy, Suspense } from "react";
import ChatbotPane from "./ChatbotPane";
import PaneTabBar from "./PaneTabBar";
import UploadSidebar from "./UploadSidebar";
import {
    COLLAPSED_WIDTH_PX,
    COMPACT_MEDIA_QUERY,
    HANDLE_WIDTH_PX,
    MIN_CENTER_PX,
    SIDE_CONFIG,
    clamp,
    clampSidePct,
    parseSavedPanelSizes,
} from "../lib/layoutUtils";
import { useMediaQuery } from "../lib/useMediaQuery";

const PDFFilereader = lazy(() => import("./PDFFileReader"));

const STORAGE_KEY = "bud-panel-sizes";
const COLLAPSED_STORAGE_KEY = "bud-panel-collapsed";

function ResizeHandle({
    side,
    isCollapsed,
    isActive,
    valueNow,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onReset,
    onKeyDown,
}) {
    const cfg = SIDE_CONFIG[side];
    return (
        <div
            role={isCollapsed ? undefined : "separator"}
            aria-orientation={isCollapsed ? undefined : "vertical"}
            aria-label={isCollapsed ? undefined : cfg.ariaLabel}
            aria-valuenow={isCollapsed ? undefined : Math.round(valueNow)}
            aria-valuemin={isCollapsed ? undefined : cfg.minPct}
            aria-valuemax={isCollapsed ? undefined : cfg.maxPct}
            aria-hidden={isCollapsed || undefined}
            tabIndex={isCollapsed ? -1 : 0}
            title={isCollapsed ? undefined : "Drag to resize (double-click to reset)"}
            onPointerDown={isCollapsed ? undefined : onPointerDown}
            onPointerMove={isCollapsed ? undefined : onPointerMove}
            onPointerUp={isCollapsed ? undefined : onPointerUp}
            onPointerCancel={isCollapsed ? undefined : onPointerUp}
            onDoubleClick={isCollapsed ? undefined : onReset}
            onKeyDown={isCollapsed ? undefined : onKeyDown}
            className={`w-5 h-full shrink-0 flex items-center justify-center select-none touch-none group outline-none ${
                isCollapsed ? "pointer-events-none" : "cursor-col-resize"
            }`}
        >
            <div
                className={`w-1 rounded-full transition-all duration-200 ease-out motion-reduce:transition-none ${
                    isCollapsed
                        ? "h-4 opacity-0 scale-y-50 bg-zinc-800"
                        : isActive
                            ? "h-20 opacity-100 bg-zinc-300"
                            : "h-10 opacity-100 bg-zinc-800/80 group-hover:h-16 group-hover:bg-zinc-500 group-focus-visible:h-16 group-focus-visible:bg-zinc-400"
                }`}
            />
        </div>
    );
}

function loadInitialSizes() {
    try {
        return parseSavedPanelSizes(localStorage.getItem(STORAGE_KEY));
    } catch {
        // ignore invalid or inaccessible localStorage
        return parseSavedPanelSizes(null);
    }
}

function loadInitialCollapsed() {
    try {
        const raw = localStorage.getItem(COLLAPSED_STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            return {
                left: Boolean(parsed?.left),
                right: Boolean(parsed?.right),
            };
        }
    } catch {
        // ignore invalid or inaccessible localStorage
    }
    return { left: false, right: false };
}

// This is the main dashboard layout.
// It receives the selected file from App so all three panels and Header stay in sync.
export default function ThreeBodiedPane({ activeDoc, onSelectDoc }) {
    // targetPage tracks page jump requests triggered from citation clicks in ChatbotPane.
    const [targetPage, setTargetPage] = useState(null);
    const [docVersion, setDocVersion] = useState(0);
    const [sizes, setSizes] = useState(loadInitialSizes);
    const [collapsed, setCollapsed] = useState(loadInitialCollapsed);
    const [activeHandle, setActiveHandle] = useState(null);
    const isCompact = useMediaQuery(COMPACT_MEDIA_QUERY);
    const [activeTab, setActiveTab] = useState(() => (activeDoc ? "reader" : "sources"));

    const containerRef = useRef(null);
    const dragRef = useRef(null);
    const effectiveActiveHandle = isCompact ? null : activeHandle;

    useEffect(() => {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(sizes));
        } catch {
            // ignore storage quota or privacy mode errors
        }
    }, [sizes]);

    useEffect(() => {
        try {
            localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(collapsed));
        } catch {
            // ignore storage quota or privacy mode errors
        }
    }, [collapsed]);

    useEffect(() => {
        if (isCompact) {
            dragRef.current = null;
        }
    }, [isCompact]);

    useEffect(() => {
        if (!effectiveActiveHandle) return;
        const prevCursor = document.body.style.cursor;
        const prevUserSelect = document.body.style.userSelect;
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";

        return () => {
            document.body.style.cursor = prevCursor;
            document.body.style.userSelect = prevUserSelect;
        };
    }, [effectiveActiveHandle]);

    const toggleCollapse = useCallback(
        (side) => {
            const isExpanding = collapsed[side];
            setCollapsed((prev) => ({ ...prev, [side]: !prev[side] }));
            if (isExpanding) {
                const cfg = SIDE_CONFIG[side];
                setSizes((prev) => ({
                    ...prev,
                    [cfg.key]: clampSidePct(side, prev[cfg.key], prev[cfg.otherKey]),
                }));
            }
        },
        [collapsed]
    );

    const handlePointerDown = useCallback(
        (side) => (event) => {
            if (isCompact || collapsed[side]) return;
            if (event.pointerType === "mouse" && event.button !== 0) return;
            const containerWidth = containerRef.current?.getBoundingClientRect().width || 0;
            const availableWidth = containerWidth - HANDLE_WIDTH_PX * 2;
            if (availableWidth <= 0) return;

            dragRef.current = {
                side,
                startX: event.clientX,
                startLeftPx: collapsed.left ? COLLAPSED_WIDTH_PX : (sizes.leftPct / 100) * availableWidth,
                startRightPx: collapsed.right ? COLLAPSED_WIDTH_PX : (sizes.rightPct / 100) * availableWidth,
                leftCollapsed: collapsed.left,
                rightCollapsed: collapsed.right,
                availableWidth,
            };

            event.currentTarget.setPointerCapture(event.pointerId);
            setActiveHandle(side);
        },
        [isCompact, sizes.leftPct, sizes.rightPct, collapsed]
    );

    const handlePointerMove = useCallback(
        (event) => {
            if (isCompact || !dragRef.current) return;
            const { side, startX, startLeftPx, startRightPx, leftCollapsed, rightCollapsed, availableWidth } =
                dragRef.current;
            const cfg = SIDE_CONFIG[side];
            const startSelfPx = side === "left" ? startLeftPx : startRightPx;
            const startOtherPx = side === "left" ? startRightPx : startLeftPx;
            const otherCollapsed = side === "left" ? rightCollapsed : leftCollapsed;

            const maxSelfPx = Math.min(cfg.maxPx, availableWidth - startOtherPx - MIN_CENTER_PX);
            const minSelfPx = Math.min(cfg.minPx, maxSelfPx);
            const nextSelfPx = clamp(startSelfPx + (event.clientX - startX) * cfg.deltaSign, minSelfPx, maxSelfPx);

            const otherPct = otherCollapsed
                ? (COLLAPSED_WIDTH_PX / availableWidth) * 100
                : (startOtherPx / availableWidth) * 100;
            const nextPct = clampSidePct(side, (nextSelfPx / availableWidth) * 100, otherPct);

            setSizes((prev) => ({ ...prev, [cfg.key]: nextPct }));
        },
        [isCompact]
    );

    const handlePointerUp = useCallback((event) => {
        if (!dragRef.current) return;
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
        dragRef.current = null;
        setActiveHandle(null);
    }, []);

    const resetSizes = useCallback(
        (side) => {
            const cfg = SIDE_CONFIG[side];
            setSizes((prev) => ({
                ...prev,
                [cfg.key]: clampSidePct(side, cfg.defaultPct, prev[cfg.otherKey], collapsed[cfg.otherSide]),
            }));
        },
        [collapsed.left, collapsed.right]
    );

    const handleKeyDown = useCallback(
        (side) => (event) => {
            const step = 2;
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                const dir = event.key === "ArrowRight" ? 1 : -1;
                const cfg = SIDE_CONFIG[side];
                setSizes((prev) => ({
                    ...prev,
                    [cfg.key]: clampSidePct(
                        side,
                        prev[cfg.key] + dir * step * cfg.deltaSign,
                        prev[cfg.otherKey],
                        collapsed[cfg.otherSide]
                    ),
                }));
            } else if (event.key === "Enter" || event.key === "Home") {
                event.preventDefault();
                resetSizes(side);
            }
        },
        [resetSizes, collapsed.left, collapsed.right]
    );

    // Called by UploadSidebar when the user chooses a document.
    // It updates the shared state in App and clears any stale citation jump target.
    const handleSelectDoc = (file) => {
        onSelectDoc?.(file);
        setTargetPage(null);
        if (file) {
            setActiveTab("reader");
        }
    };

    const handleDocUploaded = useCallback(
        (uploadedDoc) => {
            if (activeDoc && uploadedDoc === activeDoc) {
                setDocVersion((v) => v + 1);
                setTargetPage(null);
            }
        },
        [activeDoc]
    );

    // Triggered when a user clicks a citation badge in ChatbotPane
    const handleJumpToPage = (page) => {
        setTargetPage({ page, timestamp: Date.now() });
        setActiveTab("reader");
    };

    const widthTransitionClass = effectiveActiveHandle
        ? "transition-none"
        : "transition-[width] duration-[250ms] ease-out motion-reduce:transition-none";

    return (
        <div className={`w-full flex-1 min-h-0 flex flex-col ${isCompact ? "pb-3 sm:pb-5" : "pb-6"}`}>
            {isCompact && <PaneTabBar activeTab={activeTab} onChange={setActiveTab} />}

            <div
                ref={containerRef}
                className="relative w-full flex-1 min-h-0 flex flex-row"
                id="panels-container"
            >
                {/* Left panel: upload files and select an active document */}
                <div
                    id={isCompact ? "panel-sources" : undefined}
                    role={isCompact ? "tabpanel" : undefined}
                    aria-labelledby={isCompact ? "tab-sources" : undefined}
                    aria-hidden={isCompact && activeTab !== "sources" ? true : undefined}
                    inert={isCompact && activeTab !== "sources"}
                    className={
                        isCompact
                            ? activeTab === "sources"
                                ? "w-full h-full min-h-0 min-w-0"
                                : "invisible pointer-events-none absolute inset-0 w-full h-full min-h-0 min-w-0"
                            : collapsed.left
                                ? `h-full min-h-0 min-w-0 shrink-0 ${widthTransitionClass}`
                                : `h-full min-h-0 min-w-[200px] max-w-[440px] shrink ${widthTransitionClass}`
                    }
                    style={isCompact ? undefined : { width: collapsed.left ? `${COLLAPSED_WIDTH_PX}px` : `${sizes.leftPct}%` }}
                >
                    <UploadSidebar
                        activeDoc={activeDoc}
                        onSelectDoc={handleSelectDoc}
                        onDocUploaded={handleDocUploaded}
                        isCollapsed={isCompact ? false : collapsed.left}
                        isCompact={isCompact}
                        onToggleCollapse={() => toggleCollapse("left")}
                    />
                </div>

                {!isCompact && (
                    <ResizeHandle
                        side="left"
                        isCollapsed={collapsed.left}
                        isActive={effectiveActiveHandle === "left"}
                        valueNow={sizes.leftPct}
                        onPointerDown={handlePointerDown("left")}
                        onPointerMove={handlePointerMove}
                        onPointerUp={handlePointerUp}
                        onReset={() => resetSizes("left")}
                        onKeyDown={handleKeyDown("left")}
                    />
                )}

                {/* Middle panel: preview the selected PDF */}
                <div
                    id={isCompact ? "panel-reader" : undefined}
                    role={isCompact ? "tabpanel" : undefined}
                    aria-labelledby={isCompact ? "tab-reader" : undefined}
                    aria-hidden={isCompact && activeTab !== "reader" ? true : undefined}
                    inert={isCompact && activeTab !== "reader"}
                    className={
                        isCompact
                            ? activeTab === "reader"
                                ? "w-full h-full min-h-0 min-w-0"
                                : "invisible pointer-events-none absolute inset-0 w-full h-full min-h-0 min-w-0"
                            : "flex-1 h-full min-h-0 min-w-[360px]"
                    }
                >
                    <Suspense
                        fallback={
                            <div className="flex items-center justify-center h-full bg-[#18181b] border border-zinc-800 rounded-2xl text-zinc-400">
                                <span className="text-sm">Loading document viewer...</span>
                            </div>
                        }
                    >
                        <PDFFilereader
                            activeDoc={activeDoc}
                            targetPage={targetPage}
                            docVersion={docVersion}
                            isVisible={!isCompact || activeTab === "reader"}
                            isCompact={isCompact}
                            onOpenSources={() => setActiveTab("sources")}
                        />
                    </Suspense>
                </div>

                {!isCompact && (
                    <ResizeHandle
                        side="right"
                        isCollapsed={collapsed.right}
                        isActive={effectiveActiveHandle === "right"}
                        valueNow={sizes.rightPct}
                        onPointerDown={handlePointerDown("right")}
                        onPointerMove={handlePointerMove}
                        onPointerUp={handlePointerUp}
                        onReset={() => resetSizes("right")}
                        onKeyDown={handleKeyDown("right")}
                    />
                )}

                {/* Right panel: ask questions based on the chosen document */}
                <div
                    id={isCompact ? "panel-chat" : undefined}
                    role={isCompact ? "tabpanel" : undefined}
                    aria-labelledby={isCompact ? "tab-chat" : undefined}
                    aria-hidden={isCompact && activeTab !== "chat" ? true : undefined}
                    inert={isCompact && activeTab !== "chat"}
                    className={
                        isCompact
                            ? activeTab === "chat"
                                ? "w-full h-full min-h-0 min-w-0"
                                : "invisible pointer-events-none absolute inset-0 w-full h-full min-h-0 min-w-0"
                            : collapsed.right
                                ? `h-full min-h-0 min-w-0 shrink-0 ${widthTransitionClass}`
                                : `h-full min-h-0 min-w-[260px] max-w-[560px] shrink ${widthTransitionClass}`
                    }
                    style={isCompact ? undefined : { width: collapsed.right ? `${COLLAPSED_WIDTH_PX}px` : `${sizes.rightPct}%` }}
                >
                    <ChatbotPane
                        activeDoc={activeDoc}
                        docVersion={docVersion}
                        onJumpToPage={handleJumpToPage}
                        isCollapsed={isCompact ? false : collapsed.right}
                        isCompact={isCompact}
                        isVisible={!isCompact || activeTab === "chat"}
                        onToggleCollapse={() => toggleCollapse("right")}
                    />
                </div>
            </div>
        </div>
    );
}
