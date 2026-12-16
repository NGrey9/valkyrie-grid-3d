import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Clock,
  Crosshair,
  Eye,
  Layers,
  Map as MapIcon,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import {
  ARENA_HALF,
  ARENA_SIZE,
  clamp,
  computeElevationRange,
  computeViewBearing,
  formatClockSec,
  formatLabel,
  formatMeters,
  formatSignedPct,
  getCategoryMeta,
  mapToArenaCoords,
  safeNumber,
} from '../lib/spatial';
import type {
  CameraPreset,
  ClockPhaseFilter,
  FocusTarget,
  LayerVisibility,
  MapBounds,
  SniperDuel,
  UtilityCluster,
  UtilityEvent,
} from '../types/api';
import { TacticalMapSvgFallback } from './TacticalMapSvgFallback';

export interface TacticalMap3DProps {
  mapName: string;
  bounds: MapBounds;
  clusters: UtilityCluster[];
  utilityEvents: UtilityEvent[];
  sniperDuels: SniperDuel[];
  layers: LayerVisibility;
  onToggleLayer: (layer: keyof LayerVisibility) => void;
  clockPhase: ClockPhaseFilter;
  onChangeClockPhase: (phase: ClockPhaseFilter) => void;
  maxClockSec: number;
  onChangeMaxClockSec: (sec: number) => void;
  selectedClusterId: string | null;
  selectedSniperId: string | null;
  focusTarget: FocusTarget | null;
  onSelectCluster: (cluster: UtilityCluster) => void;
  onSelectSniperDuel: (duel: SniperDuel) => void;
  onClearFocus: () => void;
}

interface HoverInfo {
  title: string;
  subtitle: string;
  metric: string;
  accent: string;
}

interface CameraOrbitState {
  azimuth: number;
  targetAzimuth: number;
  polar: number;
  targetPolar: number;
  distance: number;
  targetDistance: number;
  panX: number;
  targetPanX: number;
  panZ: number;
  targetPanZ: number;
}

const PHASE_OPTIONS: ReadonlyArray<{ value: ClockPhaseFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'buy_phase', label: 'Buy Phase' },
  { value: 'early', label: '0–25s Early' },
  { value: 'mid', label: '25–60s Mid' },
  { value: 'late', label: '60s+ Late' },
];

const DEFAULT_3D_CAMERA: Omit<CameraOrbitState, 'azimuth' | 'polar' | 'distance' | 'panX' | 'panZ'> = {
  targetAzimuth: 0.24,
  targetPolar: 0.84,
  targetDistance: 24.5,
  targetPanX: 0,
  targetPanZ: 0,
};

const DEFAULT_2D_CAMERA: Omit<CameraOrbitState, 'azimuth' | 'polar' | 'distance' | 'panX' | 'panZ'> = {
  targetAzimuth: 0,
  targetPolar: 0.06,
  targetDistance: 25.5,
  targetPanX: 0,
  targetPanZ: 0,
};

function disposeMaterial(mat: THREE.Material): void {
  const textured = mat as THREE.Material & {
    map?: THREE.Texture | null;
    emissiveMap?: THREE.Texture | null;
    alphaMap?: THREE.Texture | null;
  };
  textured.map?.dispose();
  textured.emissiveMap?.dispose();
  textured.alphaMap?.dispose();
  mat.dispose();
}

function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh | THREE.Line | THREE.Points;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        for (const m of mesh.material) {
          disposeMaterial(m);
        }
      } else {
        disposeMaterial(mesh.material);
      }
    }
    if (obj instanceof THREE.InstancedMesh) {
      obj.dispose();
    }
  });
}

function clearGroup(group: THREE.Group): void {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    disposeObject3D(child);
  }
}

