# ValkyrieGrid 3D — VALORANT Tactical Scouting, Utility Placement & Operator Profiler

> Built for **Sky's The Limit 2026 (Cloud9 x JetBrains)** — **Category 1: VALORANT Coaching & Scouting Assistant** (+ **AI-Powered Workflow Showcase**, see [`AI_SHOWCASE.md`](./AI_SHOWCASE.md)).

![ValkyrieGrid 3D Tactical Arena & Coach Intelligence Deck](./docs/valkyrie-tactical-3d.png)

## What It Solves for VALORANT Coaching Staff
Post-match scouting in VCT and Game Changers breaks down when analysts have to scrub raw VODs for hours to answer two critical preparation questions:
1. **Where does an opponent repeatedly place Sentinel/Smoke/Recon/Flash utility, at what exact round clock, and which setups actually move round win rate vs. team-side baseline?**
2. **When does an opponent pull out an Operator, Outlaw, or Odin (minimum team bank, average loadout, mid-round pickups), and are they an Aggressive Early Peeker (0–25s) or a Pixel-Angle Anchor?**

**ValkyrieGrid 3D** ingests compressed GRID `.jsonl.zst` event feeds alongside 5Hz/1Hz ability supplements and turns them into an interactive **60fps 3D/2.5D Three.js tactical war room** paired with an **evidence-first Coach Intelligence Deck** — zero chatbot guesswork, 100% backed by exact sample counts (`n`), win-rate deltas, and telemetry quality audits.

## Core Capabilities
- **Streaming GRID Telemetry Engine (`backend/grid_loader.py`)**
  - Streams `.jsonl.zst` feeds and ability supplements line-by-line without decompressing multi-gigabyte logs to disk.
  - Handles real tournament edge cases verified on official Cloud9 series (`2972936` HIMMERS vs Cloud9 GC, `2972904` Cloud9 GC vs :3, `2843062` Cloud9 vs Sentinels):
    - `series-!started-game` rollback truncation (verified on live series `2972904`).
    - `5Hz` vs `1Hz` sampling classification and null-safe `gap_exceeded` closest-frame repair (never invents interpolated positions across telemetry gaps).
    - Halftime R12 -> R13 side-swap attribution protection.
    - Freezetime + mid-round `player-pickedUp-item` tracking for Operator, Outlaw, and Odin economy triggers.
  - Thread-safe bounded LRU cache (`BoundedAnalysisCache`) + strict path-traversal and null-byte hardening on the HTTP server.
- **Interactive 3D Tactical Arena (`frontend/src/components/TacticalMap3D.tsx`)**
  - Three.js WebGL 60fps arena with instanced utility beacons, translucent 3D aim-direction sightline cones, crimson Operator kill-line arcs, `3D Tactical` / `2D Overhead` camera snap, and a `0:00 -> 1:40+` round-clock phase scrubber.
  - Single persistent React 19 StrictMode-safe `WebGLRenderer` + accessible SVG tactical fallback (`<svg role="group">`) when WebGL is unavailable.
- **3-Tab Coach Intelligence Deck (`frontend/src/components/CoachWorkbench.tsx`)**
  - **Utility Setups:** 3D spatial clusters ranked by frequency, sample size `n`, average timing, buy-phase count, and win-rate delta vs. team-side baseline.
  - **Operator & Sniper:** Player-level weapon buy rate, minimum team bank, average loadout, engagement distance, round hold win rate, Early/Mid/Post-Plant kill distribution, and playstyle classification (`Aggressive Early Peeker`, `Pixel-Angle Anchor`, `Flexible Hybrid`).
  - **Anti-Strat Brief:** Priority-ranked (`CRITICAL` / `HIGH` / `MED`) counter-utility & anti-Operator action cards with 1-click **Locate on 3D Map** camera focus.

