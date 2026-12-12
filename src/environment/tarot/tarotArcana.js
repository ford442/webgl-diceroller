/**
 * The major arcana the tarot deck deals (`TarotDeck.drawCard`): names, a seeded deal order,
 * a generated face per card and the deal animation. Loaded on the first draw, not at boot.
 */
import * as THREE from 'three';
import { createSeededRng } from '../../core/SeededRng.js';

const MAJOR_ARCANA = [
    'The Fool',
    'The Magician',
    'The High Priestess',
    'The Empress',
    'The Emperor',
    'The Hierophant',
    'The Lovers',
    'The Chariot',
    'Strength',
    'The Hermit',
    'Wheel of Fortune',
    'Justice',
    'The Hanged Man',
    'Death',
    'Temperance',
    'The Devil',
    'The Tower',
    'The Star',
    'The Moon',
    'The Sun',
    'Judgement',
    'The World',
];
const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
const toRoman = (n) => (n < 12 ? ROMAN[n] : `X${ROMAN[n - 10]}`);

/** A seeded shuffle: the session deals a fixed order (no Math.random under environment/). */
export function shuffledArcana() {
    const rng = createSeededRng(0x54617203);
    const cards = MAJOR_ARCANA.slice();
    for (let i = cards.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    return cards;
}

const arcanaTextures = new Map();

export function getArcanaTexture(name) {
    const cached = arcanaTextures.get(name);
    if (cached) return cached;
    const index = MAJOR_ARCANA.indexOf(name);
    const rng = createSeededRng(0x54617300 + index);
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#e8dcc5';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#3a2a12';
    ctx.lineWidth = 4;
    ctx.strokeRect(16, 16, canvas.width - 32, canvas.height - 32);
    ctx.strokeStyle = '#a07a2c';
    ctx.lineWidth = 2;
    ctx.strokeRect(26, 26, canvas.width - 52, canvas.height - 52);

    ctx.fillStyle = '#222';
    ctx.textAlign = 'center';
    ctx.font = 'bold 26px serif';
    ctx.fillText(toRoman(index), canvas.width / 2, 58);
    ctx.font = `bold ${name.length > 14 ? 20 : 24}px serif`;
    ctx.fillText(name.toUpperCase(), canvas.width / 2, canvas.height - 40);

    // A simple seeded emblem: a ring of rays around a disc.
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const rays = 6 + Math.floor(rng() * 10);
    ctx.strokeStyle = '#7a5a1c';
    ctx.lineWidth = 3;
    for (let i = 0; i < rays; i++) {
        const a = (i / rays) * Math.PI * 2;
        const r0 = 46;
        const r1 = 70 + rng() * 30;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        ctx.stroke();
    }
    ctx.fillStyle = `hsl(${Math.floor(rng() * 360)}, 45%, 42%)`;
    ctx.beginPath();
    ctx.arc(cx, cy, 40, 0, Math.PI * 2);
    ctx.fill();

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    arcanaTextures.set(name, texture);
    return texture;
}

const DEAL_SECONDS = 0.8;
const DEALT_SPOT = { x: -2.1, z: 0.3 };

/**
 * Deal the next card face up beside the deck (replacing the last one dealt). Visual only:
 * the card has no collider (it is thinner than a die's rounding). Returns its name.
 * @param {{ group: import('three').Group | null, parts: any, animate: ((dt: number) => void) | null, state: any }} deck
 */
export function dealCard(deck) {
    const { group, parts, state } = deck;
    if (!group || !parts) return null;
    state.order ??= shuffledArcana();
    state.count = (state.count ?? 0) + 1;
    const name = state.order[(state.count - 1) % state.order.length];
    const { cardGeometry, backMaterial, edgeMaterial, deckThickness, cardThickness } = parts;
    if (state.card) {
        group.remove(state.card);
        state.card.userData.face?.dispose?.();
    }
    const face = new THREE.MeshStandardMaterial({
        map: getArcanaTexture(name),
        roughness: 0.8,
        metalness: 0.1,
    });
    // Face down to start (+Y shows the back), turned face up during the deal.
    const card = new THREE.Mesh(cardGeometry, [
        edgeMaterial,
        edgeMaterial,
        backMaterial,
        face,
        edgeMaterial,
        edgeMaterial,
    ]);
    card.name = 'tarotDrawnCard';
    card.castShadow = true;
    card.userData.face = face;
    group.add(card);
    state.card = card;

    const top = deckThickness + cardThickness / 2;
    const pose = (k) => {
        const e = k * k * (3 - 2 * k);
        card.position.set(
            DEALT_SPOT.x * e,
            top * (1 - e) + cardThickness / 2 + Math.sin(k * Math.PI) * 1.4,
            DEALT_SPOT.z * e
        );
        card.rotation.set(0, -0.15 * e, Math.PI * e, 'YXZ');
    };
    let t = 0;
    pose(0);
    deck.animate = (dt) => {
        t = Math.min(1, t + dt / DEAL_SECONDS);
        pose(t);
        if (t >= 1) deck.animate = null;
    };
    return name;
}
