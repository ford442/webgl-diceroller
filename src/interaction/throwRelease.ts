/**
 * The release half of a tactile throw: trail in, launch velocity / spin / impulses out. Split from
 * `throwKinematics.ts` (tuning, trail, cue test) so it loads behind `import()` after boot and
 * stays out of the entry chunk; `WasmDieGrab.ts` preloads it.
 */
import {
    THROW_TUNING,
    isEnergeticThrow,
    type ReleaseResult,
    type ThrowTuning,
    type TrailSample,
    type Vec3,
} from './throwKinematics.js';

const ZERO: Vec3 = { x: 0, y: 0, z: 0 };

/**
 * Recency-weighted mean velocity over the last `window` seconds before `now`.
 * Each segment between two samples counts by its duration and by how recent it
 * is, so a brief pause at the end dilutes a flick instead of erasing it.
 */
export function weightedVelocity(
    samples: readonly TrailSample[],
    now: number,
    window: number = THROW_TUNING.trailWindow,
    tau: number = THROW_TUNING.recencyTau
): Vec3 {
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let sw = 0;
    for (let i = 1; i < samples.length; i++) {
        const a = samples[i - 1]!;
        const b = samples[i]!;
        // Only history up to `now`: a segment past it is the future, not the throw.
        if (b.t < now - window || b.t > now + 1e-9) continue;
        const dt = b.t - a.t;
        if (dt <= 1e-5) continue;
        const age = Math.max(0, now - (a.t + b.t) / 2);
        const w = dt * Math.exp(-age / tau);
        sx += ((b.x - a.x) / dt) * w;
        sy += ((b.y - a.y) / dt) * w;
        sz += ((b.z - a.z) / dt) * w;
        sw += w;
    }
    if (sw <= 0) return { ...ZERO };
    return { x: sx / sw, y: sy / sw, z: sz / sw };
}

/**
 * The velocity a die leaves the hand with: the recency-weighted flick, read as it was
 * *before* any pause at the end, then faded by how long the pointer then sat still. A brief
 * hesitation before the button comes up costs a fraction of the throw; a deliberate stop
 * (`pauseForgiveness`) still ends it.
 */
export function releaseVelocity(
    samples: readonly TrailSample[],
    now: number,
    tuning: ThrowTuning = THROW_TUNING
): Vec3 {
    // "Still" is relative to how hard the pointer was just moving.
    let peak = 0;
    for (let i = 1; i < samples.length; i++) {
        const a = samples[i - 1]!;
        const b = samples[i]!;
        const dt = b.t - a.t;
        if (dt <= 1e-5 || b.t < now - tuning.trailWindow - tuning.pauseForgiveness) continue;
        peak = Math.max(peak, Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / dt);
    }
    const stillBelow = Math.max(0.5, peak * 0.1);

    let stallStart = now;
    for (let i = samples.length - 1; i >= 1; i--) {
        const a = samples[i - 1]!;
        const b = samples[i]!;
        const dt = b.t - a.t;
        if (dt <= 1e-5) continue;
        if (Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / dt >= stillBelow) break;
        stallStart = a.t;
    }
    const stall = Math.max(0, now - stallStart);
    const keep = Math.max(0, 1 - stall / tuning.pauseForgiveness);
    const v = weightedVelocity(samples, stallStart, tuning.trailWindow, tuning.recencyTau);
    return { x: v.x * keep, y: v.y * keep, z: v.z * keep };
}

export interface SwirlAnalysis {
    /** Angular velocity of the path about its centroid, rad/s (right-handed, world axes). */
    omega: Vec3;
    /** Mean distance of the path from its centroid, scene units. */
    radius: number;
    /** Radians swept about the centroid over the window. */
    sweep: number;
    /** 0 (a straight flick) .. 1 (a committed swirl). */
    strength: number;
}

const NO_SWIRL: SwirlAnalysis = { omega: { ...ZERO }, radius: 0, sweep: 0, strength: 0 };

function smoothstep(lo: number, hi: number, x: number): number {
    const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
    return t * t * (3 - 2 * t);
}

/**
 * How much, and which way, the recent pointer path circles. A straight path
 * passes through its own centroid, so `r ∥ v` and `cross(r, v)` is zero: only a
 * curve registers.
 */
