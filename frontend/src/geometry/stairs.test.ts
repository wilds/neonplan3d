import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_STAIR, STAIR_SHAPES, STAIR_SIZES, convexHull, stairConfig, stairLayout, stairNormalGoing, stairOpening, stairOpeningInPlan, stairSizeForGoing, type StairConfig } from "./stairs.ts";

const cfg = (patch: Partial<StairConfig> = {}): StairConfig => ({ ...DEFAULT_STAIR, ...patch });
const area = (ring: [number, number][]) => Math.abs(ring.reduce((s, p, i) => s + p[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * p[1], 0) / 2);

test("stairConfig fills in defaults and rejects nonsense", () => {
  assert.deepEqual(stairConfig({}), DEFAULT_STAIR);
  const c = stairConfig({ stair: { shape: "spiral", turn: "left", steps: 99, run_width: -1, rail: "both" } });
  assert.equal(c.shape, "spiral");
  assert.equal(c.turn, "left");
  assert.equal(c.steps, 40);
  assert.equal(c.run_width, null);
  assert.equal(c.rail, "both");
  assert.equal(stairConfig({ stair: { shape: "zigzag" as never } }).shape, "straight");
});

test("every shape has one tread per riser, rising evenly to the full height", () => {
  for (const shape of STAIR_SHAPES) {
    const [w, d] = STAIR_SIZES[shape];
    const layout = stairLayout(cfg({ shape }), w, d, 2.8);
    assert.equal(layout.treads.length, layout.steps, shape);
    assert.ok(Math.abs(layout.treads.at(-1)!.top - 2.8) < 1e-9, shape);
    assert.ok(Math.abs(layout.rise - 2.8 / layout.steps) < 1e-9, shape);
    for (const t of layout.treads) assert.ok(t.poly.length >= 3 && area(t.poly) > 0.005, `${shape}: tread has an area`);
  }
});

test("treads stay inside the footprint", () => {
  for (const shape of STAIR_SHAPES) {
    const [w, d] = STAIR_SIZES[shape];
    for (const turn of ["left", "right"] as const) {
      for (const t of stairLayout(cfg({ shape, turn }), w, d, 2.8).treads) {
        for (const [x, z] of t.poly) assert.ok(Math.abs(x) <= w / 2 + 1e-6 && Math.abs(z) <= d / 2 + 1e-6, `${shape} ${turn}: ${x},${z}`);
      }
    }
  }
});

test("turned stairs keep their area: treads plus landings cover the flights", () => {
  const [w, d] = [2.2, 2.8];
  const total = (shape: StairConfig["shape"]) => stairLayout(cfg({ shape, run_width: 1 }), w, d, 2.8).treads.reduce((s, t) => s + area(t.poly), 0);
  // L and quarter turn: two strips 1 m wide forming an L
  const l = 1 * d + 1 * (w - 1);
  assert.ok(Math.abs(total("l") - l) < 1e-6);
  assert.ok(Math.abs(total("quarter") - l) < 1e-6);
});

test("a left turn mirrors a right turn", () => {
  const right = stairLayout(cfg({ shape: "l" }), 2.2, 2.8, 2.8);
  const left = stairLayout(cfg({ shape: "l", turn: "left" }), 2.2, 2.8, 2.8);
  const xsRight = right.treads.flatMap((t) => t.poly.map((p) => p[0])).sort((a, b) => a - b);
  const xsLeft = left.treads.flatMap((t) => t.poly.map((p) => -p[0])).sort((a, b) => a - b);
  assert.deepEqual(xsLeft.map((v) => v.toFixed(6)), xsRight.map((v) => v.toFixed(6)));
});

test("stairs going down fall from the floor to the full depth", () => {
  const layout = stairLayout(cfg({ down: true }), 1, 3.2, 2.6);
  assert.ok(layout.treads[0].top < 0);
  assert.ok(Math.abs(layout.treads.at(-1)!.top + 2.6) < 1e-9);
});

test("the opening lies over the top of the stair only, not over its foot", () => {
  const layout = stairLayout(cfg(), 1, 4, 2.8);
  const opening = stairOpening(layout, 2.8, false);
  const zs = opening.map((p) => p[1]);
  assert.ok(Math.min(...zs) <= -1.99, "reaches the top end");
  assert.ok(Math.max(...zs) < 1.9, "leaves the foot closed");
  assert.ok(area(opening) < 4 * 1);
  // going down, the opening is in the stair's own floor at its top (front) end
  const down = stairOpening(stairLayout(cfg({ down: true }), 1, 4, 2.8), 2.8, true);
  assert.ok(Math.max(...down.map((p) => p[1])) >= 1.99);
});

test("the opening follows the item into the plan", () => {
  const ring = stairOpeningInPlan({ x: 10, z: 5, rotation: 90, w: 1, d: 4, h: 2.8, stair: {} });
  for (const [x, z] of ring) assert.ok(x >= 7.99 && x <= 12.01 && z >= 4.49 && z <= 5.51, `${x},${z}`);
});

test("convex hull", () => {
  const hull = convexHull([[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0.5]]);
  assert.equal(hull.length, 4);
});

test("the opening can cover the whole stair or nothing", () => {
  const layout = stairLayout(cfg({ down: true }), 1, 4, 2.8);
  const zs = (ring: [number, number][]) => ring.map((p) => p[1]);
  // by headroom a stair going down leaves its lower end under the floor; "full" opens all of it
  assert.ok(Math.min(...zs(stairOpening(layout, 2.8, true))) > -1.9);
  const full = stairOpening(layout, 2.8, true, "full");
  assert.ok(Math.min(...zs(full)) <= -1.99 && Math.max(...zs(full)) >= 1.99);
  assert.deepEqual(stairOpening(layout, 2.8, true, "none"), []);
  assert.equal(stairConfig({ stair: { opening: "full" } }).opening, "full");
  assert.equal(stairConfig({ stair: { opening: "wide" as never } }).opening, "headroom");
  assert.deepEqual(stairOpeningInPlan({ x: 0, z: 0, rotation: 0, w: 1, d: 4, h: 2.8, stair: { opening: "none" } }), []);
});

test("custom flight lengths vary the landing and turn height", () => {
  const low = stairLayout(cfg({ shape: "l", first_steps: 3, second_steps: 9 }), 2.2, 2.8, 2.6);
  const high = stairLayout(cfg({ shape: "l", first_steps: 9, second_steps: 3 }), 2.2, 2.8, 2.6);
  assert.equal(low.first, 3);
  assert.equal(low.turn, 1);
  assert.equal(low.second, 9);
  assert.equal(low.steps, 13);
  assert.equal(low.treads.length, 13);
  const landingLow = low.treads.find((t) => t.landing)!;
  const landingHigh = high.treads.find((t) => t.landing)!;
  assert.ok(Math.abs(landingLow.top - (2.6 * 4) / 13) < 1e-9);
  assert.ok(Math.abs(landingHigh.top - (2.6 * 10) / 13) < 1e-9);
  assert.ok(landingHigh.top > landingLow.top);

  // overriding only one flight preserves the total step count
  const partial = stairLayout(cfg({ shape: "u", steps: 15, first_steps: 4 }), 2.2, 2.8, 2.8);
  assert.equal(partial.steps, 15);
  assert.equal(partial.first, 4);
  assert.equal(partial.turn, 1);
  assert.equal(partial.second, 10);
});

test("extended leading steps lengthen the first treads while keeping the footprint", () => {
  const layout = stairLayout(cfg({ shape: "straight", steps: 10, lead_steps: 2, lead_scale: 2 }), 1, 3.6, 2.0);
  const depths = layout.treads.map((t) => Math.abs(t.left[1][1] - t.left[0][1]));
  assert.ok(Math.abs(depths[0] - 0.6) < 1e-6);
  assert.ok(Math.abs(depths[1] - 0.6) < 1e-6);
  assert.ok(Math.abs(depths[2] - 0.3) < 1e-6);
  assert.ok(Math.abs(depths.reduce((a, b) => a + b, 0) - 3.6) < 1e-6);
});

test("stairConfig validates sloped build, 10x lead_scale, and outer/inner rail options", () => {
  const c = stairConfig({
    stair: { build: "sloped", first_steps: -3, second_steps: 100, lead_steps: 2, lead_scale: 9, rail: "outer", rail_first: true, rail_turn: false, rail_second: true },
  });
  assert.equal(c.build, "sloped");
  assert.equal(c.first_steps, 0);
  assert.equal(c.second_steps, 40);
  assert.equal(c.lead_steps, 2);
  assert.equal(c.lead_scale, 9);
  assert.equal(c.rail, "outer");
  assert.equal(c.rail_first, true);
  assert.equal(c.rail_turn, false);
  assert.equal(c.rail_second, true);
  assert.equal(stairConfig({ stair: { lead_scale: 25, rail: "inner" } }).lead_scale, 10);
  assert.equal(stairConfig({ stair: { rail: "inner" } }).rail, "inner");
});

test("asymmetric flight step counts keep equal normal step going and preserve slope when resized", () => {
  const base = cfg({ shape: "l", first_steps: 8, second_steps: 4, run_width: 1 });
  const size = stairSizeForGoing(base, 2.2, 3.0, 2.6, 0.25);
  assert.ok(Math.abs(size.d - (1 + 8 * 0.25)) < 1e-6);
  assert.ok(Math.abs(size.w - (1 + 4 * 0.25)) < 1e-6);
  const layout = stairLayout(base, size.w, size.d, 2.6);
  const d1 = Math.abs(layout.treads[0].left[1][1] - layout.treads[0].left[0][1]);
  const secondIdx = layout.first + layout.turn;
  const d2 = Math.abs(layout.treads[secondIdx].left[1][0] - layout.treads[secondIdx].left[0][0]);
  assert.ok(Math.abs(d1 - 0.25) < 1e-6);
  assert.ok(Math.abs(d2 - 0.25) < 1e-6);
  assert.ok(Math.abs(stairNormalGoing(base, size.w, size.d, 2.6) - 0.25) < 1e-6);
});

test("half-turn winder stair lets you choose 2, 4, or 6 winder steps", () => {
  for (const winderCount of [2, 4, 6] as const) {
    const l1 = stairLayout(cfg({ shape: "half", steps: 14, turn_steps: winderCount }), 2.0, 2.6, 2.6);
    assert.equal(l1.turn, winderCount);
    assert.equal(l1.first + l1.turn + l1.second, 14);
    assert.equal(l1.treads.length, 14);

    const l2 = stairLayout(cfg({ shape: "half", first_steps: 4, second_steps: 5, turn_steps: winderCount }), 2.0, 2.6, 2.6);
    assert.equal(l2.first, 4);
    assert.equal(l2.turn, winderCount);
    assert.equal(l2.second, 5);
    assert.equal(l2.steps, 9 + winderCount);
  }
  assert.equal(stairConfig({ stair: { turn_steps: 3 as 2 } }).turn_steps, null);
  assert.equal(stairConfig({ stair: { turn_steps: 4 } }).turn_steps, 4);
});
