# ValkyrieGrid 3D — Shared API & Data Contract

## License Compliance Rule (NON-NEGOTIABLE)
- Official GRID data lives strictly OUTSIDE this repository at `STL_DATA_DIR` (default `../stl-hackathon-2026-grid-starter`).
- NEVER copy, cache, or commit `.zst`, `.jsonl`, `meta/`, `series.csv`, `.parquet`, `.sqlite`, or `.duckdb` inside this repository.
- When `STL_DATA_DIR` is unavailable (e.g. CI or offline preview), the backend serves a 100% synthetic geometric fixture (`Apex Protocol` vs `Zenith Five` on `Aegis Point`, zero GRID data).

## Backend HTTP API (`backend/server.py`, default port `8040`)

### 1. `GET /api/health`
```json
{
  "ok": true,
  "mode": "grid_live" | "synthetic_demo",
  "dataDir": "path-or-null",
  "indexedSeriesCount": 857,
  "localSeriesCount": 9,
  "zstdAvailable": true
}
```

### 2. `GET /api/series?team=<optional>&onlyLocal=<true|false>`
Returns `{ mode, totalIndexed, localCount, series: SeriesMeta[] }` where each `SeriesMeta` has:
- `seriesId: string`
- `event: string`
- `stage: string`
- `scheduledStart: string`
- `teams: string`
- `teamNames: string[]`
- `hasAbilitySupplement: boolean`
- `isLocal: boolean` (true if both feed & supplement `.zst` exist locally in `STL_DATA_DIR`!)
- `isCloud9: boolean`
- `maps: string[]` (from `meta/games.csv` where `session_valid == true`)

### 3. `GET /api/analyze?seriesId=<id>&map=<optional>`
Streams `val/events_{seriesId}_grid.jsonl.zst` + `val-ability-supplements/{seriesId}.jsonl.zst` (or synthetic fixture if `seriesId === "synthetic-demo"` or `mode === "synthetic_demo"`), returning `MatchAnalysis`:
```json
{
  "mode": "grid_live" | "synthetic_demo",
  "seriesId": "2972936",
  "event": "Game Changers NA - Split 2 2026",
  "teams": [
    { "id": "57787", "name": "HIMMERS" },
    { "id": "99999", "name": "Cloud9 GC" }
  ],
  "availableMaps": [
    { "gameId": "...", "map": "abyss", "rounds": 21, "scores": { "HIMMERS": 13, "Cloud9 GC": 8 } }
  ],
  "selectedGame": {
    "gameId": "...",
    "map": "abyss",
    "rounds": 21,
    "scores": { "HIMMERS": 13, "Cloud9 GC": 8 },
    "bounds": { "min": { "x": -6000, "y": -6800 }, "max": { "x": 6000, "y": 5800 } },
    "sampling": {
      "hzClass": "5Hz" | "1Hz",
      "medianIntervalMs": 200,
      "okCount": 412,
      "gapRepairedCount": 14,
      "extrapolatedCount": 6,
      "droppedMissingCount": 2
    }
  },
  "utilityEvents": [
    {
      "id": "...",
      "roundNumber": 4,
      "roundElapsedSec": 12.4,
      "inBuyPhase": false,
      "inGrid": true,
      "playerId": "41750",
      "playerName": "colby",
      "teamId": "57787",
      "teamName": "HIMMERS",
      "side": "defender" | "attacker",
      "agent": "vyse",
      "ability": "arc-rose",
      "slot": "ABILITY_1",
      "category": "placeable" | "smoke" | "recon" | "flash" | "other",
      "quality": "ok" | "gap_exceeded" | "missing_after" | "missing_before",
      "position": { "x": 943.2, "y": -5047.9, "z": 1100.3 },
      "view": { "x": 0.52, "y": 0.85, "z": 0.01 },
      "roundWon": true
    }
  ],
  "utilityClusters": [
    {
      "clusterId": "c-1",
      "teamId": "57787",
      "teamName": "HIMMERS",
      "side": "defender",
      "agent": "vyse",
      "ability": "arc-rose",
      "category": "placeable",
      "zoneLabel": "North-East Anchor",
      "centroid": { "x": 950.1, "y": -5020.4, "z": 1095.0 },
      "avgView": { "x": 0.51, "y": 0.86, "z": 0.0 },
      "sampleCount": 8,
      "uniqueRounds": 7,
      "sideRoundsTotal": 12,
      "frequencyPct": 58.3,
      "avgElapsedSec": 4.2,
      "roundWinRatePct": 71.4,
      "teamSideBaselineWinPct": 58.3,
      "winRateDeltaPct": 13.1,
      "buyPhaseCount": 5,
      "confidence": "high" | "medium" | "low"
    }
  ],
  "sniperProfiles": [
    {
      "playerId": "41750",
      "playerName": "colby",
      "teamId": "57787",
      "teamName": "HIMMERS",
      "agent": "jett",
      "weaponsUsed": ["operator", "outlaw"],
      "roundsHeld": 7,
      "totalRounds": 21,
      "buyRatePct": 33.3,
      "minTeamBank": 16400,
      "avgLoadoutValue": 6950,
      "sniperKills": 9,
      "openingPicks": 4,
      "earlyPeekKills": 5,
      "midHoldKills": 3,
      "postPlantKills": 1,
      "avgEngagementMeters": 24.6,
      "roundWinRateWhenHoldingPct": 71.4,
      "playstyleTag": "Aggressive Early Peeker" | "Pixel-Angle Anchor" | "Flexible Hybrid",
      "preferredSide": "defender" | "attacker" | "balanced"
    }
  ],
  "sniperDuels": [
    {
      "id": "d-1",
      "roundNumber": 5,
      "roundElapsedSec": 14.2,
      "phase": "early_peek" | "mid_hold" | "post_plant",
      "weapon": "operator" | "outlaw" | "odin",
      "killerId": "41750",
      "killerName": "colby",
      "killerTeamId": "57787",
      "killerTeamName": "HIMMERS",
      "killerSide": "defender",
      "victimName": "sarie",
      "firstKill": true,
      "distanceMeters": 14.7,
      "killerPos": { "x": 3005.1, "y": -576.5 },
      "victimPos": { "x": 2990.1, "y": -2042.0 },
      "killerLoadoutValue": 7600,
      "roundWon": true
    }
  ],
  "antiStratCards": [
    {
      "id": "as-1",
      "type": "utility_setup" | "operator_tendency" | "economy_trigger",
      "priority": "critical" | "high" | "medium",
      "teamName": "HIMMERS",
      "side": "defender",
      "headline": "Counter colby's Early Operator Peek (North-East, 0–25s)",
      "evidence": "5/9 Operator kills occur before 0:25 (avg 24.6m); 71.4% round win rate across n=7 rounds held (min team bank 16,400).",
      "recommendation": "Deny early sightline with flash or jump-spot smoke at 0:08–0:18 before committing to site execute.",
      "sampleSize": 7,
      "winRateDeltaPct": 13.1,
      "focusCoords": { "x": 3005.1, "y": -576.5, "z": 0 }
    }
  ]
}
```
