import * as THREE from 'three';
import { applyWasmImpulseForDie, driveDieWasmTransform, setDieWasmKinematic } from '../dice.js';
import { PointerTrail, type ReleaseResult, type Vec3 } from './throwKinematics.js';

type ThrowReleaseModule = typeof import('./throwRelease.js');

// The release maths loads behind import() so it stays out of the entry chunk. It is requested when
// the app boots (idle) and again at every tactile grab, so it is in memory long before a release.
let throwRelease: ThrowReleaseModule | null = null;
let throwReleaseLoading: Promise<ThrowReleaseModule> | null = null;

/** Load the release maths (idempotent). Resolves once `endWasmDieGrab` can compute synchronously. */
export function preloadThrowRelease(): Promise<ThrowReleaseModule> {
    if (throwRelease) return Promise.resolve(throwRelease);
    throwReleaseLoading ??= import('./throwRelease.js').then(
        (mod) => (throwRelease = mod),
        (err) => {
            throwReleaseLoading = null; // allow a retry on the next grab
            throw err;
        }
    );
    return throwReleaseLoading;
}

/**
 * Max release linear speed (scene units / s) of the legacy grab (XR controllers,
 * dynamic props). The mouse's tactile grab has its own caps in `THROW_TUNING`.
 */
export const MAX_DRAG_SPEED = 60;

/** Tactile grab: how far above its resting height a die is lifted when picked up (scene units). */
export const GRAB_HOVER = 1.0;
/** Tactile grab: highest the centre may be held above the table surface (scene units). */
export const MAX_HOLD_ABOVE_SURFACE = 8;
/** Tactile grab: 1/s rate at which the die rises / sinks to a new hold height. */
const LIFT_RATE = 14;

/**
 * The engine calls this state machine drives to hold/release a body. Default
 * is the die driver (below); a dynamic-prop grab passes
 * `environment/DynamicPropSync.js`'s `propWasmGrabDriver` instead — same
 * kinematic-while-held / impulse-on-release mechanics for either body kind.
 */
export interface WasmGrabDriver {
    setKinematic(mesh: THREE.Object3D, kinematic: boolean): void;
    driveTransform(
        mesh: THREE.Object3D,
        position: THREE.Vector3 | Vec3,
        quaternion: THREE.Quaternion
    ): void;
    applyImpulse(mesh: THREE.Object3D, impulse: Vec3 | null, torque: Vec3 | null): void;
}

const DIE_DRIVER: WasmGrabDriver = {
    setKinematic: setDieWasmKinematic,
    driveTransform: driveDieWasmTransform,
    applyImpulse: applyWasmImpulseForDie,
};

/**
 * @typedef {Object} WasmDieGrabState
 * @property {import('three').Object3D | null} mesh
 * @property {boolean} active
 * @property {import('three').Vector3} target
 * @property {boolean} hasTarget
 * @property {import('three').Vector3} prevTarget
 * @property {boolean} hasPrev
 * @property {import('three').Vector3} releaseVel
 * @property {WasmGrabDriver} driver
 * @property {boolean} tactile Opt-in mouse model: a hold height, a pointer trail and a release
 *   built from it (velocity window, loft, swirl spin). Off for XR and props, which keep the
 *   per-frame release.
 * @property {number | null} minCenterY Lowest world Y the held body's centre may be driven to
 *   (null = unclamped). A held body is kinematic: the engine never pushes it out of the
 *   table, so without this the cursor can carry it through the felt.
 */

/** The grab's mutable state; every field is documented on the typedef above. */
export interface WasmDieGrabStateShape {
    mesh: THREE.Object3D | null;
    active: boolean;
    target: THREE.Vector3;
    hasTarget: boolean;
    prevTarget: THREE.Vector3;
    hasPrev: boolean;
    releaseVel: THREE.Vector3;
    driver: WasmGrabDriver;
    minCenterY: number | null;
    maxCenterY: number | null;
    bounds: GrabBounds | null;
    tactile: boolean;
    clock: number;
    trail: PointerTrail;
    holdY: number;
    driven: THREE.Vector3;
    viewForward: Vec3 | null;
    lastRelease: WasmGrabRelease | null;
}

export function createWasmDieGrabState(): WasmDieGrabStateShape {
    return {
        mesh: null,
        active: false,
        target: new THREE.Vector3(),
        hasTarget: false,
        prevTarget: new THREE.Vector3(),
        hasPrev: false,
        releaseVel: new THREE.Vector3(),
        driver: DIE_DRIVER,
        minCenterY: null,
        maxCenterY: null,
        bounds: null,
        tactile: false,
        clock: 0,
        trail: new PointerTrail(),
        holdY: 0,
        driven: new THREE.Vector3(),
        viewForward: null,
        lastRelease: null,
    };
}

