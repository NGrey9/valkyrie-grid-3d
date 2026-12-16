import type {
  ClockPhaseFilter,
  MapBounds,
  SniperDuel,
  UtilityCategory,
  UtilityCluster,
  UtilityEvent,
} from '../types/api';

export const ARENA_SIZE = 20;
export const ARENA_HALF = ARENA_SIZE / 2;
export const SVG_VIEWBOX_SIZE = 1000;
export const SVG_PADDING = 68;
export const SVG_INNER_SIZE = SVG_VIEWBOX_SIZE - SVG_PADDING * 2;

export interface ElevationRange {
  min: number;
  max: number;
}

export interface ArenaPoint {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  svgX: number;
  svgY: number;
}

export interface ViewBearing {
  dx: number;
  dy: number;
  dz: number;
  /** Three.js horizontal & elevation unit direction (X right, Y up, -Z north) */
  arenaDir: { x: number; y: number; z: number };
  /** SVG 2D unit direction (X right, Y down where -Y is north) */
  svgDir: { x: number; y: number };
  /** Compass bearing in degrees: 0 = North (+Y), 90 = East (+X), 180 = South, 270 = West */
  bearingDeg: number;
  /** Standard radians in Three.js XZ plane from +Z or -Z */
  yawRad: number;
  valid: boolean;
  /** True only when view vector has a meaningful horizontal (XY) component */
  hasHorizontal: boolean;
}

export interface CategoryMeta {
  category: UtilityCategory;
  label: string;
  shortLabel: string;
  hex: string;
  colorNumber: number;
  textHex: string;
  bgTint: string;
  borderTint: string;
}

export const CATEGORY_META: Record<UtilityCategory, CategoryMeta> = {
  placeable: {
    category: 'placeable',
    label: 'Placeable Sentinel',
    shortLabel: 'Placeable',
    hex: '#f59e0b',
    colorNumber: 0xf59e0b,
    textHex: '#fbbf24',
    bgTint: 'rgba(245, 158, 11, 0.16)',
    borderTint: 'rgba(245, 158, 11, 0.45)',
  },
  smoke: {
    category: 'smoke',
    label: 'Vision Denial / Smoke',
    shortLabel: 'Smoke',
    hex: '#06b6d4',
    colorNumber: 0x06b6d4,
    textHex: '#22d3ee',
    bgTint: 'rgba(6, 182, 212, 0.16)',
    borderTint: 'rgba(6, 182, 212, 0.45)',
  },
  recon: {
    category: 'recon',
    label: 'Recon / Info',
    shortLabel: 'Recon',
    hex: '#10b981',
    colorNumber: 0x10b981,
    textHex: '#34d399',
    bgTint: 'rgba(16, 185, 129, 0.16)',
    borderTint: 'rgba(16, 185, 129, 0.45)',
  },
  flash: {
    category: 'flash',
    label: 'Flash / Disrupt',
    shortLabel: 'Flash',
    hex: '#a855f7',
    colorNumber: 0xa855f7,
    textHex: '#d8b4fe',
    bgTint: 'rgba(168, 85, 247, 0.18)',
    borderTint: 'rgba(168, 85, 247, 0.48)',
  },
  other: {
    category: 'other',
    label: 'Tactical Utility',
    shortLabel: 'Other',
    hex: '#38bdf8',
    colorNumber: 0x38bdf8,
    textHex: '#7dd3fc',
    bgTint: 'rgba(56, 189, 248, 0.16)',
    borderTint: 'rgba(56, 189, 248, 0.42)',
  },
};

export function getCategoryMeta(category: UtilityCategory): CategoryMeta {
  return CATEGORY_META[category] ?? CATEGORY_META.other;
}

export function safeNumber(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return value;
}

export function clamp(value: number, min: number, max: number): number {
  const safeVal = safeNumber(value, min);
  if (safeVal < min) return min;
  if (safeVal > max) return max;
  return safeVal;
}

export function normalizeBounds(bounds?: MapBounds | null): MapBounds {
  const minX = safeNumber(bounds?.min?.x, -5000);
  const minY = safeNumber(bounds?.min?.y, -5000);
  const maxX = safeNumber(bounds?.max?.x, 5000);
  const maxY = safeNumber(bounds?.max?.y, 5000);

  const safeMinX = Math.min(minX, maxX);
  const safeMaxX = Math.max(minX, maxX);
  const safeMinY = Math.min(minY, maxY);
  const safeMaxY = Math.max(minY, maxY);

  return {
    min: { x: safeMinX, y: safeMinY },
    max: {
      x: safeMaxX - safeMinX < 1 ? safeMinX + 1000 : safeMaxX,
      y: safeMaxY - safeMinY < 1 ? safeMinY + 1000 : safeMaxY,
    },
  };
}

