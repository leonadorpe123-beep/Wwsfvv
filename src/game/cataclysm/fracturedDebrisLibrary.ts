/**
 * Ultra-Detailed Multi-Scale Fractured PBR Debris & Articulated Ruin Library.
 * - Fixed maximum visual fidelity on BOTH desktop and mobile (zero downscaling).
 * - High-definition 512px stone & wood PBR triplets + dedicated wet peat soil PBR
 *   + woven frayed canvas cloth PBR + procedural contact/scorch/sawdust/root-pit decals.
 * - Dual-face fracture encoding via vertex colors:
 *     weathered/mossy/soot exterior  vs.  fresh pale cleaved interior
 *     (fibrous heartwood, pale granular granite/mortar, bright sheared steel).
 * - Real stepped radial splinter prism stumps, organic dirt-and-root rootballs,
 *   micro-gravel chips, razor wood splinters, bonded brick clusters, interior props,
 *   and articulated ruin shells with protruding ashlar stones, exposed timber framing,
 *   and bent iron rebar sticking out of fractured rims.
 */

import * as THREE from 'three';
import { computeRuinWallProfileHeight, type BuildingRuinArchetype } from './destructionCascadeMath';

function hash3(x: number, y: number, z: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453;
  return n - Math.floor(n);
}

function makeRng(seed: number): () => number {
  let s = (Math.floor(Math.abs(seed) * 9973) >>> 0) || 1;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Converts indexed geometry to non-indexed (disposing source) and passes through already non-indexed geometry without warning. */
function takeNonIndexed(src: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!src.index) return src;
  const out = src.toNonIndexed();
  src.dispose();
  return out;
}

