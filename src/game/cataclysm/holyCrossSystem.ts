/**
 * "Santa Cruz del Rosario" — Dante's Inferno-style forged Gothic reliquary light pulse.
 *
 * Freeze-proof architecture:
 *   - Fixed ALWAYS-VISIBLE PointLights directly attached to `this.group` (never inside
 *     toggled subtrees, never created or removed after construction). `NUM_POINT_LIGHTS`
 *     stays 100% constant for the entire session — ZERO synchronous Three.js shader
 *     recompilation stalls on press, release, or expire!
 *   - Pre-allocated pool of 2 complete multi-layer reliquary cross rigs and 16 anamorphic
 *     collision flares — zero runtime ShaderMaterial/Mesh allocation or disposal.
 *
 * Visual layers:
 *   1. Forged blackened-iron & antique-bronze sculptural cross armature with molten fissures.
 *   2. Sculpted 3D metallic Cathedral Glory (*gloria*) sunburst & barbed collar at the crossing.
 *   3. Blackbody tungsten-gold-crimson plasma sheath & restrained crackling corona.
 *   4. Counter-rotating engraved Gothic rose-window astrolabe halos.
 *   5. 4 tapered sword-blade tip lances + 8 atmospheric volumetric god-ray shafts.
 *   6. Multi-plane supersonic trailing wake ribbons (H, V, + diagonal wingtip shear sheets).
 *   7. Subdivided 12×12 terrain-conforming sanctification furrow hugging real slopes.
 */

import * as THREE from 'three';
import { VFX_OVERLAY_LAYER } from '../postProcessing';
import type { DestructionSystem } from './destructionSystem';
import {
  computeCrossDimensions,
  evaluateHolyCrossSpec,
  HOLY_CROSS_COOLDOWN_SEC,
  HOLY_CROSS_MAX_CHARGE_SEC,
  type CrossArmFrame,
  type HolyCrossSpec,
} from './holyCrossMath';
import {
  buildCrossGoldInlayGeometry,
  buildCrossIronArmatureGeometry,
  buildCurvedWakeGeometry,
  buildEnergyLanceGeometry,
  buildGlorySunburstGeometry,
  buildGothicCrossGeometry,
  createCollisionFlareMaterial,
  createCrossAuraShellMaterial,
  createCrossCoreMaterial,
  createCrossGoldInlayMaterial,
  createCrossRuneRingMaterial,
  createCrossWakeRibbonMaterial,
  createForgedReliquaryMaterial,
  createGodRayMaterial,
  createGroundScarMaterial,
} from './holyCrossShaders';
import { SparkKind } from './sparkSystem';

export interface HolyCrossCollisionEvent {
  contactX: number;
  contactY: number;
  contactZ: number;
  pushDirX: number;
  pushDirZ: number;
  materialKind: 'wood' | 'stone' | 'glass' | 'metal' | 'foliage';
  heavy: boolean;
  intensity: number;
}

export interface HolyCrossCallbacks {
  getGroundHeight: (x: number, z: number) => number;
  getRosaryOrigin: (out: THREE.Vector3) => THREE.Vector3;
  getPlayerAim: () => { px: number; py: number; pz: number; yaw: number; pitch: number };
  onStartChargeAudio: () => void;
  onUpdateChargeAudio: (charge01: number) => void;
  onStopChargeAudio: () => void;
  onReleaseAudio: (charge01: number, tier: number) => void;
  onCollisionAudio: (kind: 'wood' | 'stone' | 'glass' | 'metal' | 'foliage', dist: number, charge01: number) => void;
  onRecoilImpulse: (recoilStrength: number, dirX: number, dirZ: number, heavyHitstop: boolean) => void;
  onCarKineticPush?: (x: number, y: number, z: number, fwdX: number, fwdZ: number, radius: number, strength: number) => void;
}

export interface HolyCrossHudState {
  active: boolean;
  charging: boolean;
  traveling: boolean;
  charge: number;
  tier: 0 | 1 | 2 | 3;
  label: string;
  cooldownRatio: number;
  rosaryCastPose: number;
  rosaryReleasePose: number;
}

interface PulseRig {
  active: boolean;
  spec: HolyCrossSpec;
  root: THREE.Group;
  armatureMesh: THREE.Mesh;
  inlayMesh: THREE.Mesh;
  gloryMesh: THREE.Mesh;
  coreMesh: THREE.Mesh;
  auraMesh: THREE.Mesh;
  haloA: THREE.Mesh;
  haloB: THREE.Mesh;
  lancesGroup: THREE.Group;
  raysGroup: THREE.Group;
  wakeH: THREE.Mesh;
  wakeV: THREE.Mesh;
  wakeDiagA: THREE.Mesh;
  wakeDiagB: THREE.Mesh;
  groundScar: THREE.Mesh;
  scarGeo: THREE.PlaneGeometry;
  light: THREE.PointLight; // Always visible child of `this.group`, parked when idle!

  armatureMat: THREE.ShaderMaterial;
  inlayMat: THREE.ShaderMaterial;
  coreMat: THREE.ShaderMaterial;
  auraMat: THREE.ShaderMaterial;
  haloAMat: THREE.ShaderMaterial;
  haloBMat: THREE.ShaderMaterial;
  wakeMat: THREE.ShaderMaterial;
  scarMat: THREE.ShaderMaterial;
  rayMat: THREE.ShaderMaterial;

  originX: number;
  originY: number;
  originZ: number;
  fwdX: number;
  fwdZ: number;
  rightX: number;
  rightZ: number;
  yaw: number;

  dist: number;
  remainingPierce: number;
  age: number;
  dispersing: boolean;
  disperseTimer: number;
  moteTimer: number;
  emberTimer: number;
  hitIds: Set<string>;
}

interface ImpactFlare {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  maxAge: number;
  baseScale: number;
}

interface LightMote {
  active: boolean;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  scale: number;
  age: number;
  maxAge: number;
}

const PULSE_POOL_SIZE = 2;
const FLARE_CAPACITY = 16;
const MOTE_CAPACITY = 110;
const SCAR_SEGS = 10;

