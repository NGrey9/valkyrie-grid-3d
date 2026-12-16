import {
  AlertTriangle,
  Crosshair,
  Database,
  MapPin,
  ShieldAlert,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  clamp,
  formatCredits,
  formatLabel,
  formatMeters,
  formatPct,
  formatSeconds,
  formatSignedPct,
  getCategoryMeta,
  safeNumber,
} from '../lib/spatial';
import type {
  AntiStratCard,
  AntiStratPriority,
  AntiStratType,
  CategoryFilter,
  ConfidenceLevel,
  PlaystyleTag,
  SamplingQuality,
  SniperProfile,
  UtilityCluster,
  WorkbenchTab,
} from '../types/api';

export interface CoachWorkbenchProps {
  activeTab: WorkbenchTab;
  onChangeTab: (tab: WorkbenchTab) => void;
  categoryFilter: CategoryFilter;
  onChangeCategory: (category: CategoryFilter) => void;
  categoryCounts: Record<CategoryFilter, number>;
  clusters: UtilityCluster[];
  sniperProfiles: SniperProfile[];
  antiStratCards: AntiStratCard[];
  selectedClusterId: string | null;
  selectedSniperId: string | null;
  selectedAntiStratId: string | null;
  onSelectCluster: (cluster: UtilityCluster) => void;
  onSelectSniperProfile: (profile: SniperProfile) => void;
  onClearSniperFilter: () => void;
  onLocateAntiStrat: (card: AntiStratCard) => void;
  sampling?: SamplingQuality;
  isLoading?: boolean;
}

const CATEGORY_OPTIONS: ReadonlyArray<{
  value: CategoryFilter;
  label: string;
  dotColor: string;
}> = [
  { value: 'all', label: 'All', dotColor: '#38bdf8' },
  { value: 'placeable', label: 'Placeable', dotColor: '#f59e0b' },
  { value: 'smoke', label: 'Smoke', dotColor: '#06b6d4' },
  { value: 'recon', label: 'Recon', dotColor: '#10b981' },
  { value: 'flash', label: 'Flash', dotColor: '#a855f7' },
  { value: 'other', label: 'Other', dotColor: '#38bdf8' },
];

const PRIORITY_RANK: Record<AntiStratPriority, number> = {
  critical: 0,
  high: 1,
  medium: 2,
};

function priorityLabel(priority: AntiStratPriority): string {
  if (priority === 'critical') return 'CRITICAL';
  if (priority === 'high') return 'HIGH';
  return 'MED';
}

function confidenceLabel(confidence: ConfidenceLevel): string {
  if (confidence === 'high') return 'HIGH';
  if (confidence === 'medium') return 'MED';
  return 'LOW';
}

function antiStratTypeLabel(type: AntiStratType): string {
  switch (type) {
    case 'utility_setup':
      return 'Utility Setup';
    case 'operator_tendency':
      return 'Operator Tendency';
    case 'economy_trigger':
      return 'Economy Trigger';
  }
}

function playstyleClass(tag: PlaystyleTag): string {
  if (tag === 'Aggressive Early Peeker') return 'playstyle-pill--aggressive';
  if (tag === 'Pixel-Angle Anchor') return 'playstyle-pill--anchor';
  return 'playstyle-pill--hybrid';
}

