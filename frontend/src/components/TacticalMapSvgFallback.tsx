import type { KeyboardEvent } from 'react';
import {
  SVG_INNER_SIZE,
  SVG_PADDING,
  SVG_VIEWBOX_SIZE,
  computeViewBearing,
  formatLabel,
  formatMeters,
  formatSignedPct,
  getCategoryMeta,
  mapToArenaCoords,
  type ElevationRange,
} from '../lib/spatial';
import type {
  FocusTarget,
  LayerVisibility,
  MapBounds,
  SniperDuel,
  UtilityCluster,
  UtilityEvent,
} from '../types/api';

export interface TacticalMapSvgFallbackProps {
  mapName: string;
  bounds: MapBounds;
  zRange: ElevationRange;
  clusters: UtilityCluster[];
  utilityEvents: UtilityEvent[];
  sniperDuels: SniperDuel[];
  layers: LayerVisibility;
  selectedClusterId: string | null;
  selectedSniperId: string | null;
  focusTarget: FocusTarget | null;
  onSelectCluster: (cluster: UtilityCluster) => void;
  onSelectSniperDuel: (duel: SniperDuel) => void;
  reason?: 'unavailable' | 'context_lost';
}

const GRID_DIVISIONS = 8;

const SECTORS: ReadonlyArray<{ label: string; nx: number; ny: number }> = [
  { label: 'NW', nx: 0.14, ny: 0.86 },
  { label: 'NE', nx: 0.86, ny: 0.86 },
  { label: 'MID', nx: 0.5, ny: 0.5 },
  { label: 'SW', nx: 0.14, ny: 0.14 },
  { label: 'SE', nx: 0.86, ny: 0.14 },
];

function handleActivateKey(
  event: KeyboardEvent<SVGGElement>,
  callback: () => void,
): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    callback();
  }
}

