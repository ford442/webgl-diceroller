import * as THREE from 'three';
import {
    spawnedDice,
    applyWasmImpulseForDie,
    driveDieWasmTransform,
    setDieWasmKinematic,
} from './dice.js';
import { isCupInteractionActive, getDiceCupController } from './interaction/DiceCupController.js';
import {
    createWasmDieGrabState,
    startWasmDieGrab,
    setWasmDieGrabTarget,
    updateWasmDieGrab,
    endWasmDieGrab,
    adjustWasmGrabHeight,
    reanchorWasmGrab,
    preloadThrowRelease,
    type GrabBounds,
    type WasmGrabRelease,
} from './interaction/WasmDieGrab.js';
import { playPropImpact } from './audio/DiceCollisionAudio.js';
import { prefersReducedMotion } from './core/AccessibilityPrefs.js';
import { spawnedProps } from './environment/DynamicPropState.js';
import { propWasmGrabDriver } from './environment/DynamicPropSync.js';
import { returnTableToLive } from './dice/ThrowRecord.js';
import { TABLE_SURFACE_Y } from './core/SceneMetrics.js';
import { PROP_TABLE_HALF } from './interaction/PropInteraction.js';
import type { InteractionHooks } from './types/interaction.js';
import type { SpawnedDie } from './types/dice.js';

interface InteractiveObjectEntry {
    mesh: THREE.Object3D;
    callback: () => void;
}

interface _LevitationState {
    object: THREE.Mesh;
    light: THREE.PointLight;
    scene: THREE.Scene;
    hooks: InteractionHooks;
    startTime: number;
    startX: number;
    startZ: number;
    startY: number;
    targetY: number;
    spinQuat: THREE.Quaternion;
    state: 'lifting';
}

/**
 * @typedef {Object} InteractionHooks
 * @property {(active: boolean, reason: 'drag' | 'levitation') => void} [onMotionActivityChange]
 */

/**
 * @typedef {Object} InteractiveObjectEntry
 * @property {import('three').Object3D} mesh
 * @property {() => void} callback
 */

/**
 * @typedef {Object} LevitationState
 * @property {import('three').Mesh} object
 * @property {import('three').PointLight} light
 * @property {import('three').Scene} scene
 * @property {InteractionHooks} hooks
 * @property {number} startTime
 * @property {number} startX
 * @property {number} startZ
 * @property {number} startY
 * @property {number} targetY
 * @property {import('three').Quaternion} spinQuat
 * @property {'lifting'} state
 */

/** @type {import('three').Raycaster | undefined} */
let raycaster: any;
let mouse: any;
const prevMouse = new THREE.Vector2(0, 0);
let draggedItem: any = null;

const wasmGrab = createWasmDieGrabState();

/**
 * Where a held die's centre may go: over the felt and clear of the rim, so a throw always
 * starts from inside the table's (100-unit-tall) physics walls.
 */
const HOLD_HALF_EXTENT = 14;
const HOLD_BOUNDS: GrabBounds = {
    minX: -HOLD_HALF_EXTENT,
    maxX: HOLD_HALF_EXTENT,
    minZ: -HOLD_HALF_EXTENT,
    maxZ: HOLD_HALF_EXTENT,
};
/** A held prop may go a little nearer the rim than a die: props live around the dice zone. */
const PROP_HOLD_BOUNDS: GrabBounds = {
    minX: -PROP_TABLE_HALF,
    maxX: PROP_TABLE_HALF,
    minZ: -PROP_TABLE_HALF,
    maxZ: PROP_TABLE_HALF,
};

/**
 * Tabletop prop interaction (hover cue, click-vs-drag, pick-up, actions) is the lazy
 * `propRuntime` chunk, fetched while the browser is idle after boot. Until it arrives a
 * press on a prop does what it always did (a registered click handler fires).
 */
type PropRuntime = typeof import('./interaction/propRuntime.js');
let propRuntime: PropRuntime | null = null;
let propRuntimeLoad: Promise<PropRuntime> | null = null;

