import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { MatchAnalysis, SeriesListResponse } from '../types/api';

const MOCK_SERIES_RESPONSE: SeriesListResponse = {
  mode: 'grid_live',
  totalIndexed: 3,
  localCount: 2,
  series: [
    {
      seriesId: '900101',
      event: 'VCT Tactical Showcase 2026',
      stage: 'Playoffs',
      scheduledStart: '2026-04-01T18:00:00Z',
      teams: 'Cloud9 Alpha vs Zenith Five',
      teamNames: ['Cloud9 Alpha', 'Zenith Five'],
      hasAbilitySupplement: true,
      isLocal: true,
      isCloud9: true,
      maps: ['aegis-point', 'obsidian-vault'],
    },
    {
      seriesId: 'synthetic-demo',
      event: 'Synthetic Calibration Match',
      stage: 'Demo',
      scheduledStart: '2026-04-02T18:00:00Z',
      teams: 'Apex Protocol vs Zenith Five',
      teamNames: ['Apex Protocol', 'Zenith Five'],
      hasAbilitySupplement: true,
      isLocal: true,
      isCloud9: false,
      maps: ['aegis-point'],
    },
    {
      seriesId: '900999',
      event: 'Remote Indexed Qualifier',
      stage: 'Group Stage',
      scheduledStart: '2026-04-03T18:00:00Z',
      teams: 'Nova Core vs Horizon Nine',
      teamNames: ['Nova Core', 'Horizon Nine'],
      hasAbilitySupplement: true,
      isLocal: false,
      isCloud9: false,
      maps: ['aegis-point'],
    },
  ],
};

