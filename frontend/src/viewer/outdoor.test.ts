import assert from "node:assert/strict";
import { test } from "node:test";
import type { Floor, OutdoorArea, Room, Vec2 } from "../model.ts";
import { gateSpans, newFloor, outdoorGround } from "../model.ts";
import { GeoBuffer, LineBuffer } from "./geo.ts";
import { pushGate, pushOutdoor } from "./outdoor.ts";

function fenced(gates: OutdoorArea["gates"]): { floor: Floor; fence: OutdoorArea } {
  const fence: OutdoorArea = { id: "f", type: "fence", points: [[0, 0], [10, 0], [10, 6], [0, 6]], gates };
  return { floor: { ...newFloor("eg", "Garden", 0), outdoor: [fence] }, fence };
}

/** x and z of every vertex in a buffer. */
function xz(buf: GeoBuffer): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < buf.p.length; i += 3) out.push([buf.p[i], buf.p[i + 2]]);
  return out;
}

test("a gate sits on its edge, clamped into it (#818)", () => {
  const { fence } = fenced([
    { id: "g1", edge: 0, at: 5, width: 1 },
    // too wide and too close to the corner: kept inside the 6 m edge
    { id: "g2", edge: 1, at: 0, width: 9 },
  ]);
  const [a, b] = gateSpans(fence);
  assert.deepEqual([a.s0, a.s1], [4.5, 5.5]);
  assert.ok(b.s0 >= 0.05 - 1e-9 && b.s1 <= 5.95 + 1e-9 && b.s1 - b.s0 > 5.8);
  // an open fence has no closing edge to put a gate in
  assert.equal(gateSpans({ ...fence, open: true, gates: [{ id: "g", edge: 3, at: 3, width: 1 }] }).length, 0);
});

test("the fence leaves the gate's gap free, with a post on either side (#818)", () => {
  const { floor } = fenced([{ id: "g1", edge: 0, at: 5, width: 1 }]);
  const buf = new GeoBuffer();
  const lines = new LineBuffer();
  pushOutdoor(buf, lines, floor);
  const onEdge = xz(buf).filter(([, z]) => Math.abs(z) < 0.1);
  // nothing stands in the gap but the two gate posts at its ends
  assert.ok(onEdge.every(([x]) => x <= 4.56 || x >= 5.44));
  assert.ok(onEdge.some(([x]) => Math.abs(x - 4.5) < 0.06) && onEdge.some(([x]) => Math.abs(x - 5.5) < 0.06));
  // the rails stop at the gap as well
  for (let i = 0; i < lines.p.length; i += 6) {
    const [x0, , z0, x1, , z1] = lines.p.slice(i, i + 6);
    if (Math.abs(z0) < 0.01 && Math.abs(z1) < 0.01) assert.ok(Math.max(x0, x1) <= 4.5 + 1e-6 || Math.min(x0, x1) >= 5.5 - 1e-6);
  }
});

/** Top-rail segments of a balcony (the cyan line at railing height), as [x0, z0, x1, z1]. */
function railTops(floor: Floor): number[][] {
  const lines = new LineBuffer();
  pushOutdoor(new GeoBuffer(), lines, floor);
  const out: number[][] = [];
  for (let i = 0; i < lines.p.length; i += 6) {
    const [x0, y0, z0, x1, y1, z1] = lines.p.slice(i, i + 6);
    if (y0 > 0.5 && Math.abs(y0 - y1) < 1e-6 && Math.hypot(x1 - x0, z1 - z0) > 1) out.push([x0, z0, x1, z1]);
  }
  return out;
}

