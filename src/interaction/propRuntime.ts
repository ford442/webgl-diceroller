/**
 * Tabletop prop interaction — the lazy half (`PropInteraction.ts` is the registry).
 *
 *  - **Hover:** a soft ring under the prop and a label with its name and what it does.
 *  - **Press:** released in place it is a click (the prop's action); moved past a few
 *    pixels it picks the prop up. `E` runs the held, else hovered, prop's action.
 *  - **Pick up:** a static prop is *promoted* the first time it is dragged: wrapped in a
 *    holder group centred on its bounds, given one dynamic box (its local bounds), and its
 *    static colliders removed. From then on it is a dynamic prop like the mug, synced by
 *    `DynamicPropSync`, and the grab is the same tactile, table-bounded one dice use.
 *    Until a player does that the collider world is untouched, so world hashes, share
 *    links and the world fixture are the scene document's.
 *  - **Actions:** `PROP_ACTIONS` by factory name, a prop's own `userData.propAction`, or
 *    the click handler it registered with `registerInteractiveObject` (bell, gong, …).
 */
import * as THREE from 'three';
import { TABLE_SURFACE_Y } from '../core/SceneMetrics.js';
import {
    createDynamicCollider,
    destroyWasmDynamicCollider,
    destroyWasmStaticCollider,
} from '../core/StaticColliderBridge.js';
import { isWasmAvailable } from '../wasm/PhysicsBridge.js';
import { registerDynamicProp, unregisterDynamicProp } from '../environment/DynamicPropState.js';
import {
    setPropWasmKinematic,
    drivePropWasmTransform,
    applyWasmImpulseForProp,
} from '../environment/DynamicPropSync.js';
import { playPropImpact } from '../audio/DiceCollisionAudio.js';
import { openPanel } from '../ui/panelPrefs.js';
import { spawnedDice } from '../dice/DiceState.js';
import {
    PROP_TABLE_HALF,
    findTabletopProp,
    getTabletopProps,
    type PropAction,
    type TabletopProp,
} from './PropInteraction.js';

/**
 * Props that are part of the table's machinery (their controllers assume a fixed pose) or
 * an aggregate of many meshes. They keep their click actions but are never picked up.
 */
const NEVER_GRABBABLE = new Set([
    'Table',
    'Clutter',
    'DiceTower',
    'DiceTray',
    'DiceJail',
    'DiceCup',
    'DMScreen',
    'Shield',
    'BountyPoster',
    'AleKeg',
    'Cauldron',
]);

const MAX_GRAB_FOOTPRINT = 8;
const MAX_GRAB_HEIGHT = 6;

/** "LeatherJournal" → "Leather Journal", "DMScreen" → "DM Screen". */
export function humanizeFactoryName(name: string): string {
    return name
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .trim();
}

const _box = new THREE.Box3();
const _boundsHit = new THREE.Vector3();
/** Padding added around a prop's bounds for the fallback pick (scene units). */
const BOUNDS_PICK_PAD = 0.15;
const BOUNDS_PICK_MAX_FOOTPRINT = 3;

/**
 * Nearest registered prop whose world bounds (padded) the ray crosses. The forgiving pick
 * used when no mesh was hit, so thin props can still be hovered and grabbed.
 */
export function raycastPropBounds(
    ray: THREE.Ray
): { prop: TabletopProp; point: THREE.Vector3; distance: number } | null {
    let best: { prop: TabletopProp; point: THREE.Vector3; distance: number } | null = null;
    for (const prop of getTabletopProps()) {
        if (prop.body.visible === false) continue;
        _box.setFromObject(prop.body);
        if (_box.isEmpty()) continue;
        // Only small props: a big one is easy to hit, and its box would swallow felt clicks.
        _box.getSize(_size);
        if (Math.max(_size.x, _size.z) > BOUNDS_PICK_MAX_FOOTPRINT) continue;
        _box.expandByScalar(BOUNDS_PICK_PAD);
        if (!ray.intersectBox(_box, _boundsHit)) continue;
        const distance = _boundsHit.distanceTo(ray.origin);
        if (!best || distance < best.distance) {
            best = { prop, point: _boundsHit.clone(), distance };
        }
    }
    return best;
}
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();