const MOCK_ANALYSIS_AEGIS: MatchAnalysis = {
  mode: 'grid_live',
  seriesId: '900101',
  event: 'VCT Tactical Showcase 2026',
  teams: [
    { id: 't-c9', name: 'Cloud9 Alpha' },
    { id: 't-zf', name: 'Zenith Five' },
  ],
  availableMaps: [
    {
      gameId: 'g-1',
      map: 'aegis-point',
      rounds: 21,
      scores: { 'Cloud9 Alpha': 13, 'Zenith Five': 8 },
    },
    {
      gameId: 'g-2',
      map: 'obsidian-vault',
      rounds: 23,
      scores: { 'Cloud9 Alpha': 10, 'Zenith Five': 13 },
    },
  ],
  selectedGame: {
    gameId: 'g-1',
    map: 'aegis-point',
    rounds: 21,
    scores: { 'Cloud9 Alpha': 13, 'Zenith Five': 8 },
    bounds: {
      min: { x: -6000, y: -6000 },
      max: { x: 6000, y: 6000 },
    },
    sampling: {
      hzClass: '5Hz',
      medianIntervalMs: 200,
      okCount: 412,
      gapRepairedCount: 14,
      extrapolatedCount: 6,
      droppedMissingCount: 2,
    },
  },
  utilityEvents: [
    {
      id: 'ev-1',
      roundNumber: 4,
      roundElapsedSec: 0,
      inBuyPhase: true,
      inGrid: true,
      playerId: 'p-1',
      playerName: 'vanguard',
      teamId: 't-c9',
      teamName: 'Cloud9 Alpha',
      side: 'defender',
      agent: 'cypher',
      ability: 'trapwire',
      slot: 'ABILITY_1',
      category: 'placeable',
      quality: 'ok',
      position: { x: 1800, y: 2400, z: 950 },
      view: { x: 0.5, y: 0.86, z: 0 },
      roundWon: true,
    },
    {
      id: 'ev-2',
      roundNumber: 6,
      roundElapsedSec: 18.5,
      inBuyPhase: false,
      inGrid: true,
      playerId: 'p-2',
      playerName: 'pulse',
      teamId: 't-zf',
      teamName: 'Zenith Five',
      side: 'attacker',
      agent: 'omen',
      ability: 'dark-cover',
      slot: 'ABILITY_2',
      category: 'smoke',
      quality: 'ok',
      position: { x: -1600, y: -1200, z: 420 },
      view: { x: 0.8, y: 0.6, z: 0.05 },
      roundWon: false,
    },
    {
      id: 'ev-3',
      roundNumber: 12,
      roundElapsedSec: 68.0,
      inBuyPhase: false,
      inGrid: true,
      playerId: 'p-3',
      playerName: 'sonar',
      teamId: 't-c9',
      teamName: 'Cloud9 Alpha',
      side: 'defender',
      agent: 'sova',
      ability: 'recon-bolt',
      slot: 'ABILITY_3',
      category: 'recon',
      quality: 'gap_exceeded',
      position: { x: -2400, y: 1900, z: 1200 },
      view: { x: 0.2, y: -0.98, z: 0.1 },
      roundWon: true,
    },
  ],
  utilityClusters: [
    {
      clusterId: 'cl-1',
      teamId: 't-c9',
      teamName: 'Cloud9 Alpha',
      side: 'defender',
      agent: 'cypher',
      ability: 'trapwire',
      category: 'placeable',
      zoneLabel: 'North-East Anchor',
      centroid: { x: 1820, y: 2420, z: 950 },
      avgView: { x: 0.5, y: 0.86, z: 0 },
      sampleCount: 8,
      uniqueRounds: 7,
      sideRoundsTotal: 12,
      frequencyPct: 58.3,
      avgElapsedSec: 3.5,
      roundWinRatePct: 71.4,
      teamSideBaselineWinPct: 58.3,
      winRateDeltaPct: 13.1,
      buyPhaseCount: 6,
      confidence: 'high',
    },
    {
      clusterId: 'cl-2',
      teamId: 't-zf',
      teamName: 'Zenith Five',
      side: 'attacker',
      agent: 'omen',
      ability: 'dark-cover',
      category: 'smoke',
      zoneLabel: 'South-West Choke',
      centroid: { x: -1620, y: -1180, z: 420 },
      avgView: { x: 0.8, y: 0.6, z: 0.05 },
      sampleCount: 6,
      uniqueRounds: 5,
      sideRoundsTotal: 9,
      frequencyPct: 55.6,
      avgElapsedSec: 18.5,
      roundWinRatePct: 40.0,
      teamSideBaselineWinPct: 44.4,
      winRateDeltaPct: -4.4,
      buyPhaseCount: 0,
      confidence: 'medium',
    },
    {
      clusterId: 'cl-3',
      teamId: 't-c9',
      teamName: 'Cloud9 Alpha',
      side: 'defender',
      agent: 'sova',
      ability: 'recon-bolt',
      category: 'recon',
      zoneLabel: 'North-West Retake',
      centroid: { x: -2410, y: 1920, z: 1200 },
      avgView: { x: 0.2, y: -0.98, z: 0.1 },
      sampleCount: 4,
      uniqueRounds: 4,
      sideRoundsTotal: 12,
      frequencyPct: 33.3,
      avgElapsedSec: 68.0,
      roundWinRatePct: 75.0,
      teamSideBaselineWinPct: 58.3,
      winRateDeltaPct: 16.7,
      buyPhaseCount: 0,
      confidence: 'low',
    },
  ],
  sniperProfiles: [
    {
      playerId: 'p-op-1',
      playerName: 'kestrel',
      teamId: 't-zf',
      teamName: 'Zenith Five',
      agent: 'jett',
      weaponsUsed: ['operator', 'outlaw'],
      roundsHeld: 7,
      totalRounds: 21,
      buyRatePct: 33.3,
      minTeamBank: 16400,
      avgLoadoutValue: 6950,
      sniperKills: 9,
      openingPicks: 4,
      earlyPeekKills: 5,
      midHoldKills: 3,
      postPlantKills: 1,
      avgEngagementMeters: 24.6,
      roundWinRateWhenHoldingPct: 71.4,
      playstyleTag: 'Aggressive Early Peeker',
      preferredSide: 'defender',
    },
    {
      playerId: 'p-op-2',
      playerName: 'bastion',
      teamId: 't-c9',
      teamName: 'Cloud9 Alpha',
      agent: 'chamber',
      weaponsUsed: ['operator', 'odin'],
      roundsHeld: 5,
      totalRounds: 21,
      buyRatePct: 23.8,
      minTeamBank: 19200,
      avgLoadoutValue: 7400,
      sniperKills: 6,
      openingPicks: 2,
      earlyPeekKills: 1,
      midHoldKills: 4,
      postPlantKills: 1,
      avgEngagementMeters: 31.2,
      roundWinRateWhenHoldingPct: 80.0,
      playstyleTag: 'Pixel-Angle Anchor',
      preferredSide: 'balanced',
    },
  ],
  sniperDuels: [
    {
      id: 'd-1',
      roundNumber: 5,
      roundElapsedSec: 14.2,
      phase: 'early_peek',
      weapon: 'operator',
      killerId: 'p-op-1',
      killerName: 'kestrel',
      killerTeamId: 't-zf',
      killerTeamName: 'Zenith Five',
      killerSide: 'defender',
      victimName: 'vanguard',
      firstKill: true,
      distanceMeters: 24.6,
      killerPos: { x: 2600, y: 1200 },
      victimPos: { x: 2600, y: -1500 },
      killerLoadoutValue: 7600,
      roundWon: true,
    },
    {
      id: 'd-2',
      roundNumber: 15,
      roundElapsedSec: 44.0,
      phase: 'mid_hold',
      weapon: 'odin',
      killerId: 'p-op-2',
      killerName: 'bastion',
      killerTeamId: 't-c9',
      killerTeamName: 'Cloud9 Alpha',
      killerSide: 'attacker',
      victimName: 'pulse',
      firstKill: false,
      distanceMeters: 31.2,
      killerPos: { x: -2000, y: -2200 },
      victimPos: { x: -400, y: 600 },
      killerLoadoutValue: 6800,
      roundWon: true,
    },
  ],
  antiStratCards: [
    {
      id: 'as-1',
      type: 'operator_tendency',
      priority: 'critical',
      teamName: 'Zenith Five',
      side: 'defender',
      headline: "Counter kestrel's Early Operator Peek (North-East, 0–25s)",
      evidence:
        '5/9 Operator kills occur before 0:25 (avg 24.6m); 71.4% round win rate across n=7 rounds held (min team bank 16,400).',
      recommendation:
        'Deny early sightline with flash or jump-spot smoke at 0:08–0:18 before committing to site execute.',
      sampleSize: 7,
      winRateDeltaPct: 13.1,
      focusCoords: { x: 2600, y: 1200, z: 0 },
    },
    {
      id: 'as-2',
      type: 'utility_setup',
      priority: 'high',
      teamName: 'Cloud9 Alpha',
      side: 'defender',
      headline: 'Disrupt North-East Cypher Trapwire Setup',
      evidence: 'Deployed in 58.3% of defense rounds (n=8 casts) with +13.1% WR delta.',
      recommendation: 'Use shock dart or satchel clear on North-East entry choke.',
      sampleSize: 8,
      winRateDeltaPct: 13.1,
      focusCoords: { x: 1820, y: 2420, z: 950 },
    },
  ],
};