/** Set by `initInteraction`: hands the runtime this scene and the pointer state it shares. */
let wirePropRuntime: ((mod: PropRuntime) => void) | null = null;

/** Load the prop runtime (idempotent); resolves once it is wired to the scene. */
export function loadPropRuntime(): Promise<PropRuntime> {
    propRuntimeLoad ??= import('./interaction/propRuntime.js').then((mod) => {
        wirePropRuntime?.(mod);
        propRuntime = mod;
        return mod;
    });
    return propRuntimeLoad;
}

/** Hold height change per normalised-screen unit of vertical drag while Shift is held. */
const SHIFT_HEIGHT_PER_NDC = 8;
/** Hold height change per scroll pixel (a 100 px wheel notch is one scene unit). */
const WHEEL_HEIGHT_PER_PIXEL = 0.01;
const MAX_WHEEL_STEP = 3;

/** True while Shift-drag is steering height, so the next ordinary move re-anchors the die. */
let heightMode = false;
const _holdPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _viewForward = new THREE.Vector3();
const _planeHit = new THREE.Vector3();

let lastClickTime = 0;
/** @type {import('three').Object3D | null} */
let lastClickObject: THREE.Object3D | null = null;
const DOUBLE_CLICK_DELAY = 300;

/** Set from `hooks.isDieGrabbable`: dice it rejects are neither grabbed nor hover-highlighted. */
let isDieGrabbable: ((die: SpawnedDie) => boolean) | null = null;
const grabbableDice = () =>
    isDieGrabbable ? spawnedDice.filter((d) => isDieGrabbable?.(d) !== false) : spawnedDice;

/** @type {InteractiveObjectEntry[]} */
const interactiveObjects: InteractiveObjectEntry[] = [];

/**
 * @param {import('three').Camera} camera
 * @param {import('three').Scene} scene
 * @param {unknown} physicsWorld unused — kept for call-site compatibility
 * @param {InteractionHooks} [hooks]
 */
export const initInteraction = (camera: any, scene: any, physicsWorld: any, hooks: any = {}) => {
    isDieGrabbable = hooks.isDieGrabbable ?? null;
    raycaster = new THREE.Raycaster();
    mouse = new THREE.Vector2();

    // The throw's release maths is its own chunk; fetch it while the browser is idle so the first
    // flick never waits on the network.
    (globalThis.requestIdleCallback ?? setTimeout)(() =>
        preloadThrowRelease().then(
            (mod) => (throwReleaseModule = mod),
            () => {}
        )
    );

    // The levitation glow lives in the scene from the start and only changes
    // intensity. Adding or removing a light changes the light count, which makes the
    // renderer rebuild every lit material's pipeline — a multi-second freeze. It
    // used to happen when a die was lifted and again at the instant it was thrown,
    // so the whole hard roll played out behind a frozen frame.
    ensureLevitationGlow(scene);

    wirePropRuntime = (mod) =>
        mod.initPropRuntime(scene, {
            raycaster,
            interactiveObjects,
            grabbableDiceMeshes: () => grabbableDice().map((d) => d.mesh),
            getHeld: () => draggedItem,
            grab: (body, point) => startPropGrab(body, point, camera),
        });
    if (propRuntime) wirePropRuntime(propRuntime);
    (globalThis.requestIdleCallback ?? setTimeout)(() => loadPropRuntime().catch(() => {}));

    return {
        handleDown: (x: number, y: number) => onPointerDown(x, y, camera, scene, hooks),
        handleMove: (x: number, y: number, modifiers: { shift?: boolean } = {}) =>
            onPointerMove(x, y, camera, modifiers),
        handleUp: () => onPointerUp(hooks),
        /**
         * Scroll wheel while a die is held raises / lowers it (high lobs into the tray or
         * tower). Returns true when the wheel was consumed, so the caller can stop the page
         * scrolling or zooming.
         */
        handleWheel: (deltaY: number, deltaMode = 0) => onWheel(deltaY, deltaMode),
        /** True while a die is held in a tactile mouse grab. */
        isHolding: () => draggedItem !== null && wasmGrab.active && wasmGrab.tactile,
        /**
         * Hover feedback at (normX, normY): the ring and label on a prop, and the cursor the
         * canvas should show. `clientX/Y` place the label.
         */
        updateHover: (normX: number, normY: number, clientX?: number, clientY?: number) =>
            propRuntime
                ? propRuntime.hoverAt(camera, spawnedProps, normX, normY, clientX, clientY)
                : getHoveredDie(camera, normX, normY)
                  ? 'grab'
                  : 'default',
        /** `E`: run the held, else hovered, prop's action. True when one ran. */
        triggerPropAction: () => propRuntime?.triggerFocusedAction() ?? false,
        /** True when a prop that can be used or picked up is under (normX, normY). */
        isOverProp: (normX: number, normY: number) =>
            propRuntime?.isOverProp(camera, spawnedProps, normX, normY) ?? false,
        /** The pointer left the canvas: drop what is held, but a pending press is no click. */
        handleLeave: () => {
            propRuntime?.cancelPress();
            onPointerUp(hooks);
        },
    };
};

