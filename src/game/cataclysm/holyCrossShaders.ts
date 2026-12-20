/**
 * Next-level hyper-detailed Gothic Reliquary Cross geometries & photorealistic GLSL shaders
 * for "Santa Cruz del Rosario" (Dante's Inferno / Dark Souls / Blasphemous craft).
 *
 * Architectural material separation (zero flat additive neon):
 *   1. Blackened forged cathedral steel outer armature (`armatureGeo`, `NormalBlending`,
 *      anisotropic brushed grain, micro-pitting & scorched patina).
 *   2. Raised inlaid antique liturgical gold filigree ribs, riveted crossing spandrels,
 *      pierced terminal bosses & faceted crimson-amber ruby relic heart (`inlayGeo`).
 *   3. Sculpted 24-ray alternating glory (*gloria*) sunburst + twisted double-ring barbed
 *      crown-of-thorns collar (`gloryGeo`).
 *   4. Surgical razor-edge blackbody ionized plasma sheath (`coreGeo`) + crackling corona.
 *   5. Curved 3D parabolic Mach air-shear wake ribbons trailing off the flying blades.
 *   6. Strictly safe GLSL math everywhere (zero pow(negative, n), zero NaNs).
 */

import * as THREE from 'three';

function createGothicCrossShape(width: number, height: number, slimFactor = 1.0): THREE.Shape {
  const s = new THREE.Shape();
  const hw = width * 0.5;
  const topY = height * 0.44;
  const botY = -height * 0.58;
  const barY = height * 0.145;
  const barH = height * 0.052 * slimFactor;
  const barFlare = height * 0.110 * slimFactor;
  const pilW = width * 0.066 * slimFactor;
  const pilFlare = width * 0.136 * slimFactor;
  const tipSpike = 0.105;

  s.moveTo(0, topY + height * tipSpike);
  s.quadraticCurveTo(pilFlare * 0.36, topY + height * 0.048, pilFlare * 0.88, topY + height * 0.014);
  s.quadraticCurveTo(pilFlare * 1.12, topY - height * 0.024, pilFlare * 0.72, topY - height * 0.068);
  s.quadraticCurveTo(pilW * 1.05, topY - height * 0.125, pilW, barY + barH + height * 0.036);
  s.lineTo(pilW + width * 0.028 * slimFactor, barY + barH);

  s.quadraticCurveTo(hw * 0.58, barY + barH * 0.88, hw - width * 0.088, barY + barFlare * 0.96);
  s.quadraticCurveTo(hw - width * 0.02, barY + barFlare * 1.14, hw + width * 0.015, barY + barFlare * 0.34);
  s.lineTo(hw + width * tipSpike * 1.28, barY);
  s.lineTo(hw + width * 0.015, barY - barFlare * 0.34);
  s.quadraticCurveTo(hw - width * 0.02, barY - barFlare * 1.14, hw - width * 0.088, barY - barFlare * 0.96);
  s.quadraticCurveTo(hw * 0.58, barY - barH * 0.88, pilW + width * 0.028 * slimFactor, barY - barH);
  s.lineTo(pilW, barY - barH - height * 0.036);

  s.quadraticCurveTo(pilW * 0.96, -height * 0.14, pilW * 0.70, botY + height * 0.22);
  s.quadraticCurveTo(pilFlare * 0.98, botY + height * 0.14, pilFlare * 0.82, botY + height * 0.088);
  s.quadraticCurveTo(pilFlare * 0.44, botY + height * 0.036, 0, botY - height * tipSpike * 1.65);

  s.quadraticCurveTo(-pilFlare * 0.44, botY + height * 0.036, -pilFlare * 0.82, botY + height * 0.088);
  s.quadraticCurveTo(-pilFlare * 0.98, botY + height * 0.14, -pilW * 0.70, botY + height * 0.22);
  s.quadraticCurveTo(-pilW * 0.96, -height * 0.14, -pilW, barY - barH - height * 0.036);

  s.lineTo(-pilW - width * 0.028 * slimFactor, barY - barH);
  s.quadraticCurveTo(-hw * 0.58, barY - barH * 0.88, -hw + width * 0.088, barY - barFlare * 0.96);
  s.quadraticCurveTo(-hw + width * 0.02, barY - barFlare * 1.14, -hw - width * 0.015, barY - barFlare * 0.34);
  s.lineTo(-hw - width * tipSpike * 1.28, barY);
  s.lineTo(-hw - width * 0.015, barY + barFlare * 0.34);
  s.quadraticCurveTo(-hw + width * 0.02, barY + barFlare * 1.14, -hw + width * 0.088, barY + barFlare * 0.96);
  s.quadraticCurveTo(-hw * 0.58, barY + barH * 0.88, -pilW - width * 0.028 * slimFactor, barY + barH);

  s.lineTo(-pilW, barY + barH + height * 0.036);
  s.quadraticCurveTo(-pilW * 1.05, topY - height * 0.125, -pilFlare * 0.72, topY - height * 0.068);
  s.quadraticCurveTo(-pilFlare * 1.12, topY - height * 0.024, -pilFlare * 0.88, topY + height * 0.014);
  s.quadraticCurveTo(-pilFlare * 0.36, topY + height * 0.048, 0, topY + height * tipSpike);
  s.closePath();

  return s;
}

