/**
 * The tactile (mouse) grab: it lifts the die, holds one height at a time, stays
 * over the table, and releases with the throw the pointer trail describes —
 * linear impulse and a torque impulse. The legacy grab (XR, props) is covered by
 * wasmDieGrabFloor.test.ts and must not change.
 */
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import {
    GRAB_HOVER,
    MAX_HOLD_ABOVE_SURFACE,
    adjustWasmGrabHeight,
    createWasmDieGrabState,
    endWasmDieGrab,
    preloadThrowRelease,
    reanchorWasmGrab,
    setWasmDieGrabTarget,
    startWasmDieGrab,
    updateWasmDieGrab,
} from '../../src/interaction/WasmDieGrab.js';
import { THROW_TUNING } from '../../src/interaction/throwKinematics.js';
import { releaseBodyProperties } from '../../src/interaction/throwRelease.js';

beforeAll(async () => {
    await preloadThrowRelease(); // the release maths is a lazy chunk
});

const SURFACE = 1.0;
const FRAME = 1 / 60;
const BOUNDS = { minX: -10, maxX: 10, minZ: -10, maxZ: 10 };

type V = { x: number; y: number; z: number };

function makeDie(half = 1) {
    const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(half * 2, half * 2, half * 2),
        new THREE.MeshBasicMaterial()
    );
    mesh.position.set(0, SURFACE + half, 0);
    return mesh;
}

function recorder() {
    const driven: V[] = [];
    const kinematic: boolean[] = [];
    const releases: { impulse: V | null; torque: V | null }[] = [];
    return {
        driven,
        kinematic,
        releases,
        driver: {
            setKinematic: (_m: unknown, k: boolean) => kinematic.push(k),
            driveTransform: (_m: unknown, p: V) => driven.push({ x: p.x, y: p.y, z: p.z }),
            applyImpulse: (_m: unknown, impulse: V | null, torque: V | null) =>
                releases.push({ impulse, torque }),
        },
    };
}

function grab(die = makeDie(), rec = recorder()) {
    const state = createWasmDieGrabState();
    startWasmDieGrab(state, die, die.position.clone(), rec.driver, {
        surfaceY: SURFACE,
        tactile: true,
        bounds: BOUNDS,
    });
    return { state, die, rec };
}

/** Move the pointer along `at(t)` for `seconds`, one frame at a time. */
function drive(state: any, seconds: number, at: (t: number) => V) {
    for (let t = 0; t <= seconds + 1e-9; t += FRAME) {
        const p = at(t);
        setWasmDieGrabTarget(state, new THREE.Vector3(p.x, p.y, p.z));
        updateWasmDieGrab(state, FRAME);
    }
}

describe('a tactile grab', () => {
    it('is only tactile when asked, and only with a surface to stand on', () => {
        const die = makeDie();
        const legacy = createWasmDieGrabState();
        startWasmDieGrab(legacy, die, die.position.clone(), recorder().driver, {
            surfaceY: SURFACE,
        });
        expect(legacy.tactile).toBe(false);

        const noSurface = createWasmDieGrabState();
        startWasmDieGrab(noSurface, die, die.position.clone(), recorder().driver, {
            tactile: true,
        });
        expect(noSurface.tactile).toBe(false);
        expect(grab().state.tactile).toBe(true);
    });

    it('lifts the die off the felt, easing rather than teleporting', () => {
        const { state, die, rec } = grab();
        const rest = die.position.y;
        drive(state, 1, () => ({ x: 0, y: 0, z: 0 }));
        const ys = rec.driven.map((p) => p.y);
        expect(ys[0]).toBeGreaterThanOrEqual(rest);
        expect(ys[0]! - rest).toBeLessThan(GRAB_HOVER * 0.5);
        expect(ys[ys.length - 1]).toBeCloseTo(state.holdY, 1);
        expect(state.holdY).toBeCloseTo(rest + GRAB_HOVER, 1);
        for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeGreaterThanOrEqual(ys[i - 1]! - 1e-9);
    });

    it("holds the cursor's table position at the hold height, whatever y the cursor reports", () => {
        const { state, rec } = grab();
        drive(state, 1, () => ({ x: 3, y: -50, z: -2 }));
        const last = rec.driven[rec.driven.length - 1]!;
        expect(last.x).toBeCloseTo(3, 6);
        expect(last.z).toBeCloseTo(-2, 6);
        expect(last.y).toBeGreaterThan(SURFACE);
    });

    it('keeps the die over the table', () => {
        const { state, rec } = grab();
        drive(state, 0.5, (t) => ({ x: 500 * t, y: 0, z: -500 * t }));
        for (const p of rec.driven) {
            expect(Math.abs(p.x)).toBeLessThanOrEqual(BOUNDS.maxX + 1e-9);
            expect(Math.abs(p.z)).toBeLessThanOrEqual(BOUNDS.maxZ + 1e-9);
        }
    });

    it('raises and lowers the hold height within the felt and the rafters', () => {
        const { state, die, rec } = grab();
        const floor = state.minCenterY!;
        adjustWasmGrabHeight(state, 100);
        expect(state.holdY).toBeCloseTo(SURFACE + MAX_HOLD_ABOVE_SURFACE, 6);
        adjustWasmGrabHeight(state, -100);
        expect(state.holdY).toBeCloseTo(floor, 6);
        adjustWasmGrabHeight(state, Number.NaN);
        expect(state.holdY).toBeCloseTo(floor, 6);

        adjustWasmGrabHeight(state, 100);
        drive(state, 2, () => ({ x: 0, y: 0, z: 0 }));
        expect(Math.max(...rec.driven.map((p) => p.y))).toBeLessThanOrEqual(
            SURFACE + MAX_HOLD_ABOVE_SURFACE + 1e-6
        );
        expect(die.position.y).toBeGreaterThan(SURFACE + MAX_HOLD_ABOVE_SURFACE - 0.5);
    });

    it('ignores height changes on a legacy grab', () => {
        const die = makeDie();
        const legacy = createWasmDieGrabState();
        startWasmDieGrab(legacy, die, die.position.clone(), recorder().driver, {
            surfaceY: SURFACE,
        });
        adjustWasmGrabHeight(legacy, 5);
        expect(legacy.holdY).toBe(0);
    });
});

