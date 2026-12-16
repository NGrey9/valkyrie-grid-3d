# AI-Powered Engineering Workflow Showcase — ValkyrieGrid 3D

This document summarizes how AI-assisted development, adversarial code review, and deterministic verification were combined to build **ValkyrieGrid 3D** for **Sky's The Limit 2026 (Cloud9 x JetBrains)** without shipping a generic chatbot UI.

## 1. Design Philosophy: Evidence-First Tactical Workbench, Not a Chatbot
Coaches preparing for VCT or Game Changers opponents do not want an open-ended text box guessing answers from prose. They need repeatable, spatial, sample-size-transparent evidence directly mapped onto the arena:
- **Deterministic Analytics Engine (`backend/grid_loader.py`)**: Streams compressed `.jsonl.zst` GRID event feeds and 5Hz/1Hz ability supplements line-by-line, producing reproducible 3D utility clusters, Operator/Outlaw/Odin economy triggers, and ranked Anti-Strat Brief cards grounded in exact counts (`n`), frequencies, and round-win-rate deltas vs. team-side baseline.
- **Interactive 3D Tactical Arena (`frontend/src/components/TacticalMap3D.tsx`)**: Visualizes every cluster centroid, cast aim-direction cone, and sniper duel line in real time with `3D Tactical` / `2D Overhead` camera modes and a 0–100s round-clock scrubber.

## 2. Iterative Specification -> Implementation -> Independent Adversarial Critique Loop
Rather than accepting single-pass generated code, every layer went through a structured multi-pass workflow:

1. **Contract-First Specification (`docs/API_CONTRACT.md`)**
   - Locked down the exact JSON schema, GRID data license boundary (`STL_DATA_DIR` strictly outside the repository, automatic synthetic fallback), and telemetry edge cases before writing implementation code.
2. **Real-Data Telemetry Inspection Before Modeling**
   - Inspected actual compressed Cloud9 series (`2972936` HIMMERS vs Cloud9 GC, `2972904` Cloud9 GC vs :3, `2843062` Cloud9 vs Sentinels) directly from the starter dataset.
   - Discovered real-world anomalies that naive parsers miss:
     - **`series-!started-game` rollback events** (present in live Cloud9 series `2972904`) that require truncating stale state from an aborted game session.
     - **Non-uniform ability sampling (`5Hz` vs `1Hz`) & `gap_exceeded` frames** where linear interpolation across long pauses invents phantom positions; implemented closest-frame repair (`offset_ms` null-safe) and explicit quality accounting (`okCount + gapRepairedCount + extrapolatedCount == len(utilityEvents)`).
     - **Halftime R12 -> R13 side swap windows** where trailing events near a round boundary can leak onto the wrong tactical side if attributed purely by post-swap team state.
     - **Mid-round Operator/Outlaw/Odin pickups (`player-pickedUp-item`)** that freezetime-only inventory checks completely miss.
3. **Independent Adversarial Review & Defect Elimination**
   - Separate review passes audited both the Python backend and the React/Three.js frontend purely against edge cases, security boundaries, and GPU lifecycle hazards.
   - Real defects caught and fixed with regression tests before shipping:
     - **Backend Security & Telemetry Fixes**: Hardened static SPA path traversal + null-byte URL decoding (`/%00`), fixed `gap_exceeded` fallback when `offset_ms` is `None`, prevented halftime side-swap attribution drift, tracked mid-round weapon pickups, and guarded `minTeamBank` against zero/negative economy anomalies.
     - **Frontend WebGL & Accessibility Fixes**: Eliminated React 19 `<StrictMode>` `<canvas>` unmount/remount WebGL context churn via a single persistent `WebGLRenderer`, fixed `InstancedMesh` GPU buffer disposal leaks, corrected XZ orientation of the selection pulse ring and aim-direction sightline cones (`view.z` sign + horizontal-length guard), enforced WCAG 2.1 AA contrast (`>= 5.10:1`), and provided an accessible SVG tactical fallback (`<svg role="group">`) when WebGL is unavailable.
4. **Automated End-to-End & Real Browser WebGL Verification**
   - Every change is verified by `npm run verify:all` (`24` Python `unittest` suites including live Cloud9 `.jsonl.zst` smoke tests + `24` Frontend `Vitest` specs + `tsc -b && vite build`).
   - Live Chromium WebGL rendering was verified end-to-end against the built production bundle serving live Cloud9 GRID data with `0` console errors and `0` page errors.

## 3. Reproducible JetBrains IDE Setup
- Shared JetBrains Run Configurations are included under `.idea/runConfigurations/`:
  - **ValkyrieGrid Fullstack Dev** (`npm run dev` — starts Python backend on `127.0.0.1:8040` and Vite on `127.0.0.1:5175`)
  - **Verify All Tests & Build** (`npm run verify:all` — runs all 48 automated backend/frontend tests and production TypeScript/Vite build)
- No machine-specific absolute paths or licensed GRID data files are committed anywhere in this repository.