/** True when the prop may be picked up: it sits on the table, is small enough, and physics is up. */
export function isPropGrabbable(prop: TabletopProp): boolean {
    if (prop.body.userData.isDynamicProp) return true;
    if (prop.grabbable != null) return prop.grabbable && isWasmAvailable();
    let ok = !NEVER_GRABBABLE.has(prop.factory);
    if (ok) {
        prop.root.updateWorldMatrix(true, true);
        _box.setFromObject(prop.root);
        if (_box.isEmpty()) ok = false;
        else {
            _box.getSize(_size);
            _box.getCenter(_center);
            ok =
                Math.abs(_center.x) <= PROP_TABLE_HALF + 1 &&
                Math.abs(_center.z) <= PROP_TABLE_HALF + 1 &&
                _box.min.y >= TABLE_SURFACE_Y - 0.75 &&
                _box.min.y <= TABLE_SURFACE_Y + 2.5 &&
                Math.max(_size.x, _size.z) <= MAX_GRAB_FOOTPRINT &&
                _size.y <= MAX_GRAB_HEIGHT;
        }
    }
    prop.grabbable = ok;
    return ok && isWasmAvailable();
}

const _inv = new THREE.Matrix4();
const _rel = new THREE.Matrix4();
const _meshBox = new THREE.Box3();
const _worldScale = new THREE.Vector3();
const _worldQuat = new THREE.Quaternion();

/** Local-space bounding box of a root's visible meshes (in the root's own units). */
function localBounds(root: THREE.Object3D, out: THREE.Box3): THREE.Box3 {
    out.makeEmpty();
    root.updateWorldMatrix(true, true);
    _inv.copy(root.matrixWorld).invert();
    root.traverse((o: any) => {
        if (!o.isMesh || !o.geometry || o.visible === false) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        if (!o.geometry.boundingBox) return;
        _rel.multiplyMatrices(_inv, o.matrixWorld);
        _meshBox.copy(o.geometry.boundingBox).applyMatrix4(_rel);
        out.union(_meshBox);
    });
    return out;
}

/**
 * Make a static prop movable: wrap it in a holder group centred on its bounds,
 * give the holder one dynamic box, then drop the prop's static colliders.
 * Returns the object to grab (the holder), or null when it cannot move.
 */
export function promotePropToDynamic(prop: TabletopProp): THREE.Object3D | null {
    if (prop.body.userData.isDynamicProp) return prop.body;
    if (!isPropGrabbable(prop)) return null;
    const root = prop.root;
    const parent = root.parent;
    if (!parent) return null;
    cancelPropTweens(prop);

    const box = localBounds(root, new THREE.Box3());
    if (box.isEmpty()) return null;
    const centerLocal = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    root.getWorldScale(_worldScale);
    root.getWorldQuaternion(_worldQuat);

    const holder = new THREE.Group();
    holder.name = `${root.name || prop.factory}-held`;
    holder.position.copy(centerLocal.clone().applyMatrix4(root.matrixWorld));
    holder.quaternion.copy(_worldQuat);
    parent.add(holder);
    holder.updateMatrixWorld(true);
    holder.attach(root);

    const half: [number, number, number] = [
        Math.max((size.x * _worldScale.x) / 2, 0.06),
        Math.max((size.y * _worldScale.y) / 2, 0.06),
        Math.max((size.z * _worldScale.z) / 2, 0.06),
    ];
    // Light enough to toss, heavy enough that a die does not bat it off the table.
    const volume = 8 * half[0] * half[1] * half[2];
    const mass = Math.min(3, Math.max(0.25, volume * 0.35));
    const created = createDynamicCollider(null, holder, {
        type: 'box',
        halfExtents: half,
        mass,
        dynamic: true,
    } as any);
    if (!created) {
        // Engine full or unavailable: put the prop back exactly as it was.
        parent.attach(root);
        parent.remove(holder);
        prop.grabbable = false;
        return null;
    }

    for (const id of (root.userData.wasmStaticIds as number[] | undefined) ?? []) {
        destroyWasmStaticCollider(id);
    }
    root.userData.wasmStaticIds = [];
    holder.userData.dynamicMass = mass;
    holder.userData.sceneFactory = prop.factory;
    holder.userData.tabletopProp = prop;
    prop.body = holder;
    registerDynamicProp(holder);
    prop.onPromote?.();
    // A layout re-roll (unregisterTabletopProp) takes the holder and its body away too.
    prop.release = () => {
        cancelPropTweens(prop);
        for (const id of (holder.userData.wasmDynamicIds as number[] | undefined) ?? []) {
            destroyWasmDynamicCollider(id);
        }
        holder.userData.wasmDynamicIds = [];
        unregisterDynamicProp(holder);
        holder.parent?.remove(holder);
        if (hovered === prop) hidePropHover();
    };
    return holder;
}

