export type DataMode = 'grid_live' | 'synthetic_demo';

export type Side = 'defender' | 'attacker';
export type PreferredSide = Side | 'balanced';

export type UtilityCategory = 'placeable' | 'smoke' | 'recon' | 'flash' | 'other';
export type UtilityQuality = 'ok' | 'gap_exceeded' | 'missing_after' | 'missing_before';
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export type SniperWeapon = 'operator' | 'outlaw' | 'odin';
export type SniperDuelPhase = 'early_peek' | 'mid_hold' | 'post_plant';
export type PlaystyleTag =
  | 'Aggressive Early Peeker'
  | 'Pixel-Angle Anchor'
  | 'Flexible Hybrid';

export type AntiStratType = 'utility_setup' | 'operator_tendency' | 'economy_trigger';
export type AntiStratPriority = 'critical' | 'high' | 'medium';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface HealthResponse {
  ok: boolean;
  mode: DataMode;
  dataDir: string | null;
  indexedSeriesCount: number;
  localSeriesCount: number;
  zstdAvailable: boolean;
}

export interface SeriesMeta {
  seriesId: string;
  event: string;
  stage: string;
  scheduledStart: string;
  teams: string;
  teamNames: string[];
  hasAbilitySupplement: boolean;
  isLocal: boolean;
  isCloud9: boolean;
  maps: string[];
}

export interface SeriesListResponse {
  mode: DataMode;
  totalIndexed: number;
  localCount: number;
  series: SeriesMeta[];
}

export interface TeamRef {
  id: string;
  name: string;
}

export interface GameSummary {
  gameId: string;
  map: string;
  rounds: number;
  scores: Record<string, number>;
}

export interface MapBounds {
  min: Vec2;
  max: Vec2;
}

export interface SamplingQuality {
  hzClass: '5Hz' | '1Hz';
  medianIntervalMs: number;
  okCount: number;
  gapRepairedCount: number;
  extrapolatedCount: number;
  droppedMissingCount: number;
}

export interface SelectedGame extends GameSummary {
  bounds: MapBounds;
  sampling: SamplingQuality;
}

export interface UtilityEvent {
  id: string;
  roundNumber: number;
  roundElapsedSec: number;
  inBuyPhase: boolean;
  inGrid: boolean;
  playerId: string;
  playerName: string;
  teamId: string;
  teamName: string;
  side: Side;
  agent: string;
  ability: string;
  slot: string;
  category: UtilityCategory;
  quality: UtilityQuality;
  position: Vec3;
  view: Vec3;
  roundWon: boolean;
}

export interface UtilityCluster {
  clusterId: string;
  teamId: string;
  teamName: string;
  side: Side;
  agent: string;
  ability: string;
  category: UtilityCategory;
  zoneLabel: string;
  centroid: Vec3;
  avgView: Vec3;
  sampleCount: number;
  uniqueRounds: number;
  sideRoundsTotal: number;
  frequencyPct: number;
  avgElapsedSec: number;
  roundWinRatePct: number;
  teamSideBaselineWinPct: number;
  winRateDeltaPct: number;
  buyPhaseCount: number;
  confidence: ConfidenceLevel;
}

export interface SniperProfile {
  playerId: string;
  playerName: string;
  teamId: string;
  teamName: string;
  agent: string;
  weaponsUsed: SniperWeapon[];
  roundsHeld: number;
  totalRounds: number;
  buyRatePct: number;
  minTeamBank: number;
  avgLoadoutValue: number;
  sniperKills: number;
  openingPicks: number;
  earlyPeekKills: number;
  midHoldKills: number;
  postPlantKills: number;
  avgEngagementMeters: number;
  roundWinRateWhenHoldingPct: number;
  playstyleTag: PlaystyleTag;
  preferredSide: PreferredSide;
}

export interface SniperDuel {
  id: string;
  roundNumber: number;
  roundElapsedSec: number;
  phase: SniperDuelPhase;
  weapon: SniperWeapon;
  killerId: string;
  killerName: string;
  killerTeamId: string;
  killerTeamName: string;
  killerSide: Side;
  victimName: string;
  firstKill: boolean;
  distanceMeters: number;
  killerPos: Vec2;
  victimPos: Vec2;
  killerLoadoutValue: number;
  roundWon: boolean;
}

export interface AntiStratCard {
  id: string;
  type: AntiStratType;
  priority: AntiStratPriority;
  teamName: string;
  side: Side;
  headline: string;
  evidence: string;
  recommendation: string;
  sampleSize: number;
  winRateDeltaPct: number;
  focusCoords: Vec3;
}

export interface MatchAnalysis {
  mode: DataMode;
  seriesId: string;
  event: string;
  teams: TeamRef[];
  availableMaps: GameSummary[];
  selectedGame: SelectedGame;
  utilityEvents: UtilityEvent[];
  utilityClusters: UtilityCluster[];
  sniperProfiles: SniperProfile[];
  sniperDuels: SniperDuel[];
  antiStratCards: AntiStratCard[];
}

export type SideFilter = 'all' | Side;
export type CategoryFilter =
  | 'all'
  | 'placeable'
  | 'smoke'
  | 'recon'
  | 'flash'
  | 'other';
export type ClockPhaseFilter = 'all' | 'buy_phase' | 'early' | 'mid' | 'late';
export type WorkbenchTab = 'utility' | 'sniper' | 'antistrat';
export type CameraPreset = '3d' | '2d';

export interface LayerVisibility {
  clusters: boolean;
  casts: boolean;
  sniperLines: boolean;
}

export interface FocusTarget {
  id: string;
  label: string;
  sublabel?: string;
  coords: Vec3;
  color: string;
  kind: 'cluster' | 'sniper' | 'antistrat';
}
