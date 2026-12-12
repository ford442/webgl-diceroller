/**
 * The maths of a tactile mouse throw: the velocity window, loft, swirl detection
 * and the spin a release carries. Pure functions; no engine, no scene.
 */
import { describe, expect, it } from 'vitest';
import {
    THROW_TUNING,
    PointerTrail,
    isEnergeticThrow,
    type TrailSample,
    type Vec3,
} from '../../src/interaction/throwKinematics.js';
import {
    analyzeSwirl,
    computeRelease,
    releaseVelocity,
    weightedVelocity,
} from '../../src/interaction/throwRelease.js';

const FRAME = 1 / 60;
const BODY = { mass: 5, inertia: 3.3 };
/** The camera looks along -z (screen-up on a horizontal plane is -z): "away" is -z. */
const AWAY: Vec3 = { x: 0, y: 0, z: -1 };

/** Samples of a pointer path: `at(t)` for each frame in [0, seconds]. */
function path(seconds: number, at: (t: number) => Vec3): { samples: TrailSample[]; now: number } {
    const trail = new PointerTrail();
    let now = 0;
    for (let t = 0; t <= seconds + 1e-9; t += FRAME) {
        trail.push(t, at(t));
        now = t;
    }
    return { samples: [...trail.samples], now };
}

const line = (speed: Vec3) => (t: number) => ({ x: speed.x * t, y: speed.y * t, z: speed.z * t });

function circle(radius: number, rate: number, cx = 0, cz = 0) {
    return (t: number) => ({
        x: cx + radius * Math.cos(rate * t),
        y: 0,
        z: cz + radius * Math.sin(rate * t),
    });
}

describe('PointerTrail', () => {
    it('keeps only the recent horizon, and at least two samples', () => {
        const trail = new PointerTrail(0.2);
        for (let i = 0; i < 100; i++) trail.push(i * FRAME, { x: i, y: 0, z: 0 });
        const span = trail.samples[trail.samples.length - 1]!.t - trail.samples[0]!.t;
        expect(span).toBeLessThan(0.2 + 2 * FRAME);
        expect(trail.samples.length).toBeGreaterThanOrEqual(2);
    });

    it('ignores a sample that did not advance the clock', () => {
        const trail = new PointerTrail();
        trail.push(1, { x: 0, y: 0, z: 0 });
        trail.push(1, { x: 5, y: 0, z: 0 });
        expect(trail.samples).toHaveLength(1);
    });
});

describe('weightedVelocity', () => {
    it('recovers a constant pointer velocity', () => {
        const { samples, now } = path(0.3, line({ x: 30, y: 0, z: -10 }));
        const v = weightedVelocity(samples, now);
        expect(v.x).toBeCloseTo(30, 3);
        expect(v.z).toBeCloseTo(-10, 3);
    });

    it('the plain window average halves a flick that pauses before release…', () => {
        const flickEnd = 0.1;
        const { samples, now } = path(flickEnd + 3 * FRAME, (t) => ({
            x: 100 * Math.min(t, flickEnd),
            y: 0,
            z: 0,
        }));
        // The old release read the last frame alone: a pointer that has stopped reads 0.
        const lastFrame = (samples[samples.length - 1]!.x - samples[samples.length - 2]!.x) / FRAME;
        expect(lastFrame).toBe(0);
        const v = weightedVelocity(samples, now);
        expect(v.x).toBeGreaterThan(20);
        expect(v.x).toBeLessThan(60);
    });

    it('ignores samples older than the window', () => {
        const { samples, now } = path(0.5, (t) => ({
            x: t < 0.3 ? 200 * t : 60 + 5 * (t - 0.3),
            y: 0,
            z: 0,
        }));
        expect(weightedVelocity(samples, now).x).toBeLessThan(10);
    });

    it('is zero for a pointer that never moved, and for an empty trail', () => {
        expect(weightedVelocity([], 1)).toEqual({ x: 0, y: 0, z: 0 });
        const { samples, now } = path(0.3, () => ({ x: 4, y: 1, z: 2 }));
        expect(weightedVelocity(samples, now)).toEqual({ x: 0, y: 0, z: 0 });
    });
});

