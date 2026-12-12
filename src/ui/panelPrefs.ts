/**
 * Which HUD panels the player has open, remembered across reloads, plus the
 * one rule that keeps them from covering each other on a small screen.
 *
 * Two jobs, both module-level so a panel built anywhere (the dock in `ui.js`,
 * the roll history in `main.js`, the multiplayer panel in a lazy chunk) takes
 * part without anyone passing handles around:
 *
 * - **Persistence.** `loadPanelPrefs` / `savePanelPref` keep `{ [panelId]: open }`
 *   in `localStorage`. Storage can be blocked (private mode, a sandboxed frame):
 *   every access is guarded and falls back to "everything closed".
 * - **No overlap.** Wide viewports have room for the right-hand dock and the
 *   left-hand history side by side. On a compact viewport (phone, narrow
 *   window) opening one panel closes the others, so two never stack on top of
 *   each other.
 */

export const PANEL_PREFS_KEY = 'diceRoller.panels.v1';

/** Below this width panels are mutually exclusive. Matches the CSS breakpoint in hud.css. */
export const COMPACT_MAX_WIDTH_PX = 719;
export const COMPACT_QUERY = `(max-width: ${COMPACT_MAX_WIDTH_PX}px)`;

type PanelPrefs = Record<string, boolean>;

function getStorage(): Storage | null {
    try {
        return typeof window === 'undefined' ? null : window.localStorage;
    } catch {
        return null;
    }
}

/** Saved open/closed state per panel id. Unknown / corrupt data reads as `{}`. */
export function loadPanelPrefs(storage: Storage | null = getStorage()): PanelPrefs {
    if (!storage) return {};
    try {
        const raw = storage.getItem(PANEL_PREFS_KEY);
        if (!raw) return {};
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        const prefs: PanelPrefs = {};
        for (const [id, value] of Object.entries(parsed)) {
            if (typeof value === 'boolean') prefs[id] = value;
        }
        return prefs;
    } catch {
        return {};
    }
}

export function savePanelPref(id: string, open: boolean, storage: Storage | null = getStorage()) {
    if (!storage) return;
    try {
        storage.setItem(
            PANEL_PREFS_KEY,
            JSON.stringify({ ...loadPanelPrefs(storage), [id]: open })
        );
    } catch {
        // Quota or blocked storage: the panel still works, it just is not remembered.
    }
}

export function isCompactViewport(): boolean {
    if (typeof window === 'undefined') return false;
    if (typeof window.matchMedia === 'function') return window.matchMedia(COMPACT_QUERY).matches;
    return window.innerWidth <= COMPACT_MAX_WIDTH_PX;
}

export interface PanelHandle {
    isOpen(): boolean;
    /** `persist: false` is for a one-visit change (a `?room=` deep link opening its panel). */
    setOpen(open: boolean, options?: { persist?: boolean }): void;
}

const registry = new Map<string, PanelHandle>();

/** Enrol a panel in the "one at a time on a compact viewport" rule. Returns an unregister. */
export function registerPanel(id: string, handle: PanelHandle): () => void {
    registry.set(id, handle);
    return () => {
        if (registry.get(id) === handle) registry.delete(id);
    };
}

/** True when a registered panel other than `id` is open. */
export function isAnotherPanelOpen(id: string): boolean {
    for (const [otherId, handle] of registry) {
        if (otherId !== id && handle.isOpen()) return true;
    }
    return false;
}

/**
 * Call after `id` opened: on a compact viewport every other open panel closes. Those closes
 * are saved like any other, so a reload shows exactly what was on screen.
 */
export function notifyPanelOpened(id: string): void {
    if (!isCompactViewport()) return;
    for (const [otherId, handle] of registry) {
        if (otherId !== id && handle.isOpen()) handle.setOpen(false);
    }
}

/** Closes every open panel but `keepId` (used when the viewport shrinks to compact). */
export function collapseToSingle(keepId: string | null): void {
    for (const [id, handle] of registry) {
        if (id !== keepId && handle.isOpen()) handle.setOpen(false);
    }
}

/** First open panel in registration order, or null. */
export function firstOpenPanel(): string | null {
    for (const [id, handle] of registry) if (handle.isOpen()) return id;
    return null;
}

/** Test seam: forget every registered panel. */
export function resetPanelCoordinator(): void {
    registry.clear();
}

/** Open a registered panel by id (a prop action opening "Dice & Presets", say). False if unknown. */
export function openPanel(id: string): boolean {
    const handle = registry.get(id);
    if (!handle) return false;
    // The panel's own setOpen applies the compact-viewport rule.
    if (!handle.isOpen()) handle.setOpen(true);
    return true;
}