export function analyzeSwirl(
    samples: readonly TrailSample[],
    now: number,
    tuning: ThrowTuning = THROW_TUNING
): SwirlAnalysis {
    const window = samples.filter((s) => s.t >= now - tuning.swirlWindow);
    if (window.length < 4) return NO_SWIRL;

    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const s of window) {
        cx += s.x;
        cy += s.y;
        cz += s.z;
    }
    cx /= window.length;
    cy /= window.length;
    cz /= window.length;

    const minR2 = tuning.minSwirlRadius * tuning.minSwirlRadius;
    let ox = 0;
    let oy = 0;
    let oz = 0;
    let radiusSum = 0;
    let wSum = 0;
    for (let i = 1; i < window.length; i++) {
        const a = window[i - 1]!;
        const b = window[i]!;
        const dt = b.t - a.t;
        if (dt <= 1e-5) continue;
        const rx = (a.x + b.x) / 2 - cx;
        const ry = (a.y + b.y) / 2 - cy;
        const rz = (a.z + b.z) / 2 - cz;
        const r2 = rx * rx + ry * ry + rz * rz;
        if (r2 < minR2) continue;
        const vx = (b.x - a.x) / dt;
        const vy = (b.y - a.y) / dt;
        const vz = (b.z - a.z) / dt;
        // ω = (r × v) / |r|², weighted by the segment's duration.
        ox += ((ry * vz - rz * vy) / r2) * dt;
        oy += ((rz * vx - rx * vz) / r2) * dt;
        oz += ((rx * vy - ry * vx) / r2) * dt;
        radiusSum += Math.sqrt(r2) * dt;
        wSum += dt;
    }
    if (wSum <= 0) return NO_SWIRL;

    const omega = { x: ox / wSum, y: oy / wSum, z: oz / wSum };
    const rate = Math.hypot(omega.x, omega.y, omega.z);
    const span = window[window.length - 1]!.t - window[0]!.t;
    const sweep = rate * span;
    return {
        omega,
        radius: radiusSum / wSum,
        sweep,
        strength: smoothstep(tuning.minSwirlSweep, tuning.fullSwirlSweep, sweep),
    };
}

export interface ReleaseOptions {
    /** The body's mass; its impulse is `mass * launch velocity`. */
    mass: number;
    /** Scalar moment of inertia; the torque impulse is `inertia * spin`. */
    inertia: number;
    /** Horizontal unit vector the camera looks along; "away from the camera" is the loft direction. */
    viewForward?: Vec3 | null;
    tuning?: ThrowTuning;
}

function clampLength(v: Vec3, max: number): void {
    const len = Math.hypot(v.x, v.y, v.z);
    if (len > max && len > 0) {
        const k = max / len;
        v.x *= k;
        v.y *= k;
        v.z *= k;
    }
}

/** What a die should leave the hand with, from the pointer trail up to `now`. */
export function computeRelease(
    samples: readonly TrailSample[],
    now: number,
    { mass, inertia, viewForward = null, tuning = THROW_TUNING }: ReleaseOptions
): ReleaseResult {
    const pointer = releaseVelocity(samples, now, tuning);
    const swirl = analyzeSwirl(samples, now, tuning);

    // Orbital momentum: a swirl adds speed along the way the die is already going.
    const horizontalSpeed = Math.hypot(pointer.x, pointer.z);
    if (swirl.strength > 0 && horizontalSpeed > 1e-3) {
        const rate = Math.hypot(swirl.omega.x, swirl.omega.y, swirl.omega.z);
        const boost = tuning.swirlBoost * swirl.strength * rate * swirl.radius;
        pointer.x += (pointer.x / horizontalSpeed) * boost;
        pointer.z += (pointer.z / horizontalSpeed) * boost;
    }

    const velocity: Vec3 = {
        x: pointer.x * tuning.throwGain,
        y: pointer.y * tuning.throwGain,
        z: pointer.z * tuning.throwGain,
    };

    // Horizontal cap first, then loft on top of what survives it.
    const h = Math.hypot(velocity.x, velocity.z);
    if (h > tuning.maxLaunchSpeed) {
        velocity.x *= tuning.maxLaunchSpeed / h;
        velocity.z *= tuning.maxLaunchSpeed / h;
    }
    if (viewForward) {
        const away = velocity.x * viewForward.x + velocity.z * viewForward.z;
        if (away > 0) velocity.y += away * tuning.loftGain;
    }
    velocity.y = Math.min(tuning.maxLoftSpeed, Math.max(-tuning.maxSlamSpeed, velocity.y));

    // Spin: the swirl's own rotation, plus the tumble of a body leaving the hand (ŷ × v).
    const spin: Vec3 = {
        x: swirl.omega.x * swirl.strength * tuning.spinGain + velocity.z * tuning.tumbleGain,
        y: swirl.omega.y * swirl.strength * tuning.spinGain,
        z: swirl.omega.z * swirl.strength * tuning.spinGain - velocity.x * tuning.tumbleGain,
    };
    clampLength(spin, tuning.maxSpin);

    const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
    const spinRate = Math.hypot(spin.x, spin.y, spin.z);
    const launched = speed >= tuning.minLaunchSpeed;
    if (!launched) {
        return {
            velocity: { ...ZERO },
            spin: { ...ZERO },
            impulse: { ...ZERO },
            torque: { ...ZERO },
            speed: 0,
            spinRate: 0,
            swirl: swirl.strength,
            launched: false,
        };
    }
    return {
        velocity,
        spin,
        impulse: { x: velocity.x * mass, y: velocity.y * mass, z: velocity.z * mass },
        torque: { x: spin.x * inertia, y: spin.y * inertia, z: spin.z * inertia },
        speed,
        spinRate,
        swirl: swirl.strength,
        launched: true,
    };
}