## GRID Data License Firewall (Zero Data Committed)
This repository strictly respects the **Sky's The Limit 2026 GRID Data License**:
- **Zero GRID data files** (`.zst`, `.jsonl`, `meta/*.csv`, `series.csv`, `.parquet`, `.sqlite`, `.duckdb`) are stored, cached, or committed in this repository (enforced by `.gitignore`).
- Point `STL_DATA_DIR` (see [`.env.example`](./.env.example)) to your external clone of `stl-hackathon-2026-grid-starter` (defaults to `../stl-hackathon-2026-grid-starter`).
- When `STL_DATA_DIR` is not present (e.g. CI or quick offline evaluation), the server automatically boots in **`synthetic_demo` mode** using a 100% synthetic geometric fixture (`Apex Protocol` vs `Zenith Five` on `Aegis Point`, zero GRID data).

## Quick Start

### Prerequisites
- **Python 3.10+** with `zstandard` (`pip install -r backend/requirements.txt`) — required only for live `.jsonl.zst` GRID mode; synthetic demo mode runs with Python stdlib alone.
- **Node.js 20+** and `npm`.

### 1. Install Dependencies
```bash
npm install
pip install -r backend/requirements.txt
```

### 2. Optional: Connect External GRID Starter Dataset
Place the official hackathon dataset outside this repo (for example `../stl-hackathon-2026-grid-starter`) or set `STL_DATA_DIR`:
```bash
cp .env.example .env
# Edit STL_DATA_DIR=/absolute/path/to/stl-hackathon-2026-grid-starter
```

### 3. Run Full-Stack Dev Mode (1 Command)
```bash
npm run dev
```
- Backend API: `http://127.0.0.1:8040` (`/api/health`, `/api/series`, `/api/analyze`)
- Frontend 3D War Room: `http://127.0.0.1:5175`

Or serve the production build directly from Python:
```bash
npm run build
python backend/server.py
# Open http://127.0.0.1:8040/
```

### 4. Run Full Verification Suite (`48/48` Tests + Build)
```bash
npm run verify:all
```
- `npm run test:backend`: `24` Python `unittest` suites covering spatial telemetry repair, rollbacks, halftime side swaps, mid-round sniper pickups, HTTP security, and live Cloud9 smoke checks (auto-skipped if external `STL_DATA_DIR` is absent).
- `npm run test:web`: `24` Vitest + Testing Library specs covering coordinate mapping, clock filtering, accessible SVG fallback, and full Coach Workbench interactions.
- `npm run build`: TypeScript strict check (`tsc -b`) + Vite production bundle.

## Project Structure
```text
valkyrie-grid-3d/
├── backend/
│   ├── grid_loader.py          # Streaming .jsonl.zst parser, 3D clustering, sniper & anti-strat engine
│   ├── server.py               # ThreadingHTTPServer REST API, bounded LRU cache & static SPA server
│   ├── synthetic_fixture.py    # 100% synthetic offline demo fixture (zero GRID data)
│   ├── requirements.txt        # Optional zstandard dependency for live .jsonl.zst mode
│   └── tests/test_analytics.py # 24 backend & live Cloud9 unit/integration tests
├── frontend/
│   └── src/
│       ├── components/         # TacticalMap3D (Three.js + SVG fallback), CoachWorkbench, TopBar
│       ├── lib/                # API client & spatial/clock math utilities
│       └── __tests__/          # 24 Vitest specs
├── docs/
│   ├── API_CONTRACT.md         # Locked REST API & telemetry schema specification
│   └── valkyrie-tactical-3d.png
├── scripts/dev.mjs             # Cross-platform 1-command backend + Vite launcher
├── .idea/runConfigurations/    # Shared JetBrains WebStorm / PyCharm Run Configurations
├── AI_SHOWCASE.md              # Engineering & adversarial verification workflow write-up
└── LICENSE                     # MIT License
```

## License
Released under the [MIT License](./LICENSE). Official tournament telemetry belongs exclusively to its respective rights holders under the Sky's The Limit 2026 GRID Data License and is never redistributed here.
