import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BoundedSpawnQueue,
  buildBlackbodyLutRgba,
  buildSpatialGrid2D,
  computeScissorBand,
  createLazyHeightfield,
  needsDebrisGroundNormal,
  planShadowUpdates,
  querySpatialGridCell,
  sampleSkirtLut,
  shouldRebuildSkyLut,
  shouldRefreshHeightCache,
  shouldUpdateShadowTarget,
  snapToTexelGrid,
} from './perfHelpers';

describe('spatial grid', () => {
  it('indexes and queries intersecting boxes', () => {
    const grid = buildSpatialGrid2D(
      [
        { minX: 0, maxX: 10, minZ: 0, maxZ: 10 },
        { minX: 50, maxX: 60, minZ: 50, maxZ: 60 },
      ],
      24
    );
    const a = querySpatialGridCell(grid, 5, 5);
    assert.ok(a && a.includes(0) && !a.includes(1));
    const b = querySpatialGridCell(grid, 55, 55);
    assert.ok(b && b.includes(1) && !b.includes(0));
    assert.equal(querySpatialGridCell(grid, -200, -200), null);
  });
});

describe('snapToTexelGrid & shouldUpdateShadowTarget', () => {
  it('snaps coordinates to integer texel multiples', () => {
    const s = snapToTexelGrid(1.37, 64, 2048);
    const texel = 64 / 2048;
    assert.ok(Math.abs(s / texel - Math.round(s / texel)) < 1e-6);
  });

  it('suppresses tiny sub-threshold moves and triggers at or beyond threshold', () => {
    assert.equal(shouldUpdateShadowTarget(0.2, 0.1, 0, 0, 0.55), false);
    assert.equal(shouldUpdateShadowTarget(0.55, 0, 0, 0, 0.55), true);
    assert.equal(shouldUpdateShadowTarget(0, -0.6, 0, 0, 0.55), true);
  });
});

describe('sky lut & blackbody & debris helpers', () => {
  it('detects when sky LUT needs rebuild', () => {
    const st = { lastSunX: 0, lastSunY: 0.2, lastMoonY: 0.5, lastHumidity: 0.5, lastFog: 0.3, cooldown: 0 };
    assert.equal(shouldRebuildSkyLut(st, 0, 0.2, 0.5, 0.5, 0.3, false, false), false);
    assert.equal(shouldRebuildSkyLut(st, 0.05, 0.2, 0.5, 0.5, 0.3, false, false), true);
    assert.equal(shouldRebuildSkyLut({ ...st, cooldown: 0.1 }, 0.5, 0.2, 0.5, 0.5, 0.3, false, false), false);
    assert.equal(shouldRebuildSkyLut({ ...st, cooldown: 0.1 }, 0, 0.2, 0.5, 0.5, 0.3, false, true), true);
  });

  it('builds a monotonic radiance blackbody LUT of requested width', () => {
    const lut = buildBlackbodyLutRgba(128);
    assert.equal(lut.length, 128 * 4);
    assert.ok(lut[127 * 4 + 3] > lut[0 * 4 + 3]);
  });

  it('skips debris ground normal far above ground until near impact', () => {
    assert.equal(needsDebrisGroundNormal(10, 0, false), false);
    assert.equal(needsDebrisGroundNormal(1.0, 0, false), true);
    assert.equal(needsDebrisGroundNormal(10, 0, true), true);
  });
});

describe('computeScissorBand', () => {
  it('partitions height into contiguous non-overlapping bands covering [0, H)', () => {
    const H = 384;
    let covered = 0;
    for (let i = 0; i < 4; i++) {
      const b = computeScissorBand(H, i, 4);
      assert.equal(b.y, covered);
      assert.ok(b.height > 0);
      covered += b.height;
    }
    assert.equal(covered, H);
  });

  it('handles odd heights without gaps or overflow', () => {
    const H = 257;
    let covered = 0;
    for (let i = 0; i < 4; i++) {
      const b = computeScissorBand(H, i, 4);
      assert.equal(b.y, covered);
      covered += b.height;
    }
    assert.equal(covered, H);
  });
});

describe('shouldRefreshHeightCache', () => {
  it('refreshes on NaN initial state', () => {
    assert.equal(shouldRefreshHeightCache(0, 0, Number.NaN, Number.NaN, 1.0), true);
  });

  it('skips refresh inside threshold radius and refreshes beyond it', () => {
    assert.equal(shouldRefreshHeightCache(10.5, -4.5, 10.0, -4.0, 1.0), false);
    assert.equal(shouldRefreshHeightCache(11.1, -4.0, 10.0, -4.0, 1.0), true);
  });
});

