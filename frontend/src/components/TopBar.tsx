import { Activity, Crosshair, Database, Shield } from 'lucide-react';
import { formatLabel, formatScoreLine } from '../lib/spatial';
import type {
  DataMode,
  GameSummary,
  SamplingQuality,
  SeriesMeta,
  SideFilter,
  TeamRef,
} from '../types/api';

export interface TopBarProps {
  mode: DataMode;
  seriesList: SeriesMeta[];
  selectedSeriesId: string;
  onSelectSeries: (seriesId: string) => void;
  availableMaps: GameSummary[];
  selectedMap: string;
  onSelectMap: (map: string) => void;
  teams: TeamRef[];
  selectedTeamId: string;
  onSelectTeam: (teamId: string) => void;
  sideFilter: SideFilter;
  onSelectSide: (side: SideFilter) => void;
  sampling?: SamplingQuality;
  isLoading: boolean;
}

const SIDE_OPTIONS: ReadonlyArray<{ value: SideFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'defender', label: 'Defense' },
  { value: 'attacker', label: 'Attack' },
];

export function TopBar({
  mode,
  seriesList,
  selectedSeriesId,
  onSelectSeries,
  availableMaps,
  selectedMap,
  onSelectMap,
  teams,
  selectedTeamId,
  onSelectTeam,
  sideFilter,
  onSelectSide,
  sampling,
  isLoading,
}: TopBarProps) {
  const activeSeries = seriesList.find((s) => s.seriesId === selectedSeriesId);

  return (
    <header className="topbar" aria-label="Coach Telemetry Bar">
      <div className="topbar-row topbar-row--brand">
        <div className="brand-cluster">
          <div className="brand-emblem" aria-hidden="true">
            <Crosshair size={18} strokeWidth={2.2} />
          </div>
          <div className="brand-text">
            <div className="brand-title-line">
              <h1 className="brand-name">ValkyrieGrid 3D</h1>
              <span className="brand-tag">Cloud9 × JetBrains</span>
            </div>
            <p className="brand-sub">
              VALORANT Tactical Utility Placement &amp; Operator Profiler
            </p>
          </div>
        </div>

        <div className="telemetry-badges" aria-label="Feed Quality Telemetry">
          {mode === 'grid_live' ? (
            <span className="status-pill status-pill--live">
              <span className="status-dot status-dot--live" aria-hidden="true" />
              GRID LIVE
            </span>
          ) : (
            <span className="status-pill status-pill--demo">
              <Database size={12} aria-hidden="true" />
              SYNTHETIC DEMO
            </span>
          )}

          {sampling && (
            <>
              <span
                className={`status-pill mono ${
                  sampling.hzClass === '5Hz'
                    ? 'status-pill--hz5'
                    : 'status-pill--hz1'
                }`}
                title={`Median telemetry interval: ${sampling.medianIntervalMs}ms`}
              >
                <Activity size={12} aria-hidden="true" />
                {sampling.hzClass === '5Hz'
                  ? '5Hz High-Precision'
                  : '1Hz Low-Rate'}
              </span>

              <span
                className="status-pill status-pill--quality mono"
                title={`OK: ${sampling.okCount} | Gap Repaired: ${sampling.gapRepairedCount} | Extrapolated: ${sampling.extrapolatedCount} | Dropped: ${sampling.droppedMissingCount}`}
              >
                gap_repaired: {sampling.gapRepairedCount}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="topbar-row topbar-row--controls">
        <div className="control-block control-block--series">
          <label className="control-label" htmlFor="series-selector">
            Series
            {activeSeries?.isCloud9 && (
              <span className="inline-chip inline-chip--c9">
                <Shield size={11} aria-hidden="true" />
                Cloud9
              </span>
            )}
            {activeSeries?.isLocal && (
              <span className="inline-chip inline-chip--local">Local Ready</span>
            )}
          </label>
          <select
            id="series-selector"
            aria-label="Select Series"
            className="tactical-select"
            value={selectedSeriesId}
            disabled={isLoading || seriesList.length === 0}
            onChange={(e) => onSelectSeries(e.target.value)}
          >
            {seriesList.map((series) => {
              const prefix = [
                series.isCloud9 ? '[C9]' : '',
                series.isLocal
                  ? '● Local'
                  : '○ Index Only — clone STL_DATA_DIR file to analyze',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <option
                  key={series.seriesId}
                  value={series.seriesId}
                  disabled={!series.isLocal}
                >
                  {prefix} · {series.teams} ({series.event})
                </option>
              );
            })}
          </select>
        </div>

        <div className="control-block control-block--maps">
          <span className="control-label">Map Switcher</span>
          <div className="pill-group" role="group" aria-label="Map Switcher">
            {availableMaps.map((game) => {
              const active = game.map === selectedMap;
              const scoreStr = formatScoreLine(game.scores);
              return (
                <button
                  key={`${game.gameId}-${game.map}`}
                  type="button"
                  className={`tactical-pill ${active ? 'is-active' : ''}`}
                  aria-pressed={active}
                  disabled={isLoading}
                  onClick={() => onSelectMap(game.map)}
                >
                  <span>{formatLabel(game.map)}</span>
                  {scoreStr && <span className="pill-score mono">{scoreStr}</span>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="control-block control-block--team">
          <label className="control-label" htmlFor="team-focus-selector">
            Team Focus
          </label>
          <select
            id="team-focus-selector"
            aria-label="Team Focus"
            className="tactical-select"
            value={selectedTeamId}
            disabled={isLoading}
            onChange={(e) => onSelectTeam(e.target.value)}
          >
            <option value="all">All Teams</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
        </div>

        <div className="control-block control-block--side">
          <span className="control-label">Side</span>
          <div className="pill-group" role="group" aria-label="Side Filter">
            {SIDE_OPTIONS.map((opt) => {
              const active = sideFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  className={`tactical-pill ${active ? 'is-active' : ''}`}
                  aria-pressed={active}
                  onClick={() => onSelectSide(opt.value)}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </header>
  );
}
