/**
 * Pure, decoupled physics & cascade scheduling core for hyperrealistic
 * shockwave-driven destruction across all world entities in UMBRA.
 * Zero Three.js dependencies so every equation runs deterministically in node:test.
 */

export type DebrisShapeKind = 'block' | 'log' | 'plate' | 'foliage' | 'shard';

export type BuildingRuinArchetype =
  | 'cabin'
  | 'chapel'
  | 'gate'
  | 'tower'
  | 'masonry'
  | 'tent'
  | 'palisade'
  | 'stilt'
  | 'tombstone'
  | 'well'
  | 'bridge'
  | 'wagon'
  | 'stall'
  | 'lantern'
  | 'rock'
  | 'fence'
  | 'prop_wood'
  | 'prop_stone'
  | 'pillar';

export type DestructionStage = 'intact' | 'shake' | 'strip' | 'tipping' | 'ruin';

export type TreeFailureMode = 'snap' | 'uproot' | 'scorch' | 'none';

export interface CascadeWaveSpec {
  originX: number;
  originZ: number;
  blastRadius: number;
  waveSpeed: number; // m/s (typical physical shock front: 28 - 46 m/s)
  tier: number;
  damageMult: number;
}

/** Computes realistic shockwave arrival delay in seconds from detonation origin. */
export function computeWaveArrivalDelay(
  distance: number,
  waveSpeed: number,
  minDelay = 0.0
): number {
  const safeSpeed = Math.max(8, waveSpeed);
  const d = Math.max(0, distance);
  return Math.max(minDelay, d / safeSpeed);
}

/**
 * Classifies how a tree fails based on normalized distance from epicenter,
 * species stiffness, blast tier, and soil moisture (0 = dry, 1 = swamp mud).
 */
export function selectTreeFailureMode(
  distRatio: number,
  species: 'pine' | 'oak' | 'dead',
  tier: number,
  moisture: number,
  rand01: number
): TreeFailureMode {
  if (distRatio > 1.28) return 'none';
  // Outer thermal perimeter: trees survive visibly scorched & shedding branches
  if (distRatio > 0.96) return 'scorch';

  // Inner core or saturated swamp soil favours dramatic rootball uprooting
  let uprootProb = 0.22 + Math.max(0, Math.min(1, moisture)) * 0.42;
  if (species === 'oak') uprootProb += 0.14;
  if (species === 'dead') uprootProb -= 0.22; // brittle dead wood snaps easily
  if (distRatio < 0.42) uprootProb += 0.22;
  if (tier >= 4) uprootProb += 0.12;

  return rand01 < Math.max(0.05, Math.min(0.88, uprootProb)) ? 'uproot' : 'snap';
}

/** Maps normalized cumulative damage [0..1] to progressive cascade stage. */
export function classifyDestructionStage(damage: number, hasTipped: boolean): DestructionStage {
  const d = Math.max(0, Math.min(1, damage));
  if (hasTipped && d >= 0.7) return 'ruin';
  if (d >= 0.7) return 'tipping';
  if (d >= 0.32) return 'strip';
  if (d >= 0.06) return 'shake';
  return 'intact';
}

/** Computes thermal scorch [0..1] applied to surviving perimeter trees/structures. */
export function computeThermalScorch(dist: number, blastRadius: number, tier: number): number {
  if (blastRadius <= 0 || dist >= blastRadius * 1.45) return 0;
  const u = Math.max(0, dist / (blastRadius * 1.45));
  const heatScale = Math.min(1.0, 0.58 + tier * 0.1);
  return Math.max(0, Math.min(1, Math.pow(1 - u, 1.6) * heatScale));
}

export interface TippingBodyState {
  angle: number; // radians tilted from upright (0 = vertical, PI/2 = flat on ground)
  angVel: number; // rad/s
  dirX: number; // unit horizontal fall direction X
  dirZ: number; // unit horizontal fall direction Z
  length: number; // center-of-mass lever arm length (meters)
  releaseAngle: number; // angle at which hinge snaps completely into free rigid-body
  released: boolean;
}

/**
 * Steps a hinged falling tree, wall panel, palisade log, or radio tower
 * using inverted-pendulum gravitational torque: alpha = (1.5 * g / L) * sin(theta).
 * Returns true on the exact tick when the hinge releases.
 */
export function stepTippingBody(state: TippingBodyState, dt: number, gravity = 14.5): boolean {
  if (state.released) return false;
  const safeLen = Math.max(0.8, state.length);
  const sinA = Math.sin(Math.max(0.05, state.angle));
  // Angular acceleration grows sharply as the tree/wall leans past vertical
  const alpha = (1.5 * gravity / safeLen) * sinA;
  state.angVel = Math.min(6.8, state.angVel + alpha * dt);
  state.angle += state.angVel * dt;

  if (state.angle >= state.releaseAngle) {
    state.angle = state.releaseAngle;
    state.released = true;
    return true;
  }
  return false;
}

export type DebrisMaterialKind =
  | 'concrete_slab'
  | 'ashlar_block'
  | 'masonry_chunk'
  | 'crushed_aggregate'
  | 'wood'
  | 'metal'
  | 'foliage'
  | 'glass'
  | 'cloth';

export interface DebrisMaterialSpec {
  gravity: number;
  restitution: number;
  slideFriction: number;
  drag: number;
  launchSpeedMul: number;
  angularVelMul: number;
  settleStableFace: boolean;
}

