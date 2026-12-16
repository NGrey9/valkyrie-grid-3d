import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { CoachWorkbench } from './components/CoachWorkbench';
import { TacticalMap3D } from './components/TacticalMap3D';
import { TopBar } from './components/TopBar';
import { fetchMatchAnalysis, fetchSeries } from './lib/api';
import {
  formatLabel,
  getCategoryMeta,
  matchesClusterClockFilter,
  matchesSniperClockFilter,
  matchesUtilityClockFilter,
  normalizeBounds,
} from './lib/spatial';
import type {
  AntiStratCard,
  CategoryFilter,
  ClockPhaseFilter,
  DataMode,
  FocusTarget,
  LayerVisibility,
  MatchAnalysis,
  SeriesMeta,
  SideFilter,
  SniperDuel,
  SniperProfile,
  UtilityCluster,
  WorkbenchTab,
} from './types/api';

function pickInitialSeriesId(series: SeriesMeta[]): string {
  const localC9 = series.find((s) => s.isLocal && s.isCloud9);
  if (localC9) return localC9.seriesId;
  const anyLocal = series.find((s) => s.isLocal);
  if (anyLocal) return anyLocal.seriesId;
  const anyC9 = series.find((s) => s.isCloud9);
  if (anyC9) return anyC9.seriesId;
  return series[0]?.seriesId ?? 'synthetic-demo';
}

