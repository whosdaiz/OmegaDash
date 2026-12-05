"""Omega install paths and loot history for OmegaDash."""

from __future__ import annotations

import json
import sqlite3
import sys
import threading
import time
from pathlib import Path
from typing import Any


def _frozen() -> bool:
    return bool(getattr(sys, "frozen", False))


def bundle_dir() -> Path:
    """Packaged HTML / icons. One-file builds unpack here for the process lifetime."""
    if _frozen():
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            return Path(meipass)
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def data_dir() -> Path:
    """Writable files (sqlite, secrets, settings). Next to the exe when frozen."""
    if _frozen():
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


BUNDLE_DIR = bundle_dir()
APP_DIR = data_dir()
DB_PATH = APP_DIR / "omegadash.sqlite"
OMEGA_ROOT_FILE = APP_DIR / "omega-root.json"
LOOT_HISTORY_MAX = 200

_lock = threading.Lock()
_omega_root: Path | None = None


def _valid_omega_root(value: object) -> Path | None:
    text = str(value or "").strip().strip('"')
    if not text:
        return None
    try:
        path = Path(text).expanduser().resolve()
    except (OSError, RuntimeError):
        return None
    if not path.is_dir():
        return None
    return path


def looks_like_omega_install(path: Path | None) -> bool:
    """True for Omega's solution folder (resources + scripts), not the constellation root."""
    if path is None:
        return False
    try:
        base = Path(path).expanduser().resolve()
    except (OSError, RuntimeError):
        return False
    try:
        if not base.is_dir():
            return False
        if (base / "resources").is_dir() and (base / "scripts").is_dir():
            return True
    except OSError:
        return False
    return False


def omega_root() -> Path | None:
    return _omega_root


def load_omega_root() -> Path | None:
    global _omega_root
    if _omega_root is not None and _omega_root.is_dir():
        return _omega_root
    try:
        if OMEGA_ROOT_FILE.is_file():
            raw = json.loads(OMEGA_ROOT_FILE.read_text(encoding="utf-8"))
            directory = raw.get("directory") if isinstance(raw, dict) else None
            path = _valid_omega_root(directory)
            if path:
                _omega_root = path
                return path
    except (OSError, json.JSONDecodeError):
        pass
    return _omega_root


def set_omega_root(value: object) -> Path | None:
    global _omega_root
    path = _valid_omega_root(value)
    if path is None:
        return _omega_root
    _omega_root = path
    try:
        OMEGA_ROOT_FILE.write_text(
            json.dumps({"directory": str(path)}, indent=2),
            encoding="utf-8",
        )
    except OSError:
        pass
    return path


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db() -> None:
    with _lock:
        conn = _connect()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS loot_rolls (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    rolled_at INTEGER NOT NULL,
                    simulate INTEGER NOT NULL DEFAULT 0,
                    success INTEGER NOT NULL DEFAULT 1,
                    message TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_loot_rolled ON loot_rolls(rolled_at DESC);
                """
            )
            conn.commit()
        finally:
            conn.close()


def record_loot_roll(simulate: bool, success: bool, message: str) -> None:
    now = int(time.time())
    with _lock:
        conn = _connect()
        try:
            conn.execute(
                "INSERT INTO loot_rolls (rolled_at, simulate, success, message) VALUES (?, ?, ?, ?)",
                (now, 1 if simulate else 0, 1 if success else 0, str(message or "")),
            )
            conn.execute(
                """
                DELETE FROM loot_rolls WHERE id NOT IN (
                    SELECT id FROM (
                        SELECT id FROM loot_rolls ORDER BY rolled_at DESC, id DESC LIMIT ?
                    )
                )
                """,
                (LOOT_HISTORY_MAX,),
            )
            conn.commit()
        finally:
            conn.close()


def list_loot_rolls(limit: int = 80) -> list[dict[str, Any]]:
    with _lock:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT id, rolled_at, simulate, success, message FROM loot_rolls ORDER BY rolled_at DESC, id DESC LIMIT ?",
                (max(1, min(limit, LOOT_HISTORY_MAX)),),
            ).fetchall()
        finally:
            conn.close()
    return [
        {
            "id": row["id"],
            "rolledAt": row["rolled_at"],
            "simulate": bool(row["simulate"]),
            "success": bool(row["success"]),
            "message": row["message"] or "",
        }
        for row in rows
    ]