test("a balcony has no railing where it leans on the house, also across two rooms or a covered patio (#1393)", () => {
  const room = (id: string, pts: Vec2[]): Room => ({ id, name: id, area_id: null, points: pts, floor_material: "wood" });
  // a deck 6 m wide in front of z = 0, the house behind it at z < 0
  const deck: OutdoorArea = { id: "b", type: "balcony", points: [[0, 0], [6, 0], [6, 4], [0, 4]] };
  const base = newFloor("eg", "EG", 0);
  const backEdge = (r: number[]) => Math.abs(r[1]) < 0.01 && Math.abs(r[3]) < 0.01;
  // one room behind the whole edge: no railing there (as before, #253)
  const one = railTops({ ...base, rooms: [room("r", [[0, -5], [6, -5], [6, 0], [0, 0]])], outdoor: [deck] });
  assert.equal(one.length, 3);
  assert.ok(!one.some(backEdge));
  // two rooms meeting behind the middle of the edge, a little gap between them
  const two = railTops({ ...base, rooms: [room("a", [[-2, -5], [2.9, -5], [2.9, 0], [-2, 0]]), room("c", [[3.2, -5], [8, -5], [8, 0], [3.2, 0]])], outdoor: [deck] });
  assert.ok(!two.some(backEdge));
  // a room on the left and a covered patio (terrace) behind the rest
  const patio: OutdoorArea = { id: "t", type: "terrace", points: [[2, -3], [6, -3], [6, 0], [2, 0]] };
  const mixed = railTops({ ...base, rooms: [room("a", [[-3, -5], [2, -5], [2, 0], [-3, 0]])], outdoor: [deck, patio] });
  assert.ok(!mixed.some(backEdge));
  assert.equal(mixed.length, 3);
  // the deck pushed a metre into the house: its back edge lies inside the room
  const deep: OutdoorArea = { ...deck, points: [[0, -1], [6, -1], [6, 4], [0, 4]] };
  const inside = railTops({ ...base, rooms: [room("r", [[-1, -5], [7, -5], [7, 0], [-1, 0]])], outdoor: [deep] });
  assert.ok(!inside.some((r) => Math.abs(r[1] + 1) < 0.01 && Math.abs(r[3] + 1) < 0.01));
  // free-standing: railing all round; standing on a terrace does not take the railing away
  assert.equal(railTops({ ...base, outdoor: [deck] }).length, 4);
  const under: OutdoorArea = { id: "t", type: "terrace", points: [[-1, -1], [7, -1], [7, 5], [-1, 5]] };
  assert.equal(railTops({ ...base, outdoor: [under, deck] }).length, 4);
});

test("a gate swings into the fenced area, or out of it (#818)", () => {
  const { floor, fence } = fenced([{ id: "g1", edge: 0, at: 5, width: 1 }]);
  const span = gateSpans(fence)[0];
  const shut = new GeoBuffer();
  pushGate(shut, floor, fence, span, 0);
  assert.ok(xz(shut).every(([, z]) => Math.abs(z) < 0.05));
  const open = new GeoBuffer();
  pushGate(open, floor, fence, span, 1);
  // the area lies at z > 0: the open leaf reaches about a metre into it, from its hinge at x 4.5
  const zs = xz(open).map(([, z]) => z);
  assert.ok(Math.max(...zs) > 0.9 && Math.min(...zs) > -0.05);
  assert.ok(xz(open).every(([x]) => x < 4.6));
  const out = new GeoBuffer();
  pushGate(out, floor, { ...fence, gates: [{ ...span.gate, outward: true }] }, { ...span, gate: { ...span.gate, outward: true } }, 1);
  assert.ok(Math.min(...xz(out).map(([, z]) => z)) < -0.9);
});

test("a sliding gate runs along the fence, beside the gap (#818)", () => {
  const { floor, fence } = fenced([{ id: "g1", edge: 0, at: 5, width: 2, kind: "slide" }]);
  const span = gateSpans(fence)[0];
  const open = new GeoBuffer();
  pushGate(open, floor, fence, span, 1);
  const xs = xz(open).map(([x]) => x);
  // shut it fills 4 … 6; open it stands at 2 … 4, a few centimetres inside the fence
  assert.ok(Math.max(...xs) <= 4.05 && Math.min(...xs) >= 1.95);
  assert.ok(xz(open).every(([, z]) => z > 0.02 && z < 0.15));
});