// --- Hover cue --------------------------------------------------------------

let ring: THREE.Mesh | null = null;
let ringMaterial: THREE.MeshBasicMaterial | null = null;
let labelEl: HTMLDivElement | null = null;
let hovered: TabletopProp | null = null;
let messageUntil = 0;
let pulseClock = 0;
const RING_OPACITY = 0.55;

/** Adds the (hidden) hover ring to the scene. Call once at interaction init. */
export function initPropHoverCue(scene: THREE.Object3D): void {
    if (!ring) {
        ringMaterial = new THREE.MeshBasicMaterial({
            color: 0xffd27a,
            transparent: true,
            opacity: RING_OPACITY,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
        });
        ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), ringMaterial);
        ring.rotation.x = -Math.PI / 2;
        ring.name = 'propHoverRing';
        ring.renderOrder = 10;
        ring.frustumCulled = false;
        ring.visible = false;
        ring.raycast = () => {};
    }
    if (ring.parent !== scene) scene.add(ring);
}

function ensureLabel(): HTMLDivElement | null {
    if (labelEl || typeof document === 'undefined') return labelEl;
    labelEl = document.createElement('div');
    labelEl.className = 'prop-hover-label';
    labelEl.setAttribute('aria-hidden', 'true');
    Object.assign(labelEl.style, {
        position: 'fixed',
        left: '0px',
        top: '0px',
        transform: 'translate(14px, 14px)',
        pointerEvents: 'none',
        zIndex: '1050',
        padding: '4px 8px',
        borderRadius: '6px',
        background: 'rgba(24, 16, 10, 0.82)',
        border: '1px solid rgba(255, 210, 122, 0.45)',
        color: '#f3e3c3',
        font: '12px/1.35 system-ui, sans-serif',
        whiteSpace: 'nowrap',
        display: 'none',
    } satisfies Partial<CSSStyleDeclaration>);
    const name = document.createElement('div');
    name.className = 'prop-hover-label__name';
    name.style.fontWeight = '600';
    const hint = document.createElement('div');
    hint.className = 'prop-hover-label__hint';
    hint.style.opacity = '0.8';
    const message = document.createElement('div');
    message.className = 'prop-hover-label__message';
    message.style.color = '#ffd27a';
    labelEl.append(name, hint, message);
    document.body.appendChild(labelEl);
    return labelEl;
}

/** The hint line for a prop: what dragging and clicking do. */
export function propHintText(grabbable: boolean, action: PropAction | null): string {
    const parts: string[] = [];
    if (grabbable) parts.push('Drag to move');
    if (action) parts.push(`Click / E: ${action.label}`);
    return parts.join(' · ') || 'Decoration';
}

function placeRing(prop: TabletopProp) {
    if (!ring) return;
    prop.body.updateWorldMatrix(true, true);
    _box.setFromObject(prop.body);
    if (_box.isEmpty()) {
        ring.visible = false;
        return;
    }
    _box.getSize(_size);
    _box.getCenter(_center);
    const radius = Math.max(_size.x, _size.z) * 0.6 + 0.25;
    ring.position.set(_center.x, Math.max(TABLE_SURFACE_Y, _box.min.y) + 0.03, _center.z);
    ring.scale.setScalar(radius);
    ring.visible = true;
}