describe('releasing a tactile grab', () => {
    it('throws with a linear and a torque impulse, and lets go of the kinematic hold', () => {
        const { state, rec } = grab();
        drive(state, 0.3, (t) => ({ x: 80 * t, y: 0, z: 0 }));
        let reported: any = 'unset';
        endWasmDieGrab(state, { onReleased: (r: unknown) => (reported = r) });

        expect(rec.kinematic).toEqual([true, false]);
        expect(rec.releases).toHaveLength(1);
        const { impulse, torque } = rec.releases[0]!;
        expect(impulse!.x).toBeGreaterThan(0);
        expect(torque).not.toBeNull();
        expect(Math.hypot(torque!.x, torque!.y, torque!.z)).toBeGreaterThan(0);
        expect(reported.launched).toBe(true);
        expect(reported.speed).toBeGreaterThan(5);
    });

    it('retains the throw when the pointer pauses just before the button comes up', () => {
        const { state, rec } = grab();
        drive(state, 0.2, (t) => ({ x: 120 * Math.min(t, 0.15), y: 0, z: 0 }));
        endWasmDieGrab(state);
        const mass = 5;
        expect(rec.releases[0]!.impulse!.x / mass).toBeGreaterThan(5);
    });

    it('a swirl throws harder and spins about the swirl axis', () => {
        const rate = 10;
        const circle = (t: number) => ({
            x: 3 * Math.cos(rate * t),
            y: 0,
            z: 3 * Math.sin(rate * t),
        });
        const swirled = grab();
        drive(swirled.state, 0.4, circle);
        endWasmDieGrab(swirled.state);

        const straight = grab();
        drive(straight.state, 0.4, (t) => ({ x: 3 * rate * t, y: 0, z: 0 }));
        endWasmDieGrab(straight.state);

        const a = swirled.rec.releases[0]!;
        const b = straight.rec.releases[0]!;
        expect(Math.abs(a.torque!.y)).toBeGreaterThan(Math.abs(b.torque!.y) + 1);
    });

    it('lofts a flick away from the camera when the view direction is known', () => {
        const flat = grab();
        flat.state.viewForward = null;
        drive(flat.state, 0.3, (t) => ({ x: 0, y: 0, z: -80 * t }));
        endWasmDieGrab(flat.state);

        const lob = grab();
        lob.state.viewForward = { x: 0, y: 0, z: -1 };
        drive(lob.state, 0.3, (t) => ({ x: 0, y: 0, z: -80 * t }));
        endWasmDieGrab(lob.state);

        expect(lob.rec.releases[0]!.impulse!.y).toBeGreaterThan(flat.rec.releases[0]!.impulse!.y);
        expect(lob.rec.releases[0]!.impulse!.y).toBeGreaterThan(0);
    });

    it('caps the launch under the engine speed limit', () => {
        const { state, rec } = grab();
        drive(state, 0.3, (t) => ({ x: 9000 * t, y: 0, z: 0 }));
        endWasmDieGrab(state);
        const i = rec.releases[0]!.impulse!;
        expect(Math.hypot(i.x, i.y, i.z) / 5).toBeLessThanOrEqual(
            Math.hypot(THROW_TUNING.maxLaunchSpeed, THROW_TUNING.maxLoftSpeed) + 1e-6
        );
    });

    it('just lets a slowly set-down die go', () => {
        const { state, rec } = grab();
        drive(state, 0.3, (t) => ({ x: 0.5 * t, y: 0, z: 0 }));
        endWasmDieGrab(state);
        expect(rec.kinematic).toEqual([true, false]);
        expect(rec.releases).toHaveLength(0);
    });

    it('a re-anchored cursor jump does not count as a throw', () => {
        const { state, rec } = grab();
        drive(state, 0.2, () => ({ x: 0, y: 0, z: 0 }));
        setWasmDieGrabTarget(state, new THREE.Vector3(9, 0, 9));
        reanchorWasmGrab(state);
        updateWasmDieGrab(state, FRAME);
        endWasmDieGrab(state);
        expect(rec.releases).toHaveLength(0);
    });

    it('forgets everything afterwards, so the next grab starts clean', () => {
        const { state } = grab();
        drive(state, 0.3, (t) => ({ x: 80 * t, y: 0, z: 0 }));
        endWasmDieGrab(state);
        expect(state.tactile).toBe(false);
        expect(state.maxCenterY).toBeNull();
        expect(state.bounds).toBeNull();
        expect(state.trail.samples).toHaveLength(0);
    });
});

describe('releaseBodyProperties', () => {
    it('reads mass from the die preset and inertia from its size', () => {
        const die = makeDie(1);
        die.userData.physicsPreset = { mass: 5 };
        const { mass, inertia } = releaseBodyProperties(die);
        expect(mass).toBe(5);
        // A 2×2×2 cube of mass 5: (m/12)(a² + b²) = 3.33
        expect(inertia).toBeCloseTo(3.33, 1);
    });

    it('falls back to a die-sized default for a body with no geometry', () => {
        const { mass, inertia } = releaseBodyProperties(new THREE.Group());
        expect(mass).toBe(5);
        expect(inertia).toBeGreaterThan(0);
    });
});
