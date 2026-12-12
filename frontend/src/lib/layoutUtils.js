export const COMPACT_BREAKPOINT_PX = 1100;
export const COMPACT_MEDIA_QUERY = `(max-width: ${COMPACT_BREAKPOINT_PX}px)`;

export const DEFAULT_LEFT_PCT = 22;
export const DEFAULT_RIGHT_PCT = 26;
export const MIN_LEFT_PX = 200;
export const MAX_LEFT_PX = 440;
export const MIN_RIGHT_PX = 260;
export const MAX_RIGHT_PX = 560;
export const MIN_CENTER_PX = 360;
export const MIN_LEFT_PCT = 12;
export const MAX_LEFT_PCT = 35;
export const MIN_RIGHT_PCT = 15;
export const MAX_RIGHT_PCT = 45;
export const MIN_CENTER_PCT = 28;
export const HANDLE_WIDTH_PX = 20;
export const COLLAPSED_WIDTH_PX = 56;

export const SIDE_CONFIG = {
    left: {
        key: "leftPct",
        otherKey: "rightPct",
        otherSide: "right",
        defaultPct: DEFAULT_LEFT_PCT,
        minPct: MIN_LEFT_PCT,
        maxPct: MAX_LEFT_PCT,
        minPx: MIN_LEFT_PX,
        maxPx: MAX_LEFT_PX,
        deltaSign: 1,
        ariaLabel: "Resize sidebar panel",
    },
    right: {
        key: "rightPct",
        otherKey: "leftPct",
        otherSide: "left",
        defaultPct: DEFAULT_RIGHT_PCT,
        minPct: MIN_RIGHT_PCT,
        maxPct: MAX_RIGHT_PCT,
        minPx: MIN_RIGHT_PX,
        maxPx: MAX_RIGHT_PX,
        deltaSign: -1,
        ariaLabel: "Resize chat panel",
    },
};

export function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

/**
 * Clamp a side panel percentage within its own bounds and the remaining
 * space after reserving MIN_CENTER_PCT for the center viewer.
 */
export function clampSidePct(side, targetPct, otherPct, ignoreOther = false) {
    const cfg = SIDE_CONFIG[side];
    const maxAllowed = ignoreOther
        ? cfg.maxPct
        : Math.min(cfg.maxPct, 100 - otherPct - MIN_CENTER_PCT);
    const minAllowed = Math.min(cfg.minPct, maxAllowed);
    return +clamp(targetPct, minAllowed, maxAllowed).toFixed(2);
}

/**
 * Parse and clamp persisted panel size JSON, falling back to defaults if invalid.
 */
export function parseSavedPanelSizes(raw) {
    const defaults = { leftPct: DEFAULT_LEFT_PCT, rightPct: DEFAULT_RIGHT_PCT };
    if (!raw) return defaults;

    try {
        const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (Number.isFinite(parsed?.leftPct) && Number.isFinite(parsed?.rightPct)) {
            const leftPct = clampSidePct("left", parsed.leftPct, 0, true);
            const rightPct = clampSidePct("right", parsed.rightPct, leftPct);
            return { leftPct, rightPct };
        }
    } catch {
        // ignore invalid JSON
    }
    return defaults;
}

export const PANE_TABS = [
    { id: "sources", label: "Sources" },
    { id: "reader", label: "Reader" },
    { id: "chat", label: "Chat" },
];

/**
 * Resolve the next tab id for keyboard navigation in a horizontal tablist.
 * Returns null if the current tab is unknown or the key is not a navigation key.
 */
export function getNextTabId(currentTabId, key) {
    const currentIndex = PANE_TABS.findIndex((tab) => tab.id === currentTabId);
    if (currentIndex === -1) return null;

    if (key === "ArrowRight") {
        return PANE_TABS[(currentIndex + 1) % PANE_TABS.length].id;
    }
    if (key === "ArrowLeft") {
        return PANE_TABS[(currentIndex - 1 + PANE_TABS.length) % PANE_TABS.length].id;
    }
    if (key === "Home") {
        return PANE_TABS[0].id;
    }
    if (key === "End") {
        return PANE_TABS[PANE_TABS.length - 1].id;
    }
    return null;
}

/**
 * Compute rendered page width from a viewer container's content width and padding.
 * Returns null when width is non-positive (for example while hidden via display: none).
 */
export function computeViewerPageWidth(contentWidth, horizontalPadding = 32) {
    if (!Number.isFinite(contentWidth) || contentWidth <= 0) {
        return null;
    }
    const padding = Number.isFinite(horizontalPadding) ? horizontalPadding : 0;
    return Math.max(0, Math.floor(contentWidth - padding));
}

/**
 * Class string for compact tab panels so inactive tabs stay mounted (preserving
 * scroll positions) while opacity-0 + z-0 prevents any child from bleeding through.
 */
export function getCompactPanelClass(isActive) {
    return isActive
        ? "relative z-10 w-full h-full min-h-0 min-w-0"
        : "opacity-0 invisible pointer-events-none absolute inset-0 z-0 w-full h-full min-h-0 min-w-0";
}