const MOCK_ANALYSIS_OBSIDIAN_1HZ: MatchAnalysis = {
  ...MOCK_ANALYSIS_AEGIS,
  mode: 'synthetic_demo',
  selectedGame: {
    gameId: 'g-2',
    map: 'obsidian-vault',
    rounds: 23,
    scores: { 'Cloud9 Alpha': 10, 'Zenith Five': 13 },
    bounds: {
      min: { x: -5000, y: -5000 },
      max: { x: 5000, y: 5000 },
    },
    sampling: {
      hzClass: '1Hz',
      medianIntervalMs: 1000,
      okCount: 195,
      gapRepairedCount: 4,
      extrapolatedCount: 11,
      droppedMissingCount: 1,
    },
  },
};

function installMockFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.startsWith('/api/series')) {
      return new Response(JSON.stringify(MOCK_SERIES_RESPONSE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.startsWith('/api/analyze')) {
      const payload = url.includes('map=obsidian-vault')
        ? MOCK_ANALYSIS_OBSIDIAN_1HZ
        : MOCK_ANALYSIS_AEGIS;
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('ValkyrieGrid 3D Workbench Application', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  let consoleWarnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    expect(consoleErrorSpy).not.toHaveBeenCalled();
    expect(consoleWarnSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('boots with GRID LIVE + 5Hz High-Precision badges, SVG tactical fallback, and zero console errors', async () => {
    installMockFetch();
    render(<App />);

    expect(await screen.findByText('5Hz High-Precision')).toBeInTheDocument();
    expect(screen.getByText('GRID LIVE')).toBeInTheDocument();
    expect(screen.getAllByText(/gap_repaired: 14/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Cloud9')).toBeInTheDocument();
    expect(screen.getByText('Local Ready')).toBeInTheDocument();

    // Renders accessible 2D SVG Tactical Map fallback in jsdom (no WebGL)
    expect(screen.getByTestId('tactical-map-svg-fallback')).toBeInTheDocument();
    expect(screen.getByText('2D SVG Tactical Mode')).toBeInTheDocument();

    // Data Quality & Methodology strip displays exact telemetry audit counts
    const audit = screen.getByTestId('data-quality-strip');
    expect(within(audit).getByText(/5Hz \(200ms\)/i)).toBeInTheDocument();
    expect(within(audit).getByText(/ok: 412/i)).toBeInTheDocument();
    expect(within(audit).getByText(/extrap: 6/i)).toBeInTheDocument();
    expect(within(audit).getByText(/dropped: 2/i)).toBeInTheDocument();
  });

  it('switches maps and updates sampling badge to 1Hz Low-Rate & SYNTHETIC DEMO', async () => {
    const fetchMock = installMockFetch();
    render(<App />);

    const obsidianBtn = await screen.findByRole('button', {
      name: /Obsidian Vault/i,
    });
    expect(obsidianBtn).toHaveTextContent('10–13');

    fireEvent.click(obsidianBtn);

    await waitFor(() => {
      expect(screen.getByText('1Hz Low-Rate')).toBeInTheDocument();
      expect(screen.getByText('SYNTHETIC DEMO')).toBeInTheDocument();
    });

    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('/api/analyze?seriesId=900101&map=obsidian-vault'),
      ),
    ).toBe(true);
  });

  it('filters clusters by Team Focus, Side Toggle, Utility Category, and Round-Clock phases', async () => {
    installMockFetch();
    render(<App />);

    // Initially all 3 clusters are shown
    await screen.findByText(/North-East Anchor/i);
    const utilityPanel = screen.getByTestId('tab-panel-utility');
    expect(within(utilityPanel).getByText(/North-East Anchor/i)).toBeInTheDocument();
    expect(within(utilityPanel).getByText(/South-West Choke/i)).toBeInTheDocument();
    expect(within(utilityPanel).getByText(/North-West Retake/i)).toBeInTheDocument();

    // Filter by Team Focus -> Zenith Five (only South-West Choke belongs to Zenith Five)
    const teamSelect = screen.getByLabelText('Team Focus');
    fireEvent.change(teamSelect, { target: { value: 't-zf' } });
    expect(within(utilityPanel).getByText(/South-West Choke/i)).toBeInTheDocument();
    expect(within(utilityPanel).queryByText(/North-East Anchor/i)).not.toBeInTheDocument();

    // Reset Team Focus to All Teams, filter by Side -> Defense
    fireEvent.change(teamSelect, { target: { value: 'all' } });
    const sideGroup = screen.getByRole('group', { name: 'Side Filter' });
    fireEvent.click(within(sideGroup).getByRole('button', { name: 'Defense' }));
    expect(within(utilityPanel).getByText(/North-East Anchor/i)).toBeInTheDocument();
    expect(within(utilityPanel).queryByText(/South-West Choke/i)).not.toBeInTheDocument();

    // Filter by Category -> Recon
    const catGroup = screen.getByRole('group', { name: 'Utility Category Filter' });
    const reconBtn = within(catGroup).getByRole('button', { name: /Recon/i });
    fireEvent.click(reconBtn);
    expect(reconBtn).toHaveAttribute('aria-pressed', 'true');
    expect(within(utilityPanel).getByText(/North-West Retake/i)).toBeInTheDocument();
    expect(within(utilityPanel).queryByText(/North-East Anchor/i)).not.toBeInTheDocument();

    // Reset category & side, test Buy Phase round-clock filter (excludes non-buy-phase clusters & sniper duels)
    fireEvent.click(within(catGroup).getByRole('button', { name: /All/i }));
    fireEvent.click(within(sideGroup).getByRole('button', { name: 'All' }));
    const phaseGroup = screen.getByRole('group', { name: 'Round Phase Filter' });
    fireEvent.click(within(phaseGroup).getByRole('button', { name: 'Buy Phase' }));

    expect(within(utilityPanel).getByText(/North-East Anchor/i)).toBeInTheDocument();
    expect(within(utilityPanel).queryByText(/South-West Choke/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('arena-visible-counts')).toHaveTextContent(
      '1 clusters · 1 casts · 0 duels',
    );
  });

  it('supports all 3 Coach Workbench tabs and focuses coordinates on the tactical map', async () => {
    installMockFetch();
    render(<App />);

    // 1. Click a cluster in Utility Setups -> focuses beacon on map
    const clusterBtn = await screen.findByRole('button', {
      name: /Cypher · Trapwire/i,
    });
    fireEvent.click(clusterBtn);

    const focusBanner = screen.getByTestId('active-focus-banner');
    expect(focusBanner).toHaveTextContent('Cypher · Trapwire');
    expect(focusBanner).toHaveTextContent('X 1820 · Y 2420 · Z 950');
    expect(screen.getByTestId('svg-focus-beacon')).toBeInTheDocument();

    // 2. Switch to Operator & Sniper tab -> verify metrics & click profile to highlight sightlines
    const tabsGroup = screen.getByRole('group', { name: 'Coach Intelligence Tabs' });
    const sniperTab = within(tabsGroup).getByRole('button', {
      name: /Operator & Sniper/i,
    });
    fireEvent.click(sniperTab);
    expect(sniperTab).toHaveAttribute('aria-pressed', 'true');

    const sniperPanel = screen.getByTestId('tab-panel-sniper');
    expect(within(sniperPanel).getByText('kestrel')).toBeInTheDocument();
    expect(within(sniperPanel).getByText('Aggressive Early Peeker')).toBeInTheDocument();
    expect(within(sniperPanel).getByText('Outlaw')).toBeInTheDocument();
    expect(within(sniperPanel).getByText(/16,400 \/ 6,950/i)).toBeInTheDocument();
    expect(within(sniperPanel).getByText('Early: 5')).toBeInTheDocument();

    fireEvent.click(within(sniperPanel).getByRole('button', { name: /kestrel/i }));
    expect(within(sniperPanel).getByText(/Show All Snipers/i)).toBeInTheDocument();
    expect(screen.getByTestId('active-focus-banner')).toHaveTextContent(
      'kestrel (Aggressive Early Peeker)',
    );

    // 3. Switch to Anti-Strat Brief tab -> click "Locate on 3D Map"
    const antiStratTab = within(tabsGroup).getByRole('button', {
      name: /Anti-Strat Brief/i,
    });
    fireEvent.click(antiStratTab);
    const antiPanel = screen.getByTestId('tab-panel-antistrat');
    expect(within(antiPanel).getByText('CRITICAL')).toBeInTheDocument();
    expect(
      within(antiPanel).getByText(/Counter kestrel's Early Operator Peek/i),
    ).toBeInTheDocument();

    const locateButtons = within(antiPanel).getAllByRole('button', {
      name: /Locate on 3D Map/i,
    });
    fireEvent.click(locateButtons[0]);
    expect(screen.getByTestId('active-focus-banner')).toHaveTextContent(
      'X 2600 · Y 1200 · Z 0',
    );
  });

  it('supports keyboard activation (Enter & Space) on SVG fallback markers and toggles 3D layers', async () => {
    installMockFetch();
    render(<App />);

    const svgFallback = await screen.findByTestId('tactical-map-svg-fallback');
    const trapwireMarker = await within(svgFallback).findByRole('button', {
      name: /Cypher Trapwire cluster in North-East Anchor/i,
    });

    fireEvent.keyDown(trapwireMarker, { key: 'Enter' });
    expect(screen.getByTestId('active-focus-banner')).toHaveTextContent(
      'Cypher · Trapwire',
    );

    const sniperMarker = within(svgFallback).getByRole('button', {
      name: /kestrel \(Operator\) eliminated vanguard/i,
    });
    fireEvent.keyDown(sniperMarker, { key: ' ' });
    expect(screen.getByTestId('active-focus-banner')).toHaveTextContent(
      'kestrel → vanguard (Operator)',
    );

    // Toggle off Sniper Sightlines layer
    const layersGroup = screen.getByRole('group', { name: '3D Spatial Layers' });
    const sniperLayerBtn = within(layersGroup).getByRole('button', {
      name: 'Sniper Sightlines',
    });
    expect(sniperLayerBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(sniperLayerBtn);
    expect(sniperLayerBtn).toHaveAttribute('aria-pressed', 'false');
    expect(
      within(svgFallback).queryByRole('button', {
        name: /kestrel \(Operator\) eliminated vanguard/i,
      }),
    ).not.toBeInTheDocument();
  });

  it('adjusts visible events smoothly via the round-clock cutoff slider', async () => {
    installMockFetch();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('arena-visible-counts')).toHaveTextContent(
        '3 clusters · 3 casts · 2 duels',
      );
    });

    const slider = screen.getByLabelText('Round Clock Cutoff Seconds');
    fireEvent.change(slider, { target: { value: '25' } });

    expect(screen.getByTestId('arena-visible-counts')).toHaveTextContent(
      '2 clusters · 2 casts · 1 duels',
    );
  });

  it('switches series cleanly and clears active spatial focus', async () => {
    const fetchMock = installMockFetch();
    render(<App />);

    const clusterBtn = await screen.findByRole('button', {
      name: /Cypher · Trapwire/i,
    });
    fireEvent.click(clusterBtn);
    expect(screen.getByTestId('active-focus-banner')).toBeInTheDocument();

    const seriesSelect = screen.getByLabelText('Select Series');
    fireEvent.change(seriesSelect, { target: { value: 'synthetic-demo' } });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).includes('/api/analyze?seriesId=synthetic-demo'),
        ),
      ).toBe(true);
    });
    expect(screen.queryByTestId('active-focus-banner')).not.toBeInTheDocument();
  });

  it('toggles 3D Tactical vs 2D Overhead camera presets and clears focus on Reset View', async () => {
    installMockFetch();
    render(<App />);

    const clusterBtn = await screen.findByRole('button', {
      name: /Cypher · Trapwire/i,
    });
    fireEvent.click(clusterBtn);
    expect(screen.getByTestId('active-focus-banner')).toBeInTheDocument();

    const camGroup = screen.getByRole('group', { name: 'Camera View Controls' });
    const btn3d = within(camGroup).getByRole('button', { name: /3D Tactical/i });
    const btn2d = within(camGroup).getByRole('button', { name: /2D Overhead/i });
    const resetBtn = within(camGroup).getByRole('button', { name: /Reset View/i });

    expect(btn3d).toHaveAttribute('aria-pressed', 'true');
    expect(btn2d).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(btn2d);
    expect(btn2d).toHaveAttribute('aria-pressed', 'true');
    expect(btn3d).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(resetBtn);
    expect(screen.queryByTestId('active-focus-banner')).not.toBeInTheDocument();
  });

  it('renders a clear recovery state on backend failure and reconnects on Retry', async () => {
    let shouldFail = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (shouldFail) {
          return new Response(JSON.stringify({ error: 'Backend offline' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith('/api/series')) {
          return new Response(JSON.stringify(MOCK_SERIES_RESPONSE), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify(MOCK_ANALYSIS_AEGIS), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    render(<App />);

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/Telemetry Feed Unavailable/i)).toBeInTheDocument();
    expect(within(alert).getByText(/Backend offline/i)).toBeInTheDocument();

    shouldFail = false;
    fireEvent.click(within(alert).getByRole('button', { name: /Reconnect Telemetry/i }));

    expect(await screen.findByText('GRID LIVE')).toBeInTheDocument();
  });

  it('disables non-local indexed series options with clear guidance and uses accessible SVG role="group"', async () => {
    installMockFetch();
    render(<App />);

    await screen.findByText('5Hz High-Precision');

    const seriesSelect = screen.getByLabelText('Select Series');
    const remoteOption = within(seriesSelect).getByRole('option', {
      name: /Index Only — clone STL_DATA_DIR file to analyze/i,
    }) as HTMLOptionElement;
    expect(remoteOption.disabled).toBe(true);
    expect(remoteOption.value).toBe('900999');

    // Verify SVG fallback uses role="group" (not role="img") so interactive children remain accessible
    const svgFallback = screen.getByTestId('tactical-map-svg-fallback');
    const svgEl = svgFallback.querySelector('svg');
    expect(svgEl).toHaveAttribute('role', 'group');
  });

  it('resets clock cutoff when switching round phases after dragging slider low', async () => {
    installMockFetch();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('arena-visible-counts')).toHaveTextContent(
        '3 clusters · 3 casts · 2 duels',
      );
    });

    const slider = screen.getByLabelText('Round Clock Cutoff Seconds') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '10' } });
    expect(slider.value).toBe('10');

    // Switching to 60s+ Late must NOT stay stuck at <=10s (empty intersection)
    const phaseGroup = screen.getByRole('group', { name: 'Round Phase Filter' });
    fireEvent.click(within(phaseGroup).getByRole('button', { name: '60s+ Late' }));

    expect(slider.value).toBe('100');
    const utilityPanel = screen.getByTestId('tab-panel-utility');
    expect(within(utilityPanel).getByText(/North-West Retake/i)).toBeInTheDocument();
    expect(screen.getByTestId('arena-visible-counts')).toHaveTextContent(
      '1 clusters · 1 casts · 0 duels',
    );

    // Switching to 25-60s Mid snaps cutoff to 60 and displays the mid-round sniper duel
    fireEvent.click(within(phaseGroup).getByRole('button', { name: '25–60s Mid' }));
    expect(slider.value).toBe('60');
    expect(screen.getByTestId('arena-visible-counts')).toHaveTextContent(
      '0 clusters · 0 casts · 1 duels',
    );
  });

  it('clears stale selections and focus beacons when Team, Side, or Clock filters remove them', async () => {
    installMockFetch();
    render(<App />);

    // Select Cloud9 Alpha defender cluster (North-East Anchor)
    const clusterBtn = await screen.findByRole('button', {
      name: /Cypher · Trapwire/i,
    });
    fireEvent.click(clusterBtn);
    expect(screen.getByTestId('active-focus-banner')).toHaveTextContent(
      'Cypher · Trapwire',
    );

    // Filtering by Zenith Five removes North-East Anchor -> stale focus clears immediately
    const teamSelect = screen.getByLabelText('Team Focus');
    fireEvent.change(teamSelect, { target: { value: 't-zf' } });
    await waitFor(() => {
      expect(screen.queryByTestId('active-focus-banner')).not.toBeInTheDocument();
    });

    // Reset team, select a sniper duel, then switch to Buy Phase -> sniper focus clears cleanly
    fireEvent.change(teamSelect, { target: { value: 'all' } });
    const tabsGroup = screen.getByRole('group', { name: 'Coach Intelligence Tabs' });
    fireEvent.click(within(tabsGroup).getByRole('button', { name: /Operator & Sniper/i }));
    const sniperPanel = screen.getByTestId('tab-panel-sniper');
    fireEvent.click(within(sniperPanel).getByRole('button', { name: /kestrel/i }));
    expect(screen.getByTestId('active-focus-banner')).toHaveTextContent('kestrel');

    const phaseGroup = screen.getByRole('group', { name: 'Round Phase Filter' });
    fireEvent.click(within(phaseGroup).getByRole('button', { name: 'Buy Phase' }));
    await waitFor(() => {
      expect(screen.queryByTestId('active-focus-banner')).not.toBeInTheDocument();
    });
  });

  it('handles zero-kill snipers, negative buy-phase timing, other category, and vertical-only view vectors cleanly', async () => {
    const edgeCaseAnalysis: MatchAnalysis = {
      ...MOCK_ANALYSIS_AEGIS,
      utilityClusters: [
        {
          ...MOCK_ANALYSIS_AEGIS.utilityClusters[0],
          avgElapsedSec: -8.4,
        },
        {
          ...MOCK_ANALYSIS_AEGIS.utilityClusters[2],
          clusterId: 'cl-other-vert',
          category: 'other',
          ability: 'cosmic-divide',
          agent: 'astra',
          zoneLabel: 'Mid Vertical Anchor',
          avgView: { x: 0, y: 0, z: 1 },
        },
      ],
      sniperProfiles: [
        ...MOCK_ANALYSIS_AEGIS.sniperProfiles,
        {
          playerId: 'p-zero',
          playerName: 'ghost-op',
          teamId: 't-c9',
          teamName: 'Cloud9 Alpha',
          agent: 'chamber',
          weaponsUsed: ['operator'],
          roundsHeld: 2,
          totalRounds: 21,
          buyRatePct: 9.5,
          minTeamBank: 20000,
          avgLoadoutValue: 7100,
          sniperKills: 0,
          openingPicks: 0,
          earlyPeekKills: 0,
          midHoldKills: 0,
          postPlantKills: 0,
          avgEngagementMeters: 0,
          roundWinRateWhenHoldingPct: 50.0,
          playstyleTag: 'Flexible Hybrid',
          preferredSide: 'balanced',
        },
      ],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith('/api/series')) {
          return new Response(JSON.stringify(MOCK_SERIES_RESPONSE), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify(edgeCaseAnalysis), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    render(<App />);

    // Verify negative buy-phase timing & n=8 (7/12 rds) sample format
    const utilityPanel = await screen.findByTestId('tab-panel-utility');
    expect(await within(utilityPanel).findByText('Buy (-8.4s)')).toBeInTheDocument();
    expect(within(utilityPanel).getByText('n=8 (7/12 rds)')).toBeInTheDocument();

    // Verify 'Other' category pill counts & filters cleanly
    const catGroup = screen.getByRole('group', { name: 'Utility Category Filter' });
    const otherBtn = within(catGroup).getByRole('button', { name: /Other/i });
    expect(otherBtn).toHaveTextContent('1');
    fireEvent.click(otherBtn);
    expect(within(utilityPanel).getByText(/Mid Vertical Anchor/i)).toBeInTheDocument();

    // Vertical-only {0, 0, 1} cluster must NOT render a fabricated horizontal sightline cone polygon
    const svgFallback = screen.getByTestId('tactical-map-svg-fallback');
    const verticalMarker = within(svgFallback).getByRole('button', {
      name: /Astra Cosmic Divide cluster in Mid Vertical Anchor/i,
    });
    expect(verticalMarker.querySelector('polygon')).toBeNull();

    // Focus the cluster first, then click the zero-kill sniper -> stale focus banner must clear!
    fireEvent.click(verticalMarker);
    expect(screen.getByTestId('active-focus-banner')).toHaveTextContent('Astra · Cosmic Divide');

    const tabsGroup = screen.getByRole('group', { name: 'Coach Intelligence Tabs' });
    fireEvent.click(within(tabsGroup).getByRole('button', { name: /Operator & Sniper/i }));
    fireEvent.click(screen.getByRole('button', { name: /ghost-op/i }));

    expect(screen.queryByTestId('active-focus-banner')).not.toBeInTheDocument();
  });
});