/**
 * @param {import('three').Object3D} mesh
 * @param {() => void} callback
 */
export const registerInteractiveObject = (mesh: any, callback: any) => {
    interactiveObjects.push({ mesh, callback });
};

/** @param {import('three').Object3D} mesh */
export const unregisterInteractiveObject = (mesh: any) => {
    const index = interactiveObjects.findIndex((entry) => entry.mesh === mesh);
    if (index >= 0) interactiveObjects.splice(index, 1);
};

/** The hooks of the press in progress (a prop grab starts on a later pointer move). */
let interactionHooks: any = {};

/**
 * @param {number} x
 * @param {number} y
 * @param {import('three').Camera} camera
 * @param {import('three').Scene} scene
 * @param {InteractionHooks} [hooks]
 */
function onPointerDown(x: any, y: any, camera: any, scene: any, hooks: any = {}) {
    interactionHooks = hooks;
    // A click into the scene is live input: the roll theatre lets go first.
    returnTableToLive();
    updateMouse(x, y);

    raycaster.setFromCamera(mouse, camera);
    raycaster.params.Points.threshold = 0.1;
    raycaster.params.Line.threshold = 0.1;

    if (interactiveObjects.length > 0) {
        const interactiveMeshes = interactiveObjects.map((obj) => obj.mesh);
        const intersectsInteractive = raycaster.intersectObjects(interactiveMeshes, true);

        if (intersectsInteractive.length > 0) {
            const hit = intersectsInteractive[0];
            const registered = interactiveObjects.find((io) => {
                return io.mesh === hit.object || isDescendant(hit.object, io.mesh);
            });

            if (registered) {
                // On a prop that can be picked up, a click still runs this; a drag lifts it.
                if (propRuntime?.pressInteractive(hit.object, hit.point, x, y)) return;
                registered.callback();
                return;
            }
        }
    }

    if (isCupInteractionActive()) return;

    const diceGroups = grabbableDice().map((d) => d.mesh);
    const intersects = raycaster.intersectObjects(diceGroups, true);

    if (intersects.length > 0) {
        const intersect = intersects[0];
        /** @type {import('three').Object3D | null} */
        let object = intersect.object;
        const point = intersect.point;

        while (object && !object.userData.isDie && object.parent) {
            object = object.parent;
        }

        if (object && object.userData.isDie) {
            const now = Date.now();
            if (lastClickObject === object && now - lastClickTime < DOUBLE_CLICK_DELAY) {
                triggerLevitation(/** @type {import('three').Mesh} */ object, scene, hooks);
                lastClickObject = null;
                lastClickTime = 0;
                return;
            }

            lastClickTime = now;
            lastClickObject = object;

            draggedItem = /** @type {import('three').Mesh} */ object;
            hooks.onMotionActivityChange?.(true, 'drag');
            // A held die is kinematic, so the engine never pushes it out of the table:
            // keep it above the felt however far down the cursor goes.
            heightMode = false;
            startWasmDieGrab(wasmGrab, draggedItem, point, undefined, {
                surfaceY: TABLE_SURFACE_Y,
                tactile: true,
                bounds: HOLD_BOUNDS,
            });
            updateViewForward(camera);
        }
        return;
    }

    // Props: a press waits to see whether it is a click (the prop's action) or a drag
    // (pick it up). Without the runtime yet, dynamic props are grabbed at once as before.
    if (propRuntime) {
        propRuntime.pressProps(spawnedProps, x, y);
        return;
    }
    if (spawnedProps.length > 0) {
        const propIntersects = raycaster.intersectObjects(spawnedProps, true);
        if (propIntersects.length > 0) {
            let object: THREE.Object3D | null = propIntersects[0].object;
            while (object && !object.userData.isDynamicProp && object.parent) {
                object = object.parent;
            }
            if (object?.userData.isDynamicProp)
                startPropGrab(object, propIntersects[0].point, camera);
        }
    }
}

