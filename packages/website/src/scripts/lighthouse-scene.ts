// Low-poly lighthouse scene: a frosted-glass lantern sweeps its beam across
// three islands that stand for the surfaces Mearl reaches (web, desktop, phone).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

type IslandId = 'web' | 'desktop' | 'mobile';

interface Palette {
  fog: string;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  sun: string;
  sunIntensity: number;
  waterDeep: string;
  waterShallow: string;
  rock: string;
  sand: string;
  towerWhite: string;
  towerBlue: string;
  roof: string;
  frame: string;
  screenBase: string;
  screen: string;
  screenGlow: number;
  lamp: string;
  lampIntensity: number;
  beamOpacity: number;
}

const PALETTES: Record<'light' | 'dark', Palette> = {
  light: {
    fog: '#ffffff',
    hemiSky: '#ffffff',
    hemiGround: '#a8cdf5',
    hemiIntensity: 1.48,
    sun: '#fff9ed',
    sunIntensity: 2.25,
    waterDeep: '#4a98ec',
    waterShallow: '#9dd2fc',
    rock: '#9ba9bc',
    sand: '#f3ead8',
    towerWhite: '#ffffff',
    towerBlue: '#4b84e2',
    roof: '#334155',
    frame: '#ffffff',
    screenBase: '#5c93e5',
    screen: '#8bc0ff',
    screenGlow: 0.26,
    lamp: '#ffd984',
    lampIntensity: 4,
    beamOpacity: 0.52,
  },
  dark: {
    fog: '#0b1020',
    hemiSky: '#5b6b9a',
    hemiGround: '#0b1020',
    hemiIntensity: 0.58,
    sun: '#9db4ff',
    sunIntensity: 0.9,
    waterDeep: '#0d1b3a',
    waterShallow: '#1d3a6e',
    rock: '#3a4458',
    sand: '#5b5a62',
    towerWhite: '#d4dce8',
    towerBlue: '#4366a8',
    roof: '#162033',
    frame: '#cbd5e1',
    screenBase: '#1d2d4a',
    screen: '#60a5fa',
    screenGlow: 0.46,
    lamp: '#ffd27a',
    lampIntensity: 14,
    beamOpacity: 0.76,
  },
};

// Placed on a tight arc in front of the camera so every island stays in frame.
const ISLANDS: Array<{ id: IslandId; position: [number, number]; labelHeight: number }> = [
  { id: 'web', position: [3.6, -1.9], labelHeight: 1.95 },
  { id: 'desktop', position: [2.3, 3.9], labelHeight: 1.72 },
  { id: 'mobile', position: [-3.9, 0.9], labelHeight: 1.75 },
];

const BEAM_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vAxisW;
  varying float vWorldY;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorldY = world.y;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vAxisW = normalize(mat3(modelMatrix) * vec3(1.0, 0.0, 0.0));
    vViewDir = normalize(cameraPosition - world.xyz);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const BEAM_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uRoofY;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vAxisW;
  varying float vWorldY;
  void main() {
    // Fade out well before the far end so the beam dissolves instead of stopping at an edge.
    float along = pow(smoothstep(0.0, 1.0, vUv.y), 2.3);
    float startFade = smoothstep(1.0, 0.92, vUv.y);
    // Keep the beam strictly beneath the lantern roof so no glow leaks upward into the sky.
    float roofClip = smoothstep(uRoofY + 0.04, uRoofY - 0.22, vWorldY);
    float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
    // Compensate edge Fresnel as the beam turns toward/away from the camera so it never pops out.
    float sideView = length(cross(normalize(vAxisW), normalize(vViewDir)));
    float softEdge = pow(clamp(ndv / mix(0.28, 1.0, sideView), 0.0, 1.0), 1.65);
    float angleFade = mix(0.4, 1.0, smoothstep(0.08, 0.45, sideView));
    gl_FragColor = vec4(uColor, along * startFade * roofClip * softEdge * angleFade * uOpacity);
  }
