/**
 * Tabletop props as things you can touch — the eager half: which props take part.
 *
 * A prop is *registered* when it spawns (`spawn.js`: tiers 2–3, plus the tarot deck).
 * Everything else — the hover cue, press-vs-drag, picking a prop up, the per-prop
 * actions and their animations — is the lazy `propRuntime` chunk, fetched while the
 * browser is idle after boot (the entry chunk stays lean).
 *
 * Nothing about a prop's physics changes until a player drags it, so the boot collider
 * world (`physics.worldHash()`, share links, the world fixture) is exactly what the
 * scene document builds. See `propRuntime.ts`.
 */
import type * as THREE from 'three';

export interface PropAction {
    /** Short verb phrase shown in the hover label ("Flip", "Draw a card"). */
    label: string;
    /**
     * Runs the action. A returned string (or a promise of one) is shown briefly under the
     * prop's name.
     */
    run: () => string | void | null | undefined | Promise<string | void | null | undefined>;
}

export interface TabletopProp {
    /** The group the factory built (`userData.sceneFactory` names it). */
    root: THREE.Object3D;
    factory: string;
    /** What the factory returned (`drawCard`, `weigh`, … for the prop's action). */
    result: any;
    /** What moves: the root, or the holder group that carries the dynamic body once promoted. */
    body: THREE.Object3D;
    /** Cached "may be picked up" (null until the runtime first asks). */
    grabbable: boolean | null;
    /** Spawn-side cleanup when the prop is picked up (leaves culling). */
    onPromote?: () => void;
    /** Set by the runtime when it promotes the prop: removes the holder and dynamic body. */
    release?: () => void;
}

/** A held prop's centre stays over the table, inside its tall physics walls. */
export const PROP_TABLE_HALF = 16.5;

const props: TabletopProp[] = [];
const byRoot = new Map<THREE.Object3D, TabletopProp>();

export function registerTabletopProp(
    root: THREE.Object3D | null | undefined,
    factory: string,
    options: { result?: unknown; onPromote?: () => void } = {}
): TabletopProp | null {
    if (!root?.isObject3D) return null;
    const existing = byRoot.get(root);
    if (existing) return existing;
    const prop: TabletopProp = {
        root,
        factory,
        result: options.result ?? null,
        body: root,
        grabbable: null,
        onPromote: options.onPromote,
    };
    props.push(prop);
    byRoot.set(root, prop);
    root.userData.tabletopProp = prop;
    return prop;
}

/** Forget a prop (layout re-roll). A promoted prop's holder and dynamic body go with it. */
export function unregisterTabletopProp(root: THREE.Object3D | null | undefined): void {
    const prop = root && byRoot.get(root);
    if (!prop) return;
    byRoot.delete(prop.root);
    props.splice(props.indexOf(prop), 1);
    prop.release?.();
}

export function getTabletopProps(): readonly TabletopProp[] {
    return props;
}

/** The registered prop an object belongs to (walks up to its root or holder). */
export function findTabletopProp(object: THREE.Object3D | null | undefined): TabletopProp | null {
    for (let o = object; o; o = o.parent) {
        const p = o.userData?.tabletopProp as TabletopProp | undefined;
        if (p && byRoot.get(p.root) === p) return p;
    }
    return null;
}

/**
 * Give a prop root a secondary action of its own (shown as "Click / E: <label>"),
 * overriding the runtime's table of actions by factory name.
 */
export function setPropAction(root: THREE.Object3D | null | undefined, action: PropAction) {
    if (root) root.userData.propAction = action;
}