test("a hedge on falling ground reaches down to the lawn under it, so no underside shows (#1262)", () => {
  // a lawn 10 x 6 that falls 0.8 m towards its z = 6 edge, with a hedge standing on its low half
  const lawn: OutdoorArea = { id: "l", type: "lawn", points: [[0, 0], [10, 0], [10, 6], [0, 6]], slope: 0.8, slope_dir: "z" };
  const hedge: OutdoorArea = { id: "h", type: "hedge", points: [[1, 4], [9, 4], [9, 4.5], [1, 4.5]], height: 1.2 };
  const floor: Floor = { ...newFloor("eg", "Garden", 0), outdoor: [lawn, hedge] };
  const ground = Math.min(...hedge.points.map(([x, z]) => outdoorGround(floor, x, z)));
  assert.ok(ground < -0.55, `the lawn under the hedge falls to ${ground}`);

  const buf = new GeoBuffer();
  pushOutdoor(buf, new LineBuffer(), floor);
  const ys: number[] = [];
  for (let i = 0; i < buf.p.length; i += 3) {
    const x = buf.p[i];
    const z = buf.p[i + 2];
    if (x >= 0.9 && x <= 9.1 && z >= 3.9 && z <= 4.6) ys.push(buf.p[i + 1]);
  }
  assert.ok(ys.length > 0);
  // the hedge's foot sits in the lawn, not above it: no underside can show from the low side
  assert.ok(Math.min(...ys) <= ground, `hedge foot ${Math.min(...ys)} should reach ${ground}`);
  // and the hedge still stands its full height over its own ground (nothing was pulled down with the foot)
  assert.ok(Math.max(...ys) - Math.min(...ys) > 1.2);

  // lifted by hand it keeps its own height and floats where it was put, instead of filling down to the lawn (#1303)
  const lifted = new GeoBuffer();
  pushOutdoor(lifted, new LineBuffer(), { ...floor, outdoor: [lawn, { ...hedge, offset: 1 }] });
  const up: number[] = [];
  for (let i = 0; i < lifted.p.length; i += 3) if (lifted.p[i] >= 0.9 && lifted.p[i] <= 9.1 && lifted.p[i + 2] >= 3.9 && lifted.p[i + 2] <= 4.6) up.push(lifted.p[i + 1]);
  assert.ok(Math.max(...up) - Math.min(...up) < 1.35, `a lifted hedge is ${Math.max(...up) - Math.min(...up)} m high`);
});

test("a terrace lifted above the ground has an underside, one on the ground has none (#1490)", () => {
  const deck: OutdoorArea = { id: "d", type: "terrace", points: [[0, 0], [6, 0], [6, 4], [0, 4]] };
  const floor: Floor = { ...newFloor("ug", "Basement", 0), outdoor: [deck] };
  // triangles whose three corners lie at one height and that face down (normal y < 0)
  const facingDown = (f: Floor) => {
    const buf = new GeoBuffer();
    pushOutdoor(buf, new LineBuffer(), f);
    let n = 0;
    for (let i = 0; i + 8 < buf.p.length; i += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = Array.from(buf.p.slice(i, i + 9));
      if (Math.abs(ay - by) > 1e-6 || Math.abs(ay - cy) > 1e-6) continue;
      if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) < 0) n++;
    }
    return n;
  };
  assert.equal(facingDown(floor), 0);
  assert.ok(facingDown({ ...floor, outdoor: [{ ...deck, offset: 2.6 }] }) >= 2);
});

test("a terrace with thickness extends downwards by that thickness", () => {
  const floor: Floor = {
    ...newFloor("eg", "Garden", 0),
    outdoor: [
      { id: "t1", type: "terrace", points: [[0, 0], [4, 0], [4, 4], [0, 4]], thickness: 0.5 },
    ],
  };
  const buf = new GeoBuffer();
  const lines = new LineBuffer();
  pushOutdoor(buf, lines, floor);
  const ys: number[] = [];
  for (let i = 1; i < buf.p.length; i += 3) ys.push(buf.p[i]);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  assert.ok(Math.abs(maxY - -0.08) < 1e-4);
  assert.ok(Math.abs(minY - -0.58) < 1e-4);
  assert.ok(Math.abs(maxY - minY - 0.5) < 1e-4);
});

test("a driveway with thickness extends downwards by that thickness", () => {
  const floor: Floor = {
    ...newFloor("eg", "Garden", 0),
    outdoor: [
      { id: "d1", type: "driveway", points: [[0, 0], [4, 0], [4, 4], [0, 4]], thickness: 0.2 },
    ],
  };
  const buf = new GeoBuffer();
  const lines = new LineBuffer();
  pushOutdoor(buf, lines, floor);
  const ys: number[] = [];
  for (let i = 1; i < buf.p.length; i += 3) ys.push(buf.p[i]);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  // Default ground -0.2, OUTDOOR_TOP.driveway is 0.02 => top is -0.18
  // With thickness 0.2 => bottom is -0.18 - 0.2 = -0.38
  assert.ok(Math.abs(maxY - -0.18) < 1e-4);
  assert.ok(Math.abs(minY - -0.38) < 1e-4);
  assert.ok(Math.abs(maxY - minY - 0.2) < 1e-4);
});

