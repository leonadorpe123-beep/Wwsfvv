/**
 * True Depth-Aware Screen-Space Volumetric Valley Fog Pass (`VolumetricFogPass`).
 *
 * Eliminates ALL hard intersection cuts against the player character, stone pillars,
 * low stone walls, iron fence bars, cabins, hypercar, tombstones, tree trunks, and terrain!
 *
 * Lossless full-quality optimization (fixed static settings, NOT adaptive):
 *  - Executes the 12-step raymarch into a half-resolution render target matching
 *    `readBuffer.texture.type` (4x fewer raymarched pixels / 75% cost cut).
 *  - Composites back at full 1:1 resolution with a joint bilateral depth-aware upsample
 *    against the exact full-res `readBuffer.depthTexture` (zero extra scene render passes,
 *    zero feedback loops, razor-sharp edges on thin iron bars, pillars, trees & cloak).
 *  - Replaces `pow(x, 1.5)` with `x * sqrt(x)` and precomputes light max-radius-squared
 *    uniforms on the CPU.
 */

import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { CABIN_DIM, CABIN_SPECS } from '../physics';
import { getSharedNoiseTexture } from '../utils/noiseTexture';
import { MAX_FOG_WAKE_NODES, type CharacterFogSnapshot } from './characterFogWake';
import type { LocalRainLightCandidate } from './rainMath';

const MAX_FOG_LIGHTS = 8;
const HEIGHTMAP_SPAN = 720; // [-360..+360] meters
const HEIGHTMAP_HALF = HEIGHTMAP_SPAN * 0.5;
const HEIGHTMAP_MIN_Y = -10;
const HEIGHTMAP_RANGE_Y = 64; // [-10..+54] meters

export interface VolumetricFogUpdateParams {
  time: number;
  camera: THREE.PerspectiveCamera;
  fogTint: THREE.Color;
  fogDensity: number; // 0..1 from WeatherSystem
  rainIntensity: number;
  windX: number;
  windZ: number;
  gustTurbulence: number;
  flash: number;
  flashlightOn: boolean;
  flashlightPos: THREE.Vector3;
  flashlightDir: THREE.Vector3;
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  localLights: ReadonlyArray<LocalRainLightCandidate>;
  characterWake?: CharacterFogSnapshot;
}

/**
 * Bakes a compact 128x128 bilinear-filterable RGBA8 heightfield covering the playable valley
 * so screen-space raymarching hugs every hill, hollow, ditch, ravine, and basin identically on
 * desktop, iOS Safari, and Android Chrome (no float-linear extension required).
 */
