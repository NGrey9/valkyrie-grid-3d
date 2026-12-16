"""Threading HTTP API + optional static SPA server for ValkyrieGrid 3D.

Endpoints (docs/API_CONTRACT.md):
- GET /api/health
- GET /api/series?team=<optional>&onlyLocal=<true|false>
- GET /api/analyze?seriesId=<id>&map=<optional>
- Static SPA serving from frontend/dist when built.
"""

from __future__ import annotations

from collections import OrderedDict
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import re
import sys
import threading
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

# Support running directly via `python backend/server.py`
_REPO_ROOT = Path(__file__).resolve().parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from backend.grid_loader import (  # noqa: E402
    analyze_series,
    is_zstd_available,
    load_series_index,
    resolve_data_dir,
)
from backend.synthetic_fixture import (  # noqa: E402
    get_synthetic_match_analysis,
    get_synthetic_series_index,
)

SERIES_ID_RE = re.compile(r"^[0-9]{1,20}$")
MAP_NAME_RE = re.compile(r"^[A-Za-z0-9_\- ]{1,64}$")
_UNSET = object()


def validate_series_id(series_id: str) -> bool:
    """Allow strictly numeric GRID series IDs or 'synthetic-demo'."""
    if series_id == "synthetic-demo":
        return True
    return bool(SERIES_ID_RE.fullmatch(series_id))


def validate_map_name(map_name: str) -> bool:
    """Validate optional map query parameter against safe characters."""
    return bool(MAP_NAME_RE.fullmatch(map_name))


class BoundedAnalysisCache:
    """Thread-safe bounded LRU cache for parsed MatchAnalysis payloads."""

    def __init__(self, max_entries: int = 16) -> None:
        self._max_entries = max(1, int(max_entries))
        self._lock = threading.Lock()
        self._store: OrderedDict[tuple[str, str], dict[str, Any]] = OrderedDict()

    def get(self, key: tuple[str, str]) -> dict[str, Any] | None:
        with self._lock:
            val = self._store.get(key)
            if val is not None:
                self._store.move_to_end(key)
            return val

    def put(self, key: tuple[str, str], value: dict[str, Any]) -> None:
        with self._lock:
            self._store[key] = value
            self._store.move_to_end(key)
            while len(self._store) > self._max_entries:
                self._store.popitem(last=False)

    def size(self) -> int:
        with self._lock:
            return len(self._store)