/** Merges simple indexed/non-indexed BufferGeometries preserving position, normal, uv. */
function mergePartGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let vTotal = 0;
  let iTotal = 0;
  for (const g of geos) {
    vTotal += g.attributes.position.count;
    iTotal += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(vTotal * 3);
  const norm = new Float32Array(vTotal * 3);
  const uv = new Float32Array(vTotal * 2);
  const idx = new Uint32Array(iTotal);
  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    if (!g.attributes.normal) g.computeVertexNormals();
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const o3 = (vOff + i) * 3;
      const o2 = (vOff + i) * 2;
      pos[o3] = p.getX(i); pos[o3 + 1] = p.getY(i); pos[o3 + 2] = p.getZ(i);
      norm[o3] = n ? n.getX(i) : 0; norm[o3 + 1] = n ? n.getY(i) : 1; norm[o3 + 2] = n ? n.getZ(i) : 0;
      uv[o2] = u ? u.getX(i) : 0; uv[o2 + 1] = u ? u.getY(i) : 0;
    }
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) idx[iOff + i] = g.index.getX(i) + vOff;
      iOff += g.index.count;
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
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

/** Razor-thin outer plasma blade sheath matching the sculpted reliquary silhouette. */
export function buildGothicCrossGeometry(
  width = 1.0,
  height = 1.5,
  depth = 0.052,
  bevelSize = 0.018
): THREE.ExtrudeGeometry {
  const s = createGothicCrossShape(width, height, 1.0);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevelSize * 1.15,
    bevelSize,
    bevelSegments: 2,
    curveSegments: 6,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/** Blackened forged cathedral steel outer armature with stepped bevel relief. */
export function buildCrossIronArmatureGeometry(
  width = 0.94,
  height = 1.44
): THREE.BufferGeometry {
  const s = createGothicCrossShape(width, height, 0.80);
  const body = new THREE.ExtrudeGeometry(s, {
    depth: 0.095,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.014,
    bevelSegments: 2,
    curveSegments: 6,
  });
  body.translate(0, 0, -0.0475);

  const parts: THREE.BufferGeometry[] = [body];
  const barY = height * 0.145;
  // Four angular gusset iron brackets bracing the crossing
  for (let i = 0; i < 4; i++) {
    const sx = i % 2 === 0 ? 1 : -1;
    const sy = i < 2 ? 1 : -1;
    const gus = new THREE.BoxGeometry(0.11, 0.028, 0.135);
    gus.rotateZ(sx * sy * -Math.PI * 0.25);
    gus.translate(sx * 0.095, barY + sy * 0.095, 0);
    gus.computeVertexNormals();
    parts.push(gus);
  }
  return mergePartGeos(parts);
}

/**
 * Raised inlaid antique liturgical gold filigree ribs, riveted boss studs, terminal
 * reliquary collars, and faceted central gemstone bezel sitting proud of the steel cross.
 */
export function buildCrossGoldInlayGeometry(width = 0.92, height = 1.42): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const barY = height * 0.145;

  // Vertical & horizontal chamfered fuller spine ribs
  const vRib = new THREE.BoxGeometry(0.032, height * 0.96, 0.146);
  vRib.translate(0, -height * 0.07, 0);
  parts.push(vRib);

  const hRib = new THREE.BoxGeometry(width * 0.92, 0.032, 0.146);
  hRib.translate(0, barY, 0);
  parts.push(hRib);

  // Raised crossing octagonal reliquary bezel
  const bezel = new THREE.CylinderGeometry(0.125, 0.142, 0.162, 8);
  bezel.rotateX(Math.PI * 0.5);
  bezel.translate(0, barY, 0);
  parts.push(bezel);

  // Faceted domed cabochon ruby/relic heart boss on front & back
  const gemF = new THREE.OctahedronGeometry(0.078, 1);
  gemF.scale(1.0, 1.0, 0.42);
  gemF.translate(0, barY, 0.088);
  parts.push(gemF);
  const gemB = new THREE.OctahedronGeometry(0.078, 1);
  gemB.scale(1.0, 1.0, 0.42);
  gemB.translate(0, barY, -0.088);
  parts.push(gemB);

  // Riveted terminal finial bosses & collar bands on all 4 arms
  const bosses: Array<[number, number]> = [
    [0, height * 0.41],
    [0, -height * 0.48],
    [width * 0.43, barY],
    [-width * 0.43, barY],
  ];
  for (const [bx, by] of bosses) {
    const stud = new THREE.OctahedronGeometry(0.042, 0);
    stud.scale(1, 1, 1.65);
    stud.translate(bx, by, 0);
    parts.push(stud);
  }

  // Collar bands wrapping the arm waists just before each flared spearhead
  const collarTop = new THREE.BoxGeometry(0.125, 0.026, 0.156);
  collarTop.translate(0, height * 0.34, 0);
  parts.push(collarTop);
  const collarBot = new THREE.BoxGeometry(0.118, 0.026, 0.156);
  collarBot.translate(0, -height * 0.34, 0);
  parts.push(collarBot);
  const collarR = new THREE.BoxGeometry(0.026, 0.122, 0.156);
  collarR.translate(width * 0.32, barY, 0);
  parts.push(collarR);
  const collarL = new THREE.BoxGeometry(0.026, 0.122, 0.156);
  collarL.translate(-width * 0.32, barY, 0);
  parts.push(collarL);

  // 8 tiny perimeter rivets anchoring the gusset bezel
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const riv = new THREE.OctahedronGeometry(0.018, 0);
    riv.scale(1, 1, 0.9);
    riv.translate(Math.cos(a) * 0.165, barY + Math.sin(a) * 0.165, 0.072);
    parts.push(riv);
    const rivB = new THREE.OctahedronGeometry(0.018, 0);
    rivB.scale(1, 1, 0.9);
    rivB.translate(Math.cos(a) * 0.165, barY + Math.sin(a) * 0.165, -0.072);
    parts.push(rivB);
  }

  return mergePartGeos(parts);
}

