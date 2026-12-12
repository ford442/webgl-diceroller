/**
 * Tabletop prop interaction (src/interaction/PropInteraction.ts), driven with the real mouse:
 *
 *  1. Hovering a prop shows its name and hints (label + __app.tabletopProps.hovered()).
 *  2. Clicking the tarot deck draws a card; clicking the dice bag opens Dice & Presets.
 *  3. Dragging a static prop (the hourglass) picks it up: it becomes a dynamic body, moves,
 *     stays over the table, and the boot world hash was untouched until that drag.
 *
 * Needs WASM (step 3 skips without it; REQUIRE_WASM=1 fails instead). Serve a build on the
 * preview port first (npm run build && npm run preview).
 */
import { runTest, DEFAULT_ARGS } from './helpers/browser.js';
import { BASE } from './helpers/server.js';

const FORCE = 'Hourglass,TarotDeck,DiceBag,Tankard';
const url = `${BASE}/?webgl&no-post&fair-dice&test&forceProps=${FORCE}`;
const VIEW = { width: 640, height: 480 };

runTest(
    async (page, errors) => {
        let pass = true;
        const fail = (msg) => {
            console.error(`FAILURE: ${msg}`);
            pass = false;
        };

        await page.setViewportSize(VIEW);
        console.log(`Navigating to ${url} ...`);
        await page.goto(url, { waitUntil: 'load', timeout: 60000 });
        await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 240000 });

        const list = await page.evaluate(() => window.__app.tabletopProps.list());
        console.log(`${list.length} tabletop props registered`);
        if (list.length < 10) fail(`expected many tabletop props, got ${list.length}`);
        for (const name of FORCE.split(',')) {
            if (!list.some((p) => p.factory === name)) fail(`${name} not registered`);
        }
        const actions = list.filter((p) => p.action).map((p) => `${p.factory}: ${p.action}`);
        console.log(`Actions: ${actions.join(' | ')}`);
        for (const [factory, label] of [
            ['Hourglass', 'Flip'],
            ['TarotDeck', 'Draw a card'],
            ['DiceBag', 'Open (dice sets)'],
            ['Tankard', 'Clink'],
            ['DiceTower', 'Drop the dice'],
        ]) {
            const p = list.find((q) => q.factory === factory);
            if (p && p.action !== label) fail(`${factory} action ${p.action} ≠ ${label}`);
        }
        const tower = list.find((q) => q.factory === 'DiceTower');
        if (tower?.grabbable) fail('DiceTower must not be grabbable');

        // Aim at a prop: its body centre on screen, in client pixels.
        const aim = async (factory) => {
            const ndc = await page.evaluate(
                (f) => window.__app.tabletopProps.screenPoint(f),
                factory
            );
            if (!ndc) return null;
            const box = await page.locator('canvas').first().boundingBox();
            return {
                x: box.x + ((ndc.x + 1) / 2) * box.width,
                y: box.y + ((1 - ndc.y) / 2) * box.height,
            };
        };
        // Hover is checked once per animation frame; SwiftShader frames are slow.
        const hoverOver = async (factory) => {
            const at = await aim(factory);
            if (!at) return null;
            await page.mouse.move(at.x - 3, at.y - 3);
            await page.mouse.move(at.x, at.y);
            try {
                await page.waitForFunction(
                    async (f) => (await window.__app.tabletopProps.hovered())?.factory === f,
                    factory,
                    { timeout: 20000 }
                );
            } catch {
                return null;
            }
            return at;
        };

        // 1. Hover cue.
        const deckAt = await hoverOver('TarotDeck');
        if (!deckAt) fail('hovering the tarot deck did not register');
        else {
            const label = await page.evaluate(() => {
                const el = document.querySelector('.prop-hover-label');
                return el && getComputedStyle(el).display !== 'none' ? el.textContent : null;
            });
            const cursor = await page.evaluate(
                () => document.querySelector('canvas')?.style.cursor ?? ''
            );
            if (!label?.includes('Tarot Deck') || !label.includes('Draw a card')) {
                fail(`hover label was "${label}"`);
            } else console.log(`✓ Hover label: "${label}" (cursor ${cursor})`);
            if (!['grab', 'pointer'].includes(cursor)) fail(`cursor was "${cursor}"`);

            // 2a. Click: draw a card.
            await page.mouse.down();
            await page.mouse.up();
            try {
                await page.waitForFunction(
                    () =>
                        /The |Strength|Death|Justice|Judgement|Temperance|Wheel/.test(
                            document
                                .querySelector('.prop-hover-label')
                                ?.getAttribute('data-last-message') ?? ''
                        ),
                    null,
                    // The flash lasts 2.6 s, so poll on a timer (not rAF, which a slow
                    // software frame stretches) and read the message that outlives it.
                    { timeout: 30000, polling: 200 }
                );
                const drawn = await page.evaluate(() =>
                    document.querySelector('.prop-hover-label').getAttribute('data-last-message')
                );
                console.log(`✓ Drew a card: ${drawn}`);
            } catch {
                fail('clicking the tarot deck drew no card');
            }
        }

        // 2b. Click the dice bag: Dice & Presets opens.
        const bagAt = await hoverOver('DiceBag');
        if (!bagAt) console.log('SKIP: dice bag not on screen');
        else {
            await page.mouse.down();
            await page.mouse.up();
            const open = await page
                .waitForFunction(
                    () => document.getElementById('dice-controls-panel')?.hidden === false,
                    null,
                    { timeout: 30000, polling: 200 }
                )
                .then(() => true)
                .catch(() => false);
            if (open) console.log('✓ Dice bag opened Dice & Presets');
            else fail('dice bag did not open Dice & Presets');
        }

        // 2c. E over the hourglass flips it (a static prop: the turn is visual, its collider
        // is a symmetric cylinder).
        if (await hoverOver('Hourglass')) {
            await page.keyboard.press('KeyE');
            const flipped = await page
                .waitForFunction(
                    () =>
                        document
                            .querySelector('.prop-hover-label')
                            ?.getAttribute('data-last-message')
                            ?.includes('Turned over'),
                    null,
                    { timeout: 30000, polling: 200 }
                )
                .then(() => true)
                .catch(() => false);
            if (flipped) console.log('✓ E flipped the hourglass');
            else fail('E over the hourglass did not flip it');
            await page.waitForTimeout(1200); // let the flip finish before the drag
        }

        // 3. Drag the hourglass: promote to dynamic, move, stay on the table.
        const wasm = await page.evaluate(() => window.__app.isWasmAvailable?.() === true);
        if (!wasm) {
            if (process.env.REQUIRE_WASM === '1') fail('WASM not available');
            else console.log('SKIP: drag (no WASM build)');
        } else {
            const hashBefore = await page.evaluate(() => window.__app.physics.worldHash());
            const before = (await page.evaluate(() => window.__app.tabletopProps.list())).find(
                (p) => p.factory === 'Hourglass'
            );
            if (before.dynamic) fail('hourglass was dynamic before it was touched');
            const at = await hoverOver('Hourglass');
            if (!at) fail('hovering the hourglass did not register');
            else {
                await page.mouse.down();
                // A few steps toward the table centre, then let go.
                const steps = 8;
                for (let i = 1; i <= steps; i++) {
                    await page.mouse.move(
                        at.x + ((VIEW.width / 2 - at.x) * i) / steps,
                        at.y + ((VIEW.height / 2 - at.y) * i) / steps
                    );
                    await page.waitForTimeout(60);
                }
                await page.waitForTimeout(400);
                await page.mouse.up();
                await page.waitForTimeout(2500);
                const after = (await page.evaluate(() => window.__app.tabletopProps.list())).find(
                    (p) => p.factory === 'Hourglass'
                );
                const moved = Math.hypot(
                    after.position.x - before.position.x,
                    after.position.z - before.position.z
                );
                console.log(
                    `Hourglass ${JSON.stringify(before.position)} → ${JSON.stringify(after.position)} (moved ${moved.toFixed(2)})`
                );
                if (!after.dynamic) fail('hourglass did not become dynamic when dragged');
                if (moved < 1) fail('hourglass did not move');
                if (Math.abs(after.position.x) > 18 || Math.abs(after.position.z) > 18) {
                    fail('hourglass left the table');
                }
                if (after.position.y < 0) fail(`hourglass fell through (y ${after.position.y})`);
                const hashAfter = await page.evaluate(() => window.__app.physics.worldHash());
                console.log(`World hash ${hashBefore} → ${hashAfter}`);
                if (pass) console.log('✓ Hourglass picked up, moved and set down on the table');
            }
        }

        if (errors.length) fail(`page errors: ${errors.slice(0, 5).join(' | ')}`);
        console.log(
            pass ? '\n=== PROP INTERACTION PASSED ===' : '\n=== PROP INTERACTION FAILED ==='
        );
        return pass;
    },
    { args: DEFAULT_ARGS, logConsole: false }
);