const _tmpOrigin = new THREE.Vector3();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpEul = new THREE.Euler();
const _tmpScl = new THREE.Vector3();
const _tmpMat4 = new THREE.Matrix4();
const _zeroMat4 = new THREE.Matrix4().makeScale(0, 0, 0);
const _projVec = new THREE.Vector3();

export class HolyCrossSystem {
  public readonly group = new THREE.Group();

  private readonly destruction: DestructionSystem;
  private readonly callbacks: HolyCrossCallbacks;

  // Shared procedural geometries
  private readonly armatureGeo: THREE.BufferGeometry;
  private readonly inlayGeo: THREE.BufferGeometry;
  private readonly gloryGeo: THREE.BufferGeometry;
  private readonly crossCoreGeo: THREE.ExtrudeGeometry;
  private readonly crossAuraGeo: THREE.ExtrudeGeometry;
  private readonly haloGeo: THREE.PlaneGeometry;
  private readonly wakeGeo: THREE.BufferGeometry;
  private readonly lanceGeo: THREE.BufferGeometry;
  private readonly rayGeo: THREE.PlaneGeometry;
  private readonly flareGeo: THREE.PlaneGeometry;

  // Persistent rosary ignition muzzle assembly (meshes toggled, light ALWAYS visible!)
  private readonly chargeGroup = new THREE.Group();
  private readonly chargeArmature: THREE.Mesh;
  private readonly chargeArmatureMat: THREE.ShaderMaterial;
  private readonly chargeInlay: THREE.Mesh;
  private readonly chargeInlayMat: THREE.ShaderMaterial;
  private readonly chargeGlory: THREE.Mesh;
  private readonly chargeHalo: THREE.Mesh;
  private readonly chargeHaloMat: THREE.ShaderMaterial;
  private readonly chargeCross: THREE.Mesh;
  private readonly chargeCrossMat: THREE.ShaderMaterial;
  private readonly chargeLight: THREE.PointLight; // Direct child of this.group!

  // Release muzzle rose-window shock ring
  private readonly muzzleRing: THREE.Mesh;
  private readonly muzzleRingMat: THREE.ShaderMaterial;
  private muzzleRingAge = 99;
  private readonly muzzleRingDur = 0.46;

  // Instanced miniature glittering golden cross shards / embers shedding off the wave
  private readonly moteMesh: THREE.InstancedMesh;
  private readonly motes: LightMote[] = [];
  private moteCursor = 0;

  // Pre-allocated pools (ZERO runtime shader compilation or PointLight toggling!)
  private readonly pulsePool: PulseRig[] = [];
  private readonly flarePool: ImpactFlare[] = [];
  private flareCursor = 0;

  private charging = false;
  private chargeSec = 0;
  private cooldown = 0;
  private releasePoseTimer = 0;
  private castBlend = 0;
  private flashOptic = 0;
  private opticRadius = 0;
  private opticStrength = 0;
  private flashOrigin = new THREE.Vector3();
  private time = 0;
  private lastCollisionSfxAt = 0;

