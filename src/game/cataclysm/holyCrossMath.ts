/**
 * Pure mathematics & swept-cross collision physics for "Santa Cruz del Rosario"
 * (Dante's Inferno-style expanding luminous crucifix pulse).
 *
 * Intentionally distinct from meteor/singularity radial blast damage:
 *   - No cratering, no scorch decals, no circular explosion falloff.
 *   - True swept 3D cross-shaped collision testing against circles (trees, props)
 *     and oriented bounding boxes (buildings, walls, gravestones, lanterns).
 *   - Directional energy attenuation & lateral parting impulse vectors.
 */

export interface HolyCrossSpec {
  charge01: number;       // 0..1 held charge
  tier: 1 | 2 | 3;        // 1=Pulso, 2=Cruz Santa, 3=Cruz del Juicio
  label: string;
  maxDistance: number;    // forward travel meters
  speed: number;          // m/s forward velocity
  startWidth: number;     // crossbar width at rosary muzzle
  maxWidth: number;       // crossbar width at full expansion
  startHeight: number;    // vertical blade height at rosary muzzle
  maxHeight: number;      // vertical blade height at full expansion
  thickness: number;      // collision half-thickness along travel / perpendicular
  collisionDamage: number;// structural damage applied per building contact
  pierceEnergy: number;   // budget before heavy masonry slows/disperses the cross
  cameraRecoil: number;
  lightIntensity: number;
}

export interface CrossArmFrame {
  originX: number;
  originY: number;
  originZ: number;
  fwdX: number;
  fwdZ: number;
  rightX: number;
  rightZ: number;
  prevDist: number;
  currDist: number;
  width: number;
  height: number;
  thickness: number;
}

export interface CrossCollisionHit {
  hit: boolean;
  /** Closest contact point in world XZ/Y */
  contactX: number;
  contactY: number;
  contactZ: number;
  /** Normalized push-back / parting direction (away from cross blade + forward carry) */
  pushDirX: number;
  pushDirZ: number;
  /** 0..1 intensity based on alignment to the cross core vs outer arm tip */
  intensity: number;
  /** Which arm struck the target */
  arm: 'vertical' | 'horizontal';
}

export const HOLY_CROSS_MAX_CHARGE_SEC = 1.35;
export const HOLY_CROSS_COOLDOWN_SEC = 1.6;

/** Evaluates power specification from normalized hold charge [0..1]. */
export function evaluateHolyCrossSpec(charge01: number): HolyCrossSpec {
  const c = Math.max(0, Math.min(1, charge01));
  const tier: 1 | 2 | 3 = c >= 0.82 ? 3 : c >= 0.36 ? 2 : 1;
  const label = tier === 3 ? 'JUICIO' : tier === 2 ? 'CRUZ SANTA' : 'PULSO';

  return {
    charge01: c,
    tier,
    label,
    maxDistance: 28 + c * 16,
    speed: 26 + c * 8.5,
    startWidth: 0.14,
    maxWidth: 2.0 + c * 1.1,
    startHeight: 0.20,
    maxHeight: 2.9 + c * 1.45,
    thickness: 0.85 + c * 0.35,
    collisionDamage: 0.96 + c * 0.95,
    pierceEnergy: 5.4 + c * 8.6,
    cameraRecoil: 0.32 + c * 0.40,
    lightIntensity: 14 + c * 14,
  };
}

/**
 * Smooth expansion curve: rockets out of the tiny rosary cross into full towering
 * cruciform wings quickly, then holds majesty with slight trailing flare.
 */
export function computeCrossExpansion(progress01: number): number {
  const p = Math.max(0, Math.min(1, progress01));
  // Rapid ease-out cubic opening so the cross silhouette blooms heroically early
  const bloom = 1 - Math.pow(1 - Math.min(1, p * 2.25), 3);
  const lateFlare = 0.14 * Math.pow(p, 1.35);
  return Math.min(1.14, bloom * 0.94 + lateFlare + 0.06 * p);
}

/** Returns crossbar width & vertical blade height at flight distance ratio [0..1]. */
export function computeCrossDimensions(
  spec: HolyCrossSpec,
  progress01: number
): { width: number; height: number; alpha: number } {
  const e = computeCrossExpansion(progress01);
  const width = spec.startWidth + (spec.maxWidth - spec.startWidth) * e;
  const height = spec.startHeight + (spec.maxHeight - spec.startHeight) * e;
  const p = Math.max(0, Math.min(1, progress01));
  const fadeIn = Math.min(1, p / 0.06);
  const fadeOut = p > 0.74 ? Math.max(0, 1 - (p - 0.74) / 0.26) : 1;
  return {
    width,
    height,
    alpha: fadeIn * fadeOut * fadeOut,
  };
}