`;

function flat(color: string, extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    flatShading: true,
    roughness: 0.85,
    metalness: 0,
    ...extra,
  });
}

function enableShadows(object: THREE.Object3D, cast = true, receive = true) {
  object.traverse(child => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

/** Squashed low-poly rock with slight vertex jitter so it reads as hand-made. */
function rockGeometry(radius: number, squash: number, seed: number) {
  const geometry = new THREE.DodecahedronGeometry(radius, 1);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const random = mulberry32(seed);
  const cache = new Map<string, number>();
  for (let i = 0; i < position.count; i += 1) {
    const key = `${position.getX(i).toFixed(3)},${position.getY(i).toFixed(3)},${position.getZ(i).toFixed(3)}`;
    let jitter = cache.get(key);
    if (jitter === undefined) {
      jitter = 0.86 + random() * 0.24;
      cache.set(key, jitter);
    }
    position.setXYZ(
      i,
      position.getX(i) * jitter,
      position.getY(i) * squash * jitter,
      position.getZ(i) * jitter,
    );
  }
  geometry.computeVertexNormals();
  return geometry;
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function mountLighthouseScene(container: HTMLElement): void {
  const canvas = document.createElement('canvas');
  canvas.className = 'lighthouse-canvas';
  container.prepend(canvas);

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'default',
    });
  } catch {
    canvas.remove();
    return;
  }
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Static sun, tower, and islands: bake the shadow map once instead of re-rendering it every frame.
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#ffffff', 16, 34);

  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
  const cameraBase = new THREE.Vector3(10.8, 7.0, 13.8);
  // Full-card desktop layout aims left of the lighthouse so the diorama sits cleanly in the right half.
  const lookCentered = new THREE.Vector3(0.05, 1.55, 0.85);
  const lookShifted = new THREE.Vector3(-3.3, 1.6, 3.2);
  const lookTarget = lookCentered.clone();

  // Lighting
  const hemi = new THREE.HemisphereLight('#ffffff', '#9fb3cc', 1.4);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff4e0', 2.4);
  sun.position.set(-8, 14, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -10;
  sun.shadow.camera.right = 10;
  sun.shadow.camera.top = 10;
  sun.shadow.camera.bottom = -10;
  sun.shadow.bias = -0.0008;
  sun.shadow.radius = 4;
  scene.add(sun);

  // Ocean: indexed plane with GPU-side wave displacement and per-pixel shoreline surf (zero CPU vertex uploads).
  const oceanGeometry = new THREE.PlaneGeometry(88, 88, 56, 56);
  oceanGeometry.rotateX(-Math.PI / 2);
  const oceanPositions = oceanGeometry.attributes.position as THREE.BufferAttribute;
  const oceanVertexCount = oceanPositions.count;
  const oceanColors = new Float32Array(oceanVertexCount * 3);
  oceanGeometry.setAttribute('color', new THREE.BufferAttribute(oceanColors, 3));
  const oceanUniforms = {
    uTime: { value: 0 },
    uWaveShore: { value: 0 },
    uDark: { value: 0 },
  };
  const oceanMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.28,
    metalness: 0.04,
    transparent: true,
    opacity: 0.96,
  });
  oceanMaterial.onBeforeCompile = shader => {
    shader.uniforms.uTime = oceanUniforms.uTime;
    shader.uniforms.uWaveShore = oceanUniforms.uWaveShore;
    shader.uniforms.uDark = oceanUniforms.uDark;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uTime;\nvarying vec3 vOceanWorld;',
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        transformed.y +=
          sin(transformed.x * 0.42 + uTime * 0.9) * 0.11 +
          cos(transformed.z * 0.37 + uTime * 0.7) * 0.1 +
          sin((transformed.x + transformed.z) * 0.8 + uTime * 1.3) * 0.035;
        vOceanWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        `,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uTime;
        uniform float uWaveShore;
        uniform float uDark;
        varying vec3 vOceanWorld;

        float oceanHash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float oceanNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(oceanHash(i), oceanHash(i + vec2(1.0, 0.0)), f.x),
            mix(oceanHash(i + vec2(0.0, 1.0)), oceanHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        `,
      )
      .replace(
        '#include <dithering_fragment>',
        /* glsl */ `
        if (uWaveShore > 0.5) {
          float across = vOceanWorld.x * 0.6 - vOceanWorld.z * 0.8;
          float along = vOceanWorld.x * 0.8 + vOceanWorld.z * 0.6;
          // Organic, varying shoreline surge driven by low-frequency noise + incommensurate swells.
          float swellNoise = oceanNoise(vec2(along * 0.16 - uTime * 0.11, uTime * 0.14)) - 0.5;
          float tide = sin(uTime * 0.52) * 0.52 + sin(uTime * 0.24 + 1.3) * 0.36;
          float lobe1 = sin(along * 0.34 - uTime * 0.86) * 0.72;
          float lobe2 = sin(along * 0.74 + uTime * 0.58) * 0.34;
          float shore = -5.2 + tide + lobe1 + lobe2 + swellNoise * 1.45;
          float dist = across - shore;

          // Vary leading foam width and density organically so waves look patchy rather than uniform.
          float edgeSize = oceanNoise(vec2(along * 0.42 - uTime * 0.18, uTime * 0.16));
          float edgeStrength = oceanNoise(vec2(along * 0.68 + uTime * 0.22, uTime * 0.21 + 4.7));
          float foamWidth = mix(0.18, 0.58, edgeSize);
          float foamMain = exp(-pow((dist - foamWidth * 0.85) / foamWidth, 2.0)) * mix(0.24, 0.88, edgeStrength);

          // Two irregular shoreward wave trains with randomized widths, spacing, and patchiness.
          float warp = oceanNoise(vec2(along * 0.22 - uTime * 0.09, dist * 0.18 + uTime * 0.12));
          float phaseA = fract(uTime * 0.15 + dist * 0.21 + warp * 0.42);
          float widthA = mix(0.045, 0.13, oceanNoise(vec2(along * 0.31 + 3.1, dist * 0.15 + uTime * 0.1)));
          float patchA = smoothstep(0.26, 0.78, oceanNoise(vec2(along * 0.28 - uTime * 0.14, dist * 0.26 + uTime * 0.19)));
          float waveA = exp(-pow((phaseA - 0.5) / widthA, 2.0)) * patchA * 0.36;

          float phaseB = fract(uTime * 0.11 + dist * 0.14 + (1.0 - warp) * 0.38 + 0.37);
          float patchB = smoothstep(0.32, 0.82, oceanNoise(vec2(along * 0.2 + 8.4, dist * 0.22 + uTime * 0.13)));
          float waveB = exp(-pow((phaseB - 0.5) / 0.11, 2.0)) * patchB * 0.24;

          float trailZone = smoothstep(0.35, 1.55, dist) * (1.0 - smoothstep(2.0, 6.2, dist));
          float foamTrail = (waveA + waveB) * trailZone;

          if (uDark < 0.5) {
            float shoreAlpha = smoothstep(-0.35, 1.75, dist);
            float foam = clamp(foamMain + foamTrail, 0.0, 0.84);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), foam * shoreAlpha);
            gl_FragColor.a *= shoreAlpha;
          } else {
            float shoreAlpha = smoothstep(-1.2, 3.6, dist);
            float nearCam = smoothstep(-12.0, 2.0, along);
            float shimmer = clamp((foamMain * 0.12 + foamTrail * 0.14) * nearCam, 0.0, 0.18);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.58, 0.76, 1.0), shimmer * shoreAlpha);
            gl_FragColor.a *= shoreAlpha;
          }
        }
        #include <dithering_fragment>
        `,
      );
  };
  const ocean = new THREE.Mesh(oceanGeometry, oceanMaterial);
  ocean.receiveShadow = true;
  scene.add(ocean);

  function paintOcean(palette: Palette) {
    const deep = new THREE.Color(palette.waterDeep);
    const shallow = new THREE.Color(palette.waterShallow);
    const tmp = new THREE.Color();
    for (let i = 0; i < oceanVertexCount; i += 1) {
      const x = oceanPositions.getX(i);
      const z = oceanPositions.getZ(i);
      const nearIsland = Math.min(
        Math.hypot(x, z) / 4.2,
        ...ISLANDS.map(island => Math.hypot(x - island.position[0], z - island.position[1]) / 2.2),
      );
      tmp.copy(shallow).lerp(deep, THREE.MathUtils.clamp(nearIsland - 0.6, 0, 1));
      oceanColors[i * 3] = tmp.r;
      oceanColors[i * 3 + 1] = tmp.g;
      oceanColors[i * 3 + 2] = tmp.b;
    }
    (oceanGeometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  function isSideBySide() {
    return window.innerWidth > 1020;
  }

  function animateOcean(time: number) {
    oceanUniforms.uTime.value = time;
    oceanUniforms.uWaveShore.value = isSideBySide() ? 1 : 0;
  }

  // Main island
  const rockMaterial = flat('#8e9aae');
  const sandMaterial = flat('#ece2cc');
  const mainIsland = new THREE.Group();
  const mainRock = new THREE.Mesh(rockGeometry(2.3, 0.42, 7), rockMaterial);
  mainRock.position.y = 0.05;
  const mainTop = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.9, 0.32, 9), sandMaterial);
  mainTop.position.y = 0.72;
  mainIsland.add(mainRock, mainTop);
  enableShadows(mainIsland);
  scene.add(mainIsland);

  // Lighthouse tower
  const towerWhite = flat('#ffffff', { roughness: 0.6 });
  const towerBlue = flat('#4b84e2', { roughness: 0.62 });
  const roofMaterial = flat('#334155', { roughness: 0.52, metalness: 0.16 });
  const lighthouse = new THREE.Group();
  lighthouse.position.y = 0.88;
  const towerHeight = 3.3;
  const bands = 5;
  for (let i = 0; i < bands; i += 1) {
    const h = towerHeight / bands;
    const r0 = THREE.MathUtils.lerp(0.68, 0.44, i / bands);
    const r1 = THREE.MathUtils.lerp(0.68, 0.44, (i + 1) / bands);
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(r1, r0, h, 12),
      i % 2 === 0 ? towerWhite : towerBlue,
    );
    band.position.y = h * i + h / 2;
    lighthouse.add(band);
  }
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.42, 0.1), roofMaterial);
  door.position.set(0.18, 0.21, 0.62);
  door.rotation.y = 0.28;
  lighthouse.add(door);

  const gallery = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.6, 0.1, 14), roofMaterial);
  gallery.position.y = towerHeight + 0.05;
  lighthouse.add(gallery);
  for (let i = 0; i < 14; i += 1) {
    const angle = (i / 14) * Math.PI * 2;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.22, 0.035), roofMaterial);
    post.position.set(Math.cos(angle) * 0.62, towerHeight + 0.2, Math.sin(angle) * 0.62);
    lighthouse.add(post);
  }
  const rail = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.018, 4, 28), roofMaterial);
  rail.rotation.x = Math.PI / 2;
  rail.position.y = towerHeight + 0.31;
  lighthouse.add(rail);

  const lanternBase = towerHeight + 0.1;
  const glass = new THREE.Mesh(
    new THREE.CylinderGeometry(0.36, 0.36, 0.56, 10, 1, true),
    new THREE.MeshPhysicalMaterial({
      color: '#e8f1ff',
      flatShading: true,
      roughness: 0.22,
      clearcoat: 0.9,
      clearcoatRoughness: 0.18,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  glass.position.y = lanternBase + 0.28;
  lighthouse.add(glass);
  for (let i = 0; i < 5; i += 1) {
    const angle = (i / 5) * Math.PI * 2;
    const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.56, 0.03), roofMaterial);
    mullion.position.set(Math.cos(angle) * 0.36, lanternBase + 0.28, Math.sin(angle) * 0.36);
    lighthouse.add(mullion);
  }
  const lampMaterial = new THREE.MeshBasicMaterial({ color: '#ffd88a' });
  const lamp = new THREE.Mesh(new THREE.IcosahedronGeometry(0.15, 1), lampMaterial);
  lamp.position.y = lanternBase + 0.28;
  lighthouse.add(lamp);
  const lampLight = new THREE.PointLight('#ffd27a', 4, 9, 1.6);
  lampLight.position.copy(lamp.position);
  lighthouse.add(lampLight);

  const roof = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.46, 10), roofMaterial);
  roof.position.y = lanternBase + 0.56 + 0.23;
  lighthouse.add(roof);
  const finial = new THREE.Mesh(new THREE.IcosahedronGeometry(0.06, 0), roofMaterial);
  finial.position.y = roof.position.y + 0.28;
  lighthouse.add(finial);

  enableShadows(lighthouse);
  glass.castShadow = false;
  lamp.castShadow = false;
  scene.add(lighthouse);

  // Single rotating light beam sweeping across the three surface islands.
  const beamLength = 7.4;
  const beamGeometry = new THREE.ConeGeometry(1.0, beamLength, 40, 1, true);
  beamGeometry.translate(0, -beamLength / 2, 0);
  beamGeometry.rotateZ(Math.PI / 2);
  const beamMaterial = new THREE.ShaderMaterial({
    vertexShader: BEAM_VERTEX,
    fragmentShader: BEAM_FRAGMENT,
    uniforms: {
      uColor: { value: new THREE.Color('#ffe7a3') },
      uOpacity: { value: 0.52 },
      uRoofY: { value: lighthouse.position.y + lanternBase + 0.54 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    blending: THREE.NormalBlending,
  });
  const beamPivot = new THREE.Group();
  beamPivot.position.set(0, lighthouse.position.y + lamp.position.y, 0);
  const tilt = new THREE.Group();
  tilt.rotation.z = -0.36;
  const cone = new THREE.Mesh(beamGeometry, beamMaterial);
  cone.frustumCulled = false;
  cone.renderOrder = 2;
  tilt.add(cone);
  beamPivot.add(tilt);
  scene.add(beamPivot);

  // Surface islands (avoid MeshPhysicalMaterial transmission so WebGL keeps a single render pass).
  const frameMaterial = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0.36,
    clearcoat: 0.65,
    clearcoatRoughness: 0.28,
  });
  // Soft radial glow used under islands when the beam passes.
  const haloCanvas = document.createElement('canvas');
  haloCanvas.width = haloCanvas.height = 128;
  const haloContext = haloCanvas.getContext('2d');
  if (haloContext) {
    const gradient = haloContext.createRadialGradient(64, 64, 18, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.45, 'rgba(255,255,255,0.45)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    haloContext.fillStyle = gradient;
    haloContext.fillRect(0, 0, 128, 128);
  }
  const haloTexture = new THREE.CanvasTexture(haloCanvas);
  haloTexture.colorSpace = THREE.SRGBColorSpace;

  // Soft glow around the lantern so the beams emerge from light rather than a hard cone tip.
  const lampGlowMaterial = new THREE.SpriteMaterial({
    map: haloTexture,
    color: '#ffd88a',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    opacity: 0.55,
  });
  const lampGlow = new THREE.Sprite(lampGlowMaterial);
  lampGlow.scale.setScalar(1.02);
  lampGlow.position.set(beamPivot.position.x, beamPivot.position.y - 0.05, beamPivot.position.z);
  lampGlow.renderOrder = 3;
  scene.add(lampGlow);

  const islandState: Array<{
    id: IslandId;
    angle: number;
    screen: THREE.MeshStandardMaterial;
    halo: THREE.Mesh;
    anchor: THREE.Vector3;
    lit: number;
  }> = [];

  function deviceFor(id: IslandId, screen: THREE.MeshStandardMaterial) {
    const device = new THREE.Group();
    if (id === 'web') {
      const body = new THREE.Mesh(new RoundedBoxGeometry(1.5, 1.02, 0.08, 3, 0.06), frameMaterial);
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 0.74), screen);
      panel.position.set(0, -0.08, 0.045);
      device.add(body, panel);
      ['#f87171', '#fbbf24', '#34d399'].forEach((color, index) => {
        const dot = new THREE.Mesh(
          new THREE.CircleGeometry(0.03, 10),
          new THREE.MeshBasicMaterial({ color }),
        );
        dot.position.set(-0.64 + index * 0.09, 0.4, 0.045);
        device.add(dot);
      });
      device.position.y = 0.62;
    } else if (id === 'desktop') {
      const body = new THREE.Mesh(new RoundedBoxGeometry(1.36, 0.86, 0.08, 3, 0.05), frameMaterial);
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.24, 0.74), screen);
      panel.position.z = 0.045;
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.32, 8), frameMaterial);
      neck.position.y = -0.58;
      const foot = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.05, 0.3, 2, 0.02), frameMaterial);
      foot.position.y = -0.75;
      device.add(body, panel, neck, foot);
      device.position.y = 0.98;
    } else {
      const body = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.98, 0.07, 3, 0.07), frameMaterial);
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.86), screen);
      panel.position.z = 0.04;
      device.add(body, panel);
      device.position.y = 0.66;
    }
    return device;
  }

  function screenTextureFor(id: IslandId) {
    const c = document.createElement('canvas');
    c.width = id === 'mobile' ? 128 : 256;
    c.height = id === 'mobile' ? 256 : 160;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#d6e3f5';
      ctx.fillRect(0, 0, c.width, c.height);
      const rr = (x: number, y: number, w: number, h: number, r: number, fill: string) => {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, r);
        ctx.fill();
      };
      if (id === 'web') {
        rr(14, 14, 228, 22, 6, 'rgba(255,255,255,0.45)');
        rr(14, 46, 68, 98, 8, 'rgba(255,255,255,0.28)');
        rr(92, 46, 150, 44, 8, 'rgba(255,255,255,0.38)');
        rr(92, 100, 70, 44, 8, 'rgba(255,255,255,0.26)');
        rr(172, 100, 70, 44, 8, 'rgba(255,255,255,0.26)');
      } else if (id === 'desktop') {
        rr(14, 14, 52, 132, 8, 'rgba(255,255,255,0.24)');
        rr(76, 14, 166, 28, 7, 'rgba(255,255,255,0.4)');
        rr(76, 52, 166, 38, 8, 'rgba(255,255,255,0.3)');
        rr(76, 100, 110, 46, 8, 'rgba(255,255,255,0.24)');
        rr(196, 100, 46, 46, 8, 'rgba(255,255,255,0.34)');
      } else {
        rr(40, 14, 48, 10, 5, 'rgba(255,255,255,0.3)');
        rr(14, 38, 100, 56, 10, 'rgba(255,255,255,0.4)');
        rr(14, 106, 100, 38, 9, 'rgba(255,255,255,0.3)');
        rr(14, 154, 100, 38, 9, 'rgba(255,255,255,0.26)');
        rr(14, 202, 100, 38, 9, 'rgba(255,255,255,0.22)');
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  ISLANDS.forEach(({ id, position, labelHeight }, index) => {
    const group = new THREE.Group();
    group.position.set(position[0], 0, position[1]);
    const rock = new THREE.Mesh(rockGeometry(1.05, 0.38, 13 + index * 5), rockMaterial);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.9, 0.18, 8), sandMaterial);
    top.position.y = 0.3;
    group.add(rock, top);

    const screenTex = screenTextureFor(id);
    const screen = new THREE.MeshStandardMaterial({
      color: '#5373a4',
      map: screenTex,
      emissive: new THREE.Color('#7ca7e6'),
      emissiveMap: screenTex,
      emissiveIntensity: 0.24,
      roughness: 0.42,
    });
    const device = deviceFor(id, screen);
    device.position.y += 0.08;
    group.add(device);
    enableShadows(group);

    const halo = new THREE.Mesh(
      new THREE.CircleGeometry(1.9, 40),
      new THREE.MeshBasicMaterial({
        color: '#ffe7a3',
        map: haloTexture,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.16;
    group.add(halo);

    scene.add(group);
    // Face the device towards the default camera position.
    device.lookAt(cameraBase.x, device.getWorldPosition(new THREE.Vector3()).y, cameraBase.z);
    device.rotation.x = 0;
    islandState.push({
      id,
      angle: Math.atan2(-position[1], position[0]),
      screen,
      halo,
      anchor: new THREE.Vector3(position[0], labelHeight, position[1]),
      lit: 0,
    });
  });

  // Labels (HTML overlay)
  const labels = new Map<IslandId, HTMLElement>();
  container.querySelectorAll<HTMLElement>('[data-island]').forEach(node => {
    labels.set(node.dataset.island as IslandId, node);
  });

  // Theme
  function applyPalette() {
    const dark = document.documentElement.dataset.theme === 'dark';
    const palette = PALETTES[dark ? 'dark' : 'light'];
    oceanUniforms.uDark.value = dark ? 1 : 0;
    renderer.toneMappingExposure = dark ? 1.05 : 1.06;
    const fog = scene.fog as THREE.Fog;
    fog.color.set(palette.fog);
    fog.near = 16;
    fog.far = 34;
    hemi.color.set(palette.hemiSky);
    hemi.groundColor.set(palette.hemiGround);
    hemi.intensity = palette.hemiIntensity;
    sun.color.set(palette.sun);
    sun.intensity = palette.sunIntensity;
    rockMaterial.color.set(palette.rock);
    sandMaterial.color.set(palette.sand);
    towerWhite.color.set(palette.towerWhite);
    towerBlue.color.set(palette.towerBlue);
    roofMaterial.color.set(palette.roof);
    frameMaterial.color.set(palette.frame);
    lampMaterial.color.set(palette.lamp);
    lampLight.color.set(palette.lamp);
    lampLight.intensity = palette.lampIntensity;
    beamMaterial.uniforms.uOpacity.value = palette.beamOpacity;
    lampGlowMaterial.color.set(palette.lamp);
    baseGlowOpacity = dark ? 0.85 : 0.5;
    lampGlowMaterial.opacity = baseGlowOpacity;
    islandState.forEach(island => {
      island.screen.color.set(palette.screenBase);
      island.screen.emissive.set(palette.screen);
    });
    paintOcean(palette);
    currentPalette = palette;
  }
  let currentPalette = PALETTES.light;
  let baseGlowOpacity = 0.5;
  applyPalette();

  // Size
  function resize() {
    const rect = container.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Pull back on narrow containers so all islands stay in frame.
    camera.fov = camera.aspect < 1 ? 34 / Math.max(0.62, camera.aspect) : 34;
    camera.updateProjectionMatrix();
    lookTarget.copy(isSideBySide() ? lookShifted : lookCentered);
    oceanUniforms.uWaveShore.value = isSideBySide() ? 1 : 0;
  }
  resize();
  new ResizeObserver(() => {
    resize();
    if (!running) renderFrame(lastTime);
  }).observe(container);

  // Pointer parallax
  const pointer = new THREE.Vector2();
  const pointerTarget = new THREE.Vector2();
  container.addEventListener('pointermove', event => {
    const rect = container.getBoundingClientRect();
    pointerTarget.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      ((event.clientY - rect.top) / rect.height) * 2 - 1,
    );
  });
  container.addEventListener('pointerleave', () => pointerTarget.set(0, 0));

  const projected = new THREE.Vector3();
  function renderFrame(time: number) {
    lastTime = time;
    const t = time / 1000;
    pointer.lerp(pointerTarget, 0.06);
    camera.position.set(
      cameraBase.x + pointer.x * 1.1,
      cameraBase.y - pointer.y * 0.6,
      cameraBase.z - pointer.x * 0.6,
    );
    camera.lookAt(lookTarget);

    animateOcean(reducedMotion ? 0 : t);
    const beamAngle = reducedMotion ? islandState[1].angle : t * 0.68;
    beamPivot.rotation.y = beamAngle;
    lamp.scale.setScalar(1 + Math.sin(t * 3) * 0.04);
    // Swell the lantern glow smoothly when the beam sweeps directly toward the camera.
    const camAngle = Math.atan2(-camera.position.z, camera.position.x);
    const camDelta = beamAngle - camAngle;
    const camAlign = Math.pow(Math.max(0, Math.cos(camDelta)), 6);
    lampGlow.scale.setScalar(1.02 + Math.sin(t * 3) * 0.03 + camAlign * 0.28);
    lampGlowMaterial.opacity = Math.min(0.95, baseGlowOpacity + camAlign * 0.32);

    islandState.forEach(island => {
      const delta = beamAngle - island.angle;
      const diff = Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)));
      const target = Math.max(0, 1 - diff / 0.46);
      island.lit = reducedMotion ? target : THREE.MathUtils.lerp(island.lit, target, 0.12);
      island.screen.emissiveIntensity = currentPalette.screenGlow + island.lit * 0.95;
      (island.halo.material as THREE.MeshBasicMaterial).opacity = island.lit * 0.55;

      const label = labels.get(island.id);
      if (label) {
        projected.copy(island.anchor).project(camera);
        label.style.transform = `translate(-50%, -100%) translate(${((projected.x + 1) / 2) * container.clientWidth}px, ${((1 - projected.y) / 2) * container.clientHeight}px)`;
        label.classList.toggle('is-lit', island.lit > 0.35);
      }
    });

    renderer.render(scene, camera);
  }

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let running = false;
  let visible = false;
  let lastTime = 0;
  let frame = 0;

  function loop(time: number) {
    renderFrame(time);
    frame = requestAnimationFrame(loop);
  }
  function start() {
    if (running || reducedMotion) return;
    running = true;
    frame = requestAnimationFrame(loop);
  }
  function stop() {
    running = false;
    cancelAnimationFrame(frame);
  }

  new IntersectionObserver(
    entries => {
      visible = entries[0]?.isIntersecting ?? false;
      if (visible && !document.hidden) start();
      else stop();
    },
    { threshold: 0.01 },
  ).observe(container);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else if (visible) start();
  });

  new MutationObserver(() => {
    applyPalette();
    if (!running) renderFrame(lastTime);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  renderFrame(0);
  container.classList.add('is-ready');
}