/** Projects world-density box UVs using dominant vertex normal axis. */
function applyBoxUvs(geo: THREE.BufferGeometry, uvScale = 1.6): void {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ax = norm ? Math.abs(norm.getX(i)) : 0;
    const ay = norm ? Math.abs(norm.getY(i)) : 1;
    const az = norm ? Math.abs(norm.getZ(i)) : 0;
    if (ay >= ax && ay >= az) {
      uv[i * 2] = x * uvScale;
      uv[i * 2 + 1] = z * uvScale;
    } else if (ax >= az) {
      uv[i * 2] = z * uvScale;
      uv[i * 2 + 1] = y * uvScale;
    } else {
      uv[i * 2] = x * uvScale;
      uv[i * 2 + 1] = y * uvScale;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function paintColors(
  geo: THREE.BufferGeometry,
  fn: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => [number, number, number]
): void {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const [r, g, b] = fn(
      pos.getX(i),
      pos.getY(i),
      pos.getZ(i),
      norm ? norm.getX(i) : 0,
      norm ? norm.getY(i) : 1,
      norm ? norm.getZ(i) : 0
    );
    col[i * 3] = clamp01(r);
    col[i * 3 + 1] = clamp01(g);
    col[i * 3 + 2] = clamp01(b);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/** Builds a real tangent-space Sobel normalMap DataTexture (linear) from a height field [0..1]. */
function heightToNormalTexture(heights: Float32Array, size: number, strength = 2.8): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number): number => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heights[wy * size + wx];
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(((-dx * invLen) * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round(((-dy * invLen) * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round(((dz * invLen) * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Merges multiple compatible BufferGeometries (position, normal, uv, color). */
function mergeSimpleGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let vTotal = 0;
  let iTotal = 0;
  for (const g of geos) {
    vTotal += g.attributes.position.count;
    iTotal += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(vTotal * 3);
  const norm = new Float32Array(vTotal * 3);
  const uv = new Float32Array(vTotal * 2);
  const col = new Float32Array(vTotal * 3);
  const idx = new Uint32Array(iTotal);

  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    if (!g.attributes.normal) g.computeVertexNormals();
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    const c = g.attributes.color;
    for (let i = 0; i < p.count; i++) {
      const o3 = (vOff + i) * 3;
      const o2 = (vOff + i) * 2;
      pos[o3] = p.getX(i);
      pos[o3 + 1] = p.getY(i);
      pos[o3 + 2] = p.getZ(i);
      norm[o3] = n ? n.getX(i) : 0;
      norm[o3 + 1] = n ? n.getY(i) : 1;
      norm[o3 + 2] = n ? n.getZ(i) : 0;
      uv[o2] = u ? u.getX(i) : 0;
      uv[o2 + 1] = u ? u.getY(i) : 0;
      col[o3] = c ? c.getX(i) : 1;
      col[o3 + 1] = c ? c.getY(i) : 1;
      col[o3 + 2] = c ? c.getZ(i) : 1;
    }
    if (g.index) {
      const gi = g.index;
      for (let i = 0; i < gi.count; i++) idx[iOff + i] = gi.getX(i) + vOff;
      iOff += gi.count;
    } else {
      for (let i = 0; i < p.count; i++) idx[iOff + i] = vOff + i;
      iOff += p.count;
    }
    vOff += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

export interface PbrTextureTriplet {
  map: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
}

/**
 * Seamless tileable periodic lattice noise + fBM + Voronoi fracture edge helpers
 * (eliminates soft sinusoidal bands and gives crisp mineral cleavage & wood grain).
 */
function tileHash2(ix: number, iy: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  const n = Math.sin(px * 127.1 + py * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function tileValueNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = tileHash2(ix, iy, period, seed);
  const b = tileHash2(ix + 1, iy, period, seed);
  const c = tileHash2(ix, iy + 1, period, seed);
  const d = tileHash2(ix + 1, iy + 1, period, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function tileNoise(u: number, v: number, freq: number, seed: number): number {
  const p = Math.max(2, Math.round(freq * 2));
  const f0 = tileValueNoise(u, v, p, seed);
  const f1 = tileValueNoise(u, v, p * 2, seed + 17.3);
  const f2 = tileValueNoise(u, v, p * 4, seed + 41.9);
  return f0 * 0.56 + f1 * 0.29 + f2 * 0.15;
}

function tileVoronoiEdge(u: number, v: number, cells: number, seed: number): number {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  let d1 = 9;
  let d2 = 9;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      const ox = tileHash2(cx, cy, cells, seed) * 0.8 + 0.1;
      const oy = tileHash2(cx, cy, cells, seed + 13.7) * 0.8 + 0.1;
      const rx = dx + ox - fx;
      const ry = dy + oy - fy;
      const d = Math.hypot(rx, ry);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return d2 - d1;
}

/** High-definition 512px procedural PBR triplet for natural fractured Nordic granite, slate, quartz & damp moss. */
export function createFracturedStonePbr(size = 512): PbrTextureTriplet {
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const ctx = cCanvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Domain warp so strata & fissures fracture organically with zero geometric wallpaper grid
      const wx = u + (tileNoise(u, v, 2, 1.3) - 0.5) * 0.14 + (tileNoise(u, v, 5, 4.7) - 0.5) * 0.05;
      const wy = v + (tileNoise(u, v, 2, 8.1) - 0.5) * 0.14 + (tileNoise(u, v, 5, 3.2) - 0.5) * 0.05;

      const macro = tileNoise(wx, wy, 2, 11.4);
      const strata = tileNoise(wx * 1.0, wy * 2.0, 3, 23.7);
      const medium = tileNoise(wx, wy, 7, 37.9);
      const fine = hash3(x * 0.48, y * 0.48, 3, 29) * 0.55 + hash3(x * 0.18, y * 0.18, 4, 53) * 0.45;
      const microPore = hash3(x * 0.91, y * 0.91, 5, 79);

      // Sharp periodic Voronoi granite grain & hairline cleavage fissures
      const vEdge = tileVoronoiEdge(wx, wy, 7, 41.2);
      const vMicro = tileVoronoiEdge(wx + 0.37, wy + 0.19, 15, 67.5);
      const fissure = vEdge < 0.085 ? 1.0 - vEdge / 0.085 : 0.0;
      const microCrack = vMicro < 0.075 ? (1.0 - vMicro / 0.075) * 0.68 : 0.0;
      const crackAmt = Math.max(fissure, microCrack);

      // Subtle crystalline quartz/mica flecks & damp olive-charcoal lichen pockets
      const quartz = microPore > 0.935 && crackAmt < 0.15 ? (microPore - 0.935) / 0.065 : 0.0;
      const mica = microPore < 0.055 && crackAmt < 0.15 ? 1.0 : 0.0;
      const mossMask = clamp01((macro * 0.55 + medium * 0.45 - 0.66) * 4.5) * (crackAmt < 0.3 ? 1.0 : 0.3);
      const rustStain = clamp01((tileNoise(wx, wy, 3, 91.3) - 0.68) * 3.8);

      const h =
        0.54 +
        (strata - 0.5) * 0.24 +
        (medium - 0.5) * 0.20 +
        (fine - 0.5) * 0.14 -
        crackAmt * 0.48 -
        (microPore > 0.89 ? 0.09 : 0) +
        quartz * 0.08;
      heights[y * size + x] = clamp01(h);

      // Neutral cool-charcoal Nordic granite base (no loud white mortar lines or bright cream blocks)
      const soot = 0.72 + 0.28 * tileNoise(u, v, 1, 59.1);
      let lum = (106 + (strata - 0.5) * 38 + (medium - 0.5) * 34 + (fine - 0.5) * 28) * soot;
      let r = lum * 0.99;
      let g = lum * 0.99;
      let b = lum * 0.96;

      if (rustStain > 0.01) {
        r += rustStain * 24;
        g += rustStain * 10;
        b -= rustStain * 8;
      }
      if (mossMask > 0.01) {
        const mr = 58 + fine * 28;
        const mg = 68 + fine * 34;
        const mb = 48 + fine * 20;
        const k = mossMask * 0.68;
        r = r + (mr - r) * k;
        g = g + (mg - g) * k;
        b = b + (mb - b) * k;
      }
      if (quartz > 0.01) {
        const qAdd = quartz * 54;
        r += qAdd; g += qAdd; b += qAdd * 0.96;
      } else if (mica > 0.01) {
        r *= 0.58; g *= 0.58; b *= 0.62;
      }
      if (crackAmt > 0.01) {
        const k = crackAmt * 0.82;
        r = r * (1 - k) + 22 * k;
        g = g * (1 - k) + 21 * k;
        b = b * (1 - k) + 20 * k;
      }

      const idx = (y * size + x) * 4;
      img.data[idx] = Math.min(255, Math.max(0, r));
      img.data[idx + 1] = Math.min(255, Math.max(0, g));
      img.data[idx + 2] = Math.min(255, Math.max(0, b));
      img.data[idx + 3] = 255;

      // Specular dark mica & quartz vs matte dusty fracture planes & moss
      const baseRough = crackAmt > 0.25 ? 0.96 : mossMask > 0.35 ? 0.94 : quartz > 0.2 ? 0.52 : mica > 0.5 ? 0.44 : 0.78 + (1 - fine) * 0.16;
      const rv = Math.round(clamp01(baseRough) * 255);
      rough[idx] = rv;
      rough[idx + 1] = rv;
      rough[idx + 2] = rv;
      rough[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(cCanvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const normalMap = heightToNormalTexture(heights, size, 4.6);
  const roughnessMap = new THREE.DataTexture(rough, size, size, THREE.RGBAFormat);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.needsUpdate = true;
  return { map, normalMap, roughnessMap };
}

/** High-definition 512px procedural PBR triplet for domain-warped Nordic bark plates & split wood fibers. */
export function createDualWoodPbr(size = 512): PbrTextureTriplet {
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const ctx = cCanvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Organic low-frequency knot-whorl warping along longitudinal wood fibers
      const whorl = (tileNoise(u, v, 2, 19.3) - 0.5) * 0.14 + (tileNoise(u, v, 4, 43.1) - 0.5) * 0.045;
      const wu = u + whorl;
      const fiberA = tileNoise(wu * 3.0, v * 0.5, 4, 13.7);
      const fiberB = tileNoise(wu * 6.0, v * 1.0, 5, 27.3);
      const micro = hash3(x * 0.62, y * 0.11, 3, 73);
      const weather = tileNoise(u, v, 3, 71.9);

      // Deep irregular longitudinal bark fissures (no straight repeating horizontal stripes)
      const fissureNoise = Math.abs(tileNoise(wu * 2.0, v * 0.5, 5, 83.4) * 2.0 - 1.0);
      const fissure = fissureNoise < 0.095 ? 1.0 - fissureNoise / 0.095 : 0.0;
      const checkNoise = Math.abs(tileNoise(wu * 1.0, v * 2.0, 6, 51.2) * 2.0 - 1.0);
      const crossCheck = checkNoise < 0.042 ? (1.0 - checkNoise / 0.042) * 0.55 : 0.0;
      const furrow = Math.max(fissure, crossCheck);

      const h = 0.28 + fiberA * 0.34 + fiberB * 0.22 + micro * 0.16 - furrow * 0.48;
      heights[y * size + x] = clamp01(h);

      // Muted ash-brown/umber Nordic wood so vertex colors control bark vs pale split heartwood naturally
      const lum = (102 + fiberA * 46 + fiberB * 28 + micro * 18) * (0.76 + weather * 0.24) * (1.0 - furrow * 0.56);
      const idx = (y * size + x) * 4;
      img.data[idx] = Math.min(255, lum * 1.05);
      img.data[idx + 1] = Math.min(255, lum * 0.96);
      img.data[idx + 2] = Math.min(255, lum * 0.85);
      img.data[idx + 3] = 255;

      const rv = Math.round(clamp01(0.76 + (1 - fiberA) * 0.16 + furrow * 0.12) * 255);
      rough[idx] = rv;
      rough[idx + 1] = rv;
      rough[idx + 2] = rv;
      rough[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(cCanvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const normalMap = heightToNormalTexture(heights, size, 4.2);
  const roughnessMap = new THREE.DataTexture(rough, size, size, THREE.RGBAFormat);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.needsUpdate = true;
  return { map, normalMap, roughnessMap };
}

/** Dedicated wet peat soil + embedded pale gravel pebbles PBR triplet for uprooted rootballs! */
export function createWetSoilPbr(size = 256): PbrTextureTriplet {
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const ctx = cCanvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const clump = hash3(x * 0.08, y * 0.08, 1, 31) * 0.55 + hash3(x * 0.24, y * 0.24, 2, 57) * 0.45;
      const grit = hash3(x * 0.72, y * 0.72, 3, 91);
      const isPebble = grit > 0.945;
      const isRootFiber = Math.abs(Math.sin(x * 0.14 + y * 0.09 + clump * 5.0)) < 0.032;

      const h = isPebble ? 0.88 : isRootFiber ? 0.66 : 0.22 + clump * 0.54;
      heights[y * size + x] = clamp01(h);

      let r: number, g: number, b: number, rv: number;
      if (isPebble) {
        r = 128; g = 122; b = 112; rv = 195;
      } else if (isRootFiber) {
        r = 104; g = 74; b = 46; rv = 220;
      } else {
        const lum = 34 + clump * 46;
        r = lum * 1.18; g = lum * 0.86; b = lum * 0.62;
        rv = Math.round(clamp01(0.42 + clump * 0.36) * 255); // glossy wet clumped mud
      }
      const idx = (y * size + x) * 4;
      img.data[idx] = Math.min(255, r);
      img.data[idx + 1] = Math.min(255, g);
      img.data[idx + 2] = Math.min(255, b);
      img.data[idx + 3] = 255;
      rough[idx] = rv;
      rough[idx + 1] = rv;
      rough[idx + 2] = rv;
      rough[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(cCanvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const normalMap = heightToNormalTexture(heights, size, 4.0);
  const roughnessMap = new THREE.DataTexture(rough, size, size, THREE.RGBAFormat);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.needsUpdate = true;
  return { map, normalMap, roughnessMap };
}

/** Woven canvas cloth PBR triplet with frayed torn edges & soot staining. */
export function createWeaveClothPbr(size = 256): PbrTextureTriplet {
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const ctx = cCanvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const warp = Math.sin(x * 1.45) * 0.5 + 0.5;
      const weft = Math.sin(y * 1.45) * 0.5 + 0.5;
      const weave = ((x + y) % 2 === 0 ? warp : weft) * 0.55 + 0.45;
      const stain = hash3(x * 0.035, y * 0.035, 1, 83);
      const u = x / size - 0.5;
      const v = y / size - 0.5;
      const distEdge = Math.max(Math.abs(u), Math.abs(v)) * 2;
      const fray = distEdge + (hash3(x * 0.25, y * 0.25, 2, 19) - 0.5) * 0.26;
      const alpha = fray > 0.94 ? 0 : 255;

      heights[y * size + x] = weave;
      const lum = (138 + weave * 54) * (0.58 + stain * 0.42);
      const idx = (y * size + x) * 4;
      img.data[idx] = Math.min(255, lum * 1.04);
      img.data[idx + 1] = Math.min(255, lum * 0.94);
      img.data[idx + 2] = Math.min(255, lum * 0.78);
      img.data[idx + 3] = alpha;
      const rv = Math.round(clamp01(0.86 + (1 - weave) * 0.14) * 255);
      rough[idx] = rv; rough[idx + 1] = rv; rough[idx + 2] = rv; rough[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(cCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const normalMap = heightToNormalTexture(heights, size, 1.8);
  const roughnessMap = new THREE.DataTexture(rough, size, size, THREE.RGBAFormat);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.needsUpdate = true;
  return { map, normalMap, roughnessMap };
}

/** Alpha-cutout foliage bough texture (dilated edges so mipmaps never halo black). */
export function createDebrisFoliageTex(kind: 'pine' | 'oak', size = 256): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rng = makeRng(kind === 'pine' ? 771 : 993);

  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = kind === 'pine' ? '#3d2c1e' : '#4a3525';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.96);
  ctx.quadraticCurveTo(size * 0.48, size * 0.5, size * 0.51, size * 0.08);
  ctx.stroke();

  if (kind === 'pine') {
    for (let b = 0; b < 12; b++) {
      const t = 0.12 + (b / 11) * 0.8;
      const sy = size * t;
      const spread = (0.14 + Math.sin(t * Math.PI) * 0.35) * size;
      for (const side of [-1, 1]) {
        const tx = size * 0.5 + side * spread;
        const ty = sy - size * 0.08;
        ctx.strokeStyle = '#382a1d';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(size * 0.5, sy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        for (let n = 0; n < 26; n++) {
          const u = n / 25;
          const nx = size * 0.5 + (tx - size * 0.5) * u;
          const ny = sy + (ty - sy) * u;
          const ang = Math.atan2(ty - sy, tx - size * 0.5) + (rng() - 0.5) * 1.45;
          const len = 14 + rng() * 14;
          const shade = Math.round(48 + rng() * 34);
          ctx.strokeStyle = `rgb(${Math.round(shade * 0.62)}, ${shade + 24}, ${Math.round(shade * 0.55)})`;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(nx, ny);
          ctx.lineTo(nx + Math.cos(ang) * len, ny + Math.sin(ang) * len);
          ctx.stroke();
        }
      }
    }
  } else {
    for (let i = 0; i < 42; i++) {
      const a = rng() * Math.PI * 2;
      const r = Math.pow(rng(), 0.75) * size * 0.38;
      const lx = size * 0.5 + Math.cos(a) * r;
      const ly = size * 0.48 + Math.sin(a) * r * 1.05;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(a + (rng() - 0.5) * 0.9);
      const g = Math.round(62 + rng() * 46);
      const rr = Math.round(g * (0.72 + rng() * 0.45));
      ctx.fillStyle = `rgb(${rr}, ${g + 8}, ${Math.round(g * 0.45)})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, 18 + rng() * 10, 9 + rng() * 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  const fillR = kind === 'pine' ? 40 : 62;
  const fillG = kind === 'pine' ? 68 : 78;
  const fillB = kind === 'pine' ? 38 : 34;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 20) {
      d[i] = fillR; d[i + 1] = fillG; d[i + 2] = fillB;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Weathered dark forged iron & flaking oxide rust PBR triplet (zero polka-dot rivets). */
export function createShearedMetalPbr(size = 256): PbrTextureTriplet {
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const ctx = cCanvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const rustBase = tileNoise(u, v, 3, 71.1) * 0.62 + tileNoise(u, v, 7, 19.7) * 0.38;
      const flake = hash3(x * 0.55, y * 0.55, 2, 43);
      const streak = tileNoise(u * 4.0, v * 0.5, 6, 37.3);
      const isRust = rustBase + (flake - 0.5) * 0.24 > 0.52;
      const rustDeep = clamp01((rustBase - 0.52) * 3.0);
      const pit = flake < 0.08 ? 0.22 : 0.0;

      const idx = (y * size + x) * 4;
      heights[y * size + x] = clamp01(isRust ? 0.36 + flake * 0.28 - pit : 0.68 + streak * 0.16 - pit);
      if (isRust) {
        img.data[idx] = Math.round(78 + rustDeep * 42 + flake * 18);
        img.data[idx + 1] = Math.round(42 + rustDeep * 18 + flake * 10);
        img.data[idx + 2] = Math.round(28 + rustDeep * 8 + flake * 8);
      } else {
        const st = 46 + streak * 36 + flake * 12;
        img.data[idx] = Math.round(st * 0.96);
        img.data[idx + 1] = Math.round(st * 0.99);
        img.data[idx + 2] = Math.round(st * 1.04);
      }
      img.data[idx + 3] = 255;

      const rv = isRust ? Math.round(220 + flake * 28) : Math.round(82 + (1 - streak) * 54 + pit * 180);
      rough[idx] = rv; rough[idx + 1] = rv; rough[idx + 2] = rv; rough[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(cCanvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const normalMap = heightToNormalTexture(heights, size, 3.2);
  const roughnessMap = new THREE.DataTexture(rough, size, size, THREE.RGBAFormat);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.needsUpdate = true;
  return { map, normalMap, roughnessMap };
}

/**
 * High-resolution 512px procedural ground contact decals with matching normal & roughness maps:
 * radial blast soot + fractures, wet mud root pit splatter, and splintered sawdust rings.
 */
export function createGroundDecalTextures(size = 512): {
  scorchAo: THREE.CanvasTexture;
  scorchNormal: THREE.DataTexture;
  scorchRough: THREE.DataTexture;
  rootPit: THREE.CanvasTexture;
  rootPitNormal: THREE.DataTexture;
  rootPitRough: THREE.DataTexture;
  sawdust: THREE.CanvasTexture;
  sawdustNormal: THREE.DataTexture;
} {
  const buildBumpFromCanvas = (canvas: HTMLCanvasElement, strength: number, roughBase: number, roughSpan: number) => {
    const ctx = canvas.getContext('2d')!;
    const data = ctx.getImageData(0, 0, size, size).data;
    const heights = new Float32Array(size * size);
    const rough = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      const lum = (data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114) / 255;
      const alpha = data[i * 4 + 3] / 255;
      heights[i] = clamp01(0.5 + (lum - 0.5) * 0.85 * alpha);
      const rv = Math.round(clamp01(roughBase + (1 - lum) * roughSpan) * 255);
      rough[i * 4] = rv;
      rough[i * 4 + 1] = rv;
      rough[i * 4 + 2] = rv;
      rough[i * 4 + 3] = 255;
    }
    const normalMap = heightToNormalTexture(heights, size, strength);
    const roughnessMap = new THREE.DataTexture(rough, size, size, THREE.RGBAFormat);
    roughnessMap.wrapS = roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
    roughnessMap.colorSpace = THREE.NoColorSpace;
    roughnessMap.needsUpdate = true;
    return { normalMap, roughnessMap };
  };

  const makeRadial = (
    draw: (ctx: CanvasRenderingContext2D, r: number, rng: () => number) => void,
    seed: number,
    normalStrength: number,
    roughBase: number,
    roughSpan: number
  ) => {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d')!;
    draw(ctx, size * 0.5, makeRng(seed));
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const { normalMap, roughnessMap } = buildBumpFromCanvas(c, normalStrength, roughBase, roughSpan);
    return { tex, normalMap, roughnessMap };
  };

  const scorch = makeRadial((ctx, r, rng) => {
    const g = ctx.createRadialGradient(r, r, r * 0.06, r, r, r);
    g.addColorStop(0.0, 'rgba(10,9,8,0.95)');
    g.addColorStop(0.38, 'rgba(19,17,15,0.78)');
    g.addColorStop(0.68, 'rgba(32,27,23,0.40)');
    g.addColorStop(1.0, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, r * 2, r * 2);
    // Radial blast soot streaks & ash rays
    for (let i = 0; i < 64; i++) {
      const a = rng() * Math.PI * 2;
      const d = r * (0.12 + rng() * 0.62);
      ctx.fillStyle = `rgba(16,14,13,${0.16 + rng() * 0.28})`;
      ctx.beginPath();
      ctx.ellipse(r + Math.cos(a) * d, r + Math.sin(a) * d, (14 + rng() * 34) * (size / 512), (4 + rng() * 11) * (size / 512), a, 0, Math.PI * 2);
      ctx.fill();
    }
    // Fine pale lime/ash plaster ring flecks & hairline radial ground cracks
    ctx.strokeStyle = 'rgba(4,4,4,0.72)';
    for (let i = 0; i < 16; i++) {
      let a = rng() * Math.PI * 2;
      let cx = r + Math.cos(a) * r * 0.14;
      let cy = r + Math.sin(a) * r * 0.14;
      ctx.lineWidth = 1.2 + rng() * 2.2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let s = 0; s < 5; s++) {
        a += (rng() - 0.5) * 0.42;
        const step = r * (0.09 + rng() * 0.08);
        cx += Math.cos(a) * step;
        cy += Math.sin(a) * step;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }
    for (let i = 0; i < 140; i++) {
      const a = rng() * Math.PI * 2;
      const d = r * (0.28 + rng() * 0.54);
      const ash = Math.round(78 + rng() * 48);
      ctx.fillStyle = `rgba(${ash},${ash - 3},${ash - 7},${0.16 + rng() * 0.22})`;
      ctx.fillRect(r + Math.cos(a) * d, r + Math.sin(a) * d, 2 + rng() * 4, 2 + rng() * 4);
    }
  }, 101, 4.2, 0.86, 0.13);

  const rootPit = makeRadial((ctx, r, rng) => {
    const g = ctx.createRadialGradient(r, r, r * 0.05, r, r, r);
    g.addColorStop(0.0, 'rgba(13,9,6,0.97)');
    g.addColorStop(0.42, 'rgba(38,26,16,0.90)');
    g.addColorStop(0.74, 'rgba(54,37,24,0.48)');
    g.addColorStop(1.0, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, r * 2, r * 2);
    // Wet mud clods & outward splash droplets
    for (let i = 0; i < 72; i++) {
      const a = rng() * Math.PI * 2;
      const d = r * (0.2 + rng() * 0.58);
      ctx.fillStyle = `rgba(${62 + Math.round(rng() * 28)},${44 + Math.round(rng() * 20)},${28 + Math.round(rng() * 14)},${0.34 + rng() * 0.34})`;
      ctx.beginPath();
      ctx.ellipse(r + Math.cos(a) * d, r + Math.sin(a) * d, 4 + rng() * 12, 3 + rng() * 8, a, 0, Math.PI * 2);
      ctx.fill();
    }
  }, 202, 4.6, 0.44, 0.46);

  const sawdust = makeRadial((ctx, r, rng) => {
    for (let i = 0; i < 240; i++) {
      const a = rng() * Math.PI * 2;
      const d = r * Math.pow(rng(), 0.72) * 0.90;
      ctx.save();
      ctx.translate(r + Math.cos(a) * d, r + Math.sin(a) * d);
      ctx.rotate(rng() * Math.PI);
      const shade = Math.round(104 + rng() * 54);
      ctx.fillStyle = `rgba(${shade}, ${Math.round(shade * 0.78)}, ${Math.round(shade * 0.56)}, ${0.38 + (1 - d / r) * 0.38})`;
      ctx.fillRect(-(4 + rng() * 12) * (size / 512), -(1.2 + rng() * 2.2) * (size / 512), (8 + rng() * 22) * (size / 512), (2.2 + rng() * 4.2) * (size / 512));
      ctx.restore();
    }
  }, 303, 3.6, 0.88, 0.10);

  return {
    scorchAo: scorch.tex,
    scorchNormal: scorch.normalMap,
    scorchRough: scorch.roughnessMap,
    rootPit: rootPit.tex,
    rootPitNormal: rootPit.normalMap,
    rootPitRough: rootPit.roughnessMap,
    sawdust: sawdust.tex,
    sawdustNormal: sawdust.normalMap,
  };
}

/**
 * Alpha-cutout micro-clutter atlas (slate chips, plaster flakes, bent iron nails, charred twigs,
 * and glass glints) rendered in ONE single InstancedMesh draw call around craters and ruins.
 */
export function createMicroClutterAtlasTex(size = 256): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rng = makeRng(1409);
  ctx.clearRect(0, 0, size, size);

  // Scattered angular slate & granite chips
  for (let i = 0; i < 18; i++) {
    const cx = (0.14 + rng() * 0.72) * size;
    const cy = (0.48 + rng() * 0.46) * size;
    const rx = 5 + rng() * 11;
    const ry = 3 + rng() * 6;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rng() * Math.PI);
    const v = Math.round(52 + rng() * 68);
    ctx.fillStyle = `rgb(${v},${v - 2},${v - 4})`;
    ctx.beginPath();
    ctx.moveTo(-rx, 0);
    ctx.lineTo(-rx * 0.3, -ry);
    ctx.lineTo(rx * 0.8, -ry * 0.5);
    ctx.lineTo(rx, ry * 0.6);
    ctx.lineTo(-rx * 0.5, ry);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  // Pale lime-plaster flakes
  for (let i = 0; i < 12; i++) {
    const cx = (0.18 + rng() * 0.64) * size;
    const cy = (0.58 + rng() * 0.36) * size;
    const w = 6 + rng() * 10;
    const h = 3 + rng() * 5;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((rng() - 0.5) * 1.4);
    const p = Math.round(138 + rng() * 44);
    ctx.fillStyle = `rgb(${p},${p - 5},${p - 12})`;
    ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
    ctx.restore();
  }
  // Charred twigs & bent iron nails poking upward slightly
  for (let i = 0; i < 8; i++) {
    const bx = (0.2 + rng() * 0.6) * size;
    const by = (0.86 + rng() * 0.1) * size;
    const tx = bx + (rng() - 0.5) * 44;
    const ty = by - (24 + rng() * 52);
    ctx.strokeStyle = i % 2 === 0 ? '#241d19' : '#584438';
    ctx.lineWidth = i % 2 === 0 ? 3.2 : 2.1;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(tx, ty);
    ctx.stroke();
  }
  // Tiny glass glint flecks
  for (let i = 0; i < 6; i++) {
    const gx = (0.2 + rng() * 0.6) * size;
    const gy = (0.68 + rng() * 0.24) * size;
    ctx.fillStyle = 'rgba(205,222,226,0.92)';
    ctx.beginPath();
    ctx.moveTo(gx, gy - 4);
    ctx.lineTo(gx + 5, gy + 2);
    ctx.lineTo(gx - 3, gy + 4);
    ctx.closePath();
    ctx.fill();
  }

  // Dilate transparent pixels to prevent black alphaTest mipmap halos
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 24) {
      d[i] = 68; d[i + 1] = 64; d[i + 2] = 58;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Crossed 3-plane ground-hugging micro-clutter card geometry (1 draw call for thousands of micro-debris pieces). */
export function buildMicroClutterQuadGeo(): THREE.BufferGeometry {
  const planes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const g = new THREE.PlaneGeometry(0.95, 0.42);
    g.translate(0, 0.16, 0);
    g.rotateY((i / 3) * Math.PI);
    planes.push(takeNonIndexed(g));
  }
  const merged = mergeSimpleGeos(planes);
  paintColors(merged, (_x, y) => {
    const ao = 0.62 + clamp01(y / 0.36) * 0.38;
    return [ao, ao, ao];
  });
  return merged;
}

/** Crisp prismatic fractured concrete/ashlar slab: weathered mossy exterior vs pale rough freshly cleaved mortar interior. */
export function buildDualFaceStoneVariant(variant: 0 | 1 | 2): THREE.BufferGeometry {
  const seed = 101 + variant * 37;
  const rng = makeRng(seed);
  // Start from subdivided angular rectangular prism (zero rounded asteroid look!)
  const w = variant === 0 ? 1.12 : variant === 1 ? 0.68 : 0.44;
  const h = variant === 0 ? 0.28 : variant === 1 ? 0.46 : 0.24;
  const d = variant === 0 ? 0.72 : variant === 1 ? 0.86 : 0.36;
  const baseGeo = new THREE.BoxGeometry(w, h, d, 3, 2, 3);
  const bPos = baseGeo.attributes.position;

  // Deterministic sharp fracture plane shearing off 1-2 corners diagonally like real cleaved concrete/stone
  const shearCount = variant === 2 ? 2 : 3;
  const planes: Array<{ nx: number; ny: number; nz: number; offset: number }> = [];
  for (let p = 0; p < shearCount; p++) {
    const sx = p % 2 === 0 ? (rng() > 0.5 ? 1 : -1) : (rng() - 0.5) * 0.6;
    const sz = p % 2 === 1 ? (rng() > 0.5 ? 1 : -1) : (rng() - 0.5) * 0.7;
    const sy = 0.18 + rng() * 0.38;
    const len = Math.hypot(sx, sy, sz) || 1;
    const nx = sx / len;
    const ny = sy / len;
    const nz = sz / len;
    const extent = Math.abs(nx) * (w * 0.5) + Math.abs(ny) * (h * 0.5) + Math.abs(nz) * (d * 0.5);
    planes.push({ nx, ny, nz, offset: extent * (0.58 + rng() * 0.20) });
  }

  const freshMask = new Float32Array(bPos.count);
  for (let i = 0; i < bPos.count; i++) {
    let x = bPos.getX(i);
    let y = bPos.getY(i);
    let z = bPos.getZ(i);
    const n = hash3(x * 13, y * 13, z * 13, seed);
    const isTop = y > h * 0.22;
    const isBot = y < -h * 0.22;
    const jag = (n - 0.5) * (variant === 2 ? 0.045 : 0.075);
    // Keep top/bottom flat-bedded like real masonry slabs while edges fracture sharply
    x += jag;
    z += (hash3(z * 11, x * 17, y * 9, seed + 13) - 0.5) * (variant === 2 ? 0.042 : 0.072);
    y += (isTop || isBot ? jag * 0.28 : jag * 0.48);

    // Subtle stepped fracture ledge along one edge for architectural realism
    if (variant !== 2 && x > w * 0.22 && y > 0) {
      y -= 0.055 * (0.5 + n * 0.7);
    }

    let cleaved = 0;
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const dot = x * pl.nx + y * pl.ny + z * pl.nz;
      if (dot > pl.offset) {
        const push = dot - pl.offset;
        x -= pl.nx * push;
        y -= pl.ny * push;
        z -= pl.nz * push;
        cleaved = Math.max(cleaved, Math.min(1, push * 14 + 0.55));
      }
    }
    freshMask[i] = cleaved;
    bPos.setXYZ(i, x, y, z);
  }

  baseGeo.setAttribute('freshMask', new THREE.BufferAttribute(freshMask, 1));
  const geo = takeNonIndexed(baseGeo);
  geo.computeVertexNormals();
  applyBoxUvs(geo, variant === 2 ? 2.8 : 1.75);

  const pos = geo.attributes.position;
  const fm = geo.attributes.freshMask;
  const norm = geo.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const f = fm.getX(i);
    const grit = 0.78 + hash3(pos.getX(i) * 18, pos.getY(i) * 18, pos.getZ(i) * 18, seed + 5) * 0.32;
    const ny = norm.getY(i);
    const moss = ny > 0.52 && f < 0.2 ? 0.14 : 0.0;
    const sideDark = ny < -0.3 ? 0.78 : 1.0;
    // Damp weathered ashlar/concrete outer face vs dry dusty pale grey crushed aggregate interior
    const extR = (0.24 - moss * 0.32) * grit * sideDark;
    const extG = (0.25 + moss * 0.24) * grit * sideDark;
    const extB = (0.24 - moss * 0.36) * grit * sideDark;
    const intR = 0.54 * grit, intG = 0.52 * grit, intB = 0.48 * grit;
    col[i * 3] = clamp01(extR + (intR - extR) * f);
    col[i * 3 + 1] = clamp01(extG + (intG - extG) * f);
    col[i * 3 + 2] = clamp01(extB + (intB - extB) * f);
  }
  geo.deleteAttribute('freshMask');
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** Heavy fractured concrete slab with bent rusted steel rebar rods protruding from the broken face. */
export function buildReinforcedConcreteSlabGeo(seed = 211): THREE.BufferGeometry {
  const rng = makeRng(seed);
  const parts: THREE.BufferGeometry[] = [];
  const slab = buildDualFaceStoneVariant(0);
  slab.scale(1.18, 0.92, 1.05);
  parts.push(slab);

  // Two slightly bent dark rusted iron reinforcing bars jutting from the sheared edge
  for (let r = 0; r < 2; r++) {
    const barRaw = new THREE.CylinderGeometry(0.017, 0.019, 0.56 + r * 0.18, 6, 3);
    const bp = barRaw.attributes.position;
    const bendDir = r === 0 ? 1 : -1;
    for (let i = 0; i < bp.count; i++) {
      const y = bp.getY(i);
      const t = clamp01((y + 0.32) / 0.64);
      bp.setX(i, bp.getX(i) + t * t * 0.12 * bendDir);
      bp.setZ(i, bp.getZ(i) + t * t * 0.06 * (rng() > 0.5 ? 1 : -1));
    }
    barRaw.rotateZ(-Math.PI * 0.5 + (r === 0 ? 0.14 : -0.18));
    barRaw.rotateY((r === 0 ? 0.16 : -0.22));
    barRaw.translate(0.68, (r === 0 ? 0.02 : -0.04), (r === 0 ? -0.16 : 0.18));
    const bar = takeNonIndexed(barRaw);
    bar.computeVertexNormals();
    applyBoxUvs(bar, 4.0);
    paintColors(bar, (x) => {
      const tip = clamp01((x - 0.58) / 0.45);
      // Dark oxidized rust red-brown rebar matching ruinedStoneMat cleanly via vertex colors
      return [0.24 + tip * 0.14, 0.13 + tip * 0.04, 0.09];
    });
    parts.push(bar);
  }
  return mergeSimpleGeos(parts);
}

/** Heavy stepped concrete sub-slab produced when a collapsing wall panel splits on ground impact. */
export function buildConcreteSubSlabGeo(seed = 257): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const main = buildDualFaceStoneVariant(0);
  main.scale(0.95, 1.05, 0.92);
  parts.push(main);

  const lip = buildDualFaceStoneVariant(1);
  lip.scale(0.58, 0.62, 0.65);
  lip.rotateY(0.28);
  lip.translate(0.32, 0.05, -0.22);
  parts.push(lip);

  const merged = mergeSimpleGeos(parts);
  merged.computeVertexNormals();
  return merged;
}


/** Multi-shard angular crushed aggregate gravel cluster (flat-shaded dark slate & dusty mortar). */
export function buildGravelChipGeo(seed = 613): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rng = makeRng(seed);
  const shards = [
    { x: 0.0, y: 0.0, z: 0.0, r: 0.105, sy: 0.44 },
    { x: 0.085, y: -0.015, z: 0.055, r: 0.068, sy: 0.58 },
    { x: -0.075, y: -0.012, z: -0.048, r: 0.058, sy: 0.38 },
  ];
  for (let s = 0; s < shards.length; s++) {
    const sh = shards[s];
    const base = new THREE.OctahedronGeometry(sh.r, 0);
    const bp = base.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const n = hash3(bp.getX(i) * 18, bp.getY(i) * 18, bp.getZ(i) * 18, seed + s * 17);
      bp.setXYZ(
        i,
        bp.getX(i) * (0.72 + n * 0.78),
        bp.getY(i) * (sh.sy + n * 0.35),
        bp.getZ(i) * (0.68 + n * 0.72)
      );
    }
    base.rotateY(rng() * Math.PI);
    base.rotateZ((rng() - 0.5) * 0.6);
    base.translate(sh.x, sh.y, sh.z);
    const g = takeNonIndexed(base);
    g.computeVertexNormals();
    applyBoxUvs(g, 3.6);
    const tint = 0.24 + rng() * 0.16;
    paintColors(g, (_x, y) => {
      const bright = y > 0.02 ? tint + 0.14 : tint * 0.88;
      return [bright * 1.0, bright * 0.98, bright * 0.94];
    });
    parts.push(g);
  }
  return mergeSimpleGeos(parts);
}

/** Irregular chipped broken masonry & soot-stained mortar rubble clump (zero neat LEGO bricks). */
export function buildBrickClusterGeo(seed = 719): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rng = makeRng(seed);
  const chunks = [
    { x: -0.075, y: 0.0, z: 0.01, w: 0.19, h: 0.078, d: 0.115, ry: 0.14, rz: 0.06 },
    { x: 0.095, y: 0.018, z: -0.025, w: 0.15, h: 0.068, d: 0.105, ry: -0.22, rz: -0.09 },
    { x: 0.005, y: 0.072, z: 0.008, w: 0.14, h: 0.062, d: 0.098, ry: 0.38, rz: 0.11 },
  ];
  for (let k = 0; k < chunks.length; k++) {
    const o = chunks[k];
    const raw = new THREE.BoxGeometry(o.w, o.h, o.d, 3, 2, 2);
    const rp = raw.attributes.position;
    for (let i = 0; i < rp.count; i++) {
      const x = rp.getX(i);
      const y = rp.getY(i);
      const z = rp.getZ(i);
      const n = hash3(x * 24, y * 24, z * 24, seed + k * 29);
      const corner = Math.abs(x) > o.w * 0.3 && Math.abs(z) > o.d * 0.3 ? 1 : 0;
      const chip = corner && n > 0.55 ? 0.68 : 0.88 + n * 0.24;
      rp.setXYZ(i, x * chip + (n - 0.5) * 0.018, y * (0.86 + n * 0.26), z * chip + (n - 0.5) * 0.016);
    }
    raw.rotateY(o.ry);
    raw.rotateZ(o.rz);
    raw.translate(o.x, o.y, o.z);
    const b = takeNonIndexed(raw);
    b.computeVertexNormals();
    applyBoxUvs(b, 2.8);
    const clayShade = 0.32 + rng() * 0.10;
    paintColors(b, (_x, y, _z, _nx, ny) => {
      if (y < o.y - o.h * 0.26 || (k === 1 && ny < -0.4)) return [0.39, 0.37, 0.33]; // crusty weathered mortar
      return [clayShade * 1.12, clayShade * 0.56, clayShade * 0.42]; // soot-darkened russet clay
    });
    parts.push(b);
  }
  // Irregular mortar clump binding the broken masonry shards
  const mortarRaw = new THREE.IcosahedronGeometry(0.068, 0);
  mortarRaw.scale(1.5, 0.45, 1.1);
  mortarRaw.translate(0.0, 0.042, 0.0);
  const mortar = takeNonIndexed(mortarRaw);
  mortar.computeVertexNormals();
  applyBoxUvs(mortar, 3.2);
  paintColors(mortar, () => [0.38, 0.36, 0.32]);
  parts.push(mortar);
  return mergeSimpleGeos(parts);
}

/** Multi-shard jagged fractured wood splinter bundle with muted dry-spruce heartwood. */
export function buildWoodSplinterGeo(seed = 823): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rng = makeRng(seed);
  const blades = [
    { len: 0.46, w: 0.052, t: 0.016, oy: 0.0, oz: 0.0, ry: 0.0, rz: 0.0 },
    { len: 0.34, w: 0.036, t: 0.012, oy: 0.014, oz: 0.018, ry: 0.14, rz: 0.08 },
    { len: 0.28, w: 0.032, t: 0.011, oy: -0.012, oz: -0.015, ry: -0.18, rz: -0.06 },
  ];
  for (let b = 0; b < blades.length; b++) {
    const bl = blades[b];
    const raw = new THREE.BoxGeometry(bl.len, bl.w, bl.t, 4, 1, 1);
    const p = raw.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const t = clamp01((x + bl.len * 0.5) / bl.len);
      const taper = 1.0 - t * 0.90;
      const n = hash3(x * 16, p.getY(i) * 18, p.getZ(i) * 18, seed + b * 11);
      p.setY(i, p.getY(i) * taper + (n - 0.5) * 0.008);
      p.setZ(i, p.getZ(i) * (0.45 + taper * 0.55));
    }
    raw.rotateY(bl.ry + (rng() - 0.5) * 0.08);
    raw.rotateZ(bl.rz);
    raw.translate(0, bl.oy, bl.oz);
    const g = takeNonIndexed(raw);
    g.computeVertexNormals();
    applyBoxUvs(g, 2.6);
    paintColors(g, (x) => (x > -0.05 ? [0.54, 0.42, 0.29] : [0.21, 0.16, 0.12]));
    parts.push(g);
  }
  return mergeSimpleGeos(parts);
}

/** Dual-face splintered timber plank / beam with sharp non-indexed fracture ends & muted Nordic tones. */
export function buildDualFaceTimberVariant(variant: 0 | 1 | 2): THREE.BufferGeometry {
  const seed = 211 + variant * 43;
  const len = variant === 0 ? 1.98 : variant === 1 ? 1.18 : 0.72;
  const h = variant === 0 ? 0.13 : variant === 1 ? 0.18 : 0.06;
  const d = variant === 0 ? 0.26 : variant === 1 ? 0.18 : 0.11;
  const raw = new THREE.BoxGeometry(len, h, d, 9, 2, 2);
  const rp = raw.attributes.position;
  for (let i = 0; i < rp.count; i++) {
    let x = rp.getX(i);
    let y = rp.getY(i);
    let z = rp.getZ(i);
    const endT = Math.abs(x) / (len * 0.5);
    y += Math.sin(x * 2.4 + seed) * 0.02 + Math.cos(z * 14 + seed) * 0.008;
    z += Math.cos(x * 2.0 + seed * 0.6) * 0.016;
    if (endT > 0.62) {
      const tip = (endT - 0.62) / 0.38;
      const tooth = hash3(x * 3.1, y * 19, z * 15, seed);
      x += Math.sign(x) * (tooth - 0.28) * 0.46 * tip * (len / 1.6);
      y *= 1.0 - tip * (0.38 + 0.54 * (1 - tooth));
      z *= 1.0 - tip * (0.26 + 0.46 * tooth);
    }
    rp.setXYZ(i, x, y, z);
  }
  const geo = takeNonIndexed(raw);
  geo.computeVertexNormals();
  applyBoxUvs(geo, 1.35);
  paintColors(geo, (x, _y, z) => {
    const endFresh = clamp01((Math.abs(x) / (len * 0.5) - 0.58) / 0.28);
    const grain = 0.80 + 0.22 * Math.sin(z * 28 + x * 3 + seed);
    const extR = (variant === 1 ? 0.21 : 0.26) * grain;
    const extG = (variant === 1 ? 0.16 : 0.19) * grain;
    const extB = (variant === 1 ? 0.12 : 0.14) * grain;
    const intR = 0.56 * grain, intG = 0.43 * grain, intB = 0.30 * grain;
    return [
      extR + (intR - extR) * endFresh,
      extG + (intG - extG) * endFresh,
      extB + (intB - extB) * endFresh,
    ];
  });
  return geo;
}

/** Broken interior storytelling debris: mortise-and-tenon leg joint with nail or charred parchment page. */
export function buildInteriorPropGeo(variant: 0 | 1): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  if (variant === 0) {
    // Broken mortise-and-tenon wooden chair/table leg joint + snapped spindle + bent nail
    const legRaw = new THREE.CylinderGeometry(0.028, 0.036, 0.56, 6, 3);
    legRaw.rotateZ(0.24);
    const leg = takeNonIndexed(legRaw);
    leg.computeVertexNormals();
    applyBoxUvs(leg, 2.2);
    paintColors(leg, (_x, y) => (Math.abs(y) > 0.21 ? [0.54, 0.41, 0.28] : [0.24, 0.17, 0.12]));
    parts.push(leg);

    const railRaw = new THREE.BoxGeometry(0.42, 0.052, 0.044, 4, 1, 1);
    railRaw.rotateZ(-0.46);
    railRaw.translate(-0.08, 0.11, 0.03);
    const rail = takeNonIndexed(railRaw);
    rail.computeVertexNormals();
    applyBoxUvs(rail, 2.2);
    paintColors(rail, (x) => (x < -0.22 ? [0.52, 0.39, 0.27] : [0.26, 0.19, 0.14]));
    parts.push(rail);

    const spindleRaw = new THREE.BoxGeometry(0.024, 0.24, 0.024, 1, 2, 1);
    spindleRaw.rotateZ(0.65);
    spindleRaw.translate(0.11, -0.05, -0.02);
    const spindle = takeNonIndexed(spindleRaw);
    spindle.computeVertexNormals();
    applyBoxUvs(spindle, 2.8);
    paintColors(spindle, () => [0.36, 0.27, 0.19]);
    parts.push(spindle);
  } else {
    // Fluttering charred book/parchment page
    const p = new THREE.PlaneGeometry(0.32, 0.42, 3, 4);
    p.rotateX(-Math.PI / 2);
    const pos = p.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, Math.sin(x * 11) * 0.03 + Math.cos(z * 9) * 0.025);
    }
    p.computeVertexNormals();
    paintColors(p, (x, _y, z) => {
      const edge = Math.max(Math.abs(x) / 0.16, Math.abs(z) / 0.21);
      const char = edge > 0.72 ? 0.26 : 0.72;
      return [0.74 * char, 0.66 * char, 0.52 * char];
    });
    return p;
  }
  return mergeSimpleGeos(parts);
}

/** Cracked overlapping dark slate shingle cluster or bent corrugated oxidized iron plate. */
export function buildRoofShingleVariant(variant: 0 | 1): THREE.BufferGeometry {
  const seed = 313 + variant * 29;
  if (variant === 0) {
    const geo = new THREE.PlaneGeometry(1.65, 1.08, 10, 6);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const rib = Math.sin(x * 16.5) * 0.035;
      const arch = x * x * 0.16 - z * z * 0.22;
      const curl = Math.max(0, x + z - 0.5) * 0.48;
      const edge = Math.max(Math.abs(x) / 0.825, Math.abs(z) / 0.54);
      if (edge > 0.82) {
        const n = hash3(x * 5, 0, z * 5, seed);
        x += (n - 0.5) * 0.18;
        z += (n - 0.5) * 0.14;
      }
      pos.setXYZ(i, x, y + rib + arch + curl, z);
    }
    geo.computeVertexNormals();
    paintColors(geo, (x, _y, z) => {
      const rust = 0.5 + 0.5 * Math.sin(x * 4.5 + z * 5.2 + seed);
      return [0.22 + rust * 0.18, 0.17 + rust * 0.06, 0.16 + rust * 0.04];
    });
    return geo;
  }

  // 3 irregular cracked dark slate roof tiles with chipped corners (flat-shaded)
  const parts: THREE.BufferGeometry[] = [];
  const tiles = [
    { x: -0.09, y: 0.0, z: 0.02, w: 0.42, d: 0.31, ry: -0.22, rz: 0.04 },
    { x: 0.12, y: 0.028, z: -0.04, w: 0.38, d: 0.29, ry: 0.34, rz: -0.06 },
    { x: 0.01, y: 0.052, z: 0.08, w: 0.28, d: 0.22, ry: 0.88, rz: 0.08 },
  ];
  for (let k = 0; k < tiles.length; k++) {
    const t = tiles[k];
    const raw = new THREE.BoxGeometry(t.w, 0.032, t.d, 3, 1, 2);
    const p = raw.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      const n = hash3(x * 11, p.getY(i) * 11, z * 11, seed + k * 19);
      const diag = Math.abs(x) > t.w * 0.3 && Math.abs(z) > t.d * 0.3;
      if (diag && n > 0.48) {
        p.setX(i, x * 0.68);
        p.setZ(i, z * 0.72);
      } else {
        p.setX(i, x + (n - 0.5) * 0.028);
        p.setZ(i, z + (n - 0.5) * 0.024);
      }
    }
    raw.rotateY(t.ry);
    raw.rotateZ(t.rz);
    raw.translate(t.x, t.y, t.z);
    const g = takeNonIndexed(raw);
    g.computeVertexNormals();
    applyBoxUvs(g, 2.5);
    paintColors(g, (x) => {
      const edgeFresh = Math.abs(x - t.x) > t.w * 0.34 ? 0.5 : 0.0;
      const b = 0.17 + edgeFresh * 0.24;
      const moss = k === 1 && x > 0.1 ? 0.06 : 0.0;
      return [b * 0.96, b * 0.99 + moss, b * 1.03];
    });
    parts.push(g);
  }
  return mergeSimpleGeos(parts);
}

/** Realistic torn wrought-iron bar / bent steel rebar lattice fragment. */
export function buildTwistedMetalGeo(seed = 409): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const main = new THREE.CylinderGeometry(0.036, 0.046, 1.85, 6, 6);
  main.rotateZ(Math.PI / 2);
  const p = main.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    p.setY(i, p.getY(i) + Math.sin(x * 2.2 + seed) * 0.12 + x * x * 0.08);
    p.setZ(i, p.getZ(i) + Math.cos(x * 2.6 - seed) * 0.09);
  }
  main.computeVertexNormals();
  paintColors(main, (x) => {
    const sheared = clamp01((Math.abs(x) - 0.72) / 0.2);
    return [0.22 + sheared * 0.65, 0.20 + sheared * 0.65, 0.21 + sheared * 0.68];
  });
  parts.push(main);

  const strut = new THREE.CylinderGeometry(0.025, 0.028, 0.78, 5, 2);
  strut.rotateZ(0.65);
  strut.rotateY(0.3);
  strut.translate(-0.18, 0.12, 0.04);
  strut.computeVertexNormals();
  paintColors(strut, () => [0.28, 0.22, 0.21]);
  parts.push(strut);

  return mergeSimpleGeos(parts);
}

/** Ragged torn canvas / banner cloth tatter with UV mapping for weave alpha texture. */
export function buildClothTatterGeo(seed = 509): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(1.05, 0.72, 6, 4);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    y += Math.sin(x * 4.8 + seed) * 0.08 + Math.cos(z * 5.2 - seed) * 0.06;
    if (Math.abs(x) > 0.35 || Math.abs(z) > 0.24) {
      const n = hash3(x * 7, 0, z * 7, seed);
      x += (n - 0.5) * 0.2;
      z += (n - 0.5) * 0.16;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  paintColors(geo, (x, _y, z) => {
    const soot = 0.55 + 0.45 * hash3(x * 4, 1, z * 4, seed);
    return [0.74 * soot, 0.68 * soot, 0.56 * soot];
  });
  return geo;
}

/** Multi-card crossed leafy branch / pine bough geometry. */
export function buildFoliageBoughGeo(seed = 607): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const cards = [
    { rx: -Math.PI / 2 + 0.15, ry: 0, rz: 0, w: 1.45, h: 1.55, y: 0.05 },
    { rx: -Math.PI / 2 + 0.52, ry: 0.65, rz: 0.15, w: 1.25, h: 1.35, y: 0.16 },
    { rx: -Math.PI / 2 - 0.45, ry: -0.75, rz: -0.1, w: 1.18, h: 1.25, y: 0.14 },
  ];
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const g = new THREE.PlaneGeometry(c.w, c.h, 2, 2);
    const p = g.attributes.position;
    for (let v = 0; v < p.count; v++) {
      const py = p.getY(v);
      p.setZ(v, -(py * py) * 0.18 + (hash3(v, i, 1, seed) - 0.5) * 0.08);
    }
    g.rotateX(c.rx);
    g.rotateY(c.ry);
    g.rotateZ(c.rz);
    g.translate(0, c.y, 0);
    g.computeVertexNormals();
    paintColors(g, () => [0.92, 0.94, 0.90]);
    parts.push(g);
  }
  return mergeSimpleGeos(parts);
}

/** Single fluttering leaf / pine needle cluster card. */
export function buildLeafClusterCardGeo(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(0.46, 0.46, 2, 2);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    p.setY(i, (x * x - z * z) * 0.55);
  }
  g.computeVertexNormals();
  paintColors(g, () => [0.9, 0.95, 0.85]);
  return g;
}

/**
 * Gnarled root-flared tree stump with asymmetric flat-bladed splinter planks,
 * peeling weathered bark flaps, and muted dry-spruce heartwood (no bright orange cones).
 */
export function buildDetailedStumpGeo(seed = 21): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const baseH = 0.90;
  const trunk = new THREE.CylinderGeometry(0.28, 0.62, baseH, 14, 5, false);
  trunk.translate(0, baseH * 0.5 - 0.28, 0);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const ang = Math.atan2(z, x);
    const r = Math.hypot(x, z);
    const t = clamp01((y + 0.28) / baseH);
    if (t < 0.55 && r > 0.04) {
      const flute = 1.0 + Math.sin(ang * 5.0 + seed) * 0.32 * (1 - t / 0.55) + Math.cos(ang * 3.0 - seed) * 0.14 * (1 - t / 0.55);
      x *= flute; z *= flute;
    }
    if (t > 0.85 && r < 0.28) {
      // Slightly hollowed split crater top so splinters frame a real broken core
      y -= (1 - r / 0.28) * 0.11 + hash3(x * 8, 0, z * 8, seed) * 0.06;
    }
    pos.setXYZ(i, x, y, z);
  }
  const trunkFlat = takeNonIndexed(trunk);
  trunkFlat.computeVertexNormals();
  applyBoxUvs(trunkFlat, 1.75);
  paintColors(trunkFlat, (_x, y, _z, _nx, ny) => {
    if (ny > 0.55) return [0.50, 0.38, 0.26];
    const mossBase = clamp01(1.0 - (y + 0.15) / 0.42);
    const bark = 0.19 + 0.09 * (1 - clamp01(y / 0.9));
    return [bark * (1.08 - mossBase * 0.28), bark * (0.90 + mossBase * 0.12), bark * (0.72 - mossBase * 0.22)];
  });
  parts.push(trunkFlat);

  // 11 asymmetric flat-bladed heartwood splinter planks (varied width/thickness/tilt, NOT cones!)
  const rng = makeRng(seed + 41);
  for (let k = 0; k < 11; k++) {
    const a = (k / 11) * Math.PI * 2 + (rng() - 0.5) * 0.34;
    const rad = 0.08 + rng() * 0.18;
    const sh = 0.24 + rng() * 0.62;
    const sw = 0.055 + rng() * 0.075;
    const st = 0.022 + rng() * 0.028;
    const raw = new THREE.BoxGeometry(sw, sh, st, 2, 3, 1);
    const sp = raw.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const sy = sp.getY(i) + sh * 0.5;
      const u = clamp01(sy / sh);
      const n = hash3(sp.getX(i) * 20, sy * 14, sp.getZ(i) * 20, seed + k * 13);
      sp.setX(i, sp.getX(i) * (1.0 - u * (0.62 + n * 0.28)));
      sp.setZ(i, sp.getZ(i) * (1.0 - u * 0.58));
      sp.setY(i, sy + (u > 0.7 ? (n - 0.4) * 0.12 : 0));
    }
    raw.rotateY(a + Math.PI * 0.5 + (rng() - 0.5) * 0.55);
    raw.rotateZ((rng() - 0.5) * 0.28);
    raw.rotateX((rng() - 0.5) * 0.22);
    raw.translate(Math.cos(a) * rad, 0.52, Math.sin(a) * rad);
    const shard = takeNonIndexed(raw);
    shard.computeVertexNormals();
    applyBoxUvs(shard, 2.3);
    paintColors(shard, (_x, y) => {
      const tip = clamp01((y - 0.55) / sh);
      return [0.46 + tip * 0.13, 0.35 + tip * 0.10, 0.24 + tip * 0.08];
    });
    parts.push(shard);
  }
  // 5 irregular curled dark bark flaps peeling outward near snap collar
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + rng() * 0.55;
    const rawFlap = new THREE.BoxGeometry(0.13 + rng() * 0.05, 0.32 + rng() * 0.12, 0.028, 2, 2, 1);
    rawFlap.translate(0, 0.16, 0);
    rawFlap.rotateX(0.38 + rng() * 0.42);
    rawFlap.rotateY(a);
    rawFlap.translate(Math.cos(a) * 0.28, 0.44, Math.sin(a) * 0.28);
    const flap = takeNonIndexed(rawFlap);
    flap.computeVertexNormals();
    applyBoxUvs(flap, 2.0);
    paintColors(flap, (_x, y) => (y > 0.60 ? [0.42, 0.31, 0.22] : [0.18, 0.14, 0.11]));
    parts.push(flap);
  }
  return mergeSimpleGeos(parts);
}

/**
 * Uprooted wet rootball earth clump — meant to render with dedicated wetSoilMat!
 * Contains organic peat mass + protruding twisted roots with pale broken tips.
 */
export function buildRootballGeo(seed = 811): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const dirt = new THREE.IcosahedronGeometry(0.92, 2);
  const dp = dirt.attributes.position;
  for (let i = 0; i < dp.count; i++) {
    let x = dp.getX(i);
    let y = dp.getY(i);
    let z = dp.getZ(i);
    const n = hash3(x * 4, y * 4, z * 4, seed);
    x *= 1.32 * (0.76 + n * 0.48);
    y *= 0.64 * (0.78 + n * 0.38);
    z *= 1.28 * (0.76 + n * 0.48);
    dp.setXYZ(i, x, y, z);
  }
  dirt.translate(0, 0.26, 0);
  dirt.computeVertexNormals();
  applyBoxUvs(dirt, 1.8);
  paintColors(dirt, (_x, y) => (y > 0.35 ? [0.46, 0.39, 0.32] : [0.24, 0.19, 0.15]));
  parts.push(dirt);

  const rng = makeRng(seed + 13);
  for (let k = 0; k < 11; k++) {
    const a = (k / 11) * Math.PI * 2 + (rng() - 0.5) * 0.3;
    const len = 0.88 + rng() * 0.92;
    const r = new THREE.CylinderGeometry(0.018, 0.115, len, 6, 3);
    r.translate(0, len * 0.5, 0);
    r.rotateZ(0.82 + rng() * 0.58);
    r.rotateY(a);
    r.translate(Math.cos(a) * 0.34, 0.26, Math.sin(a) * 0.34);
    r.computeVertexNormals();
    paintColors(r, (_x, y) => {
      const tip = clamp01(y / len);
      return [0.55 + tip * 0.42, 0.42 + tip * 0.38, 0.30 + tip * 0.30];
    });
    parts.push(r);
  }
  return mergeSimpleGeos(parts);
}

/**
 * Detailed snapped tree trunk oriented along local X (matches tipping tree length exactly!).
 */
export function buildDetailedTrunkVariant(variant: 0 | 1): THREE.BufferGeometry {
  const seed = variant === 0 ? 33 : 91;
  const len = variant === 0 ? 7.6 : 5.8;
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(variant === 0 ? 0.10 : 0.15, 0.34, len, 10, 8, false);
  trunk.rotateZ(Math.PI / 2);
  const p = trunk.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    let y = p.getY(i);
    let z = p.getZ(i);
    const t = (x + len * 0.5) / len;
    const bend = variant === 0 ? 0.12 : 0.26;
    y += Math.sin(t * Math.PI * 1.25 + seed) * bend;
    z += Math.cos(t * Math.PI * 1.1 - seed) * bend * 0.65;
    if (t < 0.08) {
      const ang = Math.atan2(z, y);
      x -= (0.45 + 0.55 * Math.sin(ang * 7.0 + seed)) * 0.48;
    }
    const ridge = 1.0 + 0.09 * Math.sin(Math.atan2(z, y) * 7.0 + x * 2.3);
    p.setXYZ(i, x, y * ridge, z * ridge);
  }
  trunk.computeVertexNormals();
  applyBoxUvs(trunk, 1.8);
  paintColors(trunk, (x) => {
    const t = (x + len * 0.5) / len;
    if (t < 0.11) return [0.54, 0.42, 0.29];
    const c = 0.20 + 0.10 * t;
    return [c * 1.10, c * 0.88, c * 0.70];
  });
  parts.push(trunk);

  const rng = makeRng(seed + 17);
  const stubCount = variant === 0 ? 6 : 5;
  for (let k = 0; k < stubCount; k++) {
    const t = 0.24 + (k / stubCount) * 0.62;
    const bx = -len * 0.5 + t * len;
    const a = k * 2.35 + rng() * 0.8;
    const slen = (variant === 0 ? 0.9 : 1.35) * (0.65 + rng() * 0.6);
    const st = new THREE.CylinderGeometry(0.025, 0.072, slen, 5, 2);
    st.translate(0, slen * 0.5, 0);
    st.rotateX(Math.PI * 0.35 + rng() * 0.3);
    st.rotateY(a);
    st.rotateZ(-Math.PI * 0.18);
    st.translate(bx, 0, 0);
    st.computeVertexNormals();
    paintColors(st, (_x, y) => (Math.abs(y) > slen * 0.4 ? [0.52, 0.40, 0.27] : [0.22, 0.17, 0.13]));
    parts.push(st);
  }
  return mergeSimpleGeos(parts);
}

/**
 * Generates an upright tipping tree matching the EXACT length/silhouette of buildDetailedTrunkVariant
 * with a gnarled bark-ridged bent trunk, snapped splinter base collar, protruding branch stubs,
 * and drooping multi-angle volumetric boughs (no smooth broomstick or flat paper umbrellas).
 */
export function buildTippingTreeMesh(
  kind: 'pine' | 'oak' | 'dead',
  barkMat: THREE.Material,
  folMat: THREE.Material
): { group: THREE.Group; disposables: THREE.BufferGeometry[]; length: number } {
  const group = new THREE.Group();
  const disposables: THREE.BufferGeometry[] = [];
  const trunkH = kind === 'oak' ? 5.8 : 7.6;
  const seed = kind === 'oak' ? 91 : 33;
  const rng = makeRng(seed + 11);

  const trunkGeo = new THREE.CylinderGeometry(kind === 'oak' ? 0.14 : 0.09, 0.35, trunkH, 10, 8, false);
  trunkGeo.translate(0, trunkH * 0.5, 0);
  const tp = trunkGeo.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    let x = tp.getX(i);
    let y = tp.getY(i);
    let z = tp.getZ(i);
    const t = clamp01(y / trunkH);
    const bend = kind === 'oak' ? 0.24 : 0.12;
    x += Math.sin(t * Math.PI * 1.25 + seed) * bend;
    z += Math.cos(t * Math.PI * 1.1 - seed) * bend * 0.65;
    const ridge = 1.0 + 0.11 * Math.sin(Math.atan2(z, x) * 7.0 + y * 2.1);
    x *= ridge;
    z *= ridge;
    // Jagged torn bottom fracture ring so it visually breaks off the stump
    if (t < 0.08) {
      const ang = Math.atan2(z, x);
      y -= (0.28 + 0.45 * Math.sin(ang * 6.0 + seed)) * 0.34;
    }
    tp.setXYZ(i, x, y, z);
  }
  const trunkFlat = takeNonIndexed(trunkGeo);
  trunkFlat.computeVertexNormals();
  paintColors(trunkFlat, (_x, y) => (y < 0.52 ? [0.52, 0.40, 0.27] : [0.21 + (y / trunkH) * 0.06, 0.17 + (y / trunkH) * 0.04, 0.13 + (y / trunkH) * 0.03]));
  applyBoxUvs(trunkFlat, 1.8);
  const trunk = new THREE.Mesh(trunkFlat, barkMat);
  trunk.castShadow = true;
  group.add(trunk);
  disposables.push(trunkFlat);

  // Protruding snapped side branch stubs along trunk for real falling silhouette
  const stubCount = kind === 'dead' ? 7 : 5;
  for (let i = 0; i < stubCount; i++) {
    const slen = kind === 'dead' ? (1.45 + rng() * 0.85) : (0.75 + rng() * 0.72);
    const bgRaw = new THREE.CylinderGeometry(0.018, kind === 'dead' ? 0.075 : 0.058, slen, 5, 2);
    bgRaw.translate(0, slen * 0.5, 0);
    bgRaw.rotateZ((i % 2 === 0 ? 1 : -1) * (0.68 + rng() * 0.38));
    bgRaw.rotateY(i * 1.95 + rng() * 0.4);
    bgRaw.translate(0, (kind === 'oak' ? 2.1 : 1.9) + i * (kind === 'dead' ? 0.72 : 0.88), 0);
    const bg = takeNonIndexed(bgRaw);
    bg.computeVertexNormals();
    applyBoxUvs(bg, 2.0);
    paintColors(bg, (_x, y) => (y > slen * 0.65 && kind !== 'dead' ? [0.46, 0.35, 0.24] : [0.21, 0.17, 0.14]));
    const bm = new THREE.Mesh(bg, barkMat);
    bm.castShadow = true;
    group.add(bm);
    disposables.push(bg);
  }

  if (kind !== 'dead') {
    const boughGeo = buildFoliageBoughGeo(kind === 'pine' ? 611 : 711);
    disposables.push(boughGeo);
    const tiers = kind === 'pine' ? 7 : 6;
    for (let i = 0; i < tiers; i++) {
      const m = new THREE.Mesh(boughGeo, folMat);
      const t = i / Math.max(1, tiers - 1);
      const sc = kind === 'pine' ? (1.92 - t * 1.18) : (1.55 + (1 - Math.abs(t - 0.45)) * 0.42);
      m.scale.set(sc, sc * (0.85 + rng() * 0.32), sc * (0.88 + rng() * 0.26));
      const ang = i * 2.25 + rng() * 0.35;
      const rad = kind === 'oak' ? (0.48 + rng() * 0.42) : (0.14 + (1 - t) * 0.28);
      m.position.set(
        Math.cos(ang) * rad,
        kind === 'pine' ? 2.4 + t * 4.7 : 3.25 + t * 2.15,
        Math.sin(ang) * rad
      );
      // Slight droop tilt so boughs never read as flat horizontal discs
      m.rotation.set((rng() - 0.5) * 0.42 + (kind === 'pine' ? 0.22 : 0), ang, (rng() - 0.5) * 0.36);
      m.castShadow = true;
      group.add(m);
    }
  }
  return { group, disposables, length: trunkH };
}

/**
 * Generates a solid, flat-faceted fractured masonry/timber wall slab for realistic hinged
 * architectural collapse: stepped diagonal ashlar blocks, cleaved pale interior fracture edge,
 * and zero pinched papery spikes. Origin sits at bottom edge.
 */
export function buildTippingWallPanelGeo(
  w: number,
  h: number,
  thickness: number,
  seed: number,
  isWood: boolean
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rng = makeRng(seed + 11);
  const diagTilt = seed % 2 === 0 ? 1 : -1;
  const courseCount = Math.max(3, Math.floor(h / (isWood ? 0.36 : 0.42)));
  const courseH = h / courseCount;

  for (let row = 0; row < courseCount; row++) {
    const ry = row * courseH;
    const cols = Math.max(2, Math.floor(w / (isWood ? 1.15 : 0.85)));
    const segW = w / cols;
    const stagger = (row % 2) * segW * 0.42;

    for (let col = 0; col < cols; col++) {
      const cx = (col + 0.5) * segW - w * 0.5 + (col === cols - 1 ? 0 : stagger * 0.25);
      const tx = cx / Math.max(0.5, w * 0.5);
      const shearH = h * (0.76 + tx * diagTilt * 0.24) + (rng() - 0.5) * courseH * 1.15;
      if (ry > shearH) continue;
      // Slight broken edge gaps near top rows for jagged natural fracture silhouette
      if (ry > shearH - courseH * 1.15 && rng() < 0.22) continue;

      const bw = segW * (0.94 + rng() * 0.08);
      const bh = Math.min(courseH * (0.98 + rng() * 0.08), Math.max(courseH * 0.45, shearH - ry));
      const bd = thickness * (0.90 + rng() * 0.22);
      const block = takeNonIndexed(new THREE.BoxGeometry(bw, bh, bd, 1, 1, 1));
      const bp = block.attributes.position;
      for (let v = 0; v < bp.count; v++) {
        const n = hash3(bp.getX(v) * 6 + cx, bp.getY(v) * 6 + ry, bp.getZ(v) * 6, seed + row * 17 + col * 31);
        bp.setXYZ(
          v,
          bp.getX(v) + (n - 0.5) * 0.045,
          bp.getY(v) + (n - 0.5) * 0.032,
          bp.getZ(v) + (n - 0.5) * 0.045
        );
      }
      block.translate(cx, ry + bh * 0.5, (rng() - 0.5) * 0.035);
      block.computeVertexNormals();
      applyBoxUvs(block, isWood ? 1.05 : 0.85);
      const topRow = ry + bh >= shearH - courseH * 0.55;
      const shade = 0.24 + rng() * 0.09;
      paintColors(block, (_x, _y, _z, _nx, ny, nz) => {
        const fresh = topRow && ny > 0.35 ? 1.38 : 1.0;
        const interior = nz < -0.4 ? 0.78 : 1.0;
        if (isWood) {
          return [shade * 1.15 * fresh * interior, shade * 0.88 * fresh * interior, shade * 0.64 * fresh * interior];
        }
        return [shade * 1.06 * fresh * interior, shade * 1.03 * fresh * interior, shade * 0.98 * fresh * interior];
      });
      parts.push(block);
    }
  }
  if (parts.length === 0) {
    const fallback = takeNonIndexed(new THREE.BoxGeometry(w, Math.max(0.4, h * 0.4), thickness));
    fallback.translate(0, Math.max(0.2, h * 0.2), 0);
    fallback.computeVertexNormals();
    applyBoxUvs(fallback, 0.9);
    paintColors(fallback, () => (isWood ? [0.28, 0.21, 0.15] : [0.30, 0.29, 0.27]));
    parts.push(fallback);
  }
  return mergeSimpleGeos(parts);
}

export interface RuinShellOptions {
  /** 0 = low asymmetric breached shell, 1 = blown-down foundation stub, 2 = 100% leveled rubble mound. */
  collapseLevel?: 0 | 1 | 2;
  /** World-local angle (radians, atan2(z, x)) facing the incoming shockwave breach. */
  breachAngle?: number;
}

/** Helper to transform a non-indexed BufferGeometry in place with translation + Euler XYZ + scale. */
function placeGeo(
  src: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1
): THREE.BufferGeometry {
  const mat = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz)
  );
  src.applyMatrix4(mat);
  return src;
}

/**
 * Generates an articulated, thick, flat-faceted ruin shell merged by material (2-5 draw calls total!)
 * with progressive collapse levels:
 *   0 = low breached ashlar masonry courses (zero tall cardboard corner spikes!)
 *   1 = blown-down jagged foundation stub + tumbled beams
 *   2 = 100% leveled ground-hugging rubble/ash mound
 */
export function buildArchetypeRuinShell(
  archetype: BuildingRuinArchetype,
  width: number,
  depth: number,
  wallHeight: number,
  seed: number,
  stoneMat: THREE.Material,
  woodMat: THREE.Material,
  metalMat: THREE.Material,
  clothMat: THREE.Material,
  emberMat: THREE.Material,
  options?: RuinShellOptions
): { group: THREE.Group; disposables: THREE.BufferGeometry[] } {
  const collapseLevel: 0 | 1 | 2 = options?.collapseLevel ?? 0;
  const breachAngle: number = options?.breachAngle ?? Math.PI * 0.5;
  const group = new THREE.Group();
  const disposables: THREE.BufferGeometry[] = [];
  const rng = makeRng(seed + collapseLevel * 97);

  const stoneParts: THREE.BufferGeometry[] = [];
  const woodParts: THREE.BufferGeometry[] = [];
  const metalParts: THREE.BufferGeometry[] = [];
  const clothParts: THREE.BufferGeometry[] = [];
  const emberParts: THREE.BufferGeometry[] = [];

  const stoneProto = buildDualFaceStoneVariant(0);
  const stoneProtoAlt = buildDualFaceStoneVariant(1);
  const timberProto = buildDualFaceTimberVariant(0);
  const timberProtoAlt = buildDualFaceTimberVariant(2);
  const cloneNonIndexed = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
    const c = g.clone();
    return c.index ? takeNonIndexed(c) : c;
  };

  const pushStoneChunk = (
    x: number, y: number, z: number,
    rx: number, ry: number, rz: number,
    sx: number, sy: number, sz: number,
    alt = false
  ): void => {
    const g = cloneNonIndexed(alt ? stoneProtoAlt : stoneProto);
    placeGeo(g, x, y, z, rx, ry, rz, sx, sy, sz);
    stoneParts.push(g);
  };

  const pushTimber = (
    x: number, y: number, z: number,
    rx: number, ry: number, rz: number,
    sx: number, sy: number, sz: number,
    alt = false
  ): void => {
    const g = cloneNonIndexed(alt ? timberProtoAlt : timberProto);
    placeGeo(g, x, y, z, rx, ry, rz, sx, sy, sz);
    woodParts.push(g);
  };

  const pushRubbleScatter = (
    count: number,
    spreadX: number,
    spreadZ: number,
    scaleMin = 0.48,
    scaleMax = 1.25,
    moundCenter = false
  ): void => {
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const distT = moundCenter ? Math.pow(rng(), 0.72) : 0.25 + rng() * 0.78;
      const sc = scaleMin + rng() * (scaleMax - scaleMin);
      const px = Math.cos(a) * spreadX * 0.56 * distT;
      const pz = Math.sin(a) * spreadZ * 0.56 * distT;
      const moundLift = moundCenter ? Math.max(0, 1 - distT) * 0.24 : 0;
      // Keep resting stones flat-biased so none look like floating spikes
      pushStoneChunk(
        px,
        moundLift + sc * 0.11,
        pz,
        (rng() - 0.5) * 0.65,
        rng() * Math.PI * 2,
        (rng() - 0.5) * 0.65,
        sc * (0.78 + rng() * 0.68),
        sc * (0.34 + rng() * 0.36),
        sc * (0.72 + rng() * 0.62),
        rng() > 0.5
      );
    }
  };

  const pushEmberFloor = (rad: number): void => {
    const egRaw = new THREE.CircleGeometry(rad, 18);
    const ep = egRaw.attributes.position;
    for (let i = 1; i < ep.count; i++) {
      const ex = ep.getX(i);
      const ey = ep.getY(i);
      const ang = Math.atan2(ey, ex);
      const lobe = 0.62 + 0.30 * Math.sin(ang * 3.0 + seed) + 0.18 * Math.cos(ang * 5.0 - seed * 0.7);
      ep.setXY(i, ex * lobe, ey * lobe);
    }
    egRaw.rotateX(-Math.PI / 2);
    egRaw.rotateY(rng() * Math.PI * 2);
    egRaw.translate(0, 0.05, 0);
    const eg = takeNonIndexed(egRaw);
    eg.computeVertexNormals();
    if (!eg.attributes.color) {
      paintColors(eg, () => [1, 1, 1]);
    }
    emberParts.push(eg);
  };

  /** Low flat gravel/ash mound foundation so leveled ruins read as real piles of crushed debris. */
  const pushCrushedMound = (w: number, d: number, peakH: number): void => {
    const segs = 10;
    const raw = new THREE.PlaneGeometry(Math.max(0.8, w * 1.15), Math.max(0.8, d * 1.15), segs, segs);
    raw.rotateX(-Math.PI / 2);
    const p = raw.attributes.position;
    const hw = Math.max(0.4, w * 0.58);
    const hd = Math.max(0.4, d * 0.58);
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i);
      const vz = p.getZ(i);
      const r = Math.hypot(vx / hw, vz / hd);
      const dome = Math.max(0, 1 - r * r);
      const n = hash3(vx * 1.8, 0.5, vz * 1.8, seed + 41);
      // Slight outer skirt below 0 so edges blend smoothly into sloped/cratered terrain
      const y = dome > 0.02 ? dome * dome * peakH * (0.68 + n * 0.62) - 0.08 : -0.35;
      p.setY(i, y);
    }
    const mound = takeNonIndexed(raw);
    mound.computeVertexNormals();
    applyBoxUvs(mound, 0.85);
    paintColors(mound, (x, y, z) => {
      const ash = clamp01(0.24 + hash3(x * 2.2, y, z * 2.2, seed) * 0.14);
      const soot = y < 0.06 ? 0.72 : 1.0;
      return [ash * soot * 1.02, ash * soot * 0.99, ash * soot * 0.95];
    });
    stoneParts.push(mound);
  };

  /**
   * Builds a thick, staggered, flat-faceted ashlar masonry wall governed by
   * `computeRuinWallProfileHeight` (NO pinched cardboard vertices, NO forced tall corners!).
   */
  const pushMasonryWall = (
    len: number,
    thickness: number,
    maxH: number,
    wallAngle: number,
    cx: number,
    cz: number,
    rotY: number,
    withRebar = true
  ): void => {
    const safeLen = Math.max(0.6, len);
    const safeThick = Math.max(0.32, thickness);
    const mat4 = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, 0, cz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
      new THREE.Vector3(1, 1, 1)
    );

    // Solid foundation skirt embedded into cratered terrain so zero gaps ever appear underneath
    const skirtH = 1.85;
    const baseSkirt = takeNonIndexed(new THREE.BoxGeometry(safeLen, skirtH + 0.16, safeThick * 1.04));
    baseSkirt.translate(0, -skirtH * 0.5 + 0.06, 0);
    baseSkirt.computeVertexNormals();
    applyBoxUvs(baseSkirt, 0.65);
    paintColors(baseSkirt, (_x, y) => {
      const d = y < 0 ? 0.21 : 0.28;
      return [d, d * 0.98, d * 0.94];
    });
    baseSkirt.applyMatrix4(mat4);
    stoneParts.push(baseSkirt);

    // Staggered solid horizontal ashlar block courses
    const courseH = collapseLevel === 1 ? 0.30 : 0.38;
    const cols = Math.max(2, Math.round(safeLen / 0.88));
    const segW = safeLen / cols;
    const maxRows = Math.max(1, Math.ceil((maxH * (collapseLevel === 1 ? 0.30 : 0.58)) / courseH));

    for (let row = 0; row < maxRows; row++) {
      const ry = 0.05 + row * courseH;
      const rowShift = (row % 2) * segW * 0.42;
      for (let col = 0; col < cols; col++) {
        let bx = (col + 0.5) * segW - safeLen * 0.5 + rowShift * 0.35;
        bx = Math.max(-safeLen * 0.46, Math.min(safeLen * 0.46, bx));
        const tx = bx / safeLen + 0.5;
        const capH = computeRuinWallProfileHeight(tx, maxH, wallAngle, breachAngle, collapseLevel, seed + cx * 0.37 + cz * 0.51);
        if (ry >= capH) continue;
        // Skip occasional block near top break so edges step organically like blasted stone
        const isTop = ry + courseH >= capH;
        if (isTop && rng() < 0.26 && row > 0) continue;

        const bw = segW * (0.90 + rng() * 0.16);
        const bh = Math.min(courseH * (0.95 + rng() * 0.12), Math.max(0.18, capH - ry + 0.06));
        const bd = safeThick * (0.92 + rng() * 0.20);
        const bRaw = takeNonIndexed(new THREE.BoxGeometry(bw, bh, bd));
        const bp = bRaw.attributes.position;
        for (let v = 0; v < bp.count; v++) {
          const n = hash3(bp.getX(v) * 4.5 + bx, bp.getY(v) * 4.5 + ry, bp.getZ(v) * 4.5, seed + row * 13 + col * 29);
          bp.setXYZ(v, bp.getX(v) + (n - 0.5) * 0.045, bp.getY(v) + (n - 0.5) * 0.028, bp.getZ(v) + (n - 0.5) * 0.05);
        }
        const tiltZ = isTop ? (rng() - 0.5) * 0.12 : 0;
        const tiltX = isTop ? (rng() - 0.5) * 0.09 : 0;
        placeGeo(bRaw, bx, ry + bh * 0.5, (rng() - 0.5) * 0.05, tiltX, (rng() - 0.5) * 0.06, tiltZ);
        bRaw.computeVertexNormals();
        applyBoxUvs(bRaw, 0.95);
        const shade = 0.23 + rng() * 0.10;
        const baseAO = row === 0 ? 0.68 : row === 1 ? 0.86 : 1.0;
        const angDiff = Math.abs(Math.atan2(Math.sin(wallAngle - breachAngle), Math.cos(wallAngle - breachAngle)));
        const charFactor = Math.max(0, Math.cos(angDiff)) * (isTop ? 0.52 : 0.26);
        paintColors(bRaw, (_x, vy, _z, _nx, ny) => {
          const fresh = isTop && ny > 0.35 ? 1.48 : 1.0;
          const mortarLip = Math.abs(vy) > bh * 0.38 && !isTop ? 1.18 : 1.0;
          const moss = !isTop && row === 0 && rng() > 0.45 ? 0.86 : 1.0;
          const charMul = 1.0 - charFactor * 0.44;
          const k = shade * baseAO * fresh * mortarLip * charMul;
          return [k * moss * 1.02, k * 0.99, k * moss * 0.94];
        });
        bRaw.applyMatrix4(mat4);
        stoneParts.push(bRaw);

        // Short bent iron rebar rods strictly on broken top masonry edges (never tall spikes)
        if (withRebar && isTop && collapseLevel === 0 && rng() < 0.22 && safeLen > 2.2) {
          const rod = takeNonIndexed(new THREE.CylinderGeometry(0.014, 0.018, 0.28 + rng() * 0.22, 4));
          rod.translate(0, 0.14, 0);
          placeGeo(rod, bx, ry + bh * 0.9, (rng() - 0.5) * safeThick * 0.3, (rng() - 0.5) * 1.15, rng() * 3.1, (rng() - 0.5) * 1.15);
          rod.computeVertexNormals();
          applyBoxUvs(rod, 1.5);
          paintColors(rod, () => [0.44, 0.26, 0.20]);
          rod.applyMatrix4(mat4);
          metalParts.push(rod);
        }
      }
    }
  };

  const pushMetalScrap = (x: number, y: number, z: number, rx: number, ry: number, rz: number, sx = 1, sy = 1, sz = 1): void => {
    const mg = takeNonIndexed(buildTwistedMetalGeo(seed + Math.floor((x + z) * 17)));
    placeGeo(mg, x, y, z, rx, ry, rz, sx, sy, sz);
    metalParts.push(mg);
  };

  const pushClothScrap = (x: number, y: number, z: number, rx: number, ry: number, rz: number, sx = 1, sz = 1): void => {
    const cg = takeNonIndexed(buildClothTatterGeo(seed + Math.floor((x - z) * 13)));
    placeGeo(cg, x, y, z, rx, ry, rz, sx, 1, sz);
    clothParts.push(cg);
  };

  const pushStump = (x: number, y: number, z: number, rx: number, ry: number, rz: number, sc: number, sy: number): void => {
    const sg = takeNonIndexed(buildDetailedStumpGeo(seed + Math.floor((x + z) * 11)));
    placeGeo(sg, x, y, z, rx, ry, rz, sc, sy, sc);
    woodParts.push(sg);
  };

  // --- LEVEL 2: 100% LEVELED GROUND-HUGGING RUBBLE / ASH MOUND FOR ANY ARCHETYPE ---
  if (collapseLevel === 2) {
    const footprintW = Math.max(0.9, width);
    const footprintD = Math.max(0.9, depth);
    const isWoodOnly = archetype === 'prop_wood' || archetype === 'tent' || archetype === 'stall' || archetype === 'wagon' || archetype === 'palisade' || archetype === 'bridge';
    pushCrushedMound(footprintW, footprintD, Math.min(0.32, 0.16 + Math.min(footprintW, footprintD) * 0.025));
    const scatterN = Math.max(6, Math.min(28, Math.floor((footprintW + footprintD) * 1.9)));
    if (!isWoodOnly) {
      pushRubbleScatter(scatterN, footprintW * 1.05, footprintD * 1.05, 0.34, 0.88, true);
    }
    const timberN = isWoodOnly ? Math.max(5, Math.min(14, Math.floor(footprintW + footprintD))) : Math.max(2, Math.min(7, Math.floor((footprintW + footprintD) * 0.45)));
    for (let i = 0; i < timberN; i++) {
      pushTimber(
        (rng() - 0.5) * footprintW * 0.85,
        0.09 + rng() * 0.10,
        (rng() - 0.5) * footprintD * 0.85,
        (rng() - 0.5) * 0.14,
        rng() * Math.PI * 2,
        (rng() - 0.5) * 0.14,
        0.55 + rng() * 0.65,
        0.7,
        0.75,
        rng() > 0.5
      );
    }
    if (archetype === 'tent' || archetype === 'stall') {
      pushClothScrap(0, 0.09, 0, 0.04, rng() * Math.PI * 2, -0.04, Math.min(1.4, footprintW * 0.45), Math.min(1.4, footprintD * 0.45));
    }
    pushEmberFloor(Math.min(footprintW, footprintD) * 0.34);
  } else {
    // --- LEVEL 0 (breached low shell) & LEVEL 1 (blown-down foundation stub) ---
    switch (archetype) {
      case 'fence': {
        // Low broken stone curb & snapped iron fence rails lying outward — NEVER a house!
        const curbLen = Math.max(1.2, width);
        const curbThick = Math.max(0.32, Math.min(0.62, depth));
        pushMasonryWall(curbLen, curbThick, Math.min(1.25, wallHeight * 0.55), Math.PI * 0.5, 0, 0, 0, false);
        const railCount = collapseLevel === 0 ? Math.max(2, Math.floor(curbLen / 1.1)) : Math.max(1, Math.floor(curbLen / 2.2));
        for (let i = 0; i < railCount; i++) {
          const rx = ((i + 0.5) / railCount - 0.5) * curbLen * 0.82;
          pushMetalScrap(
            rx,
            collapseLevel === 0 ? 0.18 + rng() * 0.15 : 0.08,
            (rng() - 0.5) * 0.9,
            1.2 + (rng() - 0.5) * 0.4,
            rng() * Math.PI * 2,
            (rng() - 0.5) * 0.4,
            0.72 + rng() * 0.35,
            0.7,
            0.7
          );
        }
        pushRubbleScatter(collapseLevel === 0 ? 8 : 5, curbLen * 0.95, Math.max(1.4, curbThick * 2.2), 0.32, 0.72);
        break;
      }

      case 'pillar': {
        // Shattered low column stump + fallen segmented drum resting beside it
        const pW = Math.max(0.45, Math.min(1.4, width));
        const pD = Math.max(0.45, Math.min(1.4, depth));
        const stubH = collapseLevel === 0 ? Math.min(1.25, wallHeight * 0.42) : Math.min(0.55, wallHeight * 0.18);
        const stump = takeNonIndexed(new THREE.BoxGeometry(pW, stubH + 1.4, pD));
        stump.translate(0, stubH * 0.5 - 0.7, 0);
        stump.computeVertexNormals();
        applyBoxUvs(stump, 0.95);
        paintColors(stump, (_x, y) => (y > stubH * 0.3 ? [0.42, 0.41, 0.38] : [0.25, 0.24, 0.22]));
        stoneParts.push(stump);
        if (collapseLevel === 0) {
          pushStoneChunk(pW * 0.95, 0.22, pD * 0.55, 0.12, rng() * 3.1, 1.35, pW * 0.72, pW * 0.72, wallHeight * 0.38, true);
        }
        pushRubbleScatter(6, pW * 2.4, pD * 2.4, 0.28, 0.62);
        break;
      }

      case 'prop_wood': {
        const fw = Math.max(0.6, width);
        const fd = Math.max(0.6, depth);
        const n = collapseLevel === 0 ? 6 : 4;
        for (let i = 0; i < n; i++) {
          pushTimber(
            (rng() - 0.5) * fw * 0.95,
            0.09 + rng() * 0.12,
            (rng() - 0.5) * fd * 0.95,
            (rng() - 0.5) * 0.22,
            rng() * Math.PI * 2,
            (rng() - 0.5) * 0.18,
            0.55 + rng() * 0.55,
            0.78,
            0.78,
            rng() > 0.4
          );
        }
        pushEmberFloor(Math.min(1.4, Math.max(fw, fd) * 0.42));
        break;
      }

      case 'prop_stone': {
        const fw = Math.max(0.6, width);
        const fd = Math.max(0.6, depth);
        pushCrushedMound(fw, fd, collapseLevel === 0 ? 0.28 : 0.16);
        pushRubbleScatter(collapseLevel === 0 ? 8 : 5, fw * 1.15, fd * 1.15, 0.28, 0.68, true);
        break;
      }

      case 'gate': {
        for (const side of [-1, 1]) {
          const px = side * (width * 0.40);
          pushMasonryWall(Math.min(1.65, width * 0.28), Math.min(1.55, depth), wallHeight * 0.72, side < 0 ? Math.PI : 0, px, 0, 0, true);
          if (collapseLevel === 0) {
            pushMetalScrap(px - side * 1.25, 0.32, 0.85, 1.05, side * 0.58, side * 0.2, 1.35, 1.0, 1.0);
          }
        }
        pushRubbleScatter(collapseLevel === 0 ? 14 : 9, width * 0.92, depth * 1.2, 0.52, 1.12);
        break;
      }

      case 'tower': {
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            pushMetalScrap(sx * 0.75, collapseLevel === 0 ? 0.62 : 0.25, sz * 0.75, 0.85 * sz, rng() * 0.8, 1.05 * sx);
          }
        }
        const mastLen = collapseLevel === 0 ? Math.max(7.2, wallHeight * 0.95) : Math.max(4.5, wallHeight * 0.55);
        const mast = takeNonIndexed(new THREE.CylinderGeometry(0.08, 0.20, mastLen, 6, 3));
        mast.rotateZ(Math.PI * 0.47);
        mast.translate(mastLen * 0.40, 0.32, 0.2);
        mast.computeVertexNormals();
        applyBoxUvs(mast, 1.1);
        paintColors(mast, () => [0.28, 0.22, 0.20]);
        metalParts.push(mast);
        pushRubbleScatter(collapseLevel === 0 ? 12 : 8, 4.4, 4.4, 0.42, 0.95);
        pushEmberFloor(1.65);
        break;
      }

      case 'palisade': {
        const logs = Math.max(8, Math.floor((width + depth) * (collapseLevel === 0 ? 1.0 : 0.65)));
        for (let i = 0; i < logs; i++) {
          const a = (i / logs) * Math.PI * 2;
          pushStump(
            Math.cos(a) * width * 0.42,
            -0.2,
            Math.sin(a) * depth * 0.42,
            Math.sin(a) * 0.42,
            a,
            -Math.cos(a) * 0.42,
            0.62,
            collapseLevel === 0 ? 0.58 + rng() * 0.52 : 0.28 + rng() * 0.25
          );
        }
        pushRubbleScatter(8, width * 0.72, depth * 0.72, 0.42, 0.88);
        pushEmberFloor(Math.min(width, depth) * 0.28);
        break;
      }

      case 'tent': {
        const nPoles = collapseLevel === 0 ? 4 : 2;
        for (let i = 0; i < nPoles; i++) {
          pushTimber((rng() - 0.5) * width * 0.5, 0.16, (rng() - 0.5) * depth * 0.5, (rng() - 0.5) * 0.18, rng() * 3.1, (rng() - 0.5) * 0.22, 0.9, 0.8, 0.8, true);
        }
        const nCloth = collapseLevel === 0 ? 5 : 3;
        for (let i = 0; i < nCloth; i++) {
          pushClothScrap((rng() - 0.5) * width * 0.65, 0.08 + i * 0.025, (rng() - 0.5) * depth * 0.65, (rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
        }
        pushEmberFloor(Math.min(width, depth) * 0.24);
        break;
      }

      case 'tombstone': {
        const pH = collapseLevel === 0 ? 0.46 : 0.24;
        const plinth = takeNonIndexed(new THREE.BoxGeometry(Math.max(0.58, width * 0.9), pH + 0.55, Math.max(0.28, depth * 0.9)));
        plinth.translate(0, pH * 0.5 - 0.25, 0);
        plinth.computeVertexNormals();
        applyBoxUvs(plinth, 1.2);
        paintColors(plinth, (_x, y) => (y > pH * 0.35 ? [0.46, 0.45, 0.42] : [0.24, 0.25, 0.23]));
        stoneParts.push(plinth);
        pushStoneChunk(0.32, 0.12, 0.42, 0.08, 0.6, 1.15, 0.55, 0.28, 0.68);
        pushRubbleScatter(5, 1.5, 1.5, 0.24, 0.46);
        break;
      }

      case 'lantern': {
        pushMetalScrap(0, collapseLevel === 0 ? 0.22 : 0.08, 0.28, 1.15, rng() * 2.5, 0.2, 0.85, 0.85, 0.85);
        pushEmberFloor(0.75);
        break;
      }

      case 'wagon': {
        if (collapseLevel === 0) {
          const wheel = takeNonIndexed(new THREE.TorusGeometry(0.52, 0.055, 6, 12));
          placeGeo(wheel, -0.68, 0.12, 0.25, Math.PI * 0.48, 0.35, 0.08);
          wheel.computeVertexNormals();
          applyBoxUvs(wheel, 1.2);
          paintColors(wheel, () => [0.28, 0.21, 0.15]);
          woodParts.push(wheel);
        }
        const n = collapseLevel === 0 ? 6 : 4;
        for (let i = 0; i < n; i++) {
          pushTimber((rng() - 0.5) * width * 0.78, 0.10 + rng() * 0.12, (rng() - 0.5) * depth * 0.78, (rng() - 0.5) * 0.14, rng() * 3.1, (rng() - 0.5) * 0.14, 0.82 + rng() * 0.38, 0.85, 0.85);
        }
        break;
      }

      case 'well': {
        const curbH = collapseLevel === 0 ? 0.85 : 0.38;
        const curb = takeNonIndexed(new THREE.CylinderGeometry(width * 0.48, width * 0.52, curbH + 0.9, 10, 2, true));
        curb.translate(0, curbH * 0.5 - 0.45, 0);
        curb.computeVertexNormals();
        applyBoxUvs(curb, 0.9);
        paintColors(curb, (_x, y) => (y > curbH * 0.4 ? [0.44, 0.42, 0.39] : [0.25, 0.25, 0.23]));
        stoneParts.push(curb);
        pushTimber(0.28, 0.22, 0, 0.06, 0.5, 0.08, 0.85, 0.85, 0.85);
        pushRubbleScatter(collapseLevel === 0 ? 10 : 6, width * 0.92, depth * 0.92, 0.38, 0.82);
        break;
      }

      case 'stilt':
      case 'bridge': {
        for (const sx of [-1, 0, 1]) {
          for (const sz of [-1, 1]) {
            pushStump(sx * width * 0.36, -0.45, sz * depth * 0.36, rng() * 0.18 - 0.09, rng() * 3.1, rng() * 0.18 - 0.09, 0.72, collapseLevel === 0 ? 0.75 : 0.35);
          }
        }
        const n = collapseLevel === 0 ? 8 : 5;
        for (let i = 0; i < n; i++) {
          pushTimber((rng() - 0.5) * width * 0.75, 0.14 + rng() * 0.14, (rng() - 0.5) * depth * 0.65, (rng() - 0.5) * 0.14, rng() * 3.1, (rng() - 0.5) * 0.12, 0.9 + rng() * 0.6, 0.9, 1.0);
        }
        break;
      }

      case 'rock': {
        pushCrushedMound(width, depth, collapseLevel === 0 ? 0.55 : 0.26);
        pushRubbleScatter(collapseLevel === 0 ? 12 : 7, width * 0.95, depth * 0.95, 0.42, 0.95, true);
        break;
      }

      case 'stall': {
        for (let i = 0; i < (collapseLevel === 0 ? 5 : 3); i++) {
          pushTimber((rng() - 0.5) * width * 0.7, 0.14, (rng() - 0.5) * depth * 0.6, (rng() - 0.5) * 0.18, rng() * 3.1, (rng() - 0.5) * 0.18, 0.85, 0.85, 0.85, true);
        }
        pushClothScrap(0, 0.10, 0.15, 0.06, rng() * 2, -0.05);
        pushEmberFloor(Math.min(width, depth) * 0.25);
        break;
      }

      case 'chapel': {
        // Thick coursed masonry breached asymmetrically; low foundation at level 1!
        pushMasonryWall(width, 0.58, wallHeight, -Math.PI * 0.5, 0, -depth * 0.5 + 0.28, 0, true);
        pushMasonryWall(width * 0.36, 0.52, wallHeight, Math.PI * 0.5, -width * 0.32, depth * 0.5 - 0.26, 0, true);
        pushMasonryWall(width * 0.34, 0.52, wallHeight, Math.PI * 0.5, width * 0.33, depth * 0.5 - 0.26, 0, true);
        pushMasonryWall(depth, 0.52, wallHeight, Math.PI, -width * 0.5 + 0.26, 0, Math.PI / 2, true);
        pushMasonryWall(depth, 0.52, wallHeight, 0, width * 0.5 - 0.26, 0, Math.PI / 2, true);
        pushMetalScrap(0.35, 0.24, -1.0, 0.9, 0.7, 0.2);
        const beams = collapseLevel === 0 ? 9 : 5;
        for (let i = 0; i < beams; i++) {
          pushTimber(
            (rng() - 0.5) * width * 0.76,
            collapseLevel === 0 ? 0.22 + rng() * 0.32 : 0.14 + rng() * 0.14,
            (rng() - 0.5) * depth * 0.68,
            (rng() - 0.5) * 0.24,
            rng() * Math.PI * 2,
            (rng() - 0.5) * 0.22,
            0.95 + rng() * 0.75,
            1.0,
            1.0,
            rng() > 0.5
          );
        }
        pushCrushedMound(width * 0.88, depth * 0.88, collapseLevel === 0 ? 0.36 : 0.28);
        pushRubbleScatter(collapseLevel === 0 ? 22 : 16, width * 0.95, depth * 0.95, 0.52, 1.35, true);
        pushEmberFloor(Math.min(width, depth) * 0.40);
        break;
      }

      case 'cabin':
      case 'masonry':
      default: {
        // Thick coursed stone walls breached on blast side; no forced 84%-100% corner spikes or protruding wood studs!
        pushMasonryWall(width, 0.48, wallHeight, Math.PI * 0.5, 0, depth * 0.5 - 0.24, 0, archetype === 'masonry');
        pushMasonryWall(width, 0.48, wallHeight, -Math.PI * 0.5, 0, -depth * 0.5 + 0.24, 0, archetype === 'masonry');
        pushMasonryWall(depth, 0.48, wallHeight, Math.PI, -width * 0.5 + 0.24, 0, Math.PI / 2, archetype === 'masonry');
        pushMasonryWall(depth, 0.48, wallHeight, 0, width * 0.5 - 0.24, 0, Math.PI / 2, archetype === 'masonry');
        if (archetype === 'cabin' && collapseLevel === 0) {
          // Low broken stone chimney hearth stump instead of a giant 1.42x tall tower!
          pushMasonryWall(1.3, 1.05, Math.min(2.8, wallHeight * 0.85), -Math.PI * 0.25, width * 0.31, -depth * 0.31, 0, false);
        }
        const beams = collapseLevel === 0 ? 8 : 4;
        for (let i = 0; i < beams; i++) {
          pushTimber(
            (rng() - 0.5) * width * 0.78,
            collapseLevel === 0 ? 0.18 + rng() * 0.26 : 0.12 + rng() * 0.12,
            (rng() - 0.5) * depth * 0.72,
            (rng() - 0.5) * 0.22,
            rng() * Math.PI * 2,
            (rng() - 0.5) * 0.22,
            0.85 + rng() * 0.65,
            1.0,
            1.0,
            rng() > 0.5
          );
        }
        pushCrushedMound(width * 0.88, depth * 0.88, collapseLevel === 0 ? 0.32 : 0.24);
        pushRubbleScatter(collapseLevel === 0 ? 18 : 13, width * 0.94, depth * 0.94, 0.48, 1.25, true);
        pushEmberFloor(Math.min(width, depth) * 0.36);
        break;
      }
    }
  }

  // Dispose prototypes now that clones are transformed into arrays
  stoneProto.dispose();
  stoneProtoAlt.dispose();
  timberProto.dispose();
  timberProtoAlt.dispose();

  // Merge all sub-geometries by material -> 2 to 5 draw calls per ruined building instead of 40-110!
  const emitMerged = (parts: THREE.BufferGeometry[], mat: THREE.Material, castShadow = true): void => {
    if (parts.length === 0) return;
    const merged = mergeSimpleGeos(parts);
    disposables.push(merged);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  emitMerged(stoneParts, stoneMat, true);
  emitMerged(woodParts, woodMat, true);
  emitMerged(metalParts, metalMat, true);
  emitMerged(clothParts, clothMat, false);
  emitMerged(emberParts, emberMat, false);

  return { group, disposables };
}