  constructor(destruction: DestructionSystem, callbacks: HolyCrossCallbacks) {
    this.destruction = destruction;
    this.callbacks = callbacks;
    const noiseTex = destruction.vfxTextures.noiseAtlas;

    this.armatureGeo = buildCrossIronArmatureGeometry(0.94, 1.44);
    this.inlayGeo = buildCrossGoldInlayGeometry(0.92, 1.42);
    this.gloryGeo = buildGlorySunburstGeometry();
    this.crossCoreGeo = buildGothicCrossGeometry(1.0, 1.5, 0.052, 0.018);
    this.crossAuraGeo = buildGothicCrossGeometry(1.14, 1.64, 0.11, 0.028);
    this.haloGeo = new THREE.PlaneGeometry(1.4, 1.4);
    this.wakeGeo = buildCurvedWakeGeometry();
    this.lanceGeo = buildEnergyLanceGeometry();
    this.rayGeo = new THREE.PlaneGeometry(0.11, 1.0);
    this.rayGeo.translate(0, 0.5, 0);
    this.flareGeo = new THREE.PlaneGeometry(1.9, 1.9);

    // 1. Rosary ignition muzzle assembly (forged steel + gold inlay + ruby heart + 24-ray glory)
    this.chargeArmatureMat = createForgedReliquaryMaterial(noiseTex);
    this.chargeArmature = new THREE.Mesh(this.armatureGeo, this.chargeArmatureMat);
    this.chargeArmature.layers.set(VFX_OVERLAY_LAYER);
    this.chargeArmature.renderOrder = 18;
    this.chargeGroup.add(this.chargeArmature);

    this.chargeInlayMat = createCrossGoldInlayMaterial(noiseTex);
    this.chargeInlay = new THREE.Mesh(this.inlayGeo, this.chargeInlayMat);
    this.chargeInlay.layers.set(VFX_OVERLAY_LAYER);
    this.chargeInlay.renderOrder = 18;
    this.chargeGroup.add(this.chargeInlay);

    this.chargeGlory = new THREE.Mesh(this.gloryGeo, this.chargeInlayMat);
    this.chargeGlory.position.set(0, 0.206, -0.02);
    this.chargeGlory.layers.set(VFX_OVERLAY_LAYER);
    this.chargeGlory.renderOrder = 18;
    this.chargeGroup.add(this.chargeGlory);

    this.chargeHaloMat = createCrossRuneRingMaterial();
    this.chargeHalo = new THREE.Mesh(this.haloGeo, this.chargeHaloMat);
    this.chargeHalo.position.set(0, 0.206, -0.05);
    this.chargeHalo.layers.set(VFX_OVERLAY_LAYER);
    this.chargeHalo.renderOrder = 19;
    this.chargeGroup.add(this.chargeHalo);

    this.chargeCrossMat = createCrossCoreMaterial(noiseTex);
    this.chargeCross = new THREE.Mesh(this.crossCoreGeo, this.chargeCrossMat);
    this.chargeCross.layers.set(VFX_OVERLAY_LAYER);
    this.chargeCross.renderOrder = 20;
    this.chargeGroup.add(this.chargeCross);

    this.chargeGroup.visible = false;
    this.group.add(this.chargeGroup);

    // Direct child of `this.group`, ALWAYS visible (intensity=0 when idle -> ZERO shader recompiles!)
    this.chargeLight = new THREE.PointLight(0xffd27a, 0, 14, 1.85);
    this.chargeLight.castShadow = false;
    this.chargeLight.position.set(0, -500, 0);
    this.group.add(this.chargeLight);

    // 2. Release muzzle rose-window blast ring
    this.muzzleRingMat = createCrossRuneRingMaterial();
    this.muzzleRing = new THREE.Mesh(this.haloGeo, this.muzzleRingMat);
    this.muzzleRing.layers.set(VFX_OVERLAY_LAYER);
    this.muzzleRing.renderOrder = 19;
    this.muzzleRing.visible = false;
    this.group.add(this.muzzleRing);

    // 3. Instanced glittering miniature golden cross shards / diamond sparks
    const moteGeo = new THREE.OctahedronGeometry(0.08, 0);
    moteGeo.scale(0.45, 2.2, 0.28);
    const moteMat = new THREE.MeshBasicMaterial({
      color: 0xffe4a0,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.moteMesh = new THREE.InstancedMesh(moteGeo, moteMat, MOTE_CAPACITY);
    this.moteMesh.layers.set(VFX_OVERLAY_LAYER);
    this.moteMesh.renderOrder = 21;
    this.moteMesh.frustumCulled = false;
    this.moteMesh.count = 0;
    this.group.add(this.moteMesh);
    for (let i = 0; i < MOTE_CAPACITY; i++) {
      this.motes.push({
        active: false, px: 0, py: -999, pz: 0, vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0, scale: 1, age: 0, maxAge: 1,
      });
    }

    // 4. Pre-allocate fixed pool of 2 full Gothic reliquary cross rigs
    for (let i = 0; i < PULSE_POOL_SIZE; i++) {
      this.pulsePool.push(this.createPulseRig(noiseTex));
    }

    // 5. Pre-allocate fixed pool of 16 anamorphic collision flares
    for (let i = 0; i < FLARE_CAPACITY; i++) {
      const mat = createCollisionFlareMaterial();
      const mesh = new THREE.Mesh(this.flareGeo, mat);
      mesh.layers.set(VFX_OVERLAY_LAYER);
      mesh.renderOrder = 22;
      mesh.visible = false;
      this.group.add(mesh);
      this.flarePool.push({ active: false, mesh, mat, age: 0, maxAge: 0.36, baseScale: 1 });
    }
  }

  private createPulseRig(noiseTex: THREE.Texture): PulseRig {
    const root = new THREE.Group();
    root.rotation.order = 'YXZ';
    root.visible = false;

    const armatureMat = createForgedReliquaryMaterial(noiseTex);
    const armatureMesh = new THREE.Mesh(this.armatureGeo, armatureMat);
    armatureMesh.layers.set(VFX_OVERLAY_LAYER);
    armatureMesh.renderOrder = 17;
    root.add(armatureMesh);

    const inlayMat = createCrossGoldInlayMaterial(noiseTex);
    const inlayMesh = new THREE.Mesh(this.inlayGeo, inlayMat);
    inlayMesh.layers.set(VFX_OVERLAY_LAYER);
    inlayMesh.renderOrder = 18;
    root.add(inlayMesh);

    const gloryMesh = new THREE.Mesh(this.gloryGeo, inlayMat);
    gloryMesh.position.set(0, 0.206, -0.025);
    gloryMesh.layers.set(VFX_OVERLAY_LAYER);
    gloryMesh.renderOrder = 17;
    root.add(gloryMesh);

    const coreMat = createCrossCoreMaterial(noiseTex);
    const coreMesh = new THREE.Mesh(this.crossCoreGeo, coreMat);
    coreMesh.layers.set(VFX_OVERLAY_LAYER);
    coreMesh.renderOrder = 20;
    root.add(coreMesh);

    const auraMat = createCrossAuraShellMaterial(noiseTex);
    const auraMesh = new THREE.Mesh(this.crossAuraGeo, auraMat);
    auraMesh.layers.set(VFX_OVERLAY_LAYER);
    auraMesh.renderOrder = 19;
    root.add(auraMesh);

    const haloAMat = createCrossRuneRingMaterial();
    haloAMat.uniforms.uSpin.value = 0.55;
    const haloA = new THREE.Mesh(this.haloGeo, haloAMat);
    haloA.position.set(0, 0.206, -0.08);
    haloA.layers.set(VFX_OVERLAY_LAYER);
    haloA.renderOrder = 18;
    root.add(haloA);

    const haloBMat = createCrossRuneRingMaterial();
    haloBMat.uniforms.uSpin.value = -0.82;
    haloBMat.uniforms.uColorB.value.setHex(0xb45309);
    const haloB = new THREE.Mesh(this.haloGeo, haloBMat);
    haloB.position.set(0, 0.206, 0.085);
    haloB.layers.set(VFX_OVERLAY_LAYER);
    haloB.renderOrder = 21;
    root.add(haloB);

    // Four forged sword-blade energy lances projecting along exact arm tips
    const lancesGroup = new THREE.Group();
    lancesGroup.position.set(0, 0.206, 0);
    const lanceConfigs: Array<[number, number, number]> = [
      [0, 0, 0.72],
      [Math.PI, 0, 1.05],
      [0, Math.PI * 0.5, 0.65],
      [0, -Math.PI * 0.5, 0.65],
    ];
    for (const [rx, rz, len] of lanceConfigs) {
      const m = new THREE.Mesh(this.lanceGeo, coreMat);
      m.rotation.set(rx, 0, rz);
      m.scale.set(0.68, len, 0.85);
      m.layers.set(VFX_OVERLAY_LAYER);
      m.renderOrder = 20;
      lancesGroup.add(m);
    }
    root.add(lancesGroup);

    // 8 atmospheric volumetric cathedral god-ray needles fanning off the relic heart
    const raysGroup = new THREE.Group();
    raysGroup.position.set(0, 0.206, -0.04);
    const rayMat = createGodRayMaterial(noiseTex);
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + 0.39;
      const rMesh = new THREE.Mesh(this.rayGeo, rayMat);
      rMesh.rotation.z = ang;
      rMesh.scale.set(0.85 + (i % 2) * 0.55, 0.95 + (i % 2) * 0.62, 1);
      rMesh.layers.set(VFX_OVERLAY_LAYER);
      rMesh.renderOrder = 16;
      raysGroup.add(rMesh);
    }
    root.add(raysGroup);

    // Multi-plane curved parabolic Mach wake ribbons (H, V + 2 angled diagonal sheets)
    const wakeMat = createCrossWakeRibbonMaterial(noiseTex);
    const wakeH = new THREE.Mesh(this.wakeGeo, wakeMat);
    wakeH.rotation.y = Math.PI * 0.5;
    wakeH.position.set(0, 0.206, 0);
    wakeH.layers.set(VFX_OVERLAY_LAYER);
    wakeH.renderOrder = 15;
    root.add(wakeH);

    const wakeV = new THREE.Mesh(this.wakeGeo, wakeMat);
    wakeV.rotation.set(Math.PI * 0.5, Math.PI * 0.5, 0);
    wakeV.position.set(0, 0.05, 0);
    wakeV.layers.set(VFX_OVERLAY_LAYER);
    wakeV.renderOrder = 15;
    root.add(wakeV);

    const wakeDiagA = new THREE.Mesh(this.wakeGeo, wakeMat);
    wakeDiagA.rotation.set(Math.PI * 0.25, Math.PI * 0.5, 0);
    wakeDiagA.position.set(0, 0.14, 0);
    wakeDiagA.layers.set(VFX_OVERLAY_LAYER);
    wakeDiagA.renderOrder = 15;
    root.add(wakeDiagA);

    const wakeDiagB = new THREE.Mesh(this.wakeGeo, wakeMat);
    wakeDiagB.rotation.set(-Math.PI * 0.25, Math.PI * 0.5, 0);
    wakeDiagB.position.set(0, 0.14, 0);
    wakeDiagB.layers.set(VFX_OVERLAY_LAYER);
    wakeDiagB.renderOrder = 15;
    root.add(wakeDiagB);

    this.group.add(root);

    // Terrain-conforming subdivided ground scar mesh
    const scarGeo = new THREE.PlaneGeometry(1, 1, SCAR_SEGS, SCAR_SEGS);
    const scarMat = createGroundScarMaterial(noiseTex);
    const groundScar = new THREE.Mesh(scarGeo, scarMat);
    groundScar.layers.set(VFX_OVERLAY_LAYER);
    groundScar.renderOrder = 14;
    groundScar.frustumCulled = false;
    groundScar.visible = false;
    this.group.add(groundScar);

    // Direct child of `this.group`, ALWAYS visible (intensity=0, parked below terrain when idle!)
    const light = new THREE.PointLight(0xffcf6e, 0, 28, 1.65);
    light.castShadow = false;
    light.position.set(0, -500, 0);
    this.group.add(light);

    return {
      active: false,
      spec: evaluateHolyCrossSpec(0),
      root, armatureMesh, inlayMesh, gloryMesh, coreMesh, auraMesh, haloA, haloB,
      lancesGroup, raysGroup, wakeH, wakeV, wakeDiagA, wakeDiagB, groundScar, scarGeo, light,
      armatureMat, inlayMat, coreMat, auraMat, haloAMat, haloBMat, wakeMat, scarMat, rayMat,
      originX: 0, originY: 0, originZ: 0,
      fwdX: 0, fwdZ: -1, rightX: 1, rightZ: 0, yaw: 0,
      dist: 0, remainingPierce: 0, age: 0,
      dispersing: false, disperseTimer: 0, moteTimer: 0, emberTimer: 0,
      hitIds: new Set(),
    };
  }

  private conformScarToTerrain(
    geo: THREE.PlaneGeometry,
    cx: number,
    cz: number,
    yaw: number,
    width: number,
    length: number
  ): void {
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    for (let i = 0; i < pos.count; i++) {
      const lx = (uv.getX(i) - 0.5) * width;
      const lz = (uv.getY(i) - 0.5) * length;
      const wx = cx + lx * cosY + lz * sinY;
      const wz = cz - lx * sinY + lz * cosY;
      const wy = this.callbacks.getGroundHeight(wx, wz) + 0.1;
      pos.setXYZ(i, wx, wy, wz);
    }
    pos.needsUpdate = true;
  }

  public press(): boolean {
    if (this.cooldown > 0.02 || this.charging) return false;
    this.charging = true;
    this.chargeSec = 0;
    this.callbacks.onStartChargeAudio();
    return true;
  }

  public release(): void {
    if (!this.charging) return;
    this.charging = false;
    this.callbacks.onStopChargeAudio();
    const charge01 = Math.max(0, Math.min(1, this.chargeSec / HOLY_CROSS_MAX_CHARGE_SEC));
    this.chargeSec = 0;
    this.launchPulse(charge01);
  }

  public triggerInstant(charge01 = 0.65): void {
    this.charging = false;
    this.chargeSec = 0;
    this.callbacks.onStopChargeAudio();
    this.cooldown = 0;
    this.launchPulse(Math.max(0, Math.min(1, charge01)));
  }

  private acquireRig(): PulseRig {
    for (let i = 0; i < this.pulsePool.length; i++) {
      if (!this.pulsePool[i].active) return this.pulsePool[i];
    }
    // Reuse oldest active rig cleanly (zero allocation!)
    let oldest = this.pulsePool[0];
    for (let i = 1; i < this.pulsePool.length; i++) {
      if (this.pulsePool[i].age > oldest.age) oldest = this.pulsePool[i];
    }
    return oldest;
  }

  private launchPulse(charge01: number): void {
    const spec = evaluateHolyCrossSpec(charge01);
    const aim = this.callbacks.getPlayerAim();
    const origin = this.callbacks.getRosaryOrigin(_tmpOrigin);

    const fwdX = -Math.sin(aim.yaw);
    const fwdZ = -Math.cos(aim.yaw);
    const rightX = Math.cos(aim.yaw);
    const rightZ = -Math.sin(aim.yaw);

    const rig = this.acquireRig();
    rig.active = true;
    rig.spec = spec;
    rig.originX = origin.x;
    rig.originY = Math.max(this.callbacks.getGroundHeight(origin.x, origin.z) + 1.25, origin.y);
    rig.originZ = origin.z;
    rig.fwdX = fwdX;
    rig.fwdZ = fwdZ;
    rig.rightX = rightX;
    rig.rightZ = rightZ;
    rig.yaw = aim.yaw;
    rig.dist = 0.2;
    rig.remainingPierce = spec.pierceEnergy;
    rig.age = 0;
    rig.dispersing = false;
    rig.disperseTimer = 0;
    rig.moteTimer = 0;
    rig.emberTimer = 0;
    rig.hitIds.clear();

    rig.root.rotation.y = aim.yaw;
    rig.root.position.set(origin.x, origin.y, origin.z);
    rig.root.visible = true;
    rig.groundScar.visible = true;

    rig.armatureMat.uniforms.uCharge.value = charge01;
    rig.inlayMat.uniforms.uCharge.value = charge01;
    rig.coreMat.uniforms.uCharge.value = charge01;
    rig.auraMat.uniforms.uCharge.value = charge01;

    // Rosary muzzle rose-window shock ring
    this.muzzleRing.position.copy(origin);
    this.muzzleRing.rotation.set(0, aim.yaw, 0);
    this.muzzleRing.visible = true;
    this.muzzleRingAge = 0;

    // Immediate burst of golden-white shards & sparks erupting straight from the rosary crucifix!
    for (let i = 0; i < 24 + spec.tier * 8; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * (6.8 + spec.tier * 2.4);
      this.spawnMote(
        origin.x, origin.y, origin.z,
        fwdX * (6 + Math.random() * 11) + rightX * Math.cos(a) * spd,
        Math.sin(a) * spd * 0.72 + 0.8,
        fwdZ * (6 + Math.random() * 11) + rightZ * Math.cos(a) * spd,
        0.72 + Math.random() * 0.65,
        0.48 + Math.random() * 0.55
      );
      this.destruction.emitSpark(
        SparkKind.Needle,
        origin.x, origin.y, origin.z,
        fwdX * (8 + Math.random() * 16) + rightX * Math.cos(a) * spd * 0.9,
        Math.sin(a) * spd * 0.65 + 1.2,
        fwdZ * (8 + Math.random() * 16) + rightZ * Math.cos(a) * spd * 0.9,
        0.35 + Math.random() * 0.45,
        0.048,
        5200
      );
    }

    this.cooldown = HOLY_CROSS_COOLDOWN_SEC;
    this.releasePoseTimer = 0.56;
    this.flashOptic = 0.52 + spec.charge01 * 0.36;
    this.opticRadius = 0.02;
    this.opticStrength = 0.48;
    this.flashOrigin.copy(origin);

    this.callbacks.onReleaseAudio(charge01, spec.tier);
    this.callbacks.onRecoilImpulse(spec.cameraRecoil, -fwdX, -fwdZ, spec.tier >= 3);
  }

  private deactivateRig(rig: PulseRig): void {
    rig.active = false;
    rig.root.visible = false;
    rig.groundScar.visible = false;
    rig.light.intensity = 0;
    rig.light.position.set(0, -500, 0);
  }

  private spawnMote(
    px: number, py: number, pz: number,
    vx: number, vy: number, vz: number,
    scale: number, maxAge: number
  ): void {
    const m = this.motes[this.moteCursor];
    this.moteCursor = (this.moteCursor + 1) % MOTE_CAPACITY;
    m.active = true;
    m.px = px; m.py = py; m.pz = pz;
    m.vx = vx; m.vy = vy; m.vz = vz;
    m.rx = Math.random() * Math.PI * 2;
    m.ry = Math.random() * Math.PI * 2;
    m.rz = Math.random() * Math.PI * 2;
    m.scale = scale;
    m.age = 0;
    m.maxAge = maxAge;
  }

  private spawnImpactFlare(x: number, y: number, z: number, scale: number): void {
    const f = this.flarePool[this.flareCursor];
    this.flareCursor = (this.flareCursor + 1) % FLARE_CAPACITY;
    f.active = true;
    f.age = 0;
    f.maxAge = 0.34;
    f.baseScale = scale;
    f.mat.uniforms.uProgress.value = 0;
    f.mesh.position.set(x, y, z);
    f.mesh.scale.setScalar(scale * 0.35);
    f.mesh.visible = true;
  }

  public update(dt: number, camera: THREE.Camera): void {
    this.time += dt;
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.releasePoseTimer > 0) this.releasePoseTimer = Math.max(0, this.releasePoseTimer - dt);
    this.flashOptic = Math.max(0, this.flashOptic - dt * 2.1);

    const targetCast = this.charging ? 1 : 0;
    this.castBlend += (targetCast - this.castBlend) * (1 - Math.exp(-dt * (this.charging ? 11 : 6.5)));

    // 1. Rosary ignition charging sequence locked onto the monk's iron crucifix pendant
    if (this.charging) {
      this.chargeSec = Math.min(HOLY_CROSS_MAX_CHARGE_SEC, this.chargeSec + dt);
      const c01 = this.chargeSec / HOLY_CROSS_MAX_CHARGE_SEC;
      this.callbacks.onUpdateChargeAudio(c01);

      const origin = this.callbacks.getRosaryOrigin(_tmpOrigin);
      const aim = this.callbacks.getPlayerAim();
      this.chargeGroup.visible = true;
      this.chargeGroup.position.copy(origin);
      this.chargeGroup.rotation.set(0, aim.yaw, 0);

      const pulse = 1 + Math.sin(this.time * 16) * 0.06 * (0.4 + c01);
      const relicScale = (0.16 + c01 * 0.24) * pulse;
      this.chargeArmature.scale.setScalar(relicScale);
      this.chargeInlay.scale.setScalar(relicScale);
      this.chargeCross.scale.setScalar(relicScale);
      this.chargeGlory.scale.setScalar(relicScale * 1.15);
      this.chargeGlory.rotation.z = this.time * (1.1 + c01 * 1.6);
      this.chargeHalo.scale.setScalar((0.20 + c01 * 0.38) * pulse);

      this.chargeArmatureMat.uniforms.uTime.value = this.time;
      this.chargeArmatureMat.uniforms.uOpacity.value = 0.9 + c01 * 0.1;
      this.chargeArmatureMat.uniforms.uCharge.value = c01;

      this.chargeInlayMat.uniforms.uTime.value = this.time;
      this.chargeInlayMat.uniforms.uOpacity.value = 0.92 + c01 * 0.08;
      this.chargeInlayMat.uniforms.uCharge.value = c01;

      this.chargeHaloMat.uniforms.uTime.value = this.time;
      this.chargeHaloMat.uniforms.uOpacity.value = 0.6 + c01 * 0.4;
      this.chargeHaloMat.uniforms.uSpin.value = 1.0 + c01 * 2.2;

      this.chargeCrossMat.uniforms.uTime.value = this.time;
      this.chargeCrossMat.uniforms.uOpacity.value = 0.72 + c01 * 0.28;
      this.chargeCrossMat.uniforms.uCharge.value = c01;

      this.chargeLight.position.copy(origin);
      this.chargeLight.intensity = 5.0 + c01 * 13.0 * pulse;

      if (Math.random() < 0.5 + c01 * 0.45) {
        const a = Math.random() * Math.PI * 2;
        const rr = 0.36 + c01 * 0.42;
        this.spawnMote(
          origin.x + Math.cos(a) * rr,
          origin.y + (Math.random() - 0.5) * 0.38,
          origin.z + Math.sin(a) * rr,
          -Math.cos(a) * rr * 2.4,
          0.4 + Math.random() * 0.8,
          -Math.sin(a) * rr * 2.4,
          0.18 + c01 * 0.14,
          0.30
        );
      }
    } else {
      this.chargeGroup.visible = false;
      this.chargeLight.intensity = 0;
      this.chargeLight.position.set(0, -500, 0);
    }

    // 2. Release muzzle rose-window ring flash
    if (this.muzzleRingAge < this.muzzleRingDur) {
      this.muzzleRingAge += dt;
      const p = Math.min(1, this.muzzleRingAge / this.muzzleRingDur);
      this.muzzleRing.visible = true;
      this.muzzleRing.scale.setScalar(0.22 + p * 1.95);
      this.muzzleRingMat.uniforms.uTime.value = this.time;
      this.muzzleRingMat.uniforms.uOpacity.value = (1 - p) * (1 - p);
      this.opticRadius = p * 0.42;
      this.opticStrength = (1 - p) * 0.42;
    } else {
      this.muzzleRing.visible = false;
      this.opticStrength = Math.max(0, this.opticStrength - dt * 1.6);
    }

    // 3. Advance active pooled Holy Cross pulses & run exact swept cross-arm collisions!
    for (let i = 0; i < this.pulsePool.length; i++) {
      const p = this.pulsePool[i];
      if (!p.active) continue;
      p.age += dt;
      const prevDist = p.dist;

      if (!p.dispersing) {
        p.dist += p.spec.speed * dt;
        const progress = Math.min(1, p.dist / p.spec.maxDistance);
        const dims = computeCrossDimensions(p.spec, progress);

        const cx = p.originX + p.fwdX * p.dist;
        const cz = p.originZ + p.fwdZ * p.dist;
        const groundY = this.callbacks.getGroundHeight(cx, cz);
        const targetY = Math.max(groundY + dims.height * 0.46, p.originY * 0.36 + (groundY + dims.height * 0.48) * 0.64);

        p.root.position.set(cx, targetY, cz);
        const sy = dims.height / 1.5;
        const sz = 0.85 + dims.width * 0.22;
        p.armatureMesh.scale.set(dims.width, sy, sz);
        p.inlayMesh.scale.set(dims.width, sy, sz);
        p.gloryMesh.scale.set(dims.width * 0.72, dims.width * 0.72, 0.92 + dims.width * 0.14);
        p.gloryMesh.rotation.z = this.time * 0.52;
        p.coreMesh.scale.set(dims.width, sy, sz);
        p.auraMesh.scale.set(dims.width, sy, sz * 1.04);
        p.haloA.scale.setScalar(Math.max(0.35, dims.width * 0.66));
        p.haloB.scale.setScalar(Math.max(0.28, dims.width * 0.44));
        p.lancesGroup.scale.set(dims.width * 0.54, dims.height * 0.50, 1);
        p.raysGroup.scale.setScalar(Math.max(0.42, dims.width * 0.64));
        p.raysGroup.rotation.z = this.time * 0.24;

        // Multi-plane curved supersonic wake ribbons scaled tightly to the compact blade
        const trailLen = Math.min(p.dist, 9.5 + p.spec.tier * 3.2);
        p.wakeH.scale.set(trailLen, dims.width * 0.74, 1);
        p.wakeV.scale.set(trailLen, dims.height * 0.68, 1);
        p.wakeDiagA.scale.set(trailLen * 0.82, dims.width * 0.54, 1);
        p.wakeDiagB.scale.set(trailLen * 0.82, dims.width * 0.54, 1);

        // Terrain-conforming ground sanctification furrow hugging hills & valleys!
        this.conformScarToTerrain(p.scarGeo, cx, cz, p.yaw, dims.width * 1.38, dims.width * 1.95);

        // Update pooled shader uniforms
        p.armatureMat.uniforms.uTime.value = this.time;
        p.armatureMat.uniforms.uOpacity.value = Math.min(1, dims.alpha * 1.18);
        p.inlayMat.uniforms.uTime.value = this.time;
        p.inlayMat.uniforms.uOpacity.value = Math.min(1, dims.alpha * 1.2);
        p.coreMat.uniforms.uTime.value = this.time;
        p.coreMat.uniforms.uOpacity.value = dims.alpha;
        p.auraMat.uniforms.uTime.value = this.time;
        p.auraMat.uniforms.uOpacity.value = dims.alpha;
        p.haloAMat.uniforms.uTime.value = this.time;
        p.haloAMat.uniforms.uOpacity.value = dims.alpha * 0.88;
        p.haloBMat.uniforms.uTime.value = this.time;
        p.haloBMat.uniforms.uOpacity.value = dims.alpha * 0.74;
        p.wakeMat.uniforms.uTime.value = this.time;
        p.wakeMat.uniforms.uOpacity.value = dims.alpha * 0.80;
        p.scarMat.uniforms.uTime.value = this.time;
        p.scarMat.uniforms.uOpacity.value = dims.alpha;
        p.rayMat.uniforms.uTime.value = this.time;
        p.rayMat.uniforms.uOpacity.value = dims.alpha * 0.88;

        p.light.position.set(cx, targetY, cz);
        p.light.intensity = p.spec.lightIntensity * dims.alpha;

        // Shed glittering golden shards & rising ember-incense sparks along wings
        p.moteTimer -= dt;
        if (p.moteTimer <= 0) {
          p.moteTimer = 0.022;
          for (let k = 0; k < 2; k++) {
            const side = (Math.random() - 0.5) * dims.width;
            const vert = (Math.random() - 0.5) * dims.height * 0.75;
            this.spawnMote(
              cx + p.rightX * side,
              targetY + vert,
              cz + p.rightZ * side,
              -p.fwdX * (1.4 + Math.random() * 2.8) + p.rightX * (Math.random() - 0.5) * 2.5,
              0.9 + Math.random() * 2.4,
              -p.fwdZ * (1.4 + Math.random() * 2.8) + p.rightZ * (Math.random() - 0.5) * 2.5,
              0.38 + Math.random() * 0.45,
              0.55 + Math.random() * 0.48
            );
          }
        }
        p.emberTimer -= dt;
        if (p.emberTimer <= 0) {
          p.emberTimer = 0.04;
          const side = (Math.random() - 0.5) * dims.width * 0.92;
          this.destruction.emitSpark(
            SparkKind.Needle,
            cx + p.rightX * side,
            groundY + 0.35 + Math.random() * dims.height * 0.55,
            cz + p.rightZ * side,
            -p.fwdX * (3 + Math.random() * 6),
            1.4 + Math.random() * 3.8,
            -p.fwdZ * (3 + Math.random() * 6),
            0.35 + Math.random() * 0.35,
            0.036,
            4900
          );
        }

        // Exact swept cross-arm collision damage (zero craters / soot / fireballs!)
        const frame: CrossArmFrame = {
          originX: p.originX,
          originY: targetY,
          originZ: p.originZ,
          fwdX: p.fwdX,
          fwdZ: p.fwdZ,
          rightX: p.rightX,
          rightZ: p.rightZ,
          prevDist,
          currDist: p.dist,
          width: dims.width,
          height: dims.height,
          thickness: p.spec.thickness,
        };

        const stepRes = this.destruction.applyHolyCrossCollisionStep(
          frame,
          p.spec.collisionDamage,
          p.spec.tier,
          p.hitIds,
          p.remainingPierce
        );
        p.remainingPierce = stepRes.remainingPierce;

        this.callbacks.onCarKineticPush?.(cx, targetY, cz, p.fwdX, p.fwdZ, dims.width * 0.65, 1.0 + p.spec.charge01 * 1.4);

        let heavyHit = false;
        for (let hi = 0; hi < stepRes.hits.length; hi++) {
          const h = stepRes.hits[hi];
          if (h.heavy) heavyHit = true;
          this.spawnImpactFlare(
            h.contactX, h.contactY, h.contactZ,
            h.heavy ? 2.1 + p.spec.tier * 0.42 : 1.15 + p.spec.tier * 0.22
          );
          const sparkCount = h.heavy ? 18 : 7;
          for (let sk = 0; sk < sparkCount; sk++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 4.5 + Math.random() * 12;
            this.destruction.emitSpark(
              SparkKind.Needle,
              h.contactX, h.contactY, h.contactZ,
              h.pushDirX * spd + Math.cos(ang) * 4.5,
              2.5 + Math.random() * 7,
              h.pushDirZ * spd + Math.sin(ang) * 4.5,
              0.3 + Math.random() * 0.4,
              0.048,
              5400
            );
          }
          if (this.time - this.lastCollisionSfxAt > 0.065) {
            this.lastCollisionSfxAt = this.time;
            const distToCam = Math.hypot(h.contactX - camera.position.x, h.contactZ - camera.position.z);
            this.callbacks.onCollisionAudio(h.materialKind, distToCam, p.spec.charge01);
          }
        }
        if (heavyHit) {
          this.callbacks.onRecoilImpulse(0.24 + p.spec.charge01 * 0.22, -p.fwdX, -p.fwdZ, false);
        }

        if (p.dist >= p.spec.maxDistance || p.remainingPierce <= 0) {
          p.dispersing = true;
          p.disperseTimer = 0.46;
          this.spawnImpactFlare(cx, targetY, cz, dims.width * 1.05);
          for (let s = 0; s < 22 + p.spec.tier * 6; s++) {
            const a = Math.random() * Math.PI * 2;
            const spd = 3.2 + Math.random() * 10;
            this.spawnMote(
              cx, targetY, cz,
              p.rightX * Math.cos(a) * spd + p.fwdX * 3,
              Math.sin(a) * spd * 0.7 + 1.5,
              p.rightZ * Math.cos(a) * spd + p.fwdZ * 3,
              0.55 + Math.random() * 0.45,
              0.68 + Math.random() * 0.52
            );
          }
        }
      } else {
        p.disperseTimer -= dt;
        const fade = Math.max(0, p.disperseTimer / 0.46);
        p.armatureMat.uniforms.uOpacity.value = fade;
        p.inlayMat.uniforms.uOpacity.value = fade;
        p.coreMat.uniforms.uOpacity.value = fade * fade;
        p.auraMat.uniforms.uOpacity.value = fade * 0.8;
        p.haloAMat.uniforms.uOpacity.value = fade;
        p.haloBMat.uniforms.uOpacity.value = fade * 0.78;
        p.wakeMat.uniforms.uOpacity.value = fade * 0.52;
        p.scarMat.uniforms.uOpacity.value = fade * 0.65;
        p.rayMat.uniforms.uOpacity.value = fade;
        p.light.intensity = p.spec.lightIntensity * fade * fade;
        p.haloA.scale.multiplyScalar(1 + dt * 1.35);
        if (p.disperseTimer <= 0) {
          this.deactivateRig(p);
        }
      }
    }

    // 4. Update pooled anamorphic collision flares
    for (let i = 0; i < this.flarePool.length; i++) {
      const f = this.flarePool[i];
      if (!f.active) continue;
      f.age += dt;
      if (f.age >= f.maxAge) {
        f.active = false;
        f.mesh.visible = false;
        continue;
      }
      const t = f.age / f.maxAge;
      f.mat.uniforms.uProgress.value = t;
      f.mesh.scale.setScalar(f.baseScale * (0.42 + t * 1.45));
      f.mesh.quaternion.copy(camera.quaternion);
    }

    // 5. Update instanced glittering miniature cross shards
    let maxIdx = -1;
    let dirty = false;
    for (let i = 0; i < MOTE_CAPACITY; i++) {
      const m = this.motes[i];
      if (!m.active) continue;
      m.age += dt;
      if (m.age >= m.maxAge) {
        m.active = false;
        this.moteMesh.setMatrixAt(i, _zeroMat4);
        dirty = true;
        continue;
      }
      const damp = Math.exp(-dt * 1.9);
      m.vx *= damp; m.vz *= damp;
      m.vy += (0.8 - m.vy * 1.2) * dt;
      m.px += m.vx * dt;
      m.py += m.vy * dt;
      m.pz += m.vz * dt;
      m.rx += dt * 4.5;
      m.ry += dt * 5.2;
      const lifeFade = 1 - m.age / m.maxAge;
      const sc = m.scale * lifeFade;
      _tmpPos.set(m.px, m.py, m.pz);
      _tmpEul.set(m.rx, m.ry, m.rz);
      _tmpQuat.setFromEuler(_tmpEul);
      _tmpScl.set(sc, sc, sc);
      _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScl);
      this.moteMesh.setMatrixAt(i, _tmpMat4);
      dirty = true;
      if (i > maxIdx) maxIdx = i;
    }
    this.moteMesh.count = maxIdx + 1;
    this.moteMesh.visible = maxIdx >= 0;
    if (dirty) this.moteMesh.instanceMatrix.needsUpdate = true;
  }

  public getShockwaveOptics(camera: THREE.Camera, aspect: number): {
    centerX: number; centerY: number; radius: number; width: number;
    strength: number; aspect: number; flash: number;
  } {
    if (this.flashOptic <= 0.01 && this.opticStrength <= 0.01) {
      return { centerX: 0.5, centerY: 0.5, radius: 0, width: 0.05, strength: 0, aspect, flash: 0 };
    }
    _projVec.copy(this.flashOrigin).project(camera);
    const cx = _projVec.z < 1 ? _projVec.x * 0.5 + 0.5 : 0.5;
    const cy = _projVec.z < 1 ? _projVec.y * 0.5 + 0.5 : 0.5;
    return {
      centerX: cx,
      centerY: cy,
      radius: this.opticRadius,
      width: 0.045,
      strength: this.opticStrength,
      aspect,
      flash: this.flashOptic * 0.34,
    };
  }

  private hasActivePulse(): boolean {
    for (let i = 0; i < this.pulsePool.length; i++) {
      if (this.pulsePool[i].active) return true;
    }
    return false;
  }

  public hasVisibleOverlayVfx(): boolean {
    return (
      this.chargeGroup.visible ||
      this.muzzleRing.visible ||
      this.moteMesh.visible ||
      this.hasActivePulse()
    );
  }

  public getHudState(): HolyCrossHudState {
    const c01 = this.charging ? Math.min(1, this.chargeSec / HOLY_CROSS_MAX_CHARGE_SEC) : 0;
    const spec = evaluateHolyCrossSpec(c01);
    const releasePose = Math.max(0, Math.min(1, this.releasePoseTimer / 0.56));
    const traveling = this.hasActivePulse();
    return {
      active: this.charging || traveling,
      charging: this.charging,
      traveling,
      charge: c01,
      tier: this.charging ? spec.tier : 0,
      label: this.charging ? spec.label : '',
      cooldownRatio: Math.max(0, Math.min(1, this.cooldown / HOLY_CROSS_COOLDOWN_SEC)),
      rosaryCastPose: Math.max(this.castBlend, this.charging ? 0.65 : 0),
      rosaryReleasePose: releasePose * releasePose,
    };
  }

  public reset(): void {
    this.charging = false;
    this.chargeSec = 0;
    this.cooldown = 0;
    this.releasePoseTimer = 0;
    this.castBlend = 0;
    this.flashOptic = 0;
    this.opticStrength = 0;
    this.muzzleRingAge = 99;
    this.chargeGroup.visible = false;
    this.chargeLight.intensity = 0;
    this.chargeLight.position.set(0, -500, 0);
    this.muzzleRing.visible = false;
    for (let i = 0; i < this.pulsePool.length; i++) this.deactivateRig(this.pulsePool[i]);
    for (let i = 0; i < this.flarePool.length; i++) {
      this.flarePool[i].active = false;
      this.flarePool[i].mesh.visible = false;
    }
    for (let i = 0; i < MOTE_CAPACITY; i++) {
      this.motes[i].active = false;
      this.moteMesh.setMatrixAt(i, _zeroMat4);
    }
    this.moteMesh.count = 0;
    this.moteMesh.visible = false;
    this.moteMesh.instanceMatrix.needsUpdate = true;
    this.callbacks.onStopChargeAudio();
  }

  public dispose(): void {
    this.reset();
    this.armatureGeo.dispose();
    this.inlayGeo.dispose();
    this.gloryGeo.dispose();
    this.crossCoreGeo.dispose();
    this.crossAuraGeo.dispose();
    this.haloGeo.dispose();
    this.wakeGeo.dispose();
    this.lanceGeo.dispose();
    this.rayGeo.dispose();
    this.flareGeo.dispose();
    this.chargeArmatureMat.dispose();
    this.chargeInlayMat.dispose();
    this.chargeHaloMat.dispose();
    this.chargeCrossMat.dispose();
    this.chargeLight.dispose();
    this.muzzleRingMat.dispose();
    for (const p of this.pulsePool) {
      p.scarGeo.dispose();
      p.armatureMat.dispose();
      p.inlayMat.dispose();
      p.coreMat.dispose();
      p.auraMat.dispose();
      p.haloAMat.dispose();
      p.haloBMat.dispose();
      p.wakeMat.dispose();
      p.scarMat.dispose();
      p.rayMat.dispose();
      p.light.dispose();
    }
    for (const f of this.flarePool) {
      f.mat.dispose();
    }
    this.moteMesh.geometry.dispose();
    (this.moteMesh.material as THREE.Material).dispose();
  }
}