/** Real-world dead-weight dynamics separating heavy concrete/stone from light wood, glass & foliage. */
export const DEBRIS_MATERIAL_SPECS: Readonly<Record<DebrisMaterialKind, DebrisMaterialSpec>> = {
  concrete_slab: {
    gravity: 24.5,
    restitution: 0.05,
    slideFriction: 9.8,
    drag: 0.06,
    launchSpeedMul: 0.42,
    angularVelMul: 0.24,
    settleStableFace: true,
  },
  ashlar_block: {
    gravity: 23.6,
    restitution: 0.06,
    slideFriction: 8.6,
    drag: 0.08,
    launchSpeedMul: 0.50,
    angularVelMul: 0.30,
    settleStableFace: true,
  },
  masonry_chunk: {
    gravity: 22.8,
    restitution: 0.08,
    slideFriction: 7.4,
    drag: 0.10,
    launchSpeedMul: 0.62,
    angularVelMul: 0.44,
    settleStableFace: true,
  },
  crushed_aggregate: {
    gravity: 21.8,
    restitution: 0.10,
    slideFriction: 6.4,
    drag: 0.14,
    launchSpeedMul: 0.85,
    angularVelMul: 0.72,
    settleStableFace: false,
  },
  wood: {
    gravity: 19.6,
    restitution: 0.22,
    slideFriction: 4.8,
    drag: 0.22,
    launchSpeedMul: 0.96,
    angularVelMul: 0.95,
    settleStableFace: true,
  },
  metal: {
    gravity: 23.2,
    restitution: 0.16,
    slideFriction: 5.4,
    drag: 0.12,
    launchSpeedMul: 0.78,
    angularVelMul: 0.68,
    settleStableFace: true,
  },
  foliage: {
    gravity: 5.2,
    restitution: 0.05,
    slideFriction: 6.5,
    drag: 0.85,
    launchSpeedMul: 1.0,
    angularVelMul: 1.0,
    settleStableFace: true,
  },
  glass: {
    gravity: 18.2,
    restitution: 0.06,
    slideFriction: 4.6,
    drag: 0.28,
    launchSpeedMul: 1.08,
    angularVelMul: 1.15,
    settleStableFace: false,
  },
  cloth: {
    gravity: 5.8,
    restitution: 0.02,
    slideFriction: 7.0,
    drag: 0.92,
    launchSpeedMul: 0.92,
    angularVelMul: 0.8,
    settleStableFace: true,
  },
};

export interface TypedDebrisState {
  shape: DebrisShapeKind;
  material?: DebrisMaterialKind;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  avx: number;
  avy: number;
  avz: number;
  halfHeight: number;
  restitution: number;
  friction: number;
  drag: number;
  flutterPhase: number;
  settled: boolean;
  impactedOnce: boolean;
}

/** Shortest signed angle difference in [-PI, PI]. */
function shortestAngleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Shape-aware ballistic rigid-body solver with:
 *  - Aerodynamic lift & wind flutter on flat plates, shingles, canvas & foliage
 *  - Horizontal slope alignment on long logs/timbers (never stuck upright!)
 *  - Heavy low-bounce settling for masonry & stone slabs
 *  - Automatic sleep (CPU cost 0 once settled)
 * Returns { bounced, impactSpeed } so caller triggers dust puffs & sparks.
 */