/** `{ minX, maxX, minZ, maxZ }`: where a held body's centre may go on the table. */
export interface GrabBounds {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
}

/**
 * The lowest centre Y at which `mesh` (in its current orientation) still rests
 * on a surface at `surfaceY`. A grab keeps the body's orientation for as long
 * as it is held, so this is exact for the whole grab, not an estimate.
 */
export function minCenterYAboveSurface(
    mesh: THREE.Object3D,
    surfaceY: number,
    clearance = 0.02
): number {
    mesh.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(mesh);
    if (box.isEmpty()) return surfaceY + clearance;
    // Distance from the body's origin down to the lowest point of its bounds.
    const below = mesh.getWorldPosition(new THREE.Vector3()).y - box.min.y;
    return surfaceY + Math.max(below, 0) + clearance;
}

/**
 * Begin a kinematic WASM grab on a die (default) or dynamic-prop mesh.
 * @param {WasmDieGrabState} state
 * @param {import('three').Object3D} mesh
 * @param {import('three').Vector3} point
 * @param {WasmGrabDriver} [driver]
 * @param {{ surfaceY?: number | null, tactile?: boolean, bounds?: GrabBounds | null }} [options]
 *   `surfaceY`: keep the held body above this surface (mouse grabs pass the table top; XR leaves
 *   it unset because its table is anchored in the room, not at a fixed world height).
 *   `tactile` (needs `surfaceY`): the mouse model — see `WasmDieGrabState.tactile`. `bounds`
 *   keeps the held centre over the table so a throw starts from inside it.
 */
export function startWasmDieGrab(
    state: any,
    mesh: any,
    point: any,
    driver: any = DIE_DRIVER,
    options: { surfaceY?: number | null; tactile?: boolean; bounds?: GrabBounds | null } = {}
) {
    state.driver = driver;
    state.minCenterY =
        options.surfaceY == null ? null : minCenterYAboveSurface(mesh, options.surfaceY);
    state.tactile = Boolean(options.tactile) && state.minCenterY != null;
    state.maxCenterY = state.tactile ? options.surfaceY! + MAX_HOLD_ABOVE_SURFACE : null;
    state.bounds = state.tactile ? (options.bounds ?? null) : null;
    state.clock = 0;
    state.trail.clear();
    state.lastRelease = null;
    if (state.tactile) {
        preloadThrowRelease().catch(() => {}); // a release without it is retried at the next grab
        state.driven.copy(mesh.position);
        // Lift the die out of the felt so a flick has somewhere to start from.
        state.holdY = clampHoldY(state, Math.max(mesh.position.y, state.minCenterY + GRAB_HOVER));
        state.target.set(point.x, state.holdY, point.z);
    } else {
        state.target.copy(point);
    }
    driver.setKinematic(mesh, true);
    state.mesh = mesh;
    state.active = true;
    state.hasTarget = true;
    state.hasPrev = false;
    state.releaseVel.set(0, 0, 0);
}

function clampHoldY(state: any, y: number): number {
    const lo = state.minCenterY ?? -Infinity;
    const hi = state.maxCenterY ?? Infinity;
    return Math.min(hi, Math.max(lo, y));
}

/**
 * Raise or lower a tactile grab's hold height by `delta` scene units (scroll wheel, or
 * Shift + vertical drag). The die eases to it, and the rise or fall carries into the throw.
 */
export function adjustWasmGrabHeight(state: any, delta: number) {
    if (!state.active || !state.tactile || !Number.isFinite(delta)) return;
    state.holdY = clampHoldY(state, state.holdY + delta);
}

/**
 * Forget the pointer history and the previous frame, e.g. after the cursor jumped because a
 * modifier key was released: the die snaps to the cursor without that snap counting as a throw.
 */
export function reanchorWasmGrab(state: any) {
    if (!state.active) return;
    state.trail.clear();
    state.hasPrev = false;
    state.driven.set(state.target.x, state.driven.y, state.target.z);
}

/**
 * Update grab target world position (call from pointer/controller move).
 * @param {WasmDieGrabState} state
 * @param {import('three').Vector3} point
 */
export function setWasmDieGrabTarget(state: any, point: any) {
    if (!state.active) return;
    state.target.copy(point);
    // A tactile grab holds one height at a time (see `adjustWasmGrabHeight`); the cursor
    // only says where on the table.
    if (state.tactile) state.target.y = state.holdY;
    state.hasTarget = true;
}

/**
 * Drive the held die toward the current target; accumulate release velocity.
 * @param {WasmDieGrabState} state
 * @param {number} deltaTime
 */