class AppState:
    """Shared read-only index + LRU cache held by the ThreadingHTTPServer."""

    def __init__(
        self,
        data_dir: Path | str | None | object = _UNSET,
        dist_dir: Path | None = None,
        cache_size: int = 16,
    ) -> None:
        if data_dir is _UNSET:
            self.data_dir: Path | None = resolve_data_dir()
        elif data_dir is None:
            self.data_dir = None
        else:
            self.data_dir = resolve_data_dir(Path(data_dir))

        self.dist_dir: Path = (dist_dir or (_REPO_ROOT / "frontend" / "dist")).resolve()
        self.zstd_available: bool = is_zstd_available()
        self.series_index: list[dict[str, Any]] = load_series_index(self.data_dir)
        self.local_series_count: int = sum(1 for item in self.series_index if item["isLocal"])
        self.indexed_series_count: int = len(self.series_index)
        self.mode: str = (
            "grid_live"
            if (self.data_dir is not None and self.zstd_available and self.local_series_count > 0)
            else "synthetic_demo"
        )
        self.cache = BoundedAnalysisCache(max_entries=cache_size)
        self._alias_lock = threading.Lock()
        self._map_aliases: dict[tuple[str, str], str] = {}

    def health_payload(self) -> dict[str, Any]:
        return {
            "ok": True,
            "mode": self.mode,
            "dataDir": str(self.data_dir) if self.data_dir is not None else None,
            "indexedSeriesCount": self.indexed_series_count,
            "localSeriesCount": self.local_series_count,
            "zstdAvailable": self.zstd_available,
        }

    def series_payload(self, team_filter: str = "", only_local: bool = False) -> dict[str, Any]:
        if self.mode == "synthetic_demo":
            base_list = get_synthetic_series_index()
            total_indexed = len(base_list)
            local_count = len(base_list)
        else:
            base_list = self.series_index
            total_indexed = self.indexed_series_count
            local_count = self.local_series_count

        filtered = base_list
        if only_local:
            filtered = [s for s in filtered if s["isLocal"]]
        if team_filter:
            needle = team_filter.strip().lower()
            filtered = [s for s in filtered if needle in s["teams"].lower()]

        return {
            "mode": self.mode,
            "totalIndexed": total_indexed,
            "localCount": local_count,
            "series": filtered,
        }

    def default_series_id(self) -> str:
        if self.mode == "grid_live":
            for item in self.series_index:
                if item["isLocal"]:
                    return str(item["seriesId"])
        return "synthetic-demo"

    def analyze_payload(self, series_id: str, selected_map: str | None) -> dict[str, Any]:
        req_map_key = (selected_map or "").strip().lower()
        if series_id == "synthetic-demo" or self.mode == "synthetic_demo":
            fixture = get_synthetic_match_analysis()
            if req_map_key:
                syn_map = str(fixture["selectedGame"]["map"]).strip().lower()
                syn_gid = str(fixture["selectedGame"]["gameId"]).strip().lower()
                if req_map_key not in (syn_map, syn_gid):
                    raise LookupError(
                        f"Map '{selected_map}' not found in series {series_id}. "
                        f"Available maps: {fixture['selectedGame']['map']}"
                    )
            return fixture

        with self._alias_lock:
            canonical_key = self._map_aliases.get((series_id, req_map_key), req_map_key)
        cached = self.cache.get((series_id, canonical_key))
        if cached is not None:
            return cached

        assert self.data_dir is not None
        result = analyze_series(self.data_dir, series_id, selected_map=selected_map)
        resolved_map_key = str(result["selectedGame"]["map"]).strip().lower()
        resolved_gid_key = str(result["selectedGame"]["gameId"]).strip().lower()
        self.cache.put((series_id, resolved_map_key), result)
        with self._alias_lock:
            self._map_aliases[(series_id, resolved_gid_key)] = resolved_map_key
            if not req_map_key:
                self._map_aliases[(series_id, "")] = resolved_map_key
        return result


class ValkyrieHTTPServer(ThreadingHTTPServer):
    """ThreadingHTTPServer carrying typed AppState."""

    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        state: AppState,
        quiet: bool = False,
    ) -> None:
        self.app_state = state
        self.quiet = quiet
        super().__init__(server_address, ValkyrieRequestHandler)