export function bakeTerrainHeightMap(
  groundHeightAt: (x: number, z: number) => number,
  size = 128
): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let iz = 0; iz < size; iz++) {
    const wz = (iz / (size - 1)) * HEIGHTMAP_SPAN - HEIGHTMAP_HALF;
    for (let ix = 0; ix < size; ix++) {
      const wx = (ix / (size - 1)) * HEIGHTMAP_SPAN - HEIGHTMAP_HALF;
      const y = groundHeightAt(wx, wz);
      const enc = Math.max(0, Math.min(255, Math.round(((y - HEIGHTMAP_MIN_Y) / HEIGHTMAP_RANGE_Y) * 255)));
      const idx = (iz * size + ix) * 4;
      data[idx] = enc;
      data[idx + 1] = enc;
      data[idx + 2] = enc;
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Pass 1 (Half-Resolution): Raymarches volumetric valley fog and outputs
 *   rgb = premultiplied in-scattered radiance (accumScatter * blendAmt)
 *   a   = final transmittance (finalT in [minTrans, 1.0])
 */
const VolumetricFogMarchFrag = /* glsl */ `
  precision highp float;

  uniform sampler2D tDepth;
  uniform sampler2D uHeightMap;
  uniform sampler2D uNoiseTex;
  uniform mat4 uInvViewProj;
  uniform vec3 uCamPos;
  uniform float uTime;
  uniform vec3 uFogTint;
  uniform float uFogDensity;
  uniform float uRainIntensity;
  uniform float uGustTurb;
  uniform vec2 uWindDir;
  uniform float uFlash;
  uniform vec3 uFlashPos;
  uniform vec3 uFlashDir;
  uniform float uFlashOn;
  uniform float uFlashCos;
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform int uActiveLightCount;
  uniform vec4 uLightPos[${MAX_FOG_LIGHTS}];
  uniform vec4 uLightCol[${MAX_FOG_LIGHTS}];
  uniform float uLightMaxRadSq[${MAX_FOG_LIGHTS}];
  uniform vec4 uCabinCenter[4];
  uniform vec4 uCabinBasis[4];
  uniform float uPlayerActive;
  uniform vec3 uPlayerPos;
  uniform vec4 uPlayerMeta;
  uniform int uWakeActiveCount;
  uniform vec4 uWakePts[${MAX_FOG_WAKE_NODES}];
  uniform vec4 uWakeMeta[${MAX_FOG_WAKE_NODES}];
  uniform int uSteps;
  uniform float uStepCurve[13];

  varying vec2 vUv;

  float ign(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }

  float phaseHG(float cosTheta, float g) {
    float g2 = g * g;
    float denom = max(0.08, 1.0 + g2 - 2.0 * g * cosTheta);
    return (1.0 - g2) / (4.0 * 3.14159265 * denom * sqrt(denom));
  }

  float sampleGroundY(vec2 xz) {
    vec2 hUv = clamp((xz + ${HEIGHTMAP_HALF.toFixed(1)}) / ${HEIGHTMAP_SPAN.toFixed(1)}, 0.0, 1.0);
    return texture2D(uHeightMap, hUv).r * ${HEIGHTMAP_RANGE_Y.toFixed(1)} + (${HEIGHTMAP_MIN_Y.toFixed(1)});
  }

  float sampleCabinKeepout(vec3 p, vec4 cabinHitMask) {
    float keep = 1.0;
    for (int i = 0; i < 4; i++) {
      float cabinActive = i == 0 ? cabinHitMask.x : (i == 1 ? cabinHitMask.y : (i == 2 ? cabinHitMask.z : cabinHitMask.w));
      if (cabinActive < 0.5) continue;
      vec4 cc = uCabinCenter[i];
      vec2 d = p.xz - cc.xy;
      if (dot(d, d) > 38.0) continue;
      vec4 cb = uCabinBasis[i];
      float lx = d.x * cb.x - d.y * cb.y - cc.z;
      float lz = d.x * cb.y + d.y * cb.x;
      float insideXZ = (1.0 - smoothstep(cb.z - 0.55, cb.z + 0.35, abs(lx)))
                     * (1.0 - smoothstep(cb.w - 0.55, cb.w + 0.35, abs(lz)));
      float insideY = smoothstep(cc.w - 0.3, cc.w + 0.2, p.y) * (1.0 - smoothstep(cc.w + 3.4, cc.w + 4.4, p.y));
      keep *= (1.0 - insideXZ * insideY * 0.92);
    }
    return keep;
  }

  vec2 evalCharacterWake(vec3 p, float noisePerturb, out vec2 swirlShift) {
    swirlShift = vec2(0.0);
    float nWarp = (noisePerturb - 0.5) * 0.48;
    vec2 relXZ = p.xz - uPlayerPos.xz;
    float relY = p.y - uPlayerPos.y;
    float distSqXZ = dot(relXZ, relXZ);
    float pHeight = uPlayerMeta.x;
    float pSpeed = uPlayerMeta.y;
    vec2 pDir = uPlayerMeta.zw;

    // Quick bounding early-exit when far from player and no trailing wake nodes are active
    if (uWakeActiveCount == 0 && distSqXZ >= 17.64) {
      return vec2(1.0, 0.0);
    }

    float clearing = 0.0;
    float ridge = 0.0;
    float swirl = 0.0;

    float bodyTop = pHeight + 0.32;
    if (distSqXZ < 17.64 && relY > -0.42 && relY < bodyTop + 1.05) {
      float lowerKeep = smoothstep(-0.05, 0.72, relY);
      float upperFade = 1.0 - smoothstep(bodyTop - 0.12, bodyTop + 1.05, relY);
      float bodyVertEnv = smoothstep(-0.42, 0.28, relY) * upperFade;

      if (bodyVertEnv > 0.001) {
        float distXZ = sqrt(distSqXZ);
        float waistT = (relY - 0.85) / 0.58;
        float waistWide = 0.92 + 0.24 * exp(-(waistT * waistT));
        float effDist = distXZ + nWarp * 0.52;

        float coreClear = 1.0 - smoothstep(0.32 * waistWide, 1.55 * waistWide, effDist);
        float hemToHeadWeight = 0.28 + 0.58 * lowerKeep;
        clearing = max(clearing, coreClear * bodyVertEnv * hemToHeadWeight);

        vec2 radialDir = distXZ > 0.01 ? (relXZ / distXZ) : vec2(0.0, 1.0);
        if (pSpeed > 0.04) {
          float fwd = dot(relXZ, pDir);
          float lat = abs(-relXZ.x * pDir.y + relXZ.y * pDir.x);
          float flankT = (lat - 1.15) / 0.58;
          float flankBand = exp(-(flankT * flankT));
          float wakeZone = smoothstep(0.95, 0.05, fwd) * smoothstep(-2.4, -0.35, fwd);
          float shoulderRidge = flankBand * wakeZone * pSpeed * bodyVertEnv * (0.42 + 0.58 * lowerKeep);
          ridge = max(ridge, shoulderRidge * 0.44);
          float sWeight = (coreClear * 0.55 + shoulderRidge) * pSpeed * bodyVertEnv;
          swirl = max(swirl, sWeight);
          vec2 tang = vec2(-radialDir.y, radialDir.x) * (dot(relXZ, vec2(-pDir.y, pDir.x)) >= 0.0 ? 1.0 : -1.0);
          swirlShift += (radialDir * 0.022 + tang * 0.032 - pDir * 0.026) * sWeight;
        } else {
          float idleT = (effDist - 1.08) / 0.52;
          float idleRing = exp(-(idleT * idleT)) * bodyVertEnv;
          float sWeight = idleRing * 0.16;
          swirl = max(swirl, sWeight);
          swirlShift += radialDir * (sin(uTime * 0.85 + relY * 3.1) * 0.012 * sWeight);
        }
      }
    }

    for (int i = 0; i < ${MAX_FOG_WAKE_NODES}; i++) {
      if (i >= uWakeActiveCount) break;
      vec4 wp = uWakePts[i];
      if (wp.w <= 0.01) continue;
      float wy = p.y - wp.y;
      if (wy < -0.5 || wy > pHeight + 0.95) continue;
      vec4 wm = uWakeMeta[i];
      float wRad = wm.x;
      vec2 wRel = p.xz - wp.xz;
      float wMaxR = wRad * 2.2 + 1.0;
      float wDistSq = dot(wRel, wRel);
      if (wDistSq > wMaxR * wMaxR) continue;
      float wDist = sqrt(wDistSq);
      float wd = wDist + nWarp * 0.44;
      float wVert = smoothstep(-0.35, 0.28, wy) * (1.0 - smoothstep(pHeight * 0.72, pHeight + 0.9, wy));
      float wCore = (1.0 - smoothstep(wRad * 0.22, wRad * 1.15, wd)) * wp.w * wVert;
      float rimT = (wd - wRad * 0.98) / (0.38 + wRad * 0.28);
      float wRim = exp(-(rimT * rimT)) * wp.w * wVert;
      clearing = max(clearing, wCore * 0.70);
      ridge = max(ridge, wRim * 0.28);
      swirl = max(swirl, wRim * 0.82);
      if (wRim > 0.02 && wDist > 0.01) {
        vec2 wOut = wRel / wDist;
        swirlShift += wOut * (0.018 * wRim);
      }
    }

    ridge *= (1.0 - clearing * 0.85);
    return vec2(clamp((1.0 - clearing) + ridge, 0.12, 1.52), clamp(swirl, 0.0, 1.0));
  }

  float evalFogDensity(
    vec3 p,
    vec2 driftOffA,
    vec2 driftOffB,
    vec2 driftOffStorm,
    float baseSigma,
    vec4 cabinHitMask,
    bool anyCabinHit,
    bool rayNearPlayer,
    out float wakeSwirl
  ) {
    wakeSwirl = 0.0;
    float gy = sampleGroundY(p.xz);
    float h = max(0.0, p.y - gy);
    if (h > 14.0) return 0.0;
    float topFade = 1.0 - smoothstep(6.8, 13.5, h);

    float lowBlanket = exp(-h * 0.78);
    float midVeil = exp(-h * 0.24) * 0.38;
    float vertProfile = (lowBlanket + midVeil) * topFade;

    vec2 dCem = p.xz - vec2(-28.0, 4.0);
    vec2 dCrypt = p.xz - vec2(-18.0, -248.0);
    vec2 dSwamp = p.xz - vec2(-168.0, 150.0);
    float basin = 0.50
      + exp(-dot(dCem, dCem) * 0.000384615) * 0.76
      + exp(-dot(dCrypt, dCrypt) * 0.000277778) * 0.72
      + exp(-dot(dSwamp, dSwamp) * 0.000178571) * 0.98;

    vec2 uvA = p.xz * 0.0105 - driftOffA + vec2(p.y * 0.018, -p.y * 0.013);
    vec2 uvB = p.xz * 0.026 - driftOffB + vec2(0.37 - p.y * 0.014, -0.61 + p.y * 0.016);
    float nA = texture2D(uNoiseTex, uvA).r;
    float nB = texture2D(uNoiseTex, uvB).g;
    float baseNoise = nA * 0.62 + nB * 0.38;

    float charMul = 1.0;
    if (rayNearPlayer) {
      vec2 swirlShift = vec2(0.0);
      vec2 cw = evalCharacterWake(p, baseNoise, swirlShift);
      charMul = cw.x;
      wakeSwirl = cw.y;
      if (wakeSwirl > 0.02) {
        float eddy = texture2D(uNoiseTex, uvB + swirlShift * 2.4 + vec2(uTime * 0.045, -uTime * 0.032)).b;
        baseNoise = mix(baseNoise, eddy, wakeSwirl * 0.52);
      }
    }
    float billow = mix(0.42, 1.58, baseNoise);

    float stormWisp = 1.0;
    if (uRainIntensity > 0.12 && h < 2.4) {
      float w = texture2D(uNoiseTex, p.xz * 0.034 - driftOffStorm).b;
      stormWisp = 1.0 + uRainIntensity * uGustTurb * (w - 0.35) * 0.42 * (1.0 - smoothstep(0.4, 2.4, h));
    }

    float keep = anyCabinHit ? sampleCabinKeepout(p, cabinHitMask) : 1.0;
    return max(0.0, baseSigma * vertProfile * basin * billow * stormWisp * keep * charMul);
  }

  vec3 evalStepScatter(
    vec3 p,
    vec3 rd,
    vec3 baseAmb,
    float wakeSwirl,
    bool anyLightHit,
    bool rayNearFlash,
    vec4 lightMaskA,
    vec4 lightMaskB
  ) {
    vec3 amb = baseAmb;
    if (wakeSwirl > 0.0) {
      amb += vec3(0.015, 0.024, 0.039) * (wakeSwirl * 0.34);
    }

    vec3 loc = vec3(0.0);
    if (rayNearFlash) {
      vec3 toP = p - uFlashPos;
      float fDistSq = dot(toP, toP);
      if (fDistSq < 1444.0) {
        float fDist = sqrt(fDistSq);
        vec3 fDir = toP / max(fDist, 0.001);
        float cone = smoothstep(uFlashCos - 0.14, uFlashCos + 0.12, dot(fDir, uFlashDir));
        if (cone > 0.001) {
          float att = 1.0 / (1.0 + fDistSq * 0.042);
          float fwd = 0.55 + 0.95 * phaseHG(dot(rd, fDir), 0.52);
          loc += vec3(0.72, 0.60, 0.40) * cone * att * fwd * 0.46 * uFlashOn;
        }
      }
    }

    if (anyLightHit) {
      for (int i = 0; i < ${MAX_FOG_LIGHTS}; i++) {
        if (i >= uActiveLightCount) break;
        float lMask = i < 4
          ? (i == 0 ? lightMaskA.x : (i == 1 ? lightMaskA.y : (i == 2 ? lightMaskA.z : lightMaskA.w)))
          : (i == 4 ? lightMaskB.x : (i == 5 ? lightMaskB.y : (i == 6 ? lightMaskB.z : lightMaskB.w)));
        if (lMask < 0.5) continue;
        vec4 lp = uLightPos[i];
        vec4 lc = uLightCol[i];
        vec3 d = p - lp.xyz;
        float distSq = dot(d, d);
        if (distSq < uLightMaxRadSq[i]) {
          float dist = sqrt(max(distSq, 1e-6));
          float nd = dist * lp.w;
          float fall = clamp(1.0 - nd * 0.69, 0.0, 1.0);
          float fwd = 0.72 + 0.62 * phaseHG(dot(rd, d / dist), 0.42);
          fall = (fall * fall * fwd) / (1.0 + distSq * 0.16);
          loc += lc.rgb * (fall * 0.24);
        }
      }
    }

    vec3 total = amb + loc;
    return total / (vec3(1.0) + total * 0.70);
  }

  void main() {
    float d = clamp(uFogDensity, 0.0, 1.0);
    if (d < 0.02) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }

    float rawDepth = texture2D(tDepth, vUv).x;
    vec4 clipPos = vec4(vUv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
    vec4 worldPosH = uInvViewProj * clipPos;
    vec3 worldHit = worldPosH.xyz / max(worldPosH.w, 1e-6);
    vec3 toHit = worldHit - uCamPos;
    float sceneDist = length(toHit);
    vec3 rd = toHit / max(sceneDist, 1e-4);

    bool isSky = rawDepth >= 0.9999;
    float maxDist = isSky ? 108.0 : min(sceneDist, 108.0);
    float nearStart = 0.65;
    if (maxDist <= nearStart + 0.04) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }
    float nearFade = smoothstep(0.0, 1.85, maxDist - nearStart);

    float skyClear = isSky ? (1.0 - smoothstep(0.05, 0.24, rd.y)) : 1.0;
    if (skyClear < 0.01) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }

    vec2 segEndXZ = uCamPos.xz + rd.xz * maxDist;
    vec2 segV = segEndXZ - uCamPos.xz;
    float segLenSq = max(dot(segV, segV), 1e-6);
    vec4 cabinHitMask = vec4(0.0);
    for (int ci = 0; ci < 4; ci++) {
      vec2 cXZ = uCabinCenter[ci].xy;
      float tSeg = clamp(dot(cXZ - uCamPos.xz, segV) / segLenSq, 0.0, 1.0);
      vec2 diff = (uCamPos.xz + segV * tSeg) - cXZ;
      if (dot(diff, diff) <= 42.25) {
        if (ci == 0) cabinHitMask.x = 1.0;
        else if (ci == 1) cabinHitMask.y = 1.0;
        else if (ci == 2) cabinHitMask.z = 1.0;
        else cabinHitMask.w = 1.0;
      }
    }
    bool anyCabinHit = (cabinHitMask.x + cabinHitMask.y + cabinHitMask.z + cabinHitMask.w) > 0.5;

    bool rayNearPlayer = false;
    if (uPlayerActive > 0.5) {
      float tP = clamp(dot(uPlayerPos.xz - uCamPos.xz, segV) / segLenSq, 0.0, 1.0);
      vec2 pDiff = (uCamPos.xz + segV * tP) - uPlayerPos.xz;
      if (dot(pDiff, pDiff) <= 110.25) {
        rayNearPlayer = true;
      }
    }

    vec3 seg3D = rd * maxDist;
    float seg3DLenSq = max(dot(seg3D, seg3D), 1e-6);
    bool rayNearFlash = false;
    if (uFlashOn > 0.05) {
      float tF = clamp(dot(uFlashPos - uCamPos, seg3D) / seg3DLenSq, 0.0, 1.0);
      vec3 fDiff = (uCamPos + seg3D * tF) - uFlashPos;
      rayNearFlash = dot(fDiff, fDiff) < 1444.0;
    }
    vec4 lightMaskA = vec4(0.0);
    vec4 lightMaskB = vec4(0.0);
    float lightHitSum = 0.0;
    for (int li = 0; li < ${MAX_FOG_LIGHTS}; li++) {
      if (li >= uActiveLightCount) break;
      vec4 lc = uLightCol[li];
      if (lc.w <= 0.01) continue;
      vec4 lp = uLightPos[li];
      float tL = clamp(dot(lp.xyz - uCamPos, seg3D) / seg3DLenSq, 0.0, 1.0);
      vec3 lDiff = (uCamPos + seg3D * tL) - lp.xyz;
      if (dot(lDiff, lDiff) < uLightMaxRadSq[li]) {
        lightHitSum += 1.0;
        if (li == 0) lightMaskA.x = 1.0;
        else if (li == 1) lightMaskA.y = 1.0;
        else if (li == 2) lightMaskA.z = 1.0;
        else if (li == 3) lightMaskA.w = 1.0;
        else if (li == 4) lightMaskB.x = 1.0;
        else if (li == 5) lightMaskB.y = 1.0;
        else if (li == 6) lightMaskB.z = 1.0;
        else lightMaskB.w = 1.0;
      }
    }
    bool anyLightHit = lightHitSum > 0.5;

    float baseSigma = (0.005 + d * 0.029) * skyClear;
    vec2 wDir = normalize(uWindDir + vec2(0.0001));
    float driftSpeed = 0.018 + uGustTurb * 0.024;
    vec2 driftOffA = wDir * (uTime * driftSpeed);
    vec2 driftOffB = wDir * (uTime * driftSpeed * 1.72);
    vec2 driftOffStorm = wDir * (uTime * 0.068);

    float sunVis = smoothstep(-0.04, 0.22, uSunDir.y);
    float moonVis = smoothstep(-0.04, 0.2, uMoonDir.y);
    float mieSun = phaseHG(dot(rd, uSunDir), 0.58) * sunVis;
    float mieMoon = phaseHG(dot(rd, uMoonDir), 0.54) * moonVis;

    vec3 baseAmb = uFogTint * (0.90 + mieMoon * 0.68 + mieSun * 0.58);
    baseAmb += vec3(0.015, 0.024, 0.039) * (0.62 + moonVis * 0.50);
    baseAmb += vec3(0.14, 0.21, 0.34) * (uFlash / (1.0 + uFlash * 0.85)) * 0.62;

    float rayLen = maxDist - nearStart;
    float jitter = ign(gl_FragCoord.xy);

    float transmittance = 1.0;
    vec3 accumScatter = vec3(0.0);
    float prevT = nearStart;

    for (int i = 0; i < 12; i++) {
      if (i >= uSteps) break;
      float tEnd = nearStart + uStepCurve[i + 1] * rayLen;
      float t = mix(prevT, tEnd, jitter);
      float dt = max(0.0, tEnd - prevT);
      prevT = tEnd;

      vec3 p = uCamPos + rd * t;
      float wakeSwirl = 0.0;
      float sigma = evalFogDensity(
        p, driftOffA, driftOffB, driftOffStorm, baseSigma, cabinHitMask, anyCabinHit, rayNearPlayer, wakeSwirl
      );
      if (sigma > 0.0002) {
        float stepT = exp(-sigma * dt);
        vec3 col = evalStepScatter(p, rd, baseAmb, wakeSwirl, anyLightHit, rayNearFlash, lightMaskA, lightMaskB);
        accumScatter += transmittance * (1.0 - stepT) * col;
        transmittance *= stepT;
        if (transmittance < 0.20) break;
      }
    }

    float minTrans = mix(0.62, 0.34, d);
    float softT = minTrans + (1.0 - minTrans) * transmittance;
    float finalT = mix(1.0, softT, nearFade);
    float blendAmt = (1.0 - transmittance) > 1e-4 ? (1.0 - finalT) / (1.0 - transmittance) : 0.0;
    gl_FragColor = vec4(max(accumScatter * blendAmt, vec3(0.0)), clamp(finalT, 0.0, 1.0));
  }
`;

/**
 * Pass 2 (Full-Resolution 1:1): Joint bilateral depth-aware upsample & composite.
 * Preserves razor-sharp silhouettes on thin iron bars, stone pillars, trees & cloak
 * while cutting volumetric raymarch cost by 4x.
 */
const VolumetricFogCompositeFrag = /* glsl */ `
  precision highp float;

  uniform sampler2D tDiffuse;
  uniform sampler2D tDepth;
  uniform sampler2D tFog;
  uniform vec2 uFogSize;
  uniform float uFogDensity;
  uniform float uCamNear;
  uniform float uCamFar;

  varying vec2 vUv;

  float linearizeDepth(float raw) {
    float zNdc = raw * 2.0 - 1.0;
    return (2.0 * uCamNear * uCamFar) / max(0.0001, (uCamFar + uCamNear - zNdc * (uCamFar - uCamNear)));
  }

  void main() {
    vec4 sceneCol = texture2D(tDiffuse, vUv);
    if (uFogDensity < 0.02) {
      gl_FragColor = sceneCol;
      return;
    }

    float rawC = texture2D(tDepth, vUv).x;
    bool skyC = rawC >= 0.9999;
    float linC = skyC ? uCamFar : linearizeDepth(rawC);

    vec2 invFog = 1.0 / max(uFogSize, vec2(1.0));
    vec2 fCoord = vUv * uFogSize - 0.5;
    vec2 baseCell = floor(fCoord);
    vec2 frac = clamp(fCoord - baseCell, 0.0, 1.0);

    vec2 uv00 = clamp((baseCell + vec2(0.5, 0.5)) * invFog, vec2(0.0001), vec2(0.9999));
    vec2 uv10 = clamp((baseCell + vec2(1.5, 0.5)) * invFog, vec2(0.0001), vec2(0.9999));
    vec2 uv01 = clamp((baseCell + vec2(0.5, 1.5)) * invFog, vec2(0.0001), vec2(0.9999));
    vec2 uv11 = clamp((baseCell + vec2(1.5, 1.5)) * invFog, vec2(0.0001), vec2(0.9999));

    float d00 = texture2D(tDepth, uv00).x;
    float d10 = texture2D(tDepth, uv10).x;
    float d01 = texture2D(tDepth, uv01).x;
    float d11 = texture2D(tDepth, uv11).x;

    float z00 = d00 >= 0.9999 ? uCamFar : linearizeDepth(d00);
    float z10 = d10 >= 0.9999 ? uCamFar : linearizeDepth(d10);
    float z01 = d01 >= 0.9999 ? uCamFar : linearizeDepth(d01);
    float z11 = d11 >= 0.9999 ? uCamFar : linearizeDepth(d11);

    float invSigmaZ = 1.0 / max(0.32, linC * 0.09);
    float w00 = (1.0 - frac.x) * (1.0 - frac.y) * ((d00 >= 0.9999) == skyC ? exp(-abs(z00 - linC) * invSigmaZ) : 0.0005);
    float w10 = frac.x * (1.0 - frac.y)         * ((d10 >= 0.9999) == skyC ? exp(-abs(z10 - linC) * invSigmaZ) : 0.0005);
    float w01 = (1.0 - frac.x) * frac.y         * ((d01 >= 0.9999) == skyC ? exp(-abs(z01 - linC) * invSigmaZ) : 0.0005);
    float w11 = frac.x * frac.y                 * ((d11 >= 0.9999) == skyC ? exp(-abs(z11 - linC) * invSigmaZ) : 0.0005);

    vec4 f00 = texture2D(tFog, uv00);
    vec4 f10 = texture2D(tFog, uv10);
    vec4 f01 = texture2D(tFog, uv01);
    vec4 f11 = texture2D(tFog, uv11);

    float wSum = w00 + w10 + w01 + w11;
    vec4 fogSample;
    if (wSum > 0.0001) {
      fogSample = (f00 * w00 + f10 * w10 + f01 * w01 + f11 * w11) / wSum;
    } else {
      fogSample = (f00 + f10 + f01 + f11) * 0.25;
    }

    vec3 outRgb = sceneCol.rgb * fogSample.a + fogSample.rgb;
    gl_FragColor = vec4(max(outRgb, vec3(0.0)), sceneCol.a);
  }
`;

export class VolumetricFogPass extends Pass {
  private readonly heightMapTex: THREE.DataTexture;
  private readonly fogMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly marchQuad: FullScreenQuad;
  private readonly compositeQuad: FullScreenQuad;
  private fogRt: THREE.WebGLRenderTarget | null = null;
  private fogRtType: THREE.TextureDataType = THREE.HalfFloatType;

  private readonly lightPosArr: THREE.Vector4[];
  private readonly lightColArr: THREE.Vector4[];
  private readonly lightMaxRadSqArr: number[];
  private readonly wakePtsArr: THREE.Vector4[];
  private readonly wakeMetaArr: THREE.Vector4[];
  private activeCamera: THREE.PerspectiveCamera | null = null;

  public readonly uniforms: Record<string, THREE.IUniform>;

  constructor(groundHeightAt: (x: number, z: number) => number, highQuality: boolean) {
    super();
    this.needsSwap = true;
    this.heightMapTex = bakeTerrainHeightMap(groundHeightAt, 128);

    const lightPosArr = Array.from({ length: MAX_FOG_LIGHTS }, () => new THREE.Vector4(0, -100, 0, 1));
    const lightColArr = Array.from({ length: MAX_FOG_LIGHTS }, () => new THREE.Vector4(0, 0, 0, 0));
    const lightMaxRadSqArr = new Array<number>(MAX_FOG_LIGHTS).fill(1.0);
    const cabinCenters = Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0));
    const cabinBases = Array.from({ length: 4 }, () => new THREE.Vector4(1, 0, 3.8, 3.3));
    const wakePtsArr = Array.from({ length: MAX_FOG_WAKE_NODES }, () => new THREE.Vector4(0, -100, 0, 0));
    const wakeMetaArr = Array.from({ length: MAX_FOG_WAKE_NODES }, () => new THREE.Vector4(0.78, 0, 0, -1));

    for (let i = 0; i < Math.min(4, CABIN_SPECS.length); i++) {
      const c = CABIN_SPECS[i];
      const floorY = groundHeightAt(c.x, c.z) + CABIN_DIM.floorY;
      cabinCenters[i].set(c.x, c.z, CABIN_DIM.centerX, floorY);
      cabinBases[i].set(Math.cos(c.rotY), Math.sin(c.rotY), CABIN_DIM.halfW, CABIN_DIM.halfD);
    }

    this.fogMat = new THREE.ShaderMaterial({
      name: 'UmbraVolumetricFogMarchPass',
      depthWrite: false,
      depthTest: false,
      uniforms: {
        tDepth: { value: null as THREE.DepthTexture | null },
        uHeightMap: { value: this.heightMapTex },
        uNoiseTex: { value: getSharedNoiseTexture() },
        uInvViewProj: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uTime: { value: 0 },
        uFogTint: { value: new THREE.Color(0x0b121c) },
        uFogDensity: { value: 0.5 },
        uRainIntensity: { value: 0.0 },
        uGustTurb: { value: 0.2 },
        uWindDir: { value: new THREE.Vector2(-0.88, -0.47) },
        uFlash: { value: 0.0 },
        uFlashPos: { value: new THREE.Vector3() },
        uFlashDir: { value: new THREE.Vector3(0, 0, -1) },
        uFlashOn: { value: 0.0 },
        uFlashCos: { value: Math.cos(Math.PI / 5.2) },
        uSunDir: { value: new THREE.Vector3(0.3, 0.5, -0.8) },
        uMoonDir: { value: new THREE.Vector3(-0.4, 0.6, -0.6) },
        uActiveLightCount: { value: 0 },
        uLightPos: { value: lightPosArr },
        uLightCol: { value: lightColArr },
        uLightMaxRadSq: { value: lightMaxRadSqArr },
        uCabinCenter: { value: cabinCenters },
        uCabinBasis: { value: cabinBases },
        uPlayerActive: { value: 0.0 },
        uPlayerPos: { value: new THREE.Vector3(0, -100, 0) },
        uPlayerMeta: { value: new THREE.Vector4(1.88, 0.0, 0.0, -1.0) },
        uWakeActiveCount: { value: 0 },
        uWakePts: { value: wakePtsArr },
        uWakeMeta: { value: wakeMetaArr },
        uSteps: { value: highQuality ? 12 : 9 },
        uStepCurve: { value: Array.from({ length: 13 }, (_, i) => Math.pow(i / 12, 1.72)) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: VolumetricFogMarchFrag,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      name: 'UmbraVolumetricFogCompositePass',
      depthWrite: false,
      depthTest: false,
      uniforms: {
        tDiffuse: { value: null as THREE.Texture | null },
        tDepth: { value: null as THREE.DepthTexture | null },
        tFog: { value: null as THREE.Texture | null },
        uFogSize: { value: new THREE.Vector2(640, 360) },
        uFogDensity: { value: 0.5 },
        uCamNear: { value: 0.1 },
        uCamFar: { value: 650.0 },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: VolumetricFogCompositeFrag,
    });

    this.uniforms = this.fogMat.uniforms;
    this.lightPosArr = lightPosArr;
    this.lightColArr = lightColArr;
    this.lightMaxRadSqArr = lightMaxRadSqArr;
    this.wakePtsArr = wakePtsArr;
    this.wakeMetaArr = wakeMetaArr;

    this.marchQuad = new FullScreenQuad(this.fogMat);
    this.compositeQuad = new FullScreenQuad(this.compositeMat);
    this.setQuality(highQuality);
  }

  private ensureFogTarget(width: number, height: number, type: THREE.TextureDataType): void {
    const hw = Math.max(2, (width + 1) >> 1);
    const hh = Math.max(2, (height + 1) >> 1);
    if (this.fogRt && this.fogRt.width === hw && this.fogRt.height === hh && this.fogRtType === type) {
      return;
    }
    if (this.fogRt) {
      this.fogRt.dispose();
    }
    this.fogRtType = type;
    this.fogRt = new THREE.WebGLRenderTarget(hw, hh, {
      type,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
    });
    this.compositeMat.uniforms.tFog.value = this.fogRt.texture;
    this.compositeMat.uniforms.uFogSize.value.set(hw, hh);
  }

  public setQuality(highQuality: boolean): void {
    const steps = highQuality ? 12 : 9;
    this.fogMat.uniforms.uSteps.value = steps;
    const curve = this.fogMat.uniforms.uStepCurve.value as number[];
    for (let i = 0; i <= 12; i++) {
      curve[i] = i <= steps ? Math.pow(i / steps, 1.72) : 1.0;
    }
  }

  public update(params: VolumetricFogUpdateParams): void {
    const u = this.fogMat.uniforms;
    this.activeCamera = params.camera;
    u.uTime.value = params.time;
    u.uInvViewProj.value.multiplyMatrices(params.camera.matrixWorld, params.camera.projectionMatrixInverse);
    u.uCamPos.value.copy(params.camera.position);
    u.uFogTint.value.copy(params.fogTint);
    u.uFogDensity.value = params.fogDensity;
    this.compositeMat.uniforms.uFogDensity.value = params.fogDensity;
    this.compositeMat.uniforms.uCamNear.value = params.camera.near;
    this.compositeMat.uniforms.uCamFar.value = params.camera.far;
    u.uRainIntensity.value = params.rainIntensity;
    u.uGustTurb.value = params.gustTurbulence;
    const wMag = Math.max(0.001, Math.sqrt(params.windX * params.windX + params.windZ * params.windZ));
    u.uWindDir.value.set(params.windX / wMag, params.windZ / wMag);
    u.uFlash.value = params.flash;
    u.uFlashPos.value.copy(params.flashlightPos);
    u.uFlashDir.value.copy(params.flashlightDir).normalize();
    u.uFlashOn.value = params.flashlightOn ? 1.0 : 0.0;
    u.uSunDir.value.copy(params.sunDir);
    u.uMoonDir.value.copy(params.moonDir);

    const nLights = Math.min(MAX_FOG_LIGHTS, params.localLights.length);
    u.uActiveLightCount.value = nLights;
    for (let i = 0; i < nLights; i++) {
      const l = params.localLights[i];
      const invRange = 1 / Math.max(1, l.range);
      this.lightPosArr[i].set(l.x, l.y, l.z, invRange);
      this.lightColArr[i].set(l.r * l.intensity, l.g * l.intensity, l.b * l.intensity, 1.0);
      const maxRad = 1.45 * Math.max(1, l.range);
      this.lightMaxRadSqArr[i] = maxRad * maxRad;
    }

    const cw = params.characterWake;
    if (cw) {
      u.uPlayerActive.value = 1.0;
      u.uPlayerPos.value.set(cw.playerX, cw.playerY, cw.playerZ);
      u.uPlayerMeta.value.set(cw.playerHeight, cw.speed01, cw.dirX, cw.dirZ);
      let activeWake = 0;
      for (let i = 0; i < Math.min(MAX_FOG_WAKE_NODES, cw.wakeNodes.length); i++) {
        const wn = cw.wakeNodes[i];
        if (wn.strength <= 0.01) continue;
        this.wakePtsArr[activeWake].set(wn.x, wn.y, wn.z, wn.strength);
        this.wakeMetaArr[activeWake].set(wn.radius, Math.min(1, wn.age / 3.8), wn.dirX, wn.dirZ);
        activeWake++;
      }
      u.uWakeActiveCount.value = activeWake;
    } else {
      u.uPlayerActive.value = 0.0;
      u.uWakeActiveCount.value = 0;
    }
  }

  override setSize(width: number, height: number): void {
    this.ensureFogTarget(width, height, this.fogRtType);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    if (this.activeCamera) {
      this.fogMat.uniforms.uInvViewProj.value.multiplyMatrices(
        this.activeCamera.matrixWorld,
        this.activeCamera.projectionMatrixInverse
      );
      this.fogMat.uniforms.uCamPos.value.copy(this.activeCamera.position);
      this.compositeMat.uniforms.uCamNear.value = this.activeCamera.near;
      this.compositeMat.uniforms.uCamFar.value = this.activeCamera.far;
    }

    const density = this.fogMat.uniforms.uFogDensity.value as number;
    this.compositeMat.uniforms.uFogDensity.value = density;
    this.compositeMat.uniforms.tDiffuse.value = readBuffer.texture;
    this.compositeMat.uniforms.tDepth.value = readBuffer.depthTexture;

    if (density >= 0.02) {
      this.ensureFogTarget(readBuffer.width, readBuffer.height, readBuffer.texture.type);
      this.fogMat.uniforms.tDepth.value = readBuffer.depthTexture;
      renderer.setRenderTarget(this.fogRt);
      this.marchQuad.render(renderer);
    }

    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.compositeQuad.render(renderer);
  }

  override dispose(): void {
    if (this.fogRt) {
      this.fogRt.dispose();
      this.fogRt = null;
    }
    this.heightMapTex.dispose();
    this.fogMat.dispose();
    this.compositeMat.dispose();
    this.marchQuad.dispose();
    this.compositeQuad.dispose();
  }
}