export function computeElevationRange(
  events: ReadonlyArray<Pick<UtilityEvent, 'position'>>,
  clusters: ReadonlyArray<Pick<UtilityCluster, 'centroid'>>,
): ElevationRange {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;

  for (const ev of events) {
    const z = ev.position?.z;
    if (typeof z === 'number' && Number.isFinite(z)) {
      if (z < min) min = z;
      if (z > max) max = z;
    }
  }
  for (const cl of clusters) {
    const z = cl.centroid?.z;
    if (typeof z === 'number' && Number.isFinite(z)) {
      if (z < min) min = z;
      if (z > max) max = z;
    }
  }

  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return { min: 0, max: 1000 };
  }
  if (max - min < 1) {
    return { min: min - 100, max: max + 100 };
  }
  return { min, max };
}

/**
 * Projects raw VALORANT map coordinates (x, y, optional z) into:
 * - Aspect-ratio-preserving normalized coordinates nx, ny in [0, 1]
 * - 3D Three.js Arena coordinates (X right [-10..10], Y elevation [0.18..1.8], Z south [+10] to north [-10])
 * - 2D SVG fallback coordinates (svgX, svgY in [SVG_PADDING..SVG_VIEWBOX_SIZE - SVG_PADDING])
 */
export function mapToArenaCoords(
  pos: { x: number; y: number; z?: number },
  bounds: MapBounds,
  zRange?: ElevationRange,
): ArenaPoint {
  const safeBounds = normalizeBounds(bounds);
  const width = safeBounds.max.x - safeBounds.min.x;
  const height = safeBounds.max.y - safeBounds.min.y;
  const span = Math.max(width, height, 1);

  const padX = (span - width) / 2;
  const padY = (span - height) / 2;

  const rawX = safeNumber(pos?.x, (safeBounds.min.x + safeBounds.max.x) / 2);
  const rawY = safeNumber(pos?.y, (safeBounds.min.y + safeBounds.max.y) / 2);

  const nx = clamp((rawX - safeBounds.min.x + padX) / span, 0, 1);
  const ny = clamp((rawY - safeBounds.min.y + padY) / span, 0, 1);

  const x = (nx - 0.5) * ARENA_SIZE;
  const z = (0.5 - ny) * ARENA_SIZE;

  let y = 0.28;
  if (typeof pos?.z === 'number' && Number.isFinite(pos.z) && zRange) {
    const zSpan = Math.max(zRange.max - zRange.min, 1);
    const nz = clamp((pos.z - zRange.min) / zSpan, 0, 1);
    y = 0.22 + nz * 1.48;
  }

  const svgX = SVG_PADDING + nx * SVG_INNER_SIZE;
  const svgY = SVG_PADDING + (1 - ny) * SVG_INNER_SIZE;

  return { x, y, z, nx, ny, svgX, svgY };
}

/**
 * Computes normalized 3D/2D aim direction and compass bearing from VALORANT view vector {x, y, z}.
 * +Y in map coords maps to North (-Z in Three.js, -Y in SVG).
 */
export function computeViewBearing(view?: {
  x: number;
  y: number;
  z?: number;
} | null): ViewBearing {
  const vx = safeNumber(view?.x, 0);
  const vy = safeNumber(view?.y, 0);
  const vz = safeNumber(view?.z, 0);

  const mag3 = Math.hypot(vx, vy, vz);
  const mag2 = Math.hypot(vx, vy);

  if (mag3 < 1e-6) {
    return {
      dx: 0,
      dy: 0,
      dz: 0,
      arenaDir: { x: 0, y: 0, z: -1 },
      svgDir: { x: 0, y: 0 },
      bearingDeg: 0,
      yawRad: 0,
      valid: false,
      hasHorizontal: false,
    };
  }

  const nx = vx / mag3;
  const ny = vy / mag3;
  const nz = vz / mag3;

  const hasHorizontal = mag2 > 1e-6;
  const hDx = hasHorizontal ? vx / mag2 : 0;
  const hDy = hasHorizontal ? vy / mag2 : 0;

  // Compass bearing: 0 deg = North (+y), 90 deg = East (+x), 180 deg = South (-y), 270 deg = West (-x)
  const rawAngleRad = hasHorizontal ? Math.atan2(hDx, hDy) : 0;
  const bearingDeg = hasHorizontal ? ((rawAngleRad * 180) / Math.PI + 360) % 360 : 0;

  return {
    dx: hDx,
    dy: hDy,
    dz: nz,
    arenaDir: {
      x: nx,
      y: nz,
      z: ny === 0 ? 0 : -ny,
    },
    svgDir: {
      x: hDx,
      y: hDy === 0 ? 0 : -hDy,
    },
    bearingDeg,
    yawRad: rawAngleRad,
    valid: true,
    hasHorizontal,
  };
}

