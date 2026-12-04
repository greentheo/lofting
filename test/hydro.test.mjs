// Hydrostatics against shapes whose answers are known in closed form.

import assert from 'node:assert/strict';
import test from 'node:test';

import { sectionBelow, hydrostatics, floatAt, WATER } from '../js/hydro.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

/** A box barge: L long, B wide, D deep, keel at z = 0. */
function box(L, B, D, n = 5) {
  return Array.from({ length: n }, (_, i) => ({
    x: (L * i) / (n - 1),
    points: [{ y: 0, z: 0 }, { y: B / 2, z: 0 }, { y: B / 2, z: D }],
  }));
}

/** A V-bottom prism: the side runs out at y = k z. */
function vee(L, k, D) {
  return [0, L / 2, L].map((x) => ({ x, points: [{ y: 0, z: 0 }, { y: k * D, z: D }] }));
}

test('a half section below the water: area, centroid and breadth', () => {
  const r = sectionBelow([{ y: 0, z: 0 }, { y: 10, z: 0 }, { y: 10, z: 20 }], 6);
  near(r.area, 60, 1e-9, 'half area');
  near(r.zc, 3, 1e-9, 'centroid half the draft');
  near(r.b, 10, 1e-9, 'half-breadth');
  const v = sectionBelow([{ y: 0, z: 0 }, { y: 8, z: 16 }], 10);
  near(v.area, 0.5 * 10 * 5, 1e-9, 'triangle');
  near(v.zc, (2 / 3) * 10, 1e-9, 'triangle centroid two-thirds up');
  near(v.b, 5, 1e-9, 'vee half-breadth');
});

test('a box barge: volume, buoyancy centres and BM in closed form', () => {
  const L = 120, B = 48, D = 20, T = 6;
  const h = hydrostatics(box(L, B, D), T);
  near(h.volume, L * B * T, 1e-6, 'volume');
  near(h.displacement, (L * B * T / 1728) * WATER.fresh, 1e-6, 'pounds');
  near(h.lcb, L / 2, 1e-9, 'LCB amidships');
  near(h.kb, T / 2, 1e-9, 'KB half the draft');
  near(h.bm, (B * B) / (12 * T), 1e-6, 'BM = B^2 / 12T');
  near(h.waterplane, L * B, 1e-6, 'waterplane');
  near(h.perInch, (L * B / 1728) * WATER.fresh, 1e-9, 'pounds per inch');
  near(h.cb, 1, 1e-9, 'a box has a block coefficient of 1');
  near(h.Lwl, L, 1e-9, 'Lwl'); near(h.Bwl, B, 1e-9, 'Bwl');
});

test('a vee prism: area grows as the square of the draft', () => {
  const L = 100, k = 1.5, T = 8;
  const h = hydrostatics(vee(L, k, 20), T);
  near(h.volume, k * T * T * L, 1e-6, 'volume');
  near(h.kb, (2 / 3) * T, 1e-9, 'KB two-thirds of the draft');
  // I = L (2kT)^3 / 12, V = k T^2 L
  near(h.bm, ((2 * k * T) ** 3 / 12) / (k * T * T), 1e-6, 'BM');
  near(h.cb, 0.5, 1e-9, 'a vee fills half its box');
});

test('floating: the waterline that carries the weight, and swamping past the sheer', () => {
  const s = box(120, 48, 20);
  const w = 300;
  const f = floatAt(s, w);
  near(f.displacement, w, 1e-6, 'weight in = displacement out');
  near(f.T, (w / WATER.fresh) * 1728 / (120 * 48), 1e-6, 'draft');
  near(f.freeboard, 20 - f.T, 1e-9, 'freeboard');
  assert.equal(f.swamped, false);
  const salt = floatAt(s, w, { water: 'salt' });
  assert.ok(salt.T < f.T, 'floats higher in salt water');
  const sunk = floatAt(s, 1e6);
  assert.equal(sunk.swamped, true);
});

test('a raked transom: the waterline ends where the transom meets the water', () => {
  // A box whose aft end rakes: at z the transom stands at x = z / 2.
  const s = box(120, 48, 20).slice(1);
  s.unshift({ x: 0, end: 'aft', points: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 24, z: 0 }, { x: 10, y: 24, z: 20 }] });
  const h = hydrostatics(s, 6);
  near(h.Lwl, 120 - 3, 1e-9, 'Lwl from the transom at the waterline');
});