export function TacticalMapSvgFallback({
  mapName,
  bounds,
  zRange,
  clusters,
  utilityEvents,
  sniperDuels,
  layers,
  selectedClusterId,
  selectedSniperId,
  focusTarget,
  onSelectCluster,
  onSelectSniperDuel,
  reason = 'unavailable',
}: TacticalMapSvgFallbackProps) {
  const gridLines: number[] = [];
  for (let i = 0; i <= GRID_DIVISIONS; i += 1) {
    gridLines.push(SVG_PADDING + (SVG_INNER_SIZE / GRID_DIVISIONS) * i);
  }

  const focusPoint = focusTarget
    ? mapToArenaCoords(focusTarget.coords, bounds, zRange)
    : null;

  return (
    <div
      className="svg-fallback-stage"
      data-testid="tactical-map-svg-fallback"
      aria-label={`${formatLabel(mapName)} 2D SVG Tactical Map`}
    >
      <div className="svg-fallback-badge mono">
        {reason === 'context_lost'
          ? '2D SVG Fallback (WebGL Context Recovered)'
          : '2D SVG Tactical Mode'}
      </div>

      <svg
        viewBox={`0 0 ${SVG_VIEWBOX_SIZE} ${SVG_VIEWBOX_SIZE}`}
        className="svg-tactical-canvas"
        role="group"
        aria-label={`Tactical spatial layout for ${formatLabel(mapName)}`}
      >
        <defs>
          <radialGradient id="vg-arena-bg" cx="50%" cy="50%" r="65%">
            <stop offset="0%" stopColor="#101d35" />
            <stop offset="70%" stopColor="#0a1222" />
            <stop offset="100%" stopColor="#060a13" />
          </radialGradient>
          <filter id="vg-glow" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Arena background */}
        <rect
          x={0}
          y={0}
          width={SVG_VIEWBOX_SIZE}
          height={SVG_VIEWBOX_SIZE}
          fill="url(#vg-arena-bg)"
        />

        {/* Gridlines & border ticks */}
        <g aria-hidden="true">
          {gridLines.map((pos, idx) => {
            const isMid = idx === GRID_DIVISIONS / 2;
            const stroke = isMid
              ? 'rgba(56, 189, 248, 0.28)'
              : 'rgba(148, 163, 184, 0.13)';
            return (
              <g key={pos}>
                <line
                  x1={pos}
                  y1={SVG_PADDING}
                  x2={pos}
                  y2={SVG_VIEWBOX_SIZE - SVG_PADDING}
                  stroke={stroke}
                  strokeWidth={isMid ? 1.5 : 1}
                  strokeDasharray={isMid ? '6 6' : undefined}
                />
                <line
                  x1={SVG_PADDING}
                  y1={pos}
                  x2={SVG_VIEWBOX_SIZE - SVG_PADDING}
                  y2={pos}
                  stroke={stroke}
                  strokeWidth={isMid ? 1.5 : 1}
                  strokeDasharray={isMid ? '6 6' : undefined}
                />
                {/* Border ticks */}
                <line
                  x1={pos}
                  y1={SVG_PADDING - 8}
                  x2={pos}
                  y2={SVG_PADDING}
                  stroke="rgba(56, 189, 248, 0.45)"
                  strokeWidth={1.5}
                />
                <line
                  x1={SVG_PADDING - 8}
                  y1={pos}
                  x2={SVG_PADDING}
                  y2={pos}
                  stroke="rgba(56, 189, 248, 0.45)"
                  strokeWidth={1.5}
                />
              </g>
            );
          })}

          {/* Outer tactical perimeter frame */}
          <rect
            x={SVG_PADDING}
            y={SVG_PADDING}
            width={SVG_INNER_SIZE}
            height={SVG_INNER_SIZE}
            fill="none"
            stroke="rgba(56, 189, 248, 0.42)"
            strokeWidth={2}
            rx={6}
          />

          {/* Sector quadrant labels */}
          {SECTORS.map((sec) => {
            const sx = SVG_PADDING + sec.nx * SVG_INNER_SIZE;
            const sy = SVG_PADDING + (1 - sec.ny) * SVG_INNER_SIZE;
            return (
              <text
                key={sec.label}
                x={sx}
                y={sy}
                textAnchor="middle"
                dominantBaseline="central"
                fill="rgba(148, 163, 184, 0.34)"
                fontSize={sec.label === 'MID' ? 28 : 24}
                fontWeight={700}
                fontFamily="Space Grotesk, system-ui, sans-serif"
                letterSpacing="0.18em"
              >
                {sec.label}
              </text>
            );
          })}

          {/* Elevation contour halos derived from cluster Z heights */}
          {clusters.map((cluster) => {
            const pt = mapToArenaCoords(cluster.centroid, bounds, zRange);
            const contourR = 26 + pt.y * 22;
            return (
              <circle
                key={`contour-${cluster.clusterId}`}
                cx={pt.svgX}
                cy={pt.svgY}
                r={contourR}
                fill="none"
                stroke="rgba(56, 189, 248, 0.14)"
                strokeWidth={1}
                strokeDasharray="4 4"
              />
            );
          })}
        </g>

        {/* Individual utility casts */}
        {layers.casts && (
          <g aria-label="Individual Utility Casts">
            {utilityEvents.map((ev) => {
              const pt = mapToArenaCoords(ev.position, bounds, zRange);
              const meta = getCategoryMeta(ev.category);
              const bearing = computeViewBearing(ev.view);
              const tipX = pt.svgX + bearing.svgDir.x * 16;
              const tipY = pt.svgY + bearing.svgDir.y * 16;
              return (
                <g key={ev.id} opacity={0.62}>
                  {bearing.valid && bearing.hasHorizontal && (
                    <line
                      x1={pt.svgX}
                      y1={pt.svgY}
                      x2={tipX}
                      y2={tipY}
                      stroke={meta.hex}
                      strokeWidth={1.25}
                      strokeOpacity={0.55}
                    />
                  )}
                  <circle cx={pt.svgX} cy={pt.svgY} r={3.2} fill={meta.hex} />
                </g>
              );
            })}
          </g>
        )}

        {/* Operator / Sniper kill-line arcs */}
        {layers.sniperLines && (
          <g aria-label="Sniper Kill Sightlines">
            {sniperDuels.map((duel) => {
              const kPt = mapToArenaCoords(duel.killerPos, bounds, zRange);
              const vPt = mapToArenaCoords(duel.victimPos, bounds, zRange);
              const isHighlighted =
                !selectedSniperId || duel.killerId === selectedSniperId;
              const opacity = isHighlighted ? 0.92 : 0.18;

              const midX = (kPt.svgX + vPt.svgX) / 2;
              const midY = (kPt.svgY + vPt.svgY) / 2;
              const dx = vPt.svgX - kPt.svgX;
              const dy = vPt.svgY - kPt.svgY;
              const dist = Math.hypot(dx, dy) || 1;
              const arcLift = Math.min(48, dist * 0.16);
              const ctrlX = midX - (dy / dist) * arcLift;
              const ctrlY = midY + (dx / dist) * arcLift;

              const d = `M ${kPt.svgX.toFixed(1)} ${kPt.svgY.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${vPt.svgX.toFixed(1)} ${vPt.svgY.toFixed(1)}`;
              const label = `${duel.killerName} (${formatLabel(duel.weapon)}) eliminated ${duel.victimName} at ${formatMeters(duel.distanceMeters)}${duel.firstKill ? ', opening pick' : ''}`;

              return (
                <g
                  key={duel.id}
                  role="button"
                  tabIndex={0}
                  aria-label={label}
                  className="svg-interactive-marker"
                  opacity={opacity}
                  onClick={() => onSelectSniperDuel(duel)}
                  onKeyDown={(e) =>
                    handleActivateKey(e, () => onSelectSniperDuel(duel))
                  }
                >
                  <path
                    d={d}
                    fill="none"
                    stroke="#f43f5e"
                    strokeWidth={isHighlighted ? 2.6 : 1.5}
                    strokeLinecap="round"
                    filter={isHighlighted ? 'url(#vg-glow)' : undefined}
                  />
                  {/* Opening-pick halo */}
                  {duel.firstKill && (
                    <circle
                      cx={kPt.svgX}
                      cy={kPt.svgY}
                      r={16}
                      fill="none"
                      stroke="#fbbf24"
                      strokeWidth={1.8}
                      strokeDasharray="4 3"
                    />
                  )}
                  {/* Killer anchor diamond */}
                  <polygon
                    points={`${kPt.svgX},${kPt.svgY - 9} ${kPt.svgX + 9},${kPt.svgY} ${kPt.svgX},${kPt.svgY + 9} ${kPt.svgX - 9},${kPt.svgY}`}
                    fill="#f43f5e"
                    stroke="#fff1f2"
                    strokeWidth={1.5}
                  />
                  {/* Victim impact ring */}
                  <circle
                    cx={vPt.svgX}
                    cy={vPt.svgY}
                    r={6.5}
                    fill="rgba(244, 63, 94, 0.22)"
                    stroke="#fda4af"
                    strokeWidth={1.8}
                  />
                </g>
              );
            })}
          </g>
        )}

        {/* Utility placement clusters with aim-direction cones */}
        {layers.clusters && (
          <g aria-label="Utility Placement Clusters">
            {clusters.map((cluster) => {
              const pt = mapToArenaCoords(cluster.centroid, bounds, zRange);
              const meta = getCategoryMeta(cluster.category);
              const bearing = computeViewBearing(cluster.avgView);
              const isSelected = selectedClusterId === cluster.clusterId;
              const radius = Math.min(20, 9 + Math.sqrt(Math.max(cluster.sampleCount, 1)) * 2.4);

              // Sightline cone wedge geometry (length 58, half-angle 20 deg)
              const coneLen = isSelected ? 74 : 56;
              const halfAngle = 0.34;
              const baseAngle = Math.atan2(bearing.svgDir.y, bearing.svgDir.x);
              const leftX = pt.svgX + Math.cos(baseAngle - halfAngle) * coneLen;
              const leftY = pt.svgY + Math.sin(baseAngle - halfAngle) * coneLen;
              const rightX = pt.svgX + Math.cos(baseAngle + halfAngle) * coneLen;
              const rightY = pt.svgY + Math.sin(baseAngle + halfAngle) * coneLen;
              const tipX = pt.svgX + bearing.svgDir.x * (coneLen + 6);
              const tipY = pt.svgY + bearing.svgDir.y * (coneLen + 6);

              const ariaLabel = `${formatLabel(cluster.agent)} ${formatLabel(cluster.ability)} cluster in ${cluster.zoneLabel}, ${cluster.sampleCount} casts, win rate delta ${formatSignedPct(cluster.winRateDeltaPct)}`;

              return (
                <g
                  key={cluster.clusterId}
                  role="button"
                  tabIndex={0}
                  aria-label={ariaLabel}
                  className="svg-interactive-marker"
                  onClick={() => onSelectCluster(cluster)}
                  onKeyDown={(e) =>
                    handleActivateKey(e, () => onSelectCluster(cluster))
                  }
                >
                  {/* Aim-direction translucent cone */}
                  {bearing.valid && bearing.hasHorizontal && (
                    <>
                      <polygon
                        points={`${pt.svgX},${pt.svgY} ${leftX.toFixed(1)},${leftY.toFixed(1)} ${rightX.toFixed(1)},${rightY.toFixed(1)}`}
                        fill={meta.hex}
                        fillOpacity={isSelected ? 0.34 : 0.2}
                        stroke={meta.hex}
                        strokeOpacity={isSelected ? 0.85 : 0.45}
                        strokeWidth={1.2}
                      />
                      <line
                        x1={pt.svgX}
                        y1={pt.svgY}
                        x2={tipX}
                        y2={tipY}
                        stroke={meta.textHex}
                        strokeWidth={isSelected ? 2.4 : 1.5}
                      />
                    </>
                  )}

                  {/* Footprint aura */}
                  <circle
                    cx={pt.svgX}
                    cy={pt.svgY}
                    r={radius + (isSelected ? 7 : 3)}
                    fill={meta.hex}
                    fillOpacity={isSelected ? 0.24 : 0.14}
                    stroke={isSelected ? '#f8fafc' : meta.hex}
                    strokeWidth={isSelected ? 2.4 : 1.4}
                  />

                  {/* Beacon core */}
                  <circle
                    cx={pt.svgX}
                    cy={pt.svgY}
                    r={radius * 0.62}
                    fill={meta.hex}
                    stroke="#070b14"
                    strokeWidth={1.8}
                    filter={isSelected ? 'url(#vg-glow)' : undefined}
                  />

                  {/* Sample count badge */}
                  <text
                    x={pt.svgX}
                    y={pt.svgY + 1}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#040914"
                    fontSize={10}
                    fontWeight={700}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {cluster.sampleCount}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {/* Active pulsing focus reticle */}
        {focusPoint && focusTarget && (
          <g
            data-testid="svg-focus-beacon"
            aria-label={`Focused coordinate: ${focusTarget.label}`}
            pointerEvents="none"
          >
            <circle
              cx={focusPoint.svgX}
              cy={focusPoint.svgY}
              r={34}
              fill="none"
              stroke={focusTarget.color}
              strokeWidth={2}
              strokeDasharray="6 4"
              className="svg-pulse-ring"
            />
            <circle
              cx={focusPoint.svgX}
              cy={focusPoint.svgY}
              r={20}
              fill="none"
              stroke="#f8fafc"
              strokeWidth={1.8}
            />
            <line
              x1={focusPoint.svgX - 28}
              y1={focusPoint.svgY}
              x2={focusPoint.svgX - 14}
              y2={focusPoint.svgY}
              stroke="#f8fafc"
              strokeWidth={1.8}
            />
            <line
              x1={focusPoint.svgX + 14}
              y1={focusPoint.svgY}
              x2={focusPoint.svgX + 28}
              y2={focusPoint.svgY}
              stroke="#f8fafc"
              strokeWidth={1.8}
            />
            <line
              x1={focusPoint.svgX}
              y1={focusPoint.svgY - 28}
              x2={focusPoint.svgX}
              y2={focusPoint.svgY - 14}
              stroke="#f8fafc"
              strokeWidth={1.8}
            />
            <line
              x1={focusPoint.svgX}
              y1={focusPoint.svgY + 14}
              x2={focusPoint.svgX}
              y2={focusPoint.svgY + 28}
              stroke="#f8fafc"
              strokeWidth={1.8}
            />
          </g>
        )}
      </svg>
    </div>
  );
}
