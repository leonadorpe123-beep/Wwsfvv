/**
 * Ultra-Detailed Hyperrealistic Cascade Real-Time Destruction Engine for UMBRA.
 *
 * - Shockwave-driven chronological cascade queue (creak -> shake -> strip -> hinged collapse -> ruin)
 * - Fixed maximum detail on BOTH desktop and mobile (zero adaptive downscaling):
 *     512px PBR triplets + wet peat soil + woven frayed canvas + weather-coupled rain sheen
 *     + multi-scale instanced pools (macro boulders, meso planks/bricks, micro gravel/splinters/paper/props)
 *     + species-accurate foliage pools (pine vs oak) + archetype glass tinting (amber/stained/clear)
 * - Hinged falling wall slabs & roof panels transitioning seamlessly behind plaster dust clouds.
 * - Zero-pop continuous tree falling (hinged pose matches resting trunk pose identically).
 * - Slope-aligned contact decals: scorch AO under ruins/trunks, dark root pits, sawdust rings.
 * - Spatial rubble stacking grid so debris mounds naturally instead of flattening onto terrain.
 * - Post-collapse micro-avalanches (5-8s pebble/dust trickle) + layered unmasked Web Audio foley.
 * - Selective tree ignition (no repetitive campfire spam on outer trees) + steam sizzle on water/rain.
 */

import * as THREE from 'three';
import type { CircleCollider, ObbCollider } from '../types';
import {
  applyWeatherSurfaceUniforms,
  type WeatherSurfaceUniforms,
} from '../atmosphere/surfaceWetness';
import {
  clearCraters,
  computeBlastDamage,
  computeCraterCornerHeights,
  computeCraterThermalState,
  getActiveCraters,
  registerCrater,
  type MeteorTierSpec,
} from './cataclysmMath';
import {
  computePierceEnergyCost,
  testCrossCircleCollision,
  testCrossObbCollision,
  type CrossArmFrame,
} from './holyCrossMath';
import {
  buildVolcanicEjectaGeo,
  createMagmaCrustTextures,
} from './debrisGeometries';
import {
  DEBRIS_MATERIAL_SPECS,
  SpatialPileGrid,
  applyZoneBlastDamage,
  classifyBlastMaterialMix,
  classifyDestructibleEntity,
  computeAnisotropicDebrisScale,
  computeCharCoolFactor,
  computeContinuousTrunkReleasePose,
  computeDebrisCrumbleTransform,
  computeRuinStageFromIntegrity,
  computeStructureIntegrity,
  computeSubSlabBreakCount,
  computeWaveArrivalDelay,
  createBuildingZones,
  enqueueCascadeEvent,
  pickDebrisColorTint,
  pickGlassTintHex,
  selectDamagedHeroZones,
  selectTreeFailureMode,
  shouldShatterOnImpact,
  shouldTriggerTotalCollapse,
  stepTippingBody,
  stepTypedDebrisBody,
  type BuildingRuinArchetype,
  type BuildingZoneState,
  type DebrisMaterialKind,
  type DebrisShapeKind,
  type HeroPartZone,
  type QueuedCascadeEvent,
  type TippingBodyState,
  type TypedDebrisState,
} from './destructionCascadeMath';
import {
  buildArchetypeRuinShell,
  buildBrickClusterGeo,
  buildClothTatterGeo,
  buildConcreteSubSlabGeo,
  buildDetailedStumpGeo,
  buildDetailedTrunkVariant,
  buildDualFaceStoneVariant,
  buildDualFaceTimberVariant,
  buildFoliageBoughGeo,
  buildGravelChipGeo,
  buildInteriorPropGeo,
  buildLeafClusterCardGeo,
  buildMicroClutterQuadGeo,
  buildReinforcedConcreteSlabGeo,
  buildRoofShingleVariant,
  buildRootballGeo,
  buildTippingTreeMesh,
  buildTippingWallPanelGeo,
  buildTwistedMetalGeo,
  buildWoodSplinterGeo,
  createDebrisFoliageTex,
  createDualWoodPbr,
  createFracturedStonePbr,
  createGroundDecalTextures,
  createMicroClutterAtlasTex,
  createShearedMetalPbr,
  createWeaveClothPbr,
  createWetSoilPbr,
} from './fracturedDebrisLibrary';
import {
  createIncandescentRockMaterial,
  type IncandescentRockMaterialBundle,
} from './incandescentRockShader';
import {
  buildFireVolumeGeo,
  createEmberBedMaterial,
  createPyroclasticSmokeMaterial,
  createVolumetricFireMaterial,
  type EmberBedMaterialBundle,
  type PyroclasticSmokeMaterialBundle,
  type VolumetricFireMaterialBundle,
} from './volumetricFireShader';
import { VFX_OVERLAY_LAYER, VFX_SOFT_LAYER } from '../postProcessing';
import { computeTerrainNormal } from './meteorVfxMath';
import { cetegenPuffPulse, type ThermalPlumeSource } from './pyroPhysics';
import { SparkKind, SparkSystem } from './sparkSystem';
import { createCataclysmVfxTextures, type CataclysmVfxTextures } from './vfxTextures';
import { batchStaticMeshes, type StaticBatchResult } from '../utils/staticBatch';
import {
  BoundedSpawnQueue,
  createLazyHeightfield,
  needsDebrisGroundNormal,
  type LazyHeightfield,
} from '../utils/perfHelpers';
import type {
  ChunkVegetationResult,
  DestructiblePropRecord,
  DestructibleTreeRecord,
} from '../world/vegetationSystem';
import type { WorldCollisionIndex } from '../world/worldCollision';

export type DestructionAudioKind =
  | 'wood'
  | 'glass'
  | 'stone'
  | 'metal'
  | 'foliage'
  | 'creak'
  | 'mud'
  | 'pebble'
  | 'steam';

export interface DestructibleBuilding {
  id: string;
  label: string;
  archetype?: BuildingRuinArchetype;
  x: number;
  z: number;
  rotY: number;
  width: number;
  depth: number;
  wallHeight: number;
  root: THREE.Object3D;
  parts?: Partial<Record<HeroPartZone, THREE.Object3D>>;
  partBoxes?: Partial<Record<HeroPartZone, THREE.Box3>>;
  extraCircles?: CircleCollider[];
  extraObbs?: ObbCollider[];
  damage: number;
  destroyed: boolean;
  stripped: boolean;
  ruinIntegrity: number;
  ruinStage: 0 | 1 | 2;
  leveled: boolean;
  breachAngle: number;
  zones: BuildingZoneState[];
  shakeTimer: number;
  shakeAmp: number;
  shakeDirX: number;
  shakeDirZ: number;
  basePos: THREE.Vector3;
  baseRot: THREE.Euler;
  ruinGroup: THREE.Group | null;
  ruinDisposables: THREE.BufferGeometry[];
  removedObbs: ObbCollider[];
  removedCircles: CircleCollider[];
}

export type DestructibleBuildingInput = Omit<
  DestructibleBuilding,
  | 'damage'
  | 'destroyed'
  | 'stripped'
  | 'ruinIntegrity'
  | 'ruinStage'
  | 'leveled'
  | 'breachAngle'
  | 'zones'
  | 'shakeTimer'
  | 'shakeAmp'
  | 'shakeDirX'
  | 'shakeDirZ'
  | 'basePos'
  | 'baseRot'
  | 'ruinGroup'
  | 'ruinDisposables'
  | 'removedObbs'
  | 'removedCircles'
>;

export interface DestructionSystemDeps {
  getGroundHeight: (x: number, z: number) => number;
  getSurfaceType?: (x: number, z: number) => string;
  collision: WorldCollisionIndex;
  getActiveChunks: () => Array<{ key: string; cx: number; cz: number; veg: ChunkVegetationResult }>;
  syncCraters: (
    craters: ReturnType<typeof getActiveCraters>,
    nowSec: number
  ) => void;
  weatherUniforms?: WeatherSurfaceUniforms;
  isWetAt?: (x: number, z: number) => boolean;
  onBlastCarImpulse?: (x: number, y: number, z: number, radius: number, power: number) => void;
  onBuildingDestroyed?: (id: string) => void;
  onDestructionAudio?: (kind: DestructionAudioKind, distance: number, tier: number) => void;
  getListenerPos?: () => { x: number; z: number };
}

interface DebrisInstancePool {
  mesh: THREE.InstancedMesh;
  bodies: TypedDebrisState[];
  shape: DebrisShapeKind;
  material?: DebrisMaterialKind;
  dustKind: 'stone' | 'wood' | 'metal' | 'none';
  tintKind: 'stone' | 'wood' | 'brick' | 'paper' | 'metal' | 'foliage' | 'raw';
  stackRadius: number;
  stackHeight: number;
  scales: Float32Array;
  scalesX: Float32Array;
  scalesY: Float32Array;
  scalesZ: Float32Array;
  ages: Float32Array;
  maxAges: Float32Array;
  burning: Uint8Array;
  shattered: Uint8Array;
  crumbleDustDone: Uint8Array;
  activeCount: number;
  activeIndices: number[];
  activeFlags: Uint8Array;
  cursor: number;
  capacity: number;
  burnSmokeTimer: Float32Array;
  colliders: Array<CircleCollider | null>;
  colorDirty: boolean;
}

interface TippingTreeEntity {
  group: THREE.Group;
  disposables: THREE.BufferGeometry[];
  tip: TippingBodyState;
  x: number;
  y: number;
  z: number;
  sc: number;
  rot: number;
  kind: 'pine' | 'oak' | 'dead';
  uproot: boolean;
  shedTimer: number;
  scorch01: number;
}

interface TippingPanelEntity {
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
  tip: TippingBodyState;
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  isWood: boolean;
  scorch01: number;
  tier: number;
}

interface AvalancheSource {
  x: number;
  y: number;
  z: number;
  width: number;
  depth: number;
  timer: number;
  remaining: number;
  isWood: boolean;
  scorch01: number;
  tier: number;
}

interface FireRecord {
  active: boolean;
  x: number;
  y: number;
  gy: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  scale: number;
  age: number;
  maxAge: number;
  phase: number;
  intensity: number;
  prevPuff: number;
}

interface SmokeRecord {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  growRate: number;
  age: number;
  maxAge: number;
  phase: number;
  heat: number;
}

interface StaticAnchorRecord {
  active: boolean;
  x: number;
  y: number;
  z: number;
  rot: number;
  sc: number;
}

type CascadePayload =
  | { type: 'building'; b: DestructibleBuilding; phase: 'shake' | 'strip' | 'collapse'; scorch01: number }
  | {
      type: 'tree';
      ch: { key: string; veg: ChunkVegetationResult };
      rec: DestructibleTreeRecord;
      mode: 'snap' | 'uproot' | 'scorch';
      distRatio: number;
    }
  | { type: 'prop'; ch: { key: string; veg: ChunkVegetationResult }; rec: DestructiblePropRecord };

// Zero-GC scratch helpers
const _m4 = new THREE.Matrix4();
const _zeroM4 = new THREE.Matrix4().makeScale(0, 0, 0);
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _eul = new THREE.Euler();
const _scl = new THREE.Vector3();
const _upVec = new THREE.Vector3(0, 1, 0);
const _slopeVec = new THREE.Vector3(0, 1, 0);
const _box3 = new THREE.Box3();
const _boxSize = new THREE.Vector3();
const _boxCenter = new THREE.Vector3();
const _scorchCol = new THREE.Color(0x28211b);
const _tintCol = new THREE.Color(0xffffff);
const _qYawScratch = new THREE.Quaternion();

function inferArchetypeFromName(rawName: string, w: number, d: number, h: number): BuildingRuinArchetype {
  return classifyDestructibleEntity(rawName, w, d, h);
}

export class DestructionSystem {
  public readonly group = new THREE.Group();
  private readonly deps: DestructionSystemDeps;
  private readonly buildings: DestructibleBuilding[] = [];
  private readonly internalBatches: StaticBatchResult[] = [];
  private readonly addedDynamicCircles: CircleCollider[] = [];
  private readonly pileGrid = new SpatialPileGrid(0.72, 1.65);

  // Multi-scale fractured PBR pools (fixed max fidelity on mobile & desktop!)
  private readonly stonePools: DebrisInstancePool[] = [];
  private readonly rebarSlabPool: DebrisInstancePool;
  private readonly concreteSlabPool: DebrisInstancePool;
  private readonly timberPools: DebrisInstancePool[] = [];
  private readonly roofPools: DebrisInstancePool[] = [];
  private readonly metalPool: DebrisInstancePool;
  private readonly clothPool: DebrisInstancePool;
  private readonly ejectaPool: DebrisInstancePool;
  private readonly shardPool: DebrisInstancePool;
  private readonly trunkPools: DebrisInstancePool[] = [];
  // Species-separated foliage pools (fixes oak dropping pine boughs / vice versa!)
  private readonly pineBoughPool: DebrisInstancePool;
  private readonly oakBoughPool: DebrisInstancePool;
  private readonly pineLeafPool: DebrisInstancePool;
  private readonly oakLeafPool: DebrisInstancePool;
  // NEW micro-detail pools
  private readonly gravelPool: DebrisInstancePool;
  private readonly splinterPool: DebrisInstancePool;
  private readonly brickClusterPool: DebrisInstancePool;
  private readonly paperPool: DebrisInstancePool;
  private readonly propPool: DebrisInstancePool;
  private readonly allPools: DebrisInstancePool[] = [];

  // Anchored broken stumps (fibrous splinters) & uprooted wet soil rootballs
  private readonly stumpMesh: THREE.InstancedMesh;
  private readonly stumps: StaticAnchorRecord[] = [];
  private stumpCursor = 0;

  private readonly rootballMesh: THREE.InstancedMesh;
  private readonly rootballs: StaticAnchorRecord[] = [];
  private rootballCursor = 0;

  // Slope-aligned ground contact decals
  private readonly scorchDecalMesh: THREE.InstancedMesh;
  private scorchDecalCursor = 0;
  private readonly rootPitDecalMesh: THREE.InstancedMesh;
  private rootPitDecalCursor = 0;
  private readonly sawdustDecalMesh: THREE.InstancedMesh;
  private sawdustDecalCursor = 0;

  // 1-draw-call instanced micro-clutter atlas (slate, lime plaster, twigs, nails, glass flecks)
  private readonly microClutterMesh: THREE.InstancedMesh;
  private microClutterCursor = 0;

  // Shockwave cascade scheduler, hinged trees, hinged falling wall panels & micro-avalanches
  private readonly cascadeQueue: QueuedCascadeEvent<CascadePayload>[] = [];
  private readonly tippingTrees: TippingTreeEntity[] = [];
  private readonly tippingPanels: TippingPanelEntity[] = [];
  private readonly avalanches: AvalancheSource[] = [];

  // Fire, ember bed, smoke & spark engine
  private readonly fireMesh: THREE.InstancedMesh;
  private readonly fireAttr: THREE.InstancedBufferAttribute;
  private readonly fireMat: THREE.ShaderMaterial;
  private readonly fireBedMesh: THREE.InstancedMesh;
  private readonly fireBedAttr: THREE.InstancedBufferAttribute;
  private readonly fireBedBundle: EmberBedMaterialBundle;
  private readonly fires: FireRecord[] = [];
  private fireCursor = 0;

  private readonly smokeMesh: THREE.InstancedMesh;
  private readonly smokeAttr: THREE.InstancedBufferAttribute;
  private readonly smokeMat: THREE.ShaderMaterial;
  private readonly smokes: SmokeRecord[] = [];
  private smokeCursor = 0;

  private readonly sparkSystem: SparkSystem;
  private readonly thermalPlumes: ThermalPlumeSource[] = [];
  private readonly fireClusterLights: THREE.PointLight[] = [];
  private activeFireHeat = 0;

  // Shared 512px PBR materials (coupled to live rain wetness!)
  private readonly ruinedStoneMat: THREE.MeshStandardMaterial;
  private readonly dualWoodMat: THREE.MeshStandardMaterial;
  private readonly wetSoilMat: THREE.MeshStandardMaterial;
  private readonly roofMetalMat: THREE.MeshStandardMaterial;
  private readonly shearedMetalMat: THREE.MeshStandardMaterial;
  private readonly clothMat: THREE.MeshStandardMaterial;
  private readonly pineFolMat: THREE.MeshStandardMaterial;
  private readonly oakFolMat: THREE.MeshStandardMaterial;
  private readonly paperMat: THREE.MeshStandardMaterial;
  private readonly ejectaRockBundle: IncandescentRockMaterialBundle;
  private readonly ejectaMat: THREE.MeshPhysicalMaterial;
  private readonly ejectaSeedAttr: THREE.InstancedBufferAttribute;
  private readonly ejectaCoolAttr: THREE.InstancedBufferAttribute;
  private readonly shardMat: THREE.MeshPhysicalMaterial;
  private readonly emberBedBundle: IncandescentRockMaterialBundle;
  private readonly emberBedMat: THREE.MeshPhysicalMaterial;
  private readonly fireBundle: VolumetricFireMaterialBundle;
  private readonly smokeBundle: PyroclasticSmokeMaterialBundle;
  private readonly magmaTextures: { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture };
  public readonly vfxTextures: CataclysmVfxTextures;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private simTime = 0;
  private craterSyncTimer = 0;
  private craterSyncDirty = false;
  private craterSteamTimer = 0;
  private tickPhase = 0;
  private lastFocusX = 0;
  private lastFocusZ = 0;
  private hasLastFocus = false;
  private readonly ashSources: Array<{ x: number; y: number; z: number; radius: number; remaining: number; timer: number }> = [];
  private totalTreesDestroyed = 0;
  private totalBuildingsDestroyed = 0;
  private readonly audioCooldowns = new Map<DestructionAudioKind, number>();
  private readonly tippingPanelGeoCache = new Map<string, THREE.BufferGeometry>();
  private readonly debrisHeightfield: LazyHeightfield;
  private readonly _debrisNormalScratch: [number, number, number] = [0, 1, 0];
  private readonly _deferredChips = new BoundedSpawnQueue<{
    pool: DebrisInstancePool;
    px: number; py: number; pz: number;
    vx: number; vy: number; vz: number;
    scale: number; halfHeight: number; restitution: number;
    maxAge: number; scorch01: number;
  }>();
  private readonly _deferredSmoke = new BoundedSpawnQueue<{
    x: number; y: number; z: number;
    vx: number; vy: number; vz: number;
    size: number; growRate: number; maxAge: number; heat: number;
  }>();
  private readonly _deferredMicroClutter = new BoundedSpawnQueue<{
    x: number; z: number; scorch01: number;
  }>();
  private readonly _delayedDrops: Array<{
    fireAt: number;
    pool: DebrisInstancePool;
    x: number; y: number; z: number;
    vx: number; vz: number;
    scale: number; halfHeight: number; scorch01: number; tier: number;
  }> = [];