/** Show the cue for `prop` near the cursor (client px). */
export function showPropHover(
    prop: TabletopProp,
    action: PropAction | null,
    clientX: number | null,
    clientY: number | null
): void {
    hovered = prop;
    placeRing(prop);
    const el = ensureLabel();
    if (!el) return;
    const [nameEl, hintEl, messageEl] = el.children as unknown as HTMLElement[];
    nameEl.textContent = humanizeFactoryName(prop.factory);
    hintEl.textContent = propHintText(isPropGrabbable(prop), action);
    if (performance.now() > messageUntil) messageEl.textContent = '';
    el.style.display = 'block';
    if (clientX != null && clientY != null) {
        el.style.left = `${clientX}px`;
        el.style.top = `${clientY}px`;
        // Keep it on screen: near the right / bottom edge it goes to the cursor's other side.
        const flipX = clientX + el.offsetWidth + 24 > window.innerWidth;
        const flipY = clientY + el.offsetHeight + 24 > window.innerHeight;
        el.style.transform = `translate(${flipX ? 'calc(-100% - 14px)' : '14px'}, ${
            flipY ? 'calc(-100% - 14px)' : '14px'
        })`;
    }
}

export function hidePropHover(): void {
    hovered = null;
    if (ring) ring.visible = false;
    if (labelEl && performance.now() > messageUntil) labelEl.style.display = 'none';
}

export function getHoveredTabletopProp(): TabletopProp | null {
    return hovered;
}

/** A short line under the prop name (a drawn card, the scale's reading). */
export function flashPropMessage(prop: TabletopProp, text: string, ms = 2600): void {
    const el = ensureLabel();
    if (!el) return;
    const [nameEl, , messageEl] = el.children as unknown as HTMLElement[];
    nameEl.textContent = humanizeFactoryName(prop.factory);
    messageEl.textContent = text;
    // Outlives the flash, so a slow (software-rendered) frame cannot hide it from a test.
    el.dataset.lastMessage = text;
    messageUntil = performance.now() + ms;
    el.style.display = 'block';
}

/** Keeps the ring under a held / tumbling prop and pulses it. */
export function updatePropHoverCue(deltaTime: number, held: THREE.Object3D | null): void {
    pulseClock += deltaTime;
    if (ringMaterial)
        ringMaterial.opacity = RING_OPACITY * (0.75 + 0.25 * Math.sin(pulseClock * 5));
    if (held) {
        const prop = findTabletopProp(held);
        if (prop) placeRing(prop);
    } else if (hovered) {
        placeRing(hovered);
    }
    if (labelEl && !hovered && performance.now() > messageUntil && !held) {
        labelEl.style.display = 'none';
    }
}

// --- Action animations -------------------------------------------------------

interface PropTween {
    prop: TabletopProp;
    target: THREE.Object3D;
    dynamic: boolean;
    t: number;
    duration: number;
    basePos: THREE.Vector3;
    baseQuat: THREE.Quaternion;
    /** Fills `pos` / `quat` (pre-set to the base pose) for progress `k` in [0, 1]. */
    pose: (k: number, pos: THREE.Vector3, quat: THREE.Quaternion) => void;
    /** Keep the end pose (a flip) instead of snapping back to the base (a wobble). */
    keepEnd: boolean;
}

const tweens: PropTween[] = [];
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();

export function cancelPropTweens(prop: TabletopProp): void {
    for (let i = tweens.length - 1; i >= 0; i--) {
        if (tweens[i].prop !== prop) continue;
        finishTween(tweens[i], false);
        tweens.splice(i, 1);
    }
}

function finishTween(tw: PropTween, reachedEnd: boolean) {
    _pos.copy(tw.basePos);
    _quat.copy(tw.baseQuat);
    if (tw.keepEnd && reachedEnd) tw.pose(1, _pos, _quat);
    applyPose(tw, _pos, _quat);
    if (tw.dynamic) setPropWasmKinematic(tw.target, false);
}

function applyPose(tw: PropTween, pos: THREE.Vector3, quat: THREE.Quaternion) {
    if (tw.dynamic) {
        drivePropWasmTransform(tw.target, pos, quat);
    }
    tw.target.position.copy(pos);
    tw.target.quaternion.copy(quat);
}

/**
 * Animate a prop's pose for `duration` seconds. A dynamic prop is driven
 * kinematically for the length of the tween; a static one moves only visually
 * (its collider stays where it was — used for moves that end where they began
 * or in a pose the collider already matches).
 */
