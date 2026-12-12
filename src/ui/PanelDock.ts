/**
 * The HUD's right-hand dock: a row of compact toggle pills and, under it, a
 * scrolling column holding whichever panels the player has opened.
 *
 * Nothing but the canvas, the roll bar and these pills is on screen at first
 * load (the 📜 Roll Chronicle toggle follows the same pattern on the left).
 * A panel is one `.hud-panel` element handed to `add()`; the dock gives it a
 * title row with a close button, a pill that toggles it (`aria-expanded` /
 * `aria-controls`), and remembers its state in `localStorage` (`panelPrefs.ts`).
 *
 * Panels live in one flex column, so opening several never overlaps them; the
 * column scrolls when the window is short. On a compact viewport `panelPrefs`
 * additionally keeps a single panel open at a time.
 *
 * Panels stay in the DOM while closed (`hidden`), so ids such as
 * `#dice-count-d6` keep resolving for scripts and tests.
 */

import { guardPointerEvents } from './hudPanel.js';
import {
    COMPACT_QUERY,
    collapseToSingle,
    firstOpenPanel,
    isAnotherPanelOpen,
    isCompactViewport,
    loadPanelPrefs,
    notifyPanelOpened,
    registerPanel,
    savePanelPref,
} from './panelPrefs.js';

export interface DockPanelSpec {
    /** Stable key: the `localStorage` entry and `isOpen(id)` use it. */
    id: string;
    /** Heading in the panel's title row; also the pill's tooltip and accessible name. */
    title: string;
    /** Short text beside the icon on the pill (hidden, icon only, on a compact viewport). */
    label: string;
    icon: string;
    /** The panel's root element, normally a `createHudPanel` with `anchor: 'none'`. */
    el: HTMLElement;
    /** Pill / panel position, left to right and top to bottom. Default: add order. */
    order?: number;
    /** Open it now regardless of the saved preference (not saved), e.g. a `?room=` deep link. */
    openNow?: boolean;
    onOpenChange?: (open: boolean) => void;
}

export interface PanelDock {
    el: HTMLElement;
    /** The column the open panels stack in. */
    column: HTMLElement;
    add(spec: DockPanelSpec): void;
    has(id: string): boolean;
    isOpen(id: string): boolean;
    setOpen(id: string, open: boolean, options?: { persist?: boolean }): void;
    toggle(id: string): void;
    destroy(): void;
}

interface Entry {
    spec: DockPanelSpec;
    order: number;
    pill: HTMLButtonElement;
    open: boolean;
    unregister: () => void;
}