describe('releaseVelocity', () => {
    const flickThenStill = (stillFrames: number) =>
        path(0.1 + stillFrames * FRAME, (t) => ({ x: 100 * Math.min(t, 0.1), y: 0, z: 0 }));

    it('matches the plain window while the pointer is still moving', () => {
        const { samples, now } = path(0.3, line({ x: 50, y: 0, z: 0 }));
        expect(releaseVelocity(samples, now).x).toBeCloseTo(weightedVelocity(samples, now).x, 6);
    });

    it('keeps most of a flick that pauses for a frame or three before the button comes up', () => {
        for (const frames of [1, 2, 3]) {
            const { samples, now } = flickThenStill(frames);
            const v = releaseVelocity(samples, now);
            expect(v.x).toBeGreaterThan(
                100 * (1 - (frames * FRAME) / THROW_TUNING.pauseForgiveness) * 0.9
            );
        }
        const { samples, now } = flickThenStill(3);
        expect(releaseVelocity(samples, now).x).toBeGreaterThan(45);
    });

    it('still ends a throw the pointer has deliberately stopped', () => {
        const { samples, now } = flickThenStill(
            Math.ceil((THROW_TUNING.pauseForgiveness + 0.02) / FRAME)
        );
        expect(releaseVelocity(samples, now).x).toBe(0);
    });

    it('is zero for a pointer that never moved', () => {
        const { samples, now } = path(0.3, () => ({ x: 1, y: 1, z: 1 }));
        expect(releaseVelocity(samples, now)).toEqual({ x: 0, y: 0, z: 0 });
    });
});

describe('analyzeSwirl', () => {
    it('finds no swirl in a straight flick', () => {
        const { samples, now } = path(0.4, line({ x: 40, y: 0, z: -20 }));
        expect(analyzeSwirl(samples, now).strength).toBe(0);
    });

    it('finds no swirl in a still or jittering pointer', () => {
        const still = path(0.4, () => ({ x: 1, y: 0, z: 1 }));
        expect(analyzeSwirl(still.samples, still.now).strength).toBe(0);
        const jitter = path(0.4, (t) => ({
            x: 0.05 * Math.sin(t * 90),
            y: 0,
            z: 0.05 * Math.cos(t * 70),
        }));
        expect(analyzeSwirl(jitter.samples, jitter.now).strength).toBe(0);
    });

    it('measures the rate and radius of a circle, about the right axis', () => {
        const rate = 10; // rad/s: about 1.6 turns a second
        const { samples, now } = path(0.4, circle(3, rate));
        const swirl = analyzeSwirl(samples, now);
        const magnitude = Math.hypot(swirl.omega.x, swirl.omega.y, swirl.omega.z);
        // About the path's own centroid, which is off-centre for a part-circle: within ~30%.
        expect(magnitude).toBeGreaterThan(rate * 0.8);
        expect(magnitude).toBeLessThan(rate * 1.35);
        // A circle in the XZ plane turns about Y; x→z is clockwise seen from above (−Y).
        expect(swirl.omega.y).toBeLessThan(-rate * 0.8);
        expect(Math.abs(swirl.omega.x) + Math.abs(swirl.omega.z)).toBeLessThan(rate * 0.1);
        expect(swirl.radius).toBeGreaterThan(2);
        expect(swirl.strength).toBeGreaterThan(0.8);
    });

    it('tells the two directions apart', () => {
        const a = path(0.4, circle(3, 10));
        const b = path(0.4, circle(3, -10));
        expect(analyzeSwirl(a.samples, a.now).omega.y).toBeLessThan(0);
        expect(analyzeSwirl(b.samples, b.now).omega.y).toBeGreaterThan(0);
    });

    it('grows with how far round the path went', () => {
        const slow = path(0.4, circle(3, 3)); // 1.2 rad swept
        const fast = path(0.4, circle(3, 10)); // 4 rad
        expect(analyzeSwirl(slow.samples, slow.now).strength).toBeLessThan(
            analyzeSwirl(fast.samples, fast.now).strength
        );
    });
});