export function tweenProp(
    prop: TabletopProp,
    duration: number,
    pose: PropTween['pose'],
    { keepEnd = false } = {}
): boolean {
    if (tweens.some((tw) => tw.prop === prop)) return false;
    const target = prop.body;
    const dynamic = target.userData.isDynamicProp === true;
    if (dynamic) setPropWasmKinematic(target, true);
    tweens.push({
        prop,
        target,
        dynamic,
        t: 0,
        duration,
        basePos: target.position.clone(),
        baseQuat: target.quaternion.clone(),
        pose,
        keepEnd,
    });
    return true;
}

export function updatePropTweens(deltaTime: number): void {
    for (let i = tweens.length - 1; i >= 0; i--) {
        const tw = tweens[i];
        tw.t += deltaTime;
        if (tw.t >= tw.duration) {
            finishTween(tw, true);
            tweens.splice(i, 1);
            continue;
        }
        _pos.copy(tw.basePos);
        _quat.copy(tw.baseQuat);
        tw.pose(tw.t / tw.duration, _pos, _quat);
        applyPose(tw, _pos, _quat);
    }
}

const _axis = new THREE.Vector3();
const _delta = new THREE.Quaternion();

/** A little rock about the prop's local Z (a clink, a nudge). */
export function wobbleProp(prop: TabletopProp, amplitude = 0.18, duration = 0.6): boolean {
    if (prop.body.userData.isDynamicProp && !tweens.some((tw) => tw.prop === prop)) {
        // A loose prop gets a real hop: it may land differently, which is the point.
        const mass = (prop.body.userData.dynamicMass as number | undefined) ?? 0.5;
        applyWasmImpulseForProp(
            prop.body,
            { x: 0, y: mass * 3.2, z: 0 },
            { x: mass * 0.4, y: 0, z: mass * 0.4 }
        );
        return true;
    }
    return tweenProp(prop, duration, (k, _p, quat) => {
        const angle = Math.sin(k * Math.PI * 4) * amplitude * (1 - k);
        quat.multiply(_delta.setFromAxisAngle(_axis.set(0, 0, 1), angle));
    });
}

/** Lift, turn end over end about local X, set down. Ends upside down. */
export function flipProp(prop: TabletopProp, duration = 0.7, lift = 1.2): boolean {
    return tweenProp(
        prop,
        duration,
        (k, pos, quat) => {
            const e = k * k * (3 - 2 * k);
            pos.y += Math.sin(k * Math.PI) * lift;
            quat.multiply(_delta.setFromAxisAngle(_axis.set(1, 0, 0), e * Math.PI));
        },
        { keepEnd: true }
    );
}

// --- Actions -------------------------------------------------------------------

/** Where a prop is now (it may have been carried), for its sound. */
function soundAt(prop: TabletopProp, opts: Record<string, unknown>) {
    const p = prop.body.getWorldPosition(new THREE.Vector3());
    playPropImpact({ ...opts, position: { x: p.x, y: p.y, z: p.z } });
}

const clink: PropActionFactory = (prop) => ({
    label: 'Clink',
    run: () => {
        wobbleProp(prop, 0.12, 0.5);
        soundAt(prop, { surface: 'bell', volume: 0.32, pitch: 2.4, decay: 0.35 });
    },
});

/** Open a HUD panel from a prop: the dice bag opens the dice sets, a book the controls. */
const opensPanel =
    (label: string, panelId: string, message: string): PropActionFactory =>
    (prop) => ({
        label,
        run: () => {
            wobbleProp(prop, 0.08, 0.4);
            soundAt(prop, { surface: 'click', volume: 0.4, pitch: 0.7 });
            return openPanel(panelId) ? message : null;
        },
    });

/** Dice within `radius` of the prop, on the table plane. */
function diceNear(prop: TabletopProp, radius: number): number {
    const at = prop.body.getWorldPosition(new THREE.Vector3());
    return spawnedDice.filter((d: any) => {
        const p = d.mesh?.position;
        return p && Math.hypot(p.x - at.x, p.z - at.z) <= radius;
    }).length;
}