/** A tactile, table-bounded grab of a dynamic prop body (a dragged prop, or clutter). */
function startPropGrab(body: THREE.Object3D, point: THREE.Vector3, camera: any) {
    draggedItem = body;
    interactionHooks.onMotionActivityChange?.(true, 'drag');
    heightMode = false;
    startWasmDieGrab(wasmGrab, body, point, propWasmGrabDriver, {
        surfaceY: TABLE_SURFACE_Y,
        tactile: true,
        bounds: PROP_HOLD_BOUNDS,
    });
    updateViewForward(camera);
}

/**
 * @param {import('three').Object3D} child @param {import('three').Object3D} parent
 */
function isDescendant(child: any, parent: any) {
    let curr = child.parent;
    while (curr) {
        if (curr === parent) return true;
        curr = curr.parent;
    }
    return false;
}

/** @param {number} x @param {number} y @param {import('three').Camera} camera */
function onPointerMove(x: any, y: any, camera: any, modifiers: { shift?: boolean } = {}) {
    updateMouse(x, y);

    const cup = getDiceCupController();
    const previousY = prevMouse.y;
    if (cup) {
        cup.handlePointerMove(x, y, prevMouse.x, prevMouse.y);
    }
    prevMouse.set(x, y);

    propRuntime?.movePress(x, y);

    if (!draggedItem) return;

    if (wasmGrab.active && wasmGrab.tactile) {
        updateViewForward(camera);
        if (modifiers.shift) {
            // Shift + drag: vertical motion steers the hold height; the die stays put sideways.
            adjustWasmGrabHeight(wasmGrab, (y - previousY) * SHIFT_HEIGHT_PER_NDC);
            heightMode = true;
            return;
        }
    }

    const target = projectCursorToDiePlane(camera);
    if (!target) return;

    if (wasmGrab.active) {
        setWasmDieGrabTarget(wasmGrab, target);
        if (heightMode) {
            // Shift came up and the cursor has moved on: the die snaps to it without that
            // snap being read as a throw.
            heightMode = false;
            reanchorWasmGrab(wasmGrab);
        }
    }
}

function updateViewForward(camera: any) {
    camera.getWorldDirection(_viewForward);
    _viewForward.y = 0;
    if (_viewForward.lengthSq() < 1e-6) {
        wasmGrab.viewForward = null;
        return;
    }
    _viewForward.normalize();
    wasmGrab.viewForward = { x: _viewForward.x, y: 0, z: _viewForward.z };
}

function onWheel(deltaY: number, deltaMode: number): boolean {
    if (!draggedItem || !wasmGrab.active || !wasmGrab.tactile) return false;
    // deltaMode 1 is lines, 2 is pages; a line is ~16 px and a page ~400.
    const pixels = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1);
    const step = -pixels * WHEEL_HEIGHT_PER_PIXEL;
    adjustWasmGrabHeight(wasmGrab, Math.max(-MAX_WHEEL_STEP, Math.min(MAX_WHEEL_STEP, step)));
    return true;
}