interface BodyLike {
    scale?: Vec3;
    userData?: { physicsPreset?: { mass?: number }; dynamicMass?: number };
    geometry?: {
        boundingBox: { min: Vec3; max: Vec3 } | null;
        computeBoundingBox(): void;
    };
}

/**
 * Mass and a scalar inertia for turning a launch velocity / spin into the impulse and
 * torque impulse the engine takes. The engine integrates from its own hull inertia; this
 * is the same box estimate `estimateInertiaScalar` uses, so spin lands in the right range.
 */
export function releaseBodyProperties(mesh: BodyLike): { mass: number; inertia: number } {
    const mass = mesh.userData?.physicsPreset?.mass ?? mesh.userData?.dynamicMass ?? 5;
    let sizeSq = 0;
    const geometry = mesh.geometry;
    if (geometry) {
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        const box = geometry.boundingBox;
        if (box) {
            const k = mesh.scale ?? { x: 1, y: 1, z: 1 };
            sizeSq =
                ((box.max.x - box.min.x) * k.x) ** 2 +
                ((box.max.y - box.min.y) * k.y) ** 2 +
                ((box.max.z - box.min.z) * k.z) ** 2;
        }
    }
    if (sizeSq === 0) sizeSq = 12; // a 2-unit cube
    return { mass, inertia: (mass * sizeSq) / 18 };
}

// --- Throw cue --------------------------------------------------------------

const THROW_GLOW_SECONDS = 0.5;
const THROW_GLOW_COLOR = 0xffb066;

interface GlowLight {
    color: { setHex(hex: number): unknown };
    intensity: number;
    position: { copy(v: Vec3): unknown };
}

let glow: { object: { position: Vec3 }; age: number; peak: number } | null = null;

/**
 * The cue for a high-energy release: a whoosh, and a brief warm glow on the (shared) levitation
 * light that follows the die. Audio and motion preference are injected so this stays DOM-free.
 */
export const throwCue = {
    trigger(
        args: {
            object: { position: Vec3 };
            release: Pick<ReleaseResult, 'speed'> & { point: Vec3 };
            light: GlowLight | null;
            levitating: boolean;
        },
        deps: { play: (opts: Record<string, unknown>) => void; reducedMotion: boolean }
    ): void {
        const { object, release, light, levitating } = args;
        if (!isEnergeticThrow(release)) return;
        const energy = Math.min(1, release.speed / THROW_TUNING.maxLaunchSpeed);
        deps.play({
            surface: 'whoosh',
            volume: 0.14 + energy * 0.3,
            // A faster throw cuts higher.
            pitch: 0.85 + energy * 0.5,
            position: release.point,
        });
        if (deps.reducedMotion || !light || levitating) return;
        glow = { object, age: 0, peak: 1 + energy * 2.5 };
    },

    /** Advance the glow; a levitation that began meanwhile owns the light. */
    update(deltaTime: number, light: GlowLight | null, levitating: boolean): void {
        if (!glow || !light) return;
        glow.age += deltaTime;
        const t = glow.age / THROW_GLOW_SECONDS;
        if (t >= 1 || levitating) {
            if (!levitating) light.intensity = 0;
            glow = null;
            return;
        }
        light.color.setHex(THROW_GLOW_COLOR);
        light.intensity = glow.peak * (1 - t) * (1 - t);
        light.position.copy(glow.object.position);
    },

    cancel(): void {
        glow = null;
    },
};