export function stepTypedDebrisBody(
  body: TypedDebrisState,
  dt: number,
  groundY: number,
  normalX: number,
  normalY: number,
  normalZ: number,
  windX: number,
  windZ: number,
  simTime: number
): { bounced: boolean; impactSpeed: number } {
  if (body.settled) return { bounced: false, impactSpeed: 0 };

  const matSpec = body.material ? DEBRIS_MATERIAL_SPECS[body.material] : undefined;
  const gravity =
    matSpec
      ? matSpec.gravity
      : body.shape === 'foliage'
      ? 5.2
      : body.shape === 'plate'
      ? 14.2
      : body.shape === 'shard'
      ? 17.5
      : 20.8;

  // Aerodynamic wind coupling & fluttering lift for light plates & botanical debris
  if (body.shape === 'foliage' || body.shape === 'plate') {
    const isLeaf = body.shape === 'foliage';
    const windMul = isLeaf ? 1.85 : 0.42;
    body.vx += (windX * windMul - body.vx * 0.25) * dt * (isLeaf ? 1.6 : 0.45);
    body.vz += (windZ * windMul - body.vz * 0.25) * dt * (isLeaf ? 1.6 : 0.45);
    // Lateral sinusoidal tumble / flutter lift
    const flutter = Math.sin(simTime * (isLeaf ? 6.5 : 4.2) + body.flutterPhase);
    body.vx += flutter * (isLeaf ? 2.4 : 0.85) * dt;
    body.vz += Math.cos(simTime * (isLeaf ? 5.3 : 3.6) + body.flutterPhase * 1.3) * (isLeaf ? 1.9 : 0.7) * dt;
    if (body.vy < 0) {
      // Lift slows terminal descent of broad leaves, bark strips, roof shingles, canvas
      const lift = isLeaf ? Math.min(3.8, -body.vy * 0.65) : Math.min(2.6, Math.abs(Math.sin(body.rx)) * -body.vy * 0.35);
      body.vy += lift * dt;
    }
  }

  const speed = Math.hypot(body.vx, body.vy, body.vz);
  const dragMul = Math.max(0, 1 - body.drag * (0.28 + speed * 0.032) * dt);
  body.vx *= dragMul;
  body.vz *= dragMul;
  body.vy = (body.vy - gravity * dt) * Math.max(0, 1 - body.drag * (body.shape === 'foliage' ? 0.55 : 0.14) * dt);

  body.px += body.vx * dt;
  body.py += body.vy * dt;
  body.pz += body.vz * dt;

  body.rx += body.avx * dt;
  body.ry += body.avy * dt;
  body.rz += body.avz * dt;

  const isHeavyStone =
    body.material === 'concrete_slab' ||
    body.material === 'ashlar_block' ||
    body.material === 'masonry_chunk';
  const floorY = groundY + body.halfHeight;
  let bounced = false;
  let impactSpeed = 0;

  if (body.py <= floorY) {
    body.py = floorY;
    impactSpeed = Math.max(0, -body.vy);
    const bounceThreshold = body.shape === 'foliage' ? -2.2 : isHeavyStone ? -1.45 : -1.05;
    if (body.vy < bounceThreshold) {
      body.vy = -body.vy * body.restitution;
      bounced = true;
      body.impactedOnce = true;
      // Heavy stone/concrete drops with minimal dead-thud deflection instead of popcorn bouncing
      const defl = isHeavyStone ? 0.09 : 0.22;
      body.vx += normalX * impactSpeed * defl;
      body.vz += normalZ * impactSpeed * defl;
      const spinDamp = isHeavyStone ? 0.42 : 0.72;
      body.avx *= spinDamp;
      body.avz *= spinDamp;
    } else {
      body.vy = 0;
    }

    const effFriction = matSpec ? Math.max(body.friction, matSpec.slideFriction) : body.friction;
    const fMul = Math.max(0, 1 - effFriction * dt);
    body.vx *= fMul;
    body.vz *= fMul;

    // Shape- & material-specific ground settling orientation (logs AND concrete slabs settle flat!)
    const ny = Math.max(0.25, normalY);
    const slopePitch = Math.atan2(normalZ, ny);
    const slopeRoll = -Math.atan2(normalX, ny);
    const alignFlat =
      body.shape === 'log' ||
      body.shape === 'plate' ||
      body.shape === 'foliage' ||
      Boolean(matSpec?.settleStableFace);
    const alignRate = Math.min(
      1,
      dt * (body.shape === 'log' ? 9.5 : body.shape === 'plate' ? 8.5 : isHeavyStone ? 7.8 : 4.2)
    );

    if (alignFlat) {
      // Align widest stable face flat to local slope normal while preserving yaw heading
      body.rx += shortestAngleDelta(body.rx, slopePitch) * alignRate;
      body.rz += shortestAngleDelta(body.rz, slopeRoll) * alignRate;
      body.avx *= Math.max(0, 1 - effFriction * (isHeavyStone ? 1.65 : 1.35) * dt);
      body.avy *= Math.max(0, 1 - effFriction * (isHeavyStone ? 1.55 : 1.2) * dt);
      body.avz *= Math.max(0, 1 - effFriction * (isHeavyStone ? 1.65 : 1.35) * dt);
    } else {
      body.avx *= Math.max(0, 1 - effFriction * 0.9 * dt);
      body.avy *= Math.max(0, 1 - effFriction * 0.95 * dt);
      body.avz *= Math.max(0, 1 - effFriction * 0.9 * dt);
    }

    if (
      Math.abs(body.vy) < 0.08 &&
      Math.hypot(body.vx, body.vz) < (isHeavyStone ? 0.22 : 0.16) &&
      Math.hypot(body.avx, body.avy, body.avz) < (isHeavyStone ? 0.34 : 0.28)
    ) {
      if (alignFlat) {
        body.rx = slopePitch;
        body.rz = slopeRoll;
      }
      body.vx = 0;
      body.vy = 0;
      body.vz = 0;
      body.avx = 0;
      body.avy = 0;
      body.avz = 0;
      body.settled = true;
    }
  }

  return { bounced, impactSpeed };
}

export interface QueuedCascadeEvent<T = unknown> {
  fireAt: number;
  distance: number;
  kind: 'shake' | 'strip' | 'collapse' | 'tree' | 'rock' | 'prop' | 'lantern';
  damage: number;
  dirX: number;
  dirZ: number;
  tier: number;
  payload: T;
}

/**
 * Inserts a scheduled cascade event sorted ascending by `fireAt` so processing
 * the shockwave front is always strictly chronological without full-array sorts.
 */
export function enqueueCascadeEvent<T>(
  queue: QueuedCascadeEvent<T>[],
  event: QueuedCascadeEvent<T>
): void {
  let lo = 0;
  let hi = queue.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (queue[mid].fireAt <= event.fireAt) lo = mid + 1;
    else hi = mid;
  }
  queue.splice(lo, 0, event);
}

/**
 * Lightweight spatial height-stamp grid so falling rubble piles naturally
 * on top of settled debris mounds instead of flattening onto bare terrain.
 */
export class SpatialPileGrid {
  private readonly cellSize: number;
  private readonly maxStackHeight: number;
  private readonly heights = new Map<string, number>();

