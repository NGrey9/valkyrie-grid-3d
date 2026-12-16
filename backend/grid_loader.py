"""Streaming VALORANT GRID analytics engine for ValkyrieGrid 3D.

Streams zstd-compressed GRID event feeds and VALORANT ability-cast supplements
line-by-line without decompressing full files to disk. Supports Python 3.14+
(`compression.zstd`) and Python <= 3.13 (`zstandard`).
"""

from __future__ import annotations

import csv
from dataclasses import dataclass, field
from datetime import datetime
import json
import math
import os
from pathlib import Path
from statistics import median
from typing import Any, Iterator, TextIO

# Seamless dual-version Zstandard support (Python 3.14+ stdlib & Python <= 3.13)
_ZSTD_MODE: str | None = None
_ZSTD_MOD: Any = None
try:
    from compression import zstd as _stdlib_zstd  # type: ignore[import-not-found]

    _ZSTD_MODE = "stdlib"
    _ZSTD_MOD = _stdlib_zstd
except ImportError:
    try:
        import zstandard as _pkg_zstd  # type: ignore[import-not-found]

        _ZSTD_MODE = "zstandard"
        _ZSTD_MOD = _pkg_zstd
    except ImportError:
        _ZSTD_MODE = None
        _ZSTD_MOD = None


REPO_ROOT = Path(__file__).resolve().parent.parent

PLACEABLE_ABILITIES = frozenset(
    {
        "trapwire",
        "cyber-cage",
        "alarmbot",
        "nanoswarm",
        "turret",
        "arc-rose",
        "razorvine",
        "shear",
        "trademark",
        "barrier-orb",
        "barrier-mesh",
        "gravnet",
        "sonic-sensor",
        "rendezvous",
        "spycam",
    }
)

SMOKE_ABILITIES = frozenset(
    {
        "dark-cover",
        "poison-cloud",
        "toxic-screen",
        "nebula-dissipate",
        "cloudburst",
        "sky-smoke",
        "cove",
        "high-tide",
        "fast-lane",
        "blaze",
        "star-nebula",
        "ruse",
        "viper's-pit",
    }
)

RECON_ABILITIES = frozenset(
    {
        "recon-bolt",
        "owl-drone",
        "haunt",
        "prowler",
        "seeker",
        "seekers",
        "trailblazer",
        "zero-point",
        "neural-theft",
        "stealth",
    }
)

FLASH_ABILITIES = frozenset(
    {
        "blindside",
        "paranoia",
        "curveball",
        "flashpoint",
        "flash-drive",
        "guiding-light",
        "leer",
        "dizzy",
        "flash-out",
    }
)

SNIPER_WEAPONS_ORDER = ("operator", "outlaw", "odin")
SNIPER_WEAPONS = frozenset(SNIPER_WEAPONS_ORDER)
DEFAULT_CLUSTER_RADIUS_CM = 650.0


def is_zstd_available() -> bool:
    """Return True if either Python 3.14+ compression.zstd or zstandard is installed."""
    return _ZSTD_MOD is not None


def open_zst_text(path: Path) -> TextIO:
    """Open a .jsonl.zst file as a UTF-8 streaming text reader."""
    if _ZSTD_MOD is None:
        raise RuntimeError(
            "Zstandard support is unavailable. Use Python 3.14+ or `pip install zstandard`."
        )
    return _ZSTD_MOD.open(path, "rt", encoding="utf-8")


def iter_jsonl_zst(path: Path) -> Iterator[dict[str, Any]]:
    """Stream JSON objects line-by-line from a .jsonl.zst file."""
    with open_zst_text(path) as handle:
        for line in handle:
            stripped = line.strip()
            if stripped:
                yield json.loads(stripped)


def resolve_data_dir(explicit: str | Path | None = None) -> Path | None:
    """Resolve external STL_DATA_DIR without ever storing GRID data inside this repo."""
    candidates: list[Path] = []
    if explicit is not None and str(explicit).strip():
        p = Path(explicit)
        candidates.append(p)
        if not p.is_absolute():
            candidates.append((REPO_ROOT / p).resolve())
    else:
        env_dir = os.environ.get("STL_DATA_DIR", "").strip()
        if env_dir:
            p = Path(env_dir)
            candidates.append(p)
            if not p.is_absolute():
                candidates.append((REPO_ROOT / p).resolve())
        candidates.append((REPO_ROOT.parent / "stl-hackathon-2026-grid-starter").resolve())

    for candidate in candidates:
        resolved = candidate.resolve()
        if (resolved / "val" / "series.csv").is_file():
            return resolved
    return None


def parse_iso_timestamp(ts: str | None) -> float | None:
    """Parse UTC ISO-8601 timestamp string into POSIX seconds."""
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def categorize_ability(ability: str | None) -> str:
    """Map a VALORANT GRID ability ID to its tactical utility category."""
    if not ability:
        return "other"
    key = ability.strip().lower()
    if key in PLACEABLE_ABILITIES:
        return "placeable"
    if key in SMOKE_ABILITIES:
        return "smoke"
    if key in RECON_ABILITIES:
        return "recon"
    if key in FLASH_ABILITIES:
        return "flash"
    return "other"


def _safe_finite_float(val: Any) -> float | None:
    """Convert value to a finite float, returning None for None/bool/NaN/inf."""
    if val is None or isinstance(val, bool):
        return None
    try:
        parsed = float(val)
    except (TypeError, ValueError):
        return None
    return parsed if math.isfinite(parsed) else None


def _normalize_vec3(vec: dict[str, Any] | None) -> dict[str, float]:
    """Normalize a 3D direction vector to unit length."""
    if not isinstance(vec, dict):
        return {"x": 1.0, "y": 0.0, "z": 0.0}
    vx = _safe_finite_float(vec.get("x")) or 0.0
    vy = _safe_finite_float(vec.get("y")) or 0.0
    vz = _safe_finite_float(vec.get("z")) or 0.0
    norm = math.sqrt(vx * vx + vy * vy + vz * vz)
    if not math.isfinite(norm) or norm <= 1e-9:
        return {"x": 1.0, "y": 0.0, "z": 0.0}
    return {
        "x": round(vx / norm, 4),
        "y": round(vy / norm, 4),
        "z": round(vz / norm, 4),
    }


def _clean_pos3(pos: dict[str, Any] | None) -> dict[str, float] | None:
    if not isinstance(pos, dict):
        return None
    px = _safe_finite_float(pos.get("x"))
    py = _safe_finite_float(pos.get("y"))
    if px is None or py is None:
        return None
    raw_z = pos.get("z")
    if raw_z is None:
        pz = 0.0
    else:
        pz = _safe_finite_float(raw_z)
        if pz is None:
            return None
    return {
        "x": round(px, 1),
        "y": round(py, 1),
        "z": round(pz, 1),
    }


def extract_spatial_sample(
    rec: dict[str, Any],
) -> tuple[dict[str, dict[str, float]] | None, str]:
    """Extract validated 3D position + unit view from an ability supplement record.

    Enforces val-ability-supplements/README.md quality guarantees:
    - `missing_both`: dropped cleanly (`"dropped"`).
    - `gap_exceeded`: NEVER uses `interpolated`; selects whichever valid frame of
      `frame_before` / `frame_after` has smaller `abs(offset_ms)` (`"gap_repaired"`).
    - `missing_after` / `missing_before`: uses extrapolated/copied `interpolated`
      with fallback to the present frame (`"extrapolated"`).
    - `ok`: uses `interpolated` with fallback to closest valid frame (`"ok"`).
    """
    quality = str(rec.get("quality") or "ok").strip().lower()
    fb = rec.get("frame_before")
    fa = rec.get("frame_after")
    interp = rec.get("interpolated")

    if quality == "missing_both":
        return None, "dropped"

    if quality == "gap_exceeded":
        candidates: list[tuple[float, dict[str, float], dict[str, Any]]] = []
        for frame in (fb, fa):
            if not isinstance(frame, dict):
                continue
            pos = _clean_pos3(frame.get("position"))
            if pos is None:
                continue
            off = _safe_finite_float(frame.get("offset_ms"))
            abs_off = abs(off) if off is not None else float("inf")
            candidates.append((abs_off, pos, frame))
        if not candidates:
            return None, "dropped"
        candidates.sort(key=lambda item: item[0])
        _abs_off, chosen_pos, chosen_frame = candidates[0]
        return {
            "position": chosen_pos,
            "view": _normalize_vec3(chosen_frame.get("view")),
        }, "gap_repaired"

    if quality in ("missing_after", "missing_before"):
        ordered_sources = (
            (interp, fb, fa) if quality == "missing_after" else (interp, fa, fb)
        )
        for source in ordered_sources:
            if not isinstance(source, dict):
                continue
            pos = _clean_pos3(source.get("position"))
            if pos is not None:
                return {"position": pos, "view": _normalize_vec3(source.get("view"))}, "extrapolated"
        return None, "dropped"

    # quality == "ok" (or fallback)
    if isinstance(interp, dict):
        pos = _clean_pos3(interp.get("position"))
        if pos is not None:
            return {"position": pos, "view": _normalize_vec3(interp.get("view"))}, "ok"

    ok_candidates: list[tuple[float, dict[str, float], dict[str, Any]]] = []
    for frame in (fb, fa):
        if not isinstance(frame, dict):
            continue
        pos = _clean_pos3(frame.get("position"))
        if pos is None:
            continue
        off = _safe_finite_float(frame.get("offset_ms"))
        abs_off = abs(off) if off is not None else float("inf")
        ok_candidates.append((abs_off, pos, frame))
    if not ok_candidates:
        return None, "dropped"
    ok_candidates.sort(key=lambda item: item[0])
    _abs_off, chosen_pos, chosen_frame = ok_candidates[0]
    return {"position": chosen_pos, "view": _normalize_vec3(chosen_frame.get("view"))}, "ok"