class ValkyrieRequestHandler(BaseHTTPRequestHandler):
    """JSON API + static SPA handler with safe CORS and strict validation."""

    server: ValkyrieHTTPServer  # type: ignore[assignment]

    def log_message(self, format: str, *args: Any) -> None:
        if not getattr(self.server, "quiet", False):
            super().log_message(format, *args)

    def _send_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("X-Content-Type-Options", "nosniff")

    def _send_json(self, payload: dict[str, Any], status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_error_json(self, status: int, message: str) -> None:
        self._send_json({"ok": False, "error": message}, status=status)

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self._send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query, keep_blank_values=False)

        if path == "/api/health":
            self._send_json(self.server.app_state.health_payload())
            return

        if path == "/api/series":
            team_q = (query.get("team") or [""])[0]
            only_local_raw = (query.get("onlyLocal") or ["false"])[0].strip().lower()
            only_local = only_local_raw in ("1", "true", "yes")
            self._send_json(
                self.server.app_state.series_payload(team_filter=team_q, only_local=only_local)
            )
            return

        if path == "/api/analyze":
            state = self.server.app_state
            raw_series_id = (query.get("seriesId") or [""])[0].strip()
            if not raw_series_id:
                raw_series_id = state.default_series_id()

            if not validate_series_id(raw_series_id):
                self._send_error_json(
                    HTTPStatus.BAD_REQUEST,
                    "Invalid seriesId. Must be digits only or 'synthetic-demo'.",
                )
                return

            selected_map = (query.get("map") or [""])[0].strip() or None
            if selected_map is not None and not validate_map_name(selected_map):
                self._send_error_json(
                    HTTPStatus.BAD_REQUEST,
                    "Invalid map parameter.",
                )
                return

            try:
                payload = state.analyze_payload(raw_series_id, selected_map)
            except (FileNotFoundError, LookupError) as exc:
                self._send_error_json(HTTPStatus.NOT_FOUND, str(exc))
                return
            except ValueError as exc:
                self._send_error_json(HTTPStatus.BAD_REQUEST, str(exc))
                return
            except Exception as exc:  # pragma: no cover - defensive runtime guard
                self._send_error_json(
                    HTTPStatus.INTERNAL_SERVER_ERROR,
                    f"Analysis failed: {exc}",
                )
                return

            self._send_json(payload)
            return

        if path.startswith("/api/"):
            self._send_error_json(HTTPStatus.NOT_FOUND, f"Unknown API endpoint: {path}")
            return

        self._serve_static(path)

    def _serve_static(self, req_path: str) -> None:
        dist_dir = self.server.app_state.dist_dir
        if not dist_dir.is_dir():
            self._send_error_json(
                HTTPStatus.NOT_FOUND,
                "Frontend build (frontend/dist) not found. Run `npm run dev` or `npm run build`.",
            )
            return

        decoded = unquote(req_path)
        if "\x00" in decoded:
            self._send_error_json(HTTPStatus.BAD_REQUEST, "Invalid static path.")
            return

        rel = decoded.lstrip("/")
        if not rel:
            rel = "index.html"

        try:
            candidate = (dist_dir / rel).resolve()
            candidate.relative_to(dist_dir)
            is_regular_file = candidate.is_file()
        except ValueError:
            self._send_error_json(HTTPStatus.FORBIDDEN, "Path traversal denied.")
            return
        except OSError:
            self._send_error_json(HTTPStatus.BAD_REQUEST, "Invalid static path.")
            return

        if not is_regular_file:
            # SPA fallback to index.html for client-side routes
            try:
                index_file = (dist_dir / "index.html").resolve()
                index_file.relative_to(dist_dir)
                if not index_file.is_file():
                    self._send_error_json(HTTPStatus.NOT_FOUND, "Static asset not found.")
                    return
                candidate = index_file
            except (ValueError, OSError):
                self._send_error_json(HTTPStatus.NOT_FOUND, "Static asset not found.")
                return

        mime_type, _enc = mimetypes.guess_type(str(candidate))
        content_type = mime_type or "application/octet-stream"
        try:
            data = candidate.read_bytes()
        except OSError:
            self._send_error_json(HTTPStatus.NOT_FOUND, "Static asset unreadable.")
            return
        self.send_response(HTTPStatus.OK)
        self._send_cors_headers()
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def create_server(
    host: str = "127.0.0.1",
    port: int = 8040,
    data_dir: Path | str | None | object = _UNSET,
    dist_dir: Path | None = None,
    quiet: bool = False,
) -> ValkyrieHTTPServer:
    """Create a configured ValkyrieHTTPServer instance."""
    state = AppState(data_dir=data_dir, dist_dir=dist_dir)
    return ValkyrieHTTPServer((host, port), state=state, quiet=quiet)


def main() -> None:
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8040"))
    server = create_server(host=host, port=port)
    st = server.app_state
    print(
        f"[valkyrie-backend] listening on http://{host}:{port} "
        f"(mode={st.mode}, indexed={st.indexed_series_count}, "
        f"local={st.local_series_count}, zstd={st.zstd_available})",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[valkyrie-backend] shutting down...", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
