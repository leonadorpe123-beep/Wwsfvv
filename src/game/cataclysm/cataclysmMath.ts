/**
 * Pure, decoupled mathematical core for the Cataclysm Meteor Power &
 * Real-Time Terrain/Structure Destruction Simulator.
 * Zero Three.js dependencies so every formula runs deterministically in node:test.
 */

export const MAX_CRATERS = 32;
export const MAX_CHARGE_TIER = 5;
export const AUTO_LAUNCH_WINDOW_SEC = 1.35;
export const HOLD_CHARGE_RATE = 0.44; // full 0 -> 1 in ~2.27s
export const TAP_CHARGE_STEP = 0.22; // each rapid tap adds ~1 full tier
export const POWER_COOLDOWN_SEC = 1.1;

export interface MeteorTierSpec {
  tier: 1 | 2 | 3 | 4 | 5;
  label: string;
  craterRadius: number;
  craterDepth: number;
  rimHeight: number;
  blastRadius: number;
  fireballRadius: number;
  meteorScale: number;
  satelliteCount: number;
  descentDuration: number;
  structuralDamage: number;
  debrisCount: number;
  fireCount: number;
  smokeCount: number;
  emberBurst: number;
  shakeTrauma: number;
  hitstopSec: number;
  maxFallenTrees: number;
}

export const METEOR_TIERS: readonly MeteorTierSpec[] = [
  {
    tier: 1,
    label: 'I',
    craterRadius: 7.5,
    craterDepth: 1.45,
    rimHeight: 0.72,
    blastRadius: 17,
    fireballRadius: 10,
    meteorScale: 1.55,
    satelliteCount: 0,
    descentDuration: 1.05,
    structuralDamage: 1.05,
    debrisCount: 54,
    fireCount: 16,
    smokeCount: 10,
    emberBurst: 80,
    shakeTrauma: 0.62,
    hitstopSec: 0.045,
    maxFallenTrees: 18,
  },
  {
    tier: 2,
    label: 'II',
    craterRadius: 10.5,
    craterDepth: 2.15,
    rimHeight: 1.05,
    blastRadius: 23,
    fireballRadius: 14,
    meteorScale: 2.2,
    satelliteCount: 1,
    descentDuration: 1.18,
    structuralDamage: 1.45,
    debrisCount: 84,
    fireCount: 24,
    smokeCount: 16,
    emberBurst: 120,
    shakeTrauma: 0.78,
    hitstopSec: 0.055,
    maxFallenTrees: 28,
  },
  {
    tier: 3,
    label: 'III',
    craterRadius: 13.8,
    craterDepth: 2.85,
    rimHeight: 1.42,
    blastRadius: 31,
    fireballRadius: 19,
    meteorScale: 3.1,
    satelliteCount: 2,
    descentDuration: 1.32,
    structuralDamage: 1.95,
    debrisCount: 118,
    fireCount: 34,
    smokeCount: 22,
    emberBurst: 170,
    shakeTrauma: 0.90,
    hitstopSec: 0.068,
    maxFallenTrees: 40,
  },
  {
    tier: 4,
    label: 'IV',
    craterRadius: 17.5,
    craterDepth: 3.65,
    rimHeight: 1.85,
    blastRadius: 39,
    fireballRadius: 24,
    meteorScale: 4.15,
    satelliteCount: 3,
    descentDuration: 1.46,
    structuralDamage: 2.55,
    debrisCount: 156,
    fireCount: 44,
    smokeCount: 28,
    emberBurst: 220,
    shakeTrauma: 1.0,
    hitstopSec: 0.078,
    maxFallenTrees: 54,
  },
  {
    tier: 5,
    label: 'V',
    craterRadius: 21.5,
    craterDepth: 4.5,
    rimHeight: 2.35,
    blastRadius: 48,
    fireballRadius: 30,
    meteorScale: 5.4,
    satelliteCount: 5,
    descentDuration: 1.62,
    structuralDamage: 3.4,
    debrisCount: 204,
    fireCount: 58,
    smokeCount: 36,
    emberBurst: 290,
    shakeTrauma: 1.0,
    hitstopSec: 0.092,
    maxFallenTrees: 72,
  },
] as const;