def classify_hz_class(intervals_ms: list[float]) -> tuple[str, int]:
    """Classify movement sample rate as 5Hz (<=450ms) or 1Hz (>450ms)."""
    if not intervals_ms:
        return "5Hz", 200
    med_ms = int(round(float(median(intervals_ms))))
    hz_class = "5Hz" if med_ms <= 450 else "1Hz"
    return hz_class, med_ms


def classify_zone_label(
    x: float,
    y: float,
    bounds: dict[str, dict[str, float]],
    side: str,
) -> str:
    """Compute a tactical map-sector label from normalized map bounds."""
    min_pt = bounds.get("min") or {"x": -6000.0, "y": -6000.0}
    max_pt = bounds.get("max") or {"x": 6000.0, "y": 6000.0}
    span_x = max(1.0, float(max_pt["x"]) - float(min_pt["x"]))
    span_y = max(1.0, float(max_pt["y"]) - float(min_pt["y"]))
    nx = max(0.0, min(1.0, (x - float(min_pt["x"])) / span_x))
    ny = max(0.0, min(1.0, (y - float(min_pt["y"])) / span_y))

    x_dir = "West" if nx < 0.35 else ("East" if nx > 0.65 else "Mid")
    y_dir = "South" if ny < 0.35 else ("North" if ny > 0.65 else "Mid")

    if x_dir == "Mid" and y_dir == "Mid":
        return "Mid Control"
    if x_dir == "Mid":
        return f"{y_dir} Sector"
    if y_dir == "Mid":
        return f"{x_dir} Flank"
    suffix = "Anchor" if side == "defender" else "Entry"
    return f"{y_dir}-{x_dir} {suffix}"