/**
 * The cursor's point on the plane the held die slides on. A tactile grab slides on a
 * horizontal plane at its hold height, so the cursor's up / down is depth over the table
 * (and a flick can go away from the camera); a legacy grab keeps the camera-facing plane.
 * @param {import('three').Camera} camera @returns {import('three').Vector3 | null}
 */
function projectCursorToDiePlane(camera: any) {
    if (!draggedItem) return null;
    raycaster.setFromCamera(mouse, camera);
    if (wasmGrab.active && wasmGrab.tactile) {
        _holdPlane.constant = -wasmGrab.holdY;
        return raycaster.ray.intersectPlane(_holdPlane, _planeHit) ? _planeHit.clone() : null;
    }
    const plane = new THREE.Plane();
    plane.setFromNormalAndCoplanarPoint(
        camera.getWorldDirection(new THREE.Vector3()),
        draggedItem.position
    );
    const target = new THREE.Vector3();
    return raycaster.ray.intersectPlane(plane, target) ? target : null;
}

/** @param {InteractionHooks} [hooks] */
function onPointerUp(hooks: any = {}) {
    getDiceCupController()?.handlePointerUp();
    propRuntime?.releasePress();

    if (wasmGrab.active) {
        const held = draggedItem;
        endWasmDieGrab(wasmGrab, {
            onReleased: (release: WasmGrabRelease | null) => {
                hooks.onMotionActivityChange?.(false, 'drag');
                if (release && held) cueEnergeticThrow(held, release);
            },
        });
        draggedItem = null;
        heightMode = false;
    }
}

// --- Throw cue ------------------------------------------------------------
// A high-energy release gets a whoosh and a brief warm glow that follows the die (the logic is
// `throwCue` in the lazy `throwRelease` chunk). The glow reuses the levitation light (always in
// the scene; only its colour / intensity change), so it never changes the light count and costs
// no pipeline rebuild.

const LEVITATION_GLOW_COLOR = 0x0088ff;
let throwReleaseModule: typeof import('./interaction/throwRelease.js') | null = null;

function cueEnergeticThrow(object: THREE.Object3D, release: WasmGrabRelease) {
    throwReleaseModule?.throwCue.trigger(
        { object, release, light: levitationGlow, levitating: levitatingDice.length > 0 },
        { play: playPropImpact, reducedMotion: prefersReducedMotion() }
    );
}

/** @param {number} x @param {number} y */
function updateMouse(x: any, y: any) {
    if (!mouse) return;
    mouse.x = x;
    mouse.y = y;
}

/** @param {number} [deltaTime] */
export const updateInteraction = (deltaTime: any = 1 / 60) => {
    if (wasmGrab.active) {
        updateWasmDieGrab(wasmGrab, deltaTime);
    }
    throwReleaseModule?.throwCue.update(deltaTime, levitationGlow, levitatingDice.length > 0);
    updateLevitation();
    propRuntime?.updatePropRuntime(deltaTime);
};

export const isDragging = () => draggedItem !== null;
export const hasActiveDiceInteraction = () => draggedItem !== null || levitatingDice.length > 0;

/**
 * @param {import('three').Camera} camera
 * @param {number} normX
 * @param {number} normY
 */
export const isHoveringOverDice = (camera: any, normX: any, normY: any) => {
    if (!raycaster || !mouse) return false;
    mouse.x = normX;
    mouse.y = normY;
    raycaster.setFromCamera(mouse, camera);
    const meshes = grabbableDice().map((d) => d.mesh);
    const intersects = raycaster.intersectObjects(meshes, true);
    return intersects.length > 0;
};

/**
 * @param {import('three').Camera} camera
 * @param {number} normX
 * @param {number} normY
 * @returns {import('three').Mesh | null}
 */