test("a fence with a low wall (muretto) draws the wall under the fence and leaves gate gaps open", () => {
  const fence: OutdoorArea = {
    id: "f",
    type: "fence",
    points: [[0, 0], [10, 0], [10, 6], [0, 6]],
    height: 1.2,
    wall: true,
    wall_height: 0.4,
    gates: [{ id: "g1", edge: 0, at: 5, width: 2 }],
  };
  const floor: Floor = { ...newFloor("eg", "Garden", 0), outdoor: [fence] };
  const buf = new GeoBuffer();
  const lines = new LineBuffer();
  pushOutdoor(buf, lines, floor);

  // In the gap of the gate along edge 0 (x between 4 and 6, z ~ 0), no wall prism is drawn
  const wallTrisInGap = [];
  for (let i = 0; i < buf.p.length; i += 9) {
    const xs = [buf.p[i], buf.p[i + 3], buf.p[i + 6]];
    const ys = [buf.p[i + 1], buf.p[i + 4], buf.p[i + 7]];
    const zs = [buf.p[i + 2], buf.p[i + 5], buf.p[i + 8]];
    const midX = (xs[0] + xs[1] + xs[2]) / 3;
    const midZ = (zs[0] + zs[1] + zs[2]) / 3;
    // Inside the gate gap: x between 4.1 and 5.9, near z = 0
    if (midX > 4.1 && midX < 5.9 && Math.abs(midZ) < 0.2) {
      // Any triangle that belongs to the wall (up to ground -0.2 + 0.4 = 0.2)
      if (Math.min(...ys) >= -0.21 && Math.max(...ys) <= 0.21) {
        wallTrisInGap.push(midX);
      }
    }
  }
  // The gate gap has NO wall triangles across it
  assert.equal(wallTrisInGap.length, 0);

  // But outside the gap (e.g. x between 1 and 3, z ~ 0), the wall is present up to y = -0.2 + 0.4 = 0.2
  const wallTrisOutside = [];
  for (let i = 0; i < buf.p.length; i += 9) {
    const xs = [buf.p[i], buf.p[i + 3], buf.p[i + 6]];
    const ys = [buf.p[i + 1], buf.p[i + 4], buf.p[i + 7]];
    const zs = [buf.p[i + 2], buf.p[i + 5], buf.p[i + 8]];
    const midX = (xs[0] + xs[1] + xs[2]) / 3;
    const midZ = (zs[0] + zs[1] + zs[2]) / 3;
    if (midX > 1 && midX < 3 && Math.abs(midZ) < 0.2) {
      if (Math.max(...ys) <= 0.21) {
        wallTrisOutside.push(midX);
      }
    }
  }
  assert.ok(wallTrisOutside.length > 0);
});

