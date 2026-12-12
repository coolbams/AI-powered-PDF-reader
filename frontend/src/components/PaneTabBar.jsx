import { useRef } from "react";
import { PANE_TABS, getNextTabId } from "../lib/layoutUtils";

/**
 * Full-width segmented pill tab bar shown below the Header in compact mode (<= 1100px).
 */
export default function PaneTabBar({ activeTab, onChange }) {
    const tabRefs = useRef({});

    const handleKeyDown = (tabId) => (event) => {
        const nextId = getNextTabId(tabId, event.key);
        if (!nextId) return;

        event.preventDefault();
        onChange(nextId);
        tabRefs.current[nextId]?.focus();
    };

    return (
        <div
            role="tablist"
            aria-label="Workspace panels"
            className="w-full mb-3 p-1 rounded-full bg-[#161616] border border-zinc-800/80 grid grid-cols-3 gap-1 shrink-0"
        >
            {PANE_TABS.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                    <button
                        key={tab.id}
                        ref={(el) => {
                            tabRefs.current[tab.id] = el;
                        }}
                        id={`tab-${tab.id}`}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-controls={`panel-${tab.id}`}
                        tabIndex={isActive ? 0 : -1}
                        onClick={() => onChange(tab.id)}
                        onKeyDown={handleKeyDown(tab.id)}
                        className={`h-9 rounded-full text-xs sm:text-sm transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-zinc-500 ${
                            isActive
                                ? "bg-[#2A2A2A] text-amber-50 font-medium shadow-sm"
                                : "text-gray-400 hover:text-gray-200"
                        }`}
                    >
                        {tab.label}
                    </button>
                );
            })}
        </div>
    );
}