/**
 * Computes distance squared from point (px, pz) to swept cross slab
 * along forward axis [prevDist - thickness, currDist + thickness].
 * Returns exact hit info distinguishing vertical pillar vs horizontal crossbar!
 */
export function testCrossCircleCollision(
  frame: CrossArmFrame,
  cx: number,
  cz: number,
  radius: number,
  targetBottomY: number,
  targetTopY: number
): CrossCollisionHit {
  const relX = cx - frame.originX;
  const relZ = cz - frame.originZ;
  const fwdProj = relX * frame.fwdX + relZ * frame.fwdZ;
  const sideProj = relX * frame.rightX + relZ * frame.rightZ;

  // Forward swept slab overlap
  const minF = frame.prevDist - frame.thickness - radius;
  const maxF = frame.currDist + frame.thickness + radius;
  if (fwdProj < minF || fwdProj > maxF) {
    return { hit: false, contactX: cx, contactY: targetBottomY, contactZ: cz, pushDirX: frame.fwdX, pushDirZ: frame.fwdZ, intensity: 0, arm: 'vertical' };
  }

  const halfW = frame.width * 0.5;
  const halfH = frame.height * 0.5;
  const crossBotY = frame.originY - halfH * 0.62;
  const crossTopY = frame.originY + halfH * 0.78;
  // Horizontal crossbar sits at ~62% height of the Latin cross (classic gothic proportion)
  const barCenterY = frame.originY + halfH * 0.16;
  const barHalfThickY = Math.max(0.45, frame.height * 0.11);
  const pillarHalfW = Math.max(0.42, frame.width * 0.11);

  const absSide = Math.abs(sideProj);

  // Vertical overlap tests
  const hitsPillarY = targetTopY >= crossBotY && targetBottomY <= crossTopY;
  const hitsBarY = targetTopY >= barCenterY - barHalfThickY && targetBottomY <= barCenterY + barHalfThickY;

  const hitsPillar = hitsPillarY && absSide <= pillarHalfW + radius;
  const hitsBar = hitsBarY && absSide <= halfW + radius;

  if (!hitsPillar && !hitsBar) {
    return { hit: false, contactX: cx, contactY: targetBottomY, contactZ: cz, pushDirX: frame.fwdX, pushDirZ: frame.fwdZ, intensity: 0, arm: 'vertical' };
  }

  const arm: 'vertical' | 'horizontal' = hitsPillar ? 'vertical' : 'horizontal';
  const clampedF = Math.max(frame.prevDist, Math.min(frame.currDist, fwdProj));
  const clampedSide = Math.max(-halfW, Math.min(halfW, sideProj));
  const contactX = frame.originX + frame.fwdX * clampedF + frame.rightX * clampedSide;
  const contactZ = frame.originZ + frame.fwdZ * clampedF + frame.rightZ * clampedSide;
  const contactY = arm === 'horizontal'
    ? Math.max(targetBottomY, Math.min(targetTopY, barCenterY))
    : Math.max(targetBottomY, Math.min(targetTopY, frame.originY));

  // Parting force: forward momentum + strong lateral deflection outward from the vertical blade
  const sideSign = sideProj >= 0 ? 1 : -1;
  const latFactor = arm === 'vertical' ? 0.65 : 0.35;
  let px = frame.fwdX * 0.88 + frame.rightX * sideSign * latFactor;
  let pz = frame.fwdZ * 0.88 + frame.rightZ * sideSign * latFactor;
  const plen = Math.hypot(px, pz) || 1;
  px /= plen;
  pz /= plen;

  const normSide = Math.min(1, absSide / Math.max(0.5, halfW));
  const intensity = arm === 'vertical' ? 1.0 - normSide * 0.15 : 0.72 + (1 - normSide) * 0.25;

  return {
    hit: true,
    contactX,
    contactY,
    contactZ,
    pushDirX: px,
    pushDirZ: pz,
    intensity: Math.max(0.35, Math.min(1, intensity)),
    arm,
  };
}

/**
 * Tests swept cross against an oriented rectangular structure (cabin, chapel, wall, tombstone).
 * Approximates OBB footprint accurately using the cross-axis bounding radius so thin walls
 * and wide cabins both trigger crisp contact right at their front face.
 */
