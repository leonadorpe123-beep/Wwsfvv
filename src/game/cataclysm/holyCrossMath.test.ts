import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCrossDimensions,
  computeCrossExpansion,
  computePierceEnergyCost,
  evaluateHolyCrossSpec,
  testCrossCircleCollision,
  testCrossObbCollision,
  type CrossArmFrame,
} from './holyCrossMath';

function makeFrame(overrides?: Partial<CrossArmFrame>): CrossArmFrame {
  return {
    originX: 0,
    originY: 1.8,
    originZ: 0,
    fwdX: 0,
    fwdZ: -1,
    rightX: 1,
    rightZ: 0,
    prevDist: 4,
    currDist: 7,
    width: 6,
    height: 8,
    thickness: 1,
    ...overrides,
  };
}

describe('holyCrossMath', () => {
  it('scales tiers cleanly from tap Pulso to full Juicio charge', () => {
    const tap = evaluateHolyCrossSpec(0);
    const mid = evaluateHolyCrossSpec(0.5);
    const max = evaluateHolyCrossSpec(1.0);
    assert.equal(tap.tier, 1);
    assert.equal(mid.tier, 2);
    assert.equal(max.tier, 3);
    assert.ok(max.maxDistance > tap.maxDistance);
    assert.ok(max.maxWidth > tap.maxWidth);
    assert.ok(max.pierceEnergy > mid.pierceEnergy && mid.pierceEnergy > tap.pierceEnergy);
  });

  it('expands quickly from tiny rosary cross and fades smoothly at end', () => {
    const spec = evaluateHolyCrossSpec(0.5);
    const start = computeCrossDimensions(spec, 0.0);
    const mid = computeCrossDimensions(spec, 0.45);
    const end = computeCrossDimensions(spec, 1.0);
    assert.ok(mid.width > start.width * 5);
    assert.ok(mid.alpha > 0.9);
    assert.equal(end.alpha, 0);
    assert.ok(computeCrossExpansion(0.5) > 0.85);
  });

  it('detects swept vertical pillar & horizontal crossbar circle hits accurately', () => {
    const frame = makeFrame();
    // Direct center hit -> vertical arm
    const center = testCrossCircleCollision(frame, 0, -5.5, 0.6, 0, 7);
    assert.equal(center.hit, true);
    assert.equal(center.arm, 'vertical');
    assert.ok(center.pushDirZ < -0.5);

    // Side high branch hit -> horizontal crossbar arm
    const side = testCrossCircleCollision(frame, 2.7, -5.5, 0.5, 0, 6);
    assert.equal(side.hit, true);
    assert.equal(side.arm, 'horizontal');
    assert.ok(side.pushDirX > 0);

    // Outside swept slab -> miss
    const behind = testCrossCircleCollision(frame, 0, -1.0, 0.4, 0, 6);
    assert.equal(behind.hit, false);

    // Far laterally outside wings -> miss
    const farSide = testCrossCircleCollision(frame, 7.5, -5.5, 0.5, 0, 6);
    assert.equal(farSide.hit, false);

    // Low rock sitting beneath horizontal bar away from vertical blade -> miss!
    const underArm = testCrossCircleCollision(frame, 2.5, -5.5, 0.4, 0, 0.9);
    assert.equal(underArm.hit, false);
  });

  it('detects swept OBB building contact right on front face with rotation support', () => {
    const frame = makeFrame({ prevDist: 2, currDist: 6 });
    const cabin = testCrossObbCollision(frame, 0, -7.5, 2.5, 2.2, 0.3, 0, 4.2);
    assert.equal(cabin.hit, true);
    assert.ok(cabin.contactZ <= -4.0 && cabin.contactZ >= -6.5);

    const farCabin = testCrossObbCollision(frame, 14, -5, 2, 2, 0, 0, 4);
    assert.equal(farCabin.hit, false);
  });

  it('charges higher pierce cost for heavy masonry than timber/small props', () => {
    const stone = computePierceEnergyCost(6, 5, true);
    const wood = computePierceEnergyCost(6, 5, false);
    const lantern = computePierceEnergyCost(0.6, 1.2, false);
    assert.ok(stone > wood);
    assert.ok(wood > lantern);
  });
});