function createSectorLabelSprite(text: string, isCenter: boolean): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = `700 ${isCenter ? 62 : 54}px "Space Grotesk", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isCenter ? 'rgba(56, 189, 248, 0.34)' : 'rgba(148, 163, 184, 0.28)';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  const geo = new THREE.PlaneGeometry(3.2, 1.6);
  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function buildStaticArena(parent: THREE.Group): void {
  // Base dark tactical floor
  const floorGeo = new THREE.PlaneGeometry(ARENA_SIZE + 1.4, ARENA_SIZE + 1.4);
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x091122,
    roughness: 0.88,
    metalness: 0.14,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.y = -0.02;
  parent.add(floorMesh);

  // Outer perimeter glowing frame
  const framePts: number[] = [
    -ARENA_HALF, 0.02, -ARENA_HALF, ARENA_HALF, 0.02, -ARENA_HALF,
    ARENA_HALF, 0.02, -ARENA_HALF, ARENA_HALF, 0.02, ARENA_HALF,
    ARENA_HALF, 0.02, ARENA_HALF, -ARENA_HALF, 0.02, ARENA_HALF,
    -ARENA_HALF, 0.02, ARENA_HALF, -ARENA_HALF, 0.02, -ARENA_HALF,
  ];
  const frameGeo = new THREE.BufferGeometry();
  frameGeo.setAttribute('position', new THREE.Float32BufferAttribute(framePts, 3));
  const frameMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.62,
  });
  parent.add(new THREE.LineSegments(frameGeo, frameMat));

  // Fine tactical grid + crisp border ticks
  const divisions = 10;
  const step = ARENA_SIZE / divisions;
  const minorPts: number[] = [];
  const majorPts: number[] = [];
  const tickPts: number[] = [];

  for (let i = 0; i <= divisions; i += 1) {
    const coord = -ARENA_HALF + i * step;
    const isMid = i === divisions / 2;
    const target = isMid ? majorPts : minorPts;
    if (i > 0 && i < divisions) {
      target.push(coord, 0.01, -ARENA_HALF, coord, 0.01, ARENA_HALF);
      target.push(-ARENA_HALF, 0.01, coord, ARENA_HALF, 0.01, coord);
    }
    // Perimeter ticks on all 4 edges
    tickPts.push(coord, 0.02, -ARENA_HALF - 0.32, coord, 0.02, -ARENA_HALF);
    tickPts.push(coord, 0.02, ARENA_HALF, coord, 0.02, ARENA_HALF + 0.32);
    tickPts.push(-ARENA_HALF - 0.32, 0.02, coord, -ARENA_HALF, 0.02, coord);
    tickPts.push(ARENA_HALF, 0.02, coord, ARENA_HALF + 0.32, 0.02, coord);
  }

  const minorGeo = new THREE.BufferGeometry();
  minorGeo.setAttribute('position', new THREE.Float32BufferAttribute(minorPts, 3));
  parent.add(
    new THREE.LineSegments(
      minorGeo,
      new THREE.LineBasicMaterial({ color: 0x1e3a5f, transparent: true, opacity: 0.45 }),
    ),
  );

  const majorGeo = new THREE.BufferGeometry();
  majorGeo.setAttribute('position', new THREE.Float32BufferAttribute(majorPts, 3));
  parent.add(
    new THREE.LineSegments(
      majorGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.32 }),
    ),
  );

  const tickGeo = new THREE.BufferGeometry();
  tickGeo.setAttribute('position', new THREE.Float32BufferAttribute(tickPts, 3));
  parent.add(
    new THREE.LineSegments(
      tickGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72 }),
    ),
  );

  // Sector quadrant decals (NW, NE, MID, SW, SE)
  const sectors: ReadonlyArray<{ label: string; x: number; z: number; center: boolean }> = [
    { label: 'NW', x: -ARENA_HALF * 0.72, z: -ARENA_HALF * 0.74, center: false },
    { label: 'NE', x: ARENA_HALF * 0.72, z: -ARENA_HALF * 0.74, center: false },
    { label: 'MID', x: 0, z: 0, center: true },
    { label: 'SW', x: -ARENA_HALF * 0.72, z: ARENA_HALF * 0.74, center: false },
    { label: 'SE', x: ARENA_HALF * 0.72, z: ARENA_HALF * 0.74, center: false },
  ];

  for (const sec of sectors) {
    const labelMesh = createSectorLabelSprite(sec.label, sec.center);
    labelMesh.position.set(sec.x, 0.03, sec.z);
    parent.add(labelMesh);
  }
}

export function TacticalMap3D({
  mapName,
  bounds,
  clusters,
  utilityEvents,
  sniperDuels,
  layers,
  onToggleLayer,
  clockPhase,
  onChangeClockPhase,
  maxClockSec,
  onChangeMaxClockSec,
  selectedClusterId,
  selectedSniperId,
  focusTarget,
  onSelectCluster,
  onSelectSniperDuel,
  onClearFocus,
}: TacticalMap3DProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);

  const [fallbackReason, setFallbackReason] = useState<'unavailable' | 'context_lost' | null>(
    null,
  );
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('3d');
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);

  const zRange = useMemo(
    () => computeElevationRange(utilityEvents, clusters),
    [utilityEvents, clusters],
  );

  // Persistent Three.js scene references (never torn down on filter/data updates)
  const sceneRefs = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    elevationGroup: THREE.Group;
    clustersGroup: THREE.Group;
    castsGroup: THREE.Group;
    duelsGroup: THREE.Group;
    focusGroup: THREE.Group;
    interactiveMeshes: THREE.Object3D[];
    focusPulseRing: THREE.Mesh | null;
    focusBeam: THREE.Mesh | null;
  } | null>(null);

  const orbitRef = useRef<CameraOrbitState>({
    azimuth: DEFAULT_3D_CAMERA.targetAzimuth,
    polar: DEFAULT_3D_CAMERA.targetPolar,
    distance: DEFAULT_3D_CAMERA.targetDistance,
    panX: 0,
    panZ: 0,
    ...DEFAULT_3D_CAMERA,
  });

  const parallaxRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const callbacksRef = useRef({ onSelectCluster, onSelectSniperDuel });
  callbacksRef.current = { onSelectCluster, onSelectSniperDuel };

  // Reset camera pan cleanly when switching maps
  useEffect(() => {
    orbitRef.current.targetPanX = 0;
    orbitRef.current.targetPanZ = 0;
    if (canvasElRef.current) {
      canvasElRef.current.setAttribute(
        'aria-label',
        `${formatLabel(mapName)} interactive 3D tactical map`,
      );
    }
  }, [mapName]);

  // Smoothly pan camera target when focusTarget changes (independent of zRange)
  useEffect(() => {
    if (!focusTarget) return;
    const pt = mapToArenaCoords(focusTarget.coords, bounds);
    orbitRef.current.targetPanX = clamp(pt.x * 0.65, -ARENA_HALF * 0.75, ARENA_HALF * 0.75);
    orbitRef.current.targetPanZ = clamp(pt.z * 0.65, -ARENA_HALF * 0.75, ARENA_HALF * 0.75);
    if (orbitRef.current.targetDistance > 20) {
      orbitRef.current.targetDistance = 18.5;
    }
  }, [focusTarget, bounds]);

  const applyCameraPreset = useCallback((preset: CameraPreset) => {
    setCameraPreset(preset);
    const target = preset === '2d' ? DEFAULT_2D_CAMERA : DEFAULT_3D_CAMERA;
    orbitRef.current.targetAzimuth = target.targetAzimuth;
    orbitRef.current.targetPolar = target.targetPolar;
    orbitRef.current.targetDistance = target.targetDistance;
  }, []);

  const handleResetView = useCallback(() => {
    const target = cameraPreset === '2d' ? DEFAULT_2D_CAMERA : DEFAULT_3D_CAMERA;
    orbitRef.current.targetAzimuth = target.targetAzimuth;
    orbitRef.current.targetPolar = target.targetPolar;
    orbitRef.current.targetDistance = target.targetDistance;
    orbitRef.current.targetPanX = 0;
    orbitRef.current.targetPanZ = 0;
    parallaxRef.current.x = 0;
    parallaxRef.current.y = 0;
    onClearFocus();
  }, [cameraPreset, onClearFocus]);

  // Mount single persistent WebGLRenderer & animation loop
  useEffect(() => {
    if (fallbackReason !== null) {
      return undefined;
    }

    const stage = stageRef.current;
    const canvasHost = canvasHostRef.current;
    if (!stage || !canvasHost) {
      return undefined;
    }

    // Imperatively create a fresh <canvas> per effect mount so React 19 <StrictMode>
    // unmount + remount never inherits a previously force-lost WebGL context.
    const canvas = document.createElement('canvas');
    canvas.className = 'webgl-canvas';
    canvas.dataset.testid = 'tactical-map-webgl-canvas';
    canvas.setAttribute('aria-label', `${formatLabel(mapName)} interactive 3D tactical map`);

    // Probe WebGL support safely BEFORE instantiating THREE.WebGLRenderer
    // so non-WebGL runtimes (e.g. jsdom) fall back cleanly with 0 console errors.
    const hasWebGLApi =
      typeof window !== 'undefined' &&
      ('WebGL2RenderingContext' in window || 'WebGLRenderingContext' in window);

    let glContext: WebGLRenderingContext | WebGL2RenderingContext | null = null;
    if (hasWebGLApi) {
      try {
        const attrs: WebGLContextAttributes = {
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance',
        };
        glContext =
          (canvas.getContext('webgl2', attrs) as WebGL2RenderingContext | null) ??
          (canvas.getContext('webgl', attrs) as WebGLRenderingContext | null);
      } catch {
        glContext = null;
      }
    }

    if (!glContext || glContext.isContextLost()) {
      setFallbackReason('unavailable');
      return undefined;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        context: glContext,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setFallbackReason('unavailable');
      return undefined;
    }

    canvasHost.replaceChildren(canvas);
    canvasElRef.current = canvas;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x070b14, 1);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x070b14, 0.014);

    const initWidth = Math.max(stage.clientWidth, 320);
    const initHeight = Math.max(stage.clientHeight, 320);
    renderer.setSize(initWidth, initHeight, false);

    const camera = new THREE.PerspectiveCamera(44, initWidth / initHeight, 0.1, 160);

    // Tactical war room lighting
    const hemiLight = new THREE.HemisphereLight(0x7dd3fc, 0x091122, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xe0f2fe, 1.05);
    keyLight.position.set(12, 24, 14);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.45);
    rimLight.position.set(-14, 10, -12);
    scene.add(rimLight);

    const staticGroup = new THREE.Group();
    buildStaticArena(staticGroup);
    scene.add(staticGroup);

    const elevationGroup = new THREE.Group();
    const castsGroup = new THREE.Group();
    const duelsGroup = new THREE.Group();
    const clustersGroup = new THREE.Group();
    const focusGroup = new THREE.Group();

    scene.add(elevationGroup);
    scene.add(castsGroup);
    scene.add(duelsGroup);
    scene.add(clustersGroup);
    scene.add(focusGroup);

    sceneRefs.current = {
      renderer,
      scene,
      camera,
      elevationGroup,
      clustersGroup,
      castsGroup,
      duelsGroup,
      focusGroup,
      interactiveMeshes: [],
      focusPulseRing: null,
      focusBeam: null,
    };

    // Pre-allocated scratch objects for zero per-frame allocations
    const scratchLookTarget = new THREE.Vector3();
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();

    let isDragging = false;
    let isPanning = false;
    let dragDistancePx = 0;
    let lastClientX = 0;
    let lastClientY = 0;
    let lastHoverTime = 0;
    let contextLost = false;
    let rafId = 0;

    const releaseDrag = (): void => {
      isDragging = false;
      isPanning = false;
    };

    const handleContextLost = (event: Event): void => {
      event.preventDefault();
      contextLost = true;
      cancelAnimationFrame(rafId);
      setFallbackReason('context_lost');
    };

    const handlePointerDown = (event: PointerEvent): void => {
      if (event.button !== 0 && event.button !== 2) return;
      isDragging = true;
      isPanning = event.button === 2 || event.shiftKey;
      dragDistancePx = 0;
      lastClientX = event.clientX;
      lastClientY = event.clientY;
    };

    const pickHit = (clientX: number, clientY: number): THREE.Object3D | null => {
      const refs = sceneRefs.current;
      if (!refs || refs.interactiveMeshes.length === 0) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(refs.interactiveMeshes, false);
      return hits.length > 0 ? hits[0].object : null;
    };

    const handlePointerMove = (event: PointerEvent): void => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
        parallaxRef.current.x = clamp(nx, -1, 1);
        parallaxRef.current.y = clamp(ny, -1, 1);
      }

      if (isDragging) {
        const dx = event.clientX - lastClientX;
        const dy = event.clientY - lastClientY;
        lastClientX = event.clientX;
        lastClientY = event.clientY;
        dragDistancePx += Math.hypot(dx, dy);

        if (isPanning) {
          const panScale = orbitRef.current.distance * 0.0014;
          const cosA = Math.cos(orbitRef.current.azimuth);
          const sinA = Math.sin(orbitRef.current.azimuth);
          orbitRef.current.targetPanX = clamp(
            orbitRef.current.targetPanX - (dx * cosA + dy * sinA) * panScale,
            -ARENA_HALF,
            ARENA_HALF,
          );
          orbitRef.current.targetPanZ = clamp(
            orbitRef.current.targetPanZ - (-dx * sinA + dy * cosA) * panScale,
            -ARENA_HALF,
            ARENA_HALF,
          );
        } else {
          orbitRef.current.targetAzimuth -= dx * 0.0065;
          orbitRef.current.targetPolar = clamp(
            orbitRef.current.targetPolar - dy * 0.0055,
            0.06,
            1.36,
          );
        }
        return;
      }

      const now = performance.now();
      if (now - lastHoverTime < 45) return;
      lastHoverTime = now;

      const hit = pickHit(event.clientX, event.clientY);
      if (!hit) {
        setHoverInfo((prev) => (prev === null ? prev : null));
        canvas.style.cursor = 'grab';
        return;
      }

      canvas.style.cursor = 'pointer';
      const data = hit.userData as
        | { kind: 'cluster'; cluster: UtilityCluster }
        | { kind: 'sniper'; duel: SniperDuel };

      if (data.kind === 'cluster') {
        const c = data.cluster;
        const meta = getCategoryMeta(c.category);
        setHoverInfo({
          title: `${formatLabel(c.agent)} · ${formatLabel(c.ability)}`,
          subtitle: `${c.teamName} (${c.side === 'defender' ? 'DEF' : 'ATK'}) · ${c.zoneLabel}`,
          metric: `n=${c.sampleCount} casts · ${formatSignedPct(c.winRateDeltaPct)} WR Δ`,
          accent: meta.textHex,
        });
      } else if (data.kind === 'sniper') {
        const d = data.duel;
        setHoverInfo({
          title: `${d.killerName} → ${d.victimName} (${formatLabel(d.weapon)})`,
          subtitle: `Rd ${d.roundNumber} · ${formatClockSec(d.roundElapsedSec)}${d.firstKill ? ' · Opening Pick' : ''}`,
          metric: `${formatMeters(d.distanceMeters)} · ${d.killerTeamName}`,
          accent: '#fda4af',
        });
      }
    };

    const handlePointerUp = (event: PointerEvent): void => {
      const wasClick = isDragging && dragDistancePx < 6;
      releaseDrag();

      if (wasClick) {
        const hit = pickHit(event.clientX, event.clientY);
        if (hit) {
          const data = hit.userData as
            | { kind: 'cluster'; cluster: UtilityCluster }
            | { kind: 'sniper'; duel: SniperDuel };
          if (data.kind === 'cluster') {
            callbacksRef.current.onSelectCluster(data.cluster);
          } else if (data.kind === 'sniper') {
            callbacksRef.current.onSelectSniperDuel(data.duel);
          }
        }
      }
    };

    const handlePointerLeave = (): void => {
      releaseDrag();
      parallaxRef.current.x = 0;
      parallaxRef.current.y = 0;
      setHoverInfo(null);
    };

    const handleWheel = (event: WheelEvent): void => {
      event.preventDefault();
      orbitRef.current.targetDistance = clamp(
        orbitRef.current.targetDistance + event.deltaY * 0.014,
        8.5,
        38,
      );
    };

    const handleContextMenu = (event: MouseEvent): void => {
      event.preventDefault();
    };

    canvas.addEventListener('webglcontextlost', handleContextLost, false);
    canvas.addEventListener('pointerdown', handlePointerDown);
    canvas.addEventListener('pointermove', handlePointerMove);
    canvas.addEventListener('pointerup', handlePointerUp);
    canvas.addEventListener('pointercancel', releaseDrag);
    canvas.addEventListener('pointerleave', handlePointerLeave);
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    canvas.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('blur', releaseDrag);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry || contextLost) return;
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        if (w <= 0 || h <= 0) return;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
      });
      resizeObserver.observe(stage);
    }

    const startTime = performance.now();

    const animate = (now: number): void => {
      if (contextLost) return;
      rafId = requestAnimationFrame(animate);

      const elapsed = (now - startTime) * 0.001;
      const orb = orbitRef.current;

      // Smooth damped interpolation
      orb.azimuth += (orb.targetAzimuth - orb.azimuth) * 0.1;
      orb.polar += (orb.targetPolar - orb.polar) * 0.1;
      orb.distance += (orb.targetDistance - orb.distance) * 0.1;
      orb.panX += (orb.targetPanX - orb.panX) * 0.1;
      orb.panZ += (orb.targetPanZ - orb.panZ) * 0.1;

      const parallaxAz = isDragging ? 0 : parallaxRef.current.x * 0.035;
      const parallaxPol = isDragging ? 0 : parallaxRef.current.y * 0.025;
      const effAz = orb.azimuth + parallaxAz;
      const effPol = clamp(orb.polar + parallaxPol, 0.05, 1.38);

      const sinP = Math.sin(effPol);
      const camX = orb.panX + orb.distance * sinP * Math.sin(effAz);
      const camY = orb.distance * Math.cos(effPol);
      const camZ = orb.panZ + orb.distance * sinP * Math.cos(effAz);

      camera.position.set(camX, camY, camZ);
      scratchLookTarget.set(orb.panX, 0.25, orb.panZ);
      camera.lookAt(scratchLookTarget);

      // Animate active focus beacon pulse without allocating objects
      const refs = sceneRefs.current;
      if (refs?.focusPulseRing) {
        const pulse = 1 + 0.35 * Math.sin(elapsed * 3.8);
        refs.focusPulseRing.scale.set(pulse, 1, pulse);
        const ringMat = refs.focusPulseRing.material as THREE.MeshBasicMaterial;
        ringMat.opacity = 0.35 + 0.45 * (0.5 + 0.5 * Math.cos(elapsed * 3.8));
      }
      if (refs?.focusBeam) {
        const beamMat = refs.focusBeam.material as THREE.MeshBasicMaterial;
        beamMat.opacity = 0.18 + 0.14 * Math.sin(elapsed * 3.2);
      }

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      canvas.removeEventListener('webglcontextlost', handleContextLost, false);
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('pointercancel', releaseDrag);
      canvas.removeEventListener('pointerleave', handlePointerLeave);
      canvas.removeEventListener('wheel', handleWheel);
      canvas.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('blur', releaseDrag);

      disposeObject3D(scene);
      const gl = renderer.getContext();
      if (gl && !gl.isContextLost()) {
        renderer.forceContextLoss();
      }
      renderer.dispose();
      canvas.remove();
      if (canvasElRef.current === canvas) {
        canvasElRef.current = null;
      }
      sceneRefs.current = null;
    };
  }, [fallbackReason]);

  // Synchronize 3D spatial layers whenever filtered data, toggles, or selection changes
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    clearGroup(refs.elevationGroup);
    clearGroup(refs.clustersGroup);
    clearGroup(refs.castsGroup);
    clearGroup(refs.duelsGroup);
    clearGroup(refs.focusGroup);
    refs.interactiveMeshes = [];
    refs.focusPulseRing = null;
    refs.focusBeam = null;

    // 1. Subtle elevation contours derived from real Z coordinates
    if (clusters.length > 0 || utilityEvents.length > 0) {
      const samplePoints = clusters.map((c) => mapToArenaCoords(c.centroid, bounds, zRange));
      if (samplePoints.length > 0) {
        const segs = 24;
        const contourGeo = new THREE.PlaneGeometry(ARENA_SIZE, ARENA_SIZE, segs, segs);
        contourGeo.rotateX(-Math.PI / 2);
        const posAttr = contourGeo.attributes.position;

        for (let i = 0; i < posAttr.count; i += 1) {
          const vx = posAttr.getX(i);
          const vz = posAttr.getZ(i);
          let weightedY = 0;
          let weightSum = 0;
          for (const sp of samplePoints) {
            const distSq = (vx - sp.x) * (vx - sp.x) + (vz - sp.z) * (vz - sp.z);
            const w = Math.exp(-distSq / 9.5);
            weightedY += (sp.y - 0.2) * w;
            weightSum += w;
          }
          const elev = weightSum > 0.05 ? clamp((weightedY / (weightSum + 0.45)) * 0.48, 0, 0.65) : 0;
          posAttr.setY(i, elev + 0.015);
        }
        contourGeo.computeVertexNormals();

        const contourWireMat = new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          wireframe: true,
          transparent: true,
          opacity: 0.08,
        });
        refs.elevationGroup.add(new THREE.Mesh(contourGeo, contourWireMat));
      }
    }

    // 2. Individual utility casts (InstancedMesh + batched aim LineSegments = 2 draw calls)
    if (layers.casts && utilityEvents.length > 0) {
      const dotGeo = new THREE.SphereGeometry(0.11, 8, 8);
      const dotMat = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0.72,
      });
      const instanced = new THREE.InstancedMesh(dotGeo, dotMat, utilityEvents.length);
      const dummy = new THREE.Object3D();
      const tmpColor = new THREE.Color();
      const aimPositions: number[] = [];
      const aimColors: number[] = [];

      for (let i = 0; i < utilityEvents.length; i += 1) {
        const ev = utilityEvents[i];
        const pt = mapToArenaCoords(ev.position, bounds, zRange);
        const meta = getCategoryMeta(ev.category);

        dummy.position.set(pt.x, pt.y, pt.z);
        dummy.updateMatrix();
        instanced.setMatrixAt(i, dummy.matrix);
        tmpColor.setHex(meta.colorNumber);
        instanced.setColorAt(i, tmpColor);

        const bearing = computeViewBearing(ev.view);
        if (bearing.valid && bearing.hasHorizontal) {
          const tickLen = 0.65;
          aimPositions.push(
            pt.x,
            pt.y,
            pt.z,
            pt.x + bearing.arenaDir.x * tickLen,
            pt.y + bearing.arenaDir.y * tickLen * 0.4,
            pt.z + bearing.arenaDir.z * tickLen,
          );
          aimColors.push(tmpColor.r, tmpColor.g, tmpColor.b, tmpColor.r, tmpColor.g, tmpColor.b);
        }
      }

      instanced.instanceMatrix.needsUpdate = true;
      if (instanced.instanceColor) {
        instanced.instanceColor.needsUpdate = true;
      }
      refs.castsGroup.add(instanced);

      if (aimPositions.length > 0) {
        const aimGeo = new THREE.BufferGeometry();
        aimGeo.setAttribute('position', new THREE.Float32BufferAttribute(aimPositions, 3));
        aimGeo.setAttribute('color', new THREE.Float32BufferAttribute(aimColors, 3));
        const aimMat = new THREE.LineBasicMaterial({
          vertexColors: true,
          transparent: true,
          opacity: 0.46,
        });
        refs.castsGroup.add(new THREE.LineSegments(aimGeo, aimMat));
      }
    }

    // 3. Utility placement clusters (beacons + translucent 3D aim-direction sightline cones)
    if (layers.clusters) {
      const coneDefaultAxis = new THREE.Vector3(0, -1, 0);
      const dirVec = new THREE.Vector3();

      for (const cluster of clusters) {
        const pt = mapToArenaCoords(cluster.centroid, bounds, zRange);
        const meta = getCategoryMeta(cluster.category);
        const isSelected = selectedClusterId === cluster.clusterId;
        const pinHeight = Math.max(0.45, pt.y + 0.45);
        const baseRadius = clamp(0.32 + Math.sqrt(Math.max(cluster.sampleCount, 1)) * 0.14, 0.36, 1.05);

        // Ground footprint ring
        const ringGeo = new THREE.RingGeometry(baseRadius * 0.72, baseRadius, 28);
        ringGeo.rotateX(-Math.PI / 2);
        const ringMat = new THREE.MeshBasicMaterial({
          color: isSelected ? 0xf8fafc : meta.colorNumber,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: isSelected ? 0.92 : 0.56,
        });
        const ringMesh = new THREE.Mesh(ringGeo, ringMat);
        ringMesh.position.set(pt.x, 0.05, pt.z);
        refs.clustersGroup.add(ringMesh);

        // Vertical glowing beacon pin
        const stemGeo = new THREE.CylinderGeometry(
          isSelected ? 0.075 : 0.045,
          isSelected ? 0.095 : 0.06,
          pinHeight,
          10,
        );
        const stemMat = new THREE.MeshStandardMaterial({
          color: meta.colorNumber,
          emissive: meta.colorNumber,
          emissiveIntensity: isSelected ? 0.95 : 0.55,
          roughness: 0.3,
        });
        const stemMesh = new THREE.Mesh(stemGeo, stemMat);
        stemMesh.position.set(pt.x, pinHeight / 2 + 0.04, pt.z);
        refs.clustersGroup.add(stemMesh);

        // Beacon crown (raycast interactive)
        const crownGeo = new THREE.OctahedronGeometry(isSelected ? 0.34 : 0.24, 0);
        const crownMat = new THREE.MeshStandardMaterial({
          color: isSelected ? 0xf8fafc : meta.colorNumber,
          emissive: meta.colorNumber,
          emissiveIntensity: isSelected ? 1.15 : 0.72,
          roughness: 0.2,
          metalness: 0.3,
        });
        const crownMesh = new THREE.Mesh(crownGeo, crownMat);
        crownMesh.position.set(pt.x, pinHeight + 0.26, pt.z);
        crownMesh.userData = { kind: 'cluster', cluster };
        refs.clustersGroup.add(crownMesh);
        refs.interactiveMeshes.push(crownMesh);

        // Translucent 3D Aim-Direction Sightline Cone oriented along exact unit avgView
        const bearing = computeViewBearing(cluster.avgView);
        if (bearing.valid && bearing.hasHorizontal) {
          const coneLen = isSelected ? 2.85 : 2.15;
          const coneRadius = isSelected ? 0.78 : 0.56;
          const coneGeo = new THREE.ConeGeometry(coneRadius, coneLen, 20, 1, true);
          // Shift so apex sits at (0,0,0) and cone opens along -Y
          coneGeo.translate(0, -coneLen / 2, 0);
          const coneMat = new THREE.MeshBasicMaterial({
            color: meta.colorNumber,
            transparent: true,
            opacity: isSelected ? 0.36 : 0.22,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          const coneMesh = new THREE.Mesh(coneGeo, coneMat);
          coneMesh.position.set(pt.x, pinHeight + 0.14, pt.z);

          dirVec
            .set(bearing.dx, clamp(bearing.dz * 0.4, -0.35, 0.35), -bearing.dy)
            .normalize();
          coneMesh.quaternion.setFromUnitVectors(coneDefaultAxis, dirVec);
          refs.clustersGroup.add(coneMesh);

          // Crisp center sightline axis ray
          const rayEndX = pt.x + dirVec.x * (coneLen * 1.12);
          const rayEndY = Math.max(0.08, pinHeight + 0.14 + dirVec.y * (coneLen * 1.12));
          const rayEndZ = pt.z + dirVec.z * (coneLen * 1.12);
          const rayGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(pt.x, pinHeight + 0.14, pt.z),
            new THREE.Vector3(rayEndX, rayEndY, rayEndZ),
          ]);
          const rayMat = new THREE.LineBasicMaterial({
            color: isSelected ? 0xf8fafc : meta.colorNumber,
            transparent: true,
            opacity: isSelected ? 0.95 : 0.65,
          });
          refs.clustersGroup.add(new THREE.Line(rayGeo, rayMat));
        }
      }
    }

    // 4. Operator / Odin / Outlaw Sniper Kill-Line Arcs
    if (layers.sniperLines) {
      for (const duel of sniperDuels) {
        const kPt = mapToArenaCoords(duel.killerPos, bounds, zRange);
        const vPt = mapToArenaCoords(duel.victimPos, bounds, zRange);
        const isHighlighted = !selectedSniperId || duel.killerId === selectedSniperId;

        const start = new THREE.Vector3(kPt.x, 0.46, kPt.z);
        const end = new THREE.Vector3(vPt.x, 0.16, vPt.z);
        const horizontalDist = Math.hypot(vPt.x - kPt.x, vPt.z - kPt.z);
        if (horizontalDist >= 0.05) {
          const arcLift = clamp(horizontalDist * 0.24, 0.9, 3.6);
          const mid = new THREE.Vector3((kPt.x + vPt.x) / 2, arcLift, (kPt.z + vPt.z) / 2);

          const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
          const tubeGeo = new THREE.TubeGeometry(
            curve,
            24,
            isHighlighted ? 0.055 : 0.028,
            8,
            false,
          );
          const tubeMat = new THREE.MeshBasicMaterial({
            color: 0xf43f5e,
            transparent: true,
            opacity: isHighlighted ? 0.92 : 0.16,
          });
          refs.duelsGroup.add(new THREE.Mesh(tubeGeo, tubeMat));
        }

        // Killer anchor diamond (raycast interactive)
        const killerGeo = new THREE.OctahedronGeometry(isHighlighted ? 0.28 : 0.18, 0);
        const killerMat = new THREE.MeshStandardMaterial({
          color: 0xf43f5e,
          emissive: 0xf43f5e,
          emissiveIntensity: isHighlighted ? 1.0 : 0.25,
          transparent: true,
          opacity: isHighlighted ? 1.0 : 0.25,
        });
        const killerMesh = new THREE.Mesh(killerGeo, killerMat);
        killerMesh.position.copy(start);
        killerMesh.userData = { kind: 'sniper', duel };
        refs.duelsGroup.add(killerMesh);
        refs.interactiveMeshes.push(killerMesh);

        // Opening-pick golden-crimson halo
        if (duel.firstKill) {
          const fkGeo = new THREE.RingGeometry(0.42, 0.56, 24);
          fkGeo.rotateX(-Math.PI / 2);
          const fkMat = new THREE.MeshBasicMaterial({
            color: 0xfbbf24,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: isHighlighted ? 0.9 : 0.2,
          });
          const fkRing = new THREE.Mesh(fkGeo, fkMat);
          fkRing.position.set(kPt.x, 0.07, kPt.z);
          refs.duelsGroup.add(fkRing);
        }

        // Victim impact ring
        const victimGeo = new THREE.RingGeometry(0.18, 0.32, 20);
        victimGeo.rotateX(-Math.PI / 2);
        const victimMat = new THREE.MeshBasicMaterial({
          color: 0xfda4af,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: isHighlighted ? 0.88 : 0.18,
        });
        const victimRing = new THREE.Mesh(victimGeo, victimMat);
        victimRing.position.set(vPt.x, 0.06, vPt.z);
        refs.duelsGroup.add(victimRing);
      }
    }

    // 5. Active Focus Target pulsing beacon
    if (focusTarget) {
      const fPt = mapToArenaCoords(focusTarget.coords, bounds, zRange);
      const focusColor = new THREE.Color(focusTarget.color);

      const pulseGeo = new THREE.RingGeometry(0.75, 1.02, 32);
      pulseGeo.rotateX(-Math.PI / 2);
      const pulseMat = new THREE.MeshBasicMaterial({
        color: focusColor,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      });
      const pulseRing = new THREE.Mesh(pulseGeo, pulseMat);
      pulseRing.position.set(fPt.x, 0.09, fPt.z);
      refs.focusGroup.add(pulseRing);
      refs.focusPulseRing = pulseRing;

      const beamGeo = new THREE.CylinderGeometry(0.16, 0.52, 5.2, 20, 1, true);
      const beamMat = new THREE.MeshBasicMaterial({
        color: focusColor,
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const beamMesh = new THREE.Mesh(beamGeo, beamMat);
      beamMesh.position.set(fPt.x, 2.65, fPt.z);
      refs.focusGroup.add(beamMesh);
      refs.focusBeam = beamMesh;
    }
  }, [
    bounds,
    zRange,
    clusters,
    utilityEvents,
    sniperDuels,
    layers,
    selectedClusterId,
    selectedSniperId,
    focusTarget,
  ]);

  const clockReadout =
    clockPhase === 'buy_phase'
      ? 'Buy Phase'
      : maxClockSec >= 100
        ? '0:00 → 1:40+'
        : `≤ ${formatClockSec(maxClockSec)}`;

  return (
    <section
      className="arena-panel"
      aria-label={`${formatLabel(mapName)} 3D Tactical Arena`}
    >
      {/* Top Overlay Controls */}
      <div className="arena-hud-top">
        <div className="hud-overlay-group" role="group" aria-label="3D Spatial Layers">
          <span className="hud-mini-label">
            <Layers size={12} aria-hidden="true" />
            Layers
          </span>
          <button
            type="button"
            className={`hud-pill ${layers.clusters ? 'is-active' : ''}`}
            aria-pressed={layers.clusters}
            onClick={() => onToggleLayer('clusters')}
          >
            Utility Clusters
          </button>
          <button
            type="button"
            className={`hud-pill ${layers.casts ? 'is-active' : ''}`}
            aria-pressed={layers.casts}
            onClick={() => onToggleLayer('casts')}
          >
            Individual Casts
          </button>
          <button
            type="button"
            className={`hud-pill hud-pill--crimson ${layers.sniperLines ? 'is-active' : ''}`}
            aria-pressed={layers.sniperLines}
            onClick={() => onToggleLayer('sniperLines')}
          >
            Sniper Sightlines
          </button>
        </div>

        <div className="hud-overlay-group" role="group" aria-label="Camera View Controls">
          <button
            type="button"
            className={`hud-pill ${cameraPreset === '3d' ? 'is-active' : ''}`}
            aria-pressed={cameraPreset === '3d'}
            onClick={() => applyCameraPreset('3d')}
          >
            <Sparkles size={12} aria-hidden="true" />
            3D Tactical
          </button>
          <button
            type="button"
            className={`hud-pill ${cameraPreset === '2d' ? 'is-active' : ''}`}
            aria-pressed={cameraPreset === '2d'}
            onClick={() => applyCameraPreset('2d')}
          >
            <MapIcon size={12} aria-hidden="true" />
            2D Overhead
          </button>
          <button
            type="button"
            className="hud-pill"
            onClick={handleResetView}
            aria-label="Reset View"
          >
            <RotateCcw size={12} aria-hidden="true" />
            Reset View
          </button>
        </div>
      </div>

      {/* Main WebGL / SVG Tactical Stage */}
      <div className="arena-stage" ref={stageRef}>
        {fallbackReason !== null ? (
          <TacticalMapSvgFallback
            mapName={mapName}
            bounds={bounds}
            zRange={zRange}
            clusters={clusters}
            utilityEvents={utilityEvents}
            sniperDuels={sniperDuels}
            layers={layers}
            selectedClusterId={selectedClusterId}
            selectedSniperId={selectedSniperId}
            focusTarget={focusTarget}
            onSelectCluster={onSelectCluster}
            onSelectSniperDuel={onSelectSniperDuel}
            reason={fallbackReason}
          />
        ) : (
          <div ref={canvasHostRef} className="webgl-mount-host" />
        )}

        {/* Floating Hover Telemetry Tooltip */}
        {hoverInfo && (
          <div className="arena-hover-tooltip" role="status" aria-live="polite">
            <div className="tooltip-title" style={{ color: hoverInfo.accent }}>
              {hoverInfo.title}
            </div>
            <div className="tooltip-sub">{hoverInfo.subtitle}</div>
            <div className="tooltip-metric mono">{hoverInfo.metric}</div>
          </div>
        )}

        {/* Active Focus Coordinate Banner */}
        {focusTarget && (
          <div
            className="arena-focus-banner"
            data-testid="active-focus-banner"
            role="status"
            aria-live="polite"
          >
            <Crosshair size={14} style={{ color: focusTarget.color }} aria-hidden="true" />
            <div className="focus-banner-body">
              <span className="focus-banner-title">{focusTarget.label}</span>
              <span className="focus-banner-coords mono">
                X {Math.round(safeNumber(focusTarget.coords?.x))} · Y{' '}
                {Math.round(safeNumber(focusTarget.coords?.y))} · Z{' '}
                {Math.round(safeNumber(focusTarget.coords?.z))}
              </span>
            </div>
            <button
              type="button"
              className="focus-clear-btn"
              onClick={onClearFocus}
              aria-label="Clear focused coordinate"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Compact Color Legend */}
        <div className="arena-legend" aria-label="Spatial Layer Color Legend">
          <span className="legend-item">
            <span className="legend-dot" style={{ backgroundColor: '#f59e0b' }} />
            Sentinel
          </span>
          <span className="legend-item">
            <span className="legend-dot" style={{ backgroundColor: '#06b6d4' }} />
            Smoke
          </span>
          <span className="legend-item">
            <span className="legend-dot" style={{ backgroundColor: '#10b981' }} />
            Recon
          </span>
          <span className="legend-item">
            <span className="legend-dot" style={{ backgroundColor: '#a855f7' }} />
            Flash
          </span>
          <span className="legend-item">
            <span className="legend-dot" style={{ backgroundColor: '#38bdf8' }} />
            Other
          </span>
          <span className="legend-item">
            <span className="legend-dot" style={{ backgroundColor: '#f43f5e' }} />
            Sniper Line
          </span>
        </div>
      </div>

      {/* Bottom Round-Clock Timeline Scrubber */}
      <div className="arena-timeline" aria-label="Round Clock Timeline Scrubber">
        <div className="timeline-phases" role="group" aria-label="Round Phase Filter">
          <span className="timeline-label">
            <Clock size={13} aria-hidden="true" />
            Phase
          </span>
          {PHASE_OPTIONS.map((opt) => {
            const active = clockPhase === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                className={`phase-pill ${active ? 'is-active' : ''}`}
                aria-pressed={active}
                onClick={() => onChangeClockPhase(opt.value)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="timeline-scrubber-row">
          <label className="scrubber-label" htmlFor="round-clock-slider">
            Clock Cutoff
            <span className="scrubber-value mono">{clockReadout}</span>
          </label>
          <input
            id="round-clock-slider"
            type="range"
            min={0}
            max={100}
            step={5}
            value={maxClockSec}
            disabled={clockPhase === 'buy_phase'}
            aria-label="Round Clock Cutoff Seconds"
            className="tactical-range"
            onChange={(e) => onChangeMaxClockSec(Number(e.target.value))}
          />
          <span className="timeline-counts mono" data-testid="arena-visible-counts">
            <Eye size={12} aria-hidden="true" />
            {clusters.length} clusters · {utilityEvents.length} casts · {sniperDuels.length} duels
          </span>
        </div>
      </div>
    </section>
  );
}