  constructor(cellSize = 0.72, maxStackHeight = 1.65) {
    this.cellSize = Math.max(0.25, cellSize);
    this.maxStackHeight = Math.max(0.2, maxStackHeight);
  }

  private key(gx: number, gz: number): string {
    return `${gx},${gz}`;
  }

  public sample(x: number, z: number): number {
    const gx = Math.floor(x / this.cellSize);
    const gz = Math.floor(z / this.cellSize);
    return this.heights.get(this.key(gx, gz)) ?? 0;
  }

  public stamp(x: number, z: number, radius: number, addHeight: number): void {
    if (addHeight <= 0) return;
    const gx0 = Math.floor((x - radius) / this.cellSize);
    const gx1 = Math.floor((x + radius) / this.cellSize);
    const gz0 = Math.floor((z - radius) / this.cellSize);
    const gz1 = Math.floor((z + radius) / this.cellSize);
    for (let gz = gz0; gz <= gz1; gz++) {
      const cz = (gz + 0.5) * this.cellSize;
      for (let gx = gx0; gx <= gx1; gx++) {
        const cx = (gx + 0.5) * this.cellSize;
        const d = Math.hypot(cx - x, cz - z);
        if (d > radius + this.cellSize * 0.5) continue;
        const falloff = Math.max(0.15, 1 - d / Math.max(0.25, radius + this.cellSize * 0.5));
        const k = this.key(gx, gz);
        const cur = this.heights.get(k) ?? 0;
        const next = Math.min(this.maxStackHeight, cur + addHeight * falloff);
        if (next > cur) this.heights.set(k, next);
      }
    }
  }

  public clear(): void {
    this.heights.clear();
  }
}

/**
 * Physical cooling curve [1..0] for glowing freshly-fractured charred edges.
 * Drops fast from incandescent orange to dull cherry red, then cools to matte charcoal.
 */
export function computeCharCoolFactor(ageSec: number, coolDurationSec = 32): number {
  if (ageSec <= 0) return 1;
  const dur = Math.max(1, coolDurationSec);
  if (ageSec >= dur) return 0;
  const t = ageSec / dur;
  return Math.max(0, Math.min(1, Math.pow(1 - t, 2.15)));
}

/**
 * Returns archetype-authentic glass shard hex color:
 * warm amber for oil lanterns, stained-glass jewel tones for chapel, cool greenish-clear for cabins.
 */
export function pickGlassTintHex(archetype: BuildingRuinArchetype, rand01: number): number {
  if (archetype === 'lantern') {
    return rand01 < 0.55 ? 0xf6b95d : 0xd98a36;
  }
  if (archetype === 'chapel') {
    if (rand01 < 0.28) return 0xb82832; // ruby stained glass
    if (rand01 < 0.56) return 0x2f5fa8; // cobalt
    if (rand01 < 0.80) return 0xdca43a; // amber gold
    return 0x2e7d57; // emerald
  }
  return rand01 < 0.5 ? 0xbdd6cf : 0xd8e5e8;
}

/**
 * Computes muted per-instance RGB tint variation so instanced rubble never looks clone-stamped
 * or blown-out like bright plastic toys.
 */
export function pickDebrisColorTint(
  kind: 'stone' | 'wood' | 'brick' | 'paper' | 'metal' | 'foliage',
  scorch01: number,
  rand01: number
): [number, number, number] {
  const s = Math.max(0, Math.min(1, scorch01));
  const shade = 0.62 + rand01 * 0.28;
  if (kind === 'stone') {
    const moss = rand01 > 0.72 ? 0.09 : 0;
    const cool = 0.96 + (rand01 - 0.5) * 0.08;
    const r = shade * (1 - s * 0.46) * (1 - moss * 0.42);
    const g = shade * (1 - s * 0.48) * (1 + moss * 0.28);
    const b = shade * (1 - s * 0.50) * cool * (1 - moss * 0.34);
    return [Math.max(0.16, Math.min(0.92, r)), Math.max(0.16, Math.min(0.92, g)), Math.max(0.16, Math.min(0.92, b))];
  }
  if (kind === 'brick') {
    // Muted soot-stained russet clay & weathered mortar balance (zero bright coral-red LEGO bricks)
    const red = 0.66 + rand01 * 0.18;
    const mul = 1 - s * 0.52;
    return [
      Math.max(0.18, Math.min(0.84, red * mul)),
      Math.max(0.14, Math.min(0.56, (0.42 + rand01 * 0.12) * mul)),
      Math.max(0.12, Math.min(0.48, (0.35 + rand01 * 0.10) * mul)),
    ];
  }
  if (kind === 'wood') {
    const char = 1 - s * 0.58;
    return [
      Math.max(0.14, Math.min(0.86, 0.84 * shade * char)),
      Math.max(0.13, Math.min(0.82, 0.78 * shade * char)),
      Math.max(0.11, Math.min(0.76, 0.70 * shade * char)),
    ];
  }
  if (kind === 'paper') {
    const yellow = 0.68 + rand01 * 0.14;
    const char = 1 - s * 0.48;
    return [yellow * char, (yellow - 0.06) * char, (yellow - 0.16) * char];
  }
  if (kind === 'metal') {
    const rust = rand01 > 0.48 ? 1 : 0;
    const mul = 1 - s * 0.32;
    return rust
      ? [0.76 * shade * mul, 0.50 * shade * mul, 0.38 * shade * mul]
      : [0.66 * shade * mul, 0.69 * shade * mul, 0.73 * shade * mul];
  }
  // foliage: dark boreal pine/olive/amber shift minus thermal scorch
  const autumn = rand01 > 0.78 ? 0.14 : 0;
  const char = 1 - s * 0.62;
  return [
    Math.max(0.12, (0.68 * shade + autumn) * char),
    Math.max(0.14, (0.78 * shade - autumn * 0.22) * char),
    Math.max(0.10, (0.58 * shade) * char),
  ];
}