def load_series_index(data_dir: Path | None) -> list[dict[str, Any]]:
    """Index VALORANT series from val/series.csv + meta/games.csv."""
    if data_dir is None:
        return []
    series_csv = data_dir / "val" / "series.csv"
    if not series_csv.is_file():
        return []

    # Load valid VALORANT games per series from meta/games.csv
    session_games: dict[tuple[str, str], list[tuple[int, str]]] = {}
    games_csv = data_dir / "meta" / "games.csv"
    if games_csv.is_file():
        with open(games_csv, "r", encoding="utf-8", newline="") as handle:
            for row in csv.DictReader(handle):
                if (row.get("title") or "").strip().lower() != "val":
                    continue
                if (row.get("session_valid") or "").strip().lower() != "true":
                    continue
                sid = (row.get("series_id") or "").strip()
                sess = (row.get("session") or "1").strip()
                map_name = (row.get("map") or "").strip()
                if not sid or not map_name:
                    continue
                try:
                    gnum = int(row.get("game_number") or 0)
                except ValueError:
                    gnum = 0
                session_games.setdefault((sid, sess), []).append((gnum, map_name))

    maps_by_series: dict[str, list[str]] = {}
    per_series_sessions: dict[str, list[list[tuple[int, str]]]] = {}
    for (sid, _sess), entries in session_games.items():
        entries.sort(key=lambda item: item[0])
        per_series_sessions.setdefault(sid, []).append(entries)
    for sid, sess_lists in per_series_sessions.items():
        best = max(sess_lists, key=len)
        maps_by_series[sid] = [m for _num, m in best]

    items: list[dict[str, Any]] = []
    with open(series_csv, "r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            sid = (row.get("series_id") or "").strip()
            if not sid:
                continue
            teams_str = (row.get("teams") or "").strip()
            team_names = [t.strip() for t in teams_str.split(" vs ") if t.strip()]
            feed_rel = (row.get("file") or "").strip()
            supp_rel = (row.get("ability_supplement") or "").strip()
            feed_ok = bool(feed_rel) and os.path.isfile(data_dir / feed_rel)
            supp_ok = bool(supp_rel) and os.path.isfile(data_dir / supp_rel)
            items.append(
                {
                    "seriesId": sid,
                    "event": (row.get("event") or "").strip(),
                    "stage": (row.get("stage") or "").strip(),
                    "scheduledStart": (row.get("scheduled_start") or "").strip(),
                    "teams": teams_str,
                    "teamNames": team_names,
                    "hasAbilitySupplement": bool(supp_rel),
                    "isLocal": feed_ok and supp_ok,
                    "isCloud9": "cloud9" in teams_str.lower(),
                    "maps": maps_by_series.get(sid, []),
                }
            )

    # Sort local Cloud9 matches to the top, newest first
    items.sort(
        key=lambda x: (
            1 if x["isLocal"] else 0,
            1 if x["isCloud9"] else 0,
            x["scheduledStart"],
            x["seriesId"],
        ),
        reverse=True,
    )
    return items


@dataclass
class _RoundAcc:
    number: int
    started_at: float | None = None
    freeze_start_at: float | None = None
    freeze_end_at: float | None = None
    ended_at: float | None = None
    bomb_planted_at: float | None = None
    winner_team_id: str | None = None
    team_sides: dict[str, str] = field(default_factory=dict)
    team_banks: dict[str, int] = field(default_factory=dict)
    player_loadouts: dict[str, int] = field(default_factory=dict)
    sniper_holders: dict[str, dict[str, Any]] = field(default_factory=dict)
    kill_count: int = 0


@dataclass
class _GameAcc:
    game_id: str
    map_name: str = "unknown"
    bounds: dict[str, dict[str, float]] = field(
        default_factory=lambda: {
            "min": {"x": -6000.0, "y": -6000.0},
            "max": {"x": 6000.0, "y": 6000.0},
        }
    )
    teams: dict[str, str] = field(default_factory=dict)  # team_id -> name
    scores: dict[str, int] = field(default_factory=dict)  # team_id -> score
    players: dict[str, dict[str, str]] = field(default_factory=dict)  # pid -> {name, teamId, agent}
    rounds: dict[int, _RoundAcc] = field(default_factory=dict)
    current_round: int | None = None
    grid_ability_events: dict[str, dict[str, Any]] = field(default_factory=dict)
    raw_sniper_duels: list[dict[str, Any]] = field(default_factory=list)

    def get_round(self, number: int) -> _RoundAcc:
        if number not in self.rounds:
            self.rounds[number] = _RoundAcc(number=number)
        return self.rounds[number]


@dataclass
class _SessionAcc:
    session_index: int
    valid: bool = True
    current_game_id: str | None = None
    rolled_back_games: set[str] = field(default_factory=set)
    games: dict[str, _GameAcc] = field(default_factory=dict)
    series_teams: dict[str, str] = field(default_factory=dict)


def _extract_inventory_items(player_obj: dict[str, Any]) -> list[str]:
    """Extract lowercased item IDs from player.inventory (handles dict.items or list)."""
    inv = player_obj.get("inventory")
    raw_items: list[Any]
    if isinstance(inv, dict):
        raw_items = inv.get("items") or []
    elif isinstance(inv, list):
        raw_items = inv
    else:
        return []
    result: list[str] = []
    for item in raw_items:
        if isinstance(item, dict):
            item_id = str(item.get("id") or item.get("name") or "").strip().lower()
            if item_id:
                result.append(item_id)
        elif isinstance(item, str) and item.strip():
            result.append(item.strip().lower())
    return result


def _resolve_event_game_id(ev: dict[str, Any], session: _SessionAcc) -> str | None:
    """Determine which game_id an event belongs to across multi-map series."""
    target = ev.get("target") or {}
    if target.get("type") == "game" and target.get("id"):
        return str(target["id"])

    actor = ev.get("actor") or {}
    if actor.get("type") == "game" and actor.get("id"):
        return str(actor["id"])

    delta = ev.get("seriesStateDelta") or {}
    delta_games = delta.get("games") or []
    if delta_games and isinstance(delta_games[0], dict) and delta_games[0].get("id"):
        return str(delta_games[0]["id"])

    ss = ev.get("seriesState") or {}
    ss_games = ss.get("games") or []
    if ss_games:
        if not ev.get("includesFullState"):
            gid = ss_games[-1].get("id")
            if gid:
                return str(gid)
        elif session.current_game_id:
            for g in ss_games:
                if str(g.get("id")) == session.current_game_id:
                    return session.current_game_id
        gid = ss_games[-1].get("id")
        if gid:
            return str(gid)

    return session.current_game_id


def _find_game_in_state(series_state: dict[str, Any], game_id: str) -> dict[str, Any] | None:
    for g in series_state.get("games") or []:
        if str(g.get("id")) == game_id:
            return g
    return None


def _extract_round_number(ev: dict[str, Any], game_state: dict[str, Any] | None) -> int | None:
    for side_key in ("target", "actor"):
        obj = ev.get(side_key) or {}
        if obj.get("type") == "round":
            st = obj.get("state") or {}
            seq = st.get("sequenceNumber")
            if seq is not None:
                return int(seq)
            sd = obj.get("stateDelta") or {}
            if sd.get("sequenceNumber") is not None:
                return int(sd["sequenceNumber"])
    if game_state:
        segs = game_state.get("segments") or []
        for seg in reversed(segs):
            if seg.get("type") == "round" and seg.get("sequenceNumber") is not None:
                return int(seg["sequenceNumber"])
    return None


def _update_game_metadata_from_state(game_acc: _GameAcc, game_state: dict[str, Any]) -> None:
    """Update map name, bounds, team names, scores, and player rosters from game state."""
    map_info = game_state.get("map")
    if isinstance(map_info, dict):
        if map_info.get("name"):
            game_acc.map_name = str(map_info["name"]).strip().lower()
        bounds = map_info.get("bounds")
        if isinstance(bounds, dict) and bounds.get("min") and bounds.get("max"):
            game_acc.bounds = {
                "min": {
                    "x": float(bounds["min"]["x"]),
                    "y": float(bounds["min"]["y"]),
                },
                "max": {
                    "x": float(bounds["max"]["x"]),
                    "y": float(bounds["max"]["y"]),
                },
            }

    for team in game_state.get("teams") or []:
        tid = str(team.get("id") or "")
        if not tid:
            continue
        if team.get("name"):
            game_acc.teams[tid] = str(team["name"])
        if team.get("score") is not None:
            game_acc.scores[tid] = int(team["score"])
        for pl in team.get("players") or []:
            pid = str(pl.get("id") or "")
            if not pid:
                continue
            existing = game_acc.players.get(pid, {"name": pid, "teamId": tid, "agent": ""})
            if pl.get("name"):
                existing["name"] = str(pl["name"])
            existing["teamId"] = tid
            char = pl.get("character")
            if isinstance(char, dict):
                agent = str(char.get("id") or char.get("name") or "").strip().lower()
                if agent:
                    existing["agent"] = agent
            game_acc.players[pid] = existing

    # Backfill round winners and sides from full segments snapshot if present
    for seg in game_state.get("segments") or []:
        if seg.get("type") != "round" or seg.get("sequenceNumber") is None:
            continue
        rnum = int(seg["sequenceNumber"])
        r_acc = game_acc.get_round(rnum)
        for tm in seg.get("teams") or []:
            tid = str(tm.get("id") or "")
            if not tid:
                continue
            side = str(tm.get("side") or "").strip().lower()
            if side in ("defender", "attacker"):
                r_acc.team_sides[tid] = side
            if tm.get("won") is True:
                r_acc.winner_team_id = tid


def _parse_grid_feed(feed_path: Path) -> _SessionAcc:
    """Stream a GRID .jsonl.zst feed and return the best valid session."""
    sessions: list[_SessionAcc] = []
    current_session: _SessionAcc | None = None

    def ensure_session() -> _SessionAcc:
        nonlocal current_session
        if current_session is None:
            current_session = _SessionAcc(session_index=len(sessions) + 1)
            sessions.append(current_session)
        return current_session

    for env in iter_jsonl_zst(feed_path):
        ts = parse_iso_timestamp(env.get("occurredAt"))
        for ev in env.get("events") or []:
            ev_type = str(ev.get("type") or "")

            if ev_type == "grid-started-feed":
                # Start a fresh session unless we haven't recorded any data yet
                if current_session is None or (
                    current_session.games
                    or current_session.rolled_back_games
                    or current_session.series_teams
                ):
                    current_session = _SessionAcc(session_index=len(sessions) + 1)
                    sessions.append(current_session)
                continue

            session = ensure_session()
            ss = ev.get("seriesState") or {}
            if "valid" in ss and ss["valid"] is not None:
                session.valid = bool(ss["valid"])
            if ev.get("includesFullState"):
                for tm in ss.get("teams") or []:
                    tid = str(tm.get("id") or "")
                    if tid and tm.get("name"):
                        session.series_teams[tid] = str(tm["name"])

            # Explicit rollback event: drop abandoned game cleanly
            if ev_type == "series-!started-game":
                rolled_id = _resolve_event_game_id(ev, session)
                if rolled_id:
                    session.rolled_back_games.add(rolled_id)
                    session.games.pop(rolled_id, None)
                    if session.current_game_id == rolled_id:
                        session.current_game_id = None
                continue

            gid = _resolve_event_game_id(ev, session)
            if not gid or gid in session.rolled_back_games:
                continue

            if ev_type == "series-started-game":
                session.current_game_id = gid

            if gid not in session.games:
                session.games[gid] = _GameAcc(game_id=gid)
            game_acc = session.games[gid]

            game_state = _find_game_in_state(ss, gid)
            if game_state is not None and ev.get("includesFullState"):
                _update_game_metadata_from_state(game_acc, game_state)
            elif game_state is not None:
                # Partial update for map/scores if present
                if isinstance(game_state.get("map"), dict) and game_state["map"].get("name"):
                    _update_game_metadata_from_state(game_acc, game_state)

            if ev_type == "game-started-round":
                rnum = _extract_round_number(ev, game_state)
                if rnum is not None:
                    game_acc.current_round = rnum
                    r_acc = game_acc.get_round(rnum)
                    if ts is not None and r_acc.started_at is None:
                        r_acc.started_at = ts
                    if game_state is not None:
                        for team in game_state.get("teams") or []:
                            tid = str(team.get("id") or "")
                            side = str(team.get("side") or "").strip().lower()
                            if tid and side in ("defender", "attacker"):
                                r_acc.team_sides[tid] = side

            elif ev_type == "round-started-freezetime":
                rnum = _extract_round_number(ev, game_state) or game_acc.current_round
                if rnum is not None:
                    game_acc.current_round = rnum
                    r_acc = game_acc.get_round(rnum)
                    if ts is not None:
                        r_acc.freeze_start_at = ts
                        if r_acc.started_at is None:
                            r_acc.started_at = ts

            elif ev_type == "round-ended-freezetime":
                rnum = _extract_round_number(ev, game_state) or game_acc.current_round
                if rnum is not None:
                    game_acc.current_round = rnum
                    r_acc = game_acc.get_round(rnum)
                    if ts is not None:
                        r_acc.freeze_end_at = ts
                    if game_state is not None:
                        for team in game_state.get("teams") or []:
                            tid = str(team.get("id") or "")
                            if not tid:
                                continue
                            side = str(team.get("side") or "").strip().lower()
                            if side in ("defender", "attacker"):
                                r_acc.team_sides[tid] = side
                            resolved_side = r_acc.team_sides.get(tid, "defender")
                            players = team.get("players") or []
                            if players:
                                bank = sum(
                                    int(p.get("money") or 0) + int(p.get("loadoutValue") or 0)
                                    for p in players
                                )
                            else:
                                bank = int(team.get("money") or 0) + int(
                                    team.get("loadoutValue") or 0
                                )
                            r_acc.team_banks[tid] = bank

                            for pl in players:
                                pid = str(pl.get("id") or "")
                                if not pid:
                                    continue
                                loadout = int(pl.get("loadoutValue") or 0)
                                r_acc.player_loadouts[pid] = loadout
                                inv_items = _extract_inventory_items(pl)
                                held_snipers = [
                                    w for w in SNIPER_WEAPONS_ORDER if w in inv_items
                                ]
                                if held_snipers:
                                    r_acc.sniper_holders[pid] = {
                                        "weapons": held_snipers,
                                        "teamId": tid,
                                        "side": resolved_side,
                                        "teamBank": bank,
                                        "loadoutValue": loadout,
                                        "fromPickupOnly": False,
                                    }

            elif ev_type == "player-pickedUp-item":
                rnum = _extract_round_number(ev, game_state) or game_acc.current_round
                if rnum is not None:
                    r_acc = game_acc.get_round(rnum)
                    actor = ev.get("actor") or {}
                    a_state = actor.get("state") or {}
                    a_delta = actor.get("stateDelta") or {}
                    target = ev.get("target") or {}
                    pid = str(actor.get("id") or "")
                    tid = str(
                        a_state.get("teamId")
                        or game_acc.players.get(pid, {}).get("teamId")
                        or ""
                    )
                    side = str(a_state.get("side") or "").strip().lower()
                    if tid and side in ("defender", "attacker") and tid not in r_acc.team_sides:
                        r_acc.team_sides[tid] = side

                    picked_ids: set[str] = set()
                    t_id = str(
                        target.get("id") or (target.get("state") or {}).get("name") or ""
                    ).strip().lower()
                    if t_id:
                        picked_ids.add(t_id)
                    picked_ids.update(_extract_inventory_items(a_delta.get("game") or {}))
                    picked_snipers = [w for w in SNIPER_WEAPONS_ORDER if w in picked_ids]

                    if pid and picked_snipers:
                        resolved_side = (
                            side
                            if side in ("defender", "attacker")
                            else r_acc.team_sides.get(tid, "defender")
                        )
                        a_game = a_state.get("game") or {}
                        loadout = int(
                            a_game.get("loadoutValue")
                            or r_acc.player_loadouts.get(pid)
                            or 0
                        )
                        existing_hold = r_acc.sniper_holders.get(pid)
                        if existing_hold is not None:
                            merged = set(existing_hold["weapons"]) | set(picked_snipers)
                            existing_hold["weapons"] = [
                                w for w in SNIPER_WEAPONS_ORDER if w in merged
                            ]
                        else:
                            r_acc.sniper_holders[pid] = {
                                "weapons": picked_snipers,
                                "teamId": tid,
                                "side": resolved_side,
                                "teamBank": r_acc.team_banks.get(tid, 0),
                                "loadoutValue": loadout,
                                "fromPickupOnly": True,
                            }

            elif ev_type == "player-completed-plantBomb":
                rnum = _extract_round_number(ev, game_state) or game_acc.current_round
                if rnum is not None and ts is not None:
                    r_acc = game_acc.get_round(rnum)
                    if r_acc.bomb_planted_at is None:
                        r_acc.bomb_planted_at = ts

            elif ev_type == "player-used-ability":
                ev_id = str(ev.get("id") or "")
                actor = ev.get("actor") or {}
                ast = actor.get("state") or {}
                target = ev.get("target") or {}
                pid = str(actor.get("id") or "")
                rnum = _extract_round_number(ev, game_state) or game_acc.current_round
                if ev_id and pid:
                    ability_id = str(
                        target.get("id")
                        or (target.get("state") or {}).get("name")
                        or ""
                    ).strip().lower()
                    tid = str(ast.get("teamId") or game_acc.players.get(pid, {}).get("teamId") or "")
                    side = str(ast.get("side") or "").strip().lower()
                    if rnum is not None and tid and side in ("defender", "attacker"):
                        r_ref = game_acc.get_round(rnum)
                        if tid not in r_ref.team_sides:
                            r_ref.team_sides[tid] = side
                    pname = str(ast.get("name") or game_acc.players.get(pid, {}).get("name") or pid)
                    game_acc.grid_ability_events[ev_id] = {
                        "roundNumber": rnum,
                        "occurredAt": ts,
                        "playerId": pid,
                        "playerName": pname,
                        "teamId": tid,
                        "side": side,
                        "ability": ability_id,
                    }

            elif ev_type == "player-killed-player":
                rnum = _extract_round_number(ev, game_state) or game_acc.current_round
                if rnum is not None:
                    r_acc = game_acc.get_round(rnum)
                    r_acc.kill_count += 1
                    actor = ev.get("actor") or {}
                    target = ev.get("target") or {}
                    a_delta = actor.get("stateDelta") or {}
                    a_state = actor.get("state") or {}
                    t_state = target.get("state") or {}

                    for st_obj in (a_state, t_state):
                        st_tid = str(st_obj.get("teamId") or "")
                        st_side = str(st_obj.get("side") or "").strip().lower()
                        if st_tid and st_side in ("defender", "attacker") and st_tid not in r_acc.team_sides:
                            r_acc.team_sides[st_tid] = st_side

                    wk = (
                        (a_delta.get("round") or {}).get("weaponKills")
                        or (a_delta.get("game") or {}).get("weaponKills")
                        or (a_delta.get("series") or {}).get("weaponKills")
                        or {}
                    )
                    wk_lower = {str(k).strip().lower(): v for k, v in wk.items()}
                    matched_weapon = next(
                        (w for w in SNIPER_WEAPONS_ORDER if (wk_lower.get(w) or 0) > 0),
                        None,
                    )
                    if matched_weapon is not None:
                        round_delta = a_delta.get("round") or {}
                        if round_delta.get("firstKill") is not None:
                            first_kill = bool(round_delta["firstKill"])
                        else:
                            first_kill = r_acc.kill_count == 1

                        killer_id = str(actor.get("id") or "")
                        killer_game = a_state.get("game") or {}
                        victim_game = t_state.get("game") or {}
                        kpos = killer_game.get("position") or {}
                        vpos = victim_game.get("position") or {}
                        k_tid = str(
                            a_state.get("teamId")
                            or game_acc.players.get(killer_id, {}).get("teamId")
                            or ""
                        )
                        k_side = str(
                            a_state.get("side") or r_acc.team_sides.get(k_tid) or "defender"
                        ).strip().lower()
                        loadout = int(
                            killer_game.get("loadoutValue")
                            or r_acc.player_loadouts.get(killer_id)
                            or 0
                        )
                        game_acc.raw_sniper_duels.append(
                            {
                                "roundNumber": rnum,
                                "occurredAt": ts,
                                "weapon": matched_weapon,
                                "killerId": killer_id,
                                "killerName": str(
                                    a_state.get("name")
                                    or game_acc.players.get(killer_id, {}).get("name")
                                    or killer_id
                                ),
                                "killerTeamId": k_tid,
                                "killerSide": k_side if k_side in ("defender", "attacker") else "defender",
                                "victimName": str(t_state.get("name") or target.get("id") or "unknown"),
                                "firstKill": first_kill,
                                "killerPos": {
                                    "x": round(float(kpos.get("x", 0.0) or 0.0), 1),
                                    "y": round(float(kpos.get("y", 0.0) or 0.0), 1),
                                },
                                "victimPos": {
                                    "x": round(float(vpos.get("x", 0.0) or 0.0), 1),
                                    "y": round(float(vpos.get("y", 0.0) or 0.0), 1),
                                },
                                "killerLoadoutValue": loadout,
                            }
                        )

            elif ev_type == "team-won-round":
                rnum = _extract_round_number(ev, game_state) or game_acc.current_round
                actor = ev.get("actor") or {}
                winner_tid = str(actor.get("id") or "")
                if rnum is not None and winner_tid:
                    r_acc = game_acc.get_round(rnum)
                    r_acc.winner_team_id = winner_tid
                    a_game = (actor.get("state") or {}).get("game") or {}
                    if a_game.get("score") is not None:
                        game_acc.scores[winner_tid] = int(a_game["score"])

            elif ev_type == "game-ended-round":
                rnum = _extract_round_number(ev, game_state) or game_acc.current_round
                if rnum is not None and ts is not None:
                    game_acc.get_round(rnum).ended_at = ts

            elif ev_type == "series-ended-game":
                if session.current_game_id == gid:
                    session.current_game_id = None

    if not sessions:
        return _SessionAcc(session_index=1)

    # Prefer valid sessions with played rounds; fall back gracefully
    def _session_score(s: _SessionAcc) -> tuple[int, int, int]:
        total_rounds = sum(len(g.rounds) for g in s.games.values())
        return (1 if s.valid else 0, total_rounds, len(s.games))

    valid_sessions = [s for s in sessions if s.valid and s.games]
    pool = valid_sessions if valid_sessions else sessions
    return max(pool, key=_session_score)


def _round_start_ts(r_acc: _RoundAcc) -> float | None:
    if r_acc.started_at is not None:
        return r_acc.started_at
    if r_acc.freeze_start_at is not None:
        return r_acc.freeze_start_at
    return r_acc.freeze_end_at


def _match_round_by_timestamp(
    rounds: dict[int, _RoundAcc],
    cast_ts: float | None,
) -> _RoundAcc | None:
    """Attach an in_grid=False supplement cast to its round via timestamp window."""
    if cast_ts is None or not rounds:
        return None
    ordered = [rounds[k] for k in sorted(rounds)]

    # Pass 1: exact half-open intervals [start_i, start_{i+1}) so next round's
    # buy-phase casts are never stolen by the previous round, AND halftime/inter-round
    # post-round casts never leak onto the next round's swapped side.
    for idx, r_acc in enumerate(ordered):
        t0 = _round_start_ts(r_acc)
        if t0 is None:
            continue
        if idx + 1 < len(ordered):
            nxt = ordered[idx + 1]
            nxt_start = _round_start_ts(nxt)
            if nxt_start is not None:
                t_upper = nxt_start
            elif r_acc.ended_at is not None:
                t_upper = r_acc.ended_at + 1.5
            else:
                t_upper = float("inf")
            if t0 <= cast_ts < t_upper:
                if r_acc.ended_at is not None and cast_ts > r_acc.ended_at:
                    if nxt_start is not None and (nxt_start - cast_ts) <= 2.0:
                        return nxt
                    if cast_ts <= r_acc.ended_at + 1.5:
                        return r_acc
                    return None
                return r_acc
        else:
            t_upper = (r_acc.ended_at + 1.5) if r_acc.ended_at is not None else float("inf")
            if t0 <= cast_ts <= t_upper:
                return r_acc

    # Pass 2: pre-round-1 jitter only (within 2s before earliest round start)
    first_start = _round_start_ts(ordered[0])
    if first_start is not None and 0.0 <= (first_start - cast_ts) <= 2.0:
        return ordered[0]
    return None


def _join_supplement_events(
    game_acc: _GameAcc,
    supp_path: Path | None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Stream ability supplement for selected game and join to GRID context."""
    ok_count = 0
    gap_repaired_count = 0
    extrapolated_count = 0
    dropped_missing_count = 0
    ok_intervals: list[float] = []
    all_intervals: list[float] = []
    events_out: list[dict[str, Any]] = []

    if supp_path is None or not supp_path.is_file():
        return events_out, {
            "hzClass": "5Hz",
            "medianIntervalMs": 200,
            "okCount": 0,
            "gapRepairedCount": 0,
            "extrapolatedCount": 0,
            "droppedMissingCount": 0,
        }

    for idx, rec in enumerate(iter_jsonl_zst(supp_path)):
        if str(rec.get("game_id") or "") != game_acc.game_id:
            continue

        quality_raw = str(rec.get("quality") or "ok").strip().lower()
        fb = rec.get("frame_before")
        fa = rec.get("frame_after")
        if isinstance(fb, dict) and isinstance(fa, dict):
            off_b = _safe_finite_float(fb.get("offset_ms"))
            off_a = _safe_finite_float(fa.get("offset_ms"))
            if off_b is not None and off_a is not None:
                dt = off_a - off_b
                if dt > 0:
                    all_intervals.append(dt)
                    if quality_raw == "ok":
                        ok_intervals.append(dt)

        sample, bucket = extract_spatial_sample(rec)
        if bucket == "dropped" or sample is None:
            dropped_missing_count += 1
            continue

        in_grid = bool(rec.get("in_grid"))
        grid_ev_id = str(rec.get("grid_event_id") or "")
        cast_ts = parse_iso_timestamp(rec.get("occurred_at"))
        pid = str(rec.get("player_id") or "")
        joined = game_acc.grid_ability_events.get(grid_ev_id) if (in_grid and grid_ev_id) else None

        if joined is not None:
            rnum = joined.get("roundNumber")
            r_acc = game_acc.rounds.get(rnum) if rnum is not None else _match_round_by_timestamp(game_acc.rounds, cast_ts)
            pid = joined.get("playerId") or pid
            player_meta = game_acc.players.get(pid, {})
            pname = joined.get("playerName") or player_meta.get("name") or pid
            tid = joined.get("teamId") or player_meta.get("teamId") or ""
            side = joined.get("side") or (r_acc.team_sides.get(tid) if r_acc else "") or "defender"
            ability = str(rec.get("ability") or joined.get("ability") or "unknown").strip().lower()
        else:
            r_acc = _match_round_by_timestamp(game_acc.rounds, cast_ts)
            if r_acc is None:
                continue
            player_meta = game_acc.players.get(pid, {})
            pname = player_meta.get("name") or pid
            tid = player_meta.get("teamId") or ""
            if not tid:
                continue
            side = r_acc.team_sides.get(tid) or "defender"
            ability = str(rec.get("ability") or "unknown").strip().lower()

        if r_acc is None:
            continue

        ref_ts = r_acc.freeze_end_at if r_acc.freeze_end_at is not None else r_acc.started_at
        if cast_ts is not None and ref_ts is not None:
            raw_elapsed = cast_ts - ref_ts
        else:
            raw_elapsed = 0.0
        in_buy_phase = raw_elapsed < 0.0
        elapsed_clamped = round(max(-45.0, min(160.0, raw_elapsed)), 2)

        agent = game_acc.players.get(pid, {}).get("agent") or "unknown"
        team_name = game_acc.teams.get(tid, tid)
        event_id = grid_ev_id if grid_ev_id else f"supp-{game_acc.game_id[:8]}-{idx + 1}"

        if bucket == "gap_repaired":
            gap_repaired_count += 1
        elif bucket == "extrapolated":
            extrapolated_count += 1
        else:
            ok_count += 1

        events_out.append(
            {
                "id": event_id,
                "roundNumber": r_acc.number,
                "roundElapsedSec": elapsed_clamped,
                "inBuyPhase": in_buy_phase,
                "inGrid": in_grid,
                "playerId": pid,
                "playerName": pname,
                "teamId": tid,
                "teamName": team_name,
                "side": side if side in ("defender", "attacker") else "defender",
                "agent": agent,
                "ability": ability,
                "slot": str(rec.get("slot") or "UNKNOWN"),
                "category": categorize_ability(ability),
                "quality": quality_raw if quality_raw in ("ok", "gap_exceeded", "missing_after", "missing_before") else "ok",
                "position": sample["position"],
                "view": sample["view"],
                "roundWon": bool(r_acc.winner_team_id and r_acc.winner_team_id == tid),
            }
        )

    hz_class, median_ms = classify_hz_class(ok_intervals if ok_intervals else all_intervals)
    sampling = {
        "hzClass": hz_class,
        "medianIntervalMs": median_ms,
        "okCount": ok_count,
        "gapRepairedCount": gap_repaired_count,
        "extrapolatedCount": extrapolated_count,
        "droppedMissingCount": dropped_missing_count,
    }
    return events_out, sampling


def build_utility_clusters(
    utility_events: list[dict[str, Any]],
    game_rounds: dict[int, _RoundAcc],
    bounds: dict[str, dict[str, float]],
    radius_cm: float = DEFAULT_CLUSTER_RADIUS_CM,
) -> list[dict[str, Any]]:
    """Cluster 3D utility casts by (teamId, side, agent, ability) with win-rate delta."""
    # Compute side baselines per (teamId, side)
    side_totals: dict[tuple[str, str], int] = {}
    side_wins: dict[tuple[str, str], int] = {}
    for r_acc in game_rounds.values():
        for tid, side in r_acc.team_sides.items():
            key = (tid, side)
            side_totals[key] = side_totals.get(key, 0) + 1
            if r_acc.winner_team_id == tid:
                side_wins[key] = side_wins.get(key, 0) + 1

    # Group events deterministically
    grouped: dict[tuple[str, str, str, str], list[dict[str, Any]]] = {}
    ordered_events = sorted(
        utility_events,
        key=lambda e: (e["roundNumber"], e["roundElapsedSec"], e["id"]),
    )
    for ev in ordered_events:
        gkey = (ev["teamId"], ev["side"], ev["agent"], ev["ability"])
        grouped.setdefault(gkey, []).append(ev)

    raw_clusters: list[dict[str, Any]] = []
    for (tid, side, agent, ability), evs in sorted(grouped.items()):
        # Greedy spatial radius clustering in 3D space (650 cm = 6.5 m)
        buckets: list[dict[str, Any]] = []
        for ev in evs:
            px = float(ev["position"]["x"])
            py = float(ev["position"]["y"])
            pz = float(ev["position"]["z"])
            best_idx = -1
            best_dist = radius_cm
            for b_idx, bucket in enumerate(buckets):
                n = bucket["n"]
                cx = bucket["sx"] / n
                cy = bucket["sy"] / n
                cz = bucket["sz"] / n
                dist = math.sqrt((px - cx) ** 2 + (py - cy) ** 2 + (pz - cz) ** 2)
                if dist <= best_dist:
                    best_dist = dist
                    best_idx = b_idx
            if best_idx >= 0:
                b = buckets[best_idx]
                b["n"] += 1
                b["sx"] += px
                b["sy"] += py
                b["sz"] += pz
                b["events"].append(ev)
            else:
                buckets.append({"n": 1, "sx": px, "sy": py, "sz": pz, "events": [ev]})

        recorded_side_total = side_totals.get((tid, side), 0)
        baseline_denom = max(1, recorded_side_total)
        baseline_win_pct = round(100.0 * side_wins.get((tid, side), 0) / baseline_denom, 1)

        for b in buckets:
            cevs: list[dict[str, Any]] = b["events"]
            n = len(cevs)
            cx = round(b["sx"] / n, 1)
            cy = round(b["sy"] / n, 1)
            cz = round(b["sz"] / n, 1)
            vx = sum(float(e["view"]["x"]) for e in cevs)
            vy = sum(float(e["view"]["y"]) for e in cevs)
            vz = sum(float(e["view"]["z"]) for e in cevs)
            vnorm = math.sqrt(vx * vx + vy * vy + vz * vz)
            if vnorm > 1e-9:
                avg_view = {
                    "x": round(vx / vnorm, 3),
                    "y": round(vy / vnorm, 3),
                    "z": round(vz / vnorm, 3),
                }
            else:
                avg_view = {"x": 1.0, "y": 0.0, "z": 0.0}

            rounds_seen: dict[int, bool] = {}
            for e in cevs:
                rounds_seen[e["roundNumber"]] = bool(e["roundWon"])
            unique_rounds = len(rounds_seen)
            side_total = max(1, unique_rounds, recorded_side_total)
            wins_in_rounds = sum(1 for won in rounds_seen.values() if won)
            win_rate_pct = round(100.0 * wins_in_rounds / max(1, unique_rounds), 1)
            freq_pct = round(min(100.0, 100.0 * unique_rounds / side_total), 1)
            avg_elapsed = round(sum(float(e["roundElapsedSec"]) for e in cevs) / n, 1)
            buy_count = sum(1 for e in cevs if e["inBuyPhase"])
            confidence = (
                "high" if unique_rounds >= 5 else ("medium" if unique_rounds >= 3 else "low")
            )

            raw_clusters.append(
                {
                    "teamId": tid,
                    "teamName": cevs[0]["teamName"],
                    "side": side,
                    "agent": agent,
                    "ability": ability,
                    "category": cevs[0]["category"],
                    "zoneLabel": classify_zone_label(cx, cy, bounds, side),
                    "centroid": {"x": cx, "y": cy, "z": cz},
                    "avgView": avg_view,
                    "sampleCount": n,
                    "uniqueRounds": unique_rounds,
                    "sideRoundsTotal": side_total,
                    "frequencyPct": freq_pct,
                    "avgElapsedSec": avg_elapsed,
                    "roundWinRatePct": win_rate_pct,
                    "teamSideBaselineWinPct": baseline_win_pct,
                    "winRateDeltaPct": round(win_rate_pct - baseline_win_pct, 1),
                    "buyPhaseCount": buy_count,
                    "confidence": confidence,
                }
            )

    # Filter out single-cast noise when recurring clusters exist
    recurring = [c for c in raw_clusters if c["sampleCount"] >= 2]
    selected = recurring if recurring else raw_clusters
    selected.sort(
        key=lambda c: (
            -c["uniqueRounds"],
            -c["frequencyPct"],
            -c["sampleCount"],
            -c["winRateDeltaPct"],
            c["teamId"],
            c["side"],
            c["agent"],
            c["ability"],
            c["centroid"]["x"],
            c["centroid"]["y"],
            c["centroid"]["z"],
        )
    )
    clusters_out: list[dict[str, Any]] = []
    for idx, c in enumerate(selected, start=1):
        clusters_out.append({"clusterId": f"c-{idx}", **c})
    return clusters_out


def build_sniper_analytics(
    game_acc: _GameAcc,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Build Operator/Outlaw/Odin player tendency profiles and sightline duels."""
    total_rounds = max(1, len(game_acc.rounds))

    # Finalize sniper duels with elapsed time, phase, distance, and round outcome
    duels_out: list[dict[str, Any]] = []
    duels_by_player: dict[str, list[dict[str, Any]]] = {}

    for idx, raw in enumerate(game_acc.raw_sniper_duels, start=1):
        rnum = raw["roundNumber"]
        r_acc = game_acc.rounds.get(rnum)
        ts = raw.get("occurredAt")
        ref_ts = (
            r_acc.freeze_end_at
            if (r_acc and r_acc.freeze_end_at is not None)
            else (r_acc.started_at if r_acc else None)
        )
        raw_elapsed = (ts - ref_ts) if (ts is not None and ref_ts is not None) else 0.0
        elapsed = round(max(-45.0, min(160.0, raw_elapsed)), 1)

        if (r_acc and r_acc.bomb_planted_at is not None and ts is not None and ts >= r_acc.bomb_planted_at) or elapsed > 60.0:
            phase = "post_plant"
        elif elapsed <= 25.0:
            phase = "early_peek"
        else:
            phase = "mid_hold"

        kpos = raw["killerPos"]
        vpos = raw["victimPos"]
        dist_m = round(math.hypot(kpos["x"] - vpos["x"], kpos["y"] - vpos["y"]) / 100.0, 1)
        ktid = raw["killerTeamId"]
        round_won = bool(r_acc and r_acc.winner_team_id == ktid)

        duel = {
            "id": f"d-{idx}",
            "roundNumber": rnum,
            "roundElapsedSec": elapsed,
            "phase": phase,
            "weapon": raw["weapon"],
            "killerId": raw["killerId"],
            "killerName": raw["killerName"],
            "killerTeamId": ktid,
            "killerTeamName": game_acc.teams.get(ktid, ktid),
            "killerSide": raw["killerSide"],
            "victimName": raw["victimName"],
            "firstKill": bool(raw["firstKill"]),
            "distanceMeters": dist_m,
            "killerPos": kpos,
            "victimPos": vpos,
            "killerLoadoutValue": int(raw["killerLoadoutValue"]),
            "roundWon": round_won,
        }
        duels_out.append(duel)
        duels_by_player.setdefault(raw["killerId"], []).append(duel)

    # Collect per-player sniper holds across all rounds
    holds_by_player: dict[str, list[tuple[int, dict[str, Any]]]] = {}
    for rnum in sorted(game_acc.rounds):
        r_acc = game_acc.rounds[rnum]
        for pid, hold in r_acc.sniper_holders.items():
            holds_by_player.setdefault(pid, []).append((rnum, hold))

    all_sniper_pids = sorted(set(holds_by_player.keys()) | set(duels_by_player.keys()))
    profiles_out: list[dict[str, Any]] = []

    for pid in all_sniper_pids:
        holds = holds_by_player.get(pid, [])
        duels = duels_by_player.get(pid, [])
        pmeta = game_acc.players.get(pid, {})
        tid = (
            holds[0][1]["teamId"]
            if holds
            else (duels[0]["killerTeamId"] if duels else pmeta.get("teamId", ""))
        )
        pname = pmeta.get("name") or (duels[0]["killerName"] if duels else pid)
        agent = pmeta.get("agent") or "unknown"

        weapons_seen: set[str] = set()
        for _rnum, hold in holds:
            weapons_seen.update(hold["weapons"])
        for d in duels:
            weapons_seen.add(d["weapon"])
        weapons_used = [w for w in SNIPER_WEAPONS_ORDER if w in weapons_seen]

        # Union freezetime holds, mid-round pickups, and sniper kill rounds so
        # mid-round pickup rounds are never dropped from roundsHeld/winRate.
        holds_by_round = {rnum: h for rnum, h in holds}
        duel_side_by_round = {d["roundNumber"]: d["killerSide"] for d in duels}
        effective_rounds = sorted(set(holds_by_round.keys()) | set(duel_side_by_round.keys()))

        # Compute minTeamBank strictly over positive freezetime-held banks first so
        # eco-round pickups or missing 0-bank telemetry never corrupt buy thresholds.
        freeze_holds = [h for _rnum, h in holds if not h.get("fromPickupOnly")]
        freeze_banks = [int(h["teamBank"]) for h in freeze_holds if int(h.get("teamBank") or 0) > 0]
        if freeze_banks:
            min_bank = min(freeze_banks)
        else:
            fallback_banks = [
                int(game_acc.rounds[r].team_banks.get(tid, 0))
                for r in effective_rounds
                if r in game_acc.rounds and int(game_acc.rounds[r].team_banks.get(tid, 0)) > 0
            ]
            if not fallback_banks:
                fallback_banks = [
                    int(h["teamBank"]) for _rnum, h in holds if int(h.get("teamBank") or 0) > 0
                ]
            min_bank = min(fallback_banks) if fallback_banks else 0

        freeze_loadouts = [
            int(h["loadoutValue"]) for h in freeze_holds if int(h.get("loadoutValue") or 0) > 0
        ]
        if freeze_loadouts:
            avg_loadout = int(round(sum(freeze_loadouts) / len(freeze_loadouts)))
        else:
            pos_loadouts = [
                int(h["loadoutValue"]) for _rnum, h in holds if int(h.get("loadoutValue") or 0) > 0
            ]
            if not pos_loadouts:
                pos_loadouts = [
                    int(d["killerLoadoutValue"])
                    for d in duels
                    if int(d.get("killerLoadoutValue") or 0) > 0
                ]
            avg_loadout = (
                int(round(sum(pos_loadouts) / len(pos_loadouts))) if pos_loadouts else 0
            )

        side_list: list[str] = []
        for r in effective_rounds:
            r_side = game_acc.rounds[r].team_sides.get(tid) if r in game_acc.rounds else None
            if r_side in ("defender", "attacker"):
                side_list.append(r_side)
            elif r in holds_by_round and holds_by_round[r].get("side") in ("defender", "attacker"):
                side_list.append(holds_by_round[r]["side"])
            elif r in duel_side_by_round:
                side_list.append(duel_side_by_round[r])

        rounds_held = len(effective_rounds)
        buy_rate_pct = round(100.0 * rounds_held / total_rounds, 1)
        wins_when_holding = sum(
            1
            for r in effective_rounds
            if r in game_acc.rounds and game_acc.rounds[r].winner_team_id == tid
        )
        win_rate_holding = round(100.0 * wins_when_holding / max(1, rounds_held), 1)

        sniper_kills = len(duels)
        opening_picks = sum(1 for d in duels if d["firstKill"])
        early_kills = sum(1 for d in duels if d["phase"] == "early_peek")
        mid_kills = sum(1 for d in duels if d["phase"] == "mid_hold")
        post_kills = sum(1 for d in duels if d["phase"] == "post_plant")
        avg_dist = (
            round(sum(d["distanceMeters"] for d in duels) / sniper_kills, 1)
            if sniper_kills > 0
            else 0.0
        )

        if sniper_kills > 0 and (
            early_kills / sniper_kills >= 0.5
            or (opening_picks >= 2 and early_kills >= mid_kills)
        ):
            playstyle = "Aggressive Early Peeker"
        elif sniper_kills > 0 and (
            (mid_kills + post_kills) / sniper_kills >= 0.65 or avg_dist >= 28.0
        ):
            playstyle = "Pixel-Angle Anchor"
        else:
            playstyle = "Flexible Hybrid"

        def_count = sum(1 for s in side_list if s == "defender")
        atk_count = sum(1 for s in side_list if s == "attacker")
        n_sides = max(1, len(side_list))
        if def_count > atk_count and (atk_count == 0 or def_count / n_sides >= 0.6):
            preferred_side = "defender"
        elif atk_count > def_count and (def_count == 0 or atk_count / n_sides >= 0.6):
            preferred_side = "attacker"
        else:
            preferred_side = "balanced"

        profiles_out.append(
            {
                "playerId": pid,
                "playerName": pname,
                "teamId": tid,
                "teamName": game_acc.teams.get(tid, tid),
                "agent": agent,
                "weaponsUsed": weapons_used,
                "roundsHeld": rounds_held,
                "totalRounds": total_rounds,
                "buyRatePct": buy_rate_pct,
                "minTeamBank": int(min_bank),
                "avgLoadoutValue": avg_loadout,
                "sniperKills": sniper_kills,
                "openingPicks": opening_picks,
                "earlyPeekKills": early_kills,
                "midHoldKills": mid_kills,
                "postPlantKills": post_kills,
                "avgEngagementMeters": avg_dist,
                "roundWinRateWhenHoldingPct": win_rate_holding,
                "playstyleTag": playstyle,
                "preferredSide": preferred_side,
            }
        )

    profiles_out.sort(
        key=lambda p: (p["sniperKills"], p["roundsHeld"], p["openingPicks"]),
        reverse=True,
    )
    return profiles_out, duels_out


def _format_clock(seconds: float) -> str:
    if seconds < 0:
        return "Buy Phase"
    sec_int = int(round(seconds))
    mins, secs = divmod(max(0, sec_int), 60)
    return f"{mins}:{secs:02d}"


def build_anti_strat_cards(
    clusters: list[dict[str, Any]],
    sniper_profiles: list[dict[str, Any]],
    sniper_duels: list[dict[str, Any]],
    game_acc: _GameAcc,
) -> list[dict[str, Any]]:
    """Generate concise, strictly evidence-backed coach counter-strategy cards."""
    cards: list[dict[str, Any]] = []
    total_rounds = max(1, len(game_acc.rounds))
    team_wins: dict[str, int] = {}
    for r_acc in game_acc.rounds.values():
        if r_acc.winner_team_id:
            team_wins[r_acc.winner_team_id] = team_wins.get(r_acc.winner_team_id, 0) + 1

    # 1. Top utility setup cards (up to 3)
    util_candidates = [
        c for c in clusters if c["uniqueRounds"] >= 2 and c["category"] != "other"
    ]
    if not util_candidates:
        util_candidates = [c for c in clusters if c["uniqueRounds"] >= 2]
    util_candidates.sort(
        key=lambda c: (
            1 if c["category"] == "placeable" else 0,
            c["uniqueRounds"],
            c["frequencyPct"],
            c["winRateDeltaPct"],
        ),
        reverse=True,
    )
    util_recs = {
        "placeable": "Pre-clear {zone} utility with explosive/shock utility or drone before hard site entry.",
        "smoke": "Punish {zone} smoke timing with flash-through swing or fake pressure to bait cooldown.",
        "recon": "Break or bait {zone} recon immediately on cast ({clock}) before scaling out of choke.",
        "flash": "Play anti-flash angle or delay contact walk through {zone} across the {clock} flash window.",
        "other": "Contest {zone} cast timing ({clock}) with trade-ready spacing before utility resolves.",
    }
    for c in util_candidates[:3]:
        clock_str = _format_clock(c["avgElapsedSec"])
        prio = (
            "critical"
            if (c["frequencyPct"] >= 50.0 or (c["uniqueRounds"] >= 4 and c["winRateDeltaPct"] >= 10.0))
            else ("high" if c["uniqueRounds"] >= 3 else "medium")
        )
        delta_sign = "+" if c["winRateDeltaPct"] >= 0 else ""
        ability_label = c["ability"].replace("-", " ").title()
        agent_label = c["agent"].title()
        buy_note = f", {c['buyPhaseCount']} buy-phase" if c["buyPhaseCount"] > 0 else ""
        cards.append(
            {
                "type": "utility_setup",
                "priority": prio,
                "teamName": c["teamName"],
                "side": c["side"],
                "headline": f"Disrupt {c['teamName']} {agent_label} {ability_label} ({c['zoneLabel']})",
                "evidence": (
                    f"Repeated in n={c['uniqueRounds']}/{c['sideRoundsTotal']} {c['side']} rounds "
                    f"({c['frequencyPct']:.1f}%, avg {clock_str}{buy_note}); "
                    f"{c['roundWinRatePct']:.1f}% round win rate "
                    f"({delta_sign}{c['winRateDeltaPct']:.1f}% vs {c['teamSideBaselineWinPct']:.1f}% baseline)."
                ),
                "recommendation": util_recs.get(c["category"], util_recs["other"]).format(
                    zone=c["zoneLabel"], clock=clock_str
                ),
                "sampleSize": c["uniqueRounds"],
                "winRateDeltaPct": c["winRateDeltaPct"],
                "focusCoords": dict(c["centroid"]),
            }
        )

    # 2. Top sniper tendency cards (up to 2)
    duels_by_pid: dict[str, list[dict[str, Any]]] = {}
    for d in sniper_duels:
        duels_by_pid.setdefault(d["killerId"], []).append(d)

    for p in sniper_profiles[:2]:
        if p["sniperKills"] == 0 and p["roundsHeld"] < 2:
            continue
        p_duels = duels_by_pid.get(p["playerId"], [])
        if p_duels:
            fx = round(sum(d["killerPos"]["x"] for d in p_duels) / len(p_duels), 1)
            fy = round(sum(d["killerPos"]["y"] for d in p_duels) / len(p_duels), 1)
        else:
            bmin = game_acc.bounds["min"]
            bmax = game_acc.bounds["max"]
            fx = round((bmin["x"] + bmax["x"]) / 2.0, 1)
            fy = round((bmin["y"] + bmax["y"]) / 2.0, 1)

        primary_weapon = p["weaponsUsed"][0].title() if p["weaponsUsed"] else "Operator"
        team_base_wr = round(100.0 * team_wins.get(p["teamId"], 0) / total_rounds, 1)
        wr_delta = round(p["roundWinRateWhenHoldingPct"] - team_base_wr, 1)
        if p["sniperKills"] >= 4 or p["openingPicks"] >= 2:
            prio = "critical"
        elif p["roundsHeld"] >= 2 or p["sniperKills"] >= 2:
            prio = "high"
        else:
            prio = "medium"
        side_label = p["preferredSide"] if p["preferredSide"] != "balanced" else "defender"
        pick_word = "opening pick" if p["openingPicks"] == 1 else "opening picks"
        round_word = "round" if p["roundsHeld"] == 1 else "rounds"

        if p["playstyleTag"] == "Aggressive Early Peeker":
            headline = f"Counter {p['playerName']}'s Early {primary_weapon} Peek ({side_label.title()}, 0:00–0:25)"
            rec = "Deny early sightline with flash or jump-spot smoke at 0:08–0:18 before committing to site execute."
        elif p["playstyleTag"] == "Pixel-Angle Anchor":
            headline = f"Flush {p['playerName']}'s Deep {primary_weapon} Anchor ({p['avgEngagementMeters']:.1f}m avg)"
            rec = "Force reposition with recon/smoke on deep lane and double-swing rather than dry-peeking long angles."
        else:
            headline = f"Track {p['playerName']}'s Hybrid {primary_weapon} Rotations ({side_label.title()})"
            rec = "Scout primary choke with info utility before mid-round hit to pinpoint sniper rotation."

        cards.append(
            {
                "type": "operator_tendency",
                "priority": prio,
                "teamName": p["teamName"],
                "side": side_label,
                "headline": headline,
                "evidence": (
                    f"{p['earlyPeekKills']}/{p['sniperKills']} sniper kills before 0:25 "
                    f"({p['openingPicks']} {pick_word}, avg {p['avgEngagementMeters']:.1f}m); "
                    f"{p['roundWinRateWhenHoldingPct']:.1f}% round win rate across n={p['roundsHeld']} {round_word} held."
                ),
                "recommendation": rec,
                "sampleSize": p["roundsHeld"],
                "winRateDeltaPct": wr_delta,
                "focusCoords": {"x": fx, "y": fy, "z": 0.0},
            }
        )

    # 3. Economy trigger card (top sniper buyer with minTeamBank > 0)
    econ_candidates = [p for p in sniper_profiles if p["roundsHeld"] >= 2 and p["minTeamBank"] > 0]
    if econ_candidates:
        top = econ_candidates[0]
        p_duels = duels_by_pid.get(top["playerId"], [])
        if p_duels:
            fx, fy = p_duels[0]["killerPos"]["x"], p_duels[0]["killerPos"]["y"]
        else:
            fx = round((game_acc.bounds["min"]["x"] + game_acc.bounds["max"]["x"]) / 2.0, 1)
            fy = round((game_acc.bounds["min"]["y"] + game_acc.bounds["max"]["y"]) / 2.0, 1)
        team_base_wr = round(100.0 * team_wins.get(top["teamId"], 0) / total_rounds, 1)
        wr_delta = round(top["roundWinRateWhenHoldingPct"] - team_base_wr, 1)
        side_label = top["preferredSide"] if top["preferredSide"] != "balanced" else "defender"
        weapons_str = "/".join(w.title() for w in top["weaponsUsed"])
        cards.append(
            {
                "type": "economy_trigger",
                "priority": "high" if top["buyRatePct"] >= 25.0 else "medium",
                "teamName": top["teamName"],
                "side": side_label,
                "headline": f"Track {top['teamName']} {weapons_str} Buy Trigger (>= {top['minTeamBank']:,} Bank)",
                "evidence": (
                    f"{top['playerName']} holds {weapons_str} in {top['buyRatePct']:.1f}% of rounds "
                    f"(n={top['roundsHeld']}/{top['totalRounds']}, avg loadout {top['avgLoadoutValue']:,}) "
                    f"once team bank reaches {top['minTeamBank']:,}."
                ),
                "recommendation": (
                    f"Flag sniper alert whenever {top['teamName']} team bank exceeds {top['minTeamBank']:,} "
                    f"and reserve smoke/flash utility for early lane denial."
                ),
                "sampleSize": top["roundsHeld"],
                "winRateDeltaPct": wr_delta,
                "focusCoords": {"x": fx, "y": fy, "z": 0.0},
            }
        )

    prio_rank = {"critical": 3, "high": 2, "medium": 1}
    cards.sort(
        key=lambda c: (prio_rank.get(c["priority"], 0), c["sampleSize"], abs(c["winRateDeltaPct"])),
        reverse=True,
    )
    return [{"id": f"as-{idx}", **c} for idx, c in enumerate(cards, start=1)]


def analyze_series(
    data_dir: Path,
    series_id: str,
    selected_map: str | None = None,
) -> dict[str, Any]:
    """Stream GRID feed + ability supplement for a VALORANT series and build MatchAnalysis."""
    feed_path = data_dir / "val" / f"events_{series_id}_grid.jsonl.zst"
    if not feed_path.is_file():
        raise FileNotFoundError(f"GRID feed not found locally for series {series_id}: {feed_path.name}")

    supp_path = data_dir / "val-ability-supplements" / f"{series_id}.jsonl.zst"
    if not supp_path.is_file():
        supp_path = None

    # Lookup event title from val/series.csv if available
    event_title = f"VALORANT Series {series_id}"
    series_csv = data_dir / "val" / "series.csv"
    if series_csv.is_file():
        with open(series_csv, "r", encoding="utf-8", newline="") as handle:
            for row in csv.DictReader(handle):
                if (row.get("series_id") or "").strip() == series_id:
                    event_title = (row.get("event") or event_title).strip()
                    break

    session = _parse_grid_feed(feed_path)
    valid_games = list(session.games.values())
    if not valid_games:
        raise ValueError(f"Series {series_id} contains no valid completed/active games.")

    def _game_scores_by_name(g: _GameAcc) -> dict[str, int]:
        out: dict[str, int] = {}
        for tid, tname in g.teams.items():
            if tid in g.scores:
                out[tname] = g.scores[tid]
            else:
                out[tname] = sum(1 for r in g.rounds.values() if r.winner_team_id == tid)
        return out

    available_maps = [
        {
            "gameId": g.game_id,
            "map": g.map_name,
            "rounds": len(g.rounds),
            "scores": _game_scores_by_name(g),
        }
        for g in valid_games
    ]

    selected_game = valid_games[0]
    if selected_map:
        needle = selected_map.strip().lower()
        matched_game = None
        for g in valid_games:
            if g.map_name.lower() == needle or g.game_id.lower() == needle:
                matched_game = g
                break
        if matched_game is None:
            avail = ", ".join(g.map_name for g in valid_games)
            raise LookupError(
                f"Map '{selected_map}' not found in series {series_id}. Available maps: {avail}"
            )
        selected_game = matched_game

    utility_events, sampling = _join_supplement_events(selected_game, supp_path)
    utility_clusters = build_utility_clusters(
        utility_events, selected_game.rounds, selected_game.bounds
    )
    sniper_profiles, sniper_duels = build_sniper_analytics(selected_game)
    anti_strat_cards = build_anti_strat_cards(
        utility_clusters, sniper_profiles, sniper_duels, selected_game
    )

    teams_list = [
        {"id": tid, "name": tname}
        for tid, tname in (selected_game.teams or session.series_teams).items()
    ]
    selected_scores = _game_scores_by_name(selected_game)

    return {
        "mode": "grid_live",
        "seriesId": series_id,
        "event": event_title,
        "teams": teams_list,
        "availableMaps": available_maps,
        "selectedGame": {
            "gameId": selected_game.game_id,
            "map": selected_game.map_name,
            "rounds": len(selected_game.rounds),
            "scores": selected_scores,
            "bounds": selected_game.bounds,
            "sampling": sampling,
        },
        "utilityEvents": utility_events,
        "utilityClusters": utility_clusters,
        "sniperProfiles": sniper_profiles,
        "sniperDuels": sniper_duels,
        "antiStratCards": anti_strat_cards,
    }