export function testCrossObbCollision(
  frame: CrossArmFrame,
  bx: number,
  bz: number,
  halfW: number,
  halfD: number,
  rotY: number,
  bottomY: number,
  topY: number
): CrossCollisionHit {
  // Project OBB half-extents onto the cross forward and right axes
  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  // Local X axis = (cosR, -sinR), Local Z axis = (sinR, cosR)
  const extFwd =
    Math.abs(cosR * frame.fwdX + -sinR * frame.fwdZ) * halfW +
    Math.abs(sinR * frame.fwdX + cosR * frame.fwdZ) * halfD;
  const extRight =
    Math.abs(cosR * frame.rightX + -sinR * frame.rightZ) * halfW +
    Math.abs(sinR * frame.rightX + cosR * frame.rightZ) * halfD;

  const relX = bx - frame.originX;
  const relZ = bz - frame.originZ;
  const fwdProj = relX * frame.fwdX + relZ * frame.fwdZ;
  const sideProj = relX * frame.rightX + relZ * frame.rightZ;

  // Forward face overlap with swept slab
  if (
    fwdProj + extFwd < frame.prevDist - frame.thickness ||
    fwdProj - extFwd > frame.currDist + frame.thickness
  ) {
    return { hit: false, contactX: bx, contactY: bottomY, contactZ: bz, pushDirX: frame.fwdX, pushDirZ: frame.fwdZ, intensity: 0, arm: 'vertical' };
  }

  const cHalfW = frame.width * 0.5;
  const cHalfH = frame.height * 0.5;
  const crossBotY = frame.originY - cHalfH * 0.62;
  const crossTopY = frame.originY + cHalfH * 0.78;
  const barCenterY = frame.originY + cHalfH * 0.16;
  const barHalfThickY = Math.max(0.45, frame.height * 0.11);
  const pillarHalfW = Math.max(0.45, frame.width * 0.12);

  const absSide = Math.abs(sideProj);
  const hitsPillarY = topY >= crossBotY && bottomY <= crossTopY;
  const hitsBarY = topY >= barCenterY - barHalfThickY && bottomY <= barCenterY + barHalfThickY;

  const hitsPillar = hitsPillarY && absSide <= pillarHalfW + extRight;
  const hitsBar = hitsBarY && absSide <= cHalfW + extRight;

  if (!hitsPillar && !hitsBar) {
    return { hit: false, contactX: bx, contactY: bottomY, contactZ: bz, pushDirX: frame.fwdX, pushDirZ: frame.fwdZ, intensity: 0, arm: 'vertical' };
  }

  const arm: 'vertical' | 'horizontal' = hitsPillar ? 'vertical' : 'horizontal';
  // Exact front-face contact point!
  const faceDist = Math.max(frame.prevDist, fwdProj - extFwd);
  const contactSide = Math.max(-cHalfW, Math.min(cHalfW, sideProj));
  const contactX = frame.originX + frame.fwdX * faceDist + frame.rightX * contactSide;
  const contactZ = frame.originZ + frame.fwdZ * faceDist + frame.rightZ * contactSide;
  const contactY = arm === 'horizontal'
    ? Math.max(bottomY + 0.25, Math.min(topY - 0.15, barCenterY))
    : Math.max(bottomY + 0.35, Math.min(topY - 0.2, frame.originY));

  const sideSign = sideProj >= 0 ? 1 : -1;
  let px = frame.fwdX * 0.9 + frame.rightX * sideSign * (arm === 'vertical' ? 0.42 : 0.24);
  let pz = frame.fwdZ * 0.9 + frame.rightZ * sideSign * (arm === 'vertical' ? 0.42 : 0.24);
  const plen = Math.hypot(px, pz) || 1;
  px /= plen;
  pz /= plen;

  const intensity = arm === 'vertical' ? 1.0 : 0.8;
  return { hit: true, contactX, contactY, contactZ, pushDirX: px, pushDirZ: pz, intensity, arm };
}

/** Compute structural energy cost when cleaving through a building archetype. */
export function computePierceEnergyCost(wallWidth: number, wallHeight: number, isHeavyStone: boolean): number {
  const area = Math.min(48, Math.max(1.2, wallWidth * wallHeight));
  const base = 0.32 + Math.sqrt(area) * 0.18;
  return isHeavyStone ? base * 1.4 : base * 0.78;
}