/**
 * Generates irregular anisotropic per-instance 3D scaling so instanced rocks,
 * timbers, plates, splinters & glass never look like uniform scaled clones.
 */
export function computeAnisotropicDebrisScale(
  baseScale: number,
  shape: DebrisShapeKind,
  r1: number,
  r2: number,
  r3: number
): [number, number, number] {
  const s = Math.max(0.05, baseScale);
  const u1 = Math.max(0, Math.min(1, r1));
  const u2 = Math.max(0, Math.min(1, r2));
  const u3 = Math.max(0, Math.min(1, r3));
  if (shape === 'log') {
    return [s * (0.78 + u1 * 0.52), s * (0.78 + u2 * 0.42), s * (0.78 + u3 * 0.42)];
  }
  if (shape === 'plate') {
    return [s * (0.74 + u1 * 0.58), s * (0.75 + u2 * 0.55), s * (0.72 + u3 * 0.56)];
  }
  if (shape === 'shard') {
    return [s * (0.55 + u1 * 0.95), s * (0.60 + u2 * 0.85), s * (0.8 + u3 * 0.45)];
  }
  if (shape === 'foliage') {
    return [s * (0.78 + u1 * 0.46), s * (0.8 + u2 * 0.42), s * (0.76 + u3 * 0.48)];
  }
  // block: wide slab vs tall wedge vs chunky boulder
  return [s * (0.72 + u1 * 0.62), s * (0.58 + u2 * 0.68), s * (0.72 + u3 * 0.58)];
}

/**
 * Smooth end-of-life crumbling & ground-burial transform for settling/expiring debris.
 * Over the final `fadeFrac` of life, the piece settles downward into soil/ash while
 * flaking/flattening vertically instead of popping instantly out of existence.
 */
export function computeDebrisCrumbleTransform(
  age: number,
  maxAge: number,
  baseSx: number,
  baseSy: number,
  baseSz: number,
  halfHeight: number,
  fadeFrac = 0.14
): { sx: number; sy: number; sz: number; sinkY: number; fade01: number } {
  if (maxAge <= 0) return { sx: 0, sy: 0, sz: 0, sinkY: halfHeight * 1.4, fade01: 1 };
  const start = maxAge * (1 - Math.max(0.02, Math.min(0.45, fadeFrac)));
  if (age <= start) {
    return { sx: baseSx, sy: baseSy, sz: baseSz, sinkY: 0, fade01: 0 };
  }
  const t = Math.max(0, Math.min(1, (age - start) / Math.max(0.001, maxAge - start)));
  const ease = t * t * (3 - 2 * t);
  const lateralKeep = 1 - Math.pow(ease, 1.5) * 0.72;
  const verticalKeep = 1 - ease * 0.94;
  return {
    sx: baseSx * lateralKeep,
    sy: baseSy * verticalKeep,
    sz: baseSz * lateralKeep,
    sinkY: ease * Math.max(0.08, halfHeight * 1.45),
    fade01: ease,
  };
}

/**
 * Determines whether a heavy debris body fractures into smaller secondary shards
 * upon slamming into the terrain (capped to once per instance to prevent recursion).
 */
export function shouldShatterOnImpact(
  shape: DebrisShapeKind,
  impactSpeed: number,
  alreadyShattered: boolean,
  isMicroPool: boolean
): boolean {
  if (alreadyShattered || isMicroPool) return false;
  if (shape === 'block') return impactSpeed >= 4.2;
  if (shape === 'log') return impactSpeed >= 4.6;
  if (shape === 'plate') return impactSpeed >= 5.2;
  if (shape === 'shard') return impactSpeed >= 2.8;
  return false;
}

/**
 * Exact continuous world center + heading for releasing a hinged tipping tree/panel
 * into its horizontal resting mesh with zero position jump.
 */
export function computeContinuousTrunkReleasePose(
  baseX: number,
  baseY: number,
  baseZ: number,
  dirX: number,
  dirZ: number,
  angle: number,
  halfLength: number
): { px: number; py: number; pz: number; yaw: number } {
  const horiz = Math.sin(angle) * halfLength;
  const vert = Math.cos(angle) * halfLength;
  const norm = Math.hypot(dirX, dirZ) || 1;
  const dx = dirX / norm;
  const dz = dirZ / norm;
  return {
    px: baseX + dx * horiz,
    py: baseY + vert,
    pz: baseZ + dz * horiz,
    // Local +X oriented logs point along (cos(yaw), 0, -sin(yaw))
    yaw: Math.atan2(-dz, dx),
  };
}

/**
 * Classifies a world object strictly by semantic name and physical dimensions so
 * small props, unnamed cemetery parts, railings, and low stones NEVER become house ruins.
 */