type PropActionFactory = (prop: TabletopProp) => PropAction | null;

/** Secondary actions by factory name (props without a click handler of their own). */
export const PROP_ACTIONS: Record<string, PropActionFactory> = {
    Hourglass: (prop) => ({
        label: 'Flip',
        run: () => {
            if (!flipProp(prop)) return null;
            soundAt(prop, { surface: 'click', volume: 0.45, pitch: 0.55 });
            return 'Turned over: one minute';
        },
    }),
    TarotDeck: (prop) =>
        prop.result?.drawCard
            ? {
                  label: 'Draw a card',
                  run: async () => {
                      soundAt(prop, { surface: 'whoosh', volume: 0.25, pitch: 1.4 });
                      return prop.result.drawCard();
                  },
              }
            : null,
    MerchantScale: (prop) => ({
        label: 'Weigh the dice',
        run: () => {
            const n = diceNear(prop, 5);
            prop.result?.weigh?.(n);
            soundAt(prop, { surface: 'bell', volume: 0.25, pitch: 1.6, decay: 0.5 });
            return n === 0
                ? 'Nothing nearby to weigh'
                : `${n} ${n === 1 ? 'die' : 'dice'} nearby: ${n * 5} weight`;
        },
    }),
    DiceBag: opensPanel('Open (dice sets)', 'dice', 'Choose your dice'),
    Rulebook: opensPanel('Read the rules', 'controls', 'Controls opened'),
    LeatherJournal: opensPanel('Open roll journal', 'history', 'Roll history opened'),
    Mug: clink,
    Tankard: clink,
    Goblet: clink,
    Chalice: clink,
    DrinkingHorn: clink,
    PocketFlask: clink,
};

/** Labels for props whose action is a click handler registered by the prop itself. */
const CLICK_ACTION_LABELS: Record<string, string> = {
    Bell: 'Ring',
    Skull: 'Glow',
    Gong: 'Strike',
    MysticOrb: 'Gaze',
    Flute: 'Play a tune',
    PlayingCards: 'Turn a card',
    Cauldron: 'Stir',
    Lantern: 'Light / snuff',
    Wand: 'Glow',
    DiceTower: 'Drop the dice',
    DiceTray: 'Lock / unlock dice',
    DiceJail: 'Hold / release dice',
    DiceCup: 'Scoop dice',
};

// --- Pointer -------------------------------------------------------------------

/** What `interaction.ts` lends the runtime. */
export interface PropPointerHost {
    raycaster: THREE.Raycaster;
    interactiveObjects: { mesh: THREE.Object3D; callback: () => void }[];
    /** Meshes of the dice a pointer may grab (hover compares distance to them). */
    grabbableDiceMeshes(): THREE.Object3D[];
    /** The object held in a grab (die or prop), or null. */
    getHeld(): THREE.Object3D | null;
    /** Begin a tactile, table-bounded grab of a dynamic prop body. */
    grab(body: THREE.Object3D, point: THREE.Vector3): void;
}

/** Normalised-screen distance a press on a prop must travel before it becomes a drag. */
const DRAG_THRESHOLD = 0.02;

interface PendingPress {
    /** The registered prop, or null for bare dynamic clutter (random clutter). */
    prop: TabletopProp | null;
    /** A dynamic body to grab, or null to promote `prop` first. */
    body: THREE.Object3D | null;
    point: THREE.Vector3;
    x: number;
    y: number;
    action: PropAction | null;
    grabbable: boolean;
}

let host: PropPointerHost | null = null;
let pending: PendingPress | null = null;
const _ndc = new THREE.Vector2();

export function initPropRuntime(scene: THREE.Object3D, pointerHost: PropPointerHost): void {
    host = pointerHost;
    initPropHoverCue(scene);
}

function isDescendant(child: THREE.Object3D, parent: THREE.Object3D): boolean {
    for (let o = child.parent; o; o = o.parent) if (o === parent) return true;
    return false;
}

const tableActions = new WeakMap<TabletopProp, PropAction | null>();

