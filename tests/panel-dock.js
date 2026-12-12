/**
 * HUD progressive disclosure: first load shows the canvas, the results HUD, the
 * roll button and compact pills (nothing else open); the Dice Case does not
 * render until opened; open panels never overlap on a desktop or a phone
 * viewport; and open / closed state survives a reload. No WASM needed.
 *
 * Needs a preview server (BASE, default http://127.0.0.1:4173).
 */
import { launchPage } from './helpers/browser.js';
import { BASE } from './helpers/server.js';

const URL = `${BASE}/?webgl&no-post&fair-dice&test`;
const PANELS = {
    dice: '#dice-controls-panel',
    case: '#dice-case-panel',
    layout: '#table-layout-panel',
    controls: '#dice-help-panel',
};

let failed = 0;
function check(ok, pass, fail) {
    if (ok) console.log(`✓ ${pass}`);
    else {
        failed += 1;
        console.error(`FAIL: ${fail ?? pass}`);
    }
}

async function waitForReady(page) {
    await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 150000 });
}

/** Visible, non-empty rect of each selector (null when hidden). */
function rects(page, selectors) {
    return page.evaluate((list) => {
        const out = {};
        for (const [name, selector] of Object.entries(list)) {
            const el = document.querySelector(selector);
            if (!el) {
                out[name] = null;
                continue;
            }
            const r = el.getBoundingClientRect();
            const visible = r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none';
            out[name] = visible
                ? { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }
                : null;
        }
        return out;
    }, selectors);
}

function overlaps(a, b) {
    return (
        a.x < b.right - 0.5 && b.x < a.right - 0.5 && a.y < b.bottom - 0.5 && b.y < a.bottom - 0.5
    );
}

function noOverlap(named) {
    const entries = Object.entries(named).filter(([, r]) => r);
    for (let i = 0; i < entries.length; i++) {
        for (let j = i + 1; j < entries.length; j++) {
            if (overlaps(entries[i][1], entries[j][1])) return [entries[i][0], entries[j][0]];
        }
    }
    return null;
}

async function open(page, id) {
    const pill = page.locator(`#hud-dock-pill-${id}`);
    if ((await pill.getAttribute('aria-expanded')) !== 'true') await pill.click();
}

async function openState(page) {
    return page.evaluate(() =>
        Object.fromEntries(
            Array.from(document.querySelectorAll('.hud-dock__pill')).map((p) => [
                /** @type {HTMLElement} */ (p).dataset.panel,
                p.getAttribute('aria-expanded') === 'true',
            ])
        )
    );
}

async function firstLoad(page, label) {
    await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
    await waitForReady(page);
    const state = await openState(page);
    check(
        Object.keys(state).length >= 4,
        `${label}: a pill per panel (${Object.keys(state).join(', ')})`
    );
    check(
        Object.values(state).every((open) => !open),
        `${label}: every panel starts closed`,
        `${label}: a panel started open ${JSON.stringify(state)}`
    );
    const r = await rects(page, {
        ...PANELS,
        history: '#roll-history-panel',
        hud: '#dice-hud-panel',
        roll: '#roll-all-btn',
        pills: '.hud-dock__pills',
    });
    for (const name of [...Object.keys(PANELS), 'history']) {
        check(r[name] === null, `${label}: #${name} panel is not on screen`);
    }
    check(r.hud !== null, `${label}: the results HUD is visible`);
    check(r.roll !== null, `${label}: the primary Roll button is visible`);
    check(r.pills !== null, `${label}: the toggle pills are visible`);
    check(
        r.roll && r.hud && !overlaps(r.roll, r.hud),
        `${label}: the roll button and the results HUD do not overlap`
    );
    // Hidden panels stay in the DOM: tests and scripts address dice by id.
    const counts = await page.evaluate(() => Boolean(document.getElementById('dice-count-d6')));
    check(counts, `${label}: #dice-count-d6 still resolves while its panel is closed`);
    const previewLive = await page.evaluate(
        () =>
            /** @type {HTMLElement | null} */ (document.querySelector('.hud-dice-case-preview'))
                ?.dataset.live ?? null
    );
    check(previewLive === null, `${label}: the Dice Case preview has no GL context while closed`);
    return state;
}

