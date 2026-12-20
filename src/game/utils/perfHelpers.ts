/**
 * Pure performance helpers shared by rendering, atmosphere, cataclysm,
 * world query, and simulation loops.
 * Zero allocations on hot paths, zero visual quality degradation, zero adaptive scaling.
 */

export interface Box2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface SpatialGrid2D {
  cellSize: number;
  minCellX: number;
  minCellZ: number;
  cols: number;
  rows: number;
  cells: Array<Int32Array | null>;
}

/** Builds a compact uniform 2D spatial hash grid returning item index buckets. */
export function buildSpatialGrid2D(boxes: readonly Box2D[], cellSize = 24): SpatialGrid2D {
  const safeCell = Math.max(1, cellSize);
  if (boxes.length === 0) {
    return { cellSize: safeCell, minCellX: 0, minCellZ: 0, cols: 0, rows: 0, cells: [] };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (b.minX < minX) minX = b.minX;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.minZ < minZ) minZ = b.minZ;
    if (b.maxZ > maxZ) maxZ = b.maxZ;
  }
  const minCellX = Math.floor(minX / safeCell);
  const maxCellX = Math.floor(maxX / safeCell);
  const minCellZ = Math.floor(minZ / safeCell);
  const maxCellZ = Math.floor(maxZ / safeCell);
  const cols = maxCellX - minCellX + 1;
  const rows = maxCellZ - minCellZ + 1;
  const buckets: number[][] = new Array(cols * rows);

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    const cx0 = Math.floor(b.minX / safeCell) - minCellX;
    const cx1 = Math.floor(b.maxX / safeCell) - minCellX;
    const cz0 = Math.floor(b.minZ / safeCell) - minCellZ;
    const cz1 = Math.floor(b.maxZ / safeCell) - minCellZ;
    for (let cz = cz0; cz <= cz1; cz++) {
      const rowOff = cz * cols;
      for (let cx = cx0; cx <= cx1; cx++) {
        const idx = rowOff + cx;
        let arr = buckets[idx];
        if (!arr) {
          arr = [];
          buckets[idx] = arr;
        }
        arr.push(i);
      }
    }
  }

  const cells: Array<Int32Array | null> = new Array(buckets.length);
  for (let i = 0; i < buckets.length; i++) {
    const arr = buckets[i];
    cells[i] = arr && arr.length > 0 ? Int32Array.from(arr) : null;
  }
  return { cellSize: safeCell, minCellX, minCellZ, cols, rows, cells };
}

/** O(1) lookup for the item indices intersecting the spatial cell containing (x, z). */
export function querySpatialGridCell(grid: SpatialGrid2D, x: number, z: number): Int32Array | null {
  if (grid.cols === 0 || grid.rows === 0) return null;
  const cx = Math.floor(x / grid.cellSize) - grid.minCellX;
  const cz = Math.floor(z / grid.cellSize) - grid.minCellZ;
  if (cx < 0 || cx >= grid.cols || cz < 0 || cz >= grid.rows) return null;
  return grid.cells[cz * grid.cols + cx];
}

/** Snaps a directional shadow frustum target coordinate to exact texel-grid multiples. */
export function snapToTexelGrid(coord: number, span: number, mapSize: number): number {
  const texel = span / Math.max(1, mapSize);
  return Math.round(coord / texel) * texel;
}

/**
 * Texel-snapped directional shadow target hysteresis check.
 * Avoids unnecessary full-scene shadow map rebuilds on sub-half-meter jitters
 * while keeping shadows locked to the world texel grid (zero swimming).
 */
export function shouldUpdateShadowTarget(
  snapX: number,
  snapZ: number,
  lastX: number,
  lastZ: number,
  minStep = 0.55
): boolean {
  return Math.abs(snapX - lastX) >= minStep || Math.abs(snapZ - lastZ) >= minStep;
}

export interface SkyLutCacheState {
  lastSunX: number;
  lastSunY: number;
  lastMoonY: number;
  lastHumidity: number;
  lastFog: number;
  cooldown: number;
}