/** A prop's action: its own, the factory table's, else the click handler it registered. */
export function getPropAction(prop: TabletopProp): PropAction | null {
    const own = prop.root.userData.propAction as PropAction | undefined;
    if (own) return own;
    if (!tableActions.has(prop)) tableActions.set(prop, PROP_ACTIONS[prop.factory]?.(prop) ?? null);
    const fromTable = tableActions.get(prop);
    if (fromTable) return fromTable;
    const registered = host?.interactiveObjects.find(
        (io) => io.mesh === prop.root || isDescendant(io.mesh, prop.root)
    );
    if (!registered) return null;
    return { label: CLICK_ACTION_LABELS[prop.factory] ?? 'Use', run: registered.callback };
}

function runAction(prop: TabletopProp, action: PropAction) {
    const out = action.run();
    if (typeof out === 'string' && out) flashPropMessage(prop, out);
    else if (out && typeof (out as Promise<unknown>).then === 'function') {
        (out as Promise<unknown>).then(
            (text) => typeof text === 'string' && text && flashPropMessage(prop, text),
            () => {}
        );
    }
}

/** Nearest prop under the host's ray: its registered entry (if any) and dynamic body (if any). */
function raycastProps(spawnedDynamics: readonly THREE.Object3D[]) {
    if (!host) return null;
    const targets = new Set<THREE.Object3D>(spawnedDynamics);
    for (const p of getTabletopProps()) if (p.body.visible !== false) targets.add(p.body);
    if (targets.size === 0) return null;
    const hits = host.raycaster.intersectObjects([...targets], true);
    if (hits.length === 0) {
        // Thin and open props (a pencil, a key, the hourglass's waist) are hard to land a
        // pixel on: fall back to the nearest small prop whose bounds the ray crosses.
        const near = raycastPropBounds(host.raycaster.ray);
        if (!near) return null;
        const body = near.prop.body.userData.isDynamicProp ? near.prop.body : null;
        return { prop: near.prop, body, point: near.point, distance: near.distance };
    }
    const { object, point, distance } = hits[0];
    const prop = findTabletopProp(object);
    let body: THREE.Object3D | null = prop?.body ?? object;
    while (body && !body.userData.isDynamicProp && body.parent) body = body.parent;
    if (!body?.userData.isDynamicProp) body = null;
    if (!prop && !body) return null;
    return { prop, body, point: point.clone(), distance };
}

function beginPress(
    prop: TabletopProp | null,
    body: THREE.Object3D | null,
    point: THREE.Vector3,
    x: number,
    y: number
): boolean {
    const action = prop ? getPropAction(prop) : null;
    const grabbable = body?.userData.isDynamicProp === true || (!!prop && isPropGrabbable(prop));
    if (!action && !grabbable) return false;
    pending = { prop, body, point: point.clone(), x, y, action, grabbable };
    return true;
}

/**
 * A press landed on a registered click target. When it belongs to a prop that can be
 * picked up, the press waits (click = its action, drag = pick up) and this returns true;
 * otherwise the caller runs the click handler at once, as before.
 */
export function pressInteractive(
    object: THREE.Object3D,
    point: THREE.Vector3,
    x: number,
    y: number
) {
    pending = null;
    const prop = findTabletopProp(object);
    return !!prop && isPropGrabbable(prop) && beginPress(prop, null, point, x, y);
}

/** A press that hit no die: start a pending press on the prop under the ray, if any. */
export function pressProps(spawnedDynamics: readonly THREE.Object3D[], x: number, y: number) {
    pending = null;
    const hit = raycastProps(spawnedDynamics);
    return !!hit && beginPress(hit.prop, hit.body, hit.point, x, y);
}

/** Pointer moved: past the threshold, a pending press picks its prop up. */
export function movePress(x: number, y: number): void {
    const press = pending;
    if (!press || Math.hypot(x - press.x, y - press.y) <= DRAG_THRESHOLD) return;
    pending = null;
    if (!press.grabbable || !host) return;
    if (press.prop) cancelPropTweens(press.prop);
    const body = press.body ?? (press.prop ? promotePropToDynamic(press.prop) : null);
    if (!body) return;
    hidePropHover();
    host.grab(body, press.point);
}

/** Pointer up: a press that never became a drag is a click. */
export function releasePress(): void {
    const press = pending;
    pending = null;
    if (press?.prop && press.action) runAction(press.prop, press.action);
}