export function chargeToTier(charge01: number): MeteorTierSpec {
  const c = Math.max(0, Math.min(1, charge01));
  const idx = Math.min(METEOR_TIERS.length - 1, Math.floor(c * METEOR_TIERS.length));
  return METEOR_TIERS[idx];
}

export interface CraterRecord {
  x: number;
  z: number;
  radius: number;
  depth: number;
  rimHeight: number;
  createdAt: number;
  intensity: number; // 0..1 visual heat scale
  seed: number;
  entryAngle?: number; // oblique bolide arrival azimuth in radians
}

export interface CraterThermalState {
  heat01: number;     // 1 = freshly molten, 0 = ambient cold ash/stone
  cooling01: number;  // 0 = freshly molten, 1 = fully cooled
  steamReady: boolean;
}

/**
 * Pure per-crater thermal cooling curve so fresh impacts glow molten cherry-orange,
 * cool into matte charcoal with pale ash crust over time, and emit steam curls when wet.
 */
export function computeCraterThermalState(
  ageSec: number,
  intensity: number,
  seed: number,
  isWet = false
): CraterThermalState {
  const safeAge = Math.max(0, ageSec);
  const lifeScale = 48 + Math.max(0.2, Math.min(1.5, intensity)) * 42 + ((Math.abs(seed) % 10) * 1.8);
  const u = Math.min(1, safeAge / lifeScale);
  const heat01 = Math.max(0, Math.pow(1 - u, 1.55) * Math.min(1, Math.max(0.15, intensity)));
  const cooling01 = Math.max(0, Math.min(1, 1 - heat01));
  const steamReady = isWet && heat01 > 0.08 && heat01 < 0.96;
  return { heat01, cooling01, steamReady };
}

const activeCraters: CraterRecord[] = [];
let craterVersion = 0;

export function getActiveCraters(): readonly CraterRecord[] {
  return activeCraters;
}

export function getCraterVersion(): number {
  return craterVersion;
}

export function clearCraters(): void {
  if (activeCraters.length > 0) {
    activeCraters.length = 0;
    craterVersion++;
  }
}

export function registerCrater(record: CraterRecord): CraterRecord {
  if (activeCraters.length >= MAX_CRATERS) {
    activeCraters.shift();
  }
  activeCraters.push(record);
  craterVersion++;
  return record;
}

/**
 * Exact radial crater elevation profile matching the GLSL terrain vertex shader.
 * Negative inside the excavated bowl, positive along the raised ejecta rim, 0 beyond ~1.65 * radius.
 */
export function evaluateSingleCraterDelta(
  dx: number,
  dz: number,
  radius: number,
  depth: number,
  rimHeight: number,
  seed: number
): number {
  const rSafe = Math.max(0.5, radius);
  const d = Math.hypot(dx, dz);
  const outerBound = rSafe * 1.68;
  if (d >= outerBound) return 0;

  const u = d / rSafe;
  const ang = Math.atan2(dz, dx);
  // Deterministic angular irregularity so craters look blasted through rock, never machined circles
  const warp =
    1.0 +
    0.065 * Math.sin(ang * 5.0 + seed * 3.1) +
    0.04 * Math.cos(ang * 9.0 - seed * 1.7);
  const uw = u / warp;
  if (uw >= 1.65) return 0;

  // Parabolic excavated bowl
  const bowlT = Math.max(0, 1.0 - uw * uw);
  const bowl = -depth * bowlT * bowlT;

  // Raised jagged ejecta rim peaking around uw ≈ 1.04
  const rimDiff = (uw - 1.04) / 0.28;
  const rim = rimHeight * Math.exp(-rimDiff * rimDiff);

  // Outer smooth fade to exact 0
  const fade = uw > 1.32 ? 1.0 - Math.max(0, Math.min(1, (uw - 1.32) / 0.33)) : 1.0;
  return (bowl + rim) * fade;
}