test("a balcony treats height as total protection height and hides railing when wall_height reaches height", () => {
  const b1: OutdoorArea = {
    id: "b1",
    type: "balcony",
    points: [[0, 0], [4, 0], [4, 2], [0, 2]],
    wall: true,
    wall_height: 0.4,
    height: 1.0,
  };
  const floor1: Floor = { ...newFloor("eg", "Floor", 0), outdoor: [b1] };
  const buf1 = new GeoBuffer();
  const lines1 = new LineBuffer();
  pushOutdoor(buf1, lines1, floor1);

  const ys1: number[] = [];
  for (let i = 1; i < buf1.p.length; i += 3) ys1.push(buf1.p[i]);
  // Slab top is -0.2 + 0.02 = -0.18; muretto top is -0.18 + 0.4 = 0.22
  assert.ok(Math.abs(Math.max(...ys1) - 0.22) < 1e-4);
  const lineYs1: number[] = [];
  for (let i = 1; i < lines1.p.length; i += 3) lineYs1.push(lines1.p[i]);
  // Railing fills the remainder up to total height 1.0: -0.18 + 1.0 = 0.82
  assert.ok(Math.abs(Math.max(...lineYs1) - 0.82) < 1e-4);

  // Muretto-only balcony: wall_height === total height (0.9)
  const b2: OutdoorArea = {
    id: "b2",
    type: "balcony",
    points: [[0, 0], [4, 0], [4, 2], [0, 2]],
    wall: true,
    wall_height: 0.9,
    height: 0.9,
  };
  const floor2: Floor = { ...newFloor("eg", "Floor", 0), outdoor: [b2] };
  const buf2 = new GeoBuffer();
  const lines2 = new LineBuffer();
  pushOutdoor(buf2, lines2, floor2);

  const ys2: number[] = [];
  for (let i = 1; i < buf2.p.length; i += 3) ys2.push(buf2.p[i]);
  const wallTop2 = -0.18 + 0.9;
  assert.ok(Math.abs(Math.max(...ys2) - wallTop2) < 1e-4);
  const lineYs2: number[] = [];
  for (let i = 1; i < lines2.p.length; i += 3) lineYs2.push(lines2.p[i]);
  // No railing above the muretto top
  assert.ok(Math.max(...lineYs2) <= wallTop2 + 1e-4);
});

test("a balcony supports per-edge modes (none, wall_full, wall_default, rail_only) and legacy no_rail", () => {
  const b: OutdoorArea = {
    id: "b3",
    type: "balcony",
    points: [[0, 0], [4, 0], [4, 2], [0, 2]],
    wall: true,
    wall_height: 0.4,
    height: 1.0,
    edge_guards: ["none", "wall_full", "wall_default", "rail_only"],
  };
  const floor: Floor = { ...newFloor("eg", "Floor", 0), outdoor: [b] };
  const buf = new GeoBuffer();
  const lines = new LineBuffer();
  pushOutdoor(buf, lines, floor);

  const maxWallYOnEdge = (pred: (x: number, z: number) => boolean) => {
    let maxY = -999;
    for (let i = 0; i < buf.p.length; i += 9) {
      const midX = (buf.p[i] + buf.p[i + 3] + buf.p[i + 6]) / 3;
      const midZ = (buf.p[i + 2] + buf.p[i + 5] + buf.p[i + 8]) / 3;
      const y = Math.max(buf.p[i + 1], buf.p[i + 4], buf.p[i + 7]);
      if (pred(midX, midZ) && y > -0.15) maxY = Math.max(maxY, y);
    }
    return maxY;
  };
  const maxLineYOnEdge = (pred: (x: number, z: number) => boolean) => {
    let maxY = -999;
    for (let i = 0; i < lines.p.length; i += 6) {
      const midX = (lines.p[i] + lines.p[i + 3]) / 2;
      const midZ = (lines.p[i + 2] + lines.p[i + 5]) / 2;
      const y = Math.max(lines.p[i + 1], lines.p[i + 4]);
      if (pred(midX, midZ) && y > -0.15) maxY = Math.max(maxY, y);
    }
    return maxY;
  };

  // Edge 0 (z ~ 0, x in 0.5..3.5): "none" -> no wall, no rail
  assert.equal(maxWallYOnEdge((x, z) => x > 0.5 && x < 3.5 && Math.abs(z) < 0.2), -999);
  assert.equal(maxLineYOnEdge((x, z) => x > 0.5 && x < 3.5 && Math.abs(z) < 0.2), -999);

  // Edge 1 (x ~ 4, z in 0.3..1.7): "wall_full" -> muretto up to totalH (-0.18 + 1.0 = 0.82), no rail above
  assert.ok(Math.abs(maxWallYOnEdge((x, z) => Math.abs(x - 4) < 0.2 && z > 0.3 && z < 1.7) - 0.82) < 1e-4);

  // Edge 2 (z ~ 2, x in 0.5..3.5): "wall_default" -> muretto up to wall_height (-0.18 + 0.4 = 0.22), no rail above
  assert.ok(Math.abs(maxWallYOnEdge((x, z) => x > 0.5 && x < 3.5 && Math.abs(z - 2) < 0.2) - 0.22) < 1e-4);
  assert.ok(maxLineYOnEdge((x, z) => x > 0.5 && x < 3.5 && Math.abs(z - 2) < 0.2) <= 0.22 + 1e-4);

  // Edge 3 (x ~ 0, z in 0.3..1.7): "rail_only" -> no wall, railing up to 0.82
  assert.equal(maxWallYOnEdge((x, z) => Math.abs(x) < 0.2 && z > 0.3 && z < 1.7), -999);
  assert.ok(Math.abs(maxLineYOnEdge((x, z) => Math.abs(x) < 0.2 && z > 0.3 && z < 1.7) - 0.82) < 1e-4);

  // Legacy no_rail compatibility
  const legacy: OutdoorArea = { ...b, edge_guards: undefined, no_rail: [true, false, false, false] };
  const bufL = new GeoBuffer();
  const linesL = new LineBuffer();
  pushOutdoor(bufL, linesL, { ...newFloor("eg", "Floor", 0), outdoor: [legacy] });
  let legacyEdge0Tris = 0;
  for (let i = 0; i < bufL.p.length; i += 9) {
    const midX = (bufL.p[i] + bufL.p[i + 3] + bufL.p[i + 6]) / 3;
    const midZ = (bufL.p[i + 2] + bufL.p[i + 5] + bufL.p[i + 8]) / 3;
    const y = Math.max(bufL.p[i + 1], bufL.p[i + 4], bufL.p[i + 7]);
    if (midX > 0.5 && midX < 3.5 && Math.abs(midZ) < 0.2 && y > -0.15) legacyEdge0Tris++;
  }
  assert.equal(legacyEdge0Tris, 0);
});