  constructor(deps: DestructionSystemDeps) {
    this.deps = deps;
    this.debrisHeightfield = createLazyHeightfield(deps.getGroundHeight, 0.5, 32, 192);
    this.group.name = 'CataclysmDestructionSystem';

    this.magmaTextures = createMagmaCrustTextures();
    this.vfxTextures = createCataclysmVfxTextures();
    const stonePbr = createFracturedStonePbr(512);
    const woodPbr = createDualWoodPbr(512);
    const soilPbr = createWetSoilPbr(256);
    const metalPbr = createShearedMetalPbr(256);
    const clothPbr = createWeaveClothPbr(256);
    const decals = createGroundDecalTextures(512);
    const microClutterTex = createMicroClutterAtlasTex(256);
    const pineTex = createDebrisFoliageTex('pine', 256);
    const oakTex = createDebrisFoliageTex('oak', 256);

    this.disposables.push(
      this.magmaTextures.map, this.magmaTextures.emissiveMap, this.vfxTextures,
      stonePbr.map, stonePbr.normalMap, stonePbr.roughnessMap,
      woodPbr.map, woodPbr.normalMap, woodPbr.roughnessMap,
      soilPbr.map, soilPbr.normalMap, soilPbr.roughnessMap,
      metalPbr.map, metalPbr.normalMap, metalPbr.roughnessMap,
      clothPbr.map, clothPbr.normalMap, clothPbr.roughnessMap,
      decals.scorchAo, decals.scorchNormal, decals.scorchRough,
      decals.rootPit, decals.rootPitNormal, decals.rootPitRough,
      decals.sawdust, decals.sawdustNormal,
      microClutterTex, pineTex, oakTex
    );

    this.ruinedStoneMat = new THREE.MeshStandardMaterial({
      map: stonePbr.map,
      normalMap: stonePbr.normalMap,
      roughnessMap: stonePbr.roughnessMap,
      normalScale: new THREE.Vector2(2.15, 2.15),
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.05,
      color: 0xe2dfd8,
    });
    this.dualWoodMat = new THREE.MeshStandardMaterial({
      map: woodPbr.map,
      normalMap: woodPbr.normalMap,
      roughnessMap: woodPbr.roughnessMap,
      normalScale: new THREE.Vector2(1.95, 1.95),
      vertexColors: true,
      roughness: 0.91,
      metalness: 0.02,
      color: 0xd6cdc2,
    });
    this.wetSoilMat = new THREE.MeshStandardMaterial({
      map: soilPbr.map,
      normalMap: soilPbr.normalMap,
      roughnessMap: soilPbr.roughnessMap,
      normalScale: new THREE.Vector2(2.1, 2.1),
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.02,
      color: 0xd4cbc2,
    });
    this.roofMetalMat = new THREE.MeshStandardMaterial({
      map: metalPbr.map,
      normalMap: metalPbr.normalMap,
      roughnessMap: metalPbr.roughnessMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      vertexColors: true,
      roughness: 0.54,
      metalness: 0.66,
      side: THREE.DoubleSide,
      color: 0xc8b6a6,
    });
    this.shearedMetalMat = new THREE.MeshStandardMaterial({
      map: metalPbr.map,
      normalMap: metalPbr.normalMap,
      roughnessMap: metalPbr.roughnessMap,
      vertexColors: true,
      roughness: 0.40,
      metalness: 0.86,
      color: 0xffffff,
    });
    this.clothMat = new THREE.MeshStandardMaterial({
      map: clothPbr.map,
      normalMap: clothPbr.normalMap,
      roughnessMap: clothPbr.roughnessMap,
      alphaTest: 0.45,
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.0,
      side: THREE.DoubleSide,
      color: 0xd8cab6,
    });
    this.pineFolMat = new THREE.MeshStandardMaterial({
      map: pineTex,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.86,
      metalness: 0.0,
      vertexColors: true,
    });
    this.oakFolMat = new THREE.MeshStandardMaterial({
      map: oakTex,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.84,
      metalness: 0.0,
      vertexColors: true,
    });
    this.paperMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.0,
      side: THREE.DoubleSide,
      color: 0xbdb3a0,
    });

    // World-space top ash/dust projection + pale-fracture matte roughness separation (before surfaceWetness wraps it)
    const attachMicroDustShader = (mat: THREE.MeshStandardMaterial, key: string, dustStrength: number) => {
      mat.customProgramCacheKey = () => key;
      mat.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            varying vec3 vMicroWorldNormal;`
          )
          .replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>
            vec3 _mn = objectNormal;
            #ifdef USE_INSTANCING
              _mn = mat3(instanceMatrix) * _mn;
            #endif
            vMicroWorldNormal = normalize(mat3(modelMatrix) * _mn);`
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            varying vec3 vMicroWorldNormal;`
          )
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            float _topDust = smoothstep(0.45, 0.92, vMicroWorldNormal.y) * ${dustStrength.toFixed(2)};
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.46, 0.44, 0.41), _topDust);`
          )
          .replace(
            '#include <roughnessmap_fragment>',
            `#include <roughnessmap_fragment>
            float _lumFrac = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
            float _fractureMatte = smoothstep(0.46, 0.72, _lumFrac);
            roughnessFactor = mix(roughnessFactor, 0.97, _fractureMatte * 0.65);`
          );
      };
    };
    attachMicroDustShader(this.ruinedStoneMat, 'umbra_ruined_stone_micro_v1', 0.28);
    attachMicroDustShader(this.dualWoodMat, 'umbra_dual_wood_micro_v1', 0.20);

    // Live rain wetness coupling: fresh wood, stone, peat & rusted iron darken and glisten!
    if (deps.weatherUniforms) {
      applyWeatherSurfaceUniforms(this.ruinedStoneMat, deps.weatherUniforms, { porosity: 0.82, puddleAmount: 0.08 });
      applyWeatherSurfaceUniforms(this.dualWoodMat, deps.weatherUniforms, { porosity: 0.78, puddleAmount: 0.04 });
      applyWeatherSurfaceUniforms(this.wetSoilMat, deps.weatherUniforms, { porosity: 0.92, puddleAmount: 0.14 });
      applyWeatherSurfaceUniforms(this.roofMetalMat, deps.weatherUniforms, { porosity: 0.25, puddleAmount: 0.0 });
      applyWeatherSurfaceUniforms(this.shearedMetalMat, deps.weatherUniforms, { porosity: 0.18, puddleAmount: 0.0 });
      applyWeatherSurfaceUniforms(this.clothMat, deps.weatherUniforms, { porosity: 0.85, puddleAmount: 0.0 });
    }

    this.ejectaRockBundle = createIncandescentRockMaterial({
      crackFreq: 2.35, canyonDepth: 0.11, emissiveScale: 1.15, cooling: 0.18,
      useRockMeta: true, useRockSeed: true, useRockCool: true,
    });
    this.ejectaMat = this.ejectaRockBundle.material;
    // True dielectric broken glass (NOT metallic aluminum foil confetti!)
    this.shardMat = new THREE.MeshPhysicalMaterial({
      color: 0xd6e2e4,
      roughness: 0.06,
      metalness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      reflectivity: 1.0,
      transparent: true,
      opacity: 0.56,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.emberBedBundle = createIncandescentRockMaterial({
      crackFreq: 2.05, canyonDepth: 0.09, emissiveScale: 1.08, cooling: 0.24,
      useRockMeta: false, useRockSeed: false,
    });
    this.emberBedMat = this.emberBedBundle.material;

    this.disposables.push(
      this.ruinedStoneMat, this.dualWoodMat, this.wetSoilMat, this.roofMetalMat,
      this.shearedMetalMat, this.clothMat, this.pineFolMat, this.oakFolMat,
      this.paperMat, this.ejectaMat, this.shardMat, this.emberBedMat
    );

    // Multi-scale prismatic fractured concrete, ashlar & rebar slab geometries
    const stoneG0 = buildDualFaceStoneVariant(0);
    const stoneG1 = buildDualFaceStoneVariant(1);
    const stoneG2 = buildDualFaceStoneVariant(2);
    this.stonePools.push(
      this.createPool(stoneG0, this.ruinedStoneMat, 120, true, 'block', 'stone', 'stone', 0.45, 0.24, 'concrete_slab'),
      this.createPool(stoneG1, this.ruinedStoneMat, 120, true, 'block', 'stone', 'stone', 0.40, 0.20, 'ashlar_block'),
      this.createPool(stoneG2, this.ruinedStoneMat, 140, false, 'block', 'stone', 'stone', 0.25, 0.12, 'masonry_chunk')
    );
    const rebarSlabGeo = buildReinforcedConcreteSlabGeo(211);
    const subSlabGeo = buildConcreteSubSlabGeo(257);
    this.rebarSlabPool = this.createPool(rebarSlabGeo, this.ruinedStoneMat, 36, true, 'block', 'stone', 'stone', 0.56, 0.26, 'concrete_slab');
    this.concreteSlabPool = this.createPool(subSlabGeo, this.ruinedStoneMat, 64, true, 'block', 'stone', 'stone', 0.52, 0.24, 'concrete_slab');

    const timG0 = buildDualFaceTimberVariant(0);
    const timG1 = buildDualFaceTimberVariant(1);
    const timG2 = buildDualFaceTimberVariant(2);
    this.timberPools.push(
      this.createPool(timG0, this.dualWoodMat, 120, true, 'log', 'wood', 'wood', 0.55, 0.10),
      this.createPool(timG1, this.dualWoodMat, 120, true, 'log', 'wood', 'wood', 0.42, 0.11),
      this.createPool(timG2, this.dualWoodMat, 120, false, 'log', 'wood', 'wood', 0.22, 0.05)
    );

    const roofG0 = buildRoofShingleVariant(0);
    const roofG1 = buildRoofShingleVariant(1);
    this.roofPools.push(
      this.createPool(roofG0, this.roofMetalMat, 48, true, 'plate', 'metal', 'metal', 0.65, 0.06),
      this.createPool(roofG1, this.ruinedStoneMat, 72, false, 'plate', 'stone', 'stone', 0.35, 0.05)
    );

    const metalGeo = buildTwistedMetalGeo(409);
    const clothGeo = buildClothTatterGeo(509);
    this.metalPool = this.createPool(metalGeo, this.shearedMetalMat, 72, true, 'log', 'metal', 'metal', 0.35, 0.06);
    this.clothPool = this.createPool(clothGeo, this.clothMat, 56, false, 'foliage', 'none', 'raw', 0, 0);

    const ejectaGeo = buildVolcanicEjectaGeo(53);
    const ejectaCap = 120;
    const ejectaSeeds = new Float32Array(ejectaCap);
    const ejectaCools = new Float32Array(ejectaCap);
    for (let i = 0; i < ejectaCap; i++) {
      ejectaSeeds[i] = (i * 0.6180339887 + 0.17) % 1000;
      ejectaCools[i] = 0.08;
    }
    this.ejectaSeedAttr = new THREE.InstancedBufferAttribute(ejectaSeeds, 1);
    this.ejectaCoolAttr = new THREE.InstancedBufferAttribute(ejectaCools, 1);
    this.ejectaCoolAttr.setUsage(THREE.DynamicDrawUsage);
    ejectaGeo.setAttribute('aRockSeed', this.ejectaSeedAttr);
    ejectaGeo.setAttribute('aRockCool', this.ejectaCoolAttr);
    this.ejectaPool = this.createPool(ejectaGeo, this.ejectaMat, ejectaCap, true, 'block', 'stone', 'raw', 0.42, 0.18);

    const shardShape = new THREE.Shape();
    shardShape.moveTo(0, 0.24);
    shardShape.lineTo(0.14, 0.05);
    shardShape.lineTo(0.06, -0.22);
    shardShape.lineTo(-0.12, -0.14);
    shardShape.lineTo(-0.15, 0.09);
    shardShape.closePath();
    const shardGeo = new THREE.ExtrudeGeometry(shardShape, { depth: 0.018, bevelEnabled: false });
    shardGeo.center();
    shardGeo.computeVertexNormals();
    this.shardPool = this.createPool(shardGeo, this.shardMat, 140, false, 'shard', 'none', 'raw', 0, 0);

    const trunkG0 = buildDetailedTrunkVariant(0);
    const trunkG1 = buildDetailedTrunkVariant(1);
    this.trunkPools.push(
      this.createPool(trunkG0, this.dualWoodMat, 32, true, 'log', 'wood', 'wood', 0.9, 0.28),
      this.createPool(trunkG1, this.dualWoodMat, 24, true, 'log', 'wood', 'wood', 0.85, 0.26)
    );

    const pineBoughGeo = buildFoliageBoughGeo(607);
    const oakBoughGeo = buildFoliageBoughGeo(709);
    const leafGeo = buildLeafClusterCardGeo();
    this.pineBoughPool = this.createPool(pineBoughGeo, this.pineFolMat, 96, true, 'foliage', 'none', 'foliage', 0.35, 0.05);
    this.oakBoughPool = this.createPool(oakBoughGeo, this.oakFolMat, 96, true, 'foliage', 'none', 'foliage', 0.35, 0.05);
    this.pineLeafPool = this.createPool(leafGeo, this.pineFolMat, 160, false, 'foliage', 'none', 'foliage', 0, 0);
    this.oakLeafPool = this.createPool(leafGeo, this.oakFolMat, 160, false, 'foliage', 'none', 'foliage', 0, 0);

    // NEW micro-detail pools: gravel talus, wood splinters, bonded brick clusters, fluttering papers, broken interior props
    const gravelGeo = buildGravelChipGeo(613);
    const splinterGeo = buildWoodSplinterGeo(823);
    const brickGeo = buildBrickClusterGeo(719);
    const paperGeo = buildInteriorPropGeo(1);
    const propGeo = buildInteriorPropGeo(0);
    this.gravelPool = this.createPool(gravelGeo, this.ruinedStoneMat, 420, false, 'block', 'none', 'stone', 0.16, 0.04);
    this.splinterPool = this.createPool(splinterGeo, this.dualWoodMat, 260, false, 'log', 'none', 'wood', 0, 0);
    this.brickClusterPool = this.createPool(brickGeo, this.ruinedStoneMat, 96, true, 'block', 'stone', 'brick', 0.32, 0.11);
    this.paperPool = this.createPool(paperGeo, this.paperMat, 90, false, 'foliage', 'none', 'paper', 0, 0);
    this.propPool = this.createPool(propGeo, this.dualWoodMat, 72, true, 'log', 'wood', 'wood', 0.25, 0.06);

    const stumpGeo = buildDetailedStumpGeo(21);
    const rootballGeo = buildRootballGeo(811);
    const decalGeo = new THREE.PlaneGeometry(1, 1, 4, 4);
    decalGeo.rotateX(-Math.PI / 2);
    // Slight concave crown hugs rolling craters and slopes cleanly without edge clipping
    const decalPos = decalGeo.attributes.position;
    for (let i = 0; i < decalPos.count; i++) {
      const dx = decalPos.getX(i);
      const dz = decalPos.getZ(i);
      const r2 = dx * dx + dz * dz;
      decalPos.setY(i, 0.025 * Math.max(0, 1 - r2 * 2.2) - 0.012 * r2);
    }
    decalGeo.computeVertexNormals();
    const microClutterGeo = buildMicroClutterQuadGeo();

    this.disposables.push(
      stoneG0, stoneG1, stoneG2, timG0, timG1, timG2, roofG0, roofG1,
      metalGeo, clothGeo, ejectaGeo, shardGeo, trunkG0, trunkG1,
      pineBoughGeo, oakBoughGeo, leafGeo, gravelGeo, splinterGeo, brickGeo,
      paperGeo, propGeo, stumpGeo, rootballGeo, decalGeo, microClutterGeo
    );

    // Stepped splintered stumps
    const stumpCap = 72;
    this.stumpMesh = new THREE.InstancedMesh(stumpGeo, this.dualWoodMat, stumpCap);
    this.stumpMesh.castShadow = true;
    this.stumpMesh.receiveShadow = true;
    this.stumpMesh.frustumCulled = false;
    this.stumpMesh.count = 0;
    this.stumpMesh.visible = false;
    for (let i = 0; i < stumpCap; i++) {
      this.stumpMesh.setMatrixAt(i, _zeroM4);
      this.stumps.push({ active: false, x: 0, y: 0, z: 0, rot: 0, sc: 1 });
    }
    this.stumpMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.stumpMesh);

    // Torn uprooted wet PEAT soil rootballs (fixed material!)
    const rootCap = 48;
    this.rootballMesh = new THREE.InstancedMesh(rootballGeo, this.wetSoilMat, rootCap);
    this.rootballMesh.castShadow = true;
    this.rootballMesh.receiveShadow = true;
    this.rootballMesh.frustumCulled = false;
    this.rootballMesh.count = 0;
    this.rootballMesh.visible = false;
    for (let i = 0; i < rootCap; i++) {
      this.rootballMesh.setMatrixAt(i, _zeroM4);
      this.rootballs.push({ active: false, x: 0, y: 0, z: 0, rot: 0, sc: 1 });
    }
    this.rootballMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.rootballMesh);

    // Slope-aligned ground contact decals with 512px normal + roughness maps
    const makeDecalMesh = (
      tex: THREE.CanvasTexture,
      cap: number,
      opacity: number,
      normalMap?: THREE.Texture,
      roughnessMap?: THREE.Texture,
      normalStrength = 1.45,
      polyFactor = -3,
      polyUnits = -4,
      renderOrder = 3
    ): THREE.InstancedMesh => {
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        normalMap: normalMap ?? null,
        normalScale: new THREE.Vector2(normalStrength, normalStrength),
        roughnessMap: roughnessMap ?? null,
        transparent: true,
        opacity,
        depthWrite: false,
        roughness: 0.94,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: polyFactor,
        polygonOffsetUnits: polyUnits,
      });
      if (deps.weatherUniforms) {
        applyWeatherSurfaceUniforms(mat, deps.weatherUniforms, { porosity: 0.9, puddleAmount: 0.04 });
      }
      this.disposables.push(mat);
      const im = new THREE.InstancedMesh(decalGeo, mat, cap);
      im.receiveShadow = true;
      im.frustumCulled = false;
      im.renderOrder = renderOrder;
      im.userData.skipAO = true;
      im.count = 0;
      im.visible = false;
      for (let i = 0; i < cap; i++) im.setMatrixAt(i, _zeroM4);
      im.instanceMatrix.needsUpdate = true;
      this.group.add(im);
      return im;
    };
    this.scorchDecalMesh = makeDecalMesh(decals.scorchAo, 96, 0.88, decals.scorchNormal, decals.scorchRough, 1.65, -3, -4, 3);
    this.rootPitDecalMesh = makeDecalMesh(decals.rootPit, 64, 0.92, decals.rootPitNormal, decals.rootPitRough, 1.85, -4, -5, 4);
    this.sawdustDecalMesh = makeDecalMesh(decals.sawdust, 80, 0.88, decals.sawdustNormal, undefined, 1.35, -2, -2, 2);

    // 1-draw-call static micro-clutter atlas stamped around craters and collapsed buildings
    const microClutterMat = new THREE.MeshStandardMaterial({
      map: microClutterTex,
      alphaTest: 0.42,
      vertexColors: true,
      roughness: 0.90,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    if (deps.weatherUniforms) {
      applyWeatherSurfaceUniforms(microClutterMat, deps.weatherUniforms, { porosity: 0.80, puddleAmount: 0.02 });
    }
    this.disposables.push(microClutterMat);
    const microCap = 480;
    this.microClutterMesh = new THREE.InstancedMesh(microClutterGeo, microClutterMat, microCap);
    this.microClutterMesh.receiveShadow = true;
    this.microClutterMesh.castShadow = false;
    this.microClutterMesh.frustumCulled = false;
    this.microClutterMesh.userData.skipAO = true;
    this.microClutterMesh.count = 0;
    this.microClutterMesh.visible = false;
    for (let i = 0; i < microCap; i++) {
      this.microClutterMesh.setMatrixAt(i, _zeroM4);
      this.microClutterMesh.setColorAt(i, _tintCol.setHex(0xffffff));
    }
    this.microClutterMesh.instanceMatrix.needsUpdate = true;
    if (this.microClutterMesh.instanceColor) this.microClutterMesh.instanceColor.needsUpdate = true;
    this.group.add(this.microClutterMesh);

    // Volumetric combustion fire volumes
    const fireCap = 200;
    const fireGeo = buildFireVolumeGeo();
    const fireData = new Float32Array(fireCap * 4);
    this.fireAttr = new THREE.InstancedBufferAttribute(fireData, 4);
    this.fireAttr.setUsage(THREE.DynamicDrawUsage);
    fireGeo.setAttribute('aFireData', this.fireAttr);
    this.fireBundle = createVolumetricFireMaterial(
      this.vfxTextures.noiseAtlas,
      this.vfxTextures.blackbodyLut
    );
    this.fireMat = this.fireBundle.material;
    this.fireMesh = new THREE.InstancedMesh(fireGeo, this.fireMat, fireCap);
    this.fireMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.fireMesh.frustumCulled = false;
    this.fireMesh.userData.skipAO = true;
    this.fireMesh.renderOrder = 14;
    this.fireMesh.layers.set(VFX_SOFT_LAYER);
    this.fireMesh.count = 0;
    this.fireMesh.visible = false;
    for (let i = 0; i < fireCap; i++) {
      this.fireMesh.setMatrixAt(i, _zeroM4);
      this.fires.push({
        active: false, x: 0, y: 0, gy: 0, z: 0, nx: 0, ny: 1, nz: 0,
        scale: 1, age: 0, maxAge: 1, phase: Math.random(), intensity: 0, prevPuff: 0,
      });
    }
    this.fireMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.fireMesh);
    this.disposables.push(fireGeo, this.fireMat);

    // Slope-aligned ember ground beds
    const bedGeo = new THREE.PlaneGeometry(2, 2);
    bedGeo.rotateX(-Math.PI / 2);
    const bedData = new Float32Array(fireCap * 4);
    this.fireBedAttr = new THREE.InstancedBufferAttribute(bedData, 4);
    this.fireBedAttr.setUsage(THREE.DynamicDrawUsage);
    bedGeo.setAttribute('aBedData', this.fireBedAttr);
    this.fireBedBundle = createEmberBedMaterial(
      this.vfxTextures.noiseAtlas,
      this.vfxTextures.blackbodyLut
    );
    this.fireBedMesh = new THREE.InstancedMesh(bedGeo, this.fireBedBundle.material, fireCap);
    this.fireBedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.fireBedMesh.frustumCulled = false;
    this.fireBedMesh.userData.skipAO = true;
    this.fireBedMesh.renderOrder = 6;
    this.fireBedMesh.count = 0;
    this.fireBedMesh.visible = false;
    for (let i = 0; i < fireCap; i++) this.fireBedMesh.setMatrixAt(i, _zeroM4);
    this.fireBedMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.fireBedMesh);
    this.disposables.push(bedGeo, this.fireBedBundle.material);

    // Pyroclastic smoke & lime-plaster collapse dust plumes
    const smokeCap = 180;
    const smokeGeo = new THREE.PlaneGeometry(1, 1);
    const smokeData = new Float32Array(smokeCap * 4);
    this.smokeAttr = new THREE.InstancedBufferAttribute(smokeData, 4);
    this.smokeAttr.setUsage(THREE.DynamicDrawUsage);
    smokeGeo.setAttribute('aSmokeData', this.smokeAttr);
    this.smokeBundle = createPyroclasticSmokeMaterial(
      this.vfxTextures.smokePuff,
      this.vfxTextures.noiseAtlas,
      false,
      this.vfxTextures.blackbodyLut
    );
    this.smokeMat = this.smokeBundle.material;
    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, this.smokeMat, smokeCap);
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.userData.skipAO = true;
    this.smokeMesh.renderOrder = 12;
    this.smokeMesh.layers.set(VFX_OVERLAY_LAYER);
    this.smokeMesh.count = 0;
    this.smokeMesh.visible = false;
    for (let i = 0; i < smokeCap; i++) {
      this.smokeMesh.setMatrixAt(i, _zeroM4);
      this.smokes.push({
        active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        size: 1, growRate: 1, age: 0, maxAge: 1, phase: Math.random(), heat: 0,
      });
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.smokeMesh);
    this.disposables.push(smokeGeo, this.smokeMat);

    // Unified GPU velocity-streaked spark & tumbling ash flake engine
    this.sparkSystem = new SparkSystem(600);
    this.sparkSystem.mesh.userData.skipAO = true;
    this.sparkSystem.mesh.layers.set(VFX_OVERLAY_LAYER);
    this.group.add(this.sparkSystem.mesh);

    for (let i = 0; i < 3; i++) {
      const pl = new THREE.PointLight(0xff5a18, 0, 22, 2.0);
      pl.castShadow = false;
      pl.position.set(0, -500, 0);
      this.group.add(pl);
      this.fireClusterLights.push(pl);
    }
  }

  private createPool(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    capacity: number,
    castShadow: boolean,
    shape: DebrisShapeKind,
    dustKind: 'stone' | 'wood' | 'metal' | 'none',
    tintKind: DebrisInstancePool['tintKind'],
    stackRadius: number,
    stackHeight: number,
    material?: DebrisMaterialKind
  ): DebrisInstancePool {
    const resolvedMat: DebrisMaterialKind | undefined =
      material ??
      (tintKind === 'brick' ? 'masonry_chunk'
        : dustKind === 'wood' ? 'wood'
        : dustKind === 'metal' ? 'metal'
        : shape === 'shard' ? 'glass'
        : shape === 'foliage' ? 'foliage'
        : undefined);
    const matSpec = resolvedMat ? DEBRIS_MATERIAL_SPECS[resolvedMat] : undefined;
    const mesh = new THREE.InstancedMesh(geo, mat, capacity);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    if (!castShadow) mesh.userData.skipAO = true;
    mesh.count = 0;
    mesh.visible = false;
    const bodies: TypedDebrisState[] = [];
    const colliders: Array<CircleCollider | null> = [];
    for (let i = 0; i < capacity; i++) {
      mesh.setMatrixAt(i, _zeroM4);
      mesh.setColorAt(i, _tintCol.setHex(0xffffff));
      colliders.push(null);
      bodies.push({
        shape,
        material: resolvedMat,
        px: 0, py: -999, pz: 0,
        vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0,
        avx: 0, avy: 0, avz: 0,
        halfHeight: 0.25,
        restitution: matSpec ? matSpec.restitution : 0.22,
        friction: matSpec ? matSpec.slideFriction : 4.8,
        drag: matSpec ? matSpec.drag : 0.2,
        flutterPhase: Math.random() * Math.PI * 2,
        settled: true,
        impactedOnce: false,
      });
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.group.add(mesh);
    const pool: DebrisInstancePool = {
      mesh, bodies, shape, material: resolvedMat, dustKind, tintKind, stackRadius, stackHeight,
      scales: new Float32Array(capacity),
      scalesX: new Float32Array(capacity),
      scalesY: new Float32Array(capacity),
      scalesZ: new Float32Array(capacity),
      ages: new Float32Array(capacity),
      maxAges: new Float32Array(capacity),
      burning: new Uint8Array(capacity),
      shattered: new Uint8Array(capacity),
      crumbleDustDone: new Uint8Array(capacity),
      burnSmokeTimer: new Float32Array(capacity),
      activeCount: 0,
      activeIndices: [],
      activeFlags: new Uint8Array(capacity),
      cursor: 0,
      capacity,
      colliders,
      colorDirty: false,
    };
    this.allPools.push(pool);
    return pool;
  }

  private stampGroundDecal(mesh: THREE.InstancedMesh, cursor: number, x: number, z: number, radius: number, rotY = Math.random() * Math.PI * 2): number {
    const cap = mesh.instanceMatrix.count;
    const idx = cursor % cap;
    const gy = this.deps.getGroundHeight(x, z);
    const step = 0.6;
    const [nx, ny, nz] = computeTerrainNormal(
      this.deps.getGroundHeight(x - step, z),
      this.deps.getGroundHeight(x + step, z),
      this.deps.getGroundHeight(x, z - step),
      this.deps.getGroundHeight(x, z + step),
      step
    );
    _pos.set(x, gy + 0.045, z);
    _slopeVec.set(nx, ny, nz);
    _quat.setFromUnitVectors(_upVec, _slopeVec);
    _eul.set(0, rotY, 0);
    _qYawScratch.setFromEuler(_eul);
    _quat.multiply(_qYawScratch);
    _scl.set(radius * 2, 1, radius * 2);
    _m4.compose(_pos, _quat, _scl);
    mesh.setMatrixAt(idx, _m4);
    if (idx + 1 > mesh.count) mesh.count = idx + 1;
    mesh.visible = true;
    mesh.instanceMatrix.needsUpdate = true;
    return (idx + 1) % cap;
  }

  private stampMicroClutterRing(cx: number, cz: number, minR: number, maxR: number, count: number, scorch01 = 0.35): void {
    // Time-slice clutter placement across frames via cached debrisHeightfield (zero synchronous spike!)
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = minR + Math.sqrt(Math.random()) * Math.max(0.25, maxR - minR);
      this._deferredMicroClutter.enqueue({
        x: cx + Math.cos(a) * rr,
        z: cz + Math.sin(a) * rr,
        scorch01,
      });
    }
  }

  private drainMicroClutterQueue(maxPerFrame = 8): void {
    const cap = this.microClutterMesh.instanceMatrix.count;
    const hf = this.debrisHeightfield;
    const nrmOut = this._debrisNormalScratch;
    let placed = 0;
    this._deferredMicroClutter.drain(maxPerFrame, (item) => {
      const idx = this.microClutterCursor;
      this.microClutterCursor = (this.microClutterCursor + 1) % cap;
      const gy = hf.sampleHeight(item.x, item.z);
      hf.sampleNormal(item.x, item.z, nrmOut);
      _pos.set(item.x, gy + 0.018, item.z);
      _slopeVec.set(nrmOut[0], nrmOut[1], nrmOut[2]);
      _quat.setFromUnitVectors(_upVec, _slopeVec);
      _eul.set(0, Math.random() * Math.PI * 2, 0);
      _qYawScratch.setFromEuler(_eul);
      _quat.multiply(_qYawScratch);
      const sc = 0.42 + Math.random() * 0.68;
      _scl.set(sc, sc * (0.65 + Math.random() * 0.45), sc);
      _m4.compose(_pos, _quat, _scl);
      this.microClutterMesh.setMatrixAt(idx, _m4);
      const shade = 0.85 - item.scorch01 * 0.48 + (Math.random() - 0.5) * 0.14;
      _tintCol.setRGB(shade, shade * 0.96, shade * 0.91);
      this.microClutterMesh.setColorAt(idx, _tintCol);
      if (idx + 1 > this.microClutterMesh.count) this.microClutterMesh.count = idx + 1;
      placed++;
    });
    if (placed > 0) {
      this.microClutterMesh.visible = true;
      this.microClutterMesh.instanceMatrix.needsUpdate = true;
      if (this.microClutterMesh.instanceColor) this.microClutterMesh.instanceColor.needsUpdate = true;
    }
  }

  public registerBuilding(spec: DestructibleBuildingInput): void {
    const resolvedArch = spec.archetype ?? inferArchetypeFromName(spec.id + ' ' + spec.label, spec.width, spec.depth, spec.wallHeight);
    this.buildings.push({
      ...spec,
      archetype: resolvedArch,
      damage: 0,
      destroyed: false,
      stripped: false,
      ruinIntegrity: 1.0,
      ruinStage: 0,
      leveled: false,
      breachAngle: Math.PI * 0.5,
      zones: createBuildingZones(resolvedArch),
      shakeTimer: 0,
      shakeAmp: 0,
      shakeDirX: 0,
      shakeDirZ: 1,
      basePos: spec.root.position.clone(),
      baseRot: spec.root.rotation.clone(),
      ruinGroup: null,
      ruinDisposables: [],
      removedObbs: [],
      removedCircles: [],
    });
  }

  private resolveRuinPlacement(b: DestructibleBuilding): void {
    if (!b.ruinGroup) return;
    const sample = computeCraterCornerHeights(
      b.x, b.z, b.width * 0.45, b.depth * 0.45, b.rotY,
      (wx, wz) => this.deps.getGroundHeight(wx, wz)
    );
    // Seat ruin midway between center and lowest corner so skirts bury rims without leaving floating sides
    const seatY = Math.min(sample.centerY, sample.avgY) - 0.14;
    b.ruinGroup.position.set(b.x, seatY, b.z);
    b.ruinGroup.rotation.set(sample.slopePitch * 0.6, b.rotY, sample.slopeRoll * 0.6);
  }

  public registerWorldGroup(
    root: THREE.Object3D,
    options?: {
      idPrefix?: string;
      archetypeHint?: BuildingRuinArchetype;
      skipObjects?: Set<THREE.Object3D>;
      clusterCellSize?: number;
      batchPerEntity?: boolean;
    }
  ): void {
    root.updateMatrixWorld(true);
    const idPrefix = options?.idPrefix ?? (root.name || 'world');
    const skip = options?.skipObjects;
    const batch = options?.batchPerEntity ?? false;
    const cellSize = options?.clusterCellSize ?? 0;

    if (cellSize > 0) {
      const buckets = new Map<string, THREE.Object3D[]>();
      const directChildren = [...root.children];
      for (const ch of directChildren) {
        if (skip?.has(ch)) continue;
        _box3.setFromObject(ch);
        if (_box3.isEmpty()) continue;
        _box3.getCenter(_boxCenter);
        _box3.getSize(_boxSize);
        if (_boxSize.x > cellSize * 2.2 || _boxSize.z > cellSize * 2.2) {
          this.registerWorldGroup(ch, {
            idPrefix: `${idPrefix}_${ch.name || 'sub'}`,
            archetypeHint: inferArchetypeFromName(ch.name || idPrefix, _boxSize.x, _boxSize.z, _boxSize.y),
            skipObjects: skip,
            clusterCellSize: cellSize,
            batchPerEntity: batch,
          });
          continue;
        }
        const gx = Math.floor(_boxCenter.x / cellSize);
        const gz = Math.floor(_boxCenter.z / cellSize);
        const key = `${gx}_${gz}`;
        let list = buckets.get(key);
        if (!list) {
          list = [];
          buckets.set(key, list);
        }
        list.push(ch);
      }

      let idx = 0;
      for (const [k, objs] of buckets.entries()) {
        const wrapper = new THREE.Group();
        wrapper.name = `${idPrefix}_cell_${k}`;
        for (const o of objs) {
          root.remove(o);
          wrapper.add(o);
        }
        root.add(wrapper);
        wrapper.updateMatrixWorld(true);
        _box3.setFromObject(wrapper);
        if (_box3.isEmpty()) continue;
        _box3.getCenter(_boxCenter);
        _box3.getSize(_boxSize);
        if (Math.max(_boxSize.x, _boxSize.y, _boxSize.z) < 0.35) continue;
        if (batch) {
          this.internalBatches.push(
            batchStaticMeshes(wrapper, { skipObjects: skip, freeSourceGeometries: false })
          );
        }
        const arch = options?.archetypeHint ?? inferArchetypeFromName(idPrefix + ' ' + wrapper.name, _boxSize.x, _boxSize.z, _boxSize.y);
        this.registerBuilding({
          id: `${idPrefix}_${k}_${idx++}`,
          label: wrapper.name,
          archetype: arch,
          x: _boxCenter.x,
          z: _boxCenter.z,
          rotY: 0,
          width: Math.max(1.2, _boxSize.x),
          depth: Math.max(1.2, _boxSize.z),
          wallHeight: Math.max(1.1, _boxSize.y),
          root: wrapper,
        });
      }
      return;
    }

    for (let i = 0; i < root.children.length; i++) {
      const ch = root.children[i];
      if (skip?.has(ch)) continue;
      if (ch.userData?.destructibleSkip === true) continue;
      _box3.setFromObject(ch);
      if (_box3.isEmpty()) continue;
      _box3.getCenter(_boxCenter);
      _box3.getSize(_boxSize);
      if (Math.max(_boxSize.x, _boxSize.y, _boxSize.z) < 0.35) continue;
      if (batch) {
        this.internalBatches.push(
          batchStaticMeshes(ch, { skipObjects: skip, freeSourceGeometries: false })
        );
      }
      const taggedArch = ch.userData?.destructibleArchetype as BuildingRuinArchetype | undefined;
      const arch = taggedArch ?? options?.archetypeHint ?? inferArchetypeFromName(ch.name || idPrefix, _boxSize.x, _boxSize.z, _boxSize.y);
      this.registerBuilding({
        id: `${idPrefix}_${ch.name || i}`,
        label: ch.name || `${idPrefix} ${i}`,
        archetype: arch,
        x: _boxCenter.x,
        z: _boxCenter.z,
        rotY: ch.rotation.y,
        width: Math.max(0.65, _boxSize.x),
        depth: Math.max(0.65, _boxSize.z),
        wallHeight: Math.max(0.65, _boxSize.y),
        root: ch,
      });
    }
  }

  public getStats(): {
    craters: number;
    treesDestroyed: number;
    buildingsDestroyed: number;
    activeFires: number;
  } {
    let activeFires = 0;
    for (let i = 0; i < this.fires.length; i++) if (this.fires[i].active) activeFires++;
    return {
      craters: getActiveCraters().length,
      treesDestroyed: this.totalTreesDestroyed,
      buildingsDestroyed: this.totalBuildingsDestroyed,
      activeFires,
    };
  }

  public getActiveFireHeat(): number {
    return this.activeFireHeat;
  }

  public hasVisibleOverlayVfx(): boolean {
    return this.fireMesh.visible || this.smokeMesh.visible || this.sparkSystem.mesh.visible;
  }

  public syncAtmosphere(fogColor: THREE.Color, fogDensity01: number, moonDir: THREE.Vector3): void {
    const expFogDensity = 0.004 + Math.max(0, Math.min(1, fogDensity01)) * 0.011;
    this.smokeBundle.uniforms.uFogColor.value.copy(fogColor);
    this.smokeBundle.uniforms.uFogDensity.value = expFogDensity;
    this.smokeBundle.uniforms.uMoonDir.value.copy(moonDir).normalize();
    this.fireBundle.uniforms.uFogColor.value.copy(fogColor);
    this.fireBundle.uniforms.uFogDensity.value = expFogDensity;
  }

  public detonate(ix: number, iz: number, tier: MeteorTierSpec): void {
    const seed = Math.random() * 1000;
    const entryAngle = Math.random() * Math.PI * 2;
    registerCrater({
      x: ix,
      z: iz,
      radius: tier.craterRadius,
      depth: tier.craterDepth,
      rimHeight: tier.rimHeight,
      createdAt: this.simTime,
      intensity: Math.min(1, 0.72 + tier.tier * 0.08),
      seed,
      entryAngle,
    });
    this.deps.syncCraters(getActiveCraters(), this.simTime);
    this.craterSyncDirty = false;
    this.craterSyncTimer = 0;
    this.debrisHeightfield.clear();

    for (const b of this.buildings) {
      if (b.destroyed && b.ruinGroup) {
        this.resolveRuinPlacement(b);
      }
    }
    for (let i = 0; i < this.fires.length; i++) {
      const f = this.fires[i];
      if (f.active) f.gy = this.deps.getGroundHeight(f.x, f.z);
    }

    const craterFloorY = this.deps.getGroundHeight(ix, iz);
    this.scorchDecalCursor = this.stampGroundDecal(this.scorchDecalMesh, this.scorchDecalCursor, ix, iz, tier.craterRadius * 1.48, entryAngle);
    this.stampMicroClutterRing(ix, iz, tier.craterRadius * 0.62, tier.craterRadius * 1.42, 14 + tier.tier * 6, 0.55);

    if (this.ashSources.length >= 6) this.ashSources.shift();
    this.ashSources.push({
      x: ix,
      y: craterFloorY + 4.5,
      z: iz,
      radius: tier.craterRadius * 1.75,
      remaining: 20 + tier.tier * 2.5,
      timer: 0.15,
    });

    if (this.deps.isWetAt?.(ix, iz)) {
      for (let s = 0; s < 3; s++) {
        this.spawnSmoke(
          ix + (Math.random() - 0.5) * tier.craterRadius * 0.9,
          craterFloorY + 0.6,
          iz + (Math.random() - 0.5) * tier.craterRadius * 0.9,
          (Math.random() - 0.5) * 0.9,
          2.2 + Math.random() * 1.2,
          (Math.random() - 0.5) * 0.9,
          2.4 + Math.random() * 1.4,
          1.6,
          4.2,
          0.02
        );
      }
      this.tryPlayAudio('steam', ix, iz, tier.tier);
    }

    const waveSpeed = 26 + tier.tier * 4.5;
    this.spawnBlastDebris(ix, craterFloorY + 0.65, iz, tier);

    // Streamed trees & understory props along expanding shockwave front (sorted closest-first so crater center NEVER gets skipped by cap!)
    const chunks = this.deps.getActiveChunks();
    const treeR = tier.blastRadius * 1.25;
    const treeRSq = treeR * treeR;
    const propR = tier.blastRadius * 1.05;
    const propRSq = propR * propR;

    const treeCandidates: Array<{
      ch: { key: string; veg: ChunkVegetationResult };
      rec: DestructibleTreeRecord;
      dSq: number;
    }> = [];
    const propCandidates: Array<{
      ch: { key: string; veg: ChunkVegetationResult };
      rec: DestructiblePropRecord;
      dSq: number;
    }> = [];

    for (let ci = 0; ci < chunks.length; ci++) {
      const ch = chunks[ci];
      const trees = ch.veg.destructibleTrees;
      for (let ti = 0; ti < trees.length; ti++) {
        const rec = trees[ti];
        if (rec.destroyed) continue;
        const dx = rec.x - ix;
        const dz = rec.z - iz;
        const dSq = dx * dx + dz * dz;
        if (dSq <= treeRSq) treeCandidates.push({ ch, rec, dSq });
      }
      const props = ch.veg.destructibleProps;
      for (let pi = 0; pi < props.length; pi++) {
        const rec = props[pi];
        if (rec.destroyed) continue;
        const dx = rec.x - ix;
        const dz = rec.z - iz;
        const dSq = dx * dx + dz * dz;
        if (dSq <= propRSq) propCandidates.push({ ch, rec, dSq });
      }
    }

    treeCandidates.sort((a, b) => a.dSq - b.dSq);
    propCandidates.sort((a, b) => a.dSq - b.dSq);

    let scheduledTrees = 0;
    for (let i = 0; i < treeCandidates.length; i++) {
      const { ch, rec, dSq } = treeCandidates[i];
      const dx = rec.x - ix;
      const dz = rec.z - iz;
      const dist = Math.sqrt(dSq);
      const distRatio = dist / tier.blastRadius;
      const isWetSoil = this.deps.isWetAt?.(rec.x, rec.z) ? 0.85 : 0.3;
      const mode = selectTreeFailureMode(distRatio, rec.kind, tier.tier, rec.kind === 'dead' ? 0.75 : isWetSoil, Math.random());
      if (mode === 'none') continue;
      if (mode !== 'scorch' && scheduledTrees >= tier.maxFallenTrees) continue;
      if (mode !== 'scorch') scheduledTrees++;

      enqueueCascadeEvent(this.cascadeQueue, {
        fireAt: this.simTime + computeWaveArrivalDelay(dist, waveSpeed, 0.04),
        distance: dist,
        kind: 'tree',
        damage: Math.max(0.1, 1 - distRatio),
        dirX: dist > 0.1 ? dx / dist : 1,
        dirZ: dist > 0.1 ? dz / dist : 0,
        tier: tier.tier,
        payload: { type: 'tree', ch, rec, mode, distRatio },
      });
    }

    const maxProps = 96 + tier.tier * 28;
    for (let i = 0; i < propCandidates.length && i < maxProps; i++) {
      const { ch, rec, dSq } = propCandidates[i];
      const dx = rec.x - ix;
      const dz = rec.z - iz;
      const dist = Math.sqrt(dSq);
      enqueueCascadeEvent(this.cascadeQueue, {
        fireAt: this.simTime + computeWaveArrivalDelay(dist, waveSpeed, 0.05),
        distance: dist,
        kind: 'prop',
        damage: Math.max(0.15, 1 - dist / propR),
        dirX: dist > 0.1 ? dx / dist : 1,
        dirZ: dist > 0.1 ? dz / dist : 0,
        tier: tier.tier,
        payload: { type: 'prop', ch, rec },
      });
    }

    // Progressive building cascade (creak/shake -> strip -> hinged collapse -> multi-hit ruin leveling!)
    const buildRadius = tier.blastRadius * 1.18;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.leveled) continue;
      const dx = b.x - ix;
      const dz = b.z - iz;
      const dist = Math.hypot(dx, dz);
      const effDist = Math.max(0, dist - Math.max(b.width, b.depth) * 0.42);
      const dmg = computeBlastDamage(effDist, buildRadius, tier.structuralDamage);
      if (dmg <= 0.06) continue;

      const arch = b.archetype ?? 'prop_stone';
      const isFragile =
        arch === 'lantern' || arch === 'tombstone' || arch === 'stall' || arch === 'tent' ||
        arch === 'wagon' || arch === 'fence' || arch === 'prop_wood' || arch === 'prop_stone';
      const collapseThresh = isFragile ? 0.38 : 0.62;

      const nx = dist > 0.1 ? dx / dist : 0;
      const nz = dist > 0.1 ? dz / dist : 1;
      const baseDelay = computeWaveArrivalDelay(effDist, waveSpeed, 0.02);
      const scorch01 = Math.max(0, Math.min(1, 1 - effDist / buildRadius));

      if (b.destroyed) {
        // Already collapsed -> continue shattering standing remnants down to 100% leveled ground mound!
        enqueueCascadeEvent(this.cascadeQueue, {
          fireAt: this.simTime + baseDelay + 0.08,
          distance: effDist, kind: 'collapse', damage: dmg, dirX: nx, dirZ: nz, tier: tier.tier,
          payload: { type: 'building', b, phase: 'collapse', scorch01 },
        });
        continue;
      }

      enqueueCascadeEvent(this.cascadeQueue, {
        fireAt: this.simTime + baseDelay,
        distance: effDist, kind: 'shake', damage: dmg, dirX: nx, dirZ: nz, tier: tier.tier,
        payload: { type: 'building', b, phase: 'shake', scorch01 },
      });
      if (b.damage + dmg >= 0.22) {
        enqueueCascadeEvent(this.cascadeQueue, {
          fireAt: this.simTime + baseDelay + 0.14 + Math.random() * 0.08,
          distance: effDist, kind: 'strip', damage: dmg, dirX: nx, dirZ: nz, tier: tier.tier,
          payload: { type: 'building', b, phase: 'strip', scorch01 },
        });
      }
      if (b.damage + dmg >= collapseThresh) {
        enqueueCascadeEvent(this.cascadeQueue, {
          fireAt: this.simTime + baseDelay + 0.34 + Math.random() * 0.14,
          distance: effDist, kind: 'collapse', damage: dmg, dirX: nx, dirZ: nz, tier: tier.tier,
          payload: { type: 'building', b, phase: 'collapse', scorch01 },
        });
      }
    }

    // Persistent crater fires
    for (let i = 0; i < tier.fireCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.pow(Math.random(), 0.72) * tier.craterRadius * 1.38;
      const fx = ix + Math.cos(a) * rr;
      const fz = iz + Math.sin(a) * rr;
      const fy = this.deps.getGroundHeight(fx, fz);
      const isCore = rr < tier.craterRadius * 0.55;
      this.spawnFire(
        fx, fy - 0.12, fz,
        (isCore ? 2.2 : 1.3) + Math.random() * (1.2 + tier.tier * 0.38),
        38 + Math.random() * 55,
        isCore ? 1.15 : 0.92
      );
    }

    // Towering pyroclastic smoke plume
    for (let i = 0; i < tier.smokeCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.random() * tier.craterRadius * 1.1;
      this.spawnSmoke(
        ix + Math.cos(a) * rr,
        craterFloorY + 1.5 + Math.random() * 5.0,
        iz + Math.sin(a) * rr,
        Math.cos(a) * (1.4 + Math.random() * 2.6),
        4.2 + Math.random() * (3.5 + tier.tier * 1.1),
        Math.sin(a) * (1.4 + Math.random() * 2.6),
        3.6 + Math.random() * (2.8 + tier.tier * 0.75),
        2.4 + Math.random() * 1.6,
        9 + Math.random() * 11,
        0.92
      );
    }

    for (let i = 0; i < tier.emberBurst; i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = 5 + Math.random() * (18 + tier.tier * 6);
      const rr = Math.random() * (tier.craterRadius * 0.65);
      this.spawnEmber(
        ix + Math.cos(a) * rr,
        craterFloorY + 0.5 + Math.random() * 2.5,
        iz + Math.sin(a) * rr,
        Math.cos(a) * speed,
        10 + Math.random() * (24 + tier.tier * 7),
        Math.sin(a) * speed,
        2.2 + Math.random() * 4.5,
        1.1 + Math.random() * 2.6
      );
    }

    this.deps.onBlastCarImpulse?.(ix, craterFloorY, iz, tier.blastRadius * 1.18, tier.tier);
  }

  private spawnPoolBody(
    pool: DebrisInstancePool,
    px: number, py: number, pz: number,
    vx: number, vy: number, vz: number,
    scale: number,
    halfHeight: number,
    restitution: number,
    maxAge: number,
    burning: boolean,
    avx = (Math.random() - 0.5) * 10,
    avy = (Math.random() - 0.5) * 10,
    avz = (Math.random() - 0.5) * 10,
    addLightCollider = false,
    scorch01 = 0.25,
    overrideHex?: number,
    initialRot?: { rx: number; ry: number; rz: number }
  ): number {
    const idx = pool.cursor;
    pool.cursor = (pool.cursor + 1) % pool.capacity;

    const prevCol = pool.colliders[idx];
    if (prevCol) {
      this.deps.collision.removeStaticCircle(prevCol);
      pool.colliders[idx] = null;
    }

    const matSpec = pool.material ? DEBRIS_MATERIAL_SPECS[pool.material] : undefined;
    const isHeavyStone =
      pool.material === 'concrete_slab' ||
      pool.material === 'ashlar_block' ||
      pool.material === 'masonry_chunk';
    const b = pool.bodies[idx];
    b.px = px; b.py = py; b.pz = pz;
    b.vx = vx; b.vy = vy; b.vz = vz;
    if (initialRot) {
      b.rx = initialRot.rx; b.ry = initialRot.ry; b.rz = initialRot.rz;
    } else if (pool.shape === 'plate' || pool.shape === 'foliage' || isHeavyStone) {
      // Heavy concrete/ashlar slabs break and drop near-flat rather than tumbling wildly like popcorn
      b.rx = (Math.random() - 0.5) * (isHeavyStone ? 0.65 : 0.55);
      b.ry = Math.random() * Math.PI * 2;
      b.rz = (Math.random() - 0.5) * (isHeavyStone ? 0.65 : 0.55);
    } else {
      b.rx = Math.random() * Math.PI * 2;
      b.ry = Math.random() * Math.PI * 2;
      b.rz = Math.random() * Math.PI * 2;
    }
    const spinMul = matSpec ? matSpec.angularVelMul : 1.0;
    b.avx = avx * spinMul; b.avy = avy * spinMul; b.avz = avz * spinMul;
    b.halfHeight = halfHeight * scale;
    b.restitution = matSpec ? Math.min(restitution, matSpec.restitution) : restitution;
    b.friction = matSpec ? Math.max(4.6, matSpec.slideFriction) : (pool.shape === 'block' ? 5.6 : pool.shape === 'foliage' ? 6.5 : 4.6);
    b.drag = matSpec ? matSpec.drag : (pool.shape === 'foliage' ? 0.85 : pool.shape === 'plate' ? 0.34 : 0.16);
    b.settled = false;
    b.impactedOnce = false;

    pool.scales[idx] = scale;
    const isExactTrunk = pool === this.trunkPools[0] || pool === this.trunkPools[1];
    if (isExactTrunk) {
      pool.scalesX[idx] = scale;
      pool.scalesY[idx] = scale;
      pool.scalesZ[idx] = scale;
    } else {
      const [sx, sy, sz] = computeAnisotropicDebrisScale(scale, pool.shape, Math.random(), Math.random(), Math.random());
      pool.scalesX[idx] = sx;
      pool.scalesY[idx] = sy;
      pool.scalesZ[idx] = sz;
    }
    pool.ages[idx] = 0;
    pool.maxAges[idx] = maxAge;
    pool.burning[idx] = burning ? 1 : 0;
    pool.shattered[idx] = 0;
    pool.crumbleDustDone[idx] = 0;
    pool.burnSmokeTimer[idx] = Math.random() * 0.3;

    if (overrideHex !== undefined) {
      _tintCol.setHex(overrideHex);
      pool.mesh.setColorAt(idx, _tintCol);
      pool.colorDirty = true;
    } else if (pool.tintKind !== 'raw') {
      const [r, g, bl] = pickDebrisColorTint(pool.tintKind, scorch01, Math.random());
      _tintCol.setRGB(r, g, bl);
      pool.mesh.setColorAt(idx, _tintCol);
      pool.colorDirty = true;
    }

    if (addLightCollider) {
      pool.colliders[idx] = { x: px, z: pz, r: 0.42 * scale, kind: 'tree' };
      (pool.colliders[idx] as unknown as { __pending?: boolean }).__pending = true;
    }

    if (!pool.activeFlags[idx]) {
      pool.activeFlags[idx] = 1;
      pool.activeIndices.push(idx);
    }
    pool.activeCount = pool.activeIndices.length;
    if (idx + 1 > pool.mesh.count) pool.mesh.count = idx + 1;
    pool.mesh.visible = true;
    return idx;
  }

  private spawnBlastDebris(ix: number, iy: number, iz: number, tier: MeteorTierSpec): void {
    const baseSpeed = 9 + tier.tier * 4.2;
    const surfaceType = this.deps.getSurfaceType?.(ix, iz) ?? 'dirt';
    const mix = classifyBlastMaterialMix(surfaceType);
    const nStone = Math.max(4, Math.floor(tier.debrisCount * (mix.rockFrac + mix.concreteFrac * 0.5) * 0.58));
    const nSlabs = Math.max(2, Math.floor(tier.debrisCount * mix.concreteFrac * 0.35));
    const nTimber = Math.floor(tier.debrisCount * mix.woodFrac * 0.58);
    const nEjecta = Math.floor(tier.debrisCount * (0.14 + mix.dirtFrac * 0.32));
    const nRoof = mix.woodFrac > 0.05 ? Math.max(2, Math.floor(tier.debrisCount * mix.woodFrac * 0.25)) : 0;
    const nGravel = Math.min(84, 34 + tier.tier * 12);

    // Heavy fractured concrete & rebar slabs: low sluggish dead-weight launch arc
    for (let i = 0; i < nSlabs; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = baseSpeed * DEBRIS_MATERIAL_SPECS.concrete_slab.launchSpeedMul * (0.45 + Math.random() * 0.65);
      const rr = Math.random() * tier.craterRadius * 0.42;
      const useRebar = i % 3 === 0;
      this.spawnPoolBody(
        useRebar ? this.rebarSlabPool : this.concreteSlabPool,
        ix + Math.cos(a) * rr, iy + 0.35 + Math.random() * 0.9, iz + Math.sin(a) * rr,
        Math.cos(a) * spd, 4.5 + Math.random() * (6.2 + tier.tier * 1.4), Math.sin(a) * spd,
        0.72 + Math.random() * (0.48 + tier.tier * 0.08),
        0.18, 0.05, 120, false,
        undefined, undefined, undefined, false, 0.58
      );
    }

    // Crisp prismatic ashlar & masonry stone chunks with heavy gravitational drop
    for (let i = 0; i < nStone; i++) {
      const a = Math.random() * Math.PI * 2;
      const vIdx = i % this.stonePools.length;
      const specMul = vIdx === 0 ? 0.46 : vIdx === 1 ? 0.54 : 0.68;
      const spd = baseSpeed * specMul * (0.40 + Math.random() * 0.85);
      const rr = Math.random() * tier.craterRadius * 0.45;
      this.spawnPoolBody(
        this.stonePools[vIdx],
        ix + Math.cos(a) * rr, iy + 0.35 + Math.random() * 1.2, iz + Math.sin(a) * rr,
        Math.cos(a) * spd, 5.2 + Math.random() * (7.8 + tier.tier * 1.9), Math.sin(a) * spd,
        vIdx === 2 ? 0.6 + Math.random() * 0.82 : 0.62 + Math.random() * (0.78 + tier.tier * 0.12),
        vIdx === 2 ? 0.12 : 0.20, vIdx === 0 ? 0.05 : 0.07, 115, Math.random() < 0.08,
        undefined, undefined, undefined, false, 0.62
      );
    }

    for (let i = 0; i < nTimber; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = baseSpeed * (0.4 + Math.random() * 0.95);
      const rr = Math.random() * tier.craterRadius * 0.5;
      const vIdx = i % this.timberPools.length;
      this.spawnPoolBody(
        this.timberPools[vIdx],
        ix + Math.cos(a) * rr, iy + 0.8 + Math.random() * 1.8, iz + Math.sin(a) * rr,
        Math.cos(a) * spd, 9 + Math.random() * (14 + tier.tier * 2.8), Math.sin(a) * spd,
        0.65 + Math.random() * 0.85, 0.10, 0.22, 105, Math.random() < 0.42,
        undefined, undefined, undefined, false, 0.62
      );
    }

    for (let i = 0; i < nEjecta; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = baseSpeed * (0.28 + Math.random() * 0.72);
      const rr = Math.random() * tier.craterRadius * 0.35;
      this.spawnPoolBody(
        this.ejectaPool,
        ix + Math.cos(a) * rr, iy + 0.5 + Math.random() * 1.2, iz + Math.sin(a) * rr,
        Math.cos(a) * spd, 9 + Math.random() * (14 + tier.tier * 3.5), Math.sin(a) * spd,
        0.5 + Math.random() * (1.0 + tier.tier * 0.2), 0.34, 0.12, 90, true
      );
    }

    for (let i = 0; i < nRoof; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = baseSpeed * (0.52 + Math.random() * 0.8);
      const vIdx = i % this.roofPools.length;
      this.spawnPoolBody(
        this.roofPools[vIdx],
        ix, iy + 1.4, iz,
        Math.cos(a) * spd, 9 + Math.random() * 14, Math.sin(a) * spd,
        0.85 + Math.random() * 0.65, 0.09, 0.16, 105, Math.random() < 0.25,
        undefined, undefined, undefined, false, 0.55
      );
    }

    // Fine micro-gravel talus spray around the crater
    for (let i = 0; i < nGravel; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = baseSpeed * (0.28 + Math.random() * 1.15);
      this.spawnPoolBody(
        this.gravelPool,
        ix + Math.cos(a) * 1.2, iy + 0.6 + Math.random() * 1.2, iz + Math.sin(a) * 1.2,
        Math.cos(a) * spd, 6 + Math.random() * 14, Math.sin(a) * spd,
        0.65 + Math.random() * 1.1, 0.06, 0.16, 110, false,
        undefined, undefined, undefined, false, 0.65
      );
    }

    // Swirling forest needle/leaf shock ring
    for (let i = 0; i < 14 + tier.tier * 4; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 4 + Math.random() * (12 + tier.tier * 3);
      const lp = i % 2 === 0 ? this.pineLeafPool : this.oakLeafPool;
      this.spawnPoolBody(
        lp,
        ix + Math.cos(a) * 1.8, iy + 1.5 + Math.random() * 2.5, iz + Math.sin(a) * 1.8,
        Math.cos(a) * spd, 6 + Math.random() * 10, Math.sin(a) * spd,
        0.9 + Math.random() * 0.9, 0.05, 0.04, 24, false,
        undefined, undefined, undefined, false, 0.5
      );
    }
  }

  private hideTreeInMeshes(veg: ChunkVegetationResult, rec: DestructibleTreeRecord): void {
    const tm = veg.treeMeshes;
    if (rec.kind === 'pine') {
      if (tm.pineTrunk) { tm.pineTrunk.setMatrixAt(rec.index, _zeroM4); tm.pineTrunk.instanceMatrix.needsUpdate = true; }
      if (tm.pineFol) { tm.pineFol.setMatrixAt(rec.index, _zeroM4); tm.pineFol.instanceMatrix.needsUpdate = true; }
      if (tm.pineImp) { tm.pineImp.setMatrixAt(rec.index, _zeroM4); tm.pineImp.instanceMatrix.needsUpdate = true; }
    } else if (rec.kind === 'oak') {
      if (tm.oakTrunk) { tm.oakTrunk.setMatrixAt(rec.index, _zeroM4); tm.oakTrunk.instanceMatrix.needsUpdate = true; }
      if (tm.oakFol) { tm.oakFol.setMatrixAt(rec.index, _zeroM4); tm.oakFol.instanceMatrix.needsUpdate = true; }
      if (tm.oakImp) { tm.oakImp.setMatrixAt(rec.index, _zeroM4); tm.oakImp.instanceMatrix.needsUpdate = true; }
    } else {
      if (tm.dead) { tm.dead.setMatrixAt(rec.index, _zeroM4); tm.dead.instanceMatrix.needsUpdate = true; }
    }
  }

  private executeTreeCascade(
    ch: { key: string; veg: ChunkVegetationResult },
    rec: DestructibleTreeRecord,
    mode: 'snap' | 'uproot' | 'scorch',
    dirX: number,
    dirZ: number,
    tier: number,
    distRatio: number
  ): void {
    if (rec.destroyed) return;
    const baseY = this.deps.getGroundHeight(rec.x, rec.z);
    const leafPool = rec.kind === 'oak' ? this.oakLeafPool : this.pineLeafPool;
    const boughPool = rec.kind === 'oak' ? this.oakBoughPool : this.pineBoughPool;
    const scorch01 = Math.max(0, Math.min(1, 1 - distRatio * 0.72));

    if (mode === 'scorch') {
      const tm = ch.veg.treeMeshes;
      if (rec.kind === 'pine' && tm.pineFol) {
        tm.pineFol.setColorAt(rec.index, _scorchCol);
        if (tm.pineFol.instanceColor) tm.pineFol.instanceColor.needsUpdate = true;
      } else if (rec.kind === 'oak' && tm.oakFol) {
        tm.oakFol.setColorAt(rec.index, _scorchCol);
        if (tm.oakFol.instanceColor) tm.oakFol.instanceColor.needsUpdate = true;
      }
      for (let k = 0; k < 6; k++) {
        this.spawnPoolBody(
          leafPool,
          rec.x + (Math.random() - 0.5) * 1.8, baseY + 3.5 + Math.random() * 3.5, rec.z + (Math.random() - 0.5) * 1.8,
          dirX * (3 + Math.random() * 5), 2 + Math.random() * 4, dirZ * (3 + Math.random() * 5),
          0.9 + Math.random() * 0.6, 0.05, 0.05, 18, false,
          undefined, undefined, undefined, false, 0.58
        );
      }
      return;
    }

    rec.destroyed = true;
    this.totalTreesDestroyed++;
    this.hideTreeInMeshes(ch.veg, rec);
    this.deps.collision.removeChunkCircle(ch.key, rec.collider);

    // Pre-snap tensile creak + wood/mud tear audio
    this.tryPlayAudio('creak', rec.x, rec.z, tier);
    if (mode === 'uproot') {
      this.tryPlayAudio('mud', rec.x, rec.z, tier);
      const rIdx = this.rootballCursor;
      this.rootballCursor = (this.rootballCursor + 1) % this.rootballs.length;
      const rb = this.rootballs[rIdx];
      rb.active = true; rb.x = rec.x; rb.y = baseY; rb.z = rec.z; rb.rot = rec.rot; rb.sc = rec.sc;
      _pos.set(rec.x + dirX * 0.32, baseY - 0.08, rec.z + dirZ * 0.32);
      _eul.set(dirZ * 0.85, rec.rot, -dirX * 0.85);
      _quat.setFromEuler(_eul);
      _scl.set(rec.sc, rec.sc, rec.sc);
      _m4.compose(_pos, _quat, _scl);
      this.rootballMesh.setMatrixAt(rIdx, _m4);
      if (rIdx + 1 > this.rootballMesh.count) this.rootballMesh.count = rIdx + 1;
      this.rootballMesh.visible = true;
      this.rootballMesh.instanceMatrix.needsUpdate = true;
      // Dark torn soil crater decal directly underneath uprooted tree!
      this.rootPitDecalCursor = this.stampGroundDecal(this.rootPitDecalMesh, this.rootPitDecalCursor, rec.x, rec.z, 1.55 * rec.sc);
    } else {
      this.tryPlayAudio('wood', rec.x, rec.z, tier);
      const sIdx = this.stumpCursor;
      this.stumpCursor = (this.stumpCursor + 1) % this.stumps.length;
      const st = this.stumps[sIdx];
      st.active = true; st.x = rec.x; st.y = baseY; st.z = rec.z; st.rot = rec.rot; st.sc = rec.sc;
      _pos.set(rec.x, baseY, rec.z);
      _eul.set(0, rec.rot, 0);
      _quat.setFromEuler(_eul);
      _scl.set(rec.sc, rec.sc, rec.sc);
      _m4.compose(_pos, _quat, _scl);
      this.stumpMesh.setMatrixAt(sIdx, _m4);
      if (sIdx + 1 > this.stumpMesh.count) this.stumpMesh.count = sIdx + 1;
      this.stumpMesh.visible = true;
      this.stumpMesh.instanceMatrix.needsUpdate = true;
      // Pale wood sawdust & splinter scatter ring around snapped stump!
      this.sawdustDecalCursor = this.stampGroundDecal(this.sawdustDecalMesh, this.sawdustDecalCursor, rec.x, rec.z, 1.38 * rec.sc);
    }

    const folMat = rec.kind === 'oak' ? this.oakFolMat : this.pineFolMat;
    const tipMesh = buildTippingTreeMesh(rec.kind, this.dualWoodMat, folMat);
    const pivotY = mode === 'snap' ? baseY + 0.85 * rec.sc : baseY;
    tipMesh.group.position.set(rec.x, pivotY, rec.z);
    tipMesh.group.scale.set(rec.sc, rec.sc, rec.sc);
    this.group.add(tipMesh.group);

    this.tippingTrees.push({
      group: tipMesh.group,
      disposables: tipMesh.disposables,
      tip: {
        angle: 0.08,
        angVel: 0.85 + tier * 0.34,
        dirX, dirZ,
        length: tipMesh.length * rec.sc,
        releaseAngle: Math.PI * 0.48,
        released: false,
      },
      x: rec.x, y: pivotY, z: rec.z,
      sc: rec.sc, rot: rec.rot, kind: rec.kind,
      uproot: mode === 'uproot', shedTimer: 0.08, scorch01,
    });

    // Razor-sharp micro wood splinters & bark burst around fracture collar (plus wet peat clods on uproot!)
    if (mode === 'uproot') {
      for (let k = 0; k < 10; k++) {
        this.spawnPoolBody(
          this.gravelPool,
          rec.x + (Math.random() - 0.5) * 1.1, baseY + 0.3 + Math.random() * 0.6, rec.z + (Math.random() - 0.5) * 1.1,
          dirX * (2 + Math.random() * 5) + (Math.random() - 0.5) * 4,
          3.0 + Math.random() * 5.0,
          dirZ * (2 + Math.random() * 5) + (Math.random() - 0.5) * 4,
          0.9 + Math.random() * 0.9, 0.06, 0.12, 95, false,
          undefined, undefined, undefined, false, 0.72
        );
      }
      this.spawnSmoke(rec.x, baseY + 0.6, rec.z, dirX * 1.1, 1.8, dirZ * 1.1, 2.2, 1.4, 3.6, 0.02);
    }
    for (let k = 0; k < 10; k++) {
      this.spawnPoolBody(
        this.splinterPool,
        rec.x + (Math.random() - 0.5) * 0.35, baseY + 0.95 + Math.random() * 0.45, rec.z + (Math.random() - 0.5) * 0.35,
        dirX * (4 + Math.random() * 9) + (Math.random() - 0.5) * 4.5,
        3.2 + Math.random() * 6.8,
        dirZ * (4 + Math.random() * 9) + (Math.random() - 0.5) * 4.5,
        0.75 + Math.random() * 0.9, 0.04, 0.16, 95, false,
        undefined, undefined, undefined, false, scorch01 * 0.45
      );
    }
    if (rec.kind !== 'dead') {
      for (let k = 0; k < 3; k++) {
        this.spawnPoolBody(
          boughPool,
          rec.x + (Math.random() - 0.5) * 1.4, baseY + 4.5 * rec.sc, rec.z + (Math.random() - 0.5) * 1.4,
          dirX * (4 + Math.random() * 6) + (Math.random() - 0.5) * 3,
          3.5 + Math.random() * 6,
          dirZ * (4 + Math.random() * 6) + (Math.random() - 0.5) * 3,
          0.95 + Math.random() * 0.55, 0.16, 0.08, 95, false,
          undefined, undefined, undefined, false, scorch01 * 0.6
        );
      }
      for (let k = 0; k < 10; k++) {
        this.spawnPoolBody(
          leafPool,
          rec.x + (Math.random() - 0.5) * 2.2, baseY + 4 + Math.random() * 3.5, rec.z + (Math.random() - 0.5) * 2.2,
          dirX * (3 + Math.random() * 8) + (Math.random() - 0.5) * 4,
          3 + Math.random() * 6,
          dirZ * (3 + Math.random() * 8) + (Math.random() - 0.5) * 4,
          0.9 + Math.random() * 0.7, 0.05, 0.04, 24, false,
          undefined, undefined, undefined, false, scorch01 * 0.65
        );
      }
    }

    // Selective ignition ONLY on close thermal core (fixes repetitive campfires on every outer tree!)
    if (distRatio < 0.56 && tier >= 2) {
      this.spawnFire(rec.x, baseY + 0.55 * rec.sc, rec.z, 1.05 + rec.sc * 0.32, 26 + Math.random() * 20, 0.82);
    } else if (distRatio < 0.85) {
      this.spawnSmoke(rec.x, baseY + 0.8, rec.z, dirX * 0.6, 1.4, dirZ * 0.6, 1.4, 0.9, 4.5, 0.25);
    }
  }

  private executePropCascade(
    ch: { key: string; veg: ChunkVegetationResult },
    rec: DestructiblePropRecord,
    dirX: number,
    dirZ: number,
    tier: number
  ): void {
    if (rec.destroyed) return;
    rec.destroyed = true;

    const um = ch.veg.understoryMeshes;
    const mesh =
      rec.kind === 'rock' ? um.rock :
      rec.kind === 'stump' ? um.stump :
      rec.kind === 'log' ? um.log :
      rec.kind === 'fern' ? um.fern :
      rec.kind === 'reed' ? um.reed : um.grass;
    if (mesh) {
      mesh.setMatrixAt(rec.index, _zeroM4);
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (rec.collider) {
      this.deps.collision.removeChunkCircle(ch.key, rec.collider);
    }

    const gy = this.deps.getGroundHeight(rec.x, rec.z);
    if (rec.kind === 'rock') {
      this.tryPlayAudio('stone', rec.x, rec.z, tier);
      for (let k = 0; k < 4; k++) {
        this.spawnPoolBody(
          this.stonePools[k % 3], rec.x, gy + 0.35, rec.z,
          dirX * (4 + Math.random() * 7) + (Math.random() - 0.5) * 4,
          4 + Math.random() * 7,
          dirZ * (4 + Math.random() * 7) + (Math.random() - 0.5) * 4,
          0.45 + rec.sc * 0.32, 0.18, 0.2, 85, false
        );
      }
      for (let k = 0; k < 8; k++) {
        this.spawnPoolBody(
          this.gravelPool, rec.x, gy + 0.25, rec.z,
          dirX * (3 + Math.random() * 6) + (Math.random() - 0.5) * 4,
          3 + Math.random() * 5,
          dirZ * (3 + Math.random() * 6) + (Math.random() - 0.5) * 4,
          0.65 + Math.random() * 0.7, 0.05, 0.16, 95, false
        );
      }
      this.spawnSmoke(rec.x, gy + 0.4, rec.z, dirX * 1.2, 1.5, dirZ * 1.2, 1.4, 1.2, 3.0, 0.12);
    } else if (rec.kind === 'stump' || rec.kind === 'log') {
      this.tryPlayAudio('wood', rec.x, rec.z, tier);
      for (let k = 0; k < 3; k++) {
        this.spawnPoolBody(
          this.timberPools[k % 3], rec.x, gy + 0.4, rec.z,
          dirX * (5 + Math.random() * 7) + (Math.random() - 0.5) * 3,
          4 + Math.random() * 6,
          dirZ * (5 + Math.random() * 7) + (Math.random() - 0.5) * 3,
          0.6 + rec.sc * 0.3, 0.1, 0.22, 85, tier >= 3 && k === 0
        );
      }
      for (let k = 0; k < 5; k++) {
        this.spawnPoolBody(
          this.splinterPool, rec.x, gy + 0.3, rec.z,
          dirX * (4 + Math.random() * 5) + (Math.random() - 0.5) * 3,
          3 + Math.random() * 4,
          dirZ * (4 + Math.random() * 5) + (Math.random() - 0.5) * 3,
          0.7 + Math.random() * 0.6, 0.04, 0.18, 90, false
        );
      }
    } else {
      for (let k = 0; k < 2; k++) {
        this.spawnPoolBody(
          Math.random() < 0.5 ? this.pineLeafPool : this.oakLeafPool,
          rec.x, gy + 0.25, rec.z,
          dirX * (4 + Math.random() * 6),
          2.5 + Math.random() * 4.5,
          dirZ * (4 + Math.random() * 6),
          0.85 + Math.random() * 0.55, 0.05, 0.04, 16, false
        );
      }
    }
  }

  private executeBuildingPhase(
    b: DestructibleBuilding,
    phase: 'shake' | 'strip' | 'collapse',
    dmg: number,
    dirX: number,
    dirZ: number,
    tier: number,
    scorch01: number,
    cleanCollision = false
  ): void {
    if (b.leveled) return;
    if (b.destroyed) {
      if (phase === 'collapse') {
        this.damageRuinStage(b, dmg, dirX, dirZ, tier, scorch01, cleanCollision);
      }
      return;
    }
    const by = this.deps.getGroundHeight(b.x, b.z);
    const arch = b.archetype ?? 'prop_stone';

    // Track directional blast damage across wall zones & roof so breaches face incoming shockwave
    const cR = Math.cos(-b.rotY);
    const sR = Math.sin(-b.rotY);
    const localImpX = (-dirX * cR - dirZ * sR) * Math.max(1, b.width * 0.5);
    const localImpZ = (dirX * sR - dirZ * cR) * Math.max(1, b.depth * 0.5);
    applyZoneBlastDamage(b.zones, localImpX, localImpZ, b.width, b.depth, dmg * 0.52);
    if (phase === 'collapse' || phase === 'strip') {
      b.breachAngle = Math.atan2(localImpZ, localImpX);
    }

    if (phase === 'shake') {
      b.damage = Math.min(1, b.damage + dmg * 0.35);
      b.shakeTimer = 0.28;
      b.shakeAmp = Math.min(0.20, 0.06 + dmg * 0.14);
      b.shakeDirX = dirX;
      b.shakeDirZ = dirZ;
      this.tryPlayAudio('creak', b.x, b.z, tier);
      // Lime-plaster fracture dust puff right off the shaking eaves
      this.spawnSmoke(b.x, by + b.wallHeight * 0.6, b.z, dirX * 1.4, 1.8, dirZ * 1.4, 2.6, 1.6, 4.8, 0.05);
      return;
    }

    if (phase === 'strip') {
      if (b.stripped) return;
      b.stripped = true;
      b.damage = Math.min(1, b.damage + dmg * 0.35);
      // Visible structural settling so damaged structures look compromised even before full collapse
      b.root.position.y = b.basePos.y - 0.1;
      // Detach real hero building semantic sub-groups (roof, impact-facing wall, accents) while foundation stays
      if (b.parts) {
        const hitZones = selectDamagedHeroZones(b.zones, localImpX, localImpZ, Math.max(dmg, b.damage));
        const isStoneStruct = arch === 'chapel' || arch === 'gate' || arch === 'tower' || arch === 'well' || arch === 'masonry';
        for (const zKey of hitZones) {
          const partObj = b.parts[zKey];
          if (!partObj || !partObj.visible) continue;
          partObj.visible = false;
          const cachedBox = b.partBoxes?.[zKey];
          if (cachedBox && !cachedBox.isEmpty()) {
            _box3.copy(cachedBox);
          } else {
            _box3.setFromObject(partObj);
          }
          if (!_box3.isEmpty()) {
            _box3.getCenter(_boxCenter);
            const pPool =
              zKey === 'roof' ? this.roofPools[0] :
              arch === 'gate' || arch === 'tower' ? this.metalPool :
              arch === 'cabin' ? this.timberPools[0] : this.concreteSlabPool;
            for (let pk = 0; pk < 6; pk++) {
              const heavy = pPool.material === 'concrete_slab' || pPool.material === 'ashlar_block';
              const pushSpd = heavy ? (2.6 + Math.random() * 4.2) : (5.5 + Math.random() * 8.5);
              this.spawnPoolBody(
                heavy && pk === 0 ? this.rebarSlabPool : pPool,
                _boxCenter.x + (Math.random() - 0.5) * 1.4,
                Math.max(by + 0.6, _boxCenter.y + (Math.random() - 0.5) * 1.0),
                _boxCenter.z + (Math.random() - 0.5) * 1.4,
                dirX * pushSpd + (Math.random() - 0.5) * (heavy ? 2.4 : 4.5),
                heavy ? (1.4 + Math.random() * 3.2) : (3.2 + Math.random() * 7.5),
                dirZ * pushSpd + (Math.random() - 0.5) * (heavy ? 2.4 : 4.5),
                0.78 + Math.random() * 0.45,
                heavy ? 0.18 : 0.16, heavy ? 0.05 : 0.16, 115,
                !cleanCollision && pPool.dustKind === 'wood' && pk < 2,
                undefined, undefined, undefined, false, cleanCollision ? 0 : scorch01
              );
            }
            // Gravity-delayed secondary drop of loose upper lintel blocks after the shockwave passes
            if (isStoneStruct && zKey !== 'roof') {
              const upperY = Math.max(by + b.wallHeight * 0.72, _box3.max.y - 0.35);
              for (let dl = 0; dl < 2; dl++) {
                this._delayedDrops.push({
                  fireAt: this.simTime + 0.22 + dl * 0.11 + Math.random() * 0.08,
                  pool: dl === 0 ? this.stonePools[1] : this.concreteSlabPool,
                  x: _boxCenter.x + (Math.random() - 0.5) * 1.6,
                  y: upperY,
                  z: _boxCenter.z + (Math.random() - 0.5) * 1.6,
                  vx: dirX * (0.8 + Math.random() * 1.4),
                  vz: dirZ * (0.8 + Math.random() * 1.4),
                  scale: 0.72 + Math.random() * 0.38,
                  halfHeight: 0.18,
                  scorch01: cleanCollision ? 0 : scorch01,
                  tier,
                });
              }
            }
          }
        }
      }
      const isGlassArch = arch === 'cabin' || arch === 'chapel' || arch === 'lantern';
      const isClothArch = arch === 'tent' || arch === 'stall';
      const isMetalArch = arch === 'gate' || arch === 'tower' || arch === 'lantern';

      if (isGlassArch) this.tryPlayAudio('glass', b.x, b.z, tier);
      if (isMetalArch) this.tryPlayAudio('metal', b.x, b.z, tier);
      else this.tryPlayAudio('wood', b.x, b.z, tier);

      const n = Math.min(30, Math.floor(12 + b.width * 1.6));
      for (let k = 0; k < n; k++) {
        // Bias breakaway debris onto the impact-facing facade (-dirX, -dirZ) & upper eaves
        const faceBias = k < n * 0.65 ? -0.42 : (Math.random() - 0.5) * 0.7;
        const px = b.x + dirX * faceBias * b.width + (-dirZ) * (Math.random() - 0.5) * b.width * 0.85;
        const py = by + 0.9 + Math.random() * b.wallHeight;
        const pz = b.z + dirZ * faceBias * b.depth + dirX * (Math.random() - 0.5) * b.depth * 0.85;
        const spd = 6.5 + Math.random() * (11.5 + tier * 2.5);
        let pool: DebrisInstancePool;
        let glassHex: number | undefined;
        if (isGlassArch && k % 3 === 0) {
          pool = this.shardPool;
          glassHex = pickGlassTintHex(arch, Math.random());
        } else if (isClothArch && k % 2 === 0) pool = this.clothPool;
        else if (isMetalArch && k % 2 === 0) pool = this.metalPool;
        else if (k % 4 === 1) pool = this.roofPools[k % this.roofPools.length];
        else if (k % 4 === 2) pool = this.gravelPool;
        else pool = this.timberPools[k % this.timberPools.length];

        this.spawnPoolBody(
          pool, px, py, pz,
          dirX * spd + (Math.random() - 0.5) * 7.5,
          3.8 + Math.random() * 10.5,
          dirZ * spd + (Math.random() - 0.5) * 7.5,
          0.75 + Math.random() * 0.65,
          pool.shape === 'shard' ? 0.06 : 0.14,
          pool.shape === 'shard' ? 0.12 : 0.18,
          95,
          !cleanCollision && pool.dustKind === 'wood' && Math.random() < 0.35,
          undefined, undefined, undefined, false, cleanCollision ? 0 : scorch01, glassHex
        );
      }
      // Falling mortar/dust curtain down the impacted facade
      this.spawnSmoke(
        b.x - dirX * b.width * 0.38, by + b.wallHeight * 0.65, b.z - dirZ * b.depth * 0.38,
        dirX * 1.6, 1.4, dirZ * 1.6, 2.8 + b.width * 0.25, 1.9, 5.2, 0.04
      );

      // Interior storytelling debris from cabins & chapel: broken chair/crate joints + fluttering scorched pages
      if (arch === 'cabin' || arch === 'chapel') {
        for (let k = 0; k < 8; k++) {
          this.spawnPoolBody(
            this.paperPool,
            b.x + (Math.random() - 0.5) * b.width * 0.7,
            by + 1.4 + Math.random() * b.wallHeight * 0.7,
            b.z + (Math.random() - 0.5) * b.depth * 0.7,
            dirX * (4 + Math.random() * 7) + (Math.random() - 0.5) * 4,
            5 + Math.random() * 7,
            dirZ * (4 + Math.random() * 7) + (Math.random() - 0.5) * 4,
            0.9 + Math.random() * 0.6, 0.03, 0.02, 34, false,
            undefined, undefined, undefined, false, scorch01
          );
        }
        for (let k = 0; k < 5; k++) {
          this.spawnPoolBody(
            this.propPool,
            b.x + (Math.random() - 0.5) * b.width * 0.6,
            by + 1.0 + Math.random() * 1.4,
            b.z + (Math.random() - 0.5) * b.depth * 0.6,
            dirX * (5 + Math.random() * 8) + (Math.random() - 0.5) * 4,
            4 + Math.random() * 7,
            dirZ * (5 + Math.random() * 8) + (Math.random() - 0.5) * 4,
            0.9 + Math.random() * 0.4, 0.14, 0.18, 110, false,
            undefined, undefined, undefined, false, scorch01
          );
        }
      }

      const fireSpots = cleanCollision ? 0 : (arch === 'lantern' ? 2 : arch === 'tombstone' ? 0 : 4);
      for (let k = 0; k < fireSpots; k++) {
        this.spawnFire(
          b.x + (Math.random() - 0.5) * b.width * 0.85,
          by + 0.35 + Math.random() * b.wallHeight * 0.8,
          b.z + (Math.random() - 0.5) * b.depth * 0.85,
          1.35 + Math.random() * 1.3, 40 + Math.random() * 38, 0.95
        );
      }
      return;
    }

    // Final architectural collapse veiled behind dense lime-plaster dust + hinged wall panels!
    b.damage = 1;
    b.destroyed = true;
    this.totalBuildingsDestroyed++;
    b.root.visible = false;
    b.root.position.copy(b.basePos);
    b.root.rotation.copy(b.baseRot);

    if (arch === 'gate' || arch === 'tower') this.tryPlayAudio('metal', b.x, b.z, tier);
    else if (arch === 'tent' || arch === 'palisade' || arch === 'wagon' || arch === 'bridge') this.tryPlayAudio('wood', b.x, b.z, tier);
    else this.tryPlayAudio('stone', b.x, b.z, tier);

    const removedO = this.deps.collision.removeStaticObbsInArea(b.x, b.z, Math.max(b.width, b.depth) * 0.65);
    b.removedObbs.push(...removedO);
    if (b.extraCircles) {
      for (const c of b.extraCircles) {
        this.deps.collision.removeStaticCircle(c);
        b.removedCircles.push(c);
      }
    }
    if (b.extraObbs) {
      for (const o of b.extraObbs) {
        this.deps.collision.removeStaticObb(o);
        b.removedObbs.push(o);
      }
    }

    // Ground AO & soot shadow decal beneath every collapsed structure (skip soot on clean holy-light collisions!)
    if (!cleanCollision) {
      this.scorchDecalCursor = this.stampGroundDecal(
        this.scorchDecalMesh, this.scorchDecalCursor, b.x, b.z,
        Math.max(b.width, b.depth) * 0.86
      );
    }
    if (arch !== 'lantern' && arch !== 'tombstone') {
      const mRad = Math.max(b.width, b.depth) * 0.82;
      this.stampMicroClutterRing(b.x, b.z, 0.3, mRad, arch === 'chapel' || arch === 'cabin' ? 18 : 8, cleanCollision ? 0.08 : scorch01);
    }

    // Spawn 2-4 staggered hinged falling wall slabs/roof sections only for genuine buildings
    const isWoodArch = arch === 'cabin' || arch === 'palisade' || arch === 'stilt' || arch === 'bridge' || arch === 'wagon' || arch === 'prop_wood';
    const isSmallProp =
      arch === 'tombstone' || arch === 'lantern' || arch === 'rock' ||
      arch === 'fence' || arch === 'pillar' || arch === 'prop_wood' || arch === 'prop_stone';
    const panelCount = isSmallProp ? 0 : arch === 'chapel' || arch === 'cabin' ? 4 : 2;
    for (let p = 0; p < panelCount; p++) {
      const ang = Math.atan2(dirZ, dirX) + (p - (panelCount - 1) * 0.5) * (panelCount >= 4 ? 1.45 : 1.15);
      const pdx = Math.cos(ang);
      const pdz = Math.sin(ang);
      const pw = Math.min(4.8, Math.max(1.8, b.width * (0.36 + (p % 2) * 0.10)));
      const ph = Math.min(4.2, Math.max(1.6, b.wallHeight * (0.62 + ((p + 1) % 2) * 0.16)));
      const wQ = Math.round(pw * 2) * 0.5;
      const hQ = Math.round(ph * 2) * 0.5;
      const cacheKey = `${wQ}_${hQ}_${isWoodArch ? 1 : 0}`;
      let pGeo = this.tippingPanelGeoCache.get(cacheKey);
      if (!pGeo) {
        pGeo = buildTippingWallPanelGeo(wQ, hQ, isWoodArch ? 0.24 : 0.44, Math.floor(wQ * 17 + hQ * 31), isWoodArch);
        this.tippingPanelGeoCache.set(cacheKey, pGeo);
      }
      const pMesh = new THREE.Mesh(pGeo, isWoodArch ? this.dualWoodMat : this.ruinedStoneMat);
      pMesh.castShadow = true;
      pMesh.receiveShadow = true;
      const sx = b.x + pdx * b.width * 0.36;
      const sz = b.z + pdz * b.depth * 0.36;
      pMesh.position.set(sx, by, sz);
      this.group.add(pMesh);
      this.tippingPanels.push({
        mesh: pMesh,
        geo: pGeo,
        tip: {
          angle: 0.08 + p * 0.045,
          angVel: 0.72 + Math.random() * 0.45 + (p === 0 ? 0.65 : 0),
          dirX: pdx, dirZ: pdz,
          length: ph * 0.6,
          releaseAngle: Math.PI * 0.49,
          released: false,
        },
        x: sx, y: by, z: sz,
        width: pw, height: ph, isWood: isWoodArch, scorch01, tier,
      });
    }

    // Build initial low breached ruin shell (collapseLevel: 0) or direct rubble for overkill hits
    const initialIntegrity = Math.max(0, Math.min(1, 1.0 - Math.max(0, dmg - 0.9) * 0.32));
    b.ruinIntegrity = initialIntegrity;
    b.ruinStage = computeRuinStageFromIntegrity(initialIntegrity);
    b.leveled = b.ruinStage === 2;
    const shell = buildArchetypeRuinShell(
      arch, b.width, b.depth, b.wallHeight,
      Math.abs(Math.floor(b.x * 13 + b.z * 7)),
      this.ruinedStoneMat, this.dualWoodMat, this.shearedMetalMat, this.clothMat, this.emberBedMat,
      { collapseLevel: b.ruinStage, breachAngle: b.breachAngle }
    );
    this.group.add(shell.group);
    b.ruinGroup = shell.group;
    b.ruinDisposables = shell.disposables;
    this.resolveRuinPlacement(b);
    this.deps.onBuildingDestroyed?.(b.id);

    // Schedule secondary post-collapse micro-avalanche trickle (5–8 seconds!)
    if (arch !== 'lantern' && arch !== 'tent') {
      this.avalanches.push({
        x: b.x, y: by + b.wallHeight * 0.55, z: b.z,
        width: b.width, depth: b.depth,
        timer: 0.28,
        remaining: 5.5 + Math.random() * 2.5,
        isWood: isWoodArch, scorch01, tier,
      });
    }

    // Dense collapse burst across macro, meso & micro pools
    const burst = Math.min(38, Math.floor(14 + Math.max(b.width, b.depth) * 1.9));
    for (let k = 0; k < burst; k++) {
      const px = b.x + (Math.random() - 0.5) * b.width;
      const py = by + 0.6 + Math.random() * b.wallHeight;
      const pz = b.z + (Math.random() - 0.5) * b.depth;
      const spd = 6 + Math.random() * (13 + tier * 2.8);
      let pool: DebrisInstancePool;
      let glassHex: number | undefined;
      if (arch === 'gate' || arch === 'tower') {
        pool = k % 2 === 0 ? this.metalPool : this.stonePools[k % 3];
      } else if (arch === 'tent' || arch === 'stall') {
        pool = k % 2 === 0 ? this.clothPool : this.timberPools[k % 3];
      } else if (arch === 'palisade' || arch === 'wagon' || arch === 'bridge' || arch === 'stilt') {
        pool = k % 4 === 0 ? this.splinterPool : this.timberPools[k % 3];
      } else if (arch === 'tombstone' || arch === 'well' || arch === 'rock') {
        pool = k % 3 === 0 ? this.gravelPool : this.stonePools[k % 3];
      } else if (arch === 'lantern') {
        pool = k % 2 === 0 ? this.shardPool : this.metalPool;
        if (pool === this.shardPool) glassHex = pickGlassTintHex('lantern', Math.random());
      } else {
        const mod = k % 6;
        pool =
          mod === 0 ? this.stonePools[k % 3] :
          mod === 1 ? this.timberPools[k % 3] :
          mod === 2 ? this.brickClusterPool :
          mod === 3 ? this.roofPools[k % this.roofPools.length] :
          mod === 4 ? this.shardPool :
          this.splinterPool;
        if (pool === this.shardPool) glassHex = pickGlassTintHex(arch, Math.random());
      }
      this.spawnPoolBody(
        pool, px, py, pz,
        dirX * spd + (Math.random() - 0.5) * 9,
        4 + Math.random() * 12,
        dirZ * spd + (Math.random() - 0.5) * 9,
        pool.shape === 'shard' ? 0.85 + Math.random() * 0.75 : 0.7 + Math.random() * 0.85,
        pool.shape === 'shard' ? 0.06 : 0.16, 0.18, 110,
        !cleanCollision && pool.dustKind === 'wood' && Math.random() < 0.45,
        undefined, undefined, undefined, false, cleanCollision ? 0 : scorch01, glassHex
      );
    }

    // Thick low-heat lime-plaster/mortar dust cloud veiling the exact fracture moment!
    const dustCount = arch === 'tombstone' || arch === 'lantern' ? 4 : 11;
    for (let s = 0; s < dustCount; s++) {
      this.spawnSmoke(
        b.x + (Math.random() - 0.5) * b.width * 1.1,
        by + 1.0 + Math.random() * 2.4,
        b.z + (Math.random() - 0.5) * b.depth * 1.1,
        (Math.random() - 0.5) * 3.8,
        2.6 + Math.random() * 3.6,
        (Math.random() - 0.5) * 3.8,
        4.2 + Math.random() * 3.2,
        2.3 + Math.random() * 1.6,
        10 + Math.random() * 10,
        arch === 'lantern' ? 0.85 : 0.08
      );
    }

    // Micro gravel & splinter mound scattered right around ruin footprint
    const microN = arch === 'tombstone' || arch === 'lantern' ? 8 : 26;
    for (let m = 0; m < microN; m++) {
      const mp = isWoodArch ? this.splinterPool : this.gravelPool;
      this.spawnPoolBody(
        mp,
        b.x + (Math.random() - 0.5) * b.width * 1.15,
        by + 0.5 + Math.random() * 1.4,
        b.z + (Math.random() - 0.5) * b.depth * 1.15,
        dirX * (2 + Math.random() * 6) + (Math.random() - 0.5) * 5,
        2 + Math.random() * 6,
        dirZ * (2 + Math.random() * 6) + (Math.random() - 0.5) * 5,
        0.7 + Math.random() * 1.0, 0.05, 0.14, 120, false,
        undefined, undefined, undefined, false, scorch01
      );
    }
  }

  private tryPlayAudio(kind: DestructionAudioKind, x: number, z: number, tier: number): void {
    if (!this.deps.onDestructionAudio) return;
    const cool = this.audioCooldowns.get(kind) ?? 0;
    if (cool > this.simTime) return;
    const cd =
      kind === 'pebble' ? 0.14 :
      kind === 'creak' ? 0.18 :
      kind === 'steam' ? 0.22 :
      kind === 'glass' ? 0.09 : 0.075;
    this.audioCooldowns.set(kind, this.simTime + cd);
    const listener = this.deps.getListenerPos?.() ?? { x: 0, z: 0 };
    const dist = Math.hypot(x - listener.x, z - listener.z);
    this.deps.onDestructionAudio(kind, dist, tier);
  }

  public spawnFire(x: number, y: number, z: number, scale: number, maxAge: number, intensity = 1.0): void {
    const idx = this.fireCursor;
    this.fireCursor = (this.fireCursor + 1) % this.fires.length;
    const step = 0.55;
    const [nx, ny, nz] = computeTerrainNormal(
      this.deps.getGroundHeight(x - step, z),
      this.deps.getGroundHeight(x + step, z),
      this.deps.getGroundHeight(x, z - step),
      this.deps.getGroundHeight(x, z + step),
      step
    );
    const gy = this.deps.getGroundHeight(x, z);
    const f = this.fires[idx];
    f.active = true; f.x = x; f.y = y; f.gy = gy; f.z = z;
    f.nx = nx; f.ny = ny; f.nz = nz;
    f.scale = scale; f.age = 0; f.maxAge = maxAge; f.intensity = intensity; f.prevPuff = 0;
  }

  public spawnSmoke(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    size: number, growRate: number, maxAge: number, heat = 0.8
  ): void {
    const idx = this.smokeCursor;
    this.smokeCursor = (this.smokeCursor + 1) % this.smokes.length;
    const s = this.smokes[idx];
    s.active = true; s.x = x; s.y = y; s.z = z;
    s.vx = vx; s.vy = vy; s.vz = vz;
    s.size = size; s.growRate = growRate; s.age = 0; s.maxAge = maxAge; s.heat = heat;
  }

  public spawnEmber(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    maxAge: number, size: number
  ): void {
    const r = Math.random();
    const kind = r < 0.22 ? SparkKind.AshFlake : r < 0.44 ? SparkKind.Cinder : SparkKind.Needle;
    const scaledSize =
      kind === SparkKind.AshFlake ? Math.max(0.085, size * 0.08) :
      kind === SparkKind.Cinder ? Math.max(0.055, size * 0.048) :
      Math.max(0.042, size * 0.036);
    this.sparkSystem.spawn(kind, x, y, z, vx, vy, vz, maxAge * (kind === SparkKind.Needle ? 0.58 : 1.0), scaledSize);
  }

  public emitSpark(
    kind: SparkKind,
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    maxAge: number, size: number,
    initialKelvin?: number
  ): void {
    this.sparkSystem.spawn(kind, x, y, z, vx, vy, vz, maxAge, size, initialKelvin);
  }

  public update(dt: number, windX: number, windZ: number, focusX = 0, focusZ = 0, hasFocus = false): void {
    this.simTime += dt;
    this.tickPhase = (this.tickPhase + 1) & 1;
    this.lastFocusX = focusX;
    this.lastFocusZ = focusZ;
    this.hasLastFocus = hasFocus;

    this.fireBundle.uniforms.uTime.value = this.simTime;
    this.fireBundle.uniforms.uWindXZ.value.set(windX, windZ);
    this.fireBedBundle.uniforms.uTime.value = this.simTime;
    this.fireBedBundle.uniforms.uWindXZ.value.set(windX, windZ);
    this.smokeBundle.uniforms.uTime.value = this.simTime;
    this.ejectaRockBundle.update(this.simTime);
    this.emberBedBundle.update(this.simTime);

    // 1. Drain chronological shockwave cascade queue
    let processedThisFrame = 0;
    while (this.cascadeQueue.length > 0 && this.cascadeQueue[0].fireAt <= this.simTime && processedThisFrame < 36) {
      const ev = this.cascadeQueue.shift()!;
      processedThisFrame++;
      const p = ev.payload;
      if (p.type === 'tree') {
        this.executeTreeCascade(p.ch, p.rec, p.mode, ev.dirX, ev.dirZ, ev.tier, p.distRatio);
      } else if (p.type === 'prop') {
        this.executePropCascade(p.ch, p.rec, ev.dirX, ev.dirZ, ev.tier);
      } else {
        this.executeBuildingPhase(p.b, p.phase, ev.damage, ev.dirX, ev.dirZ, ev.tier, p.scorch01);
      }
    }

    // 2. Active building shake vibration (horizontal XZ tremor only — never rotate origin-at-0 cluster wrappers!)
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.destroyed || b.shakeTimer <= 0) continue;
      b.shakeTimer -= dt;
      const sinkY = b.stripped ? 0.1 : 0;
      if (b.shakeTimer <= 0) {
        b.root.position.set(b.basePos.x, b.basePos.y - sinkY, b.basePos.z);
        b.root.rotation.copy(b.baseRot);
      } else {
        const w = Math.sin(this.simTime * 52) * b.shakeAmp * (b.shakeTimer / 0.28);
        b.root.position.set(b.basePos.x + b.shakeDirX * w, b.basePos.y - sinkY, b.basePos.z + b.shakeDirZ * w);
      }
    }

    // 3. Hinged falling trees with zero-pop continuous release into matching trunk pool!
    for (let i = this.tippingTrees.length - 1; i >= 0; i--) {
      const tt = this.tippingTrees[i];
      const released = stepTippingBody(tt.tip, dt);
      const axisAngle = tt.tip.angle;
      tt.group.position.set(tt.x, tt.y, tt.z);
      _slopeVec.set(tt.tip.dirZ, 0, -tt.tip.dirX).normalize();
      _quat.setFromAxisAngle(_slopeVec, axisAngle);
      tt.group.quaternion.copy(_quat);

      tt.shedTimer -= dt;
      if (tt.shedTimer <= 0 && tt.kind !== 'dead') {
        tt.shedTimer = 0.13;
        const leafPool = tt.kind === 'oak' ? this.oakLeafPool : this.pineLeafPool;
        const tipX = tt.x + tt.tip.dirX * Math.sin(axisAngle) * 4.5 * tt.sc;
        const tipY = tt.y + Math.cos(axisAngle) * 4.5 * tt.sc;
        const tipZ = tt.z + tt.tip.dirZ * Math.sin(axisAngle) * 4.5 * tt.sc;
        this.spawnPoolBody(
          leafPool, tipX, tipY, tipZ,
          windX * 0.4 + (Math.random() - 0.5) * 2.5,
          1.5 + Math.random() * 2.5,
          windZ * 0.4 + (Math.random() - 0.5) * 2.5,
          0.95 + Math.random() * 0.65, 0.05, 0.04, 22, false,
          undefined, undefined, undefined, false, tt.scorch01 * 0.5
        );
      }

      if (released) {
        const halfLen = (tt.kind === 'oak' ? 5.8 : 7.6) * 0.5 * tt.sc;
        const pose = computeContinuousTrunkReleasePose(tt.x, tt.y, tt.z, tt.tip.dirX, tt.tip.dirZ, tt.tip.angle, halfLen);
        const gy = this.deps.getGroundHeight(pose.px, pose.pz);
        const tPool = this.trunkPools[tt.kind === 'oak' ? 1 : 0];
        this.spawnPoolBody(
          tPool,
          pose.px, Math.max(gy + 0.3, pose.py), pose.pz,
          tt.tip.dirX * 1.4, -0.6, tt.tip.dirZ * 1.4,
          tt.sc, 0.25, 0.14, 180, false,
          0, 0, 0, true, tt.scorch01 * 0.55, undefined,
          { rx: 0, ry: pose.yaw, rz: 0 }
        );
        // Full-length multi-ton canopy & trunk ground slam wave (base -> mid -> crown)
        this.scorchDecalCursor = this.stampGroundDecal(this.scorchDecalMesh, this.scorchDecalCursor, pose.px, pose.pz, 2.0 * tt.sc, pose.yaw);
        this.tryPlayAudio('wood', pose.px, pose.pz, 2);
        const sideX = -tt.tip.dirZ;
        const sideZ = tt.tip.dirX;
        for (const along of [-0.65, 0.0, 0.65]) {
          const wx = pose.px + tt.tip.dirX * halfLen * along;
          const wz = pose.pz + tt.tip.dirZ * halfLen * along;
          const wgy = this.deps.getGroundHeight(wx, wz);
          this.spawnSmoke(wx, wgy + 0.32, wz, tt.tip.dirX * 1.1 + (Math.random() - 0.5) * 1.6, 1.45, tt.tip.dirZ * 1.1 + (Math.random() - 0.5) * 1.6, 2.1 + Math.abs(along) * 0.5, 1.6, 4.0, 0.04);
        }
        if (tt.kind !== 'dead') {
          const boughPool = tt.kind === 'oak' ? this.oakBoughPool : this.pineBoughPool;
          const leafPool = tt.kind === 'oak' ? this.oakLeafPool : this.pineLeafPool;
          const crownX = pose.px + tt.tip.dirX * halfLen * 0.55;
          const crownZ = pose.pz + tt.tip.dirZ * halfLen * 0.55;
          const cgy = this.deps.getGroundHeight(crownX, crownZ);
          for (let bIdx = 0; bIdx < 3; bIdx++) {
            const side = bIdx === 1 ? -1 : 1;
            this.spawnPoolBody(
              boughPool,
              crownX + sideX * side * 0.7, cgy + 0.65, crownZ + sideZ * side * 0.7,
              sideX * side * (2.5 + Math.random() * 3.5) + tt.tip.dirX * 1.6,
              2.6 + Math.random() * 3.2,
              sideZ * side * (2.5 + Math.random() * 3.5) + tt.tip.dirZ * 1.6,
              0.85 + Math.random() * 0.45, 0.14, 0.06, 95, false,
              undefined, undefined, undefined, false, tt.scorch01 * 0.55
            );
          }
          for (let lIdx = 0; lIdx < 14; lIdx++) {
            this.spawnPoolBody(
              leafPool,
              crownX + (Math.random() - 0.5) * 3.0, cgy + 0.5 + Math.random() * 0.8, crownZ + (Math.random() - 0.5) * 3.0,
              (Math.random() - 0.5) * 5.5, 2.2 + Math.random() * 4.2, (Math.random() - 0.5) * 5.5,
              0.85 + Math.random() * 0.75, 0.05, 0.04, 24, false,
              undefined, undefined, undefined, false, tt.scorch01 * 0.55
            );
          }
        }
        for (let s = 0; s < 10; s++) {
          const al = (Math.random() - 0.5) * 1.4;
          const sx = pose.px + tt.tip.dirX * halfLen * al;
          const sz = pose.pz + tt.tip.dirZ * halfLen * al;
          this.spawnPoolBody(
            this.splinterPool, sx, this.deps.getGroundHeight(sx, sz) + 0.35, sz,
            (Math.random() - 0.5) * 5.2, 2.2 + Math.random() * 3.8, (Math.random() - 0.5) * 5.2,
            0.75 + Math.random() * 0.7, 0.04, 0.16, 95, false,
            undefined, undefined, undefined, false, tt.scorch01 * 0.4
          );
        }
        for (let g = 0; g < 4; g++) {
          this.spawnPoolBody(
            this.gravelPool, pose.px + (Math.random() - 0.5) * 2.4, gy + 0.25, pose.pz + (Math.random() - 0.5) * 2.4,
            (Math.random() - 0.5) * 3.8, 1.8 + Math.random() * 3.2, (Math.random() - 0.5) * 3.8,
            0.85 + Math.random() * 0.75, 0.05, 0.12, 95, false,
            undefined, undefined, undefined, false, 0.65
          );
        }
        this.group.remove(tt.group);
        for (const g of tt.disposables) g.dispose();
        this.tippingTrees.splice(i, 1);
      }
    }

    // 4. Hinged falling architectural wall slabs & roof panels breaking into a wide rubble carpet!
    for (let i = this.tippingPanels.length - 1; i >= 0; i--) {
      const tp = this.tippingPanels[i];
      const released = stepTippingBody(tp.tip, dt, 16.5);
      tp.mesh.position.set(tp.x, tp.y, tp.z);
      _slopeVec.set(tp.tip.dirZ, 0, -tp.tip.dirX).normalize();
      _quat.setFromAxisAngle(_slopeVec, tp.tip.angle);
      tp.mesh.quaternion.copy(_quat);

      if (released) {
        const ix = tp.x + tp.tip.dirX * tp.height * 0.58;
        const iz = tp.z + tp.tip.dirZ * tp.height * 0.58;
        const sideX = -tp.tip.dirZ;
        const sideZ = tp.tip.dirX;
        const gy = this.deps.getGroundHeight(ix, iz);
        this.tryPlayAudio(tp.isWood ? 'wood' : 'stone', ix, iz, tp.tier);
        // Two wide low-hugging billowing plaster/mortar dust surges along the fallen wall width
        for (const sOff of [-0.32, 0.32]) {
          this.spawnSmoke(
            ix + sideX * tp.width * sOff, gy + 0.42, iz + sideZ * tp.width * sOff,
            tp.tip.dirX * 1.9 + sideX * sOff * 2.2, 2.2, tp.tip.dirZ * 1.9 + sideZ * sOff * 2.2,
            3.6, 2.3, 6.4, 0.04
          );
        }
        // Hierarchical fracture: heavy falling concrete/masonry panel splits into 2-4 sub-slabs + rubble + lime dust
        if (!tp.isWood) {
          const subCount = computeSubSlabBreakCount(tp.width, tp.height, Math.max(3.5, tp.tip.angVel * tp.height * 0.65));
          for (let s = 0; s < subCount; s++) {
            const lat = subCount > 1 ? ((s / (subCount - 1)) - 0.5) * tp.width * 0.78 : 0;
            const sx = ix + sideX * lat + tp.tip.dirX * (Math.random() - 0.35) * tp.height * 0.32;
            const sz = iz + sideZ * lat + tp.tip.dirZ * (Math.random() - 0.35) * tp.height * 0.32;
            const slabPool = s === 0 ? this.rebarSlabPool : this.concreteSlabPool;
            this.spawnPoolBody(
              slabPool, sx, this.deps.getGroundHeight(sx, sz) + 0.26, sz,
              tp.tip.dirX * (0.9 + Math.random() * 1.8) + sideX * (Math.random() - 0.5) * 1.3,
              0.8 + Math.random() * 1.8,
              tp.tip.dirZ * (0.9 + Math.random() * 1.8) + sideZ * (Math.random() - 0.5) * 1.3,
              0.88 + Math.random() * 0.42, 0.18, 0.05, 125, false,
              undefined, undefined, undefined, false, tp.scorch01
            );
          }
        }
        for (let k = 0; k < (tp.isWood ? 9 : 6); k++) {
          const lateral = (k / (tp.isWood ? 8 : 5) - 0.5) * tp.width * 0.92;
          const depthOff = (Math.random() - 0.4) * tp.height * 0.65;
          const rx = ix + sideX * lateral + tp.tip.dirX * depthOff;
          const rz = iz + sideZ * lateral + tp.tip.dirZ * depthOff;
          const targetPool = tp.isWood
            ? this.timberPools[k % 3]
            : (k % 3 === 0 ? this.stonePools[1] : this.brickClusterPool);
          this.spawnPoolBody(
            targetPool, rx, this.deps.getGroundHeight(rx, rz) + 0.34, rz,
            tp.tip.dirX * (1.6 + Math.random() * 3.4) + sideX * (Math.random() - 0.5) * 2.2,
            1.2 + Math.random() * 3.0,
            tp.tip.dirZ * (1.6 + Math.random() * 3.4) + sideZ * (Math.random() - 0.5) * 2.2,
            0.68 + Math.random() * 0.52, 0.14, tp.isWood ? 0.16 : 0.06, 115, false,
            undefined, undefined, undefined, false, tp.scorch01
          );
        }
        for (let g = 0; g < 16; g++) {
          const lateral = (Math.random() - 0.5) * tp.width * 1.1;
          const gx = ix + sideX * lateral + tp.tip.dirX * (Math.random() - 0.4) * tp.height * 0.6;
          const gz = iz + sideZ * lateral + tp.tip.dirZ * (Math.random() - 0.4) * tp.height * 0.6;
          this.spawnPoolBody(
            tp.isWood ? this.splinterPool : this.gravelPool,
            gx, this.deps.getGroundHeight(gx, gz) + 0.25, gz,
            (Math.random() - 0.5) * 5.2, 1.2 + Math.random() * 3.6, (Math.random() - 0.5) * 5.2,
            0.7 + Math.random() * 0.95, 0.05, 0.10, 115, false,
            undefined, undefined, undefined, false, tp.scorch01
          );
        }
        this.group.remove(tp.mesh);
        // Cached shared geometry — disposed in dispose(), never freed mid-frame!
        this.tippingPanels.splice(i, 1);
      }
    }

    // 5. Post-collapse secondary micro-avalanches (5–8s gravel/dust trickle off ruined rims)
    for (let i = this.avalanches.length - 1; i >= 0; i--) {
      const av = this.avalanches[i];
      av.remaining -= dt;
      av.timer -= dt;
      if (av.remaining <= 0) {
        this.avalanches.splice(i, 1);
        continue;
      }
      if (av.timer <= 0) {
        av.timer = 0.28 + Math.random() * 0.38;
        const ax = av.x + (Math.random() - 0.5) * av.width * 0.9;
        const az = av.z + (Math.random() - 0.5) * av.depth * 0.9;
        const gy = this.deps.getGroundHeight(ax, az);
        this.spawnPoolBody(
          av.isWood ? this.splinterPool : this.gravelPool,
          ax, Math.max(gy + 0.8, av.y), az,
          (Math.random() - 0.5) * 1.4, -0.5, (Math.random() - 0.5) * 1.4,
          0.55 + Math.random() * 0.65, 0.05, 0.12, 90, false,
          undefined, undefined, undefined, false, av.scorch01
        );
        if (Math.random() < 0.45) {
          this.spawnSmoke(ax, Math.max(gy + 0.6, av.y * 0.7), az, windX * 0.15, 0.85, windZ * 0.15, 1.35, 0.9, 3.2, 0.02);
        }
        this.sparkSystem.spawnAvalancheMotes(ax, Math.max(gy + 0.5, av.y * 0.72), az, av.width * 0.55, av.depth * 0.55, av.isWood, 4);
        this.tryPlayAudio('pebble', ax, az, av.tier);
      }
    }

    // Lingering local cold ash drift exclusive to recent blast sites
    for (let i = this.ashSources.length - 1; i >= 0; i--) {
      const as = this.ashSources[i];
      as.remaining -= dt;
      if (as.remaining <= 0) {
        this.ashSources.splice(i, 1);
        continue;
      }
      as.timer -= dt;
      if (as.timer <= 0) {
        as.timer = 0.24 + Math.random() * 0.26;
        const nearOk = !hasFocus || (as.x - focusX) * (as.x - focusX) + (as.z - focusZ) * (as.z - focusZ) < 68 * 68;
        if (nearOk) {
          const ang = Math.random() * Math.PI * 2;
          const rr = Math.sqrt(Math.random()) * as.radius;
          this.sparkSystem.spawnAshDrift(
            as.x + Math.cos(ang) * rr,
            as.y + Math.random() * 3.8,
            as.z + Math.sin(ang) * rr,
            windX, windZ
          );
        }
      }
    }

    // Periodic rain/wetness steam wisps rising off cooling hot craters
    this.craterSteamTimer += dt;
    if (this.craterSteamTimer >= 0.55) {
      this.craterSteamTimer = 0;
      const craters = getActiveCraters();
      for (let i = 0; i < craters.length; i++) {
        const cr = craters[i];
        const isWet = this.deps.isWetAt?.(cr.x, cr.z) ?? false;
        if (!isWet) continue;
        const st = computeCraterThermalState(this.simTime - cr.createdAt, cr.intensity, cr.seed, true);
        if (!st.steamReady || Math.random() > 0.45) continue;
        const a = Math.random() * Math.PI * 2;
        const rr = Math.sqrt(Math.random()) * cr.radius * 0.65;
        const sx = cr.x + Math.cos(a) * rr;
        const sz = cr.z + Math.sin(a) * rr;
        const sy = this.deps.getGroundHeight(sx, sz) + 0.35;
        this.spawnSmoke(sx, sy, sz, windX * 0.14, 1.45 + Math.random() * 0.85, windZ * 0.14, 1.55, 1.25, 3.6, 0.02);
      }
    }

    // Gravity-delayed secondary drops from fractured upper stone/concrete lintels
    for (let i = this._delayedDrops.length - 1; i >= 0; i--) {
      const dd = this._delayedDrops[i];
      if (this.simTime >= dd.fireAt) {
        this.spawnPoolBody(
          dd.pool, dd.x, dd.y, dd.z,
          dd.vx, -0.6, dd.vz,
          dd.scale, dd.halfHeight, 0.05, 115, false,
          undefined, undefined, undefined, false, dd.scorch01
        );
        this.tryPlayAudio('stone', dd.x, dd.z, dd.tier);
        this._delayedDrops.splice(i, 1);
      }
    }

    // Dirty-flagged crater sync: only fast-ticks (0.15s) while a fresh cooling crater (<12s) exists
    this.craterSyncTimer += dt;
    const activeCraters = getActiveCraters();
    if (activeCraters.length > 0) {
      let hasHotCrater = false;
      for (let i = 0; i < activeCraters.length; i++) {
        if (this.simTime - activeCraters[i].createdAt < 12.0) {
          hasHotCrater = true;
          break;
        }
      }
      const syncInterval = hasHotCrater ? 0.15 : 0.85;
      if (this.craterSyncDirty || this.craterSyncTimer >= syncInterval) {
        this.craterSyncDirty = false;
        this.craterSyncTimer = 0;
        this.deps.syncCraters(activeCraters, this.simTime);
      }
    }

    // 6. Step ALL multi-scale debris rigid-body pools (with pile stacking & steam sizzle!)
    for (let i = 0; i < this.allPools.length; i++) {
      this.updatePool(this.allPools[i], dt, windX, windZ);
    }

    // 7. Volumetric fires & cluster lighting
    const fireData = this.fireAttr.array as Float32Array;
    const bedData = this.fireBedAttr.array as Float32Array;
    const plumes = this.thermalPlumes;
    plumes.length = 0;
    let fireDirty = false;
    let maxFireDirtyIdx = -1;
    let maxFireActiveIdx = -1;
    let activeFires = 0;
    let bestD0 = Infinity, bestI0 = -1, bestP0 = 0;
    let bestD1 = Infinity, bestI1 = -1, bestP1 = 0;
    let bestD2 = Infinity, bestI2 = -1, bestP2 = 0;

    for (let i = 0; i < this.fires.length; i++) {
      const f = this.fires[i];
      if (!f.active) continue;
      fireDirty = true;
      if (i > maxFireDirtyIdx) maxFireDirtyIdx = i;
      f.age += dt;
      if (f.age >= f.maxAge) {
        f.active = false;
        this.fireMesh.setMatrixAt(i, _zeroM4);
        this.fireBedMesh.setMatrixAt(i, _zeroM4);
        fireData[i * 4 + 2] = 0;
        bedData[i * 4 + 2] = 0;
        continue;
      }
      if (i > maxFireActiveIdx) maxFireActiveIdx = i;
      activeFires++;
      const life01 = f.age / f.maxAge;
      const puff = cetegenPuffPulse(this.simTime, Math.max(0.55, f.scale * 1.05), f.phase);
      const lifeShrink = 1.0 - Math.max(0, life01 - 0.68) * 1.35;
      const sc = f.scale * (0.90 + puff * 0.14) * lifeShrink;

      _pos.set(f.x, f.y - 0.24 * Math.min(1.4, sc), f.z);
      _slopeVec.set(f.nx * 0.38, 0.62 + f.ny * 0.38, f.nz * 0.38).normalize();
      _quat.setFromUnitVectors(_upVec, _slopeVec);
      _scl.set(sc * 0.94, sc * 1.72, sc * 0.94);
      _m4.compose(_pos, _quat, _scl);
      this.fireMesh.setMatrixAt(i, _m4);
      fireData[i * 4] = f.phase;
      fireData[i * 4 + 1] = life01;
      fireData[i * 4 + 2] = f.intensity;
      fireData[i * 4 + 3] = i * 0.37;

      const gy = f.gy;
      _pos.set(f.x + f.nx * 0.14, gy + 0.14 * f.ny, f.z + f.nz * 0.14);
      _slopeVec.set(f.nx, f.ny, f.nz);
      _quat.setFromUnitVectors(_upVec, _slopeVec);
      const bedR = Math.max(1.15, f.scale * 1.08);
      _scl.set(bedR, 1, bedR);
      _m4.compose(_pos, _quat, _scl);
      this.fireBedMesh.setMatrixAt(i, _m4);
      bedData[i * 4] = f.phase;
      bedData[i * 4 + 1] = life01;
      bedData[i * 4 + 2] = f.intensity;
      bedData[i * 4 + 3] = i * 0.37;

      if (plumes.length < 10) plumes.push({ x: f.x, y: f.y, z: f.z, scale: sc, intensity: f.intensity });

      if (hasFocus) {
        const dSq = (f.x - focusX) * (f.x - focusX) + (f.z - focusZ) * (f.z - focusZ);
        if (dSq < bestD0) {
          bestD2 = bestD1; bestI2 = bestI1; bestP2 = bestP1;
          bestD1 = bestD0; bestI1 = bestI0; bestP1 = bestP0;
          bestD0 = dSq; bestI0 = i; bestP0 = puff;
        } else if (dSq < bestD1) {
          bestD2 = bestD1; bestI2 = bestI1; bestP2 = bestP1;
          bestD1 = dSq; bestI1 = i; bestP1 = puff;
        } else if (dSq < bestD2) {
          bestD2 = dSq; bestI2 = i; bestP2 = puff;
        }
      }

      if (f.prevPuff < 0.76 && puff >= 0.76 && life01 < 0.88) {
        this.spawnSmoke(
          f.x + (Math.random() - 0.5) * sc * 0.45,
          f.y + sc * 1.15,
          f.z + (Math.random() - 0.5) * sc * 0.45,
          windX * 0.32 + (Math.random() - 0.5) * 0.6,
          2.6 + Math.random() * 1.9,
          windZ * 0.32 + (Math.random() - 0.5) * 0.6,
          1.45 + sc * 0.58, 1.5 + Math.random() * 0.85, 5.2 + Math.random() * 4.5,
          0.54 * (1 - life01)
        );
        const nearOk = !hasFocus || (f.x - focusX) * (f.x - focusX) + (f.z - focusZ) * (f.z - focusZ) < 62 * 62;
        if (nearOk && Math.random() < 0.55) {
          this.sparkSystem.spawnCrackleBurst(f.x, f.y + sc * 0.42, f.z, sc, windX, windZ, Math.random() < 0.35 ? 6 : 3);
        }
      }
      f.prevPuff = puff;
    }

    const fireDrawCount = maxFireActiveIdx + 1;
    this.fireMesh.count = fireDrawCount;
    this.fireMesh.visible = fireDrawCount > 0;
    this.fireBedMesh.count = fireDrawCount;
    this.fireBedMesh.visible = fireDrawCount > 0;
    if (fireDirty && maxFireDirtyIdx >= 0) {
      const cnt = maxFireDirtyIdx + 1;
      this.fireMesh.instanceMatrix.clearUpdateRanges();
      this.fireMesh.instanceMatrix.addUpdateRange(0, cnt * 16);
      this.fireMesh.instanceMatrix.needsUpdate = true;
      this.fireAttr.clearUpdateRanges();
      this.fireAttr.addUpdateRange(0, cnt * 4);
      this.fireAttr.needsUpdate = true;
      this.fireBedMesh.instanceMatrix.clearUpdateRanges();
      this.fireBedMesh.instanceMatrix.addUpdateRange(0, cnt * 16);
      this.fireBedMesh.instanceMatrix.needsUpdate = true;
      this.fireBedAttr.clearUpdateRanges();
      this.fireBedAttr.addUpdateRange(0, cnt * 4);
      this.fireBedAttr.needsUpdate = true;
    }

    const targetHeat = Math.min(1, activeFires / 14);
    this.activeFireHeat += (targetHeat - this.activeFireHeat) * Math.min(1, dt * 3.5);

    const bestIndices = [bestI0, bestI1, bestI2];
    const bestPuffs = [bestP0, bestP1, bestP2];
    const lightLerp = Math.min(1, dt * 8.0);
    for (let k = 0; k < this.fireClusterLights.length; k++) {
      const pl = this.fireClusterLights[k];
      const idx = bestIndices[k];
      if (!hasFocus || idx < 0) {
        pl.intensity += (0 - pl.intensity) * lightLerp;
        if (pl.intensity < 0.02) pl.intensity = 0;
        continue;
      }
      const f = this.fires[idx];
      const life01 = f.age / f.maxAge;
      const crackle = 0.88 + 0.12 * Math.sin(this.simTime * 16 + f.phase * 31) * Math.cos(this.simTime * 10.7 + k * 2.3);
      const pulse = (0.76 + 0.48 * bestPuffs[k]) * crackle * (1 - Math.max(0, life01 - 0.7) * 3.2);
      const targetX = f.x;
      const targetY = f.y + f.scale * 0.78;
      const targetZ = f.z;
      if (pl.intensity < 0.05) {
        pl.position.set(targetX, targetY, targetZ);
      } else {
        pl.position.x += (targetX - pl.position.x) * lightLerp;
        pl.position.y += (targetY - pl.position.y) * lightLerp;
        pl.position.z += (targetZ - pl.position.z) * lightLerp;
      }
      const targetDist = Math.min(26, 12 + f.scale * 3.4);
      const targetInt = Math.max(0, (3.6 + f.scale * 1.9) * f.intensity * pulse);
      pl.distance += (targetDist - pl.distance) * lightLerp;
      pl.intensity += (targetInt - pl.intensity) * lightLerp;
      pl.color.setRGB(1.0, 0.34 + bestPuffs[k] * 0.18, 0.08 + bestPuffs[k] * 0.05);
    }

    // 8. Smoke & plaster dust plumes
    const smokeData = this.smokeAttr.array as Float32Array;
    let smokeDirty = false;
    let maxSmokeDirtyIdx = -1;
    let maxSmokeActiveIdx = -1;
    for (let i = 0; i < this.smokes.length; i++) {
      const s = this.smokes[i];
      if (!s.active) continue;
      smokeDirty = true;
      if (i > maxSmokeDirtyIdx) maxSmokeDirtyIdx = i;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        this.smokeMesh.setMatrixAt(i, _zeroM4);
        smokeData[i * 4 + 3] = 0;
        continue;
      }
      if (i > maxSmokeActiveIdx) maxSmokeActiveIdx = i;
      const life01 = s.age / s.maxAge;
      s.vx += (windX * 0.35 - s.vx) * dt * 0.65;
      s.vz += (windZ * 0.35 - s.vz) * dt * 0.65;
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      s.size += s.growRate * dt * (1.0 - life01 * 0.55);
      _pos.set(s.x, s.y, s.z);
      _quat.identity();
      _scl.set(s.size, s.size, s.size);
      _m4.compose(_pos, _quat, _scl);
      this.smokeMesh.setMatrixAt(i, _m4);
      smokeData[i * 4] = s.phase;
      smokeData[i * 4 + 1] = life01;
      smokeData[i * 4 + 2] = s.heat;
      smokeData[i * 4 + 3] = 0.88;
    }
    const smokeDrawCount = maxSmokeActiveIdx + 1;
    this.smokeMesh.count = smokeDrawCount;
    this.smokeMesh.visible = smokeDrawCount > 0;
    if (smokeDirty && maxSmokeDirtyIdx >= 0) {
      const cnt = maxSmokeDirtyIdx + 1;
      this.smokeMesh.instanceMatrix.clearUpdateRanges();
      this.smokeMesh.instanceMatrix.addUpdateRange(0, cnt * 16);
      this.smokeMesh.instanceMatrix.needsUpdate = true;
      this.smokeAttr.clearUpdateRanges();
      this.smokeAttr.addUpdateRange(0, cnt * 4);
      this.smokeAttr.needsUpdate = true;
    }

    // Drain bounded secondary fracture/dust spawns smoothly across frames (zero impact spike!)
    this._deferredChips.drain(18, (c) => {
      this.spawnPoolBody(
        c.pool, c.px, c.py, c.pz, c.vx, c.vy, c.vz,
        c.scale, c.halfHeight, c.restitution, c.maxAge, false,
        undefined, undefined, undefined, false, c.scorch01
      );
    });
    this._deferredSmoke.drain(10, (sm) => {
      this.spawnSmoke(sm.x, sm.y, sm.z, sm.vx, sm.vy, sm.vz, sm.size, sm.growRate, sm.maxAge, sm.heat);
    });
    this.drainMicroClutterQueue(8);

    // 9. Sparks & physically cooling magma/ember glow
    this.sparkSystem.update(dt, windX, windZ, plumes, this.debrisHeightfield.sampleHeight);
    const baseCool = Math.max(0.45, computeCharCoolFactor(this.simTime * 0.12, 42));
    const glow = (1.65 + Math.sin(this.simTime * 3.1) * 0.22) * (0.72 + baseCool * 0.35);
    this.ejectaRockBundle.uniforms.uEmissiveScale.value = glow;
    this.emberBedBundle.uniforms.uEmissiveScale.value = glow * 0.92;
  }

  private updatePool(pool: DebrisInstancePool, dt: number, windX: number, windZ: number): void {
    const active = pool.activeIndices;
    if (active.length === 0) {
      if (pool.mesh.visible) {
        pool.mesh.count = 0;
        pool.mesh.visible = false;
      }
      return;
    }
    let dirty = false;
    let minDirtyIdx = pool.capacity;
    let maxDirtyIdx = -1;
    let maxActiveIdx = -1;
    const hf = this.debrisHeightfield;
    const nrmOut = this._debrisNormalScratch;

    for (let ai = active.length - 1; ai >= 0; ai--) {
      const i = active[ai];
      const maxA = pool.maxAges[i];
      if (maxA <= 0) {
        pool.activeFlags[i] = 0;
        const last = active.pop()!;
        if (ai < active.length) active[ai] = last;
        continue;
      }
      pool.ages[i] += dt;
      const b = pool.bodies[i];
      if (pool.ages[i] >= maxA) {
        pool.maxAges[i] = 0;
        pool.activeFlags[i] = 0;
        const prevCol = pool.colliders[i];
        if (prevCol) {
          this.deps.collision.removeStaticCircle(prevCol);
          pool.colliders[i] = null;
        }
        const last = active.pop()!;
        if (ai < active.length) active[ai] = last;
        pool.mesh.setMatrixAt(i, _zeroM4);
        dirty = true;
        if (i < minDirtyIdx) minDirtyIdx = i;
        if (i > maxDirtyIdx) maxDirtyIdx = i;
        continue;
      }
      if (i > maxActiveIdx) maxActiveIdx = i;
      if (pool === this.ejectaPool) {
        const cArr = this.ejectaCoolAttr.array as Float32Array;
        const isWet = this.deps.isWetAt?.(b.px, b.pz) ?? false;
        const therm = computeCraterThermalState(pool.ages[i] * (isWet ? 1.55 : 1.0), 1.0, i * 1.7, isWet);
        cArr[i] = therm.cooling01;
      }
      if (!b.settled) {
        // Distance-tiered physics LOD: non-settled debris far (>45m) from camera alternates ticks at 2x dt
        let stepDt = dt;
        if (this.hasLastFocus) {
          const dSqFocus = (b.px - this.lastFocusX) * (b.px - this.lastFocusX) + (b.pz - this.lastFocusZ) * (b.pz - this.lastFocusZ);
          if (dSqFocus > 45 * 45) {
            if (((i + this.tickPhase) & 1) === 1) continue;
            stepDt = dt * 2;
          }
        }
        const pileH = pool.stackHeight > 0 ? this.pileGrid.sample(b.px, b.pz) : 0;
        const gy = hf.sampleHeight(b.px, b.pz) + pileH;
        let nx = 0;
        let ny = 1;
        let nz = 0;
        if (needsDebrisGroundNormal(b.py, gy, b.impactedOnce)) {
          hf.sampleNormal(b.px, b.pz, nrmOut);
          nx = nrmOut[0];
          ny = nrmOut[1];
          nz = nrmOut[2];
        }
        const res = stepTypedDebrisBody(b, stepDt, gy, nx, ny, nz, windX, windZ, this.simTime);
        if (res.bounced && res.impactSpeed > 2.2) {
          const isWet = this.deps.isWetAt?.(b.px, b.pz) ?? false;
          const isMicro =
            pool === this.gravelPool || pool === this.splinterPool ||
            pool === this.pineLeafPool || pool === this.oakLeafPool ||
            pool === this.paperPool || pool === this.clothPool;
          // Secondary real-world fracture when heavy debris slams hard (spread via bounded queue!)
          if (shouldShatterOnImpact(pool.shape, res.impactSpeed, pool.shattered[i] === 1, isMicro)) {
            pool.shattered[i] = 1;
            if (pool === this.shardPool) {
              this.tryPlayAudio('glass', b.px, b.pz, 1);
              this.spawnEmber(b.px, gy + 0.08, b.pz, (Math.random() - 0.5) * 2.5, 1.4, (Math.random() - 0.5) * 2.5, 0.28, 0.35);
            } else {
              const isHeavySlab = pool === this.concreteSlabPool || pool === this.rebarSlabPool;
              const chipPool =
                isHeavySlab ? this.stonePools[2]
                : pool.dustKind === 'wood' ? this.splinterPool : this.gravelPool;
              const chipCount =
                isHeavySlab ? 3
                : pool === this.brickClusterPool ? 4
                : pool.dustKind === 'stone' || pool.dustKind === 'wood' ? 3 : 2;
              for (let c = 0; c < chipCount; c++) {
                const ang = Math.random() * Math.PI * 2;
                const spd = 1.1 + Math.random() * Math.min(4.2, res.impactSpeed * 0.36);
                this._deferredChips.enqueue({
                  pool: chipPool,
                  px: b.px + Math.cos(ang) * (isHeavySlab ? 0.34 : 0.16),
                  py: gy + (isHeavySlab ? 0.18 : 0.14),
                  pz: b.pz + Math.sin(ang) * (isHeavySlab ? 0.34 : 0.16),
                  vx: Math.cos(ang) * spd + b.vx * 0.22,
                  vy: (isHeavySlab ? 0.9 : 1.4) + Math.random() * (isHeavySlab ? 1.6 : 2.8),
                  vz: Math.sin(ang) * spd + b.vz * 0.22,
                  scale: isHeavySlab ? 0.72 + Math.random() * 0.48 : 0.55 + Math.random() * 0.65,
                  halfHeight: isHeavySlab ? 0.12 : 0.05,
                  restitution: isHeavySlab ? 0.07 : 0.12,
                  maxAge: 85,
                  scorch01: 0.48,
                });
              }
              if (isHeavySlab) {
                this._deferredSmoke.enqueue({
                  x: b.px, y: gy + 0.22, z: b.pz,
                  vx: (Math.random() - 0.5) * 0.8, vy: 1.1, vz: (Math.random() - 0.5) * 0.8,
                  size: 1.8, growRate: 1.4, maxAge: 3.4, heat: 0.02,
                });
              }
            }
          }
          if (pool === this.ejectaPool && isWet) {
            this._deferredSmoke.enqueue({ x: b.px, y: gy + 0.25, z: b.pz, vx: 0, vy: 2.2, vz: 0, size: 1.5, growRate: 1.4, maxAge: 2.8, heat: 0.02 });
            this.tryPlayAudio('steam', b.px, b.pz, 2);
          } else if (pool.dustKind === 'metal') {
            this.spawnEmber(b.px, gy + 0.2, b.pz, (Math.random() - 0.5) * 4, 3.5, (Math.random() - 0.5) * 4, 0.45, 0.7);
          } else if (pool.dustKind !== 'none') {
            this._deferredSmoke.enqueue({ x: b.px, y: gy + 0.22, z: b.pz, vx: (Math.random() - 0.5) * 1.1, vy: 1.35, vz: (Math.random() - 0.5) * 1.1, size: 1.1, growRate: 1.25, maxAge: 2.3, heat: 0.08 });
          } else if (pool.shape === 'shard') {
            this.tryPlayAudio('glass', b.px, b.pz, 1);
          }
        }
        if (b.settled) {
          // Stamp height into spatial pile grid so subsequent rubble mounds on top naturally!
          if (pool.stackHeight > 0) {
            this.pileGrid.stamp(b.px, b.pz, pool.stackRadius, pool.stackHeight * pool.scales[i]);
          }
          const col = pool.colliders[i];
          if (col && (col as unknown as { __pending?: boolean }).__pending) {
            delete (col as unknown as { __pending?: boolean }).__pending;
            col.x = b.px; col.z = b.pz;
            this.deps.collision.addStaticCircle(col);
            this.addedDynamicCircles.push(col);
          }
        }

        _pos.set(b.px, b.py, b.pz);
        _eul.set(b.rx, b.ry, b.rz);
        _quat.setFromEuler(_eul);
        _scl.set(pool.scalesX[i], pool.scalesY[i], pool.scalesZ[i]);
        _m4.compose(_pos, _quat, _scl);
        pool.mesh.setMatrixAt(i, _m4);
        dirty = true;
        if (i < minDirtyIdx) minDirtyIdx = i;
        if (i > maxDirtyIdx) maxDirtyIdx = i;
      }

      // Smooth end-of-life crumble & sink into soil/ash (zero sudden pop-out vanishing!)
      const crumble = computeDebrisCrumbleTransform(
        pool.ages[i], maxA,
        pool.scalesX[i], pool.scalesY[i], pool.scalesZ[i],
        b.halfHeight, 0.14
      );
      if (crumble.fade01 > 0) {
        if (crumble.fade01 > 0.25 && !pool.crumbleDustDone[i] && pool.dustKind !== 'none') {
          pool.crumbleDustDone[i] = 1;
          this.spawnSmoke(b.px, b.py + 0.08, b.pz, windX * 0.12, 0.65, windZ * 0.12, 0.65 + pool.scales[i] * 0.35, 0.55, 2.2, 0.02);
        }
        _pos.set(b.px, b.py - crumble.sinkY, b.pz);
        _eul.set(b.rx + crumble.fade01 * 0.14, b.ry, b.rz);
        _quat.setFromEuler(_eul);
        _scl.set(crumble.sx, crumble.sy, crumble.sz);
        _m4.compose(_pos, _quat, _scl);
        pool.mesh.setMatrixAt(i, _m4);
        dirty = true;
        if (i < minDirtyIdx) minDirtyIdx = i;
        if (i > maxDirtyIdx) maxDirtyIdx = i;
      }

      if (pool.burning[i] && pool.ages[i] < 18) {
        pool.burnSmokeTimer[i] -= dt;
        if (pool.burnSmokeTimer[i] <= 0) {
          pool.burnSmokeTimer[i] = b.settled ? 1.05 : 0.16;
          if (!b.settled) {
            this.spawnEmber(b.px, b.py, b.pz, (Math.random() - 0.5) * 1.5, 1.8, (Math.random() - 0.5) * 1.5, 0.85, 0.9);
          } else {
            this.spawnSmoke(b.px, b.py + 0.25, b.pz, 0, 1.5, 0, 0.95, 0.75, 3.6, 0.58);
          }
        }
      }
    }

    pool.activeCount = active.length;
    const drawCount = maxActiveIdx + 1;
    pool.mesh.count = drawCount;
    pool.mesh.visible = drawCount > 0;
    if (dirty && maxDirtyIdx >= minDirtyIdx) {
      pool.mesh.instanceMatrix.clearUpdateRanges();
      pool.mesh.instanceMatrix.addUpdateRange(minDirtyIdx * 16, (maxDirtyIdx - minDirtyIdx + 1) * 16);
      pool.mesh.instanceMatrix.needsUpdate = true;
    }
    if (pool.colorDirty && pool.mesh.instanceColor) {
      pool.colorDirty = false;
      pool.mesh.instanceColor.needsUpdate = true;
    }
    if (pool === this.ejectaPool && drawCount > 0) {
      this.ejectaCoolAttr.clearUpdateRanges();
      this.ejectaCoolAttr.addUpdateRange(0, drawCount);
      this.ejectaCoolAttr.needsUpdate = true;
    }
  }

  public applySingularityField(
    cx: number, cy: number, cz: number,
    radius: number, pullRadius: number,
    gravityPower: number, swirlPower: number,
    dt: number,
    orbitAccelFn: (
      px: number, py: number, pz: number,
      cx: number, cy: number, cz: number,
      radius: number, pullRadius: number,
      gravityPower: number, swirlPower: number
    ) => [number, number, number],
    allowTreeSnap: boolean,
    maxSnapTrees: number
  ): number {
    const rSq = pullRadius * pullRadius;
    let captured = 0;

    for (let pIdx = 0; pIdx < this.allPools.length; pIdx++) {
      const pool = this.allPools[pIdx];
      const active = pool.activeIndices;
      for (let ai = 0; ai < active.length; ai++) {
        const i = active[ai];
        const b = pool.bodies[i];
        const dx = cx - b.px;
        const dy = cy - b.py;
        const dz = cz - b.pz;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq > rSq) continue;

        b.settled = false;
        pool.ages[i] = Math.min(pool.ages[i], Math.max(0, pool.maxAges[i] - 6));
        const [ax, ay, az] = orbitAccelFn(b.px, b.py, b.pz, cx, cy, cz, radius, pullRadius, gravityPower, swirlPower);
        b.vx = (b.vx + ax * dt) * Math.exp(-dt * 1.15);
        b.vy = (b.vy + ay * dt) * Math.exp(-dt * 1.35);
        b.vz = (b.vz + az * dt) * Math.exp(-dt * 1.15);
        b.avx += (ax * 0.14 - b.avx * 0.4) * dt;
        b.avy += (Math.max(2.5, Math.abs(az) * 0.18) - b.avy * 0.3) * dt;
        captured++;
      }
    }

    for (let i = 0; i < this.smokes.length; i++) {
      const s = this.smokes[i];
      if (!s.active) continue;
      const dSq = (cx - s.x) ** 2 + (cy - s.y) ** 2 + (cz - s.z) ** 2;
      if (dSq > rSq * 1.3) continue;
      const [ax, ay, az] = orbitAccelFn(s.x, s.y, s.z, cx, cy, cz, radius, pullRadius * 1.15, gravityPower * 0.72, swirlPower * 0.85);
      s.vx = (s.vx + ax * dt) * Math.exp(-dt * 1.4);
      s.vy = (s.vy + ay * dt) * Math.exp(-dt * 1.6);
      s.vz = (s.vz + az * dt) * Math.exp(-dt * 1.4);
    }

    // Tidal structural tearing of nearby buildings, tombstones, lanterns, stalls, wagons & houses (cold vacuum — no fire/soot)
    const buildPullR = pullRadius * 0.85;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.leveled) continue;
      const dx = b.x - cx;
      const dz = b.z - cz;
      const dist = Math.hypot(dx, dz);
      const effDist = Math.max(0, dist - Math.max(b.width, b.depth) * 0.38);
      if (effDist > buildPullR) continue;
      const nx = dist > 0.1 ? -dx / dist : 0;
      const nz = dist > 0.1 ? -dz / dist : 1;
      const proximity = 1 - effDist / buildPullR;
      const arch = b.archetype ?? 'prop_stone';
      const isFragile =
        arch === 'lantern' || arch === 'tombstone' || arch === 'stall' || arch === 'tent' ||
        arch === 'wagon' || arch === 'fence' || arch === 'prop_wood' || arch === 'prop_stone';
      const tearRate = (isFragile ? 0.85 : 0.32) + proximity * (0.48 + Math.min(1.1, gravityPower * 0.012));
      const dDmg = tearRate * dt;
      if (b.destroyed) {
        this.damageRuinStage(b, dDmg * 0.85, nx, nz, 3, 0, true);
        continue;
      }
      b.damage = Math.min(1, b.damage + dDmg);
      if (b.shakeTimer <= 0.05) {
        b.shakeTimer = 0.24;
        b.shakeAmp = Math.min(0.18, 0.04 + proximity * 0.12);
        b.shakeDirX = nx;
        b.shakeDirZ = nz;
      }
      if (!b.stripped && b.damage >= 0.28) {
        this.executeBuildingPhase(b, 'strip', dDmg, nx, nz, 2, 0, true);
      } else if (b.damage >= (isFragile ? 0.55 : 0.88)) {
        this.executeBuildingPhase(b, 'collapse', dDmg, nx, nz, 3, 0, true);
      } else if (Math.random() < dt * (2.5 + proximity * 5.0)) {
        const by = this.deps.getGroundHeight(b.x, b.z);
        const isGlass = arch === 'cabin' || arch === 'chapel' || arch === 'lantern';
        const pool = isGlass && Math.random() < 0.35 ? this.shardPool : this.timberPools[0];
        this.spawnPoolBody(
          pool,
          b.x + (Math.random() - 0.5) * b.width * 0.8,
          by + 0.6 + Math.random() * b.wallHeight * 0.85,
          b.z + (Math.random() - 0.5) * b.depth * 0.8,
          nx * (4 + Math.random() * 5), 3 + Math.random() * 4, nz * (4 + Math.random() * 5),
          0.6 + Math.random() * 0.5, 0.08, 0.16, 48, false, undefined, undefined, undefined, false, 0,
          pool === this.shardPool ? pickGlassTintHex(arch, Math.random()) : undefined
        );
      }
    }

    const chunks = this.deps.getActiveChunks();

    // Rip nearby understory props straight into orbit around the singularity
    const propSnapR = Math.min(12.5, pullRadius * 0.78);
    const propSnapRSq = propSnapR * propSnapR;
    const propList: Array<{ ch: { key: string; veg: ChunkVegetationResult }; rec: DestructiblePropRecord; dSq: number }> = [];
    for (let ci = 0; ci < chunks.length; ci++) {
      const ch = chunks[ci];
      const props = ch.veg.destructibleProps;
      for (let pi = 0; pi < props.length; pi++) {
        const rec = props[pi];
        if (rec.destroyed) continue;
        const dx = rec.x - cx;
        const dz = rec.z - cz;
        const dSq = dx * dx + dz * dz;
        if (dSq <= propSnapRSq) propList.push({ ch, rec, dSq });
      }
    }
    if (propList.length > 0) {
      propList.sort((a, b) => a.dSq - b.dSq);
      const maxPropsTick = Math.min(4, propList.length);
      for (let i = 0; i < maxPropsTick; i++) {
        const { ch, rec } = propList[i];
        const dx = rec.x - cx;
        const dz = rec.z - cz;
        const dist = Math.max(0.2, Math.hypot(dx, dz));
        this.executePropCascade(ch, rec, -dx / dist, -dz / dist, 2);
        captured += 1;
      }
    }

    if (allowTreeSnap && maxSnapTrees > 0) {
      const snapR = Math.min(13.5, pullRadius * 0.78);
      const snapRSq = snapR * snapR;
      const treeList: Array<{ ch: { key: string; veg: ChunkVegetationResult }; rec: DestructibleTreeRecord; dSq: number }> = [];
      for (let ci = 0; ci < chunks.length; ci++) {
        const ch = chunks[ci];
        const trees = ch.veg.destructibleTrees;
        for (let ti = 0; ti < trees.length; ti++) {
          const rec = trees[ti];
          if (rec.destroyed) continue;
          const dx = rec.x - cx;
          const dz = rec.z - cz;
          const dSq = dx * dx + dz * dz;
          if (dSq <= snapRSq) treeList.push({ ch, rec, dSq });
        }
      }
      treeList.sort((a, b) => a.dSq - b.dSq);
      let snapped = 0;
      for (let i = 0; i < treeList.length && snapped < maxSnapTrees; i++) {
        const { ch, rec } = treeList[i];
        const dx = rec.x - cx;
        const dz = rec.z - cz;
        rec.destroyed = true;
        snapped++;
        this.totalTreesDestroyed++;
        this.hideTreeInMeshes(ch.veg, rec);
        this.deps.collision.removeChunkCircle(ch.key, rec.collider);
        const by = this.deps.getGroundHeight(rec.x, rec.z);
        this.spawnPoolBody(
          this.trunkPools[rec.kind === 'oak' ? 1 : 0],
          rec.x, by + 3.0 * rec.sc, rec.z,
          -dx * 1.4, 9.5 + Math.random() * 4, -dz * 1.4,
          rec.sc * 0.85, 0.25, 0.18, 65, false
        );
        const bp = rec.kind === 'oak' ? this.oakBoughPool : this.pineBoughPool;
        for (let k = 0; k < 3; k++) {
          this.spawnPoolBody(
            bp,
            rec.x + (Math.random() - 0.5) * 1.2, by + 3.2, rec.z + (Math.random() - 0.5) * 1.2,
            -dx * 1.8, 7 + Math.random() * 5, -dz * 1.8,
            0.9, 0.15, 0.08, 42, false
          );
        }
        captured += 4;
      }
    }

    if (captured < 8 && Math.random() < dt * 7.5) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.max(2.6, Math.min(pullRadius * 0.72, 4.2 + Math.random() * 5.2));
      const rx = cx + Math.cos(a) * rr;
      const rz = cz + Math.sin(a) * rr;
      const ry = this.deps.getGroundHeight(rx, rz);
      this.spawnPoolBody(
        Math.random() < 0.5 ? this.stonePools[0] : this.ejectaPool,
        rx, ry + 0.35, rz,
        -Math.sin(a) * 6.5, 6.5 + Math.random() * 4.5, Math.cos(a) * 6.5,
        0.26 + Math.random() * 0.28, 0.2, 0.22, 28, false
      );
    }

    return captured;
  }

  /**
   * True swept cross-arm collision damage for "Santa Cruz del Rosario".
   * Zero craters, zero scorch decals, zero fireballs, zero circular blast falloff!
   * Fractures trees, props, glass, masonry & buildings ONLY where the cross blades physically strike.
   */
  public applyHolyCrossCollisionStep(
    frame: CrossArmFrame,
    collisionDamage: number,
    tier: number,
    hitIds: Set<string>,
    remainingPierce: number
  ): {
    remainingPierce: number;
    hits: Array<{
      contactX: number;
      contactY: number;
      contactZ: number;
      pushDirX: number;
      pushDirZ: number;
      materialKind: 'wood' | 'stone' | 'glass' | 'metal' | 'foliage';
      heavy: boolean;
      intensity: number;
    }>;
  } {
    let pierce = remainingPierce;
    const hits: Array<{
      contactX: number;
      contactY: number;
      contactZ: number;
      pushDirX: number;
      pushDirZ: number;
      materialKind: 'wood' | 'stone' | 'glass' | 'metal' | 'foliage';
      heavy: boolean;
      intensity: number;
    }> = [];

    // 1. Buildings, houses, chapel, cemetery tombstones, gate, lanterns, stalls, wagons (swept OBB contact, sorted FRONT-TO-BACK!)
    const bCandidates: Array<{ b: DestructibleBuilding; fwdProj: number }> = [];
    const maxRange = frame.currDist + 14;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.leveled) continue;
      if (hitIds.has(`b:${b.id}`)) continue;
      const fwdProj = (b.x - frame.originX) * frame.fwdX + (b.z - frame.originZ) * frame.fwdZ;
      if (fwdProj < frame.prevDist - 10 || fwdProj > maxRange) continue;
      bCandidates.push({ b, fwdProj });
    }
    bCandidates.sort((a, b) => a.fwdProj - b.fwdProj);

    for (let i = 0; i < bCandidates.length && pierce > 0; i++) {
      const b = bCandidates[i].b;
      const hitKey = `b:${b.id}`;
      const by = this.deps.getGroundHeight(b.x, b.z);
      const res = testCrossObbCollision(
        frame, b.x, b.z, b.width * 0.5, b.depth * 0.5, b.rotY, by - 0.5, by + b.wallHeight + 0.35
      );
      if (!res.hit) continue;
      hitIds.add(hitKey);

      const arch = b.archetype ?? 'masonry';
      const isFragile = arch === 'lantern' || arch === 'tombstone' || arch === 'stall' || arch === 'tent' || arch === 'wagon' || arch === 'palisade';
      const isHeavyStone = arch === 'chapel' || arch === 'masonry' || arch === 'well' || arch === 'tower';
      const isWoodArch = arch === 'cabin' || arch === 'palisade' || arch === 'stilt' || arch === 'bridge' || arch === 'wagon';
      const isGlassArch = arch === 'cabin' || arch === 'chapel' || arch === 'lantern';
      const isMetalArch = arch === 'gate' || arch === 'tower' || arch === 'lantern';
      const matKind: 'wood' | 'stone' | 'glass' | 'metal' | 'foliage' =
        isGlassArch && !b.stripped ? 'glass' :
        isMetalArch ? 'metal' :
        isWoodArch ? 'wood' : 'stone';

      const prevDmg = b.damage;
      const effDmg = collisionDamage * res.intensity * (isHeavyStone ? 0.85 : 1.15);
      // Emit crisp directional splinter/chip burst right off the exact collision face!
      const chipPool =
        matKind === 'glass' ? this.shardPool :
        matKind === 'metal' ? this.metalPool :
        matKind === 'wood' ? this.splinterPool : this.gravelPool;
      for (let k = 0; k < 10; k++) {
        this.spawnPoolBody(
          chipPool,
          res.contactX + (Math.random() - 0.5) * 0.7,
          res.contactY + (Math.random() - 0.5) * 0.9,
          res.contactZ + (Math.random() - 0.5) * 0.7,
          res.pushDirX * (6 + Math.random() * 11) + (Math.random() - 0.5) * 5,
          2.5 + Math.random() * 6.5,
          res.pushDirZ * (6 + Math.random() * 11) + (Math.random() - 0.5) * 5,
          matKind === 'glass' ? 0.85 + Math.random() * 0.65 : 0.75 + Math.random() * 0.85,
          0.06, 0.18, 95, false, undefined, undefined, undefined, false, 0,
          matKind === 'glass' ? pickGlassTintHex(arch, Math.random()) : undefined
        );
      }

      if (isFragile || prevDmg + effDmg >= 0.82) {
        if (!b.stripped) {
          this.executeBuildingPhase(b, 'strip', effDmg, res.pushDirX, res.pushDirZ, tier, 0, true);
        }
        this.executeBuildingPhase(b, 'collapse', effDmg, res.pushDirX, res.pushDirZ, tier, 0, true);
      } else if (prevDmg + effDmg >= 0.30 && !b.stripped) {
        this.executeBuildingPhase(b, 'strip', effDmg, res.pushDirX, res.pushDirZ, tier, 0, true);
        this.executeBuildingPhase(b, 'shake', effDmg, res.pushDirX, res.pushDirZ, tier, 0, true);
      } else {
        this.executeBuildingPhase(b, 'shake', effDmg, res.pushDirX, res.pushDirZ, tier, 0, true);
      }

      pierce -= computePierceEnergyCost(b.width, b.wallHeight, isHeavyStone) * (b.destroyed ? 0.65 : 0.85);
      hits.push({
        contactX: res.contactX,
        contactY: res.contactY,
        contactZ: res.contactZ,
        pushDirX: res.pushDirX,
        pushDirZ: res.pushDirZ,
        materialKind: matKind,
        heavy: b.destroyed || isHeavyStone || Math.max(b.width, b.depth) > 2.4,
        intensity: res.intensity,
      });
    }

    // 2. Streamed forest trees & understory props (exact swept circle contact!)
    const chunks = this.deps.getActiveChunks();
    const maxChunkHits = 36;
    let treeHits = 0;

    for (let ci = 0; ci < chunks.length && pierce > 0 && treeHits < maxChunkHits; ci++) {
      const ch = chunks[ci];
      const trees = ch.veg.destructibleTrees;
      for (let ti = 0; ti < trees.length && treeHits < maxChunkHits && pierce > 0; ti++) {
        const rec = trees[ti];
        if (rec.destroyed) continue;
        const hitKey = `t:${ch.key}:${rec.index}`;
        if (hitIds.has(hitKey)) continue;

        const by = this.deps.getGroundHeight(rec.x, rec.z);
        const h = (rec.kind === 'oak' ? 5.8 : 7.6) * rec.sc;
        const res = testCrossCircleCollision(frame, rec.x, rec.z, 0.45 * rec.sc, by - 0.5, by + h);
        if (!res.hit) continue;
        hitIds.add(hitKey);
        treeHits++;

        // distRatio = 1.0 guarantees clean wood snap, NO fire ignition, NO soot scorch!
        this.executeTreeCascade(ch, rec, 'snap', res.pushDirX, res.pushDirZ, tier, 1.0);
        pierce -= 0.09;
        hits.push({
          contactX: res.contactX,
          contactY: res.contactY,
          contactZ: res.contactZ,
          pushDirX: res.pushDirX,
          pushDirZ: res.pushDirZ,
          materialKind: 'wood',
          heavy: false,
          intensity: res.intensity,
        });
      }

      const props = ch.veg.destructibleProps;
      let propHits = 0;
      for (let pi = 0; pi < props.length && propHits < 42; pi++) {
        const rec = props[pi];
        if (rec.destroyed) continue;
        const hitKey = `p:${ch.key}:${rec.index}`;
        if (hitIds.has(hitKey)) continue;

        const by = this.deps.getGroundHeight(rec.x, rec.z);
        const pHeight = rec.kind === 'rock' ? 1.1 * rec.sc : rec.kind === 'stump' ? 0.9 : 0.75;
        const res = testCrossCircleCollision(frame, rec.x, rec.z, 0.35 * rec.sc, by - 0.4, by + pHeight + 0.2);
        if (!res.hit) continue;
        hitIds.add(hitKey);
        propHits++;

        this.executePropCascade(ch, rec, res.pushDirX, res.pushDirZ, 1);
        if (rec.kind === 'rock' || rec.kind === 'log' || rec.kind === 'stump') {
          hits.push({
            contactX: res.contactX,
            contactY: res.contactY,
            contactZ: res.contactZ,
            pushDirX: res.pushDirX,
            pushDirZ: res.pushDirZ,
            materialKind: rec.kind === 'rock' ? 'stone' : 'wood',
            heavy: false,
            intensity: res.intensity * 0.7,
          });
        }
      }
    }

    // 3. Sweep loose physics debris forward & outward when physically struck by the light cross!
    for (let pIdx = 0; pIdx < this.allPools.length; pIdx++) {
      const pool = this.allPools[pIdx];
      const active = pool.activeIndices;
      for (let ai = 0; ai < active.length; ai++) {
        const i = active[ai];
        const b = pool.bodies[i];
        const res = testCrossCircleCollision(frame, b.px, b.pz, 0.4, b.py - 0.5, b.py + 0.5);
        if (!res.hit) continue;
        b.settled = false;
        const isTrunk = pool === this.trunkPools[0] || pool === this.trunkPools[1];
        const impulse = (isTrunk ? 5.5 : 11.5) * res.intensity * (0.75 + tier * 0.16);
        b.vx += res.pushDirX * impulse;
        b.vy += 2.8 + Math.random() * 3.8;
        b.vz += res.pushDirZ * impulse;
        b.avx += (Math.random() - 0.5) * 6;
        b.avz += (Math.random() - 0.5) * 6;
      }
    }

    return { remainingPierce: Math.max(0, pierce), hits };
  }

  public detonateHawkingBlast(
    cx: number,
    cy: number,
    cz: number,
    blastRadius: number,
    ejectSpeed: number,
    damage = 1.6
  ): void {
    const tierApprox = Math.min(5, Math.max(2, Math.round(damage * 1.4)));
    const buildRadius = blastRadius * 1.1;

    // 1. Cold-kinetic building destruction burst (closest-first, zero fire/soot/crater!)
    const bHits: Array<{ b: DestructibleBuilding; dist: number; effDist: number; dx: number; dz: number }> = [];
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.leveled) continue;
      const dx = b.x - cx;
      const dz = b.z - cz;
      const dist = Math.hypot(dx, dz);
      const effDist = Math.max(0, dist - Math.max(b.width, b.depth) * 0.42);
      if (effDist > buildRadius) continue;
      bHits.push({ b, dist, effDist, dx, dz });
    }
    bHits.sort((a, b) => a.effDist - b.effDist);
    for (let i = 0; i < bHits.length; i++) {
      const { b, dist, effDist, dx, dz } = bHits[i];
      const dmg = computeBlastDamage(effDist, buildRadius, damage);
      if (dmg <= 0.08) continue;
      const nx = dist > 0.1 ? dx / dist : 0;
      const nz = dist > 0.1 ? dz / dist : 1;
      if (b.destroyed) {
        this.damageRuinStage(b, dmg, nx, nz, tierApprox, 0, true);
        continue;
      }
      const arch = b.archetype ?? 'prop_stone';
      const isFragile =
        arch === 'lantern' || arch === 'tombstone' || arch === 'stall' || arch === 'tent' ||
        arch === 'wagon' || arch === 'fence' || arch === 'prop_wood' || arch === 'prop_stone';
      const collapseThresh = isFragile ? 0.36 : 0.62;
      if (b.damage + dmg >= collapseThresh || shouldTriggerTotalCollapse(computeStructureIntegrity(b.zones) - dmg * 0.4, arch)) {
        if (!b.stripped) {
          this.executeBuildingPhase(b, 'strip', dmg, nx, nz, tierApprox, 0, true);
        }
        this.executeBuildingPhase(b, 'collapse', dmg, nx, nz, tierApprox, 0, true);
      } else if (b.damage + dmg >= 0.24 && !b.stripped) {
        this.executeBuildingPhase(b, 'strip', dmg, nx, nz, tierApprox, 0, true);
        this.executeBuildingPhase(b, 'shake', dmg, nx, nz, tierApprox, 0, true);
      } else {
        this.executeBuildingPhase(b, 'shake', dmg, nx, nz, tierApprox, 0, true);
      }
    }

    // 2. Cold-kinetic tree snapping & understory shattering (closest-first, zero scorch/fire!)
    const chunks = this.deps.getActiveChunks();
    const treeR = blastRadius * 1.15;
    const treeRSq = treeR * treeR;
    const propR = blastRadius;
    const propRSq = propR * propR;
    const hTrees: Array<{ ch: { key: string; veg: ChunkVegetationResult }; rec: DestructibleTreeRecord; dSq: number }> = [];
    const hProps: Array<{ ch: { key: string; veg: ChunkVegetationResult }; rec: DestructiblePropRecord; dSq: number }> = [];
    for (let ci = 0; ci < chunks.length; ci++) {
      const ch = chunks[ci];
      const trees = ch.veg.destructibleTrees;
      for (let ti = 0; ti < trees.length; ti++) {
        const rec = trees[ti];
        if (rec.destroyed) continue;
        const dSq = (rec.x - cx) ** 2 + (rec.z - cz) ** 2;
        if (dSq <= treeRSq) hTrees.push({ ch, rec, dSq });
      }
      const props = ch.veg.destructibleProps;
      for (let pi = 0; pi < props.length; pi++) {
        const rec = props[pi];
        if (rec.destroyed) continue;
        const dSq = (rec.x - cx) ** 2 + (rec.z - cz) ** 2;
        if (dSq <= propRSq) hProps.push({ ch, rec, dSq });
      }
    }
    hTrees.sort((a, b) => a.dSq - b.dSq);
    hProps.sort((a, b) => a.dSq - b.dSq);

    const maxHTrees = Math.min(24, hTrees.length);
    for (let i = 0; i < maxHTrees; i++) {
      const { ch, rec, dSq } = hTrees[i];
      const dist = Math.max(0.15, Math.sqrt(dSq));
      this.executeTreeCascade(ch, rec, 'snap', (rec.x - cx) / dist, (rec.z - cz) / dist, tierApprox, 1.0);
    }
    const maxHProps = Math.min(64, hProps.length);
    for (let i = 0; i < maxHProps; i++) {
      const { ch, rec, dSq } = hProps[i];
      const dist = Math.max(0.15, Math.sqrt(dSq));
      this.executePropCascade(ch, rec, (rec.x - cx) / dist, (rec.z - cz) / dist, 2);
    }

    // 3. Radial impulse on all existing loose debris
    const rSq = blastRadius * blastRadius;
    for (let pIdx = 0; pIdx < this.allPools.length; pIdx++) {
      const pool = this.allPools[pIdx];
      const active = pool.activeIndices;
      for (let ai = 0; ai < active.length; ai++) {
        const i = active[ai];
        const b = pool.bodies[i];
        const dx = b.px - cx;
        const dy = b.py - cy;
        const dz = b.pz - cz;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq > rSq) continue;
        const dist = Math.sqrt(Math.max(0.08, dSq));
        const falloff = 1.0 - (dist / blastRadius) * 0.62;
        const spd = ejectSpeed * (0.72 + Math.random() * 0.55) * falloff;
        b.settled = false;
        b.vx = (dx / dist) * spd;
        b.vy = (dy / dist) * spd * 0.65 + 4.5 + Math.random() * 6.0;
        b.vz = (dz / dist) * spd;
        b.avx = (Math.random() - 0.5) * 14;
        b.avy = (Math.random() - 0.5) * 14;
        b.avz = (Math.random() - 0.5) * 14;
      }
    }

    for (let k = 0; k < 54; k++) {
      const a = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.35) * 1.45;
      const spd = (14 + Math.random() * 24) * (ejectSpeed / 36);
      this.emitSpark(
        k < 34 ? SparkKind.Needle : SparkKind.AshFlake,
        cx + Math.cos(a) * 0.8, cy + (Math.random() - 0.5) * 0.8, cz + Math.sin(a) * 0.8,
        Math.cos(a) * Math.cos(elev) * spd, Math.sin(elev) * spd, Math.sin(a) * Math.cos(elev) * spd,
        k < 34 ? 0.55 + Math.random() * 0.65 : 1.6 + Math.random() * 1.4,
        k < 34 ? 0.055 + Math.random() * 0.04 : 0.11,
        k < 34 ? 5200 : 2800
      );
    }

    this.deps.onBlastCarImpulse?.(cx, cy, cz, blastRadius, ejectSpeed * 0.45);
  }

  private damageRuinStage(
    b: DestructibleBuilding,
    dmg: number,
    dirX: number,
    dirZ: number,
    tier: number,
    scorch01: number,
    cleanCollision = false
  ): void {
    if (b.leveled || dmg <= 0) return;
    const prevStage = b.ruinStage;
    b.ruinIntegrity = Math.max(0, b.ruinIntegrity - dmg * 0.58);
    const nextStage = computeRuinStageFromIntegrity(b.ruinIntegrity);
    const by = this.deps.getGroundHeight(b.x, b.z);
    const arch = b.archetype ?? 'prop_stone';

    // Always shed tactile debris chips when a ruin absorbs another blow
    const chipCount = nextStage > prevStage ? Math.min(28, Math.floor(12 + Math.max(b.width, b.depth) * 1.4)) : 6;
    for (let k = 0; k < chipCount; k++) {
      const pool =
        k % 3 === 0 ? this.gravelPool :
        k % 3 === 1 ? this.stonePools[k % this.stonePools.length] :
        this.timberPools[k % this.timberPools.length];
      const spd = 4.5 + Math.random() * (9.5 + tier * 2.0);
      this.spawnPoolBody(
        pool,
        b.x + (Math.random() - 0.5) * b.width * 0.85,
        by + 0.35 + Math.random() * (prevStage === 0 ? 1.1 : 0.45),
        b.z + (Math.random() - 0.5) * b.depth * 0.85,
        dirX * spd + (Math.random() - 0.5) * 6.5,
        3.0 + Math.random() * 7.2,
        dirZ * spd + (Math.random() - 0.5) * 6.5,
        0.52 + Math.random() * 0.55,
        0.12, 0.16, 85,
        !cleanCollision && pool.dustKind === 'wood' && Math.random() < 0.25,
        undefined, undefined, undefined, false, cleanCollision ? 0 : scorch01
      );
    }

    if (nextStage > prevStage) {
      b.ruinStage = nextStage;
      b.leveled = nextStage === 2;
      this.tryPlayAudio('stone', b.x, b.z, tier);
      // Veiling plaster/rubble dust burst masks the instant geometry transition
      this.spawnSmoke(
        b.x, by + (nextStage === 2 ? 0.6 : 1.0), b.z,
        dirX * 1.4, 2.2, dirZ * 1.4,
        2.6 + Math.max(b.width, b.depth) * 0.34, 2.2, 5.8, 0.05
      );
      if (b.ruinGroup) {
        this.group.remove(b.ruinGroup);
        for (const g of b.ruinDisposables) g.dispose();
        b.ruinGroup = null;
        b.ruinDisposables = [];
      }
      const nextShell = buildArchetypeRuinShell(
        arch, b.width, b.depth, b.wallHeight,
        Math.abs(Math.floor(b.x * 13 + b.z * 7)) + nextStage * 41,
        this.ruinedStoneMat, this.dualWoodMat, this.shearedMetalMat, this.clothMat, this.emberBedMat,
        { collapseLevel: nextStage, breachAngle: b.breachAngle }
      );
      this.group.add(nextShell.group);
      b.ruinGroup = nextShell.group;
      b.ruinDisposables = nextShell.disposables;
      this.resolveRuinPlacement(b);
    }
  }

  public reset(): void {
    clearCraters();
    this.deps.syncCraters(getActiveCraters(), this.simTime);
    this.totalTreesDestroyed = 0;
    this.totalBuildingsDestroyed = 0;
    this.cascadeQueue.length = 0;
    this.avalanches.length = 0;
    this.ashSources.length = 0;
    this.pileGrid.clear();
    this.audioCooldowns.clear();

    for (const tt of this.tippingTrees) {
      this.group.remove(tt.group);
      for (const g of tt.disposables) g.dispose();
    }
    this.tippingTrees.length = 0;

    for (const tp of this.tippingPanels) {
      this.group.remove(tp.mesh);
    }
    this.tippingPanels.length = 0;

    for (const c of this.addedDynamicCircles) {
      this.deps.collision.removeStaticCircle(c);
    }
    this.addedDynamicCircles.length = 0;

    for (const b of this.buildings) {
      b.damage = 0; b.destroyed = false; b.stripped = false; b.shakeTimer = 0;
      b.ruinIntegrity = 1.0; b.ruinStage = 0; b.leveled = false; b.breachAngle = Math.PI * 0.5;
      b.zones = createBuildingZones(b.archetype ?? 'prop_stone');
      b.root.visible = true;
      if (b.parts) {
        for (const p of Object.values(b.parts)) {
          if (p) p.visible = true;
        }
      }
      b.root.position.copy(b.basePos);
      b.root.rotation.copy(b.baseRot);
      for (const o of b.removedObbs) this.deps.collision.addStaticObb(o);
      b.removedObbs.length = 0;
      for (const c of b.removedCircles) this.deps.collision.addStaticCircle(c);
      b.removedCircles.length = 0;
      if (b.ruinGroup) {
        this.group.remove(b.ruinGroup);
        for (const g of b.ruinDisposables) g.dispose();
        b.ruinGroup = null;
        b.ruinDisposables = [];
      }
    }

    for (const p of this.allPools) {
      for (let i = 0; i < p.capacity; i++) {
        p.maxAges[i] = 0;
        p.bodies[i].settled = true;
        p.colliders[i] = null;
        p.mesh.setMatrixAt(i, _zeroM4);
      }
      p.activeCount = 0;
      p.activeIndices.length = 0;
      p.activeFlags.fill(0);
      p.mesh.count = 0;
      p.mesh.visible = false;
      p.mesh.instanceMatrix.clearUpdateRanges();
      p.mesh.instanceMatrix.needsUpdate = true;
    }

    const resetInstanced = (im: THREE.InstancedMesh): void => {
      for (let i = 0; i < im.instanceMatrix.count; i++) im.setMatrixAt(i, _zeroM4);
      im.count = 0; im.visible = false; im.instanceMatrix.needsUpdate = true;
    };
    for (const s of this.stumps) s.active = false;
    resetInstanced(this.stumpMesh);
    for (const r of this.rootballs) r.active = false;
    resetInstanced(this.rootballMesh);
    resetInstanced(this.scorchDecalMesh);
    resetInstanced(this.rootPitDecalMesh);
    resetInstanced(this.sawdustDecalMesh);
    resetInstanced(this.microClutterMesh);
    this.microClutterCursor = 0;

    for (let i = 0; i < this.fires.length; i++) {
      this.fires[i].active = false;
      this.fireMesh.setMatrixAt(i, _zeroM4);
      this.fireBedMesh.setMatrixAt(i, _zeroM4);
    }
    this.fireMesh.count = 0; this.fireMesh.visible = false;
    this.fireMesh.instanceMatrix.clearUpdateRanges(); this.fireMesh.instanceMatrix.needsUpdate = true;
    (this.fireAttr.array as Float32Array).fill(0);
    this.fireAttr.clearUpdateRanges(); this.fireAttr.needsUpdate = true;
    this.fireBedMesh.count = 0; this.fireBedMesh.visible = false;
    this.fireBedMesh.instanceMatrix.clearUpdateRanges(); this.fireBedMesh.instanceMatrix.needsUpdate = true;
    (this.fireBedAttr.array as Float32Array).fill(0);
    this.fireBedAttr.clearUpdateRanges(); this.fireBedAttr.needsUpdate = true;

    for (let i = 0; i < this.smokes.length; i++) {
      this.smokes[i].active = false;
      this.smokeMesh.setMatrixAt(i, _zeroM4);
    }
    this.smokeMesh.count = 0; this.smokeMesh.visible = false;
    this.smokeMesh.instanceMatrix.clearUpdateRanges(); this.smokeMesh.instanceMatrix.needsUpdate = true;
    (this.smokeAttr.array as Float32Array).fill(0);
    this.smokeAttr.clearUpdateRanges(); this.smokeAttr.needsUpdate = true;

    this.sparkSystem.reset();
    this.thermalPlumes.length = 0;
    this.activeFireHeat = 0;
    this._deferredChips.clear();
    this._deferredSmoke.clear();
    this._deferredMicroClutter.clear();
    this._delayedDrops.length = 0;
    this.debrisHeightfield.clear();
    for (let i = 0; i < this.fireClusterLights.length; i++) this.fireClusterLights[i].intensity = 0;
  }

  public getActiveFireLights(): ReadonlyArray<THREE.PointLight> {
    return this.fireClusterLights;
  }

  public dispose(): void {
    for (const tt of this.tippingTrees) {
      for (const g of tt.disposables) g.dispose();
    }
    this.tippingPanels.length = 0;
    for (const g of this.tippingPanelGeoCache.values()) g.dispose();
    this.tippingPanelGeoCache.clear();
    for (const b of this.buildings) {
      if (b.ruinGroup) for (const g of b.ruinDisposables) g.dispose();
    }
    for (const batch of this.internalBatches) batch.dispose();
    for (const p of this.allPools) p.mesh.dispose();
    this.stumpMesh.dispose();
    this.rootballMesh.dispose();
    this.scorchDecalMesh.dispose();
    this.rootPitDecalMesh.dispose();
    this.sawdustDecalMesh.dispose();
    this.microClutterMesh.dispose();
    this.fireMesh.dispose();
    this.fireBedMesh.dispose();
    this.smokeMesh.dispose();
    this.sparkSystem.dispose();
    for (const pl of this.fireClusterLights) pl.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