describe('planShadowUpdates', () => {
  it('returns none when nothing wants an update', () => {
    const res = planShadowUpdates(
      { moonWanted: false, flashWanted: false, lanternWanted: false },
      null
    );
    assert.equal(res.served, null);
    assert.equal(res.moon, false);
    assert.equal(res.flash, false);
    assert.equal(res.lantern, false);
  });

  it('serves at most one caster per frame with round-robin fairness', () => {
    const req = { moonWanted: true, flashWanted: true, lanternWanted: true };
    const r1 = planShadowUpdates(req, null);
    assert.equal(r1.served, 'moon');
    const r2 = planShadowUpdates(req, r1.served);
    assert.equal(r2.served, 'flash');
    const r3 = planShadowUpdates(req, r2.served);
    assert.equal(r3.served, 'lantern');
    const r4 = planShadowUpdates(req, r3.served);
    assert.equal(r4.served, 'moon');
  });

  it('honors urgent priority over round-robin', () => {
    const res = planShadowUpdates(
      { moonWanted: true, flashWanted: true, lanternWanted: true, flashUrgent: true },
      'flash'
    );
    assert.equal(res.served, 'flash');
    assert.equal(res.moon, false);
    assert.equal(res.lantern, false);
  });
});

describe('sampleSkirtLut', () => {
  it('bilinearly interpolates surface position and wraps seamlessly across +-PI', () => {
    const thetaCols = 4;
    const yRows = 2;
    const stride = 6;
    const lut = new Float32Array(thetaCols * yRows * stride);
    for (let j = 0; j < yRows; j++) {
      for (let i = 0; i < thetaCols; i++) {
        const idx = (j * thetaCols + i) * stride;
        lut[idx] = 0.2 + j * 0.4; // px depends on y
        lut[idx + 1] = j;         // py
        lut[idx + 2] = 0;         // pz
        lut[idx + 3] = 0;         // nx
        lut[idx + 4] = 1;         // ny
        lut[idx + 5] = 0;         // nz
      }
    }
    const out = { px: 0, py: 0, pz: 0, nx: 0, ny: 1, nz: 0 };
    sampleSkirtLut(lut, thetaCols, yRows, 0, 1, Math.PI, 0.5, out);
    assert.ok(Math.abs(out.px - 0.4) < 1e-5);
    assert.ok(Math.abs(out.py - 0.5) < 1e-5);
    sampleSkirtLut(lut, thetaCols, yRows, 0, 1, -Math.PI, 0.5, out);
    assert.ok(Math.abs(out.px - 0.4) < 1e-5);
    assert.ok(Math.abs(out.py - 0.5) < 1e-5);
  });
});

describe('createLazyHeightfield', () => {
  it('memoizes base sampler evaluations and clears properly', () => {
    let calls = 0;
    const hf = createLazyHeightfield((x, z) => {
      calls++;
      return 0.5 * x - 0.25 * z + 1.0;
    }, 0.5, 16, 8);
    const h1 = hf.sampleHeight(1.25, 2.25);
    const callsAfterFirst = calls;
    const h2 = hf.sampleHeight(1.25, 2.25);
    assert.equal(calls, callsAfterFirst);
    assert.ok(Math.abs(h1 - h2) < 1e-6);
    assert.ok(Math.abs(h1 - (0.5 * 1.25 - 0.25 * 2.25 + 1.0)) < 1e-4);

    const n: [number, number, number] = [0, 1, 0];
    hf.sampleNormal(1.25, 2.25, n);
    const len = Math.hypot(n[0], n[1], n[2]);
    assert.ok(Math.abs(len - 1) < 1e-4);
    assert.ok(n[0] < 0 && n[2] > 0 && n[1] > 0);
    assert.ok(hf.getCachedTileCount() > 0);

    hf.clear();
    assert.equal(hf.getCachedTileCount(), 0);
  });
});

describe('BoundedSpawnQueue', () => {
  it('drains in FIFO order up to maxCount and clears cleanly', () => {
    const q = new BoundedSpawnQueue<number>();
    q.enqueue(1);
    q.enqueue(2);
    q.enqueue(3);
    const out: number[] = [];
    const n1 = q.drain(2, (v) => out.push(v));
    assert.equal(n1, 2);
    assert.deepEqual(out, [1, 2]);
    assert.equal(q.length, 1);
    const n2 = q.drain(5, (v) => out.push(v));
    assert.equal(n2, 1);
    assert.deepEqual(out, [1, 2, 3]);
    assert.equal(q.length, 0);
    q.enqueue(99);
    q.clear();
    assert.equal(q.length, 0);
  });
});