export function createPanelDock({
    parent,
    touchUi = false,
}: {
    parent?: HTMLElement | null;
    touchUi?: boolean;
} = {}): PanelDock {
    const mount = parent ?? document.getElementById('canvas-container') ?? document.body;

    const el = document.createElement('div');
    el.id = 'hud-dock';
    el.className = 'hud-dock';
    if (touchUi) el.dataset.touch = 'true';

    const pills = document.createElement('div');
    pills.className = 'hud-dock__pills';
    pills.setAttribute('role', 'group');
    pills.setAttribute('aria-label', 'Panels');

    const column = document.createElement('div');
    column.className = 'hud-dock__panels';

    el.appendChild(pills);
    el.appendChild(column);
    mount.appendChild(el);

    const entries = new Map<string, Entry>();
    let seq = 0;

    function sorted(): Entry[] {
        return [...entries.values()].sort((a, b) => a.order - b.order);
    }

    function place(entry: Entry) {
        const list = sorted();
        const index = list.indexOf(entry);
        const nextPill = list[index + 1]?.pill ?? null;
        const nextPanel = list[index + 1]?.spec.el ?? null;
        pills.insertBefore(entry.pill, nextPill);
        column.insertBefore(entry.spec.el, nextPanel);
    }

    function apply(entry: Entry, open: boolean) {
        entry.open = open;
        entry.spec.el.hidden = !open;
        entry.pill.setAttribute('aria-expanded', String(open));
        entry.pill.classList.toggle('hud-dock__pill--open', open);
        entry.spec.onOpenChange?.(open);
    }

    function setOpen(id: string, open: boolean, { persist = true } = {}) {
        const entry = entries.get(id);
        if (!entry || entry.open === open) return;
        apply(entry, open);
        if (persist) savePanelPref(id, open);
        if (open) notifyPanelOpened(id);
    }

    function add(spec: DockPanelSpec) {
        if (entries.has(spec.id)) return;
        const panelEl = spec.el;
        if (!panelEl.id) panelEl.id = `hud-dock-panel-${spec.id}`;
        panelEl.classList.add('hud-dock__panel');

        const head = document.createElement('div');
        head.className = 'hud-dock__head';
        const title = document.createElement('div');
        title.className = 'hud-panel__title';
        title.textContent = spec.title;
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'hud-btn hud-btn--collapse hud-dock__close';
        close.textContent = '✕';
        close.title = `Close ${spec.title}`;
        close.setAttribute('aria-label', `Close ${spec.title}`);
        guardPointerEvents(close);
        head.appendChild(title);
        head.appendChild(close);
        panelEl.insertBefore(head, panelEl.firstChild);

        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'hud-btn hud-dock__pill';
        pill.id = `hud-dock-pill-${spec.id}`;
        pill.title = spec.title;
        pill.setAttribute('aria-label', spec.title);
        pill.setAttribute('aria-controls', panelEl.id);
        pill.setAttribute('aria-expanded', 'false');
        pill.dataset.panel = spec.id;
        const icon = document.createElement('span');
        icon.className = 'hud-dock__icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = spec.icon;
        const label = document.createElement('span');
        label.className = 'hud-dock__label';
        label.textContent = spec.label;
        pill.appendChild(icon);
        pill.appendChild(label);
        guardPointerEvents(pill);

        const entry: Entry = {
            spec,
            order: spec.order ?? ++seq * 10,
            pill,
            open: false,
            unregister: () => {},
        };
        entries.set(spec.id, entry);
        place(entry);

        pill.addEventListener('click', () => setOpen(spec.id, !entry.open));
        close.addEventListener('click', () => {
            setOpen(spec.id, false);
            pill.focus();
        });
        panelEl.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape' || !entry.open) return;
            setOpen(spec.id, false);
            pill.focus();
        });

        entry.unregister = registerPanel(spec.id, {
            isOpen: () => entry.open,
            setOpen: (open, options) => setOpen(spec.id, open, options),
        });

        // First load: closed. A saved "open" wins, unless another panel already holds the
        // only slot a compact viewport has.
        const wantOpen = spec.openNow ?? loadPanelPrefs()[spec.id] === true;
        const blocked =
            wantOpen && !spec.openNow && isCompactViewport() && isAnotherPanelOpen(spec.id);
        apply(entry, wantOpen && !blocked);
        if (entry.open && spec.openNow) notifyPanelOpened(spec.id);
    }

    // Shrinking into a compact viewport with several panels open would overlap them.
    const media = typeof window.matchMedia === 'function' ? window.matchMedia(COMPACT_QUERY) : null;
    const onMediaChange = (event: MediaQueryListEvent) => {
        if (event.matches) collapseToSingle(firstOpenPanel());
    };
    media?.addEventListener?.('change', onMediaChange);

    return {
        el,
        column,
        add,
        has: (id) => entries.has(id),
        isOpen: (id) => entries.get(id)?.open ?? false,
        setOpen,
        toggle: (id) => setOpen(id, !(entries.get(id)?.open ?? false)),
        destroy() {
            media?.removeEventListener?.('change', onMediaChange);
            entries.forEach((entry) => entry.unregister());
            entries.clear();
            el.remove();
        },
    };
}
