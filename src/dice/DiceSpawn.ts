import * as THREE from 'three';
import { getWasmEngine, loadHullForDie } from '../wasm/PhysicsBridge.js';
import { TABLE_SURFACE_Y } from '../core/SceneMetrics.js';
import { spawnedDice, clearSpawnedDice, allocateAudioBodyId } from './DiceState.js';
import { getDieSides, isUsingWasmPhysics, estimateInertiaScalar } from './DicePhysicsPresets.js';
import { presetForShape } from 'dice-core/wasm/physicsPresets';
import { acquireDiceMesh, ensureDressedTemplate, releaseDiceMesh } from './DiceModels.js';
import { getDieShape } from './DiceSetRuntime.js';

/** @typedef {import('../types/dice').SpawnedDie} SpawnedDie */

/** Gap left under a resting die so it starts just touching the table. */
const REST_CLEARANCE = 0.005;
const REST_SPACING = 2.4;
const REST_COLUMNS = 6;

const _up = new THREE.Vector3(0, 1, 0);
const _down = new THREE.Vector3(0, -1, 0);
const _v = new THREE.Vector3();

/** Grid slot for die `index` of `count`, centred on the dice zone. */
const restingSlot = (index: number, count: number) => {
    const cols = Math.min(REST_COLUMNS, Math.max(1, count));
    const rows = Math.ceil(count / cols);
    const col = index % cols;
    const row = Math.floor(index / cols);
    const inRow = row === rows - 1 ? count - row * cols : cols;
    return {
        x: (col - (inRow - 1) / 2) * REST_SPACING,
        z: (row - (rows - 1) / 2) * REST_SPACING,
    };
};

/**
 * Orientation that lays a die flat with its highest face reading up. A d4
 * reads its bottom face, so that face goes down instead.
 */
const restingQuaternion = (template: any, type: string, out: THREE.Quaternion) => {
    out.identity();
    const normals: THREE.Vector3[] | undefined = template?.userData?.faceNormals;
    const values: number[] | undefined = template?.userData?.faceValues;
    if (!normals?.length || !values?.length) return out;
    let best = 0;
    for (let i = 1; i < normals.length; i++) if ((values[i] ?? 0) > (values[best] ?? 0)) best = i;
    const normal = normals[best];
    if (!normal) return out;
    return out.setFromUnitVectors(_v.copy(normal).normalize(), type === 'd4' ? _down : _up);
};

/** Lowest world-space Y of the die geometry at the mesh's rotation/scale, origin at 0. */
const lowestLocalY = (template: any, mesh: THREE.Object3D) => {
    const pos = template?.geometry?.attributes?.position;
    if (!pos) return -1;
    let min = Infinity;
    for (let i = 0; i < pos.count; i++) {
        _v.fromBufferAttribute(pos, i).multiply(mesh.scale).applyQuaternion(mesh.quaternion);
        if (_v.y < min) min = _v.y;
    }
    return Number.isFinite(min) ? min : -1;
};

/**
 * @param {import('three').Scene} scene
 * @param {unknown} world unused — kept for call-site compatibility
 * @param {Record<string, number> | Array<string | SpawnedDie> | null} [config]
 */
export const spawnObjects = (scene: any, world: any, config: any = null) => {
    // No physics engine, no dice: every spawn path (initial load, and later
    // UI-driven updateDiceSet() calls) funnels through here, so guarding only
    // the call site in LoadingTiers.js would still let a dice-count change
    // spawn static, non-simulated meshes once WASM is unavailable.
    if (!isUsingWasmPhysics()) return;

    let diceToSpawn = [];
    if (config && !Array.isArray(config)) {
        Object.keys(config).forEach((type) => {
            const count = config[type];
            for (let i = 0; i < count; i++) diceToSpawn.push({ type });
        });
    } else if (Array.isArray(config)) {
        diceToSpawn = config.map((entry) => (typeof entry === 'string' ? { type: entry } : entry));
    } else {
        diceToSpawn = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20'].map((type) => ({ type }));
    }

    diceToSpawn.forEach((spec, index) => {
        const type = spec.type;
        // A derived type (dF, d100) has no mesh of its own — it rides its shape's
        // hull, and physics only ever hears about the shape.
        const shape = getDieShape(type);
        const template = ensureDressedTemplate(type);
        if (!template) return;

        const mesh = acquireDiceMesh(type);
        if (!mesh) return;

        // Lay the set out at rest on the velvet: a centred grid, each die
        // flat on a face (highest value up), its lowest vertex on the
        // tabletop. Nothing drops or scatters on load; dice move on a throw.
        const { x, z } = restingSlot(index, diceToSpawn.length);
        restingQuaternion(template, type, mesh.quaternion);
        const y = TABLE_SURFACE_Y + REST_CLEARANCE - lowestLocalY(template, mesh);
        mesh.position.set(x, y, z);
        mesh.updateMatrixWorld(true);

        scene.add(mesh);

        const physicsPreset = presetForShape(shape);

        const audioBodyId = allocateAudioBodyId();
        const inertiaScalar = estimateInertiaScalar(template.geometry, physicsPreset.mass);

        mesh.userData.isDie = true;
        mesh.userData.physicsPreset = physicsPreset;

        let wasmId = null;
        if (isUsingWasmPhysics()) {
            const engine = getWasmEngine();
            const sides = getDieSides(shape);
            wasmId = engine.addDie(sides, x, y, z);
            if (!(wasmId >= 0)) {
                // The engine refused the body (MAX_DICE, or a non-finite pose).
                // A mesh with no body can never settle, so it must not join
                // spawnedDice — that is a roll that waits forever (#341).
                console.warn(`[Dice] engine rejected a ${type} (addDie → ${wasmId}); not spawned.`);
                releaseDiceMesh(scene, type, mesh);
                return;
            }
            engine.setDieMaterial(wasmId, physicsPreset.friction, physicsPreset.rollingFriction);
            engine.setDieDrag(wasmId, physicsPreset.dragFactor ?? 0);
            loadHullForDie(wasmId, sides);
            engine.setDieTransform(
                wasmId,
                mesh.position.x,
                mesh.position.y,
                mesh.position.z,
                mesh.quaternion.x,
                mesh.quaternion.y,
                mesh.quaternion.z,
                mesh.quaternion.w
            );
        }

        spawnedDice.push({
            mesh,
            type,
            wasmId,
            physicsPreset,
            audioBodyId,
            inertiaScalar,
            role: spec.role ?? null,
            groupIndex: spec.groupIndex ?? 0,
            dieIndex: spec.dieIndex ?? index,
            explode: spec.explode === true,
        });
    });
};