export function classifyDestructibleEntity(
  rawName: string,
  width: number,
  depth: number,
  wallHeight: number
): BuildingRuinArchetype {
  const n = (rawName || '').toLowerCase();
  const w = Math.max(0.05, width);
  const d = Math.max(0.05, depth);
  const h = Math.max(0.05, wallHeight);
  const maxFoot = Math.max(w, d);
  const minFoot = Math.min(w, d);
  const isHouseSized = maxFoot >= 3.2 && minFoot >= 2.4 && h >= 2.3;
  const isThinLong = maxFoot >= 1.4 && minFoot <= maxFoot * 0.34;

  // Explicit small/structural fixtures first
  if (/(lantern|lamp|farol|sconce|candle|torch|brazier)/.test(n)) return 'lantern';
  if (/(well|pozo)/.test(n)) return 'well';
  if (/(chapel|church|capilla|nave|altar|crypt_hall)/.test(n)) {
    return isHouseSized ? 'chapel' : 'prop_stone';
  }
  if (/(tower|watch|torre|radio|belltower|belfry|silo|chimney)/.test(n)) {
    return maxFoot >= 1.4 && h >= 3.2 ? 'tower' : 'pillar';
  }
  if (/(gate|porton|portón|arch|arco)/.test(n)) {
    return maxFoot >= 2.2 && h >= 2.0 ? 'gate' : 'pillar';
  }
  if (/(bridge|puente|dock|pier_deck|boardwalk)/.test(n)) return 'bridge';
  if (/(wagon|cart|carreta|carriage|coach)/.test(n)) return 'wagon';
  if (/(stall|market|puesto|booth)/.test(n)) return maxFoot >= 2.0 ? 'stall' : 'prop_wood';
  if (/(tent|carpa|tarp|canvas|canopy|awning)/.test(n)) return 'tent';
  if (/(stilt|palafito|hut_stilt)/.test(n)) return isHouseSized ? 'stilt' : 'prop_wood';
  if (/(palisade|empalizada|stockade)/.test(n)) return 'palisade';
  if (/(fence|valla|cerca|rail|iron|bar_|reja|muro_bajo|cem_fence|cem_wall)/.test(n)) return 'fence';
  if (/(tomb|grave|headstone|lapida|lápida|cross|cruz|obelisk|urn|memorial)/.test(n)) return 'tombstone';
  if (/(pillar|column|pilar|post|poste|cem_pier)/.test(n)) return 'pillar';
  if (/(crate|barrel|caja|barril|box|plank|table|chair|bench|coffin|ataud|ataúd|sign|cartel|wood_prop|fence_post|log|stump)/.test(n)) {
    return 'prop_wood';
  }
  if (/(cabin|cabaña|hut|shack|house|casa|barn|shed|cottage|mill|inn)/.test(n)) {
    if (isHouseSized) return /(house|casa|manor|masonry|stone)/.test(n) ? 'masonry' : 'cabin';
    return 'prop_wood';
  }
  if (/(wall|muro|ruin|building|structure|manor|hall|crypt)/.test(n)) {
    if (isHouseSized) return 'masonry';
    if (isThinLong) return 'fence';
    return h >= 2.0 && maxFoot < 1.6 ? 'pillar' : 'prop_stone';
  }
  if (/(rock|boulder|stone|roca|piedra|peña|slab|flagstone|broken_stone|rubble)/.test(n)) {
    return maxFoot < 2.2 ? 'prop_stone' : 'rock';
  }

  // Fallback for unnamed/unknown meshes: strictly dimension-gated, NEVER defaults small items to a house!
  if (isThinLong && h <= 3.0) return 'fence';
  if (h >= 2.3 && maxFoot <= 1.45) return 'pillar';
  if (isHouseSized) return 'masonry';
  return 'prop_stone';
}

export type BuildingZoneId = 'north' | 'south' | 'east' | 'west' | 'roof';

export interface BuildingZoneState {
  id: BuildingZoneId;
  health: number; // 0..1
  destroyed: boolean;
}

export function createBuildingZones(archetype: BuildingRuinArchetype): BuildingZoneState[] {
  const hasRoof =
    archetype === 'cabin' ||
    archetype === 'chapel' ||
    archetype === 'tower' ||
    archetype === 'masonry' ||
    archetype === 'tent' ||
    archetype === 'stilt' ||
    archetype === 'stall';
  const zones: BuildingZoneState[] = [
    { id: 'north', health: 1, destroyed: false },
    { id: 'south', health: 1, destroyed: false },
    { id: 'east', health: 1, destroyed: false },
    { id: 'west', health: 1, destroyed: false },
  ];
  if (hasRoof) {
    zones.push({ id: 'roof', health: 1, destroyed: false });
  }
  return zones;
}

/**
 * Applies directional blast damage to building wall zones & roof relative to impact angle.
 * Returns the IDs of zones newly destroyed by this hit.
 */
