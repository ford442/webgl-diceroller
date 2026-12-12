/**
 * Tabletop prop interaction (src/interaction/PropInteraction.ts + propRuntime.ts):
 * the registry, which props may be picked up, promotion of a static prop to one dynamic
 * box on its first drag (world pose kept, static colliders removed, undone on re-roll),
 * press-vs-drag, and which action a prop offers.
 */
import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
    wasm: true,
    nextDynamicId: 900,
    removedStatics: [] as number[],
    removedDynamics: [] as number[],
    dynamicSpecs: [] as any[],
    openedPanels: [] as string[],
    sounds: [] as any[],
}));

vi.mock('../../src/wasm/PhysicsBridge.js', () => ({
    isWasmAvailable: () => hoisted.wasm,
}));
vi.mock('../../src/core/StaticColliderBridge.js', () => ({
    createDynamicCollider: (_w: unknown, anchor: THREE.Object3D, spec: any) => {
        hoisted.dynamicSpecs.push(spec);
        const id = hoisted.nextDynamicId++;
        anchor.userData.wasmDynamicIds = [id];
        anchor.userData.isDynamicProp = true;
        anchor.userData.dynamicMass = spec.mass;
        return { wasmId: id };
    },
    destroyWasmStaticCollider: (id: number) => hoisted.removedStatics.push(id),
    destroyWasmDynamicCollider: (id: number) => hoisted.removedDynamics.push(id),
}));
vi.mock('../../src/environment/DynamicPropSync.js', () => ({
    setPropWasmKinematic: () => {},
    drivePropWasmTransform: () => {},
    applyWasmImpulseForProp: () => {},
}));
vi.mock('../../src/audio/DiceCollisionAudio.js', () => ({
    playPropImpact: (opts: unknown) => hoisted.sounds.push(opts),
}));
vi.mock('../../src/ui/panelPrefs.js', () => ({
    openPanel: (id: string) => {
        hoisted.openedPanels.push(id);
        return true;
    },
}));
vi.mock('../../src/dice/DiceState.js', () => ({ spawnedDice: [] }));

import {
    findTabletopProp,
    getTabletopProps,
    registerTabletopProp,
    unregisterTabletopProp,
    type TabletopProp,
} from '../../src/interaction/PropInteraction.js';
import {
    getPropAction,
    humanizeFactoryName,
    initPropRuntime,
    isPropGrabbable,
    movePress,
    pressProps,
    promotePropToDynamic,
    propHintText,
    releasePress,
} from '../../src/interaction/propRuntime.js';

const TABLE_Y = 1.0;

/** A small boxy prop standing on the felt at (x, z), with two static collider ids. */
function makeProp(scene: THREE.Scene, factory: string, x = 4, z = 2, size = 1) {
    const root = new THREE.Group();
    root.name = factory;
    root.position.set(x, TABLE_Y, z);
    root.rotation.y = 0.4;
    const box = new THREE.Mesh(new THREE.BoxGeometry(size, size * 2, size));
    box.position.y = size; // origin at the foot
    root.add(box);
    root.userData.wasmStaticIds = [11, 12];
    scene.add(root);
    root.updateMatrixWorld(true);
    return registerTabletopProp(root, factory, { result: { factory } })!;
}