/** The pointer left: a pending press is no click. */
export function cancelPress(): void {
    pending = null;
    hidePropHover();
}

/** `E`: run the held, else hovered, prop's action. True when one ran. */
export function triggerFocusedAction(): boolean {
    const held = host?.getHeld();
    const prop = (held && findTabletopProp(held)) || hovered;
    const action = prop && getPropAction(prop);
    if (!prop || !action) return false;
    runAction(prop, action);
    return true;
}

/**
 * Hover at (normX, normY): show the ring + label on a prop under the cursor and return the
 * cursor the canvas should use (`grab` on a die or a movable prop, `pointer` on one with
 * only an action).
 */
export function hoverAt(
    camera: THREE.Camera,
    spawnedDynamics: readonly THREE.Object3D[],
    normX: number,
    normY: number,
    clientX?: number,
    clientY?: number
): string {
    if (!host) return 'default';
    if (host.getHeld()) return 'grabbing';
    host.raycaster.setFromCamera(_ndc.set(normX, normY), camera);
    const dieHits = host.raycaster.intersectObjects(host.grabbableDiceMeshes(), true);
    const hit = raycastProps(spawnedDynamics);
    if (dieHits.length > 0 && (!hit || dieHits[0].distance <= hit.distance)) {
        hidePropHover();
        return 'grab';
    }
    if (hit?.prop) {
        const action = getPropAction(hit.prop);
        showPropHover(hit.prop, action, clientX ?? null, clientY ?? null);
        return isPropGrabbable(hit.prop) ? 'grab' : action ? 'pointer' : 'default';
    }
    hidePropHover();
    if (hit?.body) return 'grab';
    const clickable = host.raycaster.intersectObjects(
        host.interactiveObjects.map((o) => o.mesh),
        true
    );
    return clickable.length > 0 ? 'pointer' : 'default';
}

/** True when (normX, normY) is over a prop that can be used or picked up (touch taps). */
export function isOverProp(
    camera: THREE.Camera,
    spawnedDynamics: readonly THREE.Object3D[],
    normX: number,
    normY: number
): boolean {
    if (!host) return false;
    host.raycaster.setFromCamera(_ndc.set(normX, normY), camera);
    const hit = raycastProps(spawnedDynamics);
    if (!hit) return false;
    return !!hit.body || (!!hit.prop && (isPropGrabbable(hit.prop) || !!getPropAction(hit.prop)));
}

/** Per frame: action animations, and the ring following a held prop. */
export function updatePropRuntime(deltaTime: number): void {
    updatePropTweens(deltaTime);
    const held = host?.getHeld();
    updatePropHoverCue(deltaTime, held && !held.userData?.isDie ? held : null);
}

/** Plain description for the `__app.tabletopProps` test hook. */
export function describeProp(prop: TabletopProp) {
    const pos = prop.body.getWorldPosition(new THREE.Vector3());
    return {
        factory: prop.factory,
        label: humanizeFactoryName(prop.factory),
        grabbable: isPropGrabbable(prop),
        dynamic: prop.body.userData.isDynamicProp === true,
        action: getPropAction(prop)?.label ?? null,
        position: { x: pos.x, y: pos.y, z: pos.z },
    };
}

/** Backs `window.__app.tabletopProps` (`?test` / `?debug`). */
export function debugHook(app: { camera?: THREE.Camera | null }) {
    return {
        list: () => getTabletopProps().map(describeProp),
        hovered: () => (hovered ? describeProp(hovered) : null),
        /**
         * Normalised-device point at the centre of the first prop named `factory`'s bounds
         * (its origin is often its foot), or null when that is off screen.
         */
        screenPoint: (factory: string) => {
            const p = getTabletopProps().find((q) => q.factory === factory);
            if (!p || !app.camera) return null;
            p.body.updateWorldMatrix(true, true);
            const box = new THREE.Box3().setFromObject(p.body);
            if (box.isEmpty()) return null;
            const v = box.getCenter(new THREE.Vector3()).project(app.camera);
            return Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1 ? { x: v.x, y: v.y } : null;
        },
    };
}
