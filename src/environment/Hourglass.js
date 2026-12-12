import * as THREE from 'three';
import { createProp, materials, mesh, STATIC_MATERIAL } from './propKit.js';

const _quat = new THREE.Quaternion();

export function createHourglass(
    scene,
    physicsWorld,
    position = { x: -12, y: -1.75, z: -8 },
    rotationY = 0
) {
    const radius = 0.6;
    const height = 2.0;
    const plateHeight = 0.1;

    // Fraction of the sand in the local -Y bulb (it starts all run through).
    let lowerFill = 1;
    let lowerSand;
    let upperSand;
    let stream;

    const result = createProp(scene, physicsWorld, {
        name: 'Hourglass',
        position,
        rotation: rotationY,
        colliders: [
            {
                type: 'cylinder',
                radius,
                halfHeight: height / 2,
                materialTag: STATIC_MATERIAL.WOOD,
            },
        ],
        build({ group }) {
            const woodMat = materials.wood();
            const glassMat = new THREE.MeshPhysicalMaterial({
                color: 0xffffff,
                metalness: 0.1,
                roughness: 0.1,
                transmission: 0.9,
                transparent: true,
                thickness: 0.1,
                ior: 1.5,
            });
            const sandMat = new THREE.MeshStandardMaterial({
                color: 0xeedd82,
                roughness: 1.0,
            });

            const plateGeo = new THREE.CylinderGeometry(radius, radius, plateHeight, 6);
            group.add(mesh(plateGeo, woodMat, { position: { y: height / 2 - plateHeight / 2 } }));
            group.add(mesh(plateGeo, woodMat, { position: { y: -height / 2 + plateHeight / 2 } }));

            const rodGeo = new THREE.CylinderGeometry(0.05, 0.05, height - plateHeight * 2, 8);
            for (let i = 0; i < 3; i++) {
                const angle = ((Math.PI * 2) / 3) * i;
                const rDist = radius * 0.8;
                group.add(
                    mesh(rodGeo, woodMat, {
                        position: {
                            x: Math.cos(angle) * rDist,
                            z: Math.sin(angle) * rDist,
                        },
                    })
                );
            }

            const glassH = (height - plateHeight * 2) / 2 - 0.05;
            const coneGeo = new THREE.ConeGeometry(radius * 0.7, glassH, 32);

            const topBulb = mesh(coneGeo, glassMat, {
                rotation: { x: Math.PI },
                position: { y: glassH / 2 },
            });
            group.add(topBulb);

            const botBulb = mesh(coneGeo, glassMat, { position: { y: -glassH / 2 } });
            group.add(botBulb);

            // Sand in both bulbs, each a cone standing on its own plate. `update` pours from
            // whichever bulb is uppermost in the world into the other, so the hourglass is a
            // real timer: flip it (its action, or toss it over) and it runs again.
            const sandH = glassH * 0.5;
            const sandGeo = new THREE.ConeGeometry(radius * 0.7 * 0.5, sandH, 32);
            sandGeo.translate(0, sandH / 2, 0); // base at the origin, apex toward the neck
            const plateY = -glassH;
            lowerSand = mesh(sandGeo, sandMat, { position: { y: plateY } });
            upperSand = mesh(sandGeo, sandMat, {
                position: { y: -plateY },
                rotation: { x: Math.PI },
            });
            group.add(lowerSand, upperSand);
            stream = mesh(new THREE.CylinderGeometry(0.02, 0.02, glassH, 8), sandMat, {
                position: { y: 0 },
            });
            group.add(stream);
            applySand();
        },
    });

    const RUN_SECONDS = 60;
    const _up = new THREE.Vector3();

    function applySand() {
        if (!lowerSand || !upperSand) return;
        const lo = Math.max(lowerFill, 0.001);
        const hi = Math.max(1 - lowerFill, 0.001);
        // A cone's volume goes with the cube of its scale.
        lowerSand.scale.setScalar(Math.cbrt(lo));
        upperSand.scale.setScalar(Math.cbrt(hi));
        lowerSand.visible = lowerFill > 0.002;
        upperSand.visible = lowerFill < 0.998;
    }

    const update = (deltaTime) => {
        if (!stream) return;
        // Local +Y in world space: which bulb is on top right now.
        _up.set(0, 1, 0).applyQuaternion(result.group.getWorldQuaternion(_quat));
        const upright = _up.y;
        let running = false;
        if (Math.abs(upright) > 0.35) {
            const towardLower = upright > 0 ? 1 : -1;
            const next = Math.min(
                1,
                Math.max(0, lowerFill + (towardLower * deltaTime) / RUN_SECONDS)
            );
            running = next !== lowerFill;
            lowerFill = next;
            if (running) applySand();
        }
        stream.visible = running;
    };

    return { ...result, update, getSandFraction: () => lowerFill };
}
