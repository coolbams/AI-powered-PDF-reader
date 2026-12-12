import test from "node:test";
import assert from "node:assert/strict";
import {
    DEFAULT_LEFT_PCT,
    DEFAULT_RIGHT_PCT,
    MAX_LEFT_PCT,
    MIN_CENTER_PCT,
    clampSidePct,
    computeViewerPageWidth,
    getCompactPanelClass,
    getNextTabId,
    parseSavedPanelSizes,
} from "./layoutUtils.js";

test("getNextTabId cycles through tabs with ArrowRight and ArrowLeft wrap-around", () => {
    assert.equal(getNextTabId("sources", "ArrowRight"), "reader");
    assert.equal(getNextTabId("reader", "ArrowRight"), "chat");
    assert.equal(getNextTabId("chat", "ArrowRight"), "sources");

    assert.equal(getNextTabId("sources", "ArrowLeft"), "chat");
    assert.equal(getNextTabId("chat", "ArrowLeft"), "reader");
    assert.equal(getNextTabId("reader", "ArrowLeft"), "sources");
});

test("getNextTabId handles Home, End, unknown keys, and unknown tabs", () => {
    assert.equal(getNextTabId("reader", "Home"), "sources");
    assert.equal(getNextTabId("sources", "End"), "chat");
    assert.equal(getNextTabId("sources", "Enter"), null);
    assert.equal(getNextTabId("unknown", "ArrowRight"), null);
});

test("computeViewerPageWidth ignores non-positive widths and subtracts horizontal padding", () => {
    assert.equal(computeViewerPageWidth(0), null);
    assert.equal(computeViewerPageWidth(-120), null);
    assert.equal(computeViewerPageWidth(Number.NaN), null);

    assert.equal(computeViewerPageWidth(632.9), 600);
    assert.equal(computeViewerPageWidth(400, 20), 380);
    assert.equal(computeViewerPageWidth(16, 32), 0);
});

test("clampSidePct and parseSavedPanelSizes enforce center space and handle invalid input", () => {
    assert.equal(clampSidePct("left", 50, 45), 100 - 45 - MIN_CENTER_PCT);
    assert.equal(clampSidePct("left", 50, 45, true), MAX_LEFT_PCT);

    assert.deepEqual(parseSavedPanelSizes(JSON.stringify({ leftPct: 24, rightPct: 30 })), {
        leftPct: 24,
        rightPct: 30,
    });
    assert.deepEqual(parseSavedPanelSizes(JSON.stringify({ leftPct: 90, rightPct: 90 })), {
        leftPct: MAX_LEFT_PCT,
        rightPct: 100 - MAX_LEFT_PCT - MIN_CENTER_PCT,
    });
    assert.deepEqual(parseSavedPanelSizes("{bad json"), {
        leftPct: DEFAULT_LEFT_PCT,
        rightPct: DEFAULT_RIGHT_PCT,
    });
});

test("getCompactPanelClass isolates inactive panels with opacity-0 and z-index", () => {
    const active = getCompactPanelClass(true);
    const inactive = getCompactPanelClass(false);

    assert.match(active, /\brelative\b/);
    assert.match(active, /\bz-10\b/);
    assert.doesNotMatch(active, /\bopacity-0\b|\binvisible\b/);

    assert.match(inactive, /\bopacity-0\b/);
    assert.match(inactive, /\binvisible\b/);
    assert.match(inactive, /\bpointer-events-none\b/);
    assert.match(inactive, /\bz-0\b/);
});