describe('tabletop prop interaction', () => {
    let scene: THREE.Scene;
    let grabbed: Array<{ body: THREE.Object3D; point: THREE.Vector3 }>;
    let interactive: { mesh: THREE.Object3D; callback: () => void }[];
    const raycaster = new THREE.Raycaster();

    beforeEach(() => {
        for (const p of [...getTabletopProps()]) unregisterTabletopProp(p.root);
        hoisted.wasm = true;
        hoisted.removedStatics.length = 0;
        hoisted.removedDynamics.length = 0;
        hoisted.dynamicSpecs.length = 0;
        hoisted.openedPanels.length = 0;
        scene = new THREE.Scene();
        grabbed = [];
        interactive = [];
        initPropRuntime(scene, {
            raycaster,
            interactiveObjects: interactive,
            grabbableDiceMeshes: () => [],
            getHeld: () => null,
            grab: (body, point) => grabbed.push({ body, point }),
        });
    });

    it('names props for people', () => {
        expect(humanizeFactoryName('LeatherJournal')).toBe('Leather Journal');
        expect(humanizeFactoryName('DMScreen')).toBe('DM Screen');
        expect(propHintText(true, { label: 'Flip', run: () => {} })).toBe(
            'Drag to move · Click / E: Flip'
        );
        expect(propHintText(false, null)).toBe('Decoration');
    });

    it('registers once and finds a prop from any descendant', () => {
        const prop = makeProp(scene, 'Goblet');
        expect(registerTabletopProp(prop.root, 'Goblet')).toBe(prop);
        expect(findTabletopProp(prop.root.children[0])).toBe(prop);
        unregisterTabletopProp(prop.root);
        expect(findTabletopProp(prop.root.children[0])).toBeNull();
    });

    it('picks up small tabletop props only, and only with physics', () => {
        expect(isPropGrabbable(makeProp(scene, 'Goblet'))).toBe(true);
        expect(isPropGrabbable(makeProp(scene, 'DiceTower'))).toBe(false);
        expect(isPropGrabbable(makeProp(scene, 'Chest', 0, 0, 12))).toBe(false); // too big
        expect(isPropGrabbable(makeProp(scene, 'Rug', 0, 30))).toBe(false); // off the table
        hoisted.wasm = false;
        expect(isPropGrabbable(makeProp(scene, 'Apple', -3, 1))).toBe(false);
    });

    it('promotes on first pick-up: one dynamic box, same world pose, statics gone', () => {
        const prop = makeProp(scene, 'Goblet');
        const meshWorld = new THREE.Vector3();
        prop.root.children[0].getWorldPosition(meshWorld);

        const holder = promotePropToDynamic(prop)!;
        expect(holder).not.toBe(prop.root);
        expect(prop.body).toBe(holder);
        expect(prop.root.parent).toBe(holder);
        expect(hoisted.removedStatics).toEqual([11, 12]);
        expect(hoisted.dynamicSpecs).toHaveLength(1);
        const [spec] = hoisted.dynamicSpecs;
        expect(spec.type).toBe('box');
        expect(spec.halfExtents[0]).toBeCloseTo(0.5);
        expect(spec.halfExtents[1]).toBeCloseTo(1);
        // The holder sits at the bounds centre; the prop's meshes have not moved.
        expect(holder.position.y).toBeCloseTo(TABLE_Y + 1);
        const after = new THREE.Vector3();
        holder.updateMatrixWorld(true);
        prop.root.children[0].getWorldPosition(after);
        expect(after.distanceTo(meshWorld)).toBeLessThan(1e-6);
        // Promoting again is a no-op.
        expect(promotePropToDynamic(prop)).toBe(holder);
        expect(hoisted.dynamicSpecs).toHaveLength(1);

        // A layout re-roll takes the holder and its dynamic body away.
        const [dynamicId] = holder.userData.wasmDynamicIds;
        unregisterTabletopProp(prop.root);
        expect(hoisted.removedDynamics).toEqual([dynamicId]);
        expect(holder.parent).toBeNull();
    });

    it('a press is a click until it moves; a drag promotes and grabs', () => {
        const prop = makeProp(scene, 'Hourglass', 0, 0);
        const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
        camera.position.set(0, 10, 10);
        camera.lookAt(0, TABLE_Y + 1, 0);
        camera.updateMatrixWorld(true);
        const ndc = new THREE.Vector3(0, TABLE_Y + 1, 0).project(camera);
        raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);

        const run = vi.fn(() => 'done');
        prop.root.userData.propAction = { label: 'Flip', run };
        expect(pressProps([], ndc.x, ndc.y)).toBe(true);
        releasePress();
        expect(run).toHaveBeenCalledTimes(1);
        expect(grabbed).toHaveLength(0);

        expect(pressProps([], ndc.x, ndc.y)).toBe(true);
        movePress(ndc.x + 0.01, ndc.y); // under the threshold: still a press
        expect(grabbed).toHaveLength(0);
        movePress(ndc.x + 0.1, ndc.y);
        expect(grabbed).toHaveLength(1);
        expect(grabbed[0].body).toBe(prop.body);
        expect(prop.body.userData.isDynamicProp).toBe(true);
        releasePress(); // the drag consumed the press: no click
        expect(run).toHaveBeenCalledTimes(1);
    });

    it('offers its own action, then the factory table, then its click handler', () => {
        const bag = makeProp(scene, 'DiceBag');
        expect(getPropAction(bag)?.label).toBe('Open (dice sets)');
        getPropAction(bag)!.run();
        expect(hoisted.openedPanels).toEqual(['dice']);

        const bell = makeProp(scene, 'Bell', -4, -2);
        const ring = vi.fn();
        interactive.push({ mesh: bell.root, callback: ring });
        const action = getPropAction(bell)!;
        expect(action.label).toBe('Ring');
        action.run();
        expect(ring).toHaveBeenCalled();

        const quill = makeProp(scene, 'Quill', 6, 6);
        expect(getPropAction(quill)).toBeNull();
        const own = { label: 'Write', run: () => {} };
        quill.root.userData.propAction = own;
        expect(getPropAction(quill as TabletopProp)).toBe(own);
    });
});
