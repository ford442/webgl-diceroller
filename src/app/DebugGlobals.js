/**
 * Stable `window.__app` / `app.*` automation surface consumed by Playwright
 * smoke tests and manual debugging. Installed once, near the end of init(),
 * after the roll session and table layout are ready.
 */

import {
    isWasmAvailable,
    getWasmEngine,
    getWorldHash,
    isPhysicsBehind,
    getWorldRecorder,
    readSleepDiagnostics,
} from '../wasm/PhysicsBridge.js';
import { decodeSleepDiagnostics, summarizeSleepDiagnostics } from 'dice-core/wasm/sleepDiagnostics';
import { spawnedDice, setForceNoSettle } from '../dice.js';
import { AppEvent } from '../core/AppEvents.js';
import { loadPropRuntime } from '../interaction.js';

/**
 * @param {import('../types/app').AppContext} app
 * @param {object} deps
 */
export function installDebugGlobals(app, deps) {
    const {
        appEvents,
        rollWiring,
        getLayoutManager,
        getShadowController,
        rollStats,
        getFairnessMonitor,
        getRollHistoryPanel,
        readAllDiceValues,
        areDiceSettled,
        getDiceValueDebugSnapshot,
        getActiveDiceSet,
        setDieAppearance,
        buildDicePresencePayload,
        applyDicePresencePayload,
        refreshDiceAppearance,
        multiplayerRef,
        getRollTheatre,
    } = deps;

    app.dice.replayRoll = (seed) => rollWiring.beginRoll(seed);
    app.dice.readAllDiceValues = readAllDiceValues;
    app.dice.areDiceSettled = areDiceSettled;
    app.dice.getDiceValueDebugSnapshot = getDiceValueDebugSnapshot;
    app.dice.rollNotation = (expression, seed = null, options = {}) =>
        rollWiring.rollSessionRef.current?.roll(expression, seed, options);
    // Top-level aliases documented for Playwright.
    app.replayRoll = app.dice.replayRoll;
    app.readAllDiceValues = readAllDiceValues;
    app.areDiceSettled = areDiceSettled;
    app.isWasmAvailable = isWasmAvailable;
    app.getWasmEngine = getWasmEngine;
    // "Why is it awake?" — what every settle-timeout harness prints before
    // failing (tests/helpers/browser.js waitForSettle).
    app.physics.getSleepDiagnostics = async () => {
        const engine = isWasmAvailable() ? getWasmEngine() : null;
        const bodies = decodeSleepDiagnostics(await readSleepDiagnostics());
        return {
            dieLog: getWorldRecorder()?.dieLog().slice(-20) ?? [],
            engineDieCount: engine?.getDieCount() ?? 0,
            spawnedDice: spawnedDice.length,
            settled: areDiceSettled(),
            bodies,
            summary: summarizeSleepDiagnostics(bodies),
        };
    };
    app.forceShadowRefresh = () => getShadowController()?.forceRefresh('debug');
    app.resetFairnessMonitor = () => {
        rollStats?.reset();
        getFairnessMonitor()?.render();
        getRollHistoryPanel()?.refresh();
    };
    app.rerollTableLayout = (overrides) => {
        const p = getLayoutManager()?.rerollLayout(overrides);
        return Promise.resolve(p).then((result) => {
            if (result) appEvents.emit(AppEvent.LAYOUT_REROLLED, result);
            return result;
        });
    };
    app.getTableLayoutConfig = () => getLayoutManager()?.getConfig();
    app.getLastRollShareUrl = () => rollWiring.getLastRollShareUrl();
    // idle → rolling → settled | timedOut, with counters (RollWiring).
    app.getRollState = () => rollWiring.getRollState();
    app.physics.forceNoSettle = (value = true) => setForceNoSettle(value);
    // ?test only: the collider world the page built (tests/fixtures/tavern-world.json)
    // and the recent die add/remove log for "engine has 0 dice" failures.
    app.physics.exportWorld = () => getWorldRecorder()?.exportWorld() ?? null;
    // Hash of that world (hashWorld): equal across clients that rebuilt the same
    // table, which is what a share link's `w=` and a room join compare.
    app.physics.worldHash = () => getWorldHash();
    // ?no-worker: the main-thread clock could not pay the last frame's ticks
    // within its budget (SimClock.catchUp); the settle watch waits it out.
    app.physics.behind = () => isPhysicsBehind();
    app.physics.getDieLog = () => getWorldRecorder()?.dieLog() ?? [];
    app.getActiveDiceSet = getActiveDiceSet;
    // Documented for Playwright: patch one die's descriptor entry and the table
    // re-dresses without reloading an asset.
    app.setDieAppearance = (dieKey, patch) => {
        const entry = setDieAppearance(dieKey, patch);
        multiplayerRef.current?.broadcastPresence?.();
        return entry;
    };
    app.getDicePresencePayload = () => buildDicePresencePayload();
    app.applyDicePresencePayload = applyDicePresencePayload;
    app.refreshDiceAppearance = () => {
        refreshDiceAppearance();
        multiplayerRef.current?.broadcastPresence?.();
    };
    app.REPLAY_VERSION = rollWiring.REPLAY_VERSION;

    // Tabletop prop interaction: what each prop offers, where it is, a screen point to aim a
    // Playwright mouse at. Async: it lives in the propRuntime chunk (loaded on idle).
    const propsHook = async (name, ...args) =>
        (await loadPropRuntime()).debugHook(app)[name](...args);
    app.tabletopProps = {
        list: () => propsHook('list'),
        hovered: () => propsHook('hovered'),
        screenPoint: (factory) => propsHook('screenPoint', factory),
        probe: (normX, normY) => app.interaction?.updateHover?.(normX, normY) ?? null,
    };

    const theatre = getRollTheatre?.() ?? null;
    if (theatre) {
        app.theatre = {
            getState: () => theatre.getState(),
            // Plain arrays: a Playwright script compares two seeks with deepEqual.
            seek: async (tick) => {
                const frame = await theatre.seek(tick);
                if (!frame) return null;
                return {
                    tick: frame.tick,
                    ids: Array.from(frame.ids),
                    transforms: Array.from(frame.transforms),
                };
            },
            play: (rate, options) => theatre.play(rate, options),
            pause: () => theatre.pause(),
            live: () => theatre.live(),
            skip: () => theatre.skip(),
        };
        app.seekRoll = app.theatre.seek;
    }
}