export const replaceDiceSet = (scene: any, world: any, specs: any) => {
    clearDice(scene, world);
    spawnObjects(scene, world, specs);
};

export const clearDice = (scene: any, _world: any) => {
    const engine = isUsingWasmPhysics() ? getWasmEngine() : null;
    spawnedDice.forEach((die) => {
        releaseDiceMesh(scene, die.type, die.mesh);
        if (engine && die.wasmId != null) engine.removeDie(die.wasmId);
    });
    clearSpawnedDice();
};

export const updateDiceSet = (scene: any, world: any, targetCounts: any) => {
    if (!targetCounts || typeof targetCounts !== 'object') return;

    const currentCounts: Record<string, number> = {};
    spawnedDice.forEach((d) => {
        currentCounts[d.type] = (currentCounts[d.type] || 0) + 1;
    });

    Object.keys(targetCounts).forEach((type) => {
        const target = targetCounts[type];
        const current = currentCounts[type] || 0;
        const diff = target - current;

        if (diff > 0) {
            const toAdd = [];
            for (let i = 0; i < diff; i++) toAdd.push(type);
            spawnObjects(scene, world, toAdd);
        } else if (diff < 0) {
            let toRemove = Math.abs(diff);
            for (let i = spawnedDice.length - 1; i >= 0; i--) {
                if (toRemove === 0) break;
                const die = spawnedDice[i];
                if (!die || die.type !== type) continue;
                if (isUsingWasmPhysics() && die.wasmId != null) {
                    getWasmEngine().removeDie(die.wasmId);
                }
                releaseDiceMesh(scene, die.type, die.mesh);
                spawnedDice.splice(i, 1);
                toRemove--;
            }
        }
    });
};

export const syncAllDiceToWasm = () => {
    if (!isUsingWasmPhysics()) return;

    const engine = getWasmEngine();
    engine.clearAllDice();

    spawnedDice.forEach((die) => {
        // The shape wins over whatever preset the die was spawned with: a set
        // that re-shaped this key clears it, and a stale preset would simulate
        // the hull this die no longer has.
        const shape = getDieShape(die.type);
        const sides = getDieSides(shape);
        const physicsPreset = die.physicsPreset ?? presetForShape(shape);
        die.physicsPreset = physicsPreset;
        die.wasmId = engine.addDie(
            sides,
            die.mesh.position.x,
            die.mesh.position.y,
            die.mesh.position.z
        );
        engine.setDieMaterial(die.wasmId, physicsPreset.friction, physicsPreset.rollingFriction);
        engine.setDieDrag(die.wasmId, physicsPreset.dragFactor ?? 0);
        loadHullForDie(die.wasmId, sides);

        engine.setDieTransform(
            die.wasmId,
            die.mesh.position.x,
            die.mesh.position.y,
            die.mesh.position.z,
            die.mesh.quaternion.x,
            die.mesh.quaternion.y,
            die.mesh.quaternion.z,
            die.mesh.quaternion.w
        );
    });
};

/**
 * Resolves once every spawned die's body is visible in the engine's published
 * ids. In-process that is immediate; on the worker the proxy hands out ids
 * before the worker has run `addDie`, so a throw or a settle check issued
 * right after a spawn can see last frame's table. Spawn → registered → throw
 * is the chain share-URL replay and notation rolls await (#341).
 *
 * Never rejects: after `timeoutMs` it warns and resolves, and the roll's
 * settle watch then reports `missingBodies` rather than waiting forever.
 */
export const whenDiceRegistered = async ({ timeoutMs = 3000, pollMs = 16 } = {}) => {
    if (!isUsingWasmPhysics()) return true;
    const engine = getWasmEngine();
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const wanted = spawnedDice.map((die) => die.wasmId).filter((id) => id != null);
        const published = new Set(Array.from(engine.getDieIds(), (id) => Math.round(id)));
        if (
            engine.getDieCount() === wanted.length &&
            wanted.every((id) => published.has(id as number))
        ) {
            return true;
        }
        if (Date.now() >= deadline) {
            console.warn(
                `[Dice] engine has ${engine.getDieCount()} bodies for ${wanted.length} spawned dice ` +
                    `after ${timeoutMs} ms (ids ${wanted.join(',')} vs ${[...published].join(',')})`
            );
            return false;
        }
        await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
};
