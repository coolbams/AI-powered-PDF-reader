import { useCallback, useSyncExternalStore } from "react";

/**
 * Subscribe to a CSS media query using React's useSyncExternalStore
 * so initial renders match the current viewport without a layout flash.
 */
export function useMediaQuery(query) {
    const subscribe = useCallback(
        (onStoreChange) => {
            if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
                return () => {};
            }
            const mql = window.matchMedia(query);
            mql.addEventListener("change", onStoreChange);
            return () => mql.removeEventListener("change", onStoreChange);
        },
        [query]
    );

    const getSnapshot = useCallback(() => {
        if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
            return false;
        }
        return window.matchMedia(query).matches;
    }, [query]);

    return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
