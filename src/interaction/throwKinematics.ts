/**
 * Pure math behind a tactile mouse throw: what a held die is launched with,
 * given where the pointer has been. No three, no DOM, no engine, so it is unit
 * tested on its own; `WasmDieGrab.ts` feeds it and applies the result.
 *
 * Three ideas:
 *
 * - **A short, recency-weighted trail** instead of the last frame. The release
 *   velocity is an average over the last ~90 ms of pointer samples, newer ones
 *   counting for more, so a flick that pauses for a frame or two before the
 *   button comes up still carries most of its speed.
 * - **Loft.** A flick away from the camera adds an upward launch component, so
 *   it travels in an arc rather than sliding; raising the hold height (wheel /
 *   Shift) contributes real vertical velocity through the same trail.
 * - **Swirl.** Circling a held die builds orbital momentum. The angular rate of
 *   the recent path about its own centroid, `ω = cross(r, v) / |r|²`, becomes a
 *   launch boost and, with the tumble a thrown body picks up, a torque impulse.
 *
 * Units are scene units and seconds; a die has mass 5 and an inertia of a few
 * units, so impulses and torque impulses come out of `mass * v` and `I * ω`.
 */

export interface Vec3 {
    x: number;
    y: number;
    z: number;
}

export interface TrailSample extends Vec3 {
    /** Seconds on the grab's own clock (it advances by the frame delta). */
    t: number;
}

/** Every number a throw's feel depends on. One place, so it can be tuned (and tested) as a set. */
export const THROW_TUNING: ThrowTuning = {
    /** Seconds of pointer history behind the release velocity. */
    trailWindow: 0.09,
    /** A trail segment's weight falls as `exp(-age / recencyTau)`. */
    recencyTau: 0.06,
    /** A pointer that has stopped this long (s) before release throws nothing; shorter pauses fade it. */
    pauseForgiveness: 0.12,
    /** Seconds of history searched for a swirling path. */
    swirlWindow: 0.4,
    /** Radians swept around the path's centroid before it counts as a swirl at all… */
    minSwirlSweep: 0.9,
    /** …and at which it counts in full. */
    fullSwirlSweep: 4,
    /** Path points closer to the centroid than this (scene units) are jitter, not orbit. */
    minSwirlRadius: 0.3,
    /** Pointer speed → launch speed. The pointer crosses the table far faster than a die should. */
    throwGain: 0.4,
    /** Fraction of the orbit's tangential speed (`|ω|·R`, pointer units) added to a swirling launch. */
    swirlBoost: 0.3,
    /** Horizontal launch speed cap (u/s). The engine itself caps at 80. */
    maxLaunchSpeed: 36,
    /** Upward launch speed cap (u/s): a high lob, not a launch into the rafters. */
    maxLoftSpeed: 14,
    /** Downward launch speed cap (u/s). */
    maxSlamSpeed: 12,
    /** Extra upward speed per unit of launch speed directed away from the camera. */
    loftGain: 0.25,
    /** Swirl rate (rad/s) → die spin. */
    spinGain: 0.6,
    /** Tumble: rad/s of rolling spin per u/s of launch speed (a die rolling off its face). */
    tumbleGain: 0.35,
    /** Spin cap (rad/s). The engine caps at 80. */
    maxSpin: 45,
    /** Below this launch speed the die is simply let go. */
    minLaunchSpeed: 0.4,
    /** Launch speed (u/s) from which a throw is "high energy" and earns the whoosh / glow cue. */
    energeticSpeed: 14,
};

export interface ThrowTuning {
    trailWindow: number;
    recencyTau: number;
    pauseForgiveness: number;
    swirlWindow: number;
    minSwirlSweep: number;
    fullSwirlSweep: number;
    minSwirlRadius: number;
    throwGain: number;
    swirlBoost: number;
    maxLaunchSpeed: number;
    maxLoftSpeed: number;
    maxSlamSpeed: number;
    loftGain: number;
    spinGain: number;
    tumbleGain: number;
    maxSpin: number;
    minLaunchSpeed: number;
    energeticSpeed: number;
}

/**
 * A rolling buffer of recent pointer positions. Keeps `horizon` seconds, which
 * must cover the longest window anything reads (the swirl window).
 */
export class PointerTrail {
    readonly samples: TrailSample[] = [];

    constructor(private readonly horizon = 0.6) {}

    push(t: number, p: Vec3): void {
        const last = this.samples[this.samples.length - 1];
        // A frame that did not advance the clock adds nothing but a divide by zero.
        if (last && t <= last.t) return;
        this.samples.push({ t, x: p.x, y: p.y, z: p.z });
        const cutoff = t - this.horizon;
        let drop = 0;
        while (drop < this.samples.length - 2 && this.samples[drop + 1]!.t < cutoff) drop++;
        if (drop > 0) this.samples.splice(0, drop);
    }

    clear(): void {
        this.samples.length = 0;
    }
}

export interface ReleaseResult {
    /** Launch velocity (u/s). */
    velocity: Vec3;
    /** Launch spin (rad/s, world axes). */
    spin: Vec3;
    /** `mass * velocity`: what `applyImpulse` takes. */
    impulse: Vec3;
    /** `inertia * spin`: what `applyTorqueImpulse` takes. */
    torque: Vec3;
    /** Total launch speed (u/s). */
    speed: number;
    spinRate: number;
    /** The swirl strength that fed in, 0..1. */
    swirl: number;
    /** False when the throw is too weak to bother the engine with. */
    launched: boolean;
}

/** True when a release is energetic enough for the whoosh / glow cue. */
export function isEnergeticThrow(
    result: Pick<ReleaseResult, 'speed'>,
    tuning: ThrowTuning = THROW_TUNING
): boolean {
    return result.speed >= tuning.energeticSpeed;
}
