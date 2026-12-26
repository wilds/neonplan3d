import {
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  TorusGeometry,
  type Material,
} from "three";

const RED_COLOR = 0xef4444;
const WHITE_COLOR = 0xf8fafc;
const METAL_COLOR = 0x94a3b8;
const CAP_COLOR = 0x475569;

const SEG_LENGTH = 0.22;
const SEG_RADII = [
  [0.15, 0.132],
  [0.132, 0.114],
  [0.114, 0.096],
  [0.096, 0.078],
  [0.078, 0.06],
] as const;

export class Windsock {
  readonly group = new Group();
  private readonly pole: Mesh;
  private readonly poleCap: Mesh;
  private readonly swivel = new Group();
  private readonly segGroups: Group[] = [];
  private readonly materials: Material[] = [];
  private onRoof = false;

  constructor() {
    this.group.name = "windsock";

    const metalMat = new MeshBasicMaterial({ color: METAL_COLOR });
    const capMat = new MeshBasicMaterial({ color: CAP_COLOR });
    const redMat = new MeshBasicMaterial({ color: RED_COLOR, side: DoubleSide });
    const whiteMat = new MeshBasicMaterial({ color: WHITE_COLOR, side: DoubleSide });
    this.materials.push(metalMat, capMat, redMat, whiteMat);

    // Pole (initial height 3.0 m, pivot at base)
    const poleGeo = new CylinderGeometry(0.03, 0.035, 1, 12);
    poleGeo.translate(0, 0.5, 0);
    this.pole = new Mesh(poleGeo, metalMat);

    const capGeo = new SphereGeometry(0.05, 12, 8);
    this.poleCap = new Mesh(capGeo, capMat);

    this.group.add(this.pole, this.poleCap, this.swivel);

    // Swivel mount bracket and ring
    const bracketGeo = new CylinderGeometry(0.012, 0.012, 0.18, 8);
    bracketGeo.rotateZ(Math.PI / 2);
    bracketGeo.translate(0.09, 0, 0);
    const bracket = new Mesh(bracketGeo, metalMat);

    const ringGeo = new TorusGeometry(0.15, 0.012, 8, 20);
    ringGeo.rotateY(Math.PI / 2);
    ringGeo.translate(0.18, 0, 0);
    const ring = new Mesh(ringGeo, metalMat);

    this.swivel.add(bracket, ring);

    // 5 linked cone segments for progressive inflation & droop
    let parentGroup: Group = this.swivel;
    let attachX = 0.18;

    for (let i = 0; i < 5; i++) {
      const segGroup = new Group();
      segGroup.position.set(attachX, 0, 0);
      parentGroup.add(segGroup);
      this.segGroups.push(segGroup);

      const [r0, r1] = SEG_RADII[i];
      // Cylinder with mouth at x=0 (r0) and tail at x=SEG_LENGTH (r1)
      const segGeo = new CylinderGeometry(r1, r0, SEG_LENGTH, 16, 1, true);
      segGeo.rotateZ(-Math.PI / 2);
      segGeo.translate(SEG_LENGTH / 2, 0, 0);

      const mat = i % 2 === 0 ? redMat : whiteMat;
      const mesh = new Mesh(segGeo, mat);
      segGroup.add(mesh);

      parentGroup = segGroup;
      attachX = SEG_LENGTH;
    }

    this.setHeight(3.0);
  }

  private setHeight(height: number): void {
    this.pole.scale.set(1, height, 1);
    this.poleCap.position.set(0, height, 0);
    this.swivel.position.set(0, height, 0);
  }

  place(x: number, y: number, z: number, onRoof = false): void {
    this.group.position.set(x, y, z);
    if (this.onRoof !== onRoof) {
      this.onRoof = onRoof;
      this.setHeight(onRoof ? 1.2 : 3.0);
    }
  }

  step(now: number, wind: number, bearing: number | null | undefined, northRad: number): void {
    const w = Math.max(0, Math.min(1, wind));

    // Orientation: points along wind direction + plan north rotation
    const b = bearing ?? 270;
    const rad = b * (Math.PI / 180) + northRad;
    // When cone points along +X, rotation.y rotates XZ vector: atan2(cos(rad), sin(rad)) = PI/2 - rad
    const targetY = Math.PI / 2 - rad;
    const sway = Math.sin(now * 0.004) * 0.07 * w;
    this.swivel.rotation.y = targetY + sway;

    // Segment droop & progressive lift:
    // When w = 0, all segments hang straight down (-Math.PI * 0.49, ~88°) limp alongside the pole.
    // Standard 5-band windsock: each band lifts over a 5 km/h step (w is normalized to 60 km/h),
    // reaching full horizontal extension at 25 km/h.
    const bandStep = 5 / 60;
    const targetAbsAngles: number[] = [];

    for (let i = 0; i < 5; i++) {
      const lift = Math.min(1, Math.max(0, (w - i * bandStep) / bandStep));
      // Target pitch from vertical hang (-PI * 0.49) to horizontal (0)
      const absAngle = -Math.PI * 0.49 * (1 - Math.pow(lift, 0.75));
      targetAbsAngles.push(absAngle);

      const flutter = Math.sin(now * 0.015 + i * 1.4) * 0.05 * w;
      const yawFlutter = Math.cos(now * 0.01 + i) * 0.03 * w;

      // Segments are nested, so relative rotation is difference from parent segment
      const relAngle = i === 0 ? absAngle : absAngle - targetAbsAngles[i - 1];
      const seg = this.segGroups[i];
      seg.rotation.z = relAngle + flutter;
      seg.rotation.y = yawFlutter;

      // Deflate fabric flat against the pole when calm
      const deflateZ = 0.35 + 0.65 * lift;
      seg.scale.set(1, 1, deflateZ);
    }
  }

  dispose(): void {
    for (const m of this.materials) m.dispose();
  }
}
