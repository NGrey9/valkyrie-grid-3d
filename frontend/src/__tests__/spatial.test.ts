import { describe, expect, it } from 'vitest';
import {
  ARENA_HALF,
  SVG_INNER_SIZE,
  SVG_PADDING,
  clamp,
  computeElevationRange,
  computeViewBearing,
  formatClockSec,
  formatCredits,
  formatLabel,
  formatMeters,
  formatPct,
  formatScoreLine,
  formatSeconds,
  formatSignedPct,
  getCategoryMeta,
  mapToArenaCoords,
  matchesClusterClockFilter,
  matchesSniperClockFilter,
  matchesUtilityClockFilter,
  normalizeBounds,
} from '../lib/spatial';

describe('spatial coordinate & bearing utilities', () => {
  const squareBounds = {
    min: { x: -5000, y: -5000 },
    max: { x: 5000, y: 5000 },
  };

  it('projects map center cleanly to arena origin and SVG center', () => {
    const pt = mapToArenaCoords({ x: 0, y: 0, z: 500 }, squareBounds, {
      min: 0,
      max: 1000,
    });
    expect(pt.nx).toBeCloseTo(0.5, 5);
    expect(pt.ny).toBeCloseTo(0.5, 5);
    expect(pt.x).toBeCloseTo(0, 5);
    expect(pt.z).toBeCloseTo(0, 5);
    expect(pt.y).toBeCloseTo(0.22 + 0.5 * 1.48, 5);
    expect(pt.svgX).toBeCloseTo(SVG_PADDING + SVG_INNER_SIZE / 2, 5);
    expect(pt.svgY).toBeCloseTo(SVG_PADDING + SVG_INNER_SIZE / 2, 5);
  });

  it('maps north-east corner to +X, -Z in Three.js and top-right in SVG', () => {
    const ne = mapToArenaCoords({ x: 5000, y: 5000 }, squareBounds);
    expect(ne.x).toBeCloseTo(ARENA_HALF, 5);
    expect(ne.z).toBeCloseTo(-ARENA_HALF, 5);
    expect(ne.svgX).toBeCloseTo(SVG_PADDING + SVG_INNER_SIZE, 5);
    expect(ne.svgY).toBeCloseTo(SVG_PADDING, 5);
  });

  it('preserves aspect ratio on rectangular bounds and handles NaN inputs safely', () => {
    const rectBounds = {
      min: { x: -2000, y: -6000 },
      max: { x: 2000, y: 6000 },
    };
    const rightEdge = mapToArenaCoords({ x: 2000, y: 0 }, rectBounds);
    // width=4000, height=12000 => span=12000, padX=4000 => nx = (4000+4000)/12000 = 2/3
    expect(rightEdge.nx).toBeCloseTo(2 / 3, 5);
    expect(rightEdge.ny).toBeCloseTo(0.5, 5);

    const nanPt = mapToArenaCoords(
      { x: Number.NaN, y: Number.POSITIVE_INFINITY, z: Number.NaN },
      normalizeBounds({ min: { x: Number.NaN, y: 0 }, max: { x: 0, y: 0 } }),
    );
    expect(Number.isFinite(nanPt.x)).toBe(true);
    expect(Number.isFinite(nanPt.y)).toBe(true);
    expect(Number.isFinite(nanPt.z)).toBe(true);
    expect(Number.isFinite(nanPt.svgX)).toBe(true);
  });

  it('computes exact compass bearings and Three.js unit vectors from view vectors', () => {
    const north = computeViewBearing({ x: 0, y: 1, z: 0 });
    expect(north.valid).toBe(true);
    expect(north.bearingDeg).toBeCloseTo(0, 4);
    expect(north.arenaDir).toEqual({ x: 0, y: 0, z: -1 });
    expect(north.svgDir).toEqual({ x: 0, y: -1 });

    const east = computeViewBearing({ x: 1, y: 0, z: 0 });
    expect(east.bearingDeg).toBeCloseTo(90, 4);
    expect(east.arenaDir.x).toBeCloseTo(1, 5);
    expect(east.arenaDir.z).toBeCloseTo(0, 5);

    const south = computeViewBearing({ x: 0, y: -1, z: 0 });
    expect(south.bearingDeg).toBeCloseTo(180, 4);

    const west = computeViewBearing({ x: -1, y: 0, z: 0 });
    expect(west.bearingDeg).toBeCloseTo(270, 4);

    const zero = computeViewBearing({ x: 0, y: 0, z: 0 });
    expect(zero.valid).toBe(false);
    expect(Number.isFinite(zero.bearingDeg)).toBe(true);
  });

  it('filters utility casts, clusters, and sniper duels by round clock phase & cutoff', () => {
    // Individual casts
    expect(matchesUtilityClockFilter(0, true, 'buy_phase', 100)).toBe(true);
    expect(matchesUtilityClockFilter(12, false, 'buy_phase', 100)).toBe(false);
    expect(matchesUtilityClockFilter(12, false, 'early', 100)).toBe(true);
    expect(matchesUtilityClockFilter(12, false, 'early', 10)).toBe(false);
    expect(matchesUtilityClockFilter(40, false, 'mid', 100)).toBe(true);
    expect(matchesUtilityClockFilter(75, false, 'late', 100)).toBe(true);
    expect(matchesUtilityClockFilter(112, false, 'all', 100)).toBe(true);
    expect(matchesUtilityClockFilter(45, false, 'all', 30)).toBe(false);

    // Clusters
    expect(
      matchesClusterClockFilter({ avgElapsedSec: 4.5, buyPhaseCount: 3 }, 'buy_phase', 100),
    ).toBe(true);
    expect(
      matchesClusterClockFilter({ avgElapsedSec: 42, buyPhaseCount: 0 }, 'buy_phase', 100),
    ).toBe(false);
    expect(
      matchesClusterClockFilter({ avgElapsedSec: 42, buyPhaseCount: 0 }, 'mid', 60),
    ).toBe(true);

    // Sniper duels (never during buy phase)
    expect(matchesSniperClockFilter({ roundElapsedSec: 14 }, 'buy_phase', 100)).toBe(false);
    expect(matchesSniperClockFilter({ roundElapsedSec: 14 }, 'early', 25)).toBe(true);
    expect(matchesSniperClockFilter({ roundElapsedSec: 38 }, 'mid', 30)).toBe(false);
    expect(matchesSniperClockFilter({ roundElapsedSec: 72 }, 'late', 100)).toBe(true);
  });

  it('computes elevation range and formats tactical telemetry values safely', () => {
    const zRange = computeElevationRange(
      [{ position: { x: 0, y: 0, z: 200 } }],
      [{ centroid: { x: 0, y: 0, z: 1200 } }],
    );
    expect(zRange).toEqual({ min: 200, max: 1200 });
    expect(computeElevationRange([], [])).toEqual({ min: 0, max: 1000 });

    expect(clamp(150, 0, 100)).toBe(100);
    expect(clamp(Number.NaN, 0, 100)).toBe(0);
    expect(formatPct(58.34)).toBe('58.3%');
    expect(formatPct(Number.NaN)).toBe('0.0%');
    expect(formatSignedPct(13.1)).toBe('+13.1%');
    expect(formatSignedPct(-4.2)).toBe('-4.2%');
    expect(formatClockSec(74, false)).toBe('1:14');
    expect(formatClockSec(0, true)).toBe('Buy Phase');
    expect(formatCredits(16400)).toBe('16,400');
    expect(formatMeters(24.6)).toBe('24.6m');
    expect(formatLabel('arc-rose')).toBe('Arc Rose');
    expect(formatScoreLine({ A: 13, B: 8 })).toBe('13–8');
    expect(getCategoryMeta('placeable').hex).toBe('#f59e0b');
  });

  it('normalizes inverted or degenerate map bounds without collapsing span', () => {
    const inverted = normalizeBounds({
      min: { x: 4000, y: 3000 },
      max: { x: -4000, y: -3000 },
    });
    expect(inverted.min.x).toBe(-4000);
    expect(inverted.max.x).toBe(4000);
    expect(inverted.min.y).toBe(-3000);
    expect(inverted.max.y).toBe(3000);

    const flat = normalizeBounds({
      min: { x: 100, y: 200 },
      max: { x: 100, y: 200 },
    });
    expect(flat.max.x - flat.min.x).toBeGreaterThanOrEqual(1000);
    expect(flat.max.y - flat.min.y).toBeGreaterThanOrEqual(1000);
  });

  it('handles exact round-clock phase boundary seconds accurately', () => {
    // 25s belongs to early, 25.1s belongs to mid, 60s belongs to mid, 60.1s belongs to late
    expect(matchesUtilityClockFilter(25, false, 'early', 100)).toBe(true);
    expect(matchesUtilityClockFilter(25.1, false, 'early', 100)).toBe(false);
    expect(matchesUtilityClockFilter(25.1, false, 'mid', 100)).toBe(true);
    expect(matchesUtilityClockFilter(60, false, 'mid', 100)).toBe(true);
    expect(matchesUtilityClockFilter(60.1, false, 'mid', 100)).toBe(false);
    expect(matchesUtilityClockFilter(60.1, false, 'late', 100)).toBe(true);
    expect(
      matchesClusterClockFilter({ avgElapsedSec: 0, buyPhaseCount: 0 }, 'buy_phase', 0),
    ).toBe(true);
  });

  it('returns distinct category metadata for all utility categories', () => {
    expect(getCategoryMeta('placeable').hex).toBe('#f59e0b');
    expect(getCategoryMeta('smoke').hex).toBe('#06b6d4');
    expect(getCategoryMeta('recon').hex).toBe('#10b981');
    expect(getCategoryMeta('flash').hex).toBe('#a855f7');
    expect(getCategoryMeta('other').hex).toBe('#38bdf8');
  });

  it('formats negative buy-phase elapsed seconds accurately without clamping to zero', () => {
    expect(formatSeconds(-12.4)).toBe('Buy (-12.4s)');
    expect(formatSeconds(0)).toBe('0.0s');
    expect(formatSeconds(14.25)).toBe('14.3s');
    expect(formatClockSec(-8.5, true)).toBe('Buy (-8.5s)');
    expect(formatClockSec(-3.2, false)).toBe('Buy (-3.2s)');
  });

  it('marks purely vertical view vectors as hasHorizontal: false without fabricating North direction', () => {
    const straightUp = computeViewBearing({ x: 0, y: 0, z: 1 });
    expect(straightUp.valid).toBe(true);
    expect(straightUp.hasHorizontal).toBe(false);
    expect(straightUp.dx).toBe(0);
    expect(straightUp.dy).toBe(0);
    expect(straightUp.svgDir).toEqual({ x: 0, y: 0 });
    expect(straightUp.arenaDir).toEqual({ x: 0, y: 1, z: 0 });

    const straightDown = computeViewBearing({ x: 0, y: 0, z: -1 });
    expect(straightDown.valid).toBe(true);
    expect(straightDown.hasHorizontal).toBe(false);
    expect(straightDown.arenaDir.y).toBeCloseTo(-1, 5);

    const horizontal = computeViewBearing({ x: 0, y: 1, z: 0 });
    expect(horizontal.hasHorizontal).toBe(true);
  });
});