test("a balcony muretto extends strictly inward with default thickness 0.1 and custom thickness, even on curves", () => {
  // Rectangular balcony [0..4] x [0..2]: muretto must never protrude outside [0..4] x [0..2]
  const rect: OutdoorArea = {
    id: "b_in",
    type: "balcony",
    points: [[0, 0], [4, 0], [4, 2], [0, 2]],
    wall: true,
    wall_height: 0.5,
    height: 1.0,
  };
  const buf = new GeoBuffer();
  const lines = new LineBuffer();
  pushOutdoor(buf, lines, { ...newFloor("eg", "Floor", 0), outdoor: [rect] });
  for (let i = 0; i < buf.p.length; i += 3) {
    assert.ok(buf.p[i] >= -1e-4 && buf.p[i] <= 4 + 1e-4, `x out of bounds: ${buf.p[i]}`);
    assert.ok(buf.p[i + 2] >= -1e-4 && buf.p[i + 2] <= 2 + 1e-4, `z out of bounds: ${buf.p[i + 2]}`);
  }
  // Railing sits centered on top of the 0.1 m muretto (at 0.05 inward from edge)
  const railXs = new Set<number>();
  for (let i = 0; i < lines.p.length; i += 6) {
    if (Math.abs(lines.p[i + 1] - 0.82) < 1e-3 && Math.abs(lines.p[i + 4] - 0.82) < 1e-3) {
      railXs.add(Math.round(lines.p[i] * 1000) / 1000);
      railXs.add(Math.round(lines.p[i + 3] * 1000) / 1000);
    }
  }
  assert.ok(railXs.has(0.05) && railXs.has(3.95));

  // Curved semi-circular balcony (CW winding to also verify orientation invariance) with custom wall_thickness 0.25
  const curvePts: Vec2[] = [[0, 0]];
  for (let k = 0; k <= 12; k++) {
    const a = (Math.PI * k) / 12;
    curvePts.push([Math.cos(a) * 3, Math.sin(a) * 3]);
  }
  const curved: OutdoorArea = {
    id: "b_curve",
    type: "balcony",
    points: curvePts,
    wall: true,
    wall_height: 0.6,
    wall_thickness: 0.25,
    height: 0.6,
  };
  const bufC = new GeoBuffer();
  const linesC = new LineBuffer();
  pushOutdoor(bufC, linesC, { ...newFloor("eg", "Floor", 0), outdoor: [curved] });
  // Every vertex above the slab must lie within radius <= 3 (no outward spikes/protrusions)
  for (let i = 0; i < bufC.p.length; i += 3) {
    if (bufC.p[i + 1] > -0.15) {
      const r = Math.hypot(bufC.p[i], bufC.p[i + 2]);
      assert.ok(r <= 3 + 1e-4, `curved muretto protruded outside radius 3: ${r}`);
    }
  }
});