export function applyZoneBlastDamage(
  zones: BuildingZoneState[],
  impactLocalX: number,
  impactLocalZ: number,
  width: number,
  depth: number,
  damage: number
): BuildingZoneId[] {
  const newlyDestroyed: BuildingZoneId[] = [];
  if (damage <= 0 || zones.length === 0) return newlyDestroyed;
  const hw = Math.max(0.5, width * 0.5);
  const hd = Math.max(0.5, depth * 0.5);
  const distNorm = Math.hypot(impactLocalX / hw, impactLocalZ / hd);
  const len = Math.hypot(impactLocalX, impactLocalZ) || 1;
  const dirX = impactLocalX / len;
  const dirZ = impactLocalZ / len;

  for (const z of zones) {
    if (z.destroyed) continue;
    let mult = 0.65;
    if (z.id === 'roof') {
      mult = distNorm < 1.1 ? 1.15 : 0.85;
    } else if (z.id === 'north') {
      mult = 0.48 + Math.max(0, -dirZ) * 0.82;
    } else if (z.id === 'south') {
      mult = 0.48 + Math.max(0, dirZ) * 0.82;
    } else if (z.id === 'east') {
      mult = 0.48 + Math.max(0, dirX) * 0.82;
    } else if (z.id === 'west') {
      mult = 0.48 + Math.max(0, -dirX) * 0.82;
    }
    z.health = Math.max(0, z.health - damage * mult);
    if (z.health <= 0.001) {
      z.health = 0;
      z.destroyed = true;
      newlyDestroyed.push(z.id);
    }
  }
  return newlyDestroyed;
}

export function computeStructureIntegrity(zones: readonly BuildingZoneState[]): number {
  if (zones.length === 0) return 0;
  let sum = 0;
  for (const z of zones) sum += Math.max(0, Math.min(1, z.health));
  return sum / zones.length;
}

export function shouldTriggerTotalCollapse(
  integrity: number,
  archetype: BuildingRuinArchetype
): boolean {
  const isLight =
    archetype === 'tent' ||
    archetype === 'stall' ||
    archetype === 'fence' ||
    archetype === 'prop_wood' ||
    archetype === 'prop_stone' ||
    archetype === 'tombstone' ||
    archetype === 'lantern' ||
    archetype === 'wagon';
  return integrity <= (isLight ? 0.58 : 0.42);
}

/**
 * Maps remaining ruin integrity [1..0] after initial collapse into 3 discrete shell stages:
 *   0 = low breached wall remnants
 *   1 = blown-down jagged foundation courses
 *   2 = 100% leveled ground-hugging rubble mound
 */
export function computeRuinStageFromIntegrity(ruinIntegrity: number): 0 | 1 | 2 {
  const r = Math.max(0, Math.min(1, ruinIntegrity));
  if (r <= 0.08) return 2;
  if (r <= 0.55) return 1;
  return 0;
}

/**
 * Asymmetric breached wall silhouette height for thick articulated ruin shells.
 * Eliminates forced 84%-100% corner spikes and opens the wall directly facing the blast.
 */
export function computeRuinWallProfileHeight(
  tx: number,
  wallHeight: number,
  wallAngle: number,
  breachAngle: number,
  collapseLevel: 0 | 1 | 2,
  seed: number
): number {
  const safeH = Math.max(0.4, wallHeight);
  if (collapseLevel === 2) {
    return Math.min(0.28, safeH * 0.06);
  }
  const t = Math.max(0, Math.min(1, tx));
  const angDiff = Math.abs(shortestAngleDelta(wallAngle, breachAngle));
  // 1.0 when wall directly faces blast, 0.0 on opposite protected wall
  const facingBlast = Math.max(0, Math.cos(angDiff));
  const uNoise =
    Math.sin(t * Math.PI * 3.0 + seed * 1.9) * 0.5 +
    Math.cos(t * Math.PI * 5.0 - seed * 2.7) * 0.35 +
    Math.sin(t * Math.PI * 9.0 + seed * 0.8) * 0.15;
  const edgeSupport = Math.pow(Math.abs(t - 0.5) * 2, 1.8) * 0.16;

  if (collapseLevel === 0) {
    // Low fractured masonry: max ~52% on far corners, dipped low/breached on impact side
    const maxCap = safeH * 0.54;
    const baseFrac = 0.24 + edgeSupport - facingBlast * 0.18 + uNoise * 0.11;
    return Math.max(safeH * 0.06, Math.min(maxCap, safeH * baseFrac));
  }

  // collapseLevel === 1: blown-down jagged foundation stub (strictly <= 28% of original wall height)
  const maxCap = safeH * 0.28;
  const baseFrac = 0.13 + edgeSupport * 0.45 - facingBlast * 0.07 + uNoise * 0.065;
  return Math.max(safeH * 0.04, Math.min(maxCap, safeH * baseFrac));
}

export type HeroPartZone =
  | 'foundation'
  | 'roof'
  | 'wall_n'
  | 'wall_s'
  | 'wall_e'
  | 'wall_w'
  | 'accent';

/**
 * Classifies an individual mesh inside a hero landmark (chapel, cabin, gate, well, radio tower)
 * into a semantic destructible sub-group using its name and local bounding-box center.
 */
