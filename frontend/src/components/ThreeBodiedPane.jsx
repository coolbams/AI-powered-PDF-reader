import { useState, useRef, useEffect, useCallback, lazy, Suspense } from "react";
import ChatbotPane from "./ChatbotPane";
import UploadSidebar from "./UploadSidebar";

const PDFFilereader = lazy(() => import("./PDFFileReader"));

const STORAGE_KEY = "bud-panel-sizes";
const COLLAPSED_STORAGE_KEY = "bud-panel-collapsed";
const DEFAULT_LEFT_PCT = 22;
const DEFAULT_RIGHT_PCT = 26;
const MIN_LEFT_PX = 200;
const MAX_LEFT_PX = 440;
const MIN_RIGHT_PX = 260;
const MAX_RIGHT_PX = 560;
const MIN_CENTER_PX = 360;
const MIN_LEFT_PCT = 12;
const MAX_LEFT_PCT = 35;
const MIN_RIGHT_PCT = 15;
const MAX_RIGHT_PCT = 45;
const MIN_CENTER_PCT = 28;
const HANDLE_WIDTH_PX = 20;
const COLLAPSED_WIDTH_PX = 56;

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function loadInitialSizes() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Number.isFinite(parsed?.leftPct) && Number.isFinite(parsed?.rightPct)) {
                const leftPct = clamp(parsed.leftPct, MIN_LEFT_PCT, MAX_LEFT_PCT);
                const maxRight = Math.min(MAX_RIGHT_PCT, 100 - leftPct - MIN_CENTER_PCT);
                const rightPct = clamp(parsed.rightPct, Math.min(MIN_RIGHT_PCT, maxRight), maxRight);
                return { leftPct, rightPct };
            }
        }
    } catch {
        // ignore invalid or inaccessible localStorage
    }
    return { leftPct: DEFAULT_LEFT_PCT, rightPct: DEFAULT_RIGHT_PCT };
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

    const containerRef = useRef(null);
    const dragRef = useRef(null);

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
        if (!activeHandle) return;
        const prevCursor = document.body.style.cursor;
        const prevUserSelect = document.body.style.userSelect;
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";

        return () => {
            document.body.style.cursor = prevCursor;
            document.body.style.userSelect = prevUserSelect;
        };
    }, [activeHandle]);

    const toggleCollapse = useCallback(
        (side) => {
            const isExpanding = collapsed[side];
            setCollapsed((prev) => ({ ...prev, [side]: !prev[side] }));
            if (isExpanding) {
                setSizes((prev) => {
                    if (side === "left") {
                        const maxLeft = Math.min(MAX_LEFT_PCT, 100 - prev.rightPct - MIN_CENTER_PCT);
                        const minLeft = Math.min(MIN_LEFT_PCT, maxLeft);
                        return { ...prev, leftPct: +clamp(prev.leftPct, minLeft, maxLeft).toFixed(2) };
                    }
                    const maxRight = Math.min(MAX_RIGHT_PCT, 100 - prev.leftPct - MIN_CENTER_PCT);
                    const minRight = Math.min(MIN_RIGHT_PCT, maxRight);
                    return { ...prev, rightPct: +clamp(prev.rightPct, minRight, maxRight).toFixed(2) };
                });
            }
        },
        [collapsed]
    );

    const handlePointerDown = useCallback(
        (side) => (event) => {
            if (collapsed[side]) return;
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
        [sizes.leftPct, sizes.rightPct, collapsed]
    );

    const handlePointerMove = useCallback((event) => {
        if (!dragRef.current) return;
        const { side, startX, startLeftPx, startRightPx, leftCollapsed, rightCollapsed, availableWidth } =
            dragRef.current;
        const deltaX = event.clientX - startX;

        if (side === "left") {
            const maxLeftPx = Math.min(MAX_LEFT_PX, availableWidth - startRightPx - MIN_CENTER_PX);
            const minLeftPx = Math.min(MIN_LEFT_PX, maxLeftPx);
            const nextLeftPx = clamp(startLeftPx + deltaX, minLeftPx, maxLeftPx);

            const otherPct = rightCollapsed
                ? (COLLAPSED_WIDTH_PX / availableWidth) * 100
                : (startRightPx / availableWidth) * 100;
            const maxAllowedPct = Math.min(MAX_LEFT_PCT, 100 - otherPct - MIN_CENTER_PCT);
            const minAllowedPct = Math.min(MIN_LEFT_PCT, maxAllowedPct);
            const nextLeftPct = clamp((nextLeftPx / availableWidth) * 100, minAllowedPct, maxAllowedPct);

            setSizes((prev) => ({ ...prev, leftPct: +nextLeftPct.toFixed(2) }));
        } else {
            const maxRightPx = Math.min(MAX_RIGHT_PX, availableWidth - startLeftPx - MIN_CENTER_PX);
            const minRightPx = Math.min(MIN_RIGHT_PX, maxRightPx);
            const nextRightPx = clamp(startRightPx - deltaX, minRightPx, maxRightPx);

            const otherPct = leftCollapsed
                ? (COLLAPSED_WIDTH_PX / availableWidth) * 100
                : (startLeftPx / availableWidth) * 100;
            const maxAllowedPct = Math.min(MAX_RIGHT_PCT, 100 - otherPct - MIN_CENTER_PCT);
            const minAllowedPct = Math.min(MIN_RIGHT_PCT, maxAllowedPct);
            const nextRightPct = clamp((nextRightPx / availableWidth) * 100, minAllowedPct, maxAllowedPct);

            setSizes((prev) => ({ ...prev, rightPct: +nextRightPct.toFixed(2) }));
        }
    }, []);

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
            setSizes((prev) => {
                if (side === "left") {
                    const maxLeft = collapsed.right
                        ? MAX_LEFT_PCT
                        : Math.min(MAX_LEFT_PCT, 100 - prev.rightPct - MIN_CENTER_PCT);
                    return {
                        ...prev,
                        leftPct: clamp(DEFAULT_LEFT_PCT, Math.min(MIN_LEFT_PCT, maxLeft), maxLeft),
                    };
                }
                const maxRight = collapsed.left
                    ? MAX_RIGHT_PCT
                    : Math.min(MAX_RIGHT_PCT, 100 - prev.leftPct - MIN_CENTER_PCT);
                return {
                    ...prev,
                    rightPct: clamp(DEFAULT_RIGHT_PCT, Math.min(MIN_RIGHT_PCT, maxRight), maxRight),
                };
            });
        },
        [collapsed.left, collapsed.right]
    );

    const handleKeyDown = useCallback(
        (side) => (event) => {
            const step = 2;
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                const dir = event.key === "ArrowRight" ? 1 : -1;
                setSizes((prev) => {
                    if (side === "left") {
                        const maxLeft = collapsed.right
                            ? MAX_LEFT_PCT
                            : Math.min(MAX_LEFT_PCT, 100 - prev.rightPct - MIN_CENTER_PCT);
                        const minLeft = Math.min(MIN_LEFT_PCT, maxLeft);
                        return { ...prev, leftPct: +clamp(prev.leftPct + dir * step, minLeft, maxLeft).toFixed(2) };
                    }
                    const maxRight = collapsed.left
                        ? MAX_RIGHT_PCT
                        : Math.min(MAX_RIGHT_PCT, 100 - prev.leftPct - MIN_CENTER_PCT);
                    const minRight = Math.min(MIN_RIGHT_PCT, maxRight);
                    return { ...prev, rightPct: +clamp(prev.rightPct - dir * step, minRight, maxRight).toFixed(2) };
                });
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
    };

    const widthTransitionClass = activeHandle
        ? "transition-none"
        : "transition-[width] duration-[250ms] ease-out motion-reduce:transition-none";

    return (
        <div ref={containerRef} className="w-full flex-1 min-h-0 pb-6 flex flex-row" id="panels-container">
            {/* Left panel: upload files and select an active document */}
            <div
                className={`h-full min-h-0 min-w-0 shrink-0 ${widthTransitionClass}`}
                style={{ width: collapsed.left ? `${COLLAPSED_WIDTH_PX}px` : `${sizes.leftPct}%` }}
            >
                <UploadSidebar
                    activeDoc={activeDoc}
                    onSelectDoc={handleSelectDoc}
                    onDocUploaded={handleDocUploaded}
                    isCollapsed={collapsed.left}
                    onToggleCollapse={() => toggleCollapse("left")}
                />
            </div>

            {/* Left resize handle */}
            <div
                role={collapsed.left ? undefined : "separator"}
                aria-orientation={collapsed.left ? undefined : "vertical"}
                aria-label={collapsed.left ? undefined : "Resize sidebar panel"}
                aria-valuenow={collapsed.left ? undefined : Math.round(sizes.leftPct)}
                aria-valuemin={collapsed.left ? undefined : MIN_LEFT_PCT}
                aria-valuemax={collapsed.left ? undefined : MAX_LEFT_PCT}
                aria-hidden={collapsed.left || undefined}
                tabIndex={collapsed.left ? -1 : 0}
                title={collapsed.left ? undefined : "Drag to resize (double-click to reset)"}
                onPointerDown={collapsed.left ? undefined : handlePointerDown("left")}
                onPointerMove={collapsed.left ? undefined : handlePointerMove}
                onPointerUp={collapsed.left ? undefined : handlePointerUp}
                onPointerCancel={collapsed.left ? undefined : handlePointerUp}
                onDoubleClick={collapsed.left ? undefined : () => resetSizes("left")}
                onKeyDown={collapsed.left ? undefined : handleKeyDown("left")}
                className={`w-5 h-full shrink-0 flex items-center justify-center select-none touch-none group outline-none ${
                    collapsed.left ? "pointer-events-none" : "cursor-col-resize"
                }`}
            >
                <div
                    className={`w-1 rounded-full transition-all duration-200 ease-out motion-reduce:transition-none ${
                        collapsed.left
                            ? "h-4 opacity-0 scale-y-50 bg-zinc-800"
                            : activeHandle === "left"
                                ? "h-20 opacity-100 bg-zinc-300"
                                : "h-10 opacity-100 bg-zinc-800/80 group-hover:h-16 group-hover:bg-zinc-500 group-focus-visible:h-16 group-focus-visible:bg-zinc-400"
                    }`}
                />
            </div>

            {/* Middle panel: preview the selected PDF */}
            <div className="flex-1 h-full min-h-0 min-w-0">
                <Suspense
                    fallback={
                        <div className="flex items-center justify-center h-full bg-[#18181b] border border-zinc-800 rounded-2xl text-zinc-400">
                            <span className="text-sm">Loading document viewer...</span>
                        </div>
                    }
                >
                    <PDFFilereader activeDoc={activeDoc} targetPage={targetPage} docVersion={docVersion} />
                </Suspense>
            </div>

            {/* Right resize handle */}
            <div
                role={collapsed.right ? undefined : "separator"}
                aria-orientation={collapsed.right ? undefined : "vertical"}
                aria-label={collapsed.right ? undefined : "Resize chat panel"}
                aria-valuenow={collapsed.right ? undefined : Math.round(sizes.rightPct)}
                aria-valuemin={collapsed.right ? undefined : MIN_RIGHT_PCT}
                aria-valuemax={collapsed.right ? undefined : MAX_RIGHT_PCT}
                aria-hidden={collapsed.right || undefined}
                tabIndex={collapsed.right ? -1 : 0}
                title={collapsed.right ? undefined : "Drag to resize (double-click to reset)"}
                onPointerDown={collapsed.right ? undefined : handlePointerDown("right")}
                onPointerMove={collapsed.right ? undefined : handlePointerMove}
                onPointerUp={collapsed.right ? undefined : handlePointerUp}
                onPointerCancel={collapsed.right ? undefined : handlePointerUp}
                onDoubleClick={collapsed.right ? undefined : () => resetSizes("right")}
                onKeyDown={collapsed.right ? undefined : handleKeyDown("right")}
                className={`w-5 h-full shrink-0 flex items-center justify-center select-none touch-none group outline-none ${
                    collapsed.right ? "pointer-events-none" : "cursor-col-resize"
                }`}
            >
                <div
                    className={`w-1 rounded-full transition-all duration-200 ease-out motion-reduce:transition-none ${
                        collapsed.right
                            ? "h-4 opacity-0 scale-y-50 bg-zinc-800"
                            : activeHandle === "right"
                                ? "h-20 opacity-100 bg-zinc-300"
                                : "h-10 opacity-100 bg-zinc-800/80 group-hover:h-16 group-hover:bg-zinc-500 group-focus-visible:h-16 group-focus-visible:bg-zinc-400"
                    }`}
                />
            </div>

            {/* Right panel: ask questions based on the chosen document */}
            <div
                className={`h-full min-h-0 min-w-0 shrink-0 ${widthTransitionClass}`}
                style={{ width: collapsed.right ? `${COLLAPSED_WIDTH_PX}px` : `${sizes.rightPct}%` }}
            >
                <ChatbotPane
                    activeDoc={activeDoc}
                    docVersion={docVersion}
                    onJumpToPage={handleJumpToPage}
                    isCollapsed={collapsed.right}
                    onToggleCollapse={() => toggleCollapse("right")}
                />
            </div>
        </div>
    );
}