/**
 * Combined crater height offset at world (x, z) across all active craters.
 * Clamped softly so overlapping impacts stay realistic instead of punching to infinity.
 */
export function getCraterHeightDelta(
  x: number,
  z: number,
  craters: readonly CraterRecord[] = activeCraters
): number {
  if (craters.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < craters.length; i++) {
    const c = craters[i];
    sum += evaluateSingleCraterDelta(x - c.x, z - c.z, c.radius, c.depth, c.rimHeight, c.seed);
  }
  return Math.max(-7.5, Math.min(3.5, sum));
}

export interface CraterCornerSample {
  minY: number;
  maxY: number;
  avgY: number;
  centerY: number;
  slopePitch: number;
  slopeRoll: number;
}

/**
 * Samples center and 4 rotated footprint corners on cratered terrain so ruin
 * foundations seat solidly without corners floating over excavated rims.
 */
export function computeCraterCornerHeights(
  x: number,
  z: number,
  halfW: number,
  halfD: number,
  rotY: number,
  getHeight: (wx: number, wz: number) => number
): CraterCornerSample {
  const hw = Math.max(0.15, halfW);
  const hd = Math.max(0.15, halfD);
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  // Local (+x, +z) rotated by rotY around Y: wx = x + lx*c + lz*s, wz = z - lx*s + lz*c
  const toWorld = (lx: number, lz: number): [number, number] => [
    x + lx * c + lz * s,
    z - lx * s + lz * c,
  ];
  const centerY = getHeight(x, z);
  const [nwx, nwz] = toWorld(-hw, -hd);
  const [nex, nez] = toWorld(hw, -hd);
  const [swx, swz] = toWorld(-hw, hd);
  const [sex, sez] = toWorld(hw, hd);
  const nw = getHeight(nwx, nwz);
  const ne = getHeight(nex, nez);
  const sw = getHeight(swx, swz);
  const se = getHeight(sex, sez);
  const minY = Math.min(centerY, nw, ne, sw, se);
  const maxY = Math.max(centerY, nw, ne, sw, se);
  const avgY = (centerY + nw + ne + sw + se) / 5;
  // Compute gentle local pitch (around local X from front/back slope) and roll (around local Z from left/right slope)
  const frontAvg = (sw + se) * 0.5;
  const backAvg = (nw + ne) * 0.5;
  const leftAvg = (nw + sw) * 0.5;
  const rightAvg = (ne + se) * 0.5;
  const slopePitch = Math.max(-0.32, Math.min(0.32, Math.atan2(frontAvg - backAvg, hd * 2))) || 0;
  const slopeRoll = Math.max(-0.32, Math.min(0.32, -Math.atan2(rightAvg - leftAvg, hw * 2))) || 0;
  return { minY, maxY, avgY, centerY, slopePitch, slopeRoll };
}

/** Monotonic structural blast damage falloff from 1.0 (epicenter) to 0.0 (edge of blastRadius). */
export function computeBlastDamage(distance: number, blastRadius: number, damageMult = 1.0): number {
  if (blastRadius <= 0 || distance >= blastRadius) return 0;
  const t = 1.0 - Math.max(0, distance) / blastRadius;
  return t * t * (1.25 - 0.25 * t) * damageMult;
}

export interface CataclysmChargeState {
  active: boolean;
  holding: boolean;
  charge: number; // 0..1
  tapCount: number;
  countdown: number; // seconds left before auto-launch when not holding
  cooldown: number; // seconds left before next cast allowed
}

export function createCataclysmChargeState(): CataclysmChargeState {
  return {
    active: false,
    holding: false,
    charge: 0,
    tapCount: 0,
    countdown: 0,
    cooldown: 0,
  };
}