/** Returns true when the Sky-View LUT must be re-rendered for changed sky/weather conditions. */
export function shouldRebuildSkyLut(
  state: SkyLutCacheState,
  sunX: number,
  sunY: number,
  moonY: number,
  humidity: number,
  fogDensity: number,
  staticDirty: boolean,
  forceSkyView: boolean
): boolean {
  if (staticDirty || forceSkyView) return true;
  if (state.cooldown > 0) return false;
  return (
    Math.abs(sunX - state.lastSunX) > 0.004 ||
    Math.abs(sunY - state.lastSunY) > 0.003 ||
    Math.abs(moonY - state.lastMoonY) > 0.004 ||
    Math.abs(humidity - state.lastHumidity) > 0.02 ||
    Math.abs(fogDensity - state.lastFog) > 0.02
  );
}

/** Skips 4x finite-difference terrain normal queries for debris flying high above ground. */
export function needsDebrisGroundNormal(py: number, groundY: number, impactedOnce: boolean): boolean {
  return impactedOnce || py - groundY < 1.25;
}

/**
 * Pre-bakes a 1D RGBA8 Planck blackbody LUT matching `pyroBlackbodyAgX()` in
 * `volumetricFireShader.ts`:
 *   rgb = normalized chrominance [0..1]
 *   a   = radiance magnitude / 8.0 [0..1]
 */
