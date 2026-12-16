"""Comprehensive unittest suite for ValkyrieGrid 3D streaming analytics & HTTP server."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
import math
from pathlib import Path
import random
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from backend.grid_loader import (
    _GameAcc,
    _RoundAcc,
    _match_round_by_timestamp,
    analyze_series,
    build_anti_strat_cards,
    build_sniper_analytics,
    build_utility_clusters,
    categorize_ability,
    classify_hz_class,
    extract_spatial_sample,
    is_zstd_available,
    load_series_index,
    resolve_data_dir,
)
from backend.server import (
    BoundedAnalysisCache,
    create_server,
    validate_map_name,
    validate_series_id,
)
from backend.synthetic_fixture import (
    get_synthetic_match_analysis,
    get_synthetic_series_index,
)


def _write_jsonl_zst(path: Path, records: list[dict]) -> None:
    """Compress a list of dicts into a standard .jsonl.zst file for testing."""
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = ("\n".join(json.dumps(r) for r in records) + "\n").encode("utf-8")
    try:
        from compression import zstd as _stdlib_zstd  # type: ignore[import-not-found]

        path.write_bytes(_stdlib_zstd.compress(payload))
    except ImportError:
        import zstandard as _pkg_zstd  # type: ignore[import-not-found]

        compressor = _pkg_zstd.ZstdCompressor()
        path.write_bytes(compressor.compress(payload))


def _make_round_events(
    game_id: str,
    map_name: str,
    round_num: int,
    start_iso: str,
    freeze_end_iso: str,
    end_iso: str,
    t1_side: str,
    t2_side: str,
    winner_tid: str,
    t1_score: int,
    t2_score: int,
    t1_p1_items: list[dict] | dict,
    t1_p1_money: int = 2000,
    t1_p1_loadout: int = 6800,
    t1_p2_money: int = 4000,
    t1_p2_loadout: int = 4000,
    extra_events: list[tuple[str, dict]] | None = None,
    valid: bool = True,
) -> list[dict]:
    """Helper to construct realistic GRID envelopes for a single VALORANT round."""
    p1_inv = t1_p1_items if isinstance(t1_p1_items, dict) else t1_p1_items
    full_game = {
        "id": game_id,
        "sequenceNumber": 1,
        "map": {
            "name": map_name,
            "bounds": {"min": {"x": -6000.0, "y": -6000.0}, "max": {"x": 6000.0, "y": 6000.0}},
        },
        "teams": [
            {
                "id": "t1",
                "name": "Alpha Squad",
                "side": t1_side,
                "score": t1_score,
                "money": t1_p1_money + t1_p2_money,
                "loadoutValue": t1_p1_loadout + t1_p2_loadout,
                "players": [
                    {
                        "id": "p1",
                        "name": "Ace",
                        "character": {"id": "jett", "name": "jett"},
                        "money": t1_p1_money,
                        "loadoutValue": t1_p1_loadout,
                        "inventory": p1_inv,
                    },
                    {
                        "id": "p2",
                        "name": "Anchor",
                        "character": {"id": "vyse", "name": "vyse"},
                        "money": t1_p2_money,
                        "loadoutValue": t1_p2_loadout,
                        "inventory": {"items": [{"id": "vandal"}]},
                    },
                ],
            },
            {
                "id": "t2",
                "name": "Beta Squad",
                "side": t2_side,
                "score": t2_score,
                "money": 3000,
                "loadoutValue": 8000,
                "players": [
                    {
                        "id": "p3",
                        "name": "Scout",
                        "character": {"id": "sova", "name": "sova"},
                        "money": 3000,
                        "loadoutValue": 4000,
                        "inventory": {"items": [{"id": "phantom"}]},
                    }
                ],
            },
        ],
        "segments": [
            {
                "id": f"round-{round_num}",
                "type": "round",
                "sequenceNumber": round_num,
                "teams": [
                    {"id": "t1", "side": t1_side, "won": False},
                    {"id": "t2", "side": t2_side, "won": False},
                ],
            }
        ],
    }

    envelopes: list[dict] = [
        {
            "occurredAt": start_iso,
            "events": [
                {
                    "id": f"{game_id}-r{round_num}-start",
                    "type": "game-started-round",
                    "actor": {"type": "game", "id": game_id},
                    "target": {
                        "type": "round",
                        "id": f"round-{round_num}",
                        "state": {"sequenceNumber": round_num},
                    },
                    "includesFullState": True,
                    "seriesStateDelta": {"games": [{"id": game_id}]},
                    "seriesState": {
                        "valid": valid,
                        "teams": [
                            {"id": "t1", "name": "Alpha Squad"},
                            {"id": "t2", "name": "Beta Squad"},
                        ],
                        "games": [full_game],
                    },
                }
            ],
        },
        {
            "occurredAt": freeze_end_iso,
            "events": [
                {
                    "id": f"{game_id}-r{round_num}-freeze-end",
                    "type": "round-ended-freezetime",
                    "actor": {
                        "type": "round",
                        "id": f"round-{round_num}",
                        "state": {"sequenceNumber": round_num},
                    },
                    "target": {"type": "freezetime", "id": "freezetime-1"},
                    "includesFullState": True,
                    "seriesStateDelta": {"games": [{"id": game_id}]},
                    "seriesState": {"valid": valid, "games": [full_game]},
                }
            ],
        },
    ]

    for extra_iso, ev in extra_events or []:
        envelopes.append({"occurredAt": extra_iso, "events": [ev]})

    envelopes.append(
        {
            "occurredAt": end_iso,
            "events": [
                {
                    "id": f"{game_id}-r{round_num}-won",
                    "type": "team-won-round",
                    "actor": {
                        "type": "team",
                        "id": winner_tid,
                        "state": {
                            "game": {
                                "score": t1_score if winner_tid == "t1" else t2_score,
                            }
                        },
                    },
                    "target": {
                        "type": "round",
                        "id": f"round-{round_num}",
                        "state": {"sequenceNumber": round_num},
                    },
                    "includesFullState": False,
                    "seriesStateDelta": {"games": [{"id": game_id}]},
                    "seriesState": {"games": [{"id": game_id}]},
                },
                {
                    "id": f"{game_id}-r{round_num}-end",
                    "type": "game-ended-round",
                    "actor": {"type": "game", "id": game_id},
                    "target": {
                        "type": "round",
                        "id": f"round-{round_num}",
                        "state": {"sequenceNumber": round_num},
                    },
                    "includesFullState": True,
                    "seriesStateDelta": {"games": [{"id": game_id}]},
                    "seriesState": {
                        "valid": valid,
                        "games": [
                            {
                                **full_game,
                                "segments": [
                                    {
                                        "id": f"round-{round_num}",
                                        "type": "round",
                                        "sequenceNumber": round_num,
                                        "teams": [
                                            {"id": "t1", "side": t1_side, "won": winner_tid == "t1"},
                                            {"id": "t2", "side": t2_side, "won": winner_tid == "t2"},
                                        ],
                                    }
                                ],
                            }
                        ],
                    },
                },
            ],
        }
    )
    return envelopes


class SyntheticFixtureTests(unittest.TestCase):
    def test_synthetic_fixture_schema_completeness(self) -> None:
        data = get_synthetic_match_analysis()
        self.assertEqual(data["mode"], "synthetic_demo")
        self.assertEqual(data["seriesId"], "synthetic-demo")
        self.assertEqual([t["name"] for t in data["teams"]], ["Apex Protocol", "Zenith Five"])
        self.assertEqual(data["selectedGame"]["map"], "Aegis Point")
        self.assertEqual(len(data["utilityEvents"]), 24)
        self.assertEqual(len(data["utilityClusters"]), 6)
        self.assertEqual(len(data["sniperProfiles"]), 2)
        self.assertEqual(len(data["sniperDuels"]), 7)
        self.assertEqual(len(data["antiStratCards"]), 4)

        # Ensure deep copy isolation
        data["teams"][0]["name"] = "Mutated"
        fresh = get_synthetic_match_analysis()
        self.assertEqual(fresh["teams"][0]["name"], "Apex Protocol")

        # Verify zero GRID team names leaked into synthetic fixture
        serialized = json.dumps(fresh).lower()
        for forbidden in ("cloud9", "sentinels", "himmers", "abyss"):
            self.assertNotIn(forbidden, serialized)

        # Verify Stryker agent consistency across utilityEvents and sniperProfiles
        stryker_profile = next(p for p in fresh["sniperProfiles"] if p["playerId"] == "syn-p-3")
        stryker_events = [u for u in fresh["utilityEvents"] if u["playerId"] == "syn-p-3"]
        self.assertTrue(stryker_events)
        for ev in stryker_events:
            self.assertEqual(ev["agent"], stryker_profile["agent"])

        # Verify series index helper
        idx = get_synthetic_series_index()
        self.assertEqual(len(idx), 1)
        self.assertEqual(idx[0]["seriesId"], "synthetic-demo")
        self.assertTrue(idx[0]["isLocal"])

    def test_ability_categorization(self) -> None:
        self.assertEqual(categorize_ability("trapwire"), "placeable")
        self.assertEqual(categorize_ability("arc-rose"), "placeable")
        self.assertEqual(categorize_ability("razorvine"), "placeable")
        self.assertEqual(categorize_ability("dark-cover"), "smoke")
        self.assertEqual(categorize_ability("toxic-screen"), "smoke")
        self.assertEqual(categorize_ability("ruse"), "smoke")
        self.assertEqual(categorize_ability("recon-bolt"), "recon")
        self.assertEqual(categorize_ability("haunt"), "recon")
        self.assertEqual(categorize_ability("blindside"), "flash")
        self.assertEqual(categorize_ability("paranoia"), "flash")
        self.assertEqual(categorize_ability("tailwind"), "other")
        self.assertEqual(categorize_ability(None), "other")


class SpatialQualityAndRateTests(unittest.TestCase):
    def test_gap_exceeded_uses_closest_frame_never_interpolated(self) -> None:
        # Case A: frame_before is closer (-45ms vs +1850ms)
        rec_a = {
            "quality": "gap_exceeded",
            "frame_before": {
                "offset_ms": -45,
                "position": {"x": 100.0, "y": 200.0, "z": 300.0},
                "view": {"x": 1.0, "y": 0.0, "z": 0.0},
            },
            "frame_after": {
                "offset_ms": 1850,
                "position": {"x": -4000.0, "y": -4000.0, "z": 900.0},
                "view": {"x": 0.0, "y": 1.0, "z": 0.0},
            },
            "interpolated": {
                "position": {"x": 999999.0, "y": 999999.0, "z": 999999.0},
                "view": {"x": 0.0, "y": 0.0, "z": 1.0},
            },
        }
        sample_a, bucket_a = extract_spatial_sample(rec_a)
        self.assertEqual(bucket_a, "gap_repaired")
        assert sample_a is not None
        self.assertEqual(sample_a["position"], {"x": 100.0, "y": 200.0, "z": 300.0})
        self.assertAlmostEqual(sample_a["view"]["x"], 1.0, places=3)

        # Case B: frame_after is closer (+60ms vs -2100ms)
        rec_b = {
            "quality": "gap_exceeded",
            "frame_before": {
                "offset_ms": -2100,
                "position": {"x": -5000.0, "y": -5000.0, "z": 900.0},
                "view": {"x": 1.0, "y": 0.0, "z": 0.0},
            },
            "frame_after": {
                "offset_ms": 60,
                "position": {"x": 555.0, "y": -444.0, "z": 111.0},
                "view": {"x": 0.0, "y": -2.0, "z": 0.0},
            },
            "interpolated": {
                "position": {"x": 888888.0, "y": 888888.0, "z": 888888.0},
                "view": {"x": 0.0, "y": 0.0, "z": 1.0},
            },
        }
        sample_b, bucket_b = extract_spatial_sample(rec_b)
        self.assertEqual(bucket_b, "gap_repaired")
        assert sample_b is not None
        self.assertEqual(sample_b["position"], {"x": 555.0, "y": -444.0, "z": 111.0})
        self.assertAlmostEqual(sample_b["view"]["y"], -1.0, places=3)

    def test_missing_both_dropped_and_extrapolated_handled(self) -> None:
        sample_drop, bucket_drop = extract_spatial_sample(
            {"quality": "missing_both", "frame_before": None, "frame_after": None, "interpolated": None}
        )
        self.assertIsNone(sample_drop)
        self.assertEqual(bucket_drop, "dropped")

        sample_ext, bucket_ext = extract_spatial_sample(
            {
                "quality": "missing_after",
                "frame_before": {
                    "offset_ms": -90,
                    "position": {"x": 10.0, "y": 20.0, "z": 30.0},
                    "view": {"x": 3.0, "y": 4.0, "z": 0.0},
                },
                "frame_after": None,
                "interpolated": {
                    "position": {"x": 15.0, "y": 25.0, "z": 30.0},
                    "view": {"x": 0.6, "y": 0.8, "z": 0.0},
                },
            }
        )
        self.assertEqual(bucket_ext, "extrapolated")
        assert sample_ext is not None
        self.assertEqual(sample_ext["position"], {"x": 15.0, "y": 25.0, "z": 30.0})

    def test_hz_classification_5hz_vs_1hz(self) -> None:
        self.assertEqual(classify_hz_class([198, 200, 202, 204]), ("5Hz", 201))
        self.assertEqual(classify_hz_class([450, 450]), ("5Hz", 450))
        self.assertEqual(classify_hz_class([451, 460]), ("1Hz", 456))
        self.assertEqual(classify_hz_class([995, 1002, 1005]), ("1Hz", 1002))

    def test_gap_exceeded_offset_none_and_null_closer_frame_fallback(self) -> None:
        # Closer frame has null x coordinate -> MUST fall back cleanly to valid farther frame
        rec_null_closer = {
            "quality": "gap_exceeded",
            "frame_before": {
                "offset_ms": -20,
                "position": {"x": None, "y": 50.0, "z": 100.0},
                "view": {"x": 1.0, "y": 0.0, "z": 0.0},
            },
            "frame_after": {
                "offset_ms": None,
                "position": {"x": 420.0, "y": -310.0, "z": 500.0},
                "view": {"x": float("nan"), "y": float("inf"), "z": 0.0},
            },
            "interpolated": {
                "position": {"x": 999999.0, "y": 999999.0, "z": 999999.0},
                "view": {"x": 0.0, "y": 1.0, "z": 0.0},
            },
        }
        sample, bucket = extract_spatial_sample(rec_null_closer)
        self.assertEqual(bucket, "gap_repaired")
        assert sample is not None
        self.assertEqual(sample["position"], {"x": 420.0, "y": -310.0, "z": 500.0})
        self.assertEqual(sample["view"], {"x": 1.0, "y": 0.0, "z": 0.0})

        # Non-finite coordinates in both frames -> dropped cleanly (no crash)
        rec_nan = {
            "quality": "gap_exceeded",
            "frame_before": {
                "offset_ms": None,
                "position": {"x": float("nan"), "y": 10.0, "z": 0.0},
            },
            "frame_after": {
                "offset_ms": float("inf"),
                "position": {"x": 10.0, "y": float("inf"), "z": 0.0},
            },
            "interpolated": None,
        }
        sample_nan, bucket_nan = extract_spatial_sample(rec_nan)
        self.assertIsNone(sample_nan)
        self.assertEqual(bucket_nan, "dropped")


@unittest.skipUnless(is_zstd_available(), "zstd module required")
class StreamingGridAnalyticsTests(unittest.TestCase):
    def test_rollback_series_not_started_game_dropped(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            envelopes = [
                {"occurredAt": "2026-08-01T10:00:00Z", "events": [{"id": "f1", "type": "grid-started-feed"}]},
                {
                    "occurredAt": "2026-08-01T10:00:01Z",
                    "events": [
                        {
                            "id": "g-bad-start",
                            "type": "series-started-game",
                            "target": {"type": "game", "id": "game-abandoned"},
                            "includesFullState": True,
                            "seriesStateDelta": {"games": [{"id": "game-abandoned"}]},
                            "seriesState": {
                                "valid": True,
                                "games": [{"id": "game-abandoned", "map": {"name": "bind"}, "teams": []}],
                            },
                        }
                    ],
                },
                *_make_round_events(
                    game_id="game-abandoned",
                    map_name="bind",
                    round_num=1,
                    start_iso="2026-08-01T10:00:05Z",
                    freeze_end_iso="2026-08-01T10:00:35Z",
                    end_iso="2026-08-01T10:01:00Z",
                    t1_side="defender",
                    t2_side="attacker",
                    winner_tid="t1",
                    t1_score=1,
                    t2_score=0,
                    t1_p1_items={"items": [{"id": "operator"}]},
                ),
                {
                    "occurredAt": "2026-08-01T10:01:10Z",
                    "events": [
                        {
                            "id": "g-bad-rollback",
                            "type": "series-!started-game",
                            "actor": {"type": "series", "id": "1001"},
                            "target": {"type": "game", "id": "game-abandoned"},
                            "includesFullState": False,
                            "seriesStateDelta": {"games": [{"id": "game-abandoned"}]},
                        }
                    ],
                },
                {
                    "occurredAt": "2026-08-01T10:02:00Z",
                    "events": [
                        {
                            "id": "g-good-start",
                            "type": "series-started-game",
                            "target": {"type": "game", "id": "game-real"},
                            "includesFullState": True,
                            "seriesStateDelta": {"games": [{"id": "game-real"}]},
                            "seriesState": {
                                "valid": True,
                                "games": [{"id": "game-real", "map": {"name": "haven"}, "teams": []}],
                            },
                        }
                    ],
                },
                *_make_round_events(
                    game_id="game-real",
                    map_name="haven",
                    round_num=1,
                    start_iso="2026-08-01T10:02:05Z",
                    freeze_end_iso="2026-08-01T10:02:35Z",
                    end_iso="2026-08-01T10:03:00Z",
                    t1_side="attacker",
                    t2_side="defender",
                    winner_tid="t2",
                    t1_score=0,
                    t2_score=1,
                    t1_p1_items={"items": [{"id": "vandal"}]},
                ),
            ]
            _write_jsonl_zst(data_dir / "val" / "events_1001_grid.jsonl.zst", envelopes)
            res = analyze_series(data_dir, "1001")
            self.assertEqual(len(res["availableMaps"]), 1)
            self.assertEqual(res["selectedGame"]["gameId"], "game-real")
            self.assertEqual(res["selectedGame"]["map"], "haven")
            self.assertEqual(res["sniperProfiles"], [])  # abandoned Operator round dropped!

    def test_multi_session_feed_prefers_valid_session(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            envelopes = [
                {"occurredAt": "2026-08-01T10:00:00Z", "events": [{"id": "s1", "type": "grid-started-feed"}]},
                *_make_round_events(
                    game_id="game-s1",
                    map_name="ascent",
                    round_num=1,
                    start_iso="2026-08-01T10:00:05Z",
                    freeze_end_iso="2026-08-01T10:00:35Z",
                    end_iso="2026-08-01T10:01:05Z",
                    t1_side="defender",
                    t2_side="attacker",
                    winner_tid="t1",
                    t1_score=1,
                    t2_score=0,
                    t1_p1_items={"items": [{"id": "vandal"}]},
                    valid=True,
                ),
                # Second session is an invalid fragment
                {"occurredAt": "2026-08-02T10:00:00Z", "events": [{"id": "s2", "type": "grid-started-feed"}]},
                *_make_round_events(
                    game_id="game-s2-bad",
                    map_name="split",
                    round_num=1,
                    start_iso="2026-08-02T10:00:05Z",
                    freeze_end_iso="2026-08-02T10:00:35Z",
                    end_iso="2026-08-02T10:01:05Z",
                    t1_side="defender",
                    t2_side="attacker",
                    winner_tid="t2",
                    t1_score=0,
                    t2_score=1,
                    t1_p1_items={"items": [{"id": "vandal"}]},
                    valid=False,
                ),
            ]
            _write_jsonl_zst(data_dir / "val" / "events_1002_grid.jsonl.zst", envelopes)
            res = analyze_series(data_dir, "1002")
            self.assertEqual(res["selectedGame"]["gameId"], "game-s1")
            self.assertEqual(res["selectedGame"]["map"], "ascent")

    def test_in_grid_false_and_1hz_and_sniper_end_to_end(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            # Round 1: t1 (defender) holds Operator (dict inventory) + early opening pick @ +12s (25.0m)
            r1_kill = (
                "2026-08-01T10:00:47Z",
                {
                    "id": "kill-1",
                    "type": "player-killed-player",
                    "actor": {
                        "type": "player",
                        "id": "p1",
                        "stateDelta": {"round": {"weaponKills": {"operator": 1}, "firstKill": True}},
                        "state": {
                            "id": "p1",
                            "name": "Ace",
                            "teamId": "t1",
                            "side": "defender",
                            "game": {"loadoutValue": 7200, "position": {"x": 1000.0, "y": 2000.0}},
                        },
                    },
                    "target": {
                        "type": "player",
                        "id": "p3",
                        "state": {
                            "id": "p3",
                            "name": "Scout",
                            "teamId": "t2",
                            "side": "attacker",
                            "game": {"position": {"x": 1000.0, "y": -500.0}},
                        },
                    },
                    "seriesStateDelta": {"games": [{"id": "g1"}]},
                    "seriesState": {"games": [{"id": "g1", "segments": [{"type": "round", "sequenceNumber": 1}]}]},
                },
            )
            r1_ability = (
                "2026-08-01T10:00:40Z",
                {
                    "id": "ab-grid-1",
                    "type": "player-used-ability",
                    "actor": {
                        "type": "player",
                        "id": "p2",
                        "state": {"id": "p2", "name": "Anchor", "teamId": "t1", "side": "defender"},
                    },
                    "target": {"type": "ability", "id": "arc-rose"},
                    "seriesStateDelta": {"games": [{"id": "g1"}]},
                    "seriesState": {"games": [{"id": "g1", "segments": [{"type": "round", "sequenceNumber": 1}]}]},
                },
            )
            # Round 2: t1 holds Outlaw (list inventory!) + bomb plant @ +30s + post-plant kill @ +35s (15.0m)
            r2_plant = (
                "2026-08-01T10:02:05Z",
                {
                    "id": "plant-2",
                    "type": "player-completed-plantBomb",
                    "actor": {"type": "player", "id": "p3"},
                    "target": {"type": "plantBomb", "id": "plantBomb"},
                    "seriesStateDelta": {"games": [{"id": "g1"}]},
                    "seriesState": {"games": [{"id": "g1", "segments": [{"type": "round", "sequenceNumber": 2}]}]},
                },
            )
            r2_kill = (
                "2026-08-01T10:02:10Z",
                {
                    "id": "kill-2",
                    "type": "player-killed-player",
                    "actor": {
                        "type": "player",
                        "id": "p1",
                        "stateDelta": {"round": {"weaponKills": {"outlaw": 1}, "firstKill": False}},
                        "state": {
                            "id": "p1",
                            "name": "Ace",
                            "teamId": "t1",
                            "side": "defender",
                            "game": {"loadoutValue": 5200, "position": {"x": 0.0, "y": 0.0}},
                        },
                    },
                    "target": {
                        "type": "player",
                        "id": "p3",
                        "state": {
                            "id": "p3",
                            "name": "Scout",
                            "teamId": "t2",
                            "side": "attacker",
                            "game": {"position": {"x": 900.0, "y": 1200.0}},
                        },
                    },
                    "seriesStateDelta": {"games": [{"id": "g1"}]},
                    "seriesState": {"games": [{"id": "g1", "segments": [{"type": "round", "sequenceNumber": 2}]}]},
                },
            )

            envelopes = [
                *_make_round_events(
                    game_id="g1",
                    map_name="lotus",
                    round_num=1,
                    start_iso="2026-08-01T10:00:05Z",
                    freeze_end_iso="2026-08-01T10:00:35Z",
                    end_iso="2026-08-01T10:01:04Z",
                    t1_side="defender",
                    t2_side="attacker",
                    winner_tid="t1",
                    t1_score=1,
                    t2_score=0,
                    t1_p1_items={"items": [{"id": "operator"}]},
                    t1_p1_money=2000,
                    t1_p1_loadout=7200,
                    t1_p2_money=4000,
                    t1_p2_loadout=4000,
                    extra_events=[r1_ability, r1_kill],
                ),
                *_make_round_events(
                    game_id="g1",
                    map_name="lotus",
                    round_num=2,
                    start_iso="2026-08-01T10:01:05Z",
                    freeze_end_iso="2026-08-01T10:01:35Z",
                    end_iso="2026-08-01T10:02:20Z",
                    t1_side="defender",
                    t2_side="attacker",
                    winner_tid="t1",
                    t1_score=2,
                    t2_score=0,
                    # Test list-format inventory compatibility
                    t1_p1_items=[{"id": "outlaw"}],
                    t1_p1_money=1000,
                    t1_p1_loadout=5200,
                    t1_p2_money=3000,
                    t1_p2_loadout=3800,
                    extra_events=[r2_plant, r2_kill],
                ),
            ]
            # Supplement with 1Hz intervals (1000ms), 1 in_grid=True, 1 in_grid=False right at R2 buy phase, 1 gap_exceeded, 1 missing_both
            supplement = [
                {
                    "series_id": "1003",
                    "game_id": "g1",
                    "grid_event_id": "ab-grid-1",
                    "in_grid": True,
                    "occurred_at": "2026-08-01T10:00:40Z",
                    "player_id": "p2",
                    "ability": "arc-rose",
                    "slot": "ABILITY_1",
                    "quality": "ok",
                    "frame_before": {"offset_ms": -400, "position": {"x": 3000, "y": 3000, "z": 500}, "view": {"x": -1, "y": 0, "z": 0}},
                    "frame_after": {"offset_ms": 600, "position": {"x": 3020, "y": 3010, "z": 500}, "view": {"x": -1, "y": 0, "z": 0}},
                    "interpolated": {"position": {"x": 3008.0, "y": 3004.0, "z": 500.0}, "view": {"x": -1.0, "y": 0.0, "z": 0.0}},
                },
                {
                    "series_id": "1003",
                    "game_id": "g1",
                    "grid_event_id": None,
                    "in_grid": False,
                    # 0.5s after R2 start -> must belong to R2 buy phase (-29.5s), NOT R1!
                    "occurred_at": "2026-08-01T10:01:05.500Z",
                    "player_id": "p2",
                    "ability": "arc-rose",
                    "slot": "ABILITY_1",
                    "quality": "gap_exceeded",
                    "frame_before": {"offset_ms": -50, "position": {"x": 3100, "y": 3100, "z": 500}, "view": {"x": -1, "y": 0, "z": 0}},
                    "frame_after": {"offset_ms": 1800, "position": {"x": -5000, "y": -5000, "z": 500}, "view": {"x": 1, "y": 0, "z": 0}},
                    "interpolated": {"position": {"x": 999999, "y": 999999, "z": 999999}, "view": {"x": 0, "y": 1, "z": 0}},
                },
                {
                    "series_id": "1003",
                    "game_id": "g1",
                    "grid_event_id": None,
                    "in_grid": False,
                    "occurred_at": "2026-08-01T10:01:20Z",
                    "player_id": "p2",
                    "ability": "arc-rose",
                    "slot": "ABILITY_1",
                    "quality": "missing_both",
                    "frame_before": None,
                    "frame_after": None,
                    "interpolated": None,
                },
            ]
            _write_jsonl_zst(data_dir / "val" / "events_1003_grid.jsonl.zst", envelopes)
            _write_jsonl_zst(data_dir / "val-ability-supplements" / "1003.jsonl.zst", supplement)

            res = analyze_series(data_dir, "1003")
            sampling = res["selectedGame"]["sampling"]
            self.assertEqual(sampling["hzClass"], "1Hz")
            self.assertEqual(sampling["medianIntervalMs"], 1000)
            self.assertEqual(sampling["okCount"], 1)
            self.assertEqual(sampling["gapRepairedCount"], 1)
            self.assertEqual(sampling["droppedMissingCount"], 1)

            # Verify in_grid=False buy-phase attribution and gap_exceeded closest-frame repair
            self.assertEqual(len(res["utilityEvents"]), 2)
            buy_ev = next(e for e in res["utilityEvents"] if not e["inGrid"])
            self.assertEqual(buy_ev["roundNumber"], 2)
            self.assertTrue(buy_ev["inBuyPhase"])
            self.assertAlmostEqual(buy_ev["roundElapsedSec"], -29.5, places=1)
            self.assertEqual(buy_ev["position"]["x"], 3100.0)

            # Verify sniper profile & sightline distance math
            self.assertEqual(len(res["sniperProfiles"]), 1)
            prof = res["sniperProfiles"][0]
            self.assertEqual(prof["playerName"], "Ace")
            self.assertEqual(prof["weaponsUsed"], ["operator", "outlaw"])
            self.assertEqual(prof["roundsHeld"], 2)
            self.assertEqual(prof["buyRatePct"], 100.0)
            self.assertEqual(prof["minTeamBank"], 13000)  # R2: 1000+5200+3000+3800
            self.assertEqual(prof["avgLoadoutValue"], 6200)  # avg(7200, 5200)
            self.assertEqual(prof["sniperKills"], 2)
            self.assertEqual(prof["openingPicks"], 1)
            self.assertEqual(prof["earlyPeekKills"], 1)
            self.assertEqual(prof["postPlantKills"], 1)  # bomb planted at +30s, kill at +35s!
            self.assertAlmostEqual(prof["avgEngagementMeters"], 20.0, places=1)  # avg(25.0, 15.0)
            self.assertEqual(prof["playstyleTag"], "Aggressive Early Peeker")
            self.assertEqual(prof["preferredSide"], "defender")

            # Verify anti-strat cards generated with evidence
            card_types = {c["type"] for c in res["antiStratCards"]}
            self.assertIn("utility_setup", card_types)
            self.assertIn("operator_tendency", card_types)
            self.assertIn("economy_trigger", card_types)

    def test_halftime_side_swap_prevents_post_round_leak(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            # R12: t1 is defender, ends 10:12:00Z. Halftime gap of 15s until R13 starts at 10:12:15Z (t1 now attacker!)
            envelopes = [
                *_make_round_events(
                    game_id="g-ht",
                    map_name="abyss",
                    round_num=12,
                    start_iso="2026-08-01T10:10:30Z",
                    freeze_end_iso="2026-08-01T10:11:00Z",
                    end_iso="2026-08-01T10:12:00Z",
                    t1_side="defender",
                    t2_side="attacker",
                    winner_tid="t1",
                    t1_score=7,
                    t2_score=5,
                    t1_p1_items={"items": [{"id": "vandal"}]},
                ),
                *_make_round_events(
                    game_id="g-ht",
                    map_name="abyss",
                    round_num=13,
                    start_iso="2026-08-01T10:12:15Z",
                    freeze_end_iso="2026-08-01T10:12:45Z",
                    end_iso="2026-08-01T10:13:45Z",
                    t1_side="attacker",
                    t2_side="defender",
                    winner_tid="t2",
                    t1_score=7,
                    t2_score=6,
                    t1_p1_items={"items": [{"id": "classic"}]},
                ),
            ]
            # Supplement casts during halftime transition:
            # 1) 10:12:01Z (ended_at + 1.0s): stays on R12 (defender)
            # 2) 10:12:05Z (dead halftime inter-round gap): DROPPED cleanly (never leaks onto R13 attacker!)
            # 3) 10:12:14Z (nxt_start - 1.0s jitter): attaches to R13 (attacker, inBuyPhase=True)
            supplement = [
                {
                    "series_id": "1004",
                    "game_id": "g-ht",
                    "grid_event_id": None,
                    "in_grid": False,
                    "occurred_at": "2026-08-01T10:12:01Z",
                    "player_id": "p2",
                    "ability": "arc-rose",
                    "slot": "ABILITY_1",
                    "quality": "ok",
                    "frame_before": {"offset_ms": -100, "position": {"x": 100, "y": 100, "z": 100}, "view": {"x": 1, "y": 0, "z": 0}},
                    "frame_after": {"offset_ms": 100, "position": {"x": 100, "y": 100, "z": 100}, "view": {"x": 1, "y": 0, "z": 0}},
                    "interpolated": {"position": {"x": 100.0, "y": 100.0, "z": 100.0}, "view": {"x": 1.0, "y": 0.0, "z": 0.0}},
                },
                {
                    "series_id": "1004",
                    "game_id": "g-ht",
                    "grid_event_id": None,
                    "in_grid": False,
                    "occurred_at": "2026-08-01T10:12:05Z",
                    "player_id": "p2",
                    "ability": "arc-rose",
                    "slot": "ABILITY_1",
                    "quality": "ok",
                    "frame_before": {"offset_ms": -100, "position": {"x": 200, "y": 200, "z": 100}, "view": {"x": 1, "y": 0, "z": 0}},
                    "frame_after": {"offset_ms": 100, "position": {"x": 200, "y": 200, "z": 100}, "view": {"x": 1, "y": 0, "z": 0}},
                    "interpolated": {"position": {"x": 200.0, "y": 200.0, "z": 100.0}, "view": {"x": 1.0, "y": 0.0, "z": 0.0}},
                },
                {
                    "series_id": "1004",
                    "game_id": "g-ht",
                    "grid_event_id": None,
                    "in_grid": False,
                    "occurred_at": "2026-08-01T10:12:14Z",
                    "player_id": "p2",
                    "ability": "arc-rose",
                    "slot": "ABILITY_1",
                    "quality": "ok",
                    "frame_before": {"offset_ms": -100, "position": {"x": 300, "y": 300, "z": 100}, "view": {"x": 1, "y": 0, "z": 0}},
                    "frame_after": {"offset_ms": 100, "position": {"x": 300, "y": 300, "z": 100}, "view": {"x": 1, "y": 0, "z": 0}},
                    "interpolated": {"position": {"x": 300.0, "y": 300.0, "z": 100.0}, "view": {"x": 1.0, "y": 0.0, "z": 0.0}},
                },
            ]
            _write_jsonl_zst(data_dir / "val" / "events_1004_grid.jsonl.zst", envelopes)
            _write_jsonl_zst(data_dir / "val-ability-supplements" / "1004.jsonl.zst", supplement)

            res = analyze_series(data_dir, "1004")
            events = res["utilityEvents"]
            self.assertEqual(len(events), 2)
            # Invariant: okCount + gapRepairedCount + extrapolatedCount == len(utilityEvents)
            samp = res["selectedGame"]["sampling"]
            self.assertEqual(
                samp["okCount"] + samp["gapRepairedCount"] + samp["extrapolatedCount"],
                len(events),
            )
            by_x = {e["position"]["x"]: e for e in events}
            self.assertIn(100.0, by_x)
            self.assertEqual(by_x[100.0]["roundNumber"], 12)
            self.assertEqual(by_x[100.0]["side"], "defender")
            self.assertNotIn(200.0, by_x)  # halftime dead-zone cast dropped!
            self.assertIn(300.0, by_x)
            self.assertEqual(by_x[300.0]["roundNumber"], 13)
            self.assertEqual(by_x[300.0]["side"], "attacker")
            self.assertTrue(by_x[300.0]["inBuyPhase"])

            # Direct unit check for timestamp=0.0 falsy safety
            r1 = _RoundAcc(number=1, started_at=0.0, ended_at=50.0)
            r2 = _RoundAcc(number=2, started_at=60.0, ended_at=120.0)
            self.assertEqual(_match_round_by_timestamp({1: r1, 2: r2}, 51.0), r1)
            self.assertIsNone(_match_round_by_timestamp({1: r1, 2: r2}, 55.0))
            self.assertEqual(_match_round_by_timestamp({1: r1, 2: r2}, 58.5), r2)

    def test_mid_round_pickup_operator_and_min_team_bank_resilience(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            # Round 1: p1 holds Operator at freezetime (team bank = 24000, loadout = 7000)
            # Kill 1 has series.firstKill=True but round.firstKill=False (must trust round.firstKill!)
            r1_kill = (
                "2026-08-01T10:00:50Z",
                {
                    "id": "k-r1",
                    "type": "player-killed-player",
                    "actor": {
                        "type": "player",
                        "id": "p1",
                        "stateDelta": {
                            "series": {"firstKill": True, "weaponKills": {"operator": 1}},
                            "round": {"firstKill": False, "weaponKills": {"operator": 1}},
                        },
                        "state": {
                            "id": "p1",
                            "name": "Ace",
                            "teamId": "t1",
                            "side": "defender",
                            "game": {"loadoutValue": 7000, "position": {"x": 0.0, "y": 0.0}},
                        },
                    },
                    "target": {
                        "type": "player",
                        "id": "p3",
                        "state": {
                            "id": "p3",
                            "name": "Scout",
                            "teamId": "t2",
                            "side": "attacker",
                            "game": {"position": {"x": 2000.0, "y": 0.0}},
                        },
                    },
                    "seriesStateDelta": {"games": [{"id": "g-pk"}]},
                    "seriesState": {"games": [{"id": "g-pk", "segments": [{"type": "round", "sequenceNumber": 1}]}]},
                },
            )
            # Round 2: eco round (team bank = 7000), p1 starts with classic, picks up Operator mid-round, gets 2nd kill
            r2_teammate_kill = (
                "2026-08-01T10:01:45Z",
                {
                    "id": "k-r2-first",
                    "type": "player-killed-player",
                    "actor": {
                        "type": "player",
                        "id": "p2",
                        "stateDelta": {"round": {"firstKill": True, "weaponKills": {"vandal": 1}}},
                        "state": {"id": "p2", "name": "Anchor", "teamId": "t1", "side": "defender"},
                    },
                    "target": {"type": "player", "id": "p3", "state": {"id": "p3", "name": "Scout", "teamId": "t2", "side": "attacker"}},
                    "seriesStateDelta": {"games": [{"id": "g-pk"}]},
                    "seriesState": {"games": [{"id": "g-pk", "segments": [{"type": "round", "sequenceNumber": 2}]}]},
                },
            )
            r2_pickup = (
                "2026-08-01T10:01:50Z",
                {
                    "id": "pk-r2",
                    "type": "player-pickedUp-item",
                    "actor": {
                        "type": "player",
                        "id": "p1",
                        "stateDelta": {"game": {"inventory": {"items": [{"id": "operator"}]}}},
                        "state": {"id": "p1", "name": "Ace", "teamId": "t1", "side": "defender", "game": {"loadoutValue": 5500}},
                    },
                    "target": {"type": "item", "id": "operator", "state": {"name": "operator"}},
                    "seriesStateDelta": {"games": [{"id": "g-pk"}]},
                    "seriesState": {"games": [{"id": "g-pk", "segments": [{"type": "round", "sequenceNumber": 2}]}]},
                },
            )
            r2_kill = (
                "2026-08-01T10:01:55Z",
                {
                    "id": "k-r2-op",
                    "type": "player-killed-player",
                    "actor": {
                        "type": "player",
                        "id": "p1",
                        "stateDelta": {"round": {"weaponKills": {"operator": 1}}},
                        "state": {
                            "id": "p1",
                            "name": "Ace",
                            "teamId": "t1",
                            "side": "defender",
                            "game": {"loadoutValue": 5500, "position": {"x": 0.0, "y": 0.0}},
                        },
                    },
                    "target": {
                        "type": "player",
                        "id": "p3",
                        "state": {
                            "id": "p3",
                            "name": "Scout",
                            "teamId": "t2",
                            "side": "attacker",
                            "game": {"position": {"x": 0.0, "y": 3000.0}},
                        },
                    },
                    "seriesStateDelta": {"games": [{"id": "g-pk"}]},
                    "seriesState": {"games": [{"id": "g-pk", "segments": [{"type": "round", "sequenceNumber": 2}]}]},
                },
            )

            envelopes = [
                *_make_round_events(
                    game_id="g-pk",
                    map_name="haven",
                    round_num=1,
                    start_iso="2026-08-01T10:00:05Z",
                    freeze_end_iso="2026-08-01T10:00:35Z",
                    end_iso="2026-08-01T10:01:00Z",
                    t1_side="defender",
                    t2_side="attacker",
                    winner_tid="t1",
                    t1_score=1,
                    t2_score=0,
                    t1_p1_items={"items": [{"id": "operator"}]},
                    t1_p1_money=5000,
                    t1_p1_loadout=7000,
                    t1_p2_money=8000,
                    t1_p2_loadout=4000,  # total bank = 24000
                    extra_events=[r1_kill],
                ),
                *_make_round_events(
                    game_id="g-pk",
                    map_name="haven",
                    round_num=2,
                    start_iso="2026-08-01T10:01:05Z",
                    freeze_end_iso="2026-08-01T10:01:35Z",
                    end_iso="2026-08-01T10:02:05Z",
                    t1_side="defender",
                    t2_side="attacker",
                    winner_tid="t1",
                    t1_score=2,
                    t2_score=0,
                    t1_p1_items={"items": [{"id": "classic"}]},
                    t1_p1_money=1000,
                    t1_p1_loadout=1000,
                    t1_p2_money=2000,
                    t1_p2_loadout=3000,  # eco round total bank = 7000
                    extra_events=[r2_teammate_kill, r2_pickup, r2_kill],
                ),
            ]
            _write_jsonl_zst(data_dir / "val" / "events_1005_grid.jsonl.zst", envelopes)
            res = analyze_series(data_dir, "1005")
            self.assertEqual(len(res["sniperProfiles"]), 1)
            prof = res["sniperProfiles"][0]
            self.assertEqual(prof["roundsHeld"], 2)  # both freezetime hold + mid-round pickup counted!
            self.assertEqual(prof["buyRatePct"], 100.0)
            self.assertEqual(prof["minTeamBank"], 24000)  # eco pickup bank (7000) must NOT corrupt buy threshold!
            self.assertEqual(prof["avgLoadoutValue"], 7000)
            self.assertEqual(prof["sniperKills"], 2)
            self.assertEqual(prof["openingPicks"], 0)  # round.firstKill=False & R2 was 2nd kill!


class ClusteringAndIndexTests(unittest.TestCase):
    def test_greedy_3d_clustering_radius_and_win_rate_delta(self) -> None:
        # 5 defender rounds total: t1 wins R1, R2, R3 (baseline = 60.0%)
        rounds = {}
        for rnum in range(1, 6):
            r = _RoundAcc(number=rnum)
            r.team_sides = {"t1": "defender", "t2": "attacker"}
            r.winner_team_id = "t1" if rnum <= 3 else "t2"
            rounds[rnum] = r

        bounds = {"min": {"x": -6000.0, "y": -6000.0}, "max": {"x": 6000.0, "y": 6000.0}}
        # Cluster A: 3 rounds (R1, R2, R3 -> 100% win rate -> +40.0% delta!) near (3000, 3000, 500)
        # Cluster B: 2 rounds (R4, R5 -> 0% win rate -> -60.0% delta!) vertically separated z=1500 (>650cm away!)
        events = []
        for idx, (rnum, pos, buy) in enumerate(
            [
                (1, {"x": 3000.0, "y": 3000.0, "z": 500.0}, True),
                (2, {"x": 3100.0, "y": 3050.0, "z": 500.0}, True),
                (3, {"x": 2950.0, "y": 2980.0, "z": 500.0}, False),
                (4, {"x": 3000.0, "y": 3000.0, "z": 1500.0}, False),
                (5, {"x": 3050.0, "y": 3020.0, "z": 1500.0}, False),
            ],
            start=1,
        ):
            events.append(
                {
                    "id": f"e-{idx}",
                    "roundNumber": rnum,
                    "roundElapsedSec": -10.0 if buy else 12.0,
                    "inBuyPhase": buy,
                    "inGrid": True,
                    "playerId": "p2",
                    "playerName": "Anchor",
                    "teamId": "t1",
                    "teamName": "Alpha",
                    "side": "defender",
                    "agent": "vyse",
                    "ability": "arc-rose",
                    "slot": "ABILITY_1",
                    "category": "placeable",
                    "quality": "ok",
                    "position": pos,
                    "view": {"x": -0.6, "y": -0.8, "z": 0.0},
                    "roundWon": rnum <= 3,
                }
            )

        clusters = build_utility_clusters(events, rounds, bounds, radius_cm=650.0)
        self.assertEqual(len(clusters), 2)
        c1, c2 = clusters[0], clusters[1]
        self.assertEqual(c1["uniqueRounds"], 3)
        self.assertEqual(c1["confidence"], "medium")
        self.assertEqual(c1["frequencyPct"], 60.0)
        self.assertEqual(c1["roundWinRatePct"], 100.0)
        self.assertEqual(c1["teamSideBaselineWinPct"], 60.0)
        self.assertEqual(c1["winRateDeltaPct"], 40.0)
        self.assertEqual(c1["buyPhaseCount"], 2)
        self.assertEqual(c1["zoneLabel"], "North-East Anchor")
        self.assertAlmostEqual(
            math.sqrt(c1["avgView"]["x"] ** 2 + c1["avgView"]["y"] ** 2 + c1["avgView"]["z"] ** 2),
            1.0,
            places=2,
        )

        self.assertEqual(c2["uniqueRounds"], 2)
        self.assertEqual(c2["confidence"], "low")
        self.assertEqual(c2["roundWinRatePct"], 0.0)
        self.assertEqual(c2["winRateDeltaPct"], -60.0)

    def test_series_index_filters_val_valid_and_sorts_local_first(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "val").mkdir(parents=True)
            (d / "val-ability-supplements").mkdir(parents=True)
            (d / "meta").mkdir(parents=True)

            (d / "val" / "series.csv").write_text(
                "series_id,event,stage,scheduled_start,teams,file,ability_supplement\n"
                "100,Event A,Playoffs,2026-09-01T00:00:00Z,Team X vs Team Y,val/events_100_grid.jsonl.zst,val-ability-supplements/100.jsonl.zst\n"
                "200,Event B,Playoffs,2025-08-01T00:00:00Z,Cloud9 vs Sentinels,val/events_200_grid.jsonl.zst,val-ability-supplements/200.jsonl.zst\n",
                encoding="utf-8",
            )
            (d / "meta" / "games.csv").write_text(
                "title,series_id,game_id,game_number,map,session,session_valid\n"
                "lol,200,g-lol,1,summoners_rift,1,True\n"
                "val,200,g-bad,1,split,2,False\n"
                "val,200,g-1,1,haven,1,True\n"
                "val,200,g-2,2,icebox,1,True\n",
                encoding="utf-8",
            )
            # Only series 200 exists locally
            (d / "val" / "events_200_grid.jsonl.zst").write_bytes(b"stub")
            (d / "val-ability-supplements" / "200.jsonl.zst").write_bytes(b"stub")

            idx = load_series_index(d)
            self.assertEqual([s["seriesId"] for s in idx], ["200", "100"])
            self.assertTrue(idx[0]["isLocal"])
            self.assertTrue(idx[0]["isCloud9"])
            self.assertEqual(idx[0]["maps"], ["haven", "icebox"])
            self.assertFalse(idx[1]["isLocal"])

    def test_sniper_playstyles_phases_and_side_preference(self) -> None:
        game = _GameAcc(
            game_id="g-sniper",
            map_name="icebox",
            teams={"t1": "Alpha", "t2": "Beta"},
            players={
                "p_anchor": {"name": "DeepHold", "teamId": "t1", "agent": "chamber"},
                "p_hybrid": {"name": "FlexOp", "teamId": "t2", "agent": "jett"},
            },
        )
        for rnum in range(1, 5):
            r = game.get_round(rnum)
            r.started_at = rnum * 100.0
            r.freeze_end_at = rnum * 100.0 + 30.0
            r.team_sides = {"t1": "defender" if rnum <= 2 else "attacker", "t2": "attacker" if rnum <= 2 else "defender"}
            r.winner_team_id = "t1" if rnum in (1, 2, 3) else "t2"
            if rnum <= 3:
                r.sniper_holders["p_anchor"] = {
                    "weapons": ["operator"],
                    "teamId": "t1",
                    "side": "defender" if rnum <= 2 else "attacker",
                    "teamBank": 20000 + rnum * 1000,
                    "loadoutValue": 7000,
                }
            if rnum in (2, 3):
                r.sniper_holders["p_hybrid"] = {
                    "weapons": ["odin"],
                    "teamId": "t2",
                    "side": "attacker" if rnum == 2 else "defender",
                    "teamBank": 18000,
                    "loadoutValue": 5500,
                }

        # p_anchor: 2 mid_hold kills (35s and 45s) + 1 post_plant (>60s at 68s), 32m avg -> Pixel-Angle Anchor
        game.raw_sniper_duels = [
            {
                "roundNumber": 1,
                "occurredAt": 130.0 + 35.0,
                "weapon": "operator",
                "killerId": "p_anchor",
                "killerName": "DeepHold",
                "killerTeamId": "t1",
                "killerSide": "defender",
                "victimName": "V1",
                "firstKill": False,
                "killerPos": {"x": 0.0, "y": 0.0},
                "victimPos": {"x": 3200.0, "y": 0.0},
                "killerLoadoutValue": 7000,
            },
            {
                "roundNumber": 2,
                "occurredAt": 230.0 + 45.0,
                "weapon": "operator",
                "killerId": "p_anchor",
                "killerName": "DeepHold",
                "killerTeamId": "t1",
                "killerSide": "defender",
                "victimName": "V2",
                "firstKill": False,
                "killerPos": {"x": 0.0, "y": 0.0},
                "victimPos": {"x": 3000.0, "y": 0.0},
                "killerLoadoutValue": 7000,
            },
            {
                "roundNumber": 3,
                "occurredAt": 330.0 + 68.0,
                "weapon": "operator",
                "killerId": "p_anchor",
                "killerName": "DeepHold",
                "killerTeamId": "t1",
                "killerSide": "attacker",
                "victimName": "V3",
                "firstKill": False,
                "killerPos": {"x": 0.0, "y": 0.0},
                "victimPos": {"x": 3400.0, "y": 0.0},
                "killerLoadoutValue": 7000,
            },
        ]
        profiles, duels = build_sniper_analytics(game)
        self.assertEqual(len(duels), 3)
        self.assertEqual([d["phase"] for d in duels], ["mid_hold", "mid_hold", "post_plant"])
        anchor = next(p for p in profiles if p["playerId"] == "p_anchor")
        hybrid = next(p for p in profiles if p["playerId"] == "p_hybrid")
        self.assertEqual(anchor["playstyleTag"], "Pixel-Angle Anchor")
        self.assertEqual(anchor["preferredSide"], "defender")  # 2/3 = 66.7% >= 60%
        self.assertEqual(anchor["midHoldKills"], 2)
        self.assertEqual(anchor["postPlantKills"], 1)
        self.assertAlmostEqual(anchor["avgEngagementMeters"], 32.0, places=1)
        self.assertEqual(hybrid["playstyleTag"], "Flexible Hybrid")
        self.assertEqual(hybrid["preferredSide"], "balanced")  # 1 attacker, 1 defender

    def test_anti_strat_cards_priority_and_grammar(self) -> None:
        game = _GameAcc(game_id="g-as", map_name="haven", teams={"t1": "Alpha", "t2": "Beta"})
        for rnum in range(1, 5):
            r = game.get_round(rnum)
            r.winner_team_id = "t1" if rnum <= 2 else "t2"

        clusters = [
            {
                "clusterId": "c-1",
                "teamId": "t1",
                "teamName": "Alpha",
                "side": "defender",
                "agent": "cypher",
                "ability": "trapwire",
                "category": "placeable",
                "zoneLabel": "North-East Anchor",
                "centroid": {"x": 2000.0, "y": 2000.0, "z": 500.0},
                "avgView": {"x": -1.0, "y": 0.0, "z": 0.0},
                "sampleCount": 4,
                "uniqueRounds": 4,
                "sideRoundsTotal": 4,
                "frequencyPct": 100.0,
                "avgElapsedSec": -12.0,
                "roundWinRatePct": 75.0,
                "teamSideBaselineWinPct": 50.0,
                "winRateDeltaPct": 25.0,
                "buyPhaseCount": 4,
                "confidence": "medium",
            }
        ]
        profiles = [
            {
                "playerId": "p1",
                "playerName": "LoneOp",
                "teamId": "t1",
                "teamName": "Alpha",
                "agent": "jett",
                "weaponsUsed": ["outlaw"],
                "roundsHeld": 1,
                "totalRounds": 4,
                "buyRatePct": 25.0,
                "minTeamBank": 16000,
                "avgLoadoutValue": 5200,
                "sniperKills": 1,
                "openingPicks": 1,
                "earlyPeekKills": 1,
                "midHoldKills": 0,
                "postPlantKills": 0,
                "avgEngagementMeters": 22.0,
                "roundWinRateWhenHoldingPct": 100.0,
                "playstyleTag": "Aggressive Early Peeker",
                "preferredSide": "defender",
            }
        ]
        cards = build_anti_strat_cards(clusters, profiles, [], game)
        self.assertEqual(len(cards), 2)
        self.assertEqual(cards[0]["priority"], "critical")
        self.assertEqual(cards[0]["type"], "utility_setup")
        op_card = next(c for c in cards if c["type"] == "operator_tendency")
        self.assertEqual(op_card["priority"], "medium")
        self.assertIn("1 opening pick,", op_card["evidence"])
        self.assertIn("n=1 round held", op_card["evidence"])

    def test_bounded_lru_cache_eviction(self) -> None:
        cache = BoundedAnalysisCache(max_entries=2)
        cache.put(("1", ""), {"id": 1})
        cache.put(("2", ""), {"id": 2})
        # Touch key 1 so key 2 becomes LRU
        self.assertEqual(cache.get(("1", "")), {"id": 1})
        cache.put(("3", ""), {"id": 3})
        self.assertEqual(cache.size(), 2)
        self.assertIsNone(cache.get(("2", "")))
        self.assertEqual(cache.get(("1", "")), {"id": 1})
        self.assertEqual(cache.get(("3", "")), {"id": 3})

    def test_shuffled_clustering_determinism(self) -> None:
        rounds = {}
        for rnum in range(1, 5):
            r = _RoundAcc(number=rnum)
            r.team_sides = {"t1": "defender", "t2": "defender"}
            r.winner_team_id = "t1" if rnum <= 2 else "t2"
            rounds[rnum] = r
        bounds = {"min": {"x": -6000.0, "y": -6000.0}, "max": {"x": 6000.0, "y": 6000.0}}

        # Two tied clusters (same uniqueRounds=2, sampleCount=2, winRateDeltaPct=0.0)
        base_events = [
            {
                "id": "e-a1",
                "roundNumber": 1,
                "roundElapsedSec": -5.0,
                "inBuyPhase": True,
                "inGrid": True,
                "playerId": "p1",
                "playerName": "P1",
                "teamId": "t1",
                "teamName": "Alpha",
                "side": "defender",
                "agent": "cypher",
                "ability": "trapwire",
                "slot": "GRENADE",
                "category": "placeable",
                "quality": "ok",
                "position": {"x": 2000.0, "y": 2000.0, "z": 500.0},
                "view": {"x": 1.0, "y": 0.0, "z": 0.0},
                "roundWon": True,
            },
            {
                "id": "e-a2",
                "roundNumber": 3,
                "roundElapsedSec": -4.0,
                "inBuyPhase": True,
                "inGrid": True,
                "playerId": "p1",
                "playerName": "P1",
                "teamId": "t1",
                "teamName": "Alpha",
                "side": "defender",
                "agent": "cypher",
                "ability": "trapwire",
                "slot": "GRENADE",
                "category": "placeable",
                "quality": "ok",
                "position": {"x": 2050.0, "y": 2020.0, "z": 500.0},
                "view": {"x": 1.0, "y": 0.0, "z": 0.0},
                "roundWon": False,
            },
            {
                "id": "e-b1",
                "roundNumber": 1,
                "roundElapsedSec": -5.0,
                "inBuyPhase": True,
                "inGrid": True,
                "playerId": "p2",
                "playerName": "P2",
                "teamId": "t2",
                "teamName": "Beta",
                "side": "defender",
                "agent": "vyse",
                "ability": "arc-rose",
                "slot": "ABILITY_1",
                "category": "placeable",
                "quality": "ok",
                "position": {"x": -2000.0, "y": -2000.0, "z": 500.0},
                "view": {"x": 0.0, "y": 1.0, "z": 0.0},
                "roundWon": False,
            },
            {
                "id": "e-b2",
                "roundNumber": 3,
                "roundElapsedSec": -4.0,
                "inBuyPhase": True,
                "inGrid": True,
                "playerId": "p2",
                "playerName": "P2",
                "teamId": "t2",
                "teamName": "Beta",
                "side": "defender",
                "agent": "vyse",
                "ability": "arc-rose",
                "slot": "ABILITY_1",
                "category": "placeable",
                "quality": "ok",
                "position": {"x": -2040.0, "y": -2010.0, "z": 500.0},
                "view": {"x": 0.0, "y": 1.0, "z": 0.0},
                "roundWon": True,
            },
        ]
        baseline = build_utility_clusters(base_events, rounds, bounds)
        rng = random.Random(42)
        for _ in range(10):
            shuffled = list(base_events)
            rng.shuffle(shuffled)
            self.assertEqual(build_utility_clusters(shuffled, rounds, bounds), baseline)


class HTTPServerIntegrationTests(unittest.TestCase):
    def _fetch_json(self, url: str) -> tuple[int, dict, dict]:
        try:
            with urlopen(url, timeout=5) as resp:
                return resp.status, dict(resp.headers.items()), json.loads(resp.read().decode("utf-8"))
        except HTTPError as err:
            return err.code, dict(err.headers.items()), json.loads(err.read().decode("utf-8"))

    def test_validation_rejects_path_traversal(self) -> None:
        self.assertTrue(validate_series_id("2972936"))
        self.assertTrue(validate_series_id("synthetic-demo"))
        for bad in ("../etc", "..\\windows", "abc", "2972936/../x", "%2e%2e", "", "2972936.zst"):
            self.assertFalse(validate_series_id(bad), f"Expected rejection for {bad!r}")
        self.assertTrue(validate_map_name("abyss"))
        self.assertTrue(validate_map_name("Aegis Point"))
        self.assertFalse(validate_map_name("../../etc/passwd"))

    def test_http_endpoints_synthetic_mode_and_security(self) -> None:
        srv = create_server(host="127.0.0.1", port=0, data_dir=None, quiet=True)
        port = srv.server_address[1]
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()
        try:
            base = f"http://127.0.0.1:{port}"
            status, headers, health = self._fetch_json(f"{base}/api/health")
            self.assertEqual(status, 200)
            self.assertTrue(health["ok"])
            self.assertEqual(health["mode"], "synthetic_demo")
            self.assertEqual(headers.get("Access-Control-Allow-Origin"), "*")

            # CORS preflight
            req = Request(f"{base}/api/health", method="OPTIONS")
            with urlopen(req, timeout=5) as opt_resp:
                self.assertEqual(opt_resp.status, 204)

            # /api/series
            status, _h, series = self._fetch_json(f"{base}/api/series")
            self.assertEqual(status, 200)
            self.assertEqual(series["mode"], "synthetic_demo")
            self.assertEqual(len(series["series"]), 1)

            # /api/analyze synthetic
            status, _h, analysis = self._fetch_json(f"{base}/api/analyze?seriesId=synthetic-demo")
            self.assertEqual(status, 200)
            self.assertEqual(analysis["seriesId"], "synthetic-demo")
            self.assertEqual(len(analysis["utilityEvents"]), 24)

            # Path traversal rejected with 400
            for bad in ("../etc", "abc", "2972936/../secret"):
                status, _h, err = self._fetch_json(f"{base}/api/analyze?seriesId={bad}")
                self.assertEqual(status, 400)
                self.assertFalse(err["ok"])

            status, _h, err = self._fetch_json(f"{base}/api/analyze?seriesId=synthetic-demo&map=../../etc")
            self.assertEqual(status, 400)
            self.assertFalse(err["ok"])
        finally:
            srv.shutdown()
            srv.server_close()

    def test_http_static_spa_serving_and_traversal_protection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dist = root / "dist"
            dist.mkdir()
            (dist / "index.html").write_text("<html><body>ValkyrieSPA</body></html>", encoding="utf-8")
            (dist / "app.js").write_text("console.log('ok');", encoding="utf-8")
            (root / "secret.txt").write_text("TOP_SECRET", encoding="utf-8")

            srv = create_server(host="127.0.0.1", port=0, data_dir=None, dist_dir=dist, quiet=True)
            port = srv.server_address[1]
            thread = threading.Thread(target=srv.serve_forever, daemon=True)
            thread.start()
            try:
                base = f"http://127.0.0.1:{port}"
                with urlopen(f"{base}/", timeout=5) as r:
                    self.assertIn("ValkyrieSPA", r.read().decode("utf-8"))
                with urlopen(f"{base}/app.js", timeout=5) as r:
                    self.assertIn("console.log", r.read().decode("utf-8"))
                # SPA route fallback
                with urlopen(f"{base}/match/2972936", timeout=5) as r:
                    self.assertIn("ValkyrieSPA", r.read().decode("utf-8"))
                # Traversal must NEVER expose parent secret.txt
                try:
                    with urlopen(f"{base}/%2e%2e/secret.txt", timeout=5) as r:
                        body = r.read().decode("utf-8")
                        self.assertNotIn("TOP_SECRET", body)
                except HTTPError as err:
                    self.assertEqual(err.code, 403)

                # Null-byte path must be cleanly rejected with 400 (never OSError 500)
                status, _h, err = self._fetch_json(f"{base}/%00")
                self.assertEqual(status, 400)
                self.assertFalse(err["ok"])
                status, _h, err = self._fetch_json(f"{base}/index.html%00.js")
                self.assertEqual(status, 400)
                self.assertFalse(err["ok"])
            finally:
                srv.shutdown()
                srv.server_close()

    def test_http_synthetic_mode_series_alignment_and_map_404(self) -> None:
        # Even when series.csv exists with indexed rows, 0 local .zst => synthetic_demo
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "val").mkdir(parents=True)
            (d / "val" / "series.csv").write_text(
                "series_id,event,stage,scheduled_start,teams,file,ability_supplement\n"
                "7777,Remote Cup,Finals,2026-09-01T00:00:00Z,Remote A vs Remote B,val/events_7777_grid.jsonl.zst,val-ability-supplements/7777.jsonl.zst\n",
                encoding="utf-8",
            )
            srv = create_server(host="127.0.0.1", port=0, data_dir=d, quiet=True)
            port = srv.server_address[1]
            thread = threading.Thread(target=srv.serve_forever, daemon=True)
            thread.start()
            try:
                base = f"http://127.0.0.1:{port}"
                status, _h, series = self._fetch_json(f"{base}/api/series")
                self.assertEqual(status, 200)
                self.assertEqual(series["mode"], "synthetic_demo")
                self.assertEqual([s["seriesId"] for s in series["series"]], ["synthetic-demo"])

                # Valid case-insensitive synthetic map -> 200; unknown map -> 404
                status, _h, ok_res = self._fetch_json(f"{base}/api/analyze?seriesId=synthetic-demo&map=AEGIS%20POINT")
                self.assertEqual(status, 200)
                self.assertEqual(ok_res["selectedGame"]["map"], "Aegis Point")

                status, _h, bad_map = self._fetch_json(f"{base}/api/analyze?seriesId=synthetic-demo&map=unknown")
                self.assertEqual(status, 404)
                self.assertFalse(bad_map["ok"])
            finally:
                srv.shutdown()
                srv.server_close()

    @unittest.skipUnless(is_zstd_available(), "zstd module required")
    def test_http_live_mode_lru_cache_map_404_and_concurrency(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "val").mkdir(parents=True)
            (d / "val-ability-supplements").mkdir(parents=True)
            (d / "val" / "series.csv").write_text(
                "series_id,event,stage,scheduled_start,teams,file,ability_supplement\n"
                "5555,Test Cup,Finals,2026-09-01T00:00:00Z,Alpha Squad vs Beta Squad,val/events_5555_grid.jsonl.zst,val-ability-supplements/5555.jsonl.zst\n",
                encoding="utf-8",
            )
            envelopes = _make_round_events(
                game_id="g5555",
                map_name="ascent",
                round_num=1,
                start_iso="2026-08-01T10:00:05Z",
                freeze_end_iso="2026-08-01T10:00:35Z",
                end_iso="2026-08-01T10:01:05Z",
                t1_side="defender",
                t2_side="attacker",
                winner_tid="t1",
                t1_score=1,
                t2_score=0,
                t1_p1_items={"items": [{"id": "operator"}]},
            )
            _write_jsonl_zst(d / "val" / "events_5555_grid.jsonl.zst", envelopes)
            _write_jsonl_zst(d / "val-ability-supplements" / "5555.jsonl.zst", [])

            srv = create_server(host="127.0.0.1", port=0, data_dir=d, quiet=True)
            port = srv.server_address[1]
            thread = threading.Thread(target=srv.serve_forever, daemon=True)
            thread.start()
            try:
                base = f"http://127.0.0.1:{port}"
                status, _h, health = self._fetch_json(f"{base}/api/health")
                self.assertEqual(status, 200)
                self.assertEqual(health["mode"], "grid_live")
                self.assertEqual(health["localSeriesCount"], 1)

                # Missing local series -> 404
                status, _h, err = self._fetch_json(f"{base}/api/analyze?seriesId=999999")
                self.assertEqual(status, 404)
                self.assertFalse(err["ok"])

                # Unknown map on valid series -> 404 and does NOT pollute LRU cache
                status, _h, err_map = self._fetch_json(f"{base}/api/analyze?seriesId=5555&map=doesnotexist")
                self.assertEqual(status, 404)
                self.assertFalse(err_map["ok"])
                self.assertEqual(srv.app_state.cache.size(), 0)

                # Default + uppercase map share ONE canonical LRU cache entry!
                status, _h, res1 = self._fetch_json(f"{base}/api/analyze?seriesId=5555")
                self.assertEqual(status, 200)
                self.assertEqual(res1["mode"], "grid_live")
                self.assertEqual(srv.app_state.cache.size(), 1)
                status, _h, res2 = self._fetch_json(f"{base}/api/analyze?seriesId=5555&map=ASCENT")
                self.assertEqual(status, 200)
                self.assertEqual(res1, res2)
                self.assertEqual(srv.app_state.cache.size(), 1)

                # Concurrent multi-threaded requests against ThreadingHTTPServer
                urls = [
                    f"{base}/api/health",
                    f"{base}/api/series",
                    f"{base}/api/analyze?seriesId=5555",
                    f"{base}/api/analyze?seriesId=5555&map=ASCENT",
                ] * 3
                with ThreadPoolExecutor(max_workers=6) as pool:
                    results = list(pool.map(self._fetch_json, urls))
                self.assertEqual(len(results), 12)
                for code, _hdrs, body in results:
                    self.assertEqual(code, 200)
                    self.assertIsInstance(body, dict)
                self.assertEqual(srv.app_state.cache.size(), 1)
            finally:
                srv.shutdown()
                srv.server_close()


_LOCAL_DATA_DIR = resolve_data_dir()
_HAS_LIVE_CLOUD9 = (
    _LOCAL_DATA_DIR is not None
    and is_zstd_available()
    and (_LOCAL_DATA_DIR / "val" / "events_2972936_grid.jsonl.zst").is_file()
)


@unittest.skipUnless(_HAS_LIVE_CLOUD9, "External STL_DATA_DIR with live Cloud9 series not present")
class LiveCloud9GridSmokeTests(unittest.TestCase):
    def test_live_cloud9_2972936_abyss_and_map_selection(self) -> None:
        assert _LOCAL_DATA_DIR is not None
        res = analyze_series(_LOCAL_DATA_DIR, "2972936")
        self.assertEqual(res["mode"], "grid_live")
        self.assertEqual(res["seriesId"], "2972936")
        self.assertEqual(len(res["availableMaps"]), 3)
        self.assertEqual(res["selectedGame"]["map"], "abyss")
        self.assertEqual(res["selectedGame"]["rounds"], 21)
        self.assertEqual(res["selectedGame"]["scores"], {"HIMMERS": 13, "Cloud9 GC": 8})
        self.assertEqual(res["selectedGame"]["sampling"]["hzClass"], "5Hz")
        self.assertGreater(res["selectedGame"]["sampling"]["gapRepairedCount"], 0)
        self.assertGreater(len(res["utilityEvents"]), 500)
        self.assertGreater(len(res["utilityClusters"]), 10)
        self.assertGreater(len(res["sniperProfiles"]), 0)
        self.assertGreater(len(res["antiStratCards"]), 0)

        # Map switch to Lotus (Cloud9 GC won 13-7)
        res_lotus = analyze_series(_LOCAL_DATA_DIR, "2972936", selected_map="lotus")
        self.assertEqual(res_lotus["selectedGame"]["map"], "lotus")
        self.assertEqual(res_lotus["selectedGame"]["scores"], {"HIMMERS": 7, "Cloud9 GC": 13})

    def test_live_cloud9_2972904_handles_real_rollback(self) -> None:
        assert _LOCAL_DATA_DIR is not None
        if not (_LOCAL_DATA_DIR / "val" / "events_2972904_grid.jsonl.zst").is_file():
            self.skipTest("2972904 not downloaded locally")
        res = analyze_series(_LOCAL_DATA_DIR, "2972904")
        # Rolled-back game must be dropped cleanly, leaving exactly 3 played maps
        self.assertEqual([m["map"] for m in res["availableMaps"]], ["lotus", "summit", "split"])
        self.assertGreaterEqual(len(res["sniperDuels"]), 10)


if __name__ == "__main__":
    unittest.main()
