import { unregisterInteractiveObject } from '../../interaction.js';
import { disposePropSpawn } from '../PropLifecycle.js';
import { mergePropRecord } from '../../core/StaticPropMerger.js';
import { getPropFactory } from './factories.js';
import { resolveEntryPosition } from './entryHelpers.js';
import {
    SHADOW_DISABLED_PROP_NAMES,
    resolveRootObject,
    applyShadowPolicyToResult,
    applyFarShadowLOD,
} from './shadowPolicy.js';
import { INTERACTIVE_NAMES } from './propIndex.js';
import { selectDecorPoolEntries } from './randomPool.js';
import { registerDynamicProp, unregisterDynamicProp } from '../DynamicPropState.js';
import { withPropScope } from '../propRng.js';
import { getBootTrace } from '../../core/BootTrace.js';
import { registerTabletopProp, unregisterTabletopProp } from '../../interaction/PropInteraction.js';

/** Tier-0/1 props that nonetheless sit on the table and take part in prop interaction. */
const TABLETOP_EXTRA = new Set(['TarotDeck', 'Horseshoe']);

// Test/debug hook: `?forceProps=Flute,PlayingCards` guarantees those randomPool
// props spawn regardless of seed, so e2e tests can target their interactions
// deterministically. Has no effect on normal play.
function getForcedProps() {
    try {
        const raw = new URLSearchParams(window.location.search).get('forceProps');
        return raw
            ? new Set(
                  raw
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean)
              )
            : null;
    } catch {
        return null;
    }
}

/** @param {{seed?: number, theme?: string}} [options] */
export async function spawnTierWithRandomPool(entries, maxRandom, context, options = {}) {
    const { seed, theme } = options;
    const always = entries.filter((entry) => !entry.randomPool);
    const selected = selectDecorPoolEntries(entries, maxRandom, {
        seed: seed ?? context.layoutConfig?.seed,
        theme: theme ?? context.layoutConfig?.theme,
    });

    const forced = getForcedProps();
    if (forced) {
        const isSelected = (entry) => selected.includes(entry);
        for (const entry of entries) {
            if (!entry.randomPool) continue;
            const name = entry.factoryName || entry.name;
            if ((forced.has(name) || forced.has(entry.name)) && !isSelected(entry)) {
                selected.push(entry);
            }
        }
    }

    const records = [];

    // A prop's RNG stream is keyed by its index in the *full* tier list, not by
    // where the seeded draw happened to put it, so which other props were drawn
    // never changes what this one looks like or where its colliders sit.
    const slotOf = (entry) => Math.max(0, entries.indexOf(entry));

    // `context.spawnBudget` (set by LoadingTiers) hands the thread back to a frame
    // between props once the frame's slice is spent; absent, props run back to back.
    for (const entry of always) {
        await spawnProp(entry, context, { slot: slotOf(entry) });
        await context.spawnBudget?.checkpoint();
    }

    for (const entry of selected) {
        const record = await spawnProp(entry, context, { slot: slotOf(entry) });
        records.push(record);
        await context.spawnBudget?.checkpoint();
    }

    return records;
}

/**
 * @param {object} entry tier entry (`factoryEntry`)
 * @param {object} context spawn context (scene, physicsWorld, layoutConfig, …)
 * @param {{ slot?: number }} [options] `slot`: the entry's index in its tier list
 */
export function spawnProp(entry, context, options = {}) {
    // One boot-trace span per prop (wall time: includes anything the factory awaits).
    return getBootTrace().spanAsync(
        entry.name || entry.factoryName || 'prop',
        'prop',
        () => spawnPropUntraced(entry, context, options),
        { slot: options.slot ?? entry.slot ?? 0 }
    );
}

async function spawnPropUntraced(entry, context, options) {
    const factoryName = entry.factoryName || entry.name;
    let result;
    let updateHandle = null;
    const previousRegisterUpdate = context.registerUpdate;

    context.registerUpdate = (name, update, priority = 0) => {
        if (!update) return null;
        updateHandle = previousRegisterUpdate(name, update, priority);
        return updateHandle;
    };

    // The factory runs under a prop scope: its RNG stream is keyed to the
    // table's layout seed and this entry's name + slot, and its group takes the
    // factory name. Only the synchronous part of the call sees the scope, which
    // is where every factory claims its stream (see propRng.js).
    const scope = {
        layoutSeed: context.layoutConfig?.seed ?? 0,
        key: entry.name,
        name: factoryName,
        slot: options.slot ?? entry.slot ?? 0,
    };

    if (entry.call) {
        result = await withPropScope(scope, () => entry.call(context));
    } else if (entry.position) {
        result = await withPropScope(scope, () =>
            getPropFactory(factoryName)(
                context.scene,
                context.physicsWorld,
                resolveEntryPosition(entry),
                entry.rotation ?? 0,
                entry.scale !== undefined ? { scale: entry.scale } : undefined
            )
        );
    } else {
        result = await withPropScope(scope, () =>
            getPropFactory(factoryName)(context.scene, context.physicsWorld)
        );
    }

    if (entry.afterCreate) {
        entry.afterCreate(result, context);
    }

    context.registerUpdate = previousRegisterUpdate;

    if (entry.shadow === 'off' || SHADOW_DISABLED_PROP_NAMES.has(factoryName)) {
        applyShadowPolicyToResult(result, false);
    } else if (entry.shadow !== 'on') {
        applyFarShadowLOD(result);
    }

    const root = resolveRootObject(result);
    // Which scene-document factory built this root. Read by anything that has
    // to recognise a prop without matching mesh names (XR AR keeps `Table`).
    if (root) root.userData.sceneFactory = factoryName;
    if (root && context.cullingSystem && entry.cull !== false) {
        context.cullingSystem.register(root, { important: entry.important === true });
    }

    // A prop's collider spec (`dynamic: true`) stamps `userData.isDynamicProp` on
    // its root via StaticColliderBridge — that is the single source of truth for
    // "is this dynamic", so no per-entry flag needs to be kept in sync with it.
    const isDynamicProp = root?.userData?.isDynamicProp === true;

    const canStaticMerge =
        entry.staticMerge !== false &&
        !updateHandle &&
        !isDynamicProp &&
        !INTERACTIVE_NAMES.has(factoryName);
    let mergeStats = null;
    if (canStaticMerge) {
        mergeStats = mergePropRecord({ result, updateHandle });
        if (mergeStats.merged && context.cullingSystem && root) {
            context.cullingSystem.refreshSphere(root);
        }
    }

    if (isDynamicProp && root) registerDynamicProp(root);

    // Tabletop props get the hover cue, pick-up and their action (PropInteraction).
    if (
        root &&
        (entry.tier === 'tier2' || entry.tier === 'tier3' || TABLETOP_EXTRA.has(factoryName))
    ) {
        registerTabletopProp(root, factoryName, {
            result,
            // A moved prop no longer matches the bounds culling measured at spawn.
            onPromote: () => context.cullingSystem?.unregister(root),
        });
    }

    const disposers = typeof result?.dispose === 'function' ? [result.dispose] : undefined;
    return { entry, result, updateHandle, disposers, mergeStats };
}

export function despawnProp(record, context) {
    const root = resolveRootObject(record?.result);
    if (root) {
        context.cullingSystem?.unregister(root);
        // Drop any raycast interaction registered against this prop's root so a
        // re-rolled layout doesn't leave stale clickable entries behind.
        unregisterInteractiveObject(root);
        unregisterDynamicProp(root);
        unregisterTabletopProp(root);
    }
    disposePropSpawn(record);
}
