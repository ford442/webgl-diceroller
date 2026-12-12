/**
 * The HUD dock: nothing open on first load, one pill per panel, open / closed
 * state remembered across reloads, and on a compact viewport at most one panel
 * open at a time (so two never overlap).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPanelDock } from '../../src/ui/PanelDock.js';
import { createHudPanel } from '../../src/ui/hudPanel.js';
import {
    PANEL_PREFS_KEY,
    loadPanelPrefs,
    registerPanel,
    resetPanelCoordinator,
    savePanelPref,
} from '../../src/ui/panelPrefs.js';

function setCompact(compact: boolean) {
    window.matchMedia = ((query: string) => ({
        matches: compact && query.includes('max-width'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
}

function makePanel(id: string) {
    return createHudPanel({ id, ariaLabel: id, anchor: 'none', parent: null }).el;
}

function buildDock(ids: string[] = ['dice', 'case', 'layout']) {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const dock = createPanelDock({ parent });
    const opened: Record<string, boolean[]> = {};
    ids.forEach((id, index) => {
        opened[id] = [];
        dock.add({
            id,
            title: id.toUpperCase(),
            label: id,
            icon: '•',
            el: makePanel(`panel-${id}`),
            order: index * 10,
            onOpenChange: (open) => opened[id]!.push(open),
        });
    });
    return { dock, parent, opened };
}

beforeEach(() => {
    localStorage.clear();
    resetPanelCoordinator();
    setCompact(false);
    document.body.innerHTML = '';
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('first load', () => {
    it('opens nothing: every panel is hidden and every pill collapsed', () => {
        const { dock, parent } = buildDock();
        for (const id of ['dice', 'case', 'layout']) {
            expect(dock.isOpen(id)).toBe(false);
            expect(parent.querySelector<HTMLElement>(`#panel-${id}`)!.hidden).toBe(true);
            expect(
                parent.querySelector(`#hud-dock-pill-${id}`)!.getAttribute('aria-expanded')
            ).toBe('false');
        }
    });

    it('keeps closed panels in the DOM so their ids still resolve', () => {
        const { parent } = buildDock();
        expect(parent.querySelector('#panel-dice')).not.toBeNull();
    });

    it('lists the pills in `order`, whatever order panels were added in', () => {
        const parent = document.createElement('div');
        const dock = createPanelDock({ parent });
        dock.add({ id: 'b', title: 'B', label: 'b', icon: '•', el: makePanel('pb'), order: 20 });
        dock.add({ id: 'a', title: 'A', label: 'a', icon: '•', el: makePanel('pa'), order: 10 });
        const ids = Array.from(parent.querySelectorAll<HTMLElement>('.hud-dock__pill')).map(
            (pill) => pill.dataset.panel
        );
        expect(ids).toEqual(['a', 'b']);
        const panels = Array.from(parent.querySelectorAll('.hud-dock__panels > *')).map(
            (el) => el.id
        );
        expect(panels).toEqual(['pa', 'pb']);
    });
});

describe('toggling', () => {
    it('a pill opens and closes its panel, and says so with aria-expanded', () => {
        const { dock, parent, opened } = buildDock();
        const pill = parent.querySelector<HTMLButtonElement>('#hud-dock-pill-dice')!;
        pill.click();
        expect(dock.isOpen('dice')).toBe(true);
        expect(parent.querySelector<HTMLElement>('#panel-dice')!.hidden).toBe(false);
        expect(pill.getAttribute('aria-expanded')).toBe('true');
        expect(pill.getAttribute('aria-controls')).toBe('panel-dice');
        pill.click();
        expect(dock.isOpen('dice')).toBe(false);
        expect(opened.dice).toEqual([false, true, false]);
    });

    it("the panel's close button and Escape both close it and return focus to the pill", () => {
        const { dock, parent } = buildDock();
        dock.setOpen('case', true);
        parent.querySelector<HTMLButtonElement>('#panel-case .hud-dock__close')!.click();
        expect(dock.isOpen('case')).toBe(false);

        dock.setOpen('case', true);
        parent
            .querySelector('#panel-case')!
            .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(dock.isOpen('case')).toBe(false);
        expect(document.activeElement).toBe(parent.querySelector('#hud-dock-pill-case'));
    });

    it('on a wide viewport several panels can be open together, in one column', () => {
        const { dock, parent } = buildDock();
        dock.setOpen('dice', true);
        dock.setOpen('layout', true);
        expect(dock.isOpen('dice') && dock.isOpen('layout')).toBe(true);
        const column = parent.querySelector('.hud-dock__panels')!;
        expect(column.contains(parent.querySelector('#panel-dice'))).toBe(true);
        expect(column.contains(parent.querySelector('#panel-layout'))).toBe(true);
    });
});

describe('persistence', () => {
    it('saves a toggle and restores it on the next load', () => {
        const first = buildDock();
        first.dock.setOpen('layout', true);
        expect(loadPanelPrefs()).toEqual({ layout: true });

        document.body.innerHTML = '';
        resetPanelCoordinator();
        const second = buildDock();
        expect(second.dock.isOpen('layout')).toBe(true);
        expect(second.dock.isOpen('dice')).toBe(false);
        expect(second.opened.layout).toEqual([true]);
    });

    it('remembers an explicit close', () => {
        savePanelPref('dice', true);
        const { dock } = buildDock();
        expect(dock.isOpen('dice')).toBe(true);
        dock.setOpen('dice', false);
        expect(loadPanelPrefs().dice).toBe(false);
    });

    it('survives corrupt storage', () => {
        localStorage.setItem(PANEL_PREFS_KEY, '{not json');
        expect(loadPanelPrefs()).toEqual({});
        localStorage.setItem(PANEL_PREFS_KEY, JSON.stringify({ dice: 'yes', case: true }));
        expect(loadPanelPrefs()).toEqual({ case: true });
        expect(() => buildDock()).not.toThrow();
    });

    it('works with storage that throws (blocked cookies / sandboxed frame)', () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('denied');
        });
        const { dock } = buildDock();
        expect(dock.isOpen('dice')).toBe(false);
        expect(() => dock.setOpen('dice', true)).not.toThrow();
        expect(dock.isOpen('dice')).toBe(true);
    });

    it('openNow opens for this visit without saving it', () => {
        const parent = document.createElement('div');
        const dock = createPanelDock({ parent });
        dock.add({
            id: 'room',
            title: 'Room',
            label: 'Room',
            icon: '•',
            el: makePanel('proom'),
            openNow: true,
        });
        expect(dock.isOpen('room')).toBe(true);
        expect(loadPanelPrefs().room).toBeUndefined();
    });
});

describe('compact viewport', () => {
    it('opening a panel closes the open one instead of stacking over it', () => {
        setCompact(true);
        const { dock } = buildDock();
        dock.setOpen('dice', true);
        dock.setOpen('case', true);
        expect(dock.isOpen('case')).toBe(true);
        expect(dock.isOpen('dice')).toBe(false);
    });

    it('saves the panel it closed too, so a reload shows what was on screen', () => {
        setCompact(true);
        const { dock } = buildDock();
        dock.setOpen('dice', true);
        dock.setOpen('case', true);
        expect(loadPanelPrefs()).toEqual({ dice: false, case: true });
    });

    it('restores at most one saved panel', () => {
        savePanelPref('dice', true);
        savePanelPref('case', true);
        savePanelPref('layout', true);
        setCompact(true);
        const { dock } = buildDock();
        const open = ['dice', 'case', 'layout'].filter((id) => dock.isOpen(id));
        expect(open).toEqual(['dice']);
    });

    it('shares the rule with panels outside the dock (the roll history)', () => {
        setCompact(true);
        let historyOpen = false;
        registerPanel('history', {
            isOpen: () => historyOpen,
            setOpen: (open) => {
                historyOpen = open;
            },
        });
        const { dock } = buildDock();
        historyOpen = true;
        dock.setOpen('dice', true);
        expect(historyOpen).toBe(false);
        expect(dock.isOpen('dice')).toBe(true);
    });

    it('leaves wide viewports alone: history and a dock panel coexist', () => {
        let historyOpen = true;
        registerPanel('history', {
            isOpen: () => historyOpen,
            setOpen: (open) => {
                historyOpen = open;
            },
        });
        const { dock } = buildDock();
        dock.setOpen('dice', true);
        expect(historyOpen).toBe(true);
    });
});