/**
 * Finely wrought 24-ray alternating cathedral *gloria* sunburst + double barbed
 * crown-of-thorns collar surrounding the reliquary heart.
 */
export function buildGlorySunburstGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    ua: number, va: number, ub: number, vb: number, uc: number, vc: number
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uvs.push(ua, va, ub, vb, uc, vc);
  };

  // 24 razor-fine alternating sunburst needles (12 primary, 12 secondary)
  const rayCount = 24;
  for (let i = 0; i < rayCount; i++) {
    const a = (i / rayCount) * Math.PI * 2 + Math.PI / rayCount;
    const isMajor = i % 2 === 0;
    const isCardinal = i % 6 === 0;
    const r0 = 0.215;
    const r1 = isMajor ? (isCardinal ? 0.68 : 0.56) : 0.38;
    const halfAng = isMajor ? 0.032 : 0.024;
    const ridgeZ = isMajor ? 0.032 : 0.020;

    const lx = Math.cos(a - halfAng) * r0;
    const ly = Math.sin(a - halfAng) * r0;
    const rx = Math.cos(a + halfAng) * r0;
    const ry = Math.sin(a + halfAng) * r0;
    const tx = Math.cos(a) * r1;
    const ty = Math.sin(a) * r1;
    const bx = Math.cos(a) * (r0 + 0.045);
    const by = Math.sin(a) * (r0 + 0.045);

    pushTri(lx, ly, 0, tx, ty, 0, bx, by, ridgeZ, 0, 0, 0.5, 1, 0.5, 0.12);
    pushTri(bx, by, ridgeZ, tx, ty, 0, rx, ry, 0, 0.5, 0.12, 0.5, 1, 1, 0);
    pushTri(rx, ry, 0, tx, ty, 0, bx, by, -ridgeZ, 1, 0, 0.5, 1, 0.5, 0.12);
    pushTri(bx, by, -ridgeZ, tx, ty, 0, lx, ly, 0, 0.5, 0.12, 0.5, 1, 0, 0);
  }

  // Faceted double crown-of-thorns forged collar ring
  const segs = 32;
  const ir = 0.185;
  const or = 0.232;
  const rz = 0.042;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const twist0 = Math.sin(a0 * 8.0) * 0.012;
    const twist1 = Math.sin(a1 * 8.0) * 0.012;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const mr = (ir + or) * 0.5;
    pushTri(c0 * ir, s0 * ir, twist0, c1 * ir, s1 * ir, twist1, c1 * mr, s1 * mr, rz + twist1, 0, 0, 1, 0, 1, 0.5);
    pushTri(c0 * ir, s0 * ir, twist0, c1 * mr, s1 * mr, rz + twist1, c0 * mr, s0 * mr, rz + twist0, 0, 0, 1, 0.5, 0, 0.5);
    pushTri(c0 * mr, s0 * mr, rz + twist0, c1 * mr, s1 * mr, rz + twist1, c1 * or, s1 * or, twist1, 0, 0.5, 1, 0.5, 1, 1);
    pushTri(c0 * mr, s0 * mr, rz + twist0, c1 * or, s1 * or, twist1, c0 * or, s0 * or, twist0, 0, 0.5, 1, 1, 0, 1);
    pushTri(c1 * ir, s1 * ir, twist1, c0 * ir, s0 * ir, twist0, c0 * mr, s0 * mr, -rz + twist0, 1, 0, 0, 0, 0, 0.5);
    pushTri(c1 * ir, s1 * ir, twist1, c0 * mr, s0 * mr, -rz + twist0, c1 * mr, s1 * mr, -rz + twist1, 1, 0, 0, 0.5, 1, 0.5);
    pushTri(c1 * mr, s1 * mr, -rz + twist1, c0 * mr, s0 * mr, -rz + twist0, c0 * or, s0 * or, twist0, 1, 0.5, 0, 0.5, 0, 1);
    pushTri(c1 * mr, s1 * mr, -rz + twist1, c0 * or, s0 * or, twist0, c1 * or, s1 * or, twist1, 1, 0.5, 0, 1, 1, 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

/** Razor-thin sculpted diamond fuller blade oriented along +Y for cruciform tip lances. */
export function buildEnergyLanceGeometry(): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(0.068, 1.0, 4, 1);
  geo.translate(0, 0.5, 0);
  geo.scale(1.0, 1.0, 0.24);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Curved 3D parabolic Mach air-shear wake ribbon (X=[-1..0], Y=[-0.5..0.5]).
 * Bows naturally inward toward the tail so the wake looks volumetric from every angle!
 */
export function buildCurvedWakeGeometry(): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(1, 1, 10, 4);
  geo.translate(-0.5, 0, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i); // -1 tail -> 0 blade
    const y = pos.getY(i); // -0.5..0.5 across
    const along = 1.0 + x; // 0 tail -> 1 blade
    const taper = 0.28 + Math.pow(Math.max(0, along), 0.72) * 0.72;
    const bowZ = (y * y) * -0.45 * (1.0 - along * 0.55);
    pos.setXYZ(i, x, y * taper, bowZ);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Anisotropic blackened forged-steel armature shader with hammered micro-pitting,
 * dark soot patina, sharp bevel speculars, and hairline incandescent blade fissures.
 */
export function createForgedReliquaryMaterial(noiseTex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uCharge: { value: 0.5 },
      uNoiseTex: { value: noiseTex },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vec3 wn = mat3(modelMatrix) * normal;
        vWorldNormal = wn / max(length(wn), 0.0001);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uCharge;
      uniform sampler2D uNoiseTex;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = vWorldNormal / max(length(vWorldNormal), 0.0001);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndv = abs(dot(N, V));
        float fres = pow(max(0.0, 1.0 - ndv), 2.8);

        vec2 heart = vec2(vLocalPos.x, vLocalPos.y - 0.215);
        float r = length(heart);

        // Anisotropic brushed forged steel grain + hammered pitting
        float brush = texture2D(uNoiseTex, vec2(fract(vLocalPos.x * 9.0), fract(vLocalPos.y * 1.8))).r;
        float pit   = texture2D(uNoiseTex, fract(vLocalPos.xy * 6.5)).g;
        float soot  = texture2D(uNoiseTex, fract(vLocalPos.xy * 2.1 + vec2(0.31, 0.17))).r;

        // Dual directional specular catchlights (core fire + cold moonlight sky reflection)
        vec3 coreL = normalize(vec3(-heart.x, -heart.y, 0.65));
        vec3 skyL  = normalize(vec3(0.35, 0.88, 0.52));
        float specWarm = pow(max(0.0, dot(N, normalize(coreL + V))), 44.0);
        float specCold = pow(max(0.0, dot(N, normalize(skyL + V))), 22.0);

        vec3 steel = mix(vec3(0.032, 0.028, 0.026), vec3(0.145, 0.128, 0.116), clamp(brush * 0.55 + soot * 0.35, 0.0, 1.0));
        steel *= 0.72 + pit * 0.48;

        // Hairline molten seams radiating from the crossing heart
        float crack = texture2D(uNoiseTex, fract(vLocalPos.xy * 3.4 - (heart / max(r, 0.0001)) * (uTime * 0.38))).r;
        float seam = smoothstep(0.76, 0.94, crack + (0.20 - min(0.20, r * 0.32)));
        float heat = exp(-r * 5.2);

        vec3 col = steel * (0.8 + specCold * 0.9)
          + vec3(1.55, 1.05, 0.42) * specWarm * 1.35
          + vec3(0.65, 0.82, 1.05) * specCold * 0.35
          + vec3(1.9, 0.92, 0.24) * fres * (0.65 + uCharge * 0.4)
          + mix(vec3(1.8, 0.42, 0.06), vec3(3.1, 2.55, 1.55), clamp(heat + seam * 0.65, 0.0, 1.0)) * (seam * (0.65 + uCharge * 0.45) + heat * 0.95);

        gl_FragColor = vec4(col, clamp(uOpacity, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: true,
    depthTest: true,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * High-metalness antique liturgical gold inlay & pulsing crimson-amber ruby heart jewel shader.
 */
export function createCrossGoldInlayMaterial(noiseTex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uCharge: { value: 0.5 },
      uNoiseTex: { value: noiseTex },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vec3 wn = mat3(modelMatrix) * normal;
        vWorldNormal = wn / max(length(wn), 0.0001);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uCharge;
      uniform sampler2D uNoiseTex;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = vWorldNormal / max(length(vWorldNormal), 0.0001);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndv = abs(dot(N, V));
        float fres = pow(max(0.0, 1.0 - ndv), 2.1);

        vec2 heart = vec2(vLocalPos.x, vLocalPos.y - 0.206);
        float r = length(heart);

        float scroll = texture2D(uNoiseTex, fract(vLocalPos.xy * 7.5)).r;
        float spec = pow(max(0.0, dot(N, normalize(vec3(0.25, 0.72, 0.85) + V))), 36.0);

        // Antique hammered liturgical gold
        vec3 goldDark = vec3(0.42, 0.26, 0.06);
        vec3 goldHot  = vec3(1.55, 1.12, 0.42);
        vec3 col = mix(goldDark, goldHot, clamp(0.48 + scroll * 0.42 + fres * 0.45, 0.0, 1.0));
        col += vec3(2.8, 2.35, 1.55) * spec * 1.15;
        col += vec3(1.9, 1.25, 0.38) * (0.28 + uCharge * 0.32) * (0.85 + 0.15 * sin(uTime * 10.0));

        // Central ruby-crimson relic heart cabochon with internal fire pulse
        float gemMask = 1.0 - smoothstep(0.055, 0.092, r);
        if (gemMask > 0.01) {
          float pulse = 0.78 + 0.22 * sin(uTime * 12.0);
          vec3 ruby = mix(vec3(1.65, 0.12, 0.04), vec3(3.4, 2.5, 1.4), pow(max(0.0, ndv), 2.2) * (0.75 + uCharge * 0.25));
          col = mix(col, ruby * (1.25 + pulse * 0.45), gemMask);
        }

        gl_FragColor = vec4(col, clamp(uOpacity, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: true,
    depthTest: true,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
}

/** Razor-thin blackbody ionized plasma blade edge shader wrapping the forged cross. */
export function createCrossCoreMaterial(noiseTex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uCharge: { value: 0.5 },
      uNoiseTex: { value: noiseTex },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vec3 wn = mat3(modelMatrix) * normal;
        vWorldNormal = wn / max(length(wn), 0.0001);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uCharge;
      uniform sampler2D uNoiseTex;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = vWorldNormal / max(length(vWorldNormal), 0.0001);
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float ndv = abs(dot(N, viewDir));
        float rim = pow(max(0.0, 1.0 - ndv), 2.95);

        vec2 heart = vec2(vLocalPos.x, vLocalPos.y - 0.215);
        float r = length(heart);
        float ang = atan(heart.y, heart.x);
        vec2 radDir = heart / max(r, 0.0001);

        vec2 uvA = vLocalPos.xy * 2.1 - radDir * (uTime * 2.2);
        vec2 uvB = vec2(ang * 0.72 + uTime * 0.28, r * 2.6 - uTime * 2.9);
        float nA = texture2D(uNoiseTex, fract(uvA * 0.65)).r;
        float nB = texture2D(uNoiseTex, fract(uvB * 0.72)).g;
        float plasma = smoothstep(0.32, 0.92, nA * 0.56 + nB * 0.44);

        float edgeFlare = smoothstep(0.32, 0.92, rim + plasma * 0.28);
        float heartGlow = exp(-r * 6.2);
        float tipHeat = smoothstep(0.34, 0.70, r);

        vec3 crimsonEdge = vec3(1.15, 0.18, 0.03);
        vec3 antiqueGold = vec3(2.25, 1.32, 0.24);
        vec3 blueWhite   = vec3(3.15, 2.92, 2.42);

        vec3 col = mix(crimsonEdge, antiqueGold, smoothstep(0.14, 0.76, plasma + heartGlow * 0.45));
        col = mix(col, blueWhite, clamp(rim * 0.88 + heartGlow * 0.72 + uCharge * 0.15, 0.0, 1.0));
        col += vec3(1.65, 0.44, 0.08) * tipHeat * plasma * 0.48;

        float alpha = clamp(uOpacity * (edgeFlare * 0.58 + heartGlow * 0.48 + rim * 0.44), 0.0, 1.0);
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/** Delicate outer crackling corona & chevron air-shear halo framing the relic blade. */
export function createCrossAuraShellMaterial(noiseTex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uCharge: { value: 0.5 },
      uNoiseTex: { value: noiseTex },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vec3 wn = mat3(modelMatrix) * normal;
        vWorldNormal = wn / max(length(wn), 0.0001);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uCharge;
      uniform sampler2D uNoiseTex;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = vWorldNormal / max(length(vWorldNormal), 0.0001);
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float ndv = abs(dot(N, viewDir));
        float fres = pow(max(0.0, 1.0 - ndv), 3.1);

        vec2 heart = vec2(vLocalPos.x, vLocalPos.y - 0.215);
        float r = length(heart);
        float n = texture2D(uNoiseTex, fract(vLocalPos.xy * 2.4 - vec2(0.0, uTime * 1.9))).r;
        float arc = pow(max(0.0, 0.5 + 0.5 * sin(r * 38.0 - uTime * 17.0 + n * 6.5)), 4.0);
        float edgeMask = smoothstep(0.28, 0.96, fres + arc * 0.24);

        vec3 auraCol = mix(vec3(1.12, 0.26, 0.04), vec3(2.45, 1.82, 0.85), arc * 0.65 + uCharge * 0.20);
        float a = clamp(edgeMask * uOpacity * (0.28 + uCharge * 0.14), 0.0, 1.0);
        gl_FragColor = vec4(auraCol * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/** Razor-engraved Gothic rose-window astrolabe halo with subtle chromatic amber/ivory edge split. */
export function createCrossRuneRingMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uSpin: { value: 0.42 },
      uColorA: { value: new THREE.Color(0xfff4d6) },
      uColorB: { value: new THREE.Color(0xc26d08) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uSpin;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying vec2 vUv;

      float gauss(float x, float center, float width) {
        float d = (x - center) / width;
        return exp(-d * d);
      }

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        float a = atan(p.y, p.x) + uTime * uSpin;

        // Subtle chromatic outer fringe
        float outerR = gauss(r + 0.012, 0.90, 0.015);
        float outerG = gauss(r,         0.90, 0.015);
        float outerB = gauss(r - 0.012, 0.90, 0.015);
        float midRing  = gauss(r, 0.62, 0.013);
        float innerRim = gauss(r, 0.34, 0.012);

        float lancets = pow(max(0.0001, abs(cos(a * 6.0))), 8.0) * smoothstep(0.60, 0.64, r) * (1.0 - smoothstep(0.83, 0.88, r));
        float tracery = pow(max(0.0001, abs(sin(a * 12.0))), 18.0) * smoothstep(0.35, 0.39, r) * (1.0 - smoothstep(0.58, 0.62, r));
        float ticks   = smoothstep(0.76, 0.97, cos(a * 48.0)) * smoothstep(0.835, 0.855, r) * (1.0 - smoothstep(0.88, 0.905, r));

        float cardHair = pow(max(0.0001, max(abs(cos(a)), abs(sin(a)))), 56.0) * (1.0 - smoothstep(0.28, 0.98, r));
        float diagHair = pow(max(0.0001, max(abs(cos(a + 0.785398)), abs(sin(a + 0.785398)))), 72.0) * (1.0 - smoothstep(0.22, 0.76, r)) * 0.48;

        float base = midRing * 0.72 + innerRim * 0.56 + lancets * 0.70 + tracery * 0.46 + ticks * 0.88 + cardHair * 0.92 + diagHair;
        vec3 chromRing = vec3(outerR * 1.35, outerG * 1.05, outerB * 0.52);
        vec3 col = mix(uColorB * 1.25, uColorA * 1.9, clamp(cardHair * 0.85 + ticks * 0.65, 0.0, 1.0)) * base + chromRing;
        float alpha = clamp((base + outerG * 1.1) * uOpacity * 0.74, 0.0, 1.0);
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/** Curved supersonic air-shear & golden incense wake ribbon trailing behind the flying cross. */
export function createCrossWakeRibbonMaterial(noiseTex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uNoiseTex: { value: noiseTex },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform sampler2D uNoiseTex;
      varying vec2 vUv;

      void main() {
        float along = vUv.x;
        float across = abs(vUv.y - 0.5) * 2.0;

        float streakA = texture2D(uNoiseTex, vec2(fract(along * 2.4 - uTime * 4.2), vUv.y * 3.1)).r;
        float streakB = texture2D(uNoiseTex, vec2(fract(along * 5.2 - uTime * 7.4), vUv.y * 5.8)).g;
        float wisps = smoothstep(0.32, 0.90, streakA * 0.56 + streakB * 0.44);

        float edgeFade = 1.0 - smoothstep(0.18, 0.96, across);
        float spine = exp(-across * 12.0);
        float lead = smoothstep(0.0, 0.88, along) * (1.0 - smoothstep(0.96, 1.0, along) * 0.22);
        float tailFade = pow(max(0.0, along), 1.9);

        vec3 tailCol = vec3(0.95, 0.26, 0.05);
        vec3 leadCol = vec3(2.65, 2.25, 1.52);
        vec3 col = mix(tailCol, leadCol, clamp(spine * 0.82 + along * 0.35, 0.0, 1.0));
        float a = clamp((edgeFade * wisps * 0.58 + spine * 0.45) * lead * tailFade * uOpacity * 0.68, 0.0, 1.0);
        if (a < 0.006) discard;
        gl_FragColor = vec4(col * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/** Narrow, razor-detailed terrain-conforming golden sanctification furrow beneath the blade. */
export function createGroundScarMaterial(noiseTex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uNoiseTex: { value: noiseTex },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform sampler2D uNoiseTex;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float dist = length(p);
        if (dist > 1.0) discard;
        float n = texture2D(uNoiseTex, fract(vUv * 4.2 - vec2(0.0, uTime * 2.9))).r;
        float n2 = texture2D(uNoiseTex, fract(vUv * 8.4 + vec2(uTime * 0.5, -uTime * 1.5))).g;

        float bandX = exp(-abs(p.y) * 12.0) * (1.0 - smoothstep(0.42, 0.98, abs(p.x)));
        float bandY = exp(-abs(p.x) * 14.0) * (1.0 - smoothstep(0.16, 0.98, abs(p.y)));
        float dRing = (dist - 0.64) / 0.095;
        float ring = exp(-dRing * dRing) * (0.35 + 0.65 * n);
        float cracks = smoothstep(0.66, 0.94, n2) * (1.0 - smoothstep(0.08, 0.90, dist)) * 0.58;

        float glow = bandX * 1.08 + bandY * 0.88 + ring * 0.42 + cracks;
        vec3 col = mix(vec3(1.28, 0.36, 0.06), vec3(2.75, 2.35, 1.62), clamp(bandX * 0.75 + bandY * 0.62, 0.0, 1.0));
        float a = clamp(glow * uOpacity * 0.60, 0.0, 1.0);
        if (a < 0.008) discard;
        gl_FragColor = vec4(col * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/** Razor-thin cathedral light needle modulated by drifting dust motes. */
export function createGodRayMaterial(noiseTex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uColor: { value: new THREE.Color(0xffe6b0) },
      uNoiseTex: { value: noiseTex },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uColor;
      uniform sampler2D uNoiseTex;
      varying vec2 vUv;

      void main() {
        float across = abs(vUv.x - 0.5) * 2.0;
        float axial = vUv.y;
        float dust = texture2D(uNoiseTex, vec2(vUv.x * 1.6, fract(axial * 2.2 - uTime * 0.65))).r;
        float widthMask = pow(max(0.0, 1.0 - across), 3.6);
        float lenMask = smoothstep(0.0, 0.09, axial) * pow(max(0.0, 1.0 - axial), 2.35);
        float a = clamp(widthMask * lenMask * (0.58 + 0.62 * dust) * uOpacity * 0.30, 0.0, 1.0);
        if (a < 0.006) discard;
        gl_FragColor = vec4(uColor * (1.85 * a), a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/** Cinema-grade anamorphic lens flare streak + chromatic thin shock ring. */
export function createCollisionFlareMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float ringR = 0.12 + uProgress * 0.84;
        float ringW = max(0.026, 0.082 - uProgress * 0.055);
        float dR = (r + 0.018 - ringR) / ringW;
        float dG = (r - ringR) / ringW;
        float dB = (r - 0.018 - ringR) / ringW;
        vec3 ringCol = vec3(exp(-dR * dR) * 1.4, exp(-dG * dG) * 1.05, exp(-dB * dB) * 0.52) * (1.0 - uProgress);

        float hStreak = exp(-abs(p.y) * 30.0) * exp(-abs(p.x) * 2.1) * (1.0 - uProgress * 0.92);
        float vStreak = exp(-abs(p.x) * 38.0) * exp(-abs(p.y) * 4.2) * (1.0 - uProgress * 0.94) * 0.52;
        float core = exp(-r * 13.0) * pow(max(0.0, 1.0 - uProgress), 2.3);

        vec3 col = ringCol + mix(vec3(2.25, 1.05, 0.22), vec3(3.3, 2.95, 2.35), clamp(core + hStreak * 0.6, 0.0, 1.0)) * (hStreak * 1.2 + vStreak + core * 1.7);
        float a = clamp((exp(-dG * dG) + hStreak + vStreak + core * 1.5) * (1.0 - uProgress), 0.0, 1.0);
        if (a < 0.008) discard;
        gl_FragColor = vec4(col * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}