async function desktop(browser) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    // Software-rendered frames take seconds; a click waits for the page to settle.
    page.setDefaultTimeout(120000);
    page.on('pageerror', (e) => {
        failed += 1;
        console.error(`FAIL: page error ${e.message}`);
    });
    await firstLoad(page, 'desktop');

    for (const id of ['dice', 'case', 'layout', 'controls']) await open(page, id);
    await page.keyboard.press('KeyH');
    await page.waitForFunction(
        () => getComputedStyle(document.getElementById('roll-history-panel')).display !== 'none'
    );
    const r = await rects(page, {
        ...PANELS,
        history: '#roll-history-panel',
        hud: '#dice-hud-panel',
        roll: '#roll-all-btn',
        historyToggle: '#roll-history-toggle',
        pills: '.hud-dock__pills',
    });
    check(
        Object.keys(PANELS).every((k) => r[k]) && r.history,
        'desktop: all four dock panels and the history open together'
    );
    // Dock panels scroll inside their column, so the column is what occupies the screen.
    const column = await rects(page, { column: '.hud-dock__panels' });
    const onScreen = {
        column: column.column,
        history: r.history,
        hud: r.hud,
        roll: r.roll,
        historyToggle: r.historyToggle,
        pills: r.pills,
    };
    const clash = noOverlap(onScreen);
    check(!clash, 'desktop: no open panel overlaps another', `desktop: overlap ${clash}`);
    const insideViewport = Object.values(onScreen)
        .filter(Boolean)
        .every((b) => b.x >= -0.5 && b.right <= 1280.5 && b.bottom <= 800.5 && b.y >= -0.5);
    check(insideViewport, 'desktop: every open panel is inside the viewport');
    // The panels themselves stack top to bottom without touching.
    const stacked = noOverlap(Object.fromEntries(Object.keys(PANELS).map((k) => [k, r[k]])));
    check(!stacked, 'desktop: the stacked dock panels do not overlap each other');

    // The Dice Case renders only while open.
    await page.waitForFunction(
        () =>
            /** @type {HTMLElement | null} */ (document.querySelector('.hud-dice-case-preview'))
                ?.dataset.live === 'true',
        null,
        { timeout: 60000 }
    );
    check(true, 'desktop: the Dice Case preview starts rendering once opened');
    await page.locator('#hud-dock-pill-case').click();
    const afterClose = await page.evaluate(
        () =>
            /** @type {HTMLElement | null} */ (document.querySelector('.hud-dice-case-preview'))
                ?.dataset.live ?? null
    );
    check(afterClose === null, 'desktop: closing the Dice Case releases its GL context');
    await open(page, 'case');

    // Close button + Escape.
    await page.locator('#dice-help-panel .hud-dock__close').click();
    check((await openState(page)).controls === false, 'desktop: a panel closes from its ✕ button');
    await open(page, 'controls');
    await page.locator('#dice-help-panel .hud-dock__close').focus();
    await page.keyboard.press('Escape');
    check((await openState(page)).controls === false, 'desktop: Escape closes the focused panel');
    await open(page, 'controls');

    // Persistence.
    const before = await openState(page);
    const historyBefore = await page.evaluate(
        () => getComputedStyle(document.getElementById('roll-history-panel')).display !== 'none'
    );
    await page.reload({ waitUntil: 'load' });
    await waitForReady(page);
    const after = await openState(page);
    check(
        JSON.stringify(before) === JSON.stringify(after),
        'desktop: open panels persist across a reload',
        `desktop: before ${JSON.stringify(before)} after ${JSON.stringify(after)}`
    );
    const historyAfter = await page.evaluate(
        () => getComputedStyle(document.getElementById('roll-history-panel')).display !== 'none'
    );
    check(historyBefore && historyAfter, 'desktop: the roll history persists too');

    // Collapse everything and reload: stays collapsed.
    for (const id of Object.keys(after)) {
        if (after[id]) await page.locator(`#hud-dock-pill-${id}`).click();
    }
    await page.keyboard.press('KeyH');
    await page.reload({ waitUntil: 'load' });
    await waitForReady(page);
    const closed = await openState(page);
    check(
        Object.values(closed).every((o) => !o),
        'desktop: closed panels stay closed after a reload'
    );
    await context.close();
}

async function phone(browser) {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    // Software-rendered frames take seconds; a click waits for the page to settle.
    page.setDefaultTimeout(120000);
    page.on('pageerror', (e) => {
        failed += 1;
        console.error(`FAIL: page error ${e.message}`);
    });
    await firstLoad(page, 'phone');

    await open(page, 'dice');
    await open(page, 'layout');
    let state = await openState(page);
    check(
        state.layout && !state.dice,
        'phone: opening a second panel closes the first (one at a time)',
        `phone: ${JSON.stringify(state)}`
    );
    await page.locator('#roll-history-toggle').click();
    state = await openState(page);
    const rr = await rects(page, {
        history: '#roll-history-panel',
        layout: PANELS.layout,
        dock: '.hud-dock__panels',
    });
    check(
        rr.history && !state.layout,
        'phone: opening the roll history closes the open dock panel',
        `phone: ${JSON.stringify(state)} ${JSON.stringify(rr)}`
    );
    await open(page, 'dice');
    const rr2 = await rects(page, {
        history: '#roll-history-panel',
        dice: PANELS.dice,
        column: '.hud-dock__panels',
        hud: '#dice-hud-panel',
        roll: '#roll-all-btn',
        pills: '.hud-dock__pills',
        historyToggle: '#roll-history-toggle',
    });
    check(rr2.dice && !rr2.history, 'phone: opening a dock panel closes the history');
    const clash = noOverlap({
        column: rr2.column,
        roll: rr2.roll,
        pills: rr2.pills,
        hud: rr2.hud,
        historyToggle: rr2.historyToggle,
    });
    check(
        !clash,
        'phone: the open panel, pills, results HUD and roll button do not overlap',
        `phone: overlap ${clash}`
    );
    check(
        rr2.column && rr2.column.right <= 390.5 && rr2.column.x >= -0.5,
        'phone: the open panel fits the screen width'
    );
    await page.reload({ waitUntil: 'load' });
    await waitForReady(page);
    const persisted = await openState(page);
    check(
        persisted.dice === true,
        'phone: the open panel persists across a reload',
        JSON.stringify(persisted)
    );
    await context.close();
}

(async () => {
    const { browser } = await launchPage({ logConsole: false });
    try {
        await desktop(browser);
        await phone(browser);
    } catch (e) {
        failed += 1;
        console.error('FAILURE:', e.message);
    } finally {
        await browser.close();
    }
    if (failed) {
        console.error(`FAIL: ${failed} panel-dock check(s) failed`);
        process.exit(1);
    }
    console.log('PASS: panel dock');
    process.exit(0);
})();