export function CoachWorkbench({
  activeTab,
  onChangeTab,
  categoryFilter,
  onChangeCategory,
  categoryCounts,
  clusters,
  sniperProfiles,
  antiStratCards,
  selectedClusterId,
  selectedSniperId,
  selectedAntiStratId,
  onSelectCluster,
  onSelectSniperProfile,
  onClearSniperFilter,
  onLocateAntiStrat,
  sampling,
  isLoading = false,
}: CoachWorkbenchProps) {
  const sortedClusters = [...clusters].sort(
    (a, b) =>
      b.sampleCount - a.sampleCount ||
      b.frequencyPct - a.frequencyPct ||
      b.winRateDeltaPct - a.winRateDeltaPct,
  );

  const sortedSnipers = [...sniperProfiles].sort(
    (a, b) => b.sniperKills - a.sniperKills || b.roundsHeld - a.roundsHeld,
  );

  const sortedAntiStrats = [...antiStratCards].sort(
    (a, b) =>
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
      b.sampleSize - a.sampleSize,
  );

  return (
    <aside className="workbench-panel" aria-label="Coach Intelligence Deck">
      {/* Utility Category Filter Strip */}
      <div className="workbench-header">
        <div
          className="category-filter-bar"
          role="group"
          aria-label="Utility Category Filter"
        >
          {CATEGORY_OPTIONS.map((opt) => {
            const active = categoryFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                className={`category-pill ${active ? 'is-active' : ''}`}
                aria-pressed={active}
                onClick={() => onChangeCategory(opt.value)}
              >
                <span
                  className="category-dot"
                  style={{ backgroundColor: opt.dotColor }}
                  aria-hidden="true"
                />
                <span>{opt.label}</span>
                <span className="pill-count mono">{categoryCounts[opt.value] ?? 0}</span>
              </button>
            );
          })}
        </div>

        {/* 3 Focused Coach Tabs */}
        <div
          className="workbench-tabs"
          role="group"
          aria-label="Coach Intelligence Tabs"
        >
          <button
            type="button"
            className={`workbench-tab ${activeTab === 'utility' ? 'is-active' : ''}`}
            aria-pressed={activeTab === 'utility'}
            onClick={() => onChangeTab('utility')}
          >
            <Target size={14} aria-hidden="true" />
            <span>Utility Setups</span>
            <span className="tab-count mono">{sortedClusters.length}</span>
          </button>

          <button
            type="button"
            className={`workbench-tab ${activeTab === 'sniper' ? 'is-active' : ''}`}
            aria-pressed={activeTab === 'sniper'}
            onClick={() => onChangeTab('sniper')}
          >
            <Crosshair size={14} aria-hidden="true" />
            <span>Operator &amp; Sniper</span>
            <span className="tab-count mono">{sortedSnipers.length}</span>
          </button>

          <button
            type="button"
            className={`workbench-tab ${activeTab === 'antistrat' ? 'is-active' : ''}`}
            aria-pressed={activeTab === 'antistrat'}
            onClick={() => onChangeTab('antistrat')}
          >
            <ShieldAlert size={14} aria-hidden="true" />
            <span>Anti-Strat Brief</span>
            <span className="tab-count mono">{sortedAntiStrats.length}</span>
          </button>
        </div>
      </div>

      {/* Scrollable Intelligence Cards Body */}
      <div className="workbench-body">
        {activeTab === 'utility' && (
          <div className="card-stack" data-testid="tab-panel-utility">
            {isLoading && sortedClusters.length === 0 ? (
              <div className="empty-state" role="status">
                Streaming compressed GRID telemetry &amp; clustering 3D utility setups…
              </div>
            ) : sortedClusters.length === 0 ? (
              <div className="empty-state">
                No utility clusters match the current team, side, category, or round-clock filter.
              </div>
            ) : (
              sortedClusters.map((cluster) => {
                const meta = getCategoryMeta(cluster.category);
                const isSelected = selectedClusterId === cluster.clusterId;
                const deltaPositive = cluster.winRateDeltaPct > 0.05;
                const deltaNegative = cluster.winRateDeltaPct < -0.05;

                return (
                  <button
                    key={cluster.clusterId}
                    type="button"
                    className={`intel-card intel-card--clickable ${isSelected ? 'is-selected' : ''}`}
                    style={{ borderLeftColor: meta.hex }}
                    aria-pressed={isSelected}
                    onClick={() => onSelectCluster(cluster)}
                  >
                    <div className="card-top-row">
                      <div className="card-title-group">
                        <span
                          className="cat-badge"
                          style={{
                            color: meta.textHex,
                            backgroundColor: meta.bgTint,
                            borderColor: meta.borderTint,
                          }}
                        >
                          {meta.shortLabel}
                        </span>
                        <span className="card-title">
                          {formatLabel(cluster.agent)} · {formatLabel(cluster.ability)}
                        </span>
                      </div>
                      <span
                        className={`confidence-pill confidence-pill--${cluster.confidence}`}
                      >
                        {confidenceLabel(cluster.confidence)}
                      </span>
                    </div>

                    <div className="card-meta-row">
                      <span className="zone-label">{cluster.zoneLabel}</span>
                      <span className="team-side-tag">
                        {cluster.teamName} · {cluster.side === 'defender' ? 'DEF' : 'ATK'}
                      </span>
                    </div>

                    <div className="metric-grid metric-grid--4">
                      <div className="metric-cell">
                        <span className="metric-label">Sample Size</span>
                        <span className="metric-val mono">
                          n={cluster.sampleCount} ({cluster.uniqueRounds}/
                          {cluster.sideRoundsTotal} rds)
                        </span>
                      </div>
                      <div className="metric-cell">
                        <span className="metric-label">Deploy Freq</span>
                        <span className="metric-val mono">
                          {formatPct(cluster.frequencyPct)}
                        </span>
                      </div>
                      <div className="metric-cell">
                        <span className="metric-label">Avg Timing</span>
                        <span className="metric-val mono">
                          {formatSeconds(cluster.avgElapsedSec)}
                        </span>
                      </div>
                      <div className="metric-cell">
                        <span className="metric-label">WR Delta</span>
                        <span
                          className={`metric-val mono ${
                            deltaPositive
                              ? 'val-positive'
                              : deltaNegative
                                ? 'val-negative'
                                : 'val-neutral'
                          }`}
                        >
                          {deltaPositive && (
                            <TrendingUp size={12} aria-hidden="true" />
                          )}
                          {deltaNegative && (
                            <TrendingDown size={12} aria-hidden="true" />
                          )}
                          {formatSignedPct(cluster.winRateDeltaPct)}
                        </span>
                      </div>
                    </div>

                    <div className="cluster-footer-row mono">
                      <div className="freq-bar-track" aria-hidden="true">
                        <div
                          className="freq-bar-fill"
                          style={{
                            width: `${clamp(cluster.frequencyPct, 4, 100)}%`,
                            backgroundColor: meta.hex,
                          }}
                        />
                      </div>
                      <span className="footer-chip">
                        Buy Phase: {cluster.buyPhaseCount}
                      </span>
                      <span className="footer-chip">
                        WR: {formatPct(cluster.roundWinRatePct)}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}

        {activeTab === 'sniper' && (
          <div className="card-stack" data-testid="tab-panel-sniper">
            {selectedSniperId && (
              <div className="filter-banner">
                <span>Highlighting selected player sightlines on 3D map</span>
                <button
                  type="button"
                  className="mini-action-btn"
                  onClick={onClearSniperFilter}
                >
                  Show All Snipers
                </button>
              </div>
            )}

            {isLoading && sortedSnipers.length === 0 ? (
              <div className="empty-state" role="status">
                Streaming compressed GRID telemetry &amp; profiling Operator/Outlaw economy…
              </div>
            ) : sortedSnipers.length === 0 ? (
              <div className="empty-state">
                No Operator, Outlaw, or Odin profiles match the current team/side filter.
              </div>
            ) : (
              sortedSnipers.map((profile) => {
                const isSelected = selectedSniperId === profile.playerId;
                const killSum = Math.max(
                  1,
                  profile.earlyPeekKills +
                    profile.midHoldKills +
                    profile.postPlantKills,
                );
                const earlyPct = (profile.earlyPeekKills / killSum) * 100;
                const midPct = (profile.midHoldKills / killSum) * 100;
                const postPct = (profile.postPlantKills / killSum) * 100;

                return (
                  <button
                    key={profile.playerId}
                    type="button"
                    className={`intel-card intel-card--clickable intel-card--sniper ${isSelected ? 'is-selected' : ''}`}
                    aria-pressed={isSelected}
                    onClick={() => onSelectSniperProfile(profile)}
                  >
                    <div className="card-top-row">
                      <div className="card-title-group">
                        <span className="card-title">{profile.playerName}</span>
                        <span className="agent-sub">{formatLabel(profile.agent)}</span>
                        <span className="team-side-tag">
                          {profile.teamName} ·{' '}
                          {profile.preferredSide === 'defender'
                            ? 'DEF'
                            : profile.preferredSide === 'attacker'
                              ? 'ATK'
                              : 'BAL'}
                        </span>
                      </div>
                      <span
                        className={`playstyle-pill ${playstyleClass(profile.playstyleTag)}`}
                      >
                        {profile.playstyleTag}
                      </span>
                    </div>

                    <div className="weapon-row">
                      {profile.weaponsUsed.map((weapon) => (
                        <span key={weapon} className="weapon-badge">
                          {formatLabel(weapon)}
                        </span>
                      ))}
                      <span className="sniper-kill-summary mono">
                        {profile.sniperKills} kills · {profile.openingPicks} opening picks
                      </span>
                    </div>

                    <div className="metric-grid metric-grid--3">
                      <div className="metric-cell">
                        <span className="metric-label">Buy Rate</span>
                        <span className="metric-val mono">
                          {formatPct(profile.buyRatePct)} (n={profile.roundsHeld}/
                          {profile.totalRounds})
                        </span>
                      </div>
                      <div className="metric-cell">
                        <span className="metric-label">Min Bank / Avg Loadout</span>
                        <span className="metric-val mono">
                          {formatCredits(profile.minTeamBank)} /{' '}
                          {formatCredits(profile.avgLoadoutValue)}
                        </span>
                      </div>
                      <div className="metric-cell">
                        <span className="metric-label">Avg Dist / Hold WR</span>
                        <span className="metric-val mono">
                          {formatMeters(profile.avgEngagementMeters)} ·{' '}
                          {formatPct(profile.roundWinRateWhenHoldingPct)}
                        </span>
                      </div>
                    </div>

                    <div className="phase-breakdown">
                      <div className="phase-bar" aria-hidden="true">
                        <span
                          className="phase-seg phase-seg--early"
                          style={{ width: `${earlyPct}%` }}
                        />
                        <span
                          className="phase-seg phase-seg--mid"
                          style={{ width: `${midPct}%` }}
                        />
                        <span
                          className="phase-seg phase-seg--post"
                          style={{ width: `${postPct}%` }}
                        />
                      </div>
                      <div className="phase-legend mono">
                        <span>Early: {profile.earlyPeekKills}</span>
                        <span>Mid: {profile.midHoldKills}</span>
                        <span>Post-Plant: {profile.postPlantKills}</span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}

        {activeTab === 'antistrat' && (
          <div className="card-stack" data-testid="tab-panel-antistrat">
            {isLoading && sortedAntiStrats.length === 0 ? (
              <div className="empty-state" role="status">
                Streaming compressed GRID telemetry &amp; ranking anti-strat evidence…
              </div>
            ) : sortedAntiStrats.length === 0 ? (
              <div className="empty-state">
                No evidence-backed anti-strat briefs match the current team/side filter.
              </div>
            ) : (
              sortedAntiStrats.map((card) => {
                const isSelected = selectedAntiStratId === card.id;
                const deltaPos = card.winRateDeltaPct > 0.05;
                const deltaNeg = card.winRateDeltaPct < -0.05;

                return (
                  <article
                    key={card.id}
                    className={`intel-card intel-card--antistrat ${isSelected ? 'is-selected' : ''}`}
                  >
                    <div className="card-top-row">
                      <div className="card-title-group">
                        <span
                          className={`priority-pill priority-pill--${card.priority}`}
                        >
                          <AlertTriangle size={11} aria-hidden="true" />
                          {priorityLabel(card.priority)}
                        </span>
                        <span className="type-chip">
                          {antiStratTypeLabel(card.type)}
                        </span>
                        <span className="team-side-tag">
                          {card.teamName} · {card.side === 'defender' ? 'DEF' : 'ATK'}
                        </span>
                      </div>
                      <span
                        className={`impact-badge mono ${
                          deltaPos
                            ? 'val-positive'
                            : deltaNeg
                              ? 'val-negative'
                              : 'val-neutral'
                        }`}
                      >
                        {formatSignedPct(card.winRateDeltaPct)} WR Δ
                      </span>
                    </div>

                    <h3 className="antistrat-headline">{card.headline}</h3>

                    <p className="antistrat-evidence">
                      <span className="evidence-n mono">n={card.sampleSize}</span>
                      {card.evidence}
                    </p>

                    <div className="antistrat-rec">
                      <span className="rec-label">Counter-Utility Action</span>
                      <p className="rec-text">{card.recommendation}</p>
                    </div>

                    <div className="antistrat-actions">
                      <span className="coord-hint mono">
                        ({Math.round(safeNumber(card.focusCoords?.x))},{' '}
                        {Math.round(safeNumber(card.focusCoords?.y))})
                      </span>
                      <button
                        type="button"
                        className="locate-btn"
                        onClick={() => onLocateAntiStrat(card)}
                      >
                        <MapPin size={13} aria-hidden="true" />
                        Locate on 3D Map
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Bottom Data Quality & Methodology Strip */}
      <footer
        className="quality-strip"
        data-testid="data-quality-strip"
        aria-label="Data Quality and Methodology"
      >
        <div className="quality-title">
          <Database size={12} aria-hidden="true" />
          <span>Telemetry Audit</span>
        </div>
        {sampling ? (
          <div className="quality-metrics mono">
            <span
              className={`quality-hz ${
                sampling.hzClass === '5Hz' ? 'is-5hz' : 'is-1hz'
              }`}
            >
              {sampling.hzClass} ({sampling.medianIntervalMs}ms)
            </span>
            <span>ok: {sampling.okCount}</span>
            <span>gap_repaired: {sampling.gapRepairedCount}</span>
            <span>extrap: {sampling.extrapolatedCount}</span>
            <span>dropped: {sampling.droppedMissingCount}</span>
          </div>
        ) : (
          <span className="quality-metrics mono">Awaiting match telemetry…</span>
        )}
      </footer>
    </aside>
  );
}