describe('computeRelease', () => {
    const release = (at: (t: number) => Vec3, seconds = 0.3, view: Vec3 | null = AWAY) => {
        const { samples, now } = path(seconds, at);
        return computeRelease(samples, now, { ...BODY, viewForward: view });
    };

    it('turns a flick into a launch scaled by the throw gain, as impulse = mass * velocity', () => {
        const r = release(line({ x: 40, y: 0, z: 0 }), 0.3, null);
        expect(r.launched).toBe(true);
        expect(r.velocity.x).toBeCloseTo(40 * THROW_TUNING.throwGain, 3);
        expect(r.impulse.x).toBeCloseTo(r.velocity.x * BODY.mass, 6);
    });

    it('lofts a flick away from the camera and leaves a sideways or toward flick flat', () => {
        const away = release(line({ x: 0, y: 0, z: -60 }));
        expect(away.velocity.y).toBeGreaterThan(2);
        expect(away.velocity.y).toBeCloseTo(
            Math.hypot(away.velocity.x, away.velocity.z) * THROW_TUNING.loftGain,
            3
        );
        expect(release(line({ x: 60, y: 0, z: 0 })).velocity.y).toBe(0);
        expect(release(line({ x: 0, y: 0, z: 60 })).velocity.y).toBe(0);
    });

    it('carries a rise of the hold height into the launch', () => {
        const r = release(line({ x: 0, y: 30, z: 0 }), 0.3, null);
        expect(r.velocity.y).toBeCloseTo(30 * THROW_TUNING.throwGain, 3);
    });

    it('caps horizontal speed, lob height and slam speed', () => {
        const fast = release(line({ x: 4000, y: 0, z: -4000 }));
        expect(Math.hypot(fast.velocity.x, fast.velocity.z)).toBeCloseTo(
            THROW_TUNING.maxLaunchSpeed,
            3
        );
        expect(fast.velocity.y).toBeLessThanOrEqual(THROW_TUNING.maxLoftSpeed);
        const up = release(line({ x: 0, y: 4000, z: 0 }), 0.3, null);
        expect(up.velocity.y).toBe(THROW_TUNING.maxLoftSpeed);
        const down = release(line({ x: 0, y: -4000, z: 0 }), 0.3, null);
        expect(down.velocity.y).toBe(-THROW_TUNING.maxSlamSpeed);
        // Stays under the engine's own 80 u/s cap, with room to spare.
        expect(fast.speed).toBeLessThan(80);
    });

    it('does not launch a die that is merely being set down', () => {
        const r = release(line({ x: 0.5, y: 0, z: 0 }));
        expect(r.launched).toBe(false);
        expect(r.impulse).toEqual({ x: 0, y: 0, z: 0 });
        expect(r.torque).toEqual({ x: 0, y: 0, z: 0 });
    });

    it('gives a straight throw tumble spin (ŷ × v), as torque = inertia * spin', () => {
        const r = release(line({ x: 60, y: 0, z: 0 }), 0.3, null);
        expect(r.swirl).toBe(0);
        // Moving +x rolls about −z.
        expect(r.spin.z).toBeCloseTo(-r.velocity.x * THROW_TUNING.tumbleGain, 3);
        expect(r.spin.x).toBeCloseTo(0, 6);
        expect(r.torque.z).toBeCloseTo(r.spin.z * BODY.inertia, 6);
        expect(r.spinRate).toBeGreaterThan(1);
    });

    it('a swirl adds launch speed and spin on top of the same release', () => {
        // Same speed at release point; one path is a circle, the other a line.
        const rate = 10;
        const radius = 3;
        const swirled = release(circle(radius, rate), 0.4, null);
        const speed = radius * rate;
        const straight = release(line({ x: speed, y: 0, z: 0 }), 0.4, null);
        expect(swirled.swirl).toBeGreaterThan(0.8);
        expect(swirled.speed).toBeGreaterThan(straight.speed * 1.05);
        // Spin about the swirl's axis (Y), which a straight throw never has.
        expect(Math.abs(swirled.spin.y)).toBeGreaterThan(3);
        expect(straight.spin.y).toBe(0);
        expect(Math.abs(swirled.torque.y)).toBeGreaterThan(Math.abs(straight.torque.y));
    });

    it('swirl direction sets spin direction', () => {
        const a = release(circle(3, 10), 0.4, null);
        const b = release(circle(3, -10), 0.4, null);
        expect(Math.sign(a.spin.y)).toBe(-Math.sign(b.spin.y));
    });

    it('caps spin', () => {
        const r = release(circle(30, 60), 0.4, null);
        expect(r.spinRate).toBeLessThanOrEqual(THROW_TUNING.maxSpin + 1e-6);
    });

    it('flags only energetic throws for the cue', () => {
        expect(isEnergeticThrow(release(line({ x: 30, y: 0, z: 0 }), 0.3, null))).toBe(false);
        expect(isEnergeticThrow(release(line({ x: 300, y: 0, z: 0 }), 0.3, null))).toBe(true);
    });
});