export const getHoveredDie = (camera: any, normX: any, normY: any) => {
    if (!raycaster || !mouse) return null;
    mouse.x = normX;
    mouse.y = normY;
    raycaster.setFromCamera(mouse, camera);
    const meshes = spawnedDice.map((d) => d.mesh);
    const intersects = raycaster.intersectObjects(meshes, true);
    if (intersects.length > 0) {
        /** @type {import('three').Object3D | null} */
        let object = intersects[0].object;
        while (object && !object.userData.isDie && object.parent) {
            object = object.parent;
        }
        return object?.userData?.isDie ? /** @type {import('three').Mesh} */ object : null;
    }
    return null;
};

let levitationGlow: THREE.PointLight | null = null;

function ensureLevitationGlow(scene: any): THREE.PointLight {
    if (!levitationGlow) {
        levitationGlow = new THREE.PointLight(LEVITATION_GLOW_COLOR, 0, 5);
        // No shadow map: a shadow-casting light costs another depth pass per frame.
        levitationGlow.castShadow = false;
        levitationGlow.name = 'levitationGlow';
    }
    if (levitationGlow.parent !== scene) scene.add(levitationGlow);
    return levitationGlow;
}

/** @type {LevitationState[]} */
const levitatingDice: any[] = [];

/**
 * @param {import('three').Mesh} object
 * @param {import('three').Scene} scene
 * @param {InteractionHooks} [hooks]
 */
function triggerLevitation(object: any, scene: any, hooks: any = {}) {
    if (levitatingDice.find((d) => d.object === object)) return;

    setDieWasmKinematic(object, true);

    // A throw's warm glow gives way to levitation's blue one.
    throwReleaseModule?.throwCue.cancel();
    const glow = ensureLevitationGlow(scene);
    glow.color.setHex(LEVITATION_GLOW_COLOR);
    glow.intensity = 5;

    levitatingDice.push({
        object,
        scene,
        hooks,
        startTime: Date.now(),
        startX: object.position.x,
        startZ: object.position.z,
        startY: object.position.y,
        targetY: object.position.y + 2.0,
        spinQuat: object.quaternion.clone(),
        state: 'lifting',
    });

    hooks.onMotionActivityChange?.(true, 'levitation');
}

const _levitationSpinStep = new THREE.Quaternion();
const _UP = new THREE.Vector3(0, 1, 0);

function updateLevitation() {
    if (levitatingDice.length === 0) return;

    const now = Date.now();

    for (let i = levitatingDice.length - 1; i >= 0; i--) {
        const item = levitatingDice[i];
        const elapsed = (now - item.startTime) / 1000;

        if (elapsed < 1.5) {
            let currentY = item.startY;
            if (elapsed < 0.5) {
                const t = elapsed / 0.5;
                const ease = t * (2 - t);
                currentY = item.startY + (item.targetY - item.startY) * ease;
            } else {
                currentY = item.targetY;
            }

            _levitationSpinStep.setFromAxisAngle(_UP, 0.15);
            item.spinQuat.multiply(_levitationSpinStep);
            driveDieWasmTransform(
                item.object,
                { x: item.startX, y: currentY, z: item.startZ },
                item.spinQuat
            );
            item.object.position.set(item.startX, currentY, item.startZ);
            item.object.quaternion.copy(item.spinQuat);
            levitationGlow?.position.copy(item.object.position);
        } else {
            const forceX = (Math.random() - 0.5) * 50;
            const forceY = Math.random() * 20 - 10;
            const forceZ = (Math.random() - 0.5) * 50;

            const spinVal = 300;
            const spinX = (Math.random() - 0.5) * spinVal;
            const spinY = (Math.random() - 0.5) * spinVal;
            const spinZ = (Math.random() - 0.5) * spinVal;

            setDieWasmKinematic(item.object, false);
            applyWasmImpulseForDie(
                item.object,
                { x: forceX, y: forceY, z: forceZ },
                { x: spinX, y: spinY, z: spinZ }
            );

            item.hooks?.onMotionActivityChange?.(false, 'levitation');
            levitatingDice.splice(i, 1);
            if (levitatingDice.length === 0 && levitationGlow) levitationGlow.intensity = 0;
        }
    }
}