/**
 * Evaluates whether an individual utility cast passes the active round-clock phase & slider cutoff.
 */
export function matchesUtilityClockFilter(
  elapsedSec: number,
  inBuyPhase: boolean,
  phase: ClockPhaseFilter,
  maxClockSec: number,
): boolean {
  const sec = safeNumber(elapsedSec, 0);
  const cutoff = clamp(maxClockSec, 0, 100);
  const withinSlider = cutoff >= 100 || sec <= cutoff;

  switch (phase) {
    case 'buy_phase':
      return inBuyPhase || sec <= 0;
    case 'early':
      return !inBuyPhase && sec >= 0 && sec <= 25 && withinSlider;
    case 'mid':
      return !inBuyPhase && sec > 25 && sec <= 60 && withinSlider;
    case 'late':
      return !inBuyPhase && sec > 60 && withinSlider;
    case 'all':
    default:
      return inBuyPhase || withinSlider;
  }
}

/**
 * Evaluates whether a spatial utility cluster matches the active round-clock phase & slider cutoff.
 */
export function matchesClusterClockFilter(
  cluster: Pick<UtilityCluster, 'avgElapsedSec' | 'buyPhaseCount'>,
  phase: ClockPhaseFilter,
  maxClockSec: number,
): boolean {
  const sec = safeNumber(cluster.avgElapsedSec, 0);
  const buyCount = safeNumber(cluster.buyPhaseCount, 0);
  const cutoff = clamp(maxClockSec, 0, 100);
  const withinSlider = cutoff >= 100 || sec <= cutoff;

  switch (phase) {
    case 'buy_phase':
      return buyCount > 0 || sec <= 0;
    case 'early':
      return sec >= 0 && sec <= 25 && withinSlider;
    case 'mid':
      return sec > 25 && sec <= 60 && withinSlider;
    case 'late':
      return sec > 60 && withinSlider;
    case 'all':
    default:
      return buyCount > 0 || withinSlider;
  }
}

/**
 * Evaluates whether a sniper duel passes the active round-clock phase & slider cutoff.
 */
export function matchesSniperClockFilter(
  duel: Pick<SniperDuel, 'roundElapsedSec'>,
  phase: ClockPhaseFilter,
  maxClockSec: number,
): boolean {
  const sec = safeNumber(duel.roundElapsedSec, 0);
  const cutoff = clamp(maxClockSec, 0, 100);
  const withinSlider = cutoff >= 100 || sec <= cutoff;

  switch (phase) {
    case 'buy_phase':
      return false;
    case 'early':
      return sec >= 0 && sec <= 25 && withinSlider;
    case 'mid':
      return sec > 25 && sec <= 60 && withinSlider;
    case 'late':
      return sec > 60 && withinSlider;
    case 'all':
    default:
      return withinSlider;
  }
}

export function formatPct(value: number, decimals = 1): string {
  const safe = safeNumber(value, 0);
  return `${safe.toFixed(decimals)}%`;
}

export function formatSignedPct(value: number, decimals = 1): string {
  const safe = safeNumber(value, 0);
  const prefix = safe > 0 ? '+' : '';
  return `${prefix}${safe.toFixed(decimals)}%`;
}

export function formatClockSec(sec: number, inBuyPhase = false): string {
  const safe = safeNumber(sec, 0);
  if (safe < 0) return `Buy (${safe.toFixed(1)}s)`;
  if (inBuyPhase) return 'Buy Phase';
  const mins = Math.floor(safe / 60);
  const rem = Math.floor(safe % 60);
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

export function formatSeconds(sec: number): string {
  const safe = safeNumber(sec, 0);
  if (safe < 0) {
    return `Buy (${safe.toFixed(1)}s)`;
  }
  return `${safe.toFixed(1)}s`;
}

export function formatCredits(value: number): string {
  const safe = Math.round(safeNumber(value, 0));
  return safe.toLocaleString('en-US');
}

export function formatMeters(value: number): string {
  const safe = Math.max(0, safeNumber(value, 0));
  return `${safe.toFixed(1)}m`;
}

export function formatLabel(slug: string): string {
  if (!slug) return '';
  return slug
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function formatScoreLine(scores: Record<string, number> | undefined): string {
  if (!scores) return '';
  const values = Object.values(scores).filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v),
  );
  if (values.length < 2) return '';
  return `${values[0]}–${values[1]}`;
}