export function classifyHeroBuildingPart(
  partName: string,
  relX: number,
  relY: number,
  relZ: number,
  width: number,
  depth: number,
  wallHeight: number
): HeroPartZone {
  const n = (partName || '').toLowerCase();
  const safeW = Math.max(0.5, width);
  const safeD = Math.max(0.5, depth);
  const safeH = Math.max(0.8, wallHeight);

  if (/(floor|foundation|plinth|slab|base_pad|step)/.test(n)) {
    return 'foundation';
  }
  if (/(roof|shingle|gable|spire|canopy|awning|rafter|eave|thatch|cap_roof)/.test(n)) {
    return 'roof';
  }
  if (/(chimney|porch|bell|lantern|sign|cross|finial|dish|antenna|window|glass|rose|arch|rail|crate|bench|furniture|barrel)/.test(n)) {
    return 'accent';
  }
  // Keep very low horizontal pads solidly in foundation so intact walls never appear floating
  if (relY < Math.min(0.32, safeH * 0.08)) {
    return 'foundation';
  }
  // High upper pieces (pitched roofs, belfry caps, tower crowns) detach as roof
  if (relY >= safeH * 0.72) {
    return 'roof';
  }
  const nx = relX / (safeW * 0.5);
  const nz = relZ / (safeD * 0.5);
  if (Math.abs(nx) < 0.24 && Math.abs(nz) < 0.24) {
    return 'accent';
  }
  if (Math.abs(nx) >= Math.abs(nz)) {
    return nx >= 0 ? 'wall_e' : 'wall_w';
  }
  return nz >= 0 ? 'wall_s' : 'wall_n';
}

/**
 * Selects real hero building semantic parts that blow away during a directional strip/blast hit
 * before full collapse. Never removes 'foundation' while the rest of the building stands.
 */
export function selectDamagedHeroZones(
  zones: readonly BuildingZoneState[],
  localImpX: number,
  localImpZ: number,
  blastPower: number
): HeroPartZone[] {
  const out: HeroPartZone[] = [];
  if (blastPower <= 0.05) return out;
  const dist = Math.hypot(localImpX, localImpZ);
  const impAng = dist > 0.05 ? Math.atan2(localImpZ, localImpX) : 0;

  // Map angle to nearest cardinal wall zone
  const zoneAngles: Array<{ zone: HeroPartZone; ang: number }> = [
    { zone: 'wall_e', ang: 0 },
    { zone: 'wall_s', ang: Math.PI * 0.5 },
    { zone: 'wall_w', ang: Math.PI },
    { zone: 'wall_n', ang: -Math.PI * 0.5 },
  ];
  zoneAngles.sort(
    (a, b) => Math.abs(shortestAngleDelta(a.ang, impAng)) - Math.abs(shortestAngleDelta(b.ang, impAng))
  );

  // Impact-facing wall and fragile accent/roof break off first
  if (blastPower >= 0.20) out.push('accent');
  if (blastPower >= 0.28) out.push(zoneAngles[0].zone);
  if (blastPower >= 0.36) out.push('roof');
  if (blastPower >= 0.52) out.push(zoneAngles[1].zone);

  // Also include any zone whose structural health already fell below 0.5
  for (const z of zones) {
    if (z.health < 0.5) {
      const mapped: HeroPartZone | null =
        z.id === 'roof' ? 'roof' :
        z.id === 'north' ? 'wall_n' :
        z.id === 'south' ? 'wall_s' :
        z.id === 'east' ? 'wall_e' :
        z.id === 'west' ? 'wall_w' : null;
      if (mapped && !out.includes(mapped)) {
        out.push(mapped);
      }
    }
  }
  return out;
}

/** Adaptive volumetric fire ray-march step budget by camera distance & profile. */
export function computeFireLodSteps(camDist: number, isMobile: boolean): number {
  const d = Math.max(0, camDist);
  if (isMobile) {
    if (d < 16) return 12;
    if (d < 36) return 7;
    return 4;
  }
  if (d < 18) return 16;
  if (d < 40) return 9;
  return 5;
}

export interface BlastMaterialMix {
  rockFrac: number;
  concreteFrac: number;
  woodFrac: number;
  dirtFrac: number;
}

/**
 * Classifies ground-ejecta material proportions by actual terrain surface type
 * so impacts on rock, gravel, stone or concrete never spew random wood planks/shingles.
 */
export function classifyBlastMaterialMix(surfaceType: string): BlastMaterialMix {
  const s = (surfaceType || '').toLowerCase();
  if (s === 'rock' || s === 'stone' || s === 'concrete') {
    return { rockFrac: 0.56, concreteFrac: 0.34, woodFrac: 0.0, dirtFrac: 0.10 };
  }
  if (s === 'gravel' || s === 'road') {
    return { rockFrac: 0.52, concreteFrac: 0.22, woodFrac: 0.0, dirtFrac: 0.26 };
  }
  if (s === 'wood' || s === 'bridge') {
    return { rockFrac: 0.10, concreteFrac: 0.04, woodFrac: 0.72, dirtFrac: 0.14 };
  }
  if (s === 'water' || s === 'mud' || s === 'swamp') {
    return { rockFrac: 0.22, concreteFrac: 0.04, woodFrac: 0.06, dirtFrac: 0.68 };
  }
  return { rockFrac: 0.40, concreteFrac: 0.14, woodFrac: 0.12, dirtFrac: 0.34 };
}

/** Computes how many heavy concrete sub-slabs a falling wall panel fractures into on impact. */
export function computeSubSlabBreakCount(
  width: number,
  height: number,
  impactSpeed: number
): number {
  const area = Math.max(1, width * height);
  const base = Math.round(Math.min(4, Math.max(2, area / 4.2)));
  return impactSpeed > 6.5 ? Math.min(4, base + 1) : base;
}