/** Called when the player presses down on the red star button. */
export function pressCataclysmButton(state: CataclysmChargeState): boolean {
  if (state.cooldown > 0) return false;
  if (!state.active) {
    state.active = true;
    state.charge = Math.max(state.charge, 0.14);
    state.tapCount = 1;
  } else {
    state.tapCount += 1;
    state.charge = Math.min(1, state.charge + TAP_CHARGE_STEP);
  }
  state.holding = true;
  state.countdown = AUTO_LAUNCH_WINDOW_SEC;
  return true;
}

/** Called when the player releases the red star button. Returns true if it should launch now via hold-release. */
export function releaseCataclysmButton(state: CataclysmChargeState, holdDurationSec: number): boolean {
  if (!state.active) return false;
  state.holding = false;
  // Quick taps (< 0.24s) keep the countdown window open so rapid multi-tapping stacks power!
  // Longer deliberate holds (> 0.24s) or hitting 100% charge fire immediately on release.
  if (holdDurationSec >= 0.24 || state.charge >= 0.99) {
    return true;
  }
  state.countdown = AUTO_LAUNCH_WINDOW_SEC;
  return false;
}

/** Steps charge timers. Returns true on the exact tick when auto-launch fires. */
export function stepCataclysmCharge(state: CataclysmChargeState, dt: number): boolean {
  if (state.cooldown > 0) {
    state.cooldown = Math.max(0, state.cooldown - dt);
  }
  if (!state.active) return false;

  if (state.holding) {
    state.charge = Math.min(1, state.charge + HOLD_CHARGE_RATE * dt);
    state.countdown = AUTO_LAUNCH_WINDOW_SEC;
    return false;
  }

  state.countdown -= dt;
  if (state.countdown <= 0) {
    return true;
  }
  return false;
}

export function consumeCataclysmLaunch(state: CataclysmChargeState): MeteorTierSpec {
  const tier = chargeToTier(state.charge);
  state.active = false;
  state.holding = false;
  state.charge = 0;
  state.tapCount = 0;
  state.countdown = 0;
  state.cooldown = POWER_COOLDOWN_SEC;
  return tier;
}

export interface DebrisBodyState {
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
  settled: boolean;
}

/**
 * Pure rigid-body ballistic integrator with gravity, quadratic drag, terrain bounce,
 * tangential friction, angular damping, and clean rest settling.
 */
export function stepDebrisBody(
  body: DebrisBodyState,
  dt: number,
  groundY: number
): boolean {
  if (body.settled) return false;

  const gravity = 20.5;
  const speed = Math.hypot(body.vx, body.vy, body.vz);
  const dragMul = Math.max(0, 1 - body.drag * (0.25 + speed * 0.03) * dt);

  body.vx *= dragMul;
  body.vz *= dragMul;
  body.vy = (body.vy - gravity * dt) * Math.max(0, 1 - body.drag * 0.12 * dt);

  body.px += body.vx * dt;
  body.py += body.vy * dt;
  body.pz += body.vz * dt;

  body.rx += body.avx * dt;
  body.ry += body.avy * dt;
  body.rz += body.avz * dt;

  const floorY = groundY + body.halfHeight;
  let bounced = false;
  if (body.py <= floorY) {
    body.py = floorY;
    if (body.vy < -1.1) {
      body.vy = -body.vy * body.restitution;
      bounced = true;
    } else {
      body.vy = 0;
    }
    const fMul = Math.max(0, 1 - body.friction * dt);
    body.vx *= fMul;
    body.vz *= fMul;
    body.avx *= Math.max(0, 1 - body.friction * 0.85 * dt);
    body.avy *= Math.max(0, 1 - body.friction * 0.9 * dt);
    body.avz *= Math.max(0, 1 - body.friction * 0.85 * dt);

    if (
      Math.abs(body.vy) < 0.08 &&
      Math.hypot(body.vx, body.vz) < 0.16 &&
      Math.hypot(body.avx, body.avy, body.avz) < 0.25
    ) {
      body.vx = 0;
      body.vy = 0;
      body.vz = 0;
      body.avx = 0;
      body.avy = 0;
      body.avz = 0;
      body.settled = true;
    }
  }
  return bounced;
}