export function updateWasmDieGrab(state: any, deltaTime: any) {
    if (!state.active || !state.mesh || !state.hasTarget) return;
    const dt = deltaTime > 0 ? deltaTime : 1 / 60;
    if (state.tactile) {
        updateTactileGrab(state, dt);
        return;
    }

    // Clamp before the release velocity is taken, so a cursor dragged under the
    // table does not hand the die a downward throw when let go.
    if (state.minCenterY != null && state.target.y < state.minCenterY) {
        state.target.y = state.minCenterY;
    }
    if (state.hasPrev) {
        state.releaseVel.copy(state.target).sub(state.prevTarget).divideScalar(dt);
        if (state.releaseVel.lengthSq() > MAX_DRAG_SPEED * MAX_DRAG_SPEED) {
            state.releaseVel.setLength(MAX_DRAG_SPEED);
        }
    }
    state.prevTarget.copy(state.target);
    state.hasPrev = true;

    state.driver.driveTransform(state.mesh, state.target, state.mesh.quaternion);
    state.mesh.position.copy(state.target);
}

function updateTactileGrab(state: any, dt: number) {
    state.clock += dt;
    const target: THREE.Vector3 = state.target;

    // Contain the held centre: over the table, above the felt, under the rafters.
    target.y = clampHoldY(state, target.y);
    const b: GrabBounds | null = state.bounds;
    const x = b ? Math.min(b.maxX, Math.max(b.minX, target.x)) : target.x;
    const z = b ? Math.min(b.maxZ, Math.max(b.minZ, target.z)) : target.z;

    // The die follows the cursor sideways at once (that is what a throw is made of) and
    // eases up or down to the hold height, so grabbing is a lift and not a teleport.
    const k = 1 - Math.exp(-dt * LIFT_RATE);
    const driven: THREE.Vector3 = state.driven;
    driven.x = x;
    driven.z = z;
    driven.y += (target.y - driven.y) * k;
    driven.y = clampHoldY(state, driven.y);

    // The throw is read from where the pointer went, not where the die was allowed to go: a
    // flick that runs into the edge of the table must not lose its speed to the clamp (the
    // table's walls take it from there).
    state.trail.push(state.clock, { x: target.x, y: driven.y, z: target.z });
    state.hasPrev = true;

    state.driver.driveTransform(state.mesh, driven, state.mesh.quaternion);
    state.mesh.position.copy(driven);
}

/** What `endWasmDieGrab` reports when the grab was tactile. */
export type WasmGrabRelease = ReleaseResult & { point: Vec3 };

/**
 * Release the die with impulse from tracked velocity.
 * @param {WasmDieGrabState} state
 * @param {{ onReleased?: (release: WasmGrabRelease | null) => void }} [hooks]
 *   `onReleased` receives the launch (speed, spin, swirl) of a tactile grab, else null.
 */
export function endWasmDieGrab(state: any, hooks: any = {}) {
    if (!state.active) return;

    const mesh = state.mesh;
    let release: WasmGrabRelease | null = null;
    let deferred = false;
    if (mesh && state.tactile) {
        state.driver.setKinematic(mesh, false);
        const driver = state.driver;
        const viewForward = state.viewForward;
        const point = { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z };
        const samples = state.trail.samples.slice();
        const clock = state.clock;
        const launch = (mod: ThrowReleaseModule) => {
            const body = mod.releaseBodyProperties(mesh);
            const result = mod.computeRelease(samples, clock, { ...body, viewForward });
            if (result.launched) driver.applyImpulse(mesh, result.impulse, result.torque);
            const done: WasmGrabRelease = { ...result, point };
            state.lastRelease = done;
            return done;
        };
        if (throwRelease) {
            release = launch(throwRelease);
        } else {
            // The chunk is not in yet (a flick in the first moments of the session): the die is
            // already free, and the launch lands as soon as the maths arrives.
            const hook = hooks.onReleased;
            preloadThrowRelease().then(
                (mod) => hook?.(launch(mod)),
                () => hook?.(null)
            );
            deferred = true;
        }
    } else if (mesh) {
        state.driver.setKinematic(mesh, false);
        if (state.hasPrev && state.releaseVel.lengthSq() > 0.0001) {
            state.driver.applyImpulse(
                mesh,
                {
                    x: state.releaseVel.x,
                    y: state.releaseVel.y,
                    z: state.releaseVel.z,
                },
                null
            );
        }
    }

    state.active = false;
    state.hasTarget = false;
    state.hasPrev = false;
    state.mesh = null;
    state.driver = DIE_DRIVER;
    state.minCenterY = null;
    state.maxCenterY = null;
    state.bounds = null;
    state.tactile = false;
    state.trail.clear();
    state.releaseVel.set(0, 0, 0);
    if (!deferred) hooks.onReleased?.(release);
}

/**
 * @param {WasmDieGrabState} state
 * @returns {boolean}
 */
export function isWasmDieGrabActive(state: any) {
    return state.active && state.mesh !== null;
}