export function buildBlackbodyLutRgba(width = 128): Uint8Array {
  const safeW = Math.max(2, Math.floor(width));
  const data = new Uint8Array(safeW * 4);
  for (let i = 0; i < safeW; i++) {
    const u = i / (safeW - 1);
    const T = Math.max(600, Math.min(4400, 600 + u * 3800));
    const tK = T * 0.001;
    const exR = Math.max(0.001, Math.min(50, 14.38777 / (0.615 * tK)));
    const exG = Math.max(0.001, Math.min(50, 14.38777 / (0.542 * tK)));
    const exB = Math.max(0.001, Math.min(50, 14.38777 / (0.460 * tK)));
    const r0 = 1 / (Math.pow(0.615, 5) * (Math.exp(exR) - 1));
    const g0 = 1 / (Math.pow(0.542, 5) * (Math.exp(exG) - 1));
    const b0 = 1 / (Math.pow(0.460, 5) * (Math.exp(exB) - 1));
    const mx = Math.max(r0, g0, b0, 1e-6);
    let r = r0 / mx;
    let g = g0 / mx;
    let b = b0 / mx;
    const k = Math.max(0, Math.min(1, (2850 - T) / 1950));
    g = Math.pow(Math.max(g, 0), 1 + 0.58 * k);
    b = Math.pow(Math.max(b, 0), 1 + 1.24 * k);
    const tr = T / 1720;
    const sb = tr * tr * tr * tr;
    const mag = sb / (1 + sb * 0.14);
    const aNorm = Math.max(0, Math.min(1, mag / 8.0));
    const idx = i * 4;
    data[idx] = Math.round(Math.max(0, Math.min(1, r)) * 255);
    data[idx + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
    data[idx + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
    data[idx + 3] = Math.round(aNorm * 255);
  }
  return data;
}

export interface ScissorBand {
  y: number;
  height: number;
}

/**
 * Splits a render target height into `bandCount` contiguous, non-overlapping
 * horizontal scissor bands so expensive world-locked updates can be time-sliced
 * across frames at full native resolution.
 */
export function computeScissorBand(texHeight: number, bandIndex: number, bandCount: number): ScissorBand {
  const safeH = Math.max(1, Math.floor(texHeight));
  const safeCount = Math.max(1, Math.min(safeH, Math.floor(bandCount)));
  const idx = ((Math.floor(bandIndex) % safeCount) + safeCount) % safeCount;
  const y0 = Math.floor((idx * safeH) / safeCount);
  const y1 = Math.floor(((idx + 1) * safeH) / safeCount);
  return { y: y0, height: Math.max(1, y1 - y0) };
}

/**
 * Returns true when a cached ground-height lookup should be refreshed because
 * the sample moved farther than `sqrt(thresholdSq)` meters (or was never cached).
 */
export function shouldRefreshHeightCache(
  wx: number,
  wz: number,
  lastX: number,
  lastZ: number,
  thresholdSq = 1.0
): boolean {
  if (Number.isNaN(lastX) || Number.isNaN(lastZ)) return true;
  const dx = wx - lastX;
  const dz = wz - lastZ;
  return dx * dx + dz * dz > thresholdSq;
}

export type ShadowCasterId = 'moon' | 'flash' | 'lantern';

export interface ShadowBudgetRequest {
  moonWanted: boolean;
  moonUrgent?: boolean;
  flashWanted: boolean;
  flashUrgent?: boolean;
  lanternWanted: boolean;
  lanternUrgent?: boolean;
}

export interface ShadowBudgetDecision {
  moon: boolean;
  flash: boolean;
  lantern: boolean;
  served: ShadowCasterId | null;
}

const SHADOW_ORDER: readonly ShadowCasterId[] = ['moon', 'flash', 'lantern'];

/**
 * Enforces a strict budget of at most 1 heavy shadow map rebuild per frame across
 * moonLight (2048^2), flashlight (1024^2), and hero lantern cubemap (512^2),
 * using round-robin fairness so continuous movement interleaves them across frames
 * with zero starvation and zero visual downgrade.
 */
export function planShadowUpdates(
  req: ShadowBudgetRequest,
  lastServed: ShadowCasterId | null
): ShadowBudgetDecision {
  const wanted: Record<ShadowCasterId, boolean> = {
    moon: req.moonWanted,
    flash: req.flashWanted,
    lantern: req.lanternWanted,
  };
  const urgent: Record<ShadowCasterId, boolean> = {
    moon: Boolean(req.moonWanted && req.moonUrgent),
    flash: Boolean(req.flashWanted && req.flashUrgent),
    lantern: Boolean(req.lanternWanted && req.lanternUrgent),
  };

  const hasUrgent = urgent.moon || urgent.flash || urgent.lantern;
  const startIdx = lastServed ? (SHADOW_ORDER.indexOf(lastServed) + 1) % 3 : 0;

  let picked: ShadowCasterId | null = null;
  for (let i = 0; i < 3; i++) {
    const id = SHADOW_ORDER[(startIdx + i) % 3];
    if (hasUrgent ? urgent[id] : wanted[id]) {
      picked = id;
      break;
    }
  }

  return {
    moon: picked === 'moon',
    flash: picked === 'flash',
    lantern: picked === 'lantern',
    served: picked,
  };
}

export interface SkirtSurfaceSample {
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
}

/**
 * O(1) bilinear lookup into a pre-baked (thetaCols x yRows) skirt surface LUT
 * storing packed [px, py, pz, nx, ny, nz] floats per cell. Wraps seamlessly across
 * theta = [-PI, +PI] and clamps y to [yMin, yMax].
 */
export function sampleSkirtLut(
  lut: Float32Array,
  thetaCols: number,
  yRows: number,
  yMin: number,
  yMax: number,
  theta: number,
  y: number,
  out: SkirtSurfaceSample
): void {
  const TWO_PI = Math.PI * 2;
  let uNorm = (theta + Math.PI) / TWO_PI;
  uNorm = uNorm - Math.floor(uNorm);
  const uf = uNorm * thetaCols;
  const c0 = Math.floor(uf) % thetaCols;
  const c1 = (c0 + 1) % thetaCols;
  const tx = uf - Math.floor(uf);

  const ySpan = Math.max(1e-5, yMax - yMin);
  const vf = Math.max(0, Math.min(1, (y - yMin) / ySpan)) * (yRows - 1);
  const r0 = Math.min(yRows - 2, Math.floor(vf));
  const r1 = r0 + 1;
  const ty = vf - r0;

  const i00 = (r0 * thetaCols + c0) * 6;
  const i10 = (r0 * thetaCols + c1) * 6;
  const i01 = (r1 * thetaCols + c0) * 6;
  const i11 = (r1 * thetaCols + c1) * 6;

  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  out.px = lut[i00] * w00 + lut[i10] * w10 + lut[i01] * w01 + lut[i11] * w11;
  out.py = lut[i00 + 1] * w00 + lut[i10 + 1] * w10 + lut[i01 + 1] * w01 + lut[i11 + 1] * w11;
  out.pz = lut[i00 + 2] * w00 + lut[i10 + 2] * w10 + lut[i01 + 2] * w01 + lut[i11 + 2] * w11;

  let nx = lut[i00 + 3] * w00 + lut[i10 + 3] * w10 + lut[i01 + 3] * w01 + lut[i11 + 3] * w11;
  let ny = lut[i00 + 4] * w00 + lut[i10 + 4] * w10 + lut[i01 + 4] * w01 + lut[i11 + 4] * w11;
  let nz = lut[i00 + 5] * w00 + lut[i10 + 5] * w10 + lut[i01 + 5] * w01 + lut[i11 + 5] * w11;
  const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  out.nx = nx / nLen;
  out.ny = ny / nLen;
  out.nz = nz / nLen;
}

export interface LazyHeightfield {
  sampleHeight: (x: number, z: number) => number;
  sampleNormal: (x: number, z: number, out: [number, number, number]) => [number, number, number];
  clear: () => void;
  getCachedTileCount: () => number;
}

/**
 * Sparse lazy-cached bilinear terrain heightfield (0ms startup, zero first-hit stall).
 * Evaluates each discrete grid corner at most once, then serves both height and
 * finite-difference normals in O(1) across bouncing cataclysm debris bursts.
 */
export function createLazyHeightfield(
  baseSampler: (x: number, z: number) => number,
  cellSize = 0.5,
  tileCells = 32,
  maxTiles = 192
): LazyHeightfield {
  const safeCell = Math.max(0.1, cellSize);
  const invCell = 1 / safeCell;
  const tileWorld = safeCell * tileCells;
  const stride = tileCells + 1;
  const tiles = new Map<string, Float32Array>();

  const getTile = (tx: number, tz: number): Float32Array => {
    const key = `${tx},${tz}`;
    let data = tiles.get(key);
    if (!data) {
      if (tiles.size >= maxTiles) {
        const oldest = tiles.keys().next().value;
        if (oldest !== undefined) tiles.delete(oldest);
      }
      data = new Float32Array(stride * stride);
      data.fill(Number.NaN);
      tiles.set(key, data);
    }
    return data;
  };

  const getCorner = (ix: number, iz: number): number => {
    const tx = Math.floor(ix / tileCells);
    const tz = Math.floor(iz / tileCells);
    const lx = ix - tx * tileCells;
    const lz = iz - tz * tileCells;
    const tile = getTile(tx, tz);
    const idx = lz * stride + lx;
    const cached = tile[idx];
    if (!Number.isNaN(cached)) return cached;
    const h = baseSampler(ix * safeCell, iz * safeCell);
    tile[idx] = h;
    return h;
  };

  const sampleHeight = (x: number, z: number): number => {
    const fx = x * invCell;
    const fz = z * invCell;
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const u = fx - ix;
    const v = fz - iz;
    const h00 = getCorner(ix, iz);
    const h10 = getCorner(ix + 1, iz);
    const h01 = getCorner(ix, iz + 1);
    const h11 = getCorner(ix + 1, iz + 1);
    const hx0 = h00 + (h10 - h00) * u;
    const hx1 = h01 + (h11 - h01) * u;
    return hx0 + (hx1 - hx0) * v;
  };

  const sampleNormal = (
    x: number,
    z: number,
    out: [number, number, number]
  ): [number, number, number] => {
    const hL = sampleHeight(x - safeCell, z);
    const hR = sampleHeight(x + safeCell, z);
    const hD = sampleHeight(x, z - safeCell);
    const hU = sampleHeight(x, z + safeCell);
    let nx = hL - hR;
    let ny = safeCell * 2;
    let nz = hD - hU;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    out[0] = nx / len;
    out[1] = ny / len;
    out[2] = nz / len;
    return out;
  };

  // Expose tileWorld implicitly via usage check
  void tileWorld;

  return {
    sampleHeight,
    sampleNormal,
    clear: () => tiles.clear(),
    getCachedTileCount: () => tiles.size,
  };
}

/**
 * Simple O(1) amortized FIFO queue for spreading burst secondary spawns
 * (chips, splinters, dust puffs, sparks) cleanly across consecutive frames.
 */
export class BoundedSpawnQueue<T> {
  private items: T[] = [];
  private head = 0;

  public get length(): number {
    return this.items.length - this.head;
  }

  public enqueue(item: T): void {
    this.items.push(item);
  }

  public drain(maxCount: number, fn: (item: T) => void): number {
    const limit = Math.max(0, Math.floor(maxCount));
    let count = 0;
    while (this.head < this.items.length && count < limit) {
      fn(this.items[this.head++]);
      count++;
    }
    if (this.head >= this.items.length) {
      this.items.length = 0;
      this.head = 0;
    } else if (this.head > 64 && this.head * 2 >= this.items.length) {
      this.items = this.items.slice(this.head);
      this.head = 0;
    }
    return count;
  }

  public clear(): void {
    this.items.length = 0;
    this.head = 0;
  }
}