export function App() {
  const [mode, setMode] = useState<DataMode>('synthetic_demo');
  const [seriesList, setSeriesList] = useState<SeriesMeta[]>([]);
  const [selectedSeriesId, setSelectedSeriesId] = useState<string>('');
  const [requestedMap, setRequestedMap] = useState<string>('');
  const [analysis, setAnalysis] = useState<MatchAnalysis | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  // Coach tactical filters
  const [selectedTeamId, setSelectedTeamId] = useState<string>('all');
  const [sideFilter, setSideFilter] = useState<SideFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [clockPhase, setClockPhase] = useState<ClockPhaseFilter>('all');
  const [maxClockSec, setMaxClockSec] = useState<number>(100);
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('utility');

  const [layers, setLayers] = useState<LayerVisibility>({
    clusters: true,
    casts: true,
    sniperLines: true,
  });

  // Spatial focus & selection state
  const [selectedClusterId, setSelectedClusterId] = useState<string | null>(null);
  const [selectedSniperId, setSelectedSniperId] = useState<string | null>(null);
  const [selectedAntiStratId, setSelectedAntiStratId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);

  // Bootstrap series list
  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setErrorMessage(null);

    fetchSeries(undefined, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setMode(res.mode);
        setSeriesList(res.series);
        const initialId = pickInitialSeriesId(res.series);
        setSelectedSeriesId(initialId);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : 'Unable to reach analytics backend.';
        setAnalysis(null);
        setErrorMessage(msg);
        setIsLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [reloadNonce]);

  // Fetch match analysis whenever selectedSeriesId or requestedMap changes
  useEffect(() => {
    if (!selectedSeriesId) return undefined;
    const controller = new AbortController();
    setIsLoading(true);
    setErrorMessage(null);

    fetchMatchAnalysis(selectedSeriesId, requestedMap || undefined, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setAnalysis(data);
        setMode(data.mode);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : 'Failed to load match analysis.';
        setAnalysis(null);
        setErrorMessage(msg);
        setIsLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [selectedSeriesId, requestedMap, reloadNonce]);

  const clearSelection = useCallback(() => {
    setSelectedClusterId(null);
    setSelectedSniperId(null);
    setSelectedAntiStratId(null);
    setFocusTarget(null);
  }, []);

  const handleSelectSeries = useCallback(
    (seriesId: string) => {
      setSelectedSeriesId(seriesId);
      setRequestedMap('');
      setSelectedTeamId('all');
      setAnalysis(null);
      clearSelection();
    },
    [clearSelection],
  );

  const activeMap = analysis?.selectedGame.map ?? requestedMap;

  const handleSelectMap = useCallback(
    (map: string) => {
      if (map === activeMap) return;
      setRequestedMap(map);
      clearSelection();
    },
    [activeMap, clearSelection],
  );

  const handleToggleLayer = useCallback((layer: keyof LayerVisibility) => {
    setLayers((prev) => ({ ...prev, [layer]: !prev[layer] }));
  }, []);

  const handleChangeClockPhase = useCallback((phase: ClockPhaseFilter) => {
    setClockPhase(phase);
    if (phase === 'early') {
      setMaxClockSec(25);
    } else if (phase === 'mid') {
      setMaxClockSec(60);
    } else {
      setMaxClockSec(100);
    }
  }, []);

  const selectedTeamName = useMemo(() => {
    if (selectedTeamId === 'all' || !analysis) return null;
    return analysis.teams.find((t) => t.id === selectedTeamId)?.name ?? null;
  }, [analysis, selectedTeamId]);

  // Clusters filtered by team, side, and round-clock (before category filter, for category counts)
  const baseClusters = useMemo(() => {
    if (!analysis) return [];
    return analysis.utilityClusters.filter((c) => {
      if (selectedTeamId !== 'all' && c.teamId !== selectedTeamId) return false;
      if (sideFilter !== 'all' && c.side !== sideFilter) return false;
      if (!matchesClusterClockFilter(c, clockPhase, maxClockSec)) return false;
      return true;
    });
  }, [analysis, selectedTeamId, sideFilter, clockPhase, maxClockSec]);

  const categoryCounts = useMemo<Record<CategoryFilter, number>>(() => {
    const counts: Record<CategoryFilter, number> = {
      all: baseClusters.length,
      placeable: 0,
      smoke: 0,
      recon: 0,
      flash: 0,
      other: 0,
    };
    for (const c of baseClusters) {
      if (
        c.category === 'placeable' ||
        c.category === 'smoke' ||
        c.category === 'recon' ||
        c.category === 'flash' ||
        c.category === 'other'
      ) {
        counts[c.category] += 1;
      } else {
        counts.other += 1;
      }
    }
    return counts;
  }, [baseClusters]);

  const filteredClusters = useMemo(() => {
    if (categoryFilter === 'all') return baseClusters;
    return baseClusters.filter((c) => c.category === categoryFilter);
  }, [baseClusters, categoryFilter]);

  const filteredUtilityEvents = useMemo(() => {
    if (!analysis) return [];
    return analysis.utilityEvents.filter((ev) => {
      if (selectedTeamId !== 'all' && ev.teamId !== selectedTeamId) return false;
      if (sideFilter !== 'all' && ev.side !== sideFilter) return false;
      if (categoryFilter !== 'all' && ev.category !== categoryFilter) return false;
      if (
        !matchesUtilityClockFilter(
          ev.roundElapsedSec,
          ev.inBuyPhase,
          clockPhase,
          maxClockSec,
        )
      ) {
        return false;
      }
      return true;
    });
  }, [analysis, selectedTeamId, sideFilter, categoryFilter, clockPhase, maxClockSec]);

  const filteredSniperDuels = useMemo(() => {
    if (!analysis) return [];
    return analysis.sniperDuels.filter((duel) => {
      if (selectedTeamId !== 'all' && duel.killerTeamId !== selectedTeamId) {
        return false;
      }
      if (sideFilter !== 'all' && duel.killerSide !== sideFilter) return false;
      if (!matchesSniperClockFilter(duel, clockPhase, maxClockSec)) return false;
      return true;
    });
  }, [analysis, selectedTeamId, sideFilter, clockPhase, maxClockSec]);

  const filteredSniperProfiles = useMemo(() => {
    if (!analysis) return [];
    return analysis.sniperProfiles.filter((profile) => {
      if (selectedTeamId !== 'all' && profile.teamId !== selectedTeamId) {
        return false;
      }
      if (sideFilter !== 'all') {
        const matchesPreferred =
          profile.preferredSide === 'balanced' ||
          profile.preferredSide === sideFilter;
        const hasDuelOnSide = analysis.sniperDuels.some(
          (d) => d.killerId === profile.playerId && d.killerSide === sideFilter,
        );
        if (!matchesPreferred && !hasDuelOnSide) return false;
      }
      return true;
    });
  }, [analysis, selectedTeamId, sideFilter]);

  const filteredAntiStrats = useMemo(() => {
    if (!analysis) return [];
    return analysis.antiStratCards.filter((card) => {
      if (selectedTeamName && card.teamName !== selectedTeamName) return false;
      if (sideFilter !== 'all' && card.side !== sideFilter) return false;
      return true;
    });
  }, [analysis, selectedTeamName, sideFilter]);

  // Reconcile selections & focus target whenever filters remove the currently active entity
  useEffect(() => {
    if (
      selectedClusterId &&
      !filteredClusters.some((c) => c.clusterId === selectedClusterId)
    ) {
      setSelectedClusterId(null);
      setFocusTarget((prev) => (prev?.kind === 'cluster' ? null : prev));
    }
    if (selectedSniperId) {
      const profileStillVisible = filteredSniperProfiles.some(
        (p) => p.playerId === selectedSniperId,
      );
      if (!profileStillVisible) {
        setSelectedSniperId(null);
        setFocusTarget((prev) => (prev?.kind === 'sniper' ? null : prev));
      } else if (
        focusTarget?.kind === 'sniper' &&
        !filteredSniperDuels.some((d) => d.killerId === selectedSniperId)
      ) {
        setFocusTarget(null);
      }
    }
    if (
      selectedAntiStratId &&
      !filteredAntiStrats.some((a) => a.id === selectedAntiStratId)
    ) {
      setSelectedAntiStratId(null);
      setFocusTarget((prev) => (prev?.kind === 'antistrat' ? null : prev));
    }
  }, [
    filteredClusters,
    filteredSniperProfiles,
    filteredSniperDuels,
    filteredAntiStrats,
    selectedClusterId,
    selectedSniperId,
    selectedAntiStratId,
    focusTarget,
  ]);

  const handleSelectCluster = useCallback((cluster: UtilityCluster) => {
    const meta = getCategoryMeta(cluster.category);
    setSelectedClusterId(cluster.clusterId);
    setSelectedSniperId(null);
    setSelectedAntiStratId(null);
    setLayers((prev) => (prev.clusters ? prev : { ...prev, clusters: true }));
    setFocusTarget({
      id: cluster.clusterId,
      label: `${formatLabel(cluster.agent)} · ${formatLabel(cluster.ability)} (${cluster.zoneLabel})`,
      sublabel: `${cluster.teamName} · n=${cluster.sampleCount}`,
      coords: cluster.centroid,
      color: meta.hex,
      kind: 'cluster',
    });
  }, []);

  const handleSelectSniperProfile = useCallback(
    (profile: SniperProfile) => {
      if (selectedSniperId === profile.playerId) {
        setSelectedSniperId(null);
        setFocusTarget(null);
        return;
      }

      setSelectedSniperId(profile.playerId);
      setSelectedClusterId(null);
      setSelectedAntiStratId(null);
      setLayers((prev) => (prev.sniperLines ? prev : { ...prev, sniperLines: true }));

      const candidateDuels = filteredSniperDuels.filter(
        (d) => d.killerId === profile.playerId,
      );

      const anchorDuel =
        candidateDuels.find((d) => d.firstKill) ?? candidateDuels[0] ?? null;

      if (anchorDuel) {
        setFocusTarget({
          id: `sniper-${profile.playerId}`,
          label: `${profile.playerName} (${profile.playstyleTag})`,
          sublabel: `${profile.sniperKills} kills · ${profile.openingPicks} opening picks`,
          coords: { x: anchorDuel.killerPos.x, y: anchorDuel.killerPos.y, z: 0 },
          color: '#f43f5e',
          kind: 'sniper',
        });
      } else {
        setFocusTarget(null);
      }
    },
    [selectedSniperId, filteredSniperDuels],
  );

  const handleSelectSniperDuel = useCallback((duel: SniperDuel) => {
    setSelectedSniperId(duel.killerId);
    setSelectedClusterId(null);
    setSelectedAntiStratId(null);
    setFocusTarget({
      id: duel.id,
      label: `${duel.killerName} → ${duel.victimName} (${formatLabel(duel.weapon)})`,
      sublabel: `Round ${duel.roundNumber}`,
      coords: { x: duel.killerPos.x, y: duel.killerPos.y, z: 0 },
      color: '#f43f5e',
      kind: 'sniper',
    });
  }, []);

  const handleLocateAntiStrat = useCallback((card: AntiStratCard) => {
    setSelectedAntiStratId(card.id);
    setSelectedClusterId(null);
    setSelectedSniperId(null);
    const accent =
      card.priority === 'critical'
        ? '#f43f5e'
        : card.priority === 'high'
          ? '#f59e0b'
          : '#38bdf8';

    setLayers((prev) => ({
      ...prev,
      clusters: card.type === 'utility_setup' ? true : prev.clusters,
      sniperLines:
        card.type === 'operator_tendency' || card.type === 'economy_trigger'
          ? true
          : prev.sniperLines,
    }));

    setFocusTarget({
      id: card.id,
      label: card.headline,
      sublabel: `${card.teamName} · n=${card.sampleSize}`,
      coords: card.focusCoords,
      color: accent,
      kind: 'antistrat',
    });
  }, []);

  const safeBounds = useMemo(
    () => normalizeBounds(analysis?.selectedGame.bounds),
    [analysis],
  );

  return (
    <div className="warroom-shell">
      <TopBar
        mode={mode}
        seriesList={seriesList}
        selectedSeriesId={selectedSeriesId}
        onSelectSeries={handleSelectSeries}
        availableMaps={analysis?.availableMaps ?? []}
        selectedMap={activeMap}
        onSelectMap={handleSelectMap}
        teams={analysis?.teams ?? []}
        selectedTeamId={selectedTeamId}
        onSelectTeam={setSelectedTeamId}
        sideFilter={sideFilter}
        onSelectSide={setSideFilter}
        sampling={analysis?.selectedGame.sampling}
        isLoading={isLoading}
      />

      {errorMessage ? (
        <main className="error-stage" role="alert">
          <div className="error-card">
            <AlertCircle size={28} className="error-icon" aria-hidden="true" />
            <h2>Telemetry Feed Unavailable</h2>
            <p className="error-detail">{errorMessage}</p>
            <p className="error-hint mono">
              Verify backend API is active on port 8040 (npm run dev:backend)
            </p>
            <button
              type="button"
              className="retry-btn"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              <RefreshCw size={14} aria-hidden="true" />
              Reconnect Telemetry
            </button>
          </div>
        </main>
      ) : (
        <main className="warroom-main">
          <TacticalMap3D
            mapName={analysis?.selectedGame.map ?? 'Loading'}
            bounds={safeBounds}
            clusters={filteredClusters}
            utilityEvents={filteredUtilityEvents}
            sniperDuels={filteredSniperDuels}
            layers={layers}
            onToggleLayer={handleToggleLayer}
            clockPhase={clockPhase}
            onChangeClockPhase={handleChangeClockPhase}
            maxClockSec={maxClockSec}
            onChangeMaxClockSec={setMaxClockSec}
            selectedClusterId={selectedClusterId}
            selectedSniperId={selectedSniperId}
            focusTarget={focusTarget}
            onSelectCluster={handleSelectCluster}
            onSelectSniperDuel={handleSelectSniperDuel}
            onClearFocus={clearSelection}
          />

          <CoachWorkbench
            activeTab={activeTab}
            onChangeTab={setActiveTab}
            categoryFilter={categoryFilter}
            onChangeCategory={setCategoryFilter}
            categoryCounts={categoryCounts}
            clusters={filteredClusters}
            sniperProfiles={filteredSniperProfiles}
            antiStratCards={filteredAntiStrats}
            selectedClusterId={selectedClusterId}
            selectedSniperId={selectedSniperId}
            selectedAntiStratId={selectedAntiStratId}
            onSelectCluster={handleSelectCluster}
            onSelectSniperProfile={handleSelectSniperProfile}
            onClearSniperFilter={() => {
              setSelectedSniperId(null);
              setFocusTarget(null);
            }}
            onLocateAntiStrat={handleLocateAntiStrat}
            sampling={analysis?.selectedGame.sampling}
            isLoading={isLoading}
          />
        </main>
      )}
    </div>
  );
}

export default App;
