import {
  BufferGeometry,
  CanvasTexture,
  Float32BufferAttribute,
  Points,
  PointsMaterial,
} from "three";

const LEAF_COUNT = 90;

const PALETTE: [number, number, number][] = [
  [0.96, 0.62, 0.04], // Amber #f59e0b
  [0.92, 0.35, 0.05], // Orange #ea580c
  [0.86, 0.15, 0.15], // Crimson #dc2626
  [0.57, 0.25, 0.05], // Rust #92400e
  [0.52, 0.8, 0.09],  // Olive #84cc16
];

function makeLeafTexture(): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  // Pointed organic leaf silhouette
  ctx.moveTo(16, 2);
  ctx.bezierCurveTo(28, 8, 28, 22, 16, 28);
  ctx.bezierCurveTo(4, 22, 4, 8, 16, 2);
  ctx.fill();
  // Central stem
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(16, 26);
  ctx.lineTo(16, 31);
  ctx.stroke();

  const tex = new CanvasTexture(c);
  return tex;
}

export class Leaves {
  readonly points: Points;
  private readonly geometry: BufferGeometry;
  private readonly material: PointsMaterial;
  private readonly texture: CanvasTexture;
  private initialized = false;

  constructor() {
    this.geometry = new BufferGeometry();
    this.texture = makeLeafTexture();
    this.material = new PointsMaterial({
      size: 0.35,
      map: this.texture,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      alphaTest: 0.08,
      depthWrite: false,
      sizeAttenuation: true,
    });

    const positions = new Float32Array(LEAF_COUNT * 3);
    const colors = new Float32Array(LEAF_COUNT * 3);

    for (let i = 0; i < LEAF_COUNT; i++) {
      const col = PALETTE[i % PALETTE.length];
      colors[i * 3] = col[0];
      colors[i * 3 + 1] = col[1];
      colors[i * 3 + 2] = col[2];
    }

    this.geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
    this.geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));

    this.points = new Points(this.geometry, this.material);
    this.points.name = "wind_leaves";
    this.points.frustumCulled = false;
    this.points.visible = false;
  }

  private seed(box: { x0: number; x1: number; z0: number; z1: number; y0: number; y1: number }): void {
    const a = this.geometry.getAttribute("position") as Float32BufferAttribute;
    const p = a.array as Float32Array;
    for (let i = 0; i < LEAF_COUNT; i++) {
      p[i * 3] = box.x0 + Math.random() * (box.x1 - box.x0);
      p[i * 3 + 1] = box.y0 + 0.04 + Math.random() * 0.06;
      p[i * 3 + 2] = box.z0 + Math.random() * (box.z1 - box.z0);
    }
    a.needsUpdate = true;
    this.initialized = true;
  }

  step(
    dt: number,
    now: number,
    box: { x0: number; x1: number; z0: number; z1: number; y0: number; y1: number },
    wind: number,
    bearing: number | null | undefined,
    northRad: number
  ): void {
    if (!this.initialized) this.seed(box);

    const a = this.geometry.getAttribute("position") as Float32BufferAttribute;
    const p = a.array as Float32Array;
    const t = now / 1000;

    const drift = wind * 5.5;
    const b = bearing ?? 270;
    const rad = b * (Math.PI / 180) + northRad;
    const driftX = Math.sin(rad) * drift;
    const driftZ = -Math.cos(rad) * drift;
    const perpX = -Math.cos(rad);
    const perpZ = -Math.sin(rad);

    const spanX = box.x1 - box.x0;
    const spanZ = box.z1 - box.z0;

    for (let i = 0; i < LEAF_COUNT; i++) {
      const idx = i * 3;
      const phase = i * 1.37;

      // Wind gusts and lateral swirls along the surface
      const gust = 0.6 + 0.4 * Math.sin(t * 3.0 + phase);
      const swirl = Math.sin(t * 4.2 + phase * 2.1) * (0.2 + wind * 0.35);

      let x = p[idx] + (driftX * gust + perpX * swirl) * dt;
      let z = p[idx + 2] + (driftZ * gust + perpZ * swirl) * dt;

      // Ground-skimming hops: leaves stay low to the ground (4 cm up to max 35 cm in strong gusts)
      const bounce = Math.pow(Math.max(0, Math.sin(t * 4.2 + phase)), 2.5);
      const y = box.y0 + 0.04 + bounce * (0.03 + wind * 0.35);

      if (x > box.x1) x -= spanX;
      else if (x < box.x0) x += spanX;

      if (z > box.z1) z -= spanZ;
      else if (z < box.z0) z += spanZ;

      p[idx] = x;
      p[idx + 1] = y;
      p[idx + 2] = z;
    }

    a.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}
