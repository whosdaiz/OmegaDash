"""Native desktop launcher for the OmegaDash Constelia dashboard."""

from __future__ import annotations

import base64
import ctypes
import hashlib
import hmac
import json
import os
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path
from tkinter import filedialog, Tk
from typing import Any

if sys.platform == "win32":
    from ctypes import wintypes
    _webview2_quiet = "--disable-logging --log-level=3 --disable-breakpad"
    _webview2_args = os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "")
    if "--log-level=3" not in _webview2_args:
        os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = f"{_webview2_args} {_webview2_quiet}".strip()

import sqlite3

import webview

import cs2_inventory
import leetify
import telemetry

_CHROMIUM_CONSOLE_NOISE = (
    "Chrome_WidgetWin_0",
    "window_impl.cc",
    "Failed to unregister class",
)

def _patch_webview2_quiet_args() -> None:
    """pywebview overwrites AdditionalBrowserArguments; append Chromium quiet flags."""
    if sys.platform != "win32":
        return
    try:
        from webview.platforms.edgechromium import EdgeChrome
    except Exception:
        return
    orig = EdgeChrome.__init__
    extra = " --disable-logging --log-level=3 --disable-breakpad --disable-gpu-logging"
    if getattr(orig, "_omega_quiet", False):
        return

    def wrapped(self, form, window, cache_dir):
        orig(self, form, window, cache_dir)
        try:
            props = self.webview.CreationProperties
            args = str(getattr(props, "AdditionalBrowserArguments", None) or "")
            if "--disable-logging" not in args:
                props.AdditionalBrowserArguments = (args + extra).strip()
                self.webview.CreationProperties = props
        except Exception:
            pass

    wrapped._omega_quiet = True
    EdgeChrome.__init__ = wrapped


def _filter_chromium_stderr() -> None:
    """WebView2 child processes write Chromium logs to the inherited Win32 stderr."""
    if sys.platform != "win32":
        return
    try:
        import msvcrt
    except ImportError:
        return
    kernel32 = ctypes.windll.kernel32
    kernel32.SetStdHandle.argtypes = [wintypes.DWORD, wintypes.HANDLE]
    kernel32.SetStdHandle.restype = wintypes.BOOL
    kernel32.SetHandleInformation.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD]
    kernel32.SetHandleInformation.restype = wintypes.BOOL
    std_error = ctypes.c_uint32(-12 & 0xFFFFFFFF)
    try:
        read_fd, write_fd = os.pipe()
        write_handle = wintypes.HANDLE(msvcrt.get_osfhandle(write_fd))
        kernel32.SetHandleInformation(write_handle, 1, 1)
        if not kernel32.SetStdHandle(std_error, write_handle):
            os.close(read_fd)
            os.close(write_fd)
            return
    except OSError:
        return

    def _pump() -> None:
        leftover = ""
        out = getattr(sys, "__stderr__", None) or sys.stderr
        while True:
            try:
                chunk = os.read(read_fd, 4096)
            except OSError:
                break
            if not chunk:
                break
            leftover += chunk.decode("utf-8", "replace")
            while "\n" in leftover:
                line, leftover = leftover.split("\n", 1)
                if any(token in line for token in _CHROMIUM_CONSOLE_NOISE):
                    continue
                try:
                    out.write(line + "\n")
                    out.flush()
                except Exception:
                    pass

    threading.Thread(target=_pump, name="omega-stderr", daemon=True).start()


_patch_webview2_quiet_args()

BUNDLE_DIR = telemetry.BUNDLE_DIR
APP_DIR = telemetry.APP_DIR
APP_TITLE = "OmegaDash"
CONSTELIA_API = "https://constelia.ai/api.php"
STEAM64_BASE = 76561197960265728
SETTINGS_PATH = APP_DIR / "omega-settings.json"
SECRETS_PATH = APP_DIR / "omega-secrets.json"
WINDOW_STATE_PATH = APP_DIR / "omega-window.json"
SECRET_NAMES = ("constelia",)
MAX_SECRET_LEN = 8192
CONSTELIA_KEY_MIN_LEN = 560
# Shown in the shared API keys dialog next to the CSFloat and Leetify rows.
# Same shape cs2_inventory._key_rows() produces, so the dialog needs no
# special case; this key just lives in omega-secrets.json instead.
CONSTELIA_KEY_META = {
    "label": "Constelia",
    "use": "Required for scripts, profile, loot, quests, XP and the forum.",
    "url": "https://constelia.ai/",
    "where": "constelia.ai, your member panel",
    "danger": "Scripts, profile, loot and the forum stop working until you add it again.",
}
OMEGA_EXE_NAME = "fantasy.earthbound.exe"
_OMEGA_DIR: Path | None = None
_MEMBER_DIR: Path | None = None
SECRETS_FORMAT = 2
# Mixed into DPAPI entropy and the Linux/macOS KDF. Changing this would make
# existing encrypted keys unreadable.
_SECRETS_ENTROPY = b"OmegaAim.secrets.v2.dpapi.2026"
_CRYPTPROTECT_UI_FORBIDDEN = 0x01
_SECRETS_NONCE_LEN = 16
_SECRETS_TAG_LEN = 32
_SECRETS_LOCK = threading.Lock()
_SECRETS_MEM: dict[str, str] | None = None
DEFAULT_WINDOW = {"width": 1440, "height": 920}
MIN_WINDOW = {"width": 980, "height": 680}
FORUM_LINKS = {
    "conversations": "https://constelia.ai/forums/index.php?direct-messages/",
    "alerts": "https://constelia.ai/forums/index.php?account/alerts",
}
_QUIT_LOCK = threading.Lock()
_QUIT_STARTED = False
WEBVIEW_DATA_DIR = APP_DIR / "webview-data"

# --- menu hotkey ---------------------------------------------------------
# Insert shows/hides the dashboard over a fullscreen game and hands the cursor
# back, so the window can be used without alt-tabbing out of the game.
MENU_HOTKEY_DEFAULT = "insert"
VK_LBUTTON = 0x01
VK_RBUTTON = 0x02
VK_MBUTTON = 0x04
VK_XBUTTON1 = 0x05
VK_XBUTTON2 = 0x06
VK_INSERT = 0x2D
_menu_lock = threading.Lock()
_menu_visible = True
_menu_was_zoomed = False
_menu_game_hwnd = 0
_menu_hotkey_vk = VK_INSERT
_menu_hotkey_name = MENU_HOTKEY_DEFAULT
_menu_always_on_top = True
# Set while the Settings page is waiting for a key, so rebinding to the current
# hotkey does not also hide the window.
_menu_capturing = False
_MENU_STOP = threading.Event()


if sys.platform == "win32":
    class _DATA_BLOB(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_ubyte))]
else:
    _DATA_BLOB = None  # type: ignore[misc, assignment]


_crypt32 = None
_kernel32 = None


def _secrets_dlls():
    global _crypt32, _kernel32
    if sys.platform != "win32":
        raise OSError("API key encryption requires Windows")
    if _crypt32 is None:
        crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
        crypt32.CryptProtectData.argtypes = [
            ctypes.POINTER(_DATA_BLOB),
            wintypes.LPCWSTR,
            ctypes.POINTER(_DATA_BLOB),
            ctypes.c_void_p,
            ctypes.c_void_p,
            wintypes.DWORD,
            ctypes.POINTER(_DATA_BLOB),
        ]
        crypt32.CryptProtectData.restype = wintypes.BOOL
        crypt32.CryptUnprotectData.argtypes = [
            ctypes.POINTER(_DATA_BLOB),
            ctypes.POINTER(wintypes.LPWSTR),
            ctypes.POINTER(_DATA_BLOB),
            ctypes.c_void_p,
            ctypes.c_void_p,
            wintypes.DWORD,
            ctypes.POINTER(_DATA_BLOB),
        ]
        crypt32.CryptUnprotectData.restype = wintypes.BOOL
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.LocalFree.argtypes = [ctypes.c_void_p]
        kernel32.LocalFree.restype = ctypes.c_void_p
        _crypt32, _kernel32 = crypt32, kernel32
    return _crypt32, _kernel32


def _dpapi_blob(data: bytes) -> tuple[_DATA_BLOB, Any]:
    buf = ctypes.create_string_buffer(data, len(data))
    blob = _DATA_BLOB(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_ubyte)))
    return blob, buf


def _dpapi_protect(data: bytes) -> bytes:
    if not data:
        return b""
    crypt32, kernel32 = _secrets_dlls()
    blob_in, keep_in = _dpapi_blob(data)
    blob_ent, keep_ent = _dpapi_blob(_SECRETS_ENTROPY)
    blob_out = _DATA_BLOB()
    if not crypt32.CryptProtectData(
        ctypes.byref(blob_in),
        "OmegaDash",
        ctypes.byref(blob_ent),
        None,
        None,
        _CRYPTPROTECT_UI_FORBIDDEN,
        ctypes.byref(blob_out),
    ):
        raise OSError(ctypes.get_last_error() or "CryptProtectData failed")
    try:
        return ctypes.string_at(blob_out.pbData, blob_out.cbData)
    finally:
        if blob_out.pbData:
            kernel32.LocalFree(blob_out.pbData)
        _ = keep_in, keep_ent


def _dpapi_unprotect(data: bytes) -> bytes:
    if not data:
        return b""
    crypt32, kernel32 = _secrets_dlls()
    blob_in, keep_in = _dpapi_blob(data)
    blob_ent, keep_ent = _dpapi_blob(_SECRETS_ENTROPY)
    blob_out = _DATA_BLOB()
    if not crypt32.CryptUnprotectData(
        ctypes.byref(blob_in),
        None,
        ctypes.byref(blob_ent),
        None,
        None,
        _CRYPTPROTECT_UI_FORBIDDEN,
        ctypes.byref(blob_out),
    ):
        raise OSError(ctypes.get_last_error() or "CryptUnprotectData failed")
    try:
        return ctypes.string_at(blob_out.pbData, blob_out.cbData)
    finally:
        if blob_out.pbData:
            kernel32.LocalFree(blob_out.pbData)
        _ = keep_in, keep_ent


def _host_fingerprint() -> bytes:
    parts: list[bytes] = []
    uid = getattr(os, "getuid", None)
    if callable(uid):
        parts.append(str(int(uid())).encode("ascii"))
    else:
        parts.append((os.getenv("USERNAME") or os.getenv("USER") or "user").encode("utf-8"))
    for path in (Path("/etc/machine-id"), Path("/var/lib/dbus/machine-id")):
        try:
            text = path.read_text(encoding="ascii").strip()
        except OSError:
            continue
        if text:
            parts.append(text.encode("ascii"))
            break
    else:
        try:
            parts.append((socket.gethostname() or "host").encode("utf-8"))
        except OSError:
            parts.append(b"host")
    return b"|".join(parts)


def _local_secret_key(salt: bytes) -> bytes:
    material = _SECRETS_ENTROPY + b"|" + _host_fingerprint()
    try:
        return hashlib.scrypt(material, salt=salt, n=16384, r=8, p=1, dklen=32)
    except (ValueError, TypeError, OSError):
        return hashlib.pbkdf2_hmac("sha256", material, salt, 200_000, dklen=32)


def _local_protect(data: bytes, key: bytes) -> bytes:
    nonce = os.urandom(_SECRETS_NONCE_LEN)
    stream = hashlib.shake_256(key + b"\x00" + nonce).digest(len(data))
    cipher = bytes(a ^ b for a, b in zip(data, stream))
    tag = hmac.new(key, b"omegadash.v2.local|" + nonce + cipher, hashlib.sha256).digest()
    return nonce + tag + cipher


def _local_unprotect(blob: bytes, key: bytes) -> bytes:
    need = _SECRETS_NONCE_LEN + _SECRETS_TAG_LEN
    if len(blob) < need:
        raise ValueError("truncated secret")
    nonce = blob[:_SECRETS_NONCE_LEN]
    tag = blob[_SECRETS_NONCE_LEN:need]
    cipher = blob[need:]
    expect = hmac.new(key, b"omegadash.v2.local|" + nonce + cipher, hashlib.sha256).digest()
    if not hmac.compare_digest(tag, expect):
        raise ValueError("bad secret mac")
    stream = hashlib.shake_256(key + b"\x00" + nonce).digest(len(cipher))
    return bytes(a ^ b for a, b in zip(cipher, stream))


def _encode_secret(value: str, key: bytes | None = None) -> str:
    raw = value.encode("utf-8")
    blob = _local_protect(raw, key) if key is not None else _dpapi_protect(raw)
    return base64.b64encode(blob).decode("ascii")


def _decode_secret(value: str, enc: str, key: bytes | None = None) -> str:
    raw = base64.b64decode(value.encode("ascii"))
    if enc == "local":
        if not key:
            raise ValueError("missing local key")
        text = _local_unprotect(raw, key)
    elif enc == "dpapi":
        text = _dpapi_unprotect(raw)
    else:
        raise ValueError("unknown secret encoding")
    return text.decode("utf-8")


def _plain_secrets_from(parsed: dict) -> dict[str, str]:
    out: dict[str, str] = {}
    for name in SECRET_NAMES:
        value = str(parsed.get(name) or "").strip()
        if value:
            out[name] = value[:MAX_SECRET_LEN]
    return out


def _decrypt_secret_map(parsed: dict) -> dict[str, str]:
    blob = parsed.get("secrets")
    if not isinstance(blob, dict):
        return {}
    enc = str(parsed.get("enc") or "")
    key = None
    if enc == "local":
        try:
            salt = base64.b64decode(str(parsed.get("salt") or "").encode("ascii"))
        except (ValueError, TypeError):
            return {}
        if len(salt) < 16:
            return {}
        key = _local_secret_key(salt)
    out: dict[str, str] = {}
    for name in SECRET_NAMES:
        value = str(blob.get(name) or "").strip()
        if not value:
            continue
        try:
            text = _decode_secret(value, enc, key).strip()[:MAX_SECRET_LEN]
        except (OSError, ValueError, UnicodeDecodeError, TypeError):
            continue
        if text:
            out[name] = text
    return out


def _secrets_payload(secrets: dict[str, str]) -> dict[str, Any]:
    encoded: dict[str, str] = {}
    if sys.platform == "win32":
        for name in SECRET_NAMES:
            value = str(secrets.get(name) or "").strip()[:MAX_SECRET_LEN]
            if value:
                encoded[name] = _encode_secret(value)
        return {"v": SECRETS_FORMAT, "enc": "dpapi", "secrets": encoded}
    salt = os.urandom(16)
    key = _local_secret_key(salt)
    for name in SECRET_NAMES:
        value = str(secrets.get(name) or "").strip()[:MAX_SECRET_LEN]
        if value:
            encoded[name] = _encode_secret(value, key)
    return {
        "v": SECRETS_FORMAT,
        "enc": "local",
        "salt": base64.b64encode(salt).decode("ascii"),
        "secrets": encoded,
    }


def _write_secrets_file(payload: dict[str, Any]) -> None:
    tmp = SECRETS_PATH.with_name(SECRETS_PATH.name + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    if sys.platform != "win32":
        os.chmod(tmp, 0o600)
    tmp.replace(SECRETS_PATH)
    if sys.platform != "win32":
        try:
            os.chmod(SECRETS_PATH, 0o600)
        except OSError:
            pass


def _load_secrets() -> dict[str, str]:
    with _SECRETS_LOCK:
        global _SECRETS_MEM
        if _SECRETS_MEM is not None:
            return dict(_SECRETS_MEM)
        out: dict[str, str] = {}
        migrate = False
        try:
            if SECRETS_PATH.is_file():
                parsed = json.loads(SECRETS_PATH.read_text(encoding="utf-8"))
                if isinstance(parsed, dict):
                    enc = parsed.get("enc")
                    if parsed.get("v") == SECRETS_FORMAT and enc in ("dpapi", "local"):
                        out = _decrypt_secret_map(parsed)
                    else:
                        out = _plain_secrets_from(parsed)
                        migrate = bool(out)
        except (OSError, json.JSONDecodeError):
            out = {}
        if migrate:
            try:
                _write_secrets_file(_secrets_payload(out))
            except OSError:
                pass
        _SECRETS_MEM = out
        return dict(out)


def _save_secrets(secrets: dict[str, str]) -> None:
    clean = {name: str(secrets[name]).strip()[:MAX_SECRET_LEN] for name in SECRET_NAMES if secrets.get(name)}
    payload = _secrets_payload(clean)
    with _SECRETS_LOCK:
        global _SECRETS_MEM
        _write_secrets_file(payload)
        _SECRETS_MEM = clean


def _secret(name: str) -> str:
    return _load_secrets().get(name, "")


def _mask_secret(value: str) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    if len(text) <= 4:
        return "••••"
    return f"••••{text[-4:]}"


def _constelia_key() -> str:
    key = _secret("constelia")
    if not key:
        raise FileNotFoundError("Constelia API key is not set")
    return key


def _as_steam64(value: object) -> str:
    text = str(value or "").strip()
    if text.isdigit() and text.startswith("7656119") and len(text) >= 17:
        return text
    if text.isdigit() and 1 <= len(text) <= 16:
        try:
            account = int(text)
        except ValueError:
            return ""
        if 0 < account < STEAM64_BASE:
            return str(account + STEAM64_BASE)
        return ""
    steam2 = re.match(r"^STEAM_[0-5]:([01]):(\d+)$", text, re.I)
    if steam2:
        y, z = int(steam2.group(1)), int(steam2.group(2))
        return str(z * 2 + y + STEAM64_BASE)
    steam3 = re.search(r"\[U:1:(\d+)\]", text, re.I)
    if steam3:
        return _as_steam64(steam3.group(1))
    return ""


def _steam_account_rows(raw: object) -> list[dict[str, Any]]:
    if isinstance(raw, dict):
        if any(key in raw for key in ("steamid", "steam_id", "id", "login", "name")):
            return [raw]
        return [row for row in raw.values() if isinstance(row, dict)]
    if isinstance(raw, list):
        return [row for row in raw if isinstance(row, dict)]
    return []


def _member_steam64(raw: dict[str, Any] | None) -> str:
    if not isinstance(raw, dict):
        return ""
    steam = raw.get("steam")
    if isinstance(steam, dict):
        sid = _as_steam64(steam.get("id") or steam.get("steamid") or steam.get("steam_id"))
        if sid:
            return sid
        rows = _steam_account_rows(steam)
    elif isinstance(steam, list):
        rows = _steam_account_rows(steam)
    else:
        rows = []
    for key in ("steam_accounts", "steamAccounts", "accounts"):
        if rows:
            break
        rows = _steam_account_rows(raw.get(key))
    best = ""
    best_login = -1
    for row in rows:
        sid = _as_steam64(row.get("steamid") or row.get("steam_id") or row.get("id"))
        if not sid:
            continue
        try:
            last = int(row.get("last_login") or 0)
        except (TypeError, ValueError):
            last = 0
        if last >= best_login:
            best = sid
            best_login = last
    if best:
        return best
    return _as_steam64(raw.get("steamid") or raw.get("steam_id") or raw.get("steam"))


def _api_key_status() -> dict[str, dict[str, str | bool | int]]:
    secrets = _load_secrets()
    return {
        name: {
            "set": bool(secrets.get(name)),
            "hint": _mask_secret(secrets.get(name, "")),
            "length": len(secrets.get(name, "")),
        }
        for name in SECRET_NAMES
    }


def _constelia_key_row() -> dict[str, Any]:
    value = _secret("constelia")
    return {
        "name": "constelia",
        **CONSTELIA_KEY_META,
        "set": bool(value),
        "masked": _mask_secret(value),
        "valid": bool(value),
        "unverified": False,
    }


def _merged_key_rows() -> list[dict[str, Any]]:
    """The Constelia key first, then the CS2 tabs' own keys."""
    rows = [_constelia_key_row()]
    try:
        rows.extend(cs2_inventory.keys().get("keys") or [])
    except Exception:
        pass
    return rows


def _store_constelia_key(text: str) -> str:
    """Save or clear the Constelia key. Returns an error message, or "" on success."""
    if text and len(text) < CONSTELIA_KEY_MIN_LEN:
        return (
            f"Constelia key looks truncated ({len(text)} characters). "
            "Paste the full key, then save."
        )
    if len(text) > MAX_SECRET_LEN:
        return "That key is too long"
    secrets = _load_secrets()
    if text:
        secrets["constelia"] = text
    else:
        secrets.pop("constelia", None)
    try:
        _save_secrets(secrets)
    except OSError:
        return "Could not encrypt the key"
    if text:
        try:
            _public_member(_constelia_post("getMember", {"include_hidden": ""}))
        except (FileNotFoundError, OSError, ValueError, urllib.error.URLError, json.JSONDecodeError):
            pass
        _ensure_omega_dir()
    return ""


def _http_error_message(exc: urllib.error.HTTPError, fallback: str) -> str:
    raw = exc.read().decode("utf-8", errors="replace")
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        data = None
    if isinstance(data, dict):
        detail = str(data.get("message") or data.get("error") or "").strip()
        if isinstance(data.get("error"), dict):
            detail = str(data["error"].get("message") or detail).strip()
        if detail:
            return f"{fallback} ({exc.code}): {detail}"
    return f"{fallback} ({exc.code})"


def _public_widget(raw: dict) -> dict:
    steam = raw.get("steam") if isinstance(raw.get("steam"), dict) else {}
    rank = raw.get("rank") if isinstance(raw.get("rank"), dict) else {}
    session = raw.get("session") if isinstance(raw.get("session"), dict) else {}
    astrology = raw.get("astrology") if isinstance(raw.get("astrology"), dict) else {}
    loot = raw.get("loot") if isinstance(raw.get("loot"), dict) else {}
    return {
        "rank": {"name": rank.get("name"), "progress": rank.get("progress")},
        "astrology": {
            "sign": astrology.get("sign"),
            "xp": astrology.get("xp"),
            "gain": astrology.get("gain"),
        },
        "protection": raw.get("protection"),
        "session": {
            "frozen": bool(session.get("frozen")),
            "last_activity": session.get("last_activity"),
        },
        "steam": {
            "id": _as_steam64(steam.get("id")) or str(steam.get("id") or ""),
            "persona": steam.get("persona") or "",
        },
        "discord": str(raw.get("discord") or ""),
        "loot": {
            "last_roll": loot.get("last_roll"),
            "can_roll": bool(loot.get("can_roll")),
            "next_roll": loot.get("next_roll"),
        },
    }


def _safe_avatar(url: object) -> str:
    if not isinstance(url, str):
        return ""
    if url.startswith("https://constelia.ai/") or url.startswith("https://i.constelia.ai/"):
        return url
    return ""


LIBRARY_CATEGORY_KEYS = {"dependency/library", "dependancy/library"}
_ENCYCLOPEDIA = {"at": 0.0, "items": [], "library_ids": set()}
_ENCYCLOPEDIA_LOCK = threading.Lock()
ENCYCLOPEDIA_TTL = 15 * 60
_COMMUNITY = {"at": 0.0, "by_id": {}, "users": {}, "leaderboard": [], "software": {}}
_COMMUNITY_LOCK = threading.Lock()
COMMUNITY_TTL = 15 * 60


def _as_script_id(value: object) -> int | None:
    try:
        n = int(value)
    except (TypeError, ValueError):
        return None
    return n if n > 0 else None


def _is_library_category(names: object) -> bool:
    if not isinstance(names, list):
        return False
    for name in names:
        key = "".join(str(name or "").lower().split())
        if key in LIBRARY_CATEGORY_KEYS:
            return True
    return False


def _clip_setting(value: object) -> Any:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value
    if value is None:
        return None
    if isinstance(value, dict):
        return {str(key): _clip_setting(val) for key, val in list(value.items())[:48]}
    if isinstance(value, list):
        return [_clip_setting(item) for item in value[:48]]
    text = str(value)
    if len(text) > 240:
        return text[:237] + "..."
    return text


def _omega_configs(raw: dict) -> dict[str, dict]:
    configuration = raw.get("configuration")
    omega = configuration.get("omega") if isinstance(configuration, dict) else None
    if not isinstance(omega, dict):
        return {}
    out: dict[str, dict] = {}
    for name, cfg in omega.items():
        if not isinstance(cfg, dict):
            continue
        out[str(name).strip().lower()] = {
            "name": str(name),
            "enabled": None if "enabled" not in cfg else bool(cfg.get("enabled")),
            "settings": {str(key): _clip_setting(val) for key, val in cfg.items()},
        }
    return out


def _script_name_aliases(name: str) -> set[str]:
    base = str(name or "").strip().lower()
    if not base:
        return set()
    aliases = {base}
    if base.endswith(".lua"):
        aliases.add(base[:-4])
    else:
        aliases.add(base + ".lua")
    return aliases


def _member_configuration(raw: dict) -> dict:
    cfg = raw.get("configuration")
    if isinstance(cfg, str):
        try:
            cfg = json.loads(cfg)
        except json.JSONDecodeError as exc:
            raise ValueError("Cloud configuration is not valid JSON") from exc
    if cfg is None:
        return {}
    if not isinstance(cfg, dict):
        raise ValueError("Cloud configuration is invalid")
    return cfg


def _installed_script_name(raw: dict, script_id: int | None) -> str:
    if script_id is None:
        return ""
    data = raw.get("scripts_data")
    if not isinstance(data, dict):
        return ""
    for entry in data.values():
        if not isinstance(entry, dict):
            continue
        if _as_script_id(entry.get("id")) == script_id:
            return str(entry.get("name") or "")
    return ""


def _find_omega_script_key(omega: dict, *names: str) -> str | None:
    aliases: set[str] = set()
    for name in names:
        aliases |= _script_name_aliases(name)
    if not aliases:
        return None
    for key in omega:
        if str(key).strip().lower() in aliases:
            return key if isinstance(key, str) else str(key)
    return None


def _json_setting(value: object, depth: int = 0) -> Any:
    if depth > 6:
        raise ValueError("Config value is too nested")
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if value != value or value in (float("inf"), float("-inf")):
            raise ValueError("Config number is invalid")
        return value
    if value is None:
        return None
    if isinstance(value, str):
        if len(value) > 8000:
            raise ValueError("Config text is too long")
        return value
    if isinstance(value, dict):
        if len(value) > 48:
            raise ValueError("Config object is too large")
        return {str(key): _json_setting(val, depth + 1) for key, val in list(value.items())[:48]}
    if isinstance(value, list):
        if len(value) > 48:
            raise ValueError("Config list is too large")
        return [_json_setting(item, depth + 1) for item in value[:48]]
    raise ValueError("Config value is invalid")


def _incoming_settings(raw: object) -> dict[str, Any]:
    if not isinstance(raw, dict) or isinstance(raw, list):
        raise ValueError("Invalid script settings")
    if len(raw) > 128:
        raise ValueError("Too many config fields")
    out: dict[str, Any] = {}
    for key, val in list(raw.items())[:128]:
        name = str(key).strip()
        if not name or len(name) > 80:
            continue
        out[name] = _json_setting(val)
    if not out:
        raise ValueError("No config fields to save")
    return out


def _merge_script_settings(existing: dict, incoming: dict[str, Any]) -> dict:
    merged = dict(existing)
    for key, value in incoming.items():
        current = existing.get(key, None)
        if key in existing and _clip_setting(current) == value:
            continue
        if isinstance(current, bool):
            if not isinstance(value, bool):
                raise ValueError(f"{key} must be on or off")
            merged[key] = value
            continue
        if isinstance(current, int) and not isinstance(current, bool):
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ValueError(f"{key} must be a number")
            if isinstance(value, float) and not value.is_integer():
                merged[key] = float(value)
            else:
                merged[key] = int(value)
            continue
        if isinstance(current, float):
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ValueError(f"{key} must be a number")
            merged[key] = float(value)
            continue
        merged[key] = value
    return merged


def _omega_target(config: dict) -> dict:
    omega = config.get("omega")
    if isinstance(omega, dict):
        return omega
    return config


def _apply_script_config(raw: dict, script_id: int | None, name_hint: str, incoming: dict[str, Any]) -> dict:
    config = _member_configuration(raw)
    target = _omega_target(config)
    if not isinstance(target, dict):
        raise ValueError("Cloud configuration is invalid")
    installed = _installed_script_name(raw, script_id)
    key = _find_omega_script_key(target, installed, name_hint)
    if key is None:
        label = installed or name_hint or "script"
        raise ValueError(f"Could not find {label} in cloud config")
    current = target.get(key)
    if not isinstance(current, dict):
        current = {}
    target[key] = _merge_script_settings(current, incoming)
    return config


def _encyclopedia_state(force: bool = False) -> dict:
    with _ENCYCLOPEDIA_LOCK:
        now = time.time()
        if not force and _ENCYCLOPEDIA["items"] and now - _ENCYCLOPEDIA["at"] < ENCYCLOPEDIA_TTL:
            return {
                "items": _ENCYCLOPEDIA["items"],
                "library_ids": _ENCYCLOPEDIA["library_ids"],
            }
    try:
        items = _public_encyclopedia(_constelia_get("getEncyclopedia"))
    except (urllib.error.HTTPError, urllib.error.URLError, json.JSONDecodeError, OSError, ValueError):
        with _ENCYCLOPEDIA_LOCK:
            return {
                "items": _ENCYCLOPEDIA["items"],
                "library_ids": _ENCYCLOPEDIA["library_ids"],
            }
    library_ids = {
        item["id"]
        for item in items
        if item.get("id") is not None and _is_library_category(item.get("category_names"))
    }
    with _ENCYCLOPEDIA_LOCK:
        _ENCYCLOPEDIA["at"] = time.time()
        _ENCYCLOPEDIA["items"] = items
        _ENCYCLOPEDIA["library_ids"] = library_ids
        return {
            "items": _ENCYCLOPEDIA["items"],
            "library_ids": _ENCYCLOPEDIA["library_ids"],
        }


def _safe_forum(url: object) -> str:
    forum = str(url or "")
    if forum.startswith(("https://", "http://")):
        return forum
    return ""


_OMEGADASH_KINDS = frozenset({
    "toggle", "slider", "range", "input", "dropdown", "multidropdown",
    "keybind", "keybindm", "color", "curves",
    "boneselect", "bone_multi",
})
_OMEGADASH_KEY = re.compile(r"([A-Za-z_][\w]*)\s*=")
_OMEGADASH_IDENT = re.compile(r"[A-Za-z_][\w]*")


def _omegadash_table_body(source: str) -> str | None:
    match = re.search(r"(?:local\s+)?omegadash\s*=\s*\{", source, re.I)
    if not match:
        return None
    start = match.end()
    depth = 0
    in_str = None
    escape = False
    limit = min(len(source), start + 8000)
    for index in range(match.end() - 1, limit):
        ch = source[index]
        if in_str:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == in_str:
                in_str = None
            continue
        if ch in "'\"":
            in_str = ch
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return source[start:index]
    return None


def _lua_skip_ws(text: str, index: int) -> int:
    length = len(text)
    while index < length:
        ch = text[index]
        if ch in " \t\r\n,;":
            index += 1
            continue
        if text.startswith("--[[", index):
            end = text.find("]]", index + 4)
            index = length if end < 0 else end + 2
            continue
        if text.startswith("--", index):
            end = text.find("\n", index)
            index = length if end < 0 else end + 1
            continue
        break
    return index


def _lua_read_quoted(text: str, index: int) -> tuple[str | None, int]:
    quote = text[index]
    index += 1
    chars: list[str] = []
    escape = False
    while index < len(text):
        ch = text[index]
        if escape:
            chars.append(ch)
            escape = False
        elif ch == "\\":
            escape = True
        elif ch == quote:
            return "".join(chars), index + 1
        else:
            chars.append(ch)
        index += 1
    return None, index


def _lua_read_table(text: str, index: int) -> tuple[str | None, int]:
    depth = 0
    in_str = None
    escape = False
    start = index + 1
    for pos in range(index, len(text)):
        ch = text[pos]
        if in_str:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == in_str:
                in_str = None
            continue
        if ch in "'\"":
            in_str = ch
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[start:pos], pos + 1
    return None, index


def _iter_omegadash_entries(body: str):
    index = 0
    length = len(body)
    while index < length:
        index = _lua_skip_ws(body, index)
        if index >= length:
            break
        match = _OMEGADASH_KEY.match(body, index)
        if not match:
            index += 1
            continue
        key = match.group(1)
        index = _lua_skip_ws(body, match.end())
        if index >= length:
            break
        if body[index] in "'\"":
            value, index = _lua_read_quoted(body, index)
            if value is not None:
                yield key, "spec", value
            continue
        if body[index] == "{":
            inner, index = _lua_read_table(body, index)
            if inner is not None:
                yield key, "table", inner
            continue
        ident = _OMEGADASH_IDENT.match(body, index)
        if ident:
            yield key, "spec", ident.group(0)
            index = ident.end()
            continue
        index += 1


def _parse_slider_spec(rest: str, kind: str = "slider") -> dict[str, Any] | None:
    parts = [part.strip() for part in rest.split(",")]
    if len(parts) != 3 or not all(parts):
        return None
    integer = all("." not in part for part in parts)
    nums: list[float | int] = []
    for part in parts:
        try:
            nums.append(int(part) if integer else float(part))
        except ValueError:
            return None
    low, high, step = nums
    if not all(n == n and n not in (float("inf"), float("-inf")) for n in nums):
        return None
    if high < low or step <= 0:
        return None
    return {"kind": kind, "min": low, "max": high, "step": step, "integer": integer}


def _validate_omegadash_spec(raw: str) -> dict[str, Any] | None:
    text = str(raw or "").strip()
    if not text:
        return None
    kind, _, rest = text.partition("|")
    kind = kind.strip().lower()
    if kind not in _OMEGADASH_KINDS:
        return None
    if kind in ("slider", "range"):
        return _parse_slider_spec(rest, kind)
    if kind in ("dropdown", "multidropdown"):
        choices = [choice.strip() for choice in rest.split(",") if choice.strip()][:32]
        if not choices:
            return None
        return {"kind": kind, "choices": choices}
    if kind == "curves":
        choices = [choice.strip() for choice in rest.split(",") if choice.strip()][:32]
        return {"kind": kind, "choices": choices} if choices else {"kind": kind}
    return {"kind": kind}


def parse_omegadash_schema(source: object) -> dict[str, dict[str, Any]]:
    if not isinstance(source, str) or not source.strip():
        return {}
    text = source if len(source) <= 2_000_000 else source[:2_000_000]
    body = _omegadash_table_body(text)
    if not body:
        return {}
    out: dict[str, dict[str, Any]] = {}

    def add(name: str, spec: dict[str, Any] | None, section: str | None = None, tab: str | None = None) -> None:
        field = str(name or "").strip()
        if not spec or not field or len(field) > 80 or field in out:
            return
        extra: dict[str, str] = {}
        if section:
            extra["section"] = str(section)[:80]
        if tab:
            extra["tab"] = str(tab)[:80]
        out[field] = {**spec, **extra} if extra else spec

    def ingest(block: str, tab: str | None = None) -> None:
        for key, kind, value in _iter_omegadash_entries(block):
            if kind == "table" and key.lower() == "tabs" and tab is None:
                for tab_name, tab_kind, tab_body in _iter_omegadash_entries(value):
                    if tab_kind != "table" or not tab_name or len(tab_name) > 80:
                        continue
                    ingest(tab_body, tab_name)
                    if len(out) >= 128:
                        return
                continue
            if kind == "table" and key.lower() == "expandsection":
                for section, section_kind, section_body in _iter_omegadash_entries(value):
                    if section_kind != "table" or not section or len(section) > 80:
                        continue
                    for field, field_kind, field_value in _iter_omegadash_entries(section_body):
                        if field_kind != "spec":
                            continue
                        add(field, _validate_omegadash_spec(field_value), section, tab)
                        if len(out) >= 128:
                            return
                continue
            if kind == "spec":
                add(key, _validate_omegadash_spec(value), None, tab)
            if len(out) >= 128:
                return

    ingest(body)
    return out


def _omegadash_schema_maps(data: dict) -> tuple[dict[int, dict], dict[str, dict]]:
    by_id: dict[int, dict] = {}
    by_name: dict[str, dict] = {}
    for entry in data.values():
        if not isinstance(entry, dict):
            continue
        schema = parse_omegadash_schema(entry.get("script"))
        if not schema:
            continue
        sid = _as_script_id(entry.get("id"))
        if sid is not None:
            by_id[sid] = schema
        for alias in _script_name_aliases(str(entry.get("name") or "")):
            by_name[alias] = schema
    return by_id, by_name


def _public_cloud_entry(entry: dict, encyclopedia: dict | None = None) -> dict | None:
    sid = _as_script_id(entry.get("id"))
    if sid is None:
        return None
    notes = str(entry.get("update_notes") or "").strip()
    if len(notes) > 500:
        notes = notes[:497] + "..."
    forum = ""
    categories = []
    if isinstance(encyclopedia, dict):
        forum = _safe_forum(encyclopedia.get("forums"))
        categories = list(encyclopedia.get("category_names") or [])
    if not forum:
        forum = _safe_forum(entry.get("forums"))
    return {
        "id": sid,
        "name": str(entry.get("name") or ""),
        "author": str(entry.get("author") or ""),
        "last_update": entry.get("last_update"),
        "update_notes": notes,
        "forums": forum,
        "category_names": categories,
    }


def _split_installed_scripts(raw: dict) -> tuple[list[dict], list[dict]]:
    data = raw.get("scripts_data")
    if not isinstance(data, dict):
        data = {}
    state = _encyclopedia_state()
    index = {
        item["id"]: item
        for item in state["items"]
        if item.get("id") is not None
    }
    library_ids = state["library_ids"]
    scripts: list[dict] = []
    libs: list[dict] = []
    for entry in data.values():
        if not isinstance(entry, dict):
            continue
        sid = _as_script_id(entry.get("id"))
        item = _public_cloud_entry(entry, index.get(sid) if sid is not None else None)
        if not item:
            continue
        if item["id"] in library_ids:
            libs.append(item)
        else:
            scripts.append(item)
    omega = _omega_configs(raw)
    schemas_by_id, schemas_by_name = _omegadash_schema_maps(data)
    used = set()

    def apply_omega(item: dict) -> dict:
        key = str(item.get("name") or "").strip().lower()
        cfg = omega.get(key)
        if cfg:
            used.add(key)
            item["enabled"] = cfg["enabled"]
            item["settings"] = cfg["settings"]
        schema = schemas_by_id.get(item.get("id")) or schemas_by_name.get(key)
        if schema:
            item["uiSchema"] = schema
        return item

    encyclopedia_names = {
        str(item.get("name") or "").strip().lower()
        for item in state["items"]
        if str(item.get("name") or "").strip()
    }
    scripts = [apply_omega(item) for item in scripts]
    libs = [apply_omega(item) for item in libs]
    for cfg in omega.values():
        key = str(cfg["name"]).strip().lower()
        if key in used or key in encyclopedia_names:
            continue
        leftover = {
            "name": cfg["name"],
            "id": None,
            "author": "",
            "last_update": None,
            "update_notes": "",
            "forums": "",
            "category_names": [],
            "enabled": cfg["enabled"],
            "settings": cfg["settings"],
        }
        schema = schemas_by_name.get(key)
        if schema:
            leftover["uiSchema"] = schema
        scripts.append(leftover)
    scripts.sort(key=lambda item: (
        0 if item.get("id") is None else 1,
        item["name"].lower(),
    ))
    libs.sort(key=lambda item: (item["id"], item["name"].lower()))
    users = _community_users()
    if users:
        scripts = [_stamp_script_users(item, users) for item in scripts]
        libs = [_stamp_script_users(item, users) for item in libs]
    return scripts, libs


PROTECTION_NAMES = {
    0: "Standard (usermode)",
    1: "IPC/Zombie",
    2: "Kernel Mode Protection",
    3: "Minimum (Usermode)",
    4: "Minimum (Kernel)",
    5: "Rootlink",
}


def _parse_quests(raw: dict) -> list[dict]:
    rows = raw.get("quests") if isinstance(raw, dict) else None
    if not isinstance(rows, list):
        divination = raw.get("divination") if isinstance(raw, dict) else None
        rows = divination.get("quests") if isinstance(divination, dict) else None
    if not isinstance(rows, list):
        return []
    out: list[dict] = []
    for entry in rows:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get("quest_name") or "").strip()[:160]
        if not name:
            continue

        def _n(key: str, default: int = 0) -> int:
            try:
                return int(entry.get(key))
            except (TypeError, ValueError):
                return default

        goal = max(1, _n("quest_goal", 1) or 1)
        out.append({
            "id": max(0, _n("quest_id")),
            "name": name,
            "progress": max(0, _n("progress")),
            "goal": goal,
            "completed": bool(_n("is_completed")),
            "assigned": max(0, _n("assigned_time")),
            "expires": max(0, _n("expired_time")),
            "completedAt": max(0, _n("time_completed")),
            "reward": max(0, _n("quest_reward")),
            "rewardPaid": max(0, _n("reward_when_completed")),
            "assignedElapsed": str(entry.get("assigned_elapsed") or "").strip()[:48],
            "expiredElapsed": str(entry.get("expired_elapsed") or "").strip()[:48],
        })
        if len(out) >= 200:
            break
    return out


def _n_int(entry: dict, key: str, default: int = 0) -> int:
    try:
        return int(entry.get(key))
    except (TypeError, ValueError):
        return default


def _parse_session(raw: dict) -> dict:
    session = raw.get("session") if isinstance(raw, dict) else None
    if not isinstance(session, dict):
        return {}
    args = session.get("launch_args")
    launch = "" if args in (None, "") else str(args).strip()[:200]
    return {
        "started": max(0, _n_int(session, "time_started")),
        "expires": max(0, _n_int(session, "time_expire")),
        "frozen": bool(session.get("frozen")),
        "lastIp": str(session.get("last_ip") or "").strip()[:64],
        "software": str(session.get("software") or "").strip()[:32],
        "version": str(session.get("version") or "").strip()[:32],
        "directory": str(session.get("directory") or "").strip()[:320],
        "launchArgs": launch,
    }


def _parse_session_history(raw: dict) -> dict:
    hist = raw.get("session_history") if isinstance(raw, dict) else None
    if not isinstance(hist, dict):
        return {"successes": [], "fails": []}

    def _success(entry: dict) -> dict:
        return {
            "time": max(0, _n_int(entry, "time")),
            "started": max(0, _n_int(entry, "time_started")),
            "expires": max(0, _n_int(entry, "time_expire")),
            "ip": str(entry.get("ip_address") or "").strip()[:64],
            "software": str(entry.get("software") or "").strip()[:32],
            "version": str(entry.get("version") or "").strip()[:32],
            "directory": str(entry.get("directory") or "").strip()[:320],
            "elapsed": str(entry.get("elapsed") or "").strip()[:48],
        }

    def _fail(entry: dict) -> dict:
        return {
            "time": max(0, _n_int(entry, "time")),
            "ip": str(entry.get("ip_address") or "").strip()[:64],
            "software": str(entry.get("software") or "").strip()[:32],
            "version": str(entry.get("version") or "").strip()[:32],
            "directory": str(entry.get("directory") or "").strip()[:320],
            "reason": str(entry.get("reason") or "").strip()[:160],
            "elapsed": str(entry.get("elapsed") or "").strip()[:48],
        }

    successes = [_success(e) for e in (hist.get("successes") or []) if isinstance(e, dict)][:80]
    fails = [_fail(e) for e in (hist.get("fails") or []) if isinstance(e, dict)][:40]
    return {"successes": successes, "fails": fails}


def _parse_xp_history(raw: dict) -> list[dict]:
    rows = raw.get("xp_history") if isinstance(raw, dict) else None
    if not isinstance(rows, list):
        divination = raw.get("divination") if isinstance(raw, dict) else None
        rows = divination.get("xp_history") if isinstance(divination, dict) else None
    if not isinstance(rows, list):
        return []
    out: list[dict] = []
    for entry in rows:
        if not isinstance(entry, dict):
            continue
        reason = str(entry.get("reason") or "").strip()[:160]
        if not reason:
            continue
        out.append({
            "amount": _n_int(entry, "amount"),
            "time": max(0, _n_int(entry, "time")),
            "reason": reason,
        })
        if len(out) >= 200:
            break
    return out


def _public_member(raw: dict) -> dict:
    try:
        level = int(raw.get("protection"))
    except (TypeError, ValueError):
        level = None
    if level not in PROTECTION_NAMES:
        level = None
    name = str(raw.get("protection_name") or "").strip()
    if not name and level is not None:
        name = PROTECTION_NAMES[level]
    scripts, libs = _split_installed_scripts(raw)
    directory = _remember_omega_dir(_member_directory_value(raw))
    return {
        "username": str(raw.get("username") or ""),
        "avatar": _safe_avatar(raw.get("avatar")),
        "unread_conversations": int(raw.get("unread_conversations") or 0),
        "unread_alerts": int(raw.get("unread_alerts") or 0),
        "protection": level,
        "protection_name": name,
        "directory": directory,
        "steam64": _member_steam64(raw),
        "scripts": scripts,
        "libs": libs,
        "quests": _parse_quests(raw),
        "session": _parse_session(raw),
        "sessionHistory": _parse_session_history(raw),
        "xpHistory": _parse_xp_history(raw),
    }


def _prime_omega_dir() -> None:
    global _OMEGA_DIR, _MEMBER_DIR
    telemetry.load_omega_root()
    try:
        if _secret("constelia"):
            _public_member(_constelia_post("getMember", {"include_hidden": ""}))
    except (FileNotFoundError, OSError, ValueError, urllib.error.URLError, json.JSONDecodeError):
        pass
    if _OMEGA_DIR is not None and _looks_like_omega_root(_OMEGA_DIR):
        return
    root = telemetry.omega_root()
    if root and _looks_like_omega_root(root):
        _OMEGA_DIR = root
        return
    if root and _looks_like_omega_root(root / "omega"):
        if _MEMBER_DIR is None:
            declared = _omega_dir_from_value(root)
            if declared:
                _MEMBER_DIR = declared
        _remember_omega_dir(str(root / "omega"), from_member=False)
        return
    _ensure_omega_dir()


def _omega_dir_from_value(value: object) -> Path | None:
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


def _same_fs_path(left: Path | None, right: Path | None) -> bool:
    if left is None or right is None:
        return False
    try:
        return os.path.normcase(str(left.resolve())) == os.path.normcase(str(right.resolve()))
    except (OSError, RuntimeError):
        return False


def _looks_like_omega_root(path: Path | None) -> bool:
    return telemetry.looks_like_omega_install(path)


def _is_omega_payload_home(path: Path | None) -> bool:
    """Constellation root (earthbound + random 8-char exe) or nested omega/."""
    if path is None:
        return False
    try:
        base = Path(path).expanduser().resolve()
    except (OSError, RuntimeError):
        return False
    if _looks_like_omega_root(base) or _looks_like_omega_root(base / "omega"):
        return True
    if _omega_launcher(base) is not None:
        return True
    if _MEMBER_DIR is not None and _same_fs_path(base, _MEMBER_DIR):
        return True
    if _OMEGA_DIR is not None and _same_fs_path(base, _OMEGA_DIR.parent):
        return True
    return False


def _dev_omega_fallback() -> Path | None:
    fallback = APP_DIR.parent / "omega"
    return fallback if _looks_like_omega_root(fallback) else None


def _resolve_declared_omega_root(value: object) -> Path | None:
    path = _omega_dir_from_value(value)
    if path is None:
        return None
    chain = [path / "omega", path]
    name = path.name.lower()
    if name in {"resources", "scripts", "omegadash"}:
        chain.append(path.parent)
        chain.append(path.parent / "omega")
        if name == "omegadash":
            chain.append(path.parent.parent)
            chain.append(path.parent.parent / "omega")
    seen: set[str] = set()
    for cand in chain:
        try:
            resolved = cand.resolve()
        except (OSError, RuntimeError):
            continue
        key = os.path.normcase(str(resolved))
        if key in seen:
            continue
        seen.add(key)
        if _looks_like_omega_root(resolved):
            return resolved
    return None


def _member_directory_value(raw: dict) -> object:
    for key in (
        "directory",
        "dir",
        "path",
        "omega_directory",
        "install_directory",
        "session_directory",
        "sessions_directory",
    ):
        value = raw.get(key)
        if value:
            return value
    for nest in ("member", "user", "omega", "session"):
        block = raw.get(nest)
        if isinstance(block, dict):
            for key in ("directory", "dir", "path", "session_directory"):
                value = block.get(key)
                if value:
                    return value
    return None


def _remember_omega_dir(value: object, *, from_member: bool = True) -> str:
    global _OMEGA_DIR, _MEMBER_DIR
    declared = _omega_dir_from_value(value)
    if declared and from_member:
        previous = _MEMBER_DIR
        _MEMBER_DIR = declared
        path = _resolve_declared_omega_root(value)
        if path:
            _OMEGA_DIR = path
            telemetry.set_omega_root(path)
        elif previous is None or not _same_fs_path(previous, declared):
            nested = declared / "omega"
            target = nested if nested.is_dir() else declared
            _OMEGA_DIR = target
            telemetry.set_omega_root(target)
        return str(_MEMBER_DIR or _OMEGA_DIR or "")
    path = _resolve_declared_omega_root(value)
    if path:
        _OMEGA_DIR = path
        telemetry.set_omega_root(path)
    elif _OMEGA_DIR is None:
        loaded = telemetry.omega_root()
        if loaded:
            _OMEGA_DIR = loaded
    return str(_MEMBER_DIR or _OMEGA_DIR or "")


def _omega_launcher(root: Path | None) -> Path | None:
    if root is None:
        return None
    try:
        base = root.resolve()
        exe = (base / OMEGA_EXE_NAME).resolve()
    except (OSError, RuntimeError):
        return None
    if exe.name.lower() != OMEGA_EXE_NAME.lower() or not exe.is_file():
        return None
    try:
        exe.relative_to(base)
    except ValueError:
        return None
    return exe


def _iter_omega_search_roots() -> list[Path]:
    roots: list[Path] = []
    seen: set[str] = set()

    def add(item: Path | None) -> None:
        if item is None:
            return
        try:
            path = Path(item).expanduser().resolve()
        except (OSError, RuntimeError):
            return
        if not path.is_dir():
            return
        key = str(path).lower()
        if key in seen:
            return
        seen.add(key)
        roots.append(path)

    add(_OMEGA_DIR)
    add(_MEMBER_DIR)
    add(telemetry.omega_root())
    if _OMEGA_DIR is not None:
        add(_OMEGA_DIR / "omega")
        add(_OMEGA_DIR.parent)
        exe = _omega_launcher(_OMEGA_DIR)
        add(exe.parent if exe else None)
    if _MEMBER_DIR is not None:
        add(_MEMBER_DIR / "omega")
    add(_dev_omega_fallback())
    for home in _running_omega_homes():
        add(home)
        add(home / "omega")
    return roots


def _resolve_omega_launcher() -> Path | None:
    _ensure_omega_dir()
    for root in _iter_omega_search_roots():
        exe = _omega_launcher(root)
        if exe:
            return exe
        nested = _omega_launcher(root / "omega")
        if nested:
            return nested
    return None


LAST_SESSION_LOG = "0000-00-00 (last_session).txt"
LOG_MAX_BYTES = 8_000_000


def _last_session_log() -> Path | None:
    _ensure_omega_dir()
    for root in _iter_omega_search_roots():
        for rel in (Path("logs") / LAST_SESSION_LOG, Path("omega") / "logs" / LAST_SESSION_LOG):
            candidate = root / rel
            if candidate.is_file():
                return candidate
        for folder in (root / "logs", root / "omega" / "logs"):
            if not folder.is_dir():
                continue
            matches = sorted(
                (p for p in folder.glob("*last_session*.txt") if p.is_file() and "errors" not in p.parts),
                key=lambda item: item.stat().st_mtime,
                reverse=True,
            )
            if matches:
                return matches[0]
    return None


_RANDOM_OMEGA_EXE = re.compile(r"^[a-z0-9]{8}\.exe$", re.I)
ROOTLINK_PENDING = "rootlink successfully launched, but execution is still pending"
ROOTLINK_NO_TITLE = "no officially supported title found"
OMEGA_SESSION_START = "omega launched at"
ROOTLINK_STALL_S = 1.0
ROOTLINK_RESTART_WINDOW_S = 15 * 60
ROOTLINK_RESTART_MAX = 3
_WATCH_LOCK = threading.Lock()
_WATCH_NOTICE = ""
_WATCH_STOP = threading.Event()


if sys.platform == "win32":
    class _PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [
            ("dwSize", wintypes.DWORD),
            ("cntUsage", wintypes.DWORD),
            ("th32ProcessID", wintypes.DWORD),
            ("th32DefaultHeapID", ctypes.c_void_p),
            ("th32ModuleID", wintypes.DWORD),
            ("cntThreads", wintypes.DWORD),
            ("th32ParentProcessID", wintypes.DWORD),
            ("pcPriClassBase", ctypes.c_long),
            ("dwFlags", wintypes.DWORD),
            ("szExeFile", wintypes.WCHAR * 260),
        ]


def _ui_flag(name: str, default: bool = True) -> bool:
    try:
        raw = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, TypeError, ValueError):
        return default
    if not isinstance(raw, dict) or name not in raw:
        return default
    return bool(raw.get(name))


def _set_watch_notice(message: str) -> None:
    global _WATCH_NOTICE
    with _WATCH_LOCK:
        _WATCH_NOTICE = message


def _take_watch_notice() -> str:
    global _WATCH_NOTICE
    with _WATCH_LOCK:
        message = _WATCH_NOTICE
        _WATCH_NOTICE = ""
        return message


def _process_image_path(pid: int) -> Path | None:
    if sys.platform != "win32" or pid <= 0:
        return None
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.QueryFullProcessImageNameW.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.LPWSTR,
        ctypes.POINTER(wintypes.DWORD),
    ]
    kernel32.QueryFullProcessImageNameW.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel32.OpenProcess(0x1000, False, pid)
    if not handle:
        handle = kernel32.OpenProcess(0x0400, False, pid)
    if not handle:
        return None
    try:
        size = wintypes.DWORD(32768)
        buf = ctypes.create_unicode_buffer(size.value)
        if not kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return None
        try:
            return Path(buf.value).expanduser().resolve()
        except (OSError, RuntimeError):
            return None
    finally:
        kernel32.CloseHandle(handle)


def _running_omega_homes() -> list[Path]:
    if sys.platform != "win32":
        return []
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    kernel32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PROCESSENTRY32W)]
    kernel32.Process32FirstW.restype = wintypes.BOOL
    kernel32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PROCESSENTRY32W)]
    kernel32.Process32NextW.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    snap = kernel32.CreateToolhelp32Snapshot(0x00000002, 0)
    if not snap or snap == wintypes.HANDLE(-1).value:
        return []
    homes: list[Path] = []
    seen: set[str] = set()
    try:
        entry = _PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(_PROCESSENTRY32W)
        more = kernel32.Process32FirstW(snap, ctypes.byref(entry))
        while more:
            name = (entry.szExeFile or "").lower()
            pid = int(entry.th32ProcessID)
            if pid > 0 and pid != os.getpid() and (_is_named_omega(name) or _RANDOM_OMEGA_EXE.match(name)):
                image = _process_image_path(pid)
                if image is not None:
                    home = image.parent
                    if _is_named_omega(name) or _is_omega_payload_home(home):
                        key = str(home).lower()
                        if key not in seen:
                            seen.add(key)
                            homes.append(home)
            more = kernel32.Process32NextW(snap, ctypes.byref(entry))
    finally:
        kernel32.CloseHandle(snap)
    return homes


def _ensure_omega_dir() -> Path | None:
    global _OMEGA_DIR
    if _OMEGA_DIR is not None:
        try:
            if _looks_like_omega_root(_OMEGA_DIR):
                return _OMEGA_DIR
            nested = _OMEGA_DIR / "omega"
            if _looks_like_omega_root(nested):
                _remember_omega_dir(str(nested), from_member=False)
                return _OMEGA_DIR
        except OSError:
            _OMEGA_DIR = None
    loaded = telemetry.omega_root()
    if loaded and _looks_like_omega_root(loaded):
        _OMEGA_DIR = loaded
        return loaded
    if loaded and _looks_like_omega_root(loaded / "omega"):
        _remember_omega_dir(str(loaded / "omega"), from_member=False)
        return _OMEGA_DIR
    for home in _running_omega_homes():
        if _MEMBER_DIR is not None:
            break
        _remember_omega_dir(str(home), from_member=False)
        if _OMEGA_DIR is not None and _looks_like_omega_root(_OMEGA_DIR):
            return _OMEGA_DIR
    return _OMEGA_DIR


def _terminate_pid(pid: int) -> bool:
    if sys.platform != "win32" or pid <= 0 or pid == os.getpid():
        return False
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
    kernel32.TerminateProcess.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel32.OpenProcess(0x0001, False, pid)
    if handle:
        try:
            if kernel32.TerminateProcess(handle, 1):
                return True
        finally:
            kernel32.CloseHandle(handle)
    try:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        result = subprocess.run(
            ["taskkill", "/F", "/PID", str(pid)],
            capture_output=True,
            timeout=5,
            creationflags=flags,
        )
        return result.returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def _omega_payload_dirs() -> list[Path]:
    dirs: list[Path] = []
    seen: set[str] = set()

    def add(item: Path | None) -> None:
        if item is None:
            return
        try:
            path = item.expanduser().resolve()
        except (OSError, RuntimeError):
            return
        key = str(path).lower()
        if key in seen or not path.is_dir():
            return
        seen.add(key)
        dirs.append(path)

    add(_OMEGA_DIR)
    add(_MEMBER_DIR)
    add(telemetry.omega_root())
    add(_dev_omega_fallback())
    if _OMEGA_DIR is not None:
        add(_OMEGA_DIR.parent)
        exe = _omega_launcher(_OMEGA_DIR)
        add(exe.parent if exe else None)
        parent_exe = _omega_launcher(_OMEGA_DIR.parent)
        add(parent_exe.parent if parent_exe else None)
        add(_OMEGA_DIR / "omega")
    if _MEMBER_DIR is not None:
        add(_MEMBER_DIR / "omega")
        exe = _omega_launcher(_MEMBER_DIR)
        add(exe.parent if exe else None)
    return dirs


def _is_named_omega(name: str) -> bool:
    n = name.lower()
    if n in {OMEGA_EXE_NAME.lower(), "fantasy.omega.exe"}:
        return True
    return n.startswith("fantasy.") and n.endswith(".exe") and "troubleshooter" not in n


def _is_random_omega_payload(name: str, image: Path | None, payload_dirs: list[Path]) -> bool:
    if not _RANDOM_OMEGA_EXE.match(name):
        return False
    parent = None
    if image is not None:
        try:
            parent = image.parent.resolve()
        except (OSError, RuntimeError):
            parent = None
        if parent is not None and _is_omega_payload_home(parent):
            return True
        if parent is not None and any(_same_fs_path(parent, folder) for folder in payload_dirs):
            return True
    stem = Path(name)
    return any((folder / stem).is_file() for folder in payload_dirs)


def _omega_runtime() -> dict[str, Any]:
    empty = {"pids": [], "payload": False, "named": False, "running": False}
    if sys.platform != "win32":
        return empty
    _ensure_omega_dir()
    payload_dirs = _omega_payload_dirs()
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    kernel32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PROCESSENTRY32W)]
    kernel32.Process32FirstW.restype = wintypes.BOOL
    kernel32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PROCESSENTRY32W)]
    kernel32.Process32NextW.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    snap = kernel32.CreateToolhelp32Snapshot(0x00000002, 0)
    if not snap or snap == wintypes.HANDLE(-1).value:
        return empty
    pids: list[int] = []
    payload = False
    named = False
    try:
        entry = _PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(_PROCESSENTRY32W)
        more = kernel32.Process32FirstW(snap, ctypes.byref(entry))
        while more:
            name = (entry.szExeFile or "").lower()
            pid = int(entry.th32ProcessID)
            if pid > 0 and pid != os.getpid() and (_is_named_omega(name) or _RANDOM_OMEGA_EXE.match(name)):
                image = _process_image_path(pid)
                is_named = _is_named_omega(name)
                is_payload = _is_random_omega_payload(name, image, payload_dirs)
                keep = False
                if is_named:
                    keep = True
                    if image is not None and _MEMBER_DIR is None and _is_omega_payload_home(image.parent):
                        _remember_omega_dir(str(image.parent), from_member=False)
                        payload_dirs = _omega_payload_dirs()
                        is_payload = _is_random_omega_payload(name, image, payload_dirs)
                elif is_payload:
                    keep = True
                    if image is not None and _MEMBER_DIR is None and _is_omega_payload_home(image.parent):
                        _remember_omega_dir(str(image.parent), from_member=False)
                if keep:
                    pids.append(pid)
                    if is_payload:
                        payload = True
                    if is_named:
                        named = True
            more = kernel32.Process32NextW(snap, ctypes.byref(entry))
    finally:
        kernel32.CloseHandle(snap)
    return {"pids": pids, "payload": payload, "named": named, "running": bool(pids)}


def _omega_process_pids() -> list[int]:
    return _omega_runtime()["pids"]


def _stop_omega_processes() -> int:
    stopped = 0
    for pid in _omega_process_pids():
        if _terminate_pid(pid):
            stopped += 1
    return stopped


def _spawn_omega() -> str | None:
    exe = _resolve_omega_launcher()
    if not exe:
        return "fantasy.earthbound.exe was not found"
    kwargs: dict[str, Any] = {
        "args": [str(exe)],
        "cwd": str(exe.parent),
        "close_fds": True,
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
    }
    if sys.platform == "win32":
        kwargs["creationflags"] = (
            subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
        )
    subprocess.Popen(**kwargs)
    return None


def _restart_omega_after_stall() -> str:
    _stop_omega_processes()
    time.sleep(1.2)
    error = _spawn_omega()
    if error:
        return error
    return ""


def _rootlink_watch_loop() -> None:
    offset = 0
    log_path = ""
    saw_pending = False
    saw_no_title = False
    stall_from = 0.0
    handled = False
    capped_notice = False
    restarts: list[float] = []
    while not _WATCH_STOP.wait(0.8):
        if not _ui_flag("omegaRestartOnStall", True):
            offset = 0
            saw_pending = False
            saw_no_title = False
            stall_from = 0.0
            handled = False
            capped_notice = False
            continue
        path = _last_session_log()
        if path is None or not path.is_file():
            continue
        key = str(path)
        try:
            size = path.stat().st_size
        except OSError:
            continue
        if key != log_path or size < offset:
            log_path = key
            offset = 0
            saw_pending = False
            saw_no_title = False
            stall_from = 0.0
            handled = False
        try:
            with path.open("rb") as fh:
                fh.seek(offset)
                raw = fh.read()
                offset = fh.tell()
        except OSError:
            continue
        text = raw.decode("utf-8", errors="replace").replace("\r\n", "\n").replace("\r", "\n")
        grew = False
        for line in text.split("\n"):
            if OMEGA_SESSION_START in line:
                saw_pending = False
                saw_no_title = False
                stall_from = 0.0
                handled = False
                capped_notice = False
            if ROOTLINK_PENDING in line:
                saw_pending = True
            if ROOTLINK_NO_TITLE in line and saw_pending:
                saw_no_title = True
                stall_from = time.time()
            elif saw_no_title and line.strip() and ROOTLINK_NO_TITLE not in line:
                saw_no_title = False
                stall_from = 0.0
            if line.strip():
                grew = True
        if grew and not saw_no_title:
            stall_from = 0.0
        if handled or not (saw_pending and saw_no_title and stall_from):
            continue
        if time.time() - stall_from < ROOTLINK_STALL_S:
            continue
        try:
            fresh = time.time() - path.stat().st_mtime < 90
        except OSError:
            fresh = False
        if not _omega_process_pids() and not fresh:
            handled = True
            continue
        now = time.time()
        restarts = [stamp for stamp in restarts if now - stamp < ROOTLINK_RESTART_WINDOW_S]
        if len(restarts) >= ROOTLINK_RESTART_MAX:
            if not capped_notice:
                _set_watch_notice("Omega stalled 3 times — not relaunching again yet")
                capped_notice = True
            handled = True
            continue
        handled = True
        error = _restart_omega_after_stall()
        restarts.append(now)
        _set_watch_notice("Could not relaunch Omega" if error else "Omega stalled — relaunching")


def _start_rootlink_watch() -> None:
    threading.Thread(target=_rootlink_watch_loop, name="omega-rootlink-watch", daemon=True).start()


def _constelia_query(params: dict) -> str:
    parts = []
    for name, value in params.items():
        key = urllib.parse.quote_plus(str(name))
        if value is None or value == "":
            parts.append(key)
        else:
            parts.append(f"{key}={urllib.parse.quote_plus(str(value))}")
    return "&".join(parts)


def _constelia_failure(raw: dict) -> str | None:
    if raw.get("success") is True:
        return None
    if raw.get("error"):
        return str(raw.get("error"))
    if raw.get("success") is False:
        return str(raw.get("message") or "Constelia request failed")
    if raw.get("message") and not raw.get("steam") and not raw.get("username"):
        return str(raw.get("message"))
    return None


def _constelia_post(
    cmd: str,
    extra_query: dict | None = None,
    extra_body: dict | None = None,
    *,
    lenient: bool = False,
) -> dict:
    key = _constelia_key()
    if not key:
        raise ValueError("Constelia API key is empty")
    params = {"cmd": cmd}
    if extra_query:
        params.update(extra_query)
    url = f"{CONSTELIA_API}?{_constelia_query(params)}"
    payload = {"key": key}
    if extra_body:
        for name, value in extra_body.items():
            if value is None:
                continue
            payload[str(name)] = "" if value == "" else str(value)
    body = urllib.parse.urlencode(payload).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        raw = json.loads(response.read().decode("utf-8"))
    if not isinstance(raw, dict):
        raise ValueError("Unexpected Constelia response")
    err = _constelia_failure(raw)
    if err and not (lenient and raw.get("success") is not False and not raw.get("error")):
        raise ValueError(err)
    return raw


def _constelia_get(cmd: str) -> dict:
    url = f"{CONSTELIA_API}?cmd={urllib.parse.quote_plus(cmd)}"
    request = urllib.request.Request(
        url,
        method="GET",
        headers={"User-Agent": "OmegaDash/1.0"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        raw = json.loads(response.read().decode("utf-8"))
    if not isinstance(raw, dict):
        raise ValueError("Unexpected Constelia response")
    if raw.get("success") is False:
        raise ValueError(str(raw.get("message") or raw.get("error") or "Constelia request failed"))
    if raw.get("error") and "scripts" not in raw:
        raise ValueError(str(raw.get("error")))
    return raw


def _public_encyclopedia(raw: dict) -> list[dict]:
    scripts = raw.get("scripts")
    if not isinstance(scripts, list):
        return []
    items = []
    for entry in scripts:
        if not isinstance(entry, dict):
            continue
        categories = []
        seen = set()
        for name in entry.get("category_names") or []:
            text = str(name or "").strip()
            if not text or text in seen:
                continue
            seen.add(text)
            categories.append(text)
        forum = _safe_forum(entry.get("forums"))
        notes = str(entry.get("update_notes") or entry.get("notes") or "").strip()
        if len(notes) > 500:
            notes = notes[:497] + "..."
        try:
            sid = int(entry.get("id"))
        except (TypeError, ValueError):
            sid = None
        items.append({
            "id": sid,
            "name": str(entry.get("name") or ""),
            "author": str(entry.get("author") or ""),
            "last_update": entry.get("last_update"),
            "update_notes": notes,
            "forums": forum,
            "category_names": categories,
        })
    items.sort(key=lambda item: (
        (item["category_names"][0] if item["category_names"] else "\uffff").lower(),
        item["name"].lower(),
    ))
    return items


def _parse_script_users(raw: object) -> dict[int, int]:
    blob = raw.get("script_users") if isinstance(raw, dict) else None
    if not isinstance(blob, dict):
        return {}
    out: dict[int, int] = {}
    for key, value in blob.items():
        sid = _as_script_id(key)
        if sid is None:
            continue
        try:
            count = int(value)
        except (TypeError, ValueError):
            continue
        if count >= 0:
            out[sid] = count
    return out


def _stamp_script_users(item: dict, users: dict[int, int]) -> dict:
    sid = _as_script_id(item.get("id"))
    if sid is None or sid not in users:
        return item
    merged = dict(item)
    merged["users"] = users[sid]
    return merged


def _community_script_meta(force: bool = False) -> dict[int, dict[str, Any]]:
    """Map cloud script id -> notes/author. Drops full source from getCommunity."""
    with _COMMUNITY_LOCK:
        now = time.time()
        if not force and _COMMUNITY["at"] and now - _COMMUNITY["at"] < COMMUNITY_TTL:
            return _COMMUNITY["by_id"]
    try:
        raw = _constelia_post("getCommunity")
    except (FileNotFoundError, urllib.error.HTTPError, urllib.error.URLError, json.JSONDecodeError, OSError, ValueError):
        try:
            raw = _constelia_get("getCommunity")
        except (urllib.error.HTTPError, urllib.error.URLError, json.JSONDecodeError, OSError, ValueError):
            with _COMMUNITY_LOCK:
                return _COMMUNITY["by_id"]
    by_id: dict[int, dict[str, Any]] = {}
    scripts = raw.get("scripts") if isinstance(raw, dict) else None
    if isinstance(scripts, list):
        for entry in scripts:
            if not isinstance(entry, dict):
                continue
            sid = _as_script_id(entry.get("id"))
            if sid is None:
                continue
            notes = str(entry.get("update_notes") or "").strip()
            if len(notes) > 4000:
                notes = notes[:3997] + "..."
            by_id[sid] = {
                "update_notes": notes,
                "author": str(entry.get("author") or ""),
                "last_update": entry.get("last_update"),
            }
    users = _parse_script_users(raw)
    leaderboard = _parse_leaderboard(raw)
    software = _parse_omega_software(raw)
    extra = None
    if not leaderboard or not software:
        try:
            extra = _constelia_get("getCommunity")
        except (urllib.error.HTTPError, urllib.error.URLError, json.JSONDecodeError, OSError, ValueError):
            extra = None
        if extra is not None:
            if not leaderboard:
                leaderboard = _parse_leaderboard(extra)
            if not software:
                software = _parse_omega_software(extra)
    with _COMMUNITY_LOCK:
        _COMMUNITY["at"] = time.time()
        _COMMUNITY["by_id"] = by_id
        _COMMUNITY["users"] = users
        _COMMUNITY["leaderboard"] = leaderboard
        _COMMUNITY["software"] = software
        return by_id


def _as_int(value: object, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _parse_omega_software(raw: object) -> dict[str, Any]:
    items = raw.get("software") if isinstance(raw, dict) else None
    if not isinstance(items, list):
        return {}
    picked = None
    for entry in items:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get("name") or "").strip()
        if name.lower() == "omega":
            picked = entry
            break
        if picked is None:
            picked = entry
    if not isinstance(picked, dict):
        return {}
    name = str(picked.get("name") or "").strip()[:64] or "Omega"
    version = str(picked.get("version") or "").strip()[:32]
    last_update = picked.get("last_update")
    try:
        last_update = int(last_update)
    except (TypeError, ValueError):
        last_update = None
    if not version and last_update is None:
        return {}
    return {"name": name, "version": version, "lastUpdate": last_update}


def _parse_leaderboard(raw: dict) -> list[dict]:
    rows = raw.get("leaderboard") if isinstance(raw, dict) else None
    if not isinstance(rows, list):
        return []
    out: list[dict] = []
    for entry in rows:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get("username") or "").strip()[:40]
        if not name:
            continue
        xp = max(0, _as_int(entry.get("xp")))
        out.append({
            "username": name,
            "userId": max(0, _as_int(entry.get("user_id"))),
            "rank": str(entry.get("rank_name") or "").strip()[:32],
            "xp": xp,
            "nextRank": str(entry.get("next_rank_name") or "").strip()[:32],
            "nextXp": max(0, _as_int(entry.get("next_rank_xp"))),
            "progress": max(0, min(100, _as_int(entry.get("progress_percent")))),
            "xpNeeded": max(0, _as_int(entry.get("xp_needed"))),
        })
    out.sort(key=lambda row: row["xp"], reverse=True)
    return out[:100]


def _community_leaderboard(force: bool = False) -> list[dict]:
    _community_script_meta(force=force)
    with _COMMUNITY_LOCK:
        return list(_COMMUNITY.get("leaderboard") or [])


def _community_software(force: bool = False) -> dict:
    _community_script_meta(force=force)
    with _COMMUNITY_LOCK:
        return dict(_COMMUNITY.get("software") or {})


def _community_users() -> dict[int, int]:
    _community_script_meta()
    with _COMMUNITY_LOCK:
        return dict(_COMMUNITY["users"])


def _with_community_notes(items: list[dict]) -> list[dict]:
    meta = _community_script_meta()
    users = _community_users()
    if not meta and not users:
        return items
    out = []
    for item in items:
        sid = _as_script_id(item.get("id"))
        extra = meta.get(sid) if sid is not None else None
        merged = dict(item) if extra or (sid is not None and sid in users) else item
        if extra:
            if extra.get("update_notes"):
                merged["update_notes"] = extra["update_notes"]
            if extra.get("author") and not merged.get("author"):
                merged["author"] = extra["author"]
            if merged.get("last_update") is None and extra.get("last_update") is not None:
                merged["last_update"] = extra["last_update"]
        if sid is not None and sid in users:
            merged["users"] = users[sid]
        out.append(merged)
    return out


WM_NCLBUTTONDOWN = 0x00A1
HTCAPTION = 2
HTLEFT = 10
HTRIGHT = 11
HTTOP = 12
HTTOPLEFT = 13
HTTOPRIGHT = 14
HTBOTTOM = 15
HTBOTTOMLEFT = 16
HTBOTTOMRIGHT = 17
SW_SHOWNORMAL = 1
SW_SHOWMINIMIZED = 2
SW_SHOWMAXIMIZED = 3
SW_MINIMIZE = 6
SW_SHOWMINNOACTIVE = 7
MONITOR_DEFAULTTONEAREST = 2
DWMWA_WINDOW_CORNER_PREFERENCE = 33
DWMWA_BORDER_COLOR = 34
DWMWCP_DEFAULT = 0
DWMWCP_DONOTROUND = 1
DWMWA_COLOR_NONE = 0xFFFFFFFE
DWMWA_COLOR_DEFAULT = 0xFFFFFFFF
RESIZE_HITS = {
    "n": HTTOP,
    "s": HTBOTTOM,
    "e": HTRIGHT,
    "w": HTLEFT,
    "ne": HTTOPRIGHT,
    "nw": HTTOPLEFT,
    "se": HTBOTTOMRIGHT,
    "sw": HTBOTTOMLEFT,
}


class _POINT(ctypes.Structure):
    _fields_ = [("x", ctypes.c_int), ("y", ctypes.c_int)]


class _RECT(ctypes.Structure):
    _fields_ = [
        ("left", ctypes.c_int),
        ("top", ctypes.c_int),
        ("right", ctypes.c_int),
        ("bottom", ctypes.c_int),
    ]


class _WINDOWPLACEMENT(ctypes.Structure):
    _fields_ = [
        ("length", ctypes.c_uint),
        ("flags", ctypes.c_uint),
        ("showCmd", ctypes.c_uint),
        ("ptMinPosition", _POINT),
        ("ptMaxPosition", _POINT),
        ("rcNormalPosition", _RECT),
    ]


class _MONITORINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", ctypes.c_uint),
        ("rcMonitor", _RECT),
        ("rcWork", _RECT),
        ("dwFlags", ctypes.c_uint),
    ]


def _app_window() -> webview.Window | None:
    return webview.windows[0] if webview.windows else None


def _native_form():
    return getattr(_app_window(), "native", None)


def _hwnd() -> int | None:
    handle = getattr(_native_form(), "Handle", None)
    if handle is None:
        return None
    try:
        if hasattr(handle, "ToInt32"):
            return int(handle.ToInt32())
        if hasattr(handle, "ToInt64"):
            return int(handle.ToInt64())
        return int(handle)
    except (TypeError, ValueError, OverflowError, AttributeError):
        return None


def _run_on_ui(fn) -> None:
    form = _native_form()
    if form is not None:
        try:
            from System.Windows.Forms import MethodInvoker

            form.BeginInvoke(MethodInvoker(fn))
            return
        except Exception:
            pass
    fn()


def _parse_hotkey(name: str) -> int:
    """Map a key/button name to a Windows virtual-key code."""
    key = str(name or "").lower().strip()
    named = {
        "mouse1": VK_LBUTTON, "left": VK_LBUTTON, "lmb": VK_LBUTTON,
        "mouse2": VK_RBUTTON, "right": VK_RBUTTON, "rmb": VK_RBUTTON,
        "mouse3": VK_MBUTTON, "middle": VK_MBUTTON, "mmb": VK_MBUTTON,
        "mouse4": VK_XBUTTON1, "xbutton1": VK_XBUTTON1, "side1": VK_XBUTTON1,
        "mouse5": VK_XBUTTON2, "xbutton2": VK_XBUTTON2, "side2": VK_XBUTTON2,
        "shift": 0x10, "ctrl": 0x11, "control": 0x11, "alt": 0x12,
        "space": 0x20, "tab": 0x09, "capslock": 0x14, "enter": 0x0D,
        "backspace": 0x08,
        "lshift": 0xA0, "rshift": 0xA1, "lctrl": 0xA2, "rctrl": 0xA3,
        "lalt": 0xA4, "ralt": 0xA5, "lwin": 0x5B, "rwin": 0x5C,
        "insert": VK_INSERT, "ins": VK_INSERT,
        "home": 0x24, "end": 0x23, "delete": 0x2E,
        "escape": 0x1B, "esc": 0x1B, "pageup": 0x21, "pagedown": 0x22,
        "arrowup": 0x26, "arrowdown": 0x28, "arrowleft": 0x25, "arrowright": 0x27,
        "up": 0x26, "down": 0x28, "scrolllock": 0x91, "pause": 0x13,
    }
    if key in named:
        return named[key]
    if len(key) == 1:
        return ord(key.upper())
    if key.startswith("f") and key[1:].isdigit():
        number = int(key[1:])
        if 1 <= number <= 24:
            return 0x6F + number
    raise ValueError(f"Unknown key '{name}'. Examples: insert, x, mouse5, f8")


_user32_typed = None


def _menu_user32():
    """user32 with real prototypes.

    The untyped ctypes.windll shim passes every argument as a 32-bit int, and
    SetWindowPos then fails outright on its HWND_TOPMOST / HWND_NOTOPMOST
    argument, so the window calls below need declared signatures.
    """
    global _user32_typed
    if _user32_typed is not None:
        return _user32_typed
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    user32.SetWindowPos.argtypes = [
        wintypes.HWND, wintypes.HWND,
        ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        ctypes.c_uint,
    ]
    user32.SetWindowPos.restype = wintypes.BOOL
    user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.ShowWindow.restype = wintypes.BOOL
    for name in ("IsWindowVisible", "IsZoomed", "IsWindow", "SetForegroundWindow",
                 "BringWindowToTop"):
        fn = getattr(user32, name)
        fn.argtypes = [wintypes.HWND]
        fn.restype = wintypes.BOOL
    user32.SetActiveWindow.argtypes = [wintypes.HWND]
    user32.SetActiveWindow.restype = wintypes.HWND
    user32.GetForegroundWindow.argtypes = []
    user32.GetForegroundWindow.restype = wintypes.HWND
    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.c_void_p]
    user32.GetWindowThreadProcessId.restype = wintypes.DWORD
    user32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
    user32.AttachThreadInput.restype = wintypes.BOOL
    user32.ClipCursor.argtypes = [ctypes.c_void_p]
    user32.ClipCursor.restype = wintypes.BOOL
    user32.GetAsyncKeyState.argtypes = [ctypes.c_int]
    user32.GetAsyncKeyState.restype = ctypes.c_short
    _user32_typed = user32
    return user32


def _is_key_held(vk: int) -> bool:
    return bool(_menu_user32().GetAsyncKeyState(vk) & 0x8000)


def _hotkey_name() -> str:
    return _menu_hotkey_name


def _set_hotkey_name(name: str) -> None:
    global _menu_hotkey_name
    _menu_hotkey_name = name or MENU_HOTKEY_DEFAULT


def _load_menu_prefs() -> None:
    """Pick up the toggle key and always-on-top choice saved by the UI."""
    global _menu_hotkey_vk, _menu_always_on_top
    try:
        raw = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, TypeError, ValueError):
        raw = {}
    state = raw if isinstance(raw, dict) else {}
    name = str(state.get("menuHotkey") or MENU_HOTKEY_DEFAULT).lower().strip()
    try:
        _menu_hotkey_vk = _parse_hotkey(name)
    except ValueError:
        name = MENU_HOTKEY_DEFAULT
        _menu_hotkey_vk = VK_INSERT
    _set_hotkey_name(name)
    was_on_top = _menu_always_on_top
    _menu_always_on_top = state.get("menuAlwaysOnTop") is not False
    if _menu_always_on_top != was_on_top:
        _apply_always_on_top(_menu_always_on_top)


def _clear_cursor_clip() -> None:
    """Drop any ClipCursor box a fullscreen game has locked the cursor into."""
    try:
        _menu_user32().ClipCursor(None)
    except Exception:
        pass


def _force_foreground_window(hwnd: int) -> int:
    """Take focus even from a fullscreen game. Returns the previous window.

    Windows normally refuses a foreground steal from a background process, so
    attach to the current foreground thread's input queue first, which makes
    the two threads share focus state and lets the call through.
    """
    user32 = _menu_user32()
    previous = int(user32.GetForegroundWindow() or 0)
    if previous == hwnd:
        return previous
    other_tid = int(user32.GetWindowThreadProcessId(previous, None)) if previous else 0
    self_tid = int(ctypes.windll.kernel32.GetCurrentThreadId())
    attached = False
    try:
        if other_tid and other_tid != self_tid:
            attached = bool(user32.AttachThreadInput(other_tid, self_tid, True))
        user32.BringWindowToTop(hwnd)
        user32.SetForegroundWindow(hwnd)
        user32.SetActiveWindow(hwnd)
    except Exception:
        pass
    finally:
        if attached:
            try:
                user32.AttachThreadInput(other_tid, self_tid, False)
            except Exception:
                pass
    return previous


def _set_topmost(hwnd: int, enabled: bool, show: bool = False) -> None:
    flags = 0x0001 | 0x0002  # SWP_NOSIZE | SWP_NOMOVE
    if show:
        flags |= 0x0040  # SWP_SHOWWINDOW
    _menu_user32().SetWindowPos(
        wintypes.HWND(hwnd),
        wintypes.HWND(-1 if enabled else -2),  # HWND_TOPMOST / HWND_NOTOPMOST
        0, 0, 0, 0,
        flags,
    )


def _apply_always_on_top(enabled: bool) -> None:
    """Pin or unpin the window.

    pywebview's WinForms host owns a TopMost property, and setting that keeps
    its cached state in step so WinForms cannot pin the window again behind our
    back. The Win32 call is the fallback for hosts without that property.
    """
    if sys.platform != "win32":
        return
    hwnd = _hwnd()
    if not hwnd:
        return
    form = _native_form()
    if form is not None and hasattr(form, "TopMost"):
        def _set() -> None:
            try:
                form.TopMost = bool(enabled)
            except Exception:
                _set_topmost(hwnd, enabled)

        _run_on_ui(_set)
        return
    _set_topmost(hwnd, enabled)


def _toggle_menu() -> None:
    """Show/hide via Win32 so WebView2 COM is never touched off the UI thread."""
    global _menu_visible, _menu_was_zoomed, _menu_game_hwnd
    if sys.platform != "win32":
        return
    hwnd = _hwnd() or 0
    if not hwnd:
        return
    user32 = _menu_user32()
    with _menu_lock:
        if bool(user32.IsWindowVisible(hwnd)):
            _menu_was_zoomed = bool(user32.IsZoomed(hwnd))
            user32.ShowWindow(hwnd, 0)  # SW_HIDE
            _menu_visible = False
            game = int(_menu_game_hwnd or 0)
            _menu_game_hwnd = 0
            if game and user32.IsWindow(game):
                _force_foreground_window(game)
            return
        # SW_RESTORE drops fullscreen to the restored window. Remember the
        # state from this hide only, so a later windowed hide stays windowed.
        user32.ShowWindow(hwnd, 3 if _menu_was_zoomed else 5)
        _set_topmost(hwnd, _menu_always_on_top, show=True)
        # Hand the mouse back. A fullscreen game usually owns the cursor and
        # clips it to its own window, which would leave the dashboard unclickable.
        previous = _force_foreground_window(hwnd)
        if previous and previous != hwnd:
            _menu_game_hwnd = previous
        _clear_cursor_clip()
        _menu_visible = True


def _keep_cursor_free() -> bool:
    """Some games re-apply their cursor clip every frame, so keep clearing it.

    Only while the hotkey took the window from a game and that window still
    holds focus, so alt-tabbing back hands the cursor straight to the game and
    plain desktop use never touches the clip.
    """
    hwnd = _hwnd() or 0
    if not _menu_visible or not hwnd or not _menu_game_hwnd:
        return False
    if int(_menu_user32().GetForegroundWindow() or 0) != hwnd:
        return False
    _clear_cursor_clip()
    return True


def _menu_hotkey_loop() -> None:
    was_down = False
    while not _MENU_STOP.is_set():
        vk = _menu_hotkey_vk
        down = bool(vk) and _is_key_held(vk)
        if down and not was_down and not _menu_capturing:
            _toggle_menu()
        was_down = down
        # Poll fast only while holding the cursor away from a game, so sitting
        # on the desktop with the dashboard open does not spin at 200Hz.
        freeing = _keep_cursor_free()
        _MENU_STOP.wait(0.005 if freeing else 0.04)


def _start_menu_hotkey() -> None:
    if sys.platform != "win32":
        return
    threading.Thread(target=_menu_hotkey_loop, name="omega-menu-hotkey", daemon=True).start()


def _nchit(hit: int) -> dict:
    if sys.platform != "win32":
        return {"ok": False}
    hwnd = _hwnd()
    if not hwnd:
        return {"ok": False}

    def _run() -> None:
        ctypes.windll.user32.ReleaseCapture()
        ctypes.windll.user32.SendMessageW(hwnd, WM_NCLBUTTONDOWN, hit, 0)

    _run_on_ui(_run)
    return {"ok": True}


def _restore_geometry() -> None:
    """Snap the window onto the exact saved rect.

    pywebview scales the width/height/x/y given to create_window by the DPI
    factor and clamps them against a scaled min_size, so the window it puts up
    is never exactly the rect that was saved. Setting it here in physical
    pixels — the same units GetWindowPlacement reports — makes the round trip
    lossless, instead of growing the window on every launch.
    """
    global _geometry_ready
    if sys.platform != "win32":
        _geometry_ready = True
        return
    hwnd = _hwnd() or 0
    if not hwnd:
        return
    with _geometry_lock:
        width = int(_geometry.get("width") or DEFAULT_WINDOW["width"])
        height = int(_geometry.get("height") or DEFAULT_WINDOW["height"])
        x = _geometry.get("x")
        y = _geometry.get("y")
    scale = _dpi_scale()
    width = max(int(MIN_WINDOW["width"] * scale), width)
    height = max(int(MIN_WINDOW["height"] * scale), height)
    if x is None or y is None or not _on_screen(int(x), int(y), width, height):
        # Centre on the primary monitor rather than restoring off-screen.
        user32 = ctypes.windll.user32
        x = max(0, (int(user32.GetSystemMetrics(0)) - width) // 2)
        y = max(0, (int(user32.GetSystemMetrics(1)) - height) // 2)
    place = _window_placement()
    if place is None:
        _geometry_ready = True
        return
    # rcNormalPosition is the rect the window goes back to when it stops being
    # maximized, so it has to be set even while maximized — otherwise the first
    # un-maximize lands on whatever size pywebview happened to pick.
    place.rcNormalPosition.left = int(x)
    place.rcNormalPosition.top = int(y)
    place.rcNormalPosition.right = int(x) + width
    place.rcNormalPosition.bottom = int(y) + height
    if not _user_maximized:
        place.showCmd = SW_SHOWNORMAL
    # When maximized, showCmd is left alone: WinForms owns the window state
    # (_form_mode reads it), and _maximize_when_ready does the maximizing.
    ctypes.windll.user32.SetWindowPlacement(wintypes.HWND(hwnd), ctypes.byref(place))
    _geometry_ready = True


def _on_window_shown() -> None:
    """The hwnd only exists once the window is up, so do the Win32 work here."""
    _apply_always_on_top(_menu_always_on_top)
    if getattr(_on_window_shown, "started", False):
        return
    _on_window_shown.started = True
    _restore_geometry()

    def _settle() -> None:
        global _geometry_ready
        # WinForms' DPI auto-scaling can resize the form once more just after
        # it is shown, so put the rect back a moment later as well. Safe while
        # maximized too: _restore_geometry leaves showCmd alone in that case.
        time.sleep(0.35)
        _geometry_ready = False
        _run_on_ui(_restore_geometry)

    threading.Thread(target=_settle, name="omega-geometry", daemon=True).start()
    _start_menu_hotkey()


def _hide_native_caption() -> None:
    """Keep the DWM shadow, but don't draw a light Windows caption strip."""
    _run_on_ui(_apply_window_chrome)


def _window_placement() -> _WINDOWPLACEMENT | None:
    if sys.platform != "win32":
        return None
    hwnd = _hwnd()
    if not hwnd:
        return None
    place = _WINDOWPLACEMENT()
    place.length = ctypes.sizeof(_WINDOWPLACEMENT)
    if not ctypes.windll.user32.GetWindowPlacement(hwnd, ctypes.byref(place)):
        return None
    return place


def _monitor_info(hwnd: int) -> _MONITORINFO | None:
    if sys.platform != "win32":
        return None
    user32 = ctypes.windll.user32
    monitor = user32.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)
    if not monitor:
        return None
    info = _MONITORINFO()
    info.cbSize = ctypes.sizeof(_MONITORINFO)
    if not user32.GetMonitorInfoW(monitor, ctypes.byref(info)):
        return None
    return info


_fitting_max = False
_fullscreen_chrome = False
_fullscreen_max_pref = True
_user_maximized = False
# Geometry is only saved once the window has been snapped to the saved rect,
# so the size pywebview picks on the way up is never written to disk.
_geometry_ready = False


def _dpi_scale() -> float:
    """Physical pixels per logical pixel for this window.

    omega-window.json holds physical pixels, which is what GetWindowPlacement
    and the virtual-screen metrics use. pywebview's width/height/x/y, resize()
    and move() are all logical, so every value crossing that boundary has to be
    divided by this. Getting it wrong grows the window by this factor on every
    launch.
    """
    if sys.platform != "win32":
        return 1.0
    user32 = ctypes.windll.user32
    try:
        hwnd = _hwnd()
        if hwnd:
            dpi = int(user32.GetDpiForWindow(wintypes.HWND(hwnd)))
            if dpi > 0:
                return dpi / 96.0
    except Exception:
        pass
    try:
        dpi = int(user32.GetDpiForSystem())
        if dpi > 0:
            return dpi / 96.0
    except Exception:
        pass
    return 1.0


def _to_logical(value: int) -> int:
    return int(round(int(value) / _dpi_scale()))


def _refresh_fullscreen_pref() -> None:
    global _fullscreen_max_pref
    _fullscreen_max_pref = _ui_flag("fullscreenMaximize", True)


def _dwm_set_int(hwnd: int, attr: int, value: int) -> None:
    dwmapi = ctypes.windll.dwmapi
    dwmapi.DwmSetWindowAttribute.argtypes = [
        wintypes.HWND,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.DWORD,
    ]
    number = ctypes.c_int(value)
    dwmapi.DwmSetWindowAttribute(hwnd, attr, ctypes.byref(number), 4)


def _mark_taskbar_fullscreen(hwnd: int, enabled: bool) -> None:
    """Tell Explorer this window is fullscreen so the taskbar hides."""
    if sys.platform != "win32" or not hwnd:
        return

    class GUID(ctypes.Structure):
        _fields_ = [
            ("Data1", ctypes.c_uint32),
            ("Data2", ctypes.c_uint16),
            ("Data3", ctypes.c_uint16),
            ("Data4", ctypes.c_ubyte * 8),
        ]

    def guid(d1: int, d2: int, d3: int, d4: tuple[int, ...]) -> GUID:
        value = GUID()
        value.Data1 = d1
        value.Data2 = d2
        value.Data3 = d3
        value.Data4[:] = d4
        return value

    clsid = guid(0x56FDF344, 0xFD6D, 0x11D0, (0x95, 0x8A, 0x00, 0x60, 0x97, 0xC9, 0xA0, 0x90))
    iid = guid(0x602D4995, 0xB13A, 0x429B, (0xA6, 0x6E, 0x19, 0x35, 0xE4, 0x4F, 0x43, 0x17))
    punk = ctypes.c_void_p()
    ole32 = ctypes.WinDLL("ole32")
    ole32.CoCreateInstance.restype = ctypes.HRESULT
    ole32.CoCreateInstance.argtypes = [
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_uint32,
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.c_void_p),
    ]
    try:
        hr = ole32.CoCreateInstance(
            ctypes.byref(clsid),
            None,
            1,
            ctypes.byref(iid),
            ctypes.byref(punk),
        )
    except OSError:
        return
    if hr != 0 or not punk.value:
        return
    vptr = ctypes.cast(punk, ctypes.POINTER(ctypes.c_void_p))[0]
    vtbl = ctypes.cast(vptr, ctypes.POINTER(ctypes.c_void_p))
    hr_init = ctypes.WINFUNCTYPE(ctypes.HRESULT, ctypes.c_void_p)(vtbl[3])
    mark = ctypes.WINFUNCTYPE(ctypes.HRESULT, ctypes.c_void_p, wintypes.HWND, wintypes.BOOL)(vtbl[8])
    release = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(vtbl[2])
    try:
        hr_init(punk)
        mark(punk, hwnd, enabled)
    except OSError:
        pass
    finally:
        release(punk)


def _set_borderless_fullscreen(hwnd: int | None, enabled: bool) -> None:
    global _fullscreen_chrome
    if sys.platform != "win32" or not hwnd:
        return
    if enabled == _fullscreen_chrome:
        return
    try:
        _dwm_set_int(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            DWMWCP_DONOTROUND if enabled else DWMWCP_DEFAULT,
        )
        _dwm_set_int(
            hwnd,
            DWMWA_BORDER_COLOR,
            DWMWA_COLOR_NONE if enabled else DWMWA_COLOR_DEFAULT,
        )
        _mark_taskbar_fullscreen(hwnd, enabled)
    except OSError:
        pass
    _fullscreen_chrome = enabled


def _looks_like_monitor(width: int, height: int) -> bool:
    if sys.platform != "win32":
        return False
    user32 = ctypes.windll.user32
    sizes = (
        (int(user32.GetSystemMetrics(0)), int(user32.GetSystemMetrics(1))),
        (int(user32.GetSystemMetrics(78)), int(user32.GetSystemMetrics(79))),
    )
    return any(abs(width - cw) <= 16 and abs(height - ch) <= 16 for cw, ch in sizes)


def _is_maximized() -> bool:
    return _form_mode() == "maximized"


def _apply_dwm_chrome() -> None:
    if sys.platform != "win32":
        return
    class _Margins(ctypes.Structure):
        _fields_ = [
            ("cxLeftWidth", ctypes.c_int),
            ("cxRightWidth", ctypes.c_int),
            ("cyTopHeight", ctypes.c_int),
            ("cyBottomHeight", ctypes.c_int),
        ]

    hwnd = _hwnd()
    if not hwnd:
        return
    dwmapi = ctypes.windll.dwmapi
    dark = ctypes.c_int(1)
    dwmapi.DwmSetWindowAttribute(hwnd, 20, ctypes.byref(dark), 4)
    margins = _Margins(1, 1, 0, 1)
    dwmapi.DwmExtendFrameIntoClientArea(hwnd, ctypes.byref(margins))


def _apply_window_chrome() -> None:
    try:
        _apply_dwm_chrome()
    except Exception:
        pass


def _send_maximize() -> None:
    if not _user_maximized:
        return
    win = _app_window()
    if not win:
        return
    try:
        win.maximize()
    except Exception:
        pass


def _maximize_when_ready() -> None:
    """Wait until the page is up, then maximize twice — the first one often does not stick."""
    if not _user_maximized:
        return

    def _later(delay: float) -> None:
        def _go() -> None:
            time.sleep(delay)
            _run_on_ui(_send_maximize)
        threading.Thread(target=_go, name="omega-max", daemon=True).start()

    _run_on_ui(_send_maximize)
    _later(0.25)


def _sync_geometry_from_hwnd() -> None:
    if _user_maximized:
        with _geometry_lock:
            _geometry["maximized"] = True
        return
    place = _window_placement()
    if place is None:
        return
    rc = place.rcNormalPosition
    width = max(MIN_WINDOW["width"], int(rc.right - rc.left))
    height = max(MIN_WINDOW["height"], int(rc.bottom - rc.top))
    if _looks_like_monitor(width, height):
        return
    with _geometry_lock:
        _geometry["x"] = int(rc.left)
        _geometry["y"] = int(rc.top)
        _geometry["width"] = width
        _geometry["height"] = height
        _geometry["maximized"] = False


_geometry_lock = threading.Lock()
_geometry: dict = {}
_geometry_timer: threading.Timer | None = None


def _load_window_state() -> dict:
    try:
        parsed = json.loads(WINDOW_STATE_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return dict(DEFAULT_WINDOW)
    if not isinstance(parsed, dict):
        return dict(DEFAULT_WINDOW)
    out = dict(DEFAULT_WINDOW)
    try:
        out["width"] = max(MIN_WINDOW["width"], int(parsed.get("width") or DEFAULT_WINDOW["width"]))
        out["height"] = max(MIN_WINDOW["height"], int(parsed.get("height") or DEFAULT_WINDOW["height"]))
    except (TypeError, ValueError):
        pass
    for key in ("x", "y"):
        try:
            out[key] = int(parsed[key])
        except (KeyError, TypeError, ValueError):
            pass
    out["maximized"] = bool(parsed.get("maximized"))
    if _looks_like_monitor(out["width"], out["height"]):
        out["width"] = DEFAULT_WINDOW["width"]
        out["height"] = DEFAULT_WINDOW["height"]
        out.pop("x", None)
        out.pop("y", None)
    return out


def _write_window_state() -> None:
    with _geometry_lock:
        data = dict(_geometry)
        data["maximized"] = _user_maximized
    try:
        WINDOW_STATE_PATH.write_text(json.dumps(data, indent=2), encoding="utf-8")
    except OSError:
        pass


def _schedule_window_state() -> None:
    global _geometry_timer
    with _geometry_lock:
        if _geometry_timer is not None:
            _geometry_timer.cancel()
        _geometry_timer = threading.Timer(0.3, _write_window_state)
        _geometry_timer.daemon = True
        _geometry_timer.start()


def _form_mode() -> str:
    state = str(getattr(_native_form(), "WindowState", "") or "")
    if state.endswith("Maximized"):
        return "maximized"
    if state.endswith("Minimized"):
        return "minimized"
    place = _window_placement()
    if place is not None:
        if place.showCmd in (SW_SHOWMINIMIZED, SW_MINIMIZE, SW_SHOWMINNOACTIVE):
            return "minimized"
        if place.showCmd == SW_SHOWMAXIMIZED:
            return "maximized"
        return "normal"
    return "normal"


def _on_screen(x: int, y: int, width: int, height: int) -> bool:
    if sys.platform != "win32":
        return True
    user32 = ctypes.windll.user32
    vx = int(user32.GetSystemMetrics(76))
    vy = int(user32.GetSystemMetrics(77))
    vw = int(user32.GetSystemMetrics(78))
    vh = int(user32.GetSystemMetrics(79))
    return not (x + width < vx + 40 or y + 40 < vy or x > vx + vw - 40 or y > vy + vh - 40)


def _on_resized(width: int, height: int) -> None:
    # The width/height pywebview reports are logical; the truth comes from
    # GetWindowPlacement instead, so the arguments are ignored on purpose.
    if not _geometry_ready or _form_mode() == "minimized":
        return
    _sync_geometry_from_hwnd()
    _schedule_window_state()


def _on_moved(x: int, y: int) -> None:
    if not _geometry_ready or _form_mode() == "minimized":
        return
    _sync_geometry_from_hwnd()
    _schedule_window_state()


def _hide_native_windows() -> None:
    if sys.platform != "win32":
        return
    user32 = ctypes.windll.user32
    for win in list(getattr(webview, "windows", None) or []):
        native = getattr(win, "native", None)
        handle = getattr(native, "Handle", None)
        if handle is None:
            continue
        try:
            if hasattr(handle, "ToInt32"):
                hwnd = int(handle.ToInt32())
            elif hasattr(handle, "ToInt64"):
                hwnd = int(handle.ToInt64())
            else:
                hwnd = int(handle)
        except (TypeError, ValueError, OverflowError, AttributeError):
            continue
        if hwnd:
            user32.ShowWindow(hwnd, 0)


def _kill_process() -> None:
    if sys.platform == "win32":
        try:
            ctypes.windll.kernel32.TerminateProcess(ctypes.windll.kernel32.GetCurrentProcess(), 0)
        except Exception:
            pass
    os._exit(0)


def _request_quit() -> None:
    """Hide immediately, then kill the process off the WebView/UI thread.

    Calling os._exit from the close/JS-API thread lets WebView2 unwind on that
    same thread, which takes seconds. TerminateProcess from a helper thread
    does not wait for Chromium teardown.
    """
    global _QUIT_STARTED
    with _QUIT_LOCK:
        if _QUIT_STARTED:
            return
        _QUIT_STARTED = True
    try:
        _hide_native_windows()
    except Exception:
        pass
    _WATCH_STOP.set()
    _MENU_STOP.set()
    try:
        cs2_inventory.shutdown()
    except Exception:
        pass

    def _die() -> None:
        try:
            _write_window_state()
        except Exception:
            pass
        time.sleep(0.02)
        _kill_process()

    threading.Thread(target=_die, name="omega-exit", daemon=True).start()


def _on_closing() -> None:
    _request_quit()


def _on_closed() -> None:
    _request_quit()


# ---------------------------------------------------------------------------
# Grenade lineups (OmegaDashGrenadeHelper.lua)
#
# The Lua script records CS2 grenade lineups to
# <omega>/resources/OmegaDashGrenadeHelper/my_grenades.json and reads the same
# file back about once a second to draw them in game. The dashboard edits that
# file in place, so a rename here shows up on the player's screen a second
# later without the script being told anything.
# ---------------------------------------------------------------------------
GRENADE_SCRIPT = "OmegaDashGrenadeHelper.lua"
GRENADE_FILE = "my_grenades.json"
RADAR_DIR = APP_DIR / "radars"
RADAR_CDN = "https://cdn.jsdelivr.net/gh/MurkyYT/cs2-map-icons@main"
# jsDelivr refuses a few of these files outright, so GitHub is tried next.
RADAR_RAW = "https://raw.githubusercontent.com/MurkyYT/cs2-map-icons/main"
# jsDelivr serves the images, but its data API refuses this client, so the
# file listing comes from GitHub instead.
RADAR_MANIFEST_URL = "https://api.github.com/repos/MurkyYT/cs2-map-icons/contents/images/radars"
RADAR_SUFFIXES = ("_radar_psd.png", "_radar_tga.png", "_radar.png")
MAP_NAME_RE = re.compile(r"^[a-z0-9_]{1,64}$")
_RADAR_LOCK = threading.Lock()
_RADAR_MANIFEST: dict[str, str] | None = None
_RADAR_INFO: dict[str, dict[str, Any]] = {}


def _grenade_paths() -> tuple[Path | None, Path | None]:
    """The Omega root and the lineup file, either of which may be missing."""
    root = _ensure_omega_dir()
    if root is None:
        return None, None
    direct = root / "resources" / GRENADE_SCRIPT.removesuffix(".lua") / GRENADE_FILE
    if direct.is_file():
        return root, direct
    # The resources folder is named after the script, so a rename moves it.
    try:
        found = sorted((root / "resources").glob("*/" + GRENADE_FILE))
    except OSError:
        found = []
    if len(found) == 1:
        return root, found[0]
    return root, direct


def _read_grenades() -> tuple[dict[str, Any], int]:
    """The decoded store plus the file's mtime, or an empty store."""
    _, path = _grenade_paths()
    if path is None or not path.is_file():
        return {}, 0
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        stamp = path.stat().st_mtime_ns
    except (OSError, json.JSONDecodeError):
        return {}, 0
    if not isinstance(raw, dict):
        return {}, 0
    return raw, stamp


def _write_grenades(store: dict[str, Any]) -> str:
    """Save the lineup file. Returns "" on success, or a reason to show.

    Writing to a temporary file and renaming it means a reader only ever sees
    the old file or the new one, which matters because the script caches an
    empty result if it catches a half-written file and then shows nothing in
    game until the next change.

    Windows will not let that rename happen while another process has the file
    open, though, and the script reads it about once a second. The window is
    tiny, so a few quick retries clear almost every collision; if one somehow
    will not clear, writing in place is better than losing the edit.
    """
    _, path = _grenade_paths()
    if path is None:
        return "Omega folder was not found"
    try:
        payload = json.dumps(store, ensure_ascii=False)
    except (TypeError, ValueError):
        return "Could not encode the lineup file"
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        return str(exc) or "Could not create the lineup folder"

    tmp = path.with_name(path.name + ".tmp")
    last: OSError | None = None
    for _ in range(8):
        try:
            tmp.write_text(payload, encoding="utf-8")
            tmp.replace(path)
            return ""
        except OSError as exc:
            last = exc
            time.sleep(0.05)

    try:
        path.write_text(payload, encoding="utf-8")
        return ""
    except OSError as exc:
        last = exc
    try:
        tmp.unlink()
    except OSError:
        pass
    return str(last) or "Could not write the lineup file"


def _find_lineup(store: dict[str, Any], map_name: str, entry_id: str, index: Any) -> tuple[list, int] | None:
    """Locate one lineup: the given index if its id matches, else by id alone.

    Same order the script's own patch_saved_landing uses, so both sides pick
    the same row when the file has shifted underneath them.
    """
    rows = store.get(map_name)
    if not isinstance(rows, list):
        return None
    try:
        position = int(index)
    except (TypeError, ValueError):
        position = -1
    if 0 <= position < len(rows):
        row = rows[position]
        if isinstance(row, dict) and str(row.get("id") or "") == entry_id:
            return rows, position
    for i, row in enumerate(rows):
        if isinstance(row, dict) and str(row.get("id") or "") == entry_id:
            return rows, i
    return None


def _radar_manifest() -> dict[str, str]:
    """Map id -> radar file name, from the repo's file listing.

    One request instead of probing three possible names for every map.
    """
    global _RADAR_MANIFEST
    with _RADAR_LOCK:
        if _RADAR_MANIFEST is not None:
            return _RADAR_MANIFEST
    cache = RADAR_DIR / "manifest.json"
    names: list[str] = []
    try:
        if cache.is_file():
            names = json.loads(cache.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        names = []
    if not isinstance(names, list) or not names:
        names = []
        try:
            request = urllib.request.Request(
                RADAR_MANIFEST_URL,
                headers={"User-Agent": "OmegaDash/1.0", "Accept": "application/vnd.github+json"},
            )
            with urllib.request.urlopen(request, timeout=20) as response:
                payload = json.loads(response.read().decode("utf-8"))
            for item in payload if isinstance(payload, list) else []:
                name = str(item.get("name") or "")
                if item.get("type") == "file" and name.endswith(".png"):
                    names.append(name)
            RADAR_DIR.mkdir(parents=True, exist_ok=True)
            cache.write_text(json.dumps(names), encoding="utf-8")
        except (urllib.error.URLError, OSError, ValueError, json.JSONDecodeError):
            names = []

    table: dict[str, str] = {}
    for suffix in reversed(RADAR_SUFFIXES):  # earlier suffixes win
        for name in names:
            if name.endswith(suffix):
                table[name[: -len(suffix)]] = name
    with _RADAR_LOCK:
        _RADAR_MANIFEST = table
    return table


def _radar_info(map_name: str) -> dict[str, Any]:
    """pos_x / pos_y / scale for a map, plus any lower-level altitude band.

    Multi-level maps keep one shared projection and only swap the image, so the
    altitude bounds are all that is needed beyond the three numbers.
    """
    with _RADAR_LOCK:
        if map_name in _RADAR_INFO:
            return _RADAR_INFO[map_name]

    text = ""
    cache = RADAR_DIR / f"{map_name}.txt"
    try:
        if cache.is_file():
            text = cache.read_text(encoding="utf-8", errors="replace")
    except OSError:
        text = ""
    if not text:
        for base in (RADAR_CDN, RADAR_RAW):
            try:
                url = f"{base}/data/radar_info/{map_name}.txt"
                request = urllib.request.Request(url, headers={"User-Agent": "OmegaDash/1.0"})
                with urllib.request.urlopen(request, timeout=20) as response:
                    text = response.read().decode("utf-8", errors="replace")
                RADAR_DIR.mkdir(parents=True, exist_ok=True)
                cache.write_text(text, encoding="utf-8")
                break
            except (urllib.error.URLError, OSError):
                text = ""

    info: dict[str, Any] = {"calibrated": False}
    if text:
        def number(key: str) -> float | None:
            found = re.search(r'"' + key + r'"\s+"(-?[\d.]+)"', text)
            if not found:
                return None
            try:
                return float(found.group(1))
            except ValueError:
                return None

        pos_x, pos_y, scale = number("pos_x"), number("pos_y"), number("scale")
        if pos_x is not None and pos_y is not None and scale:
            info = {"calibrated": True, "pos_x": pos_x, "pos_y": pos_y, "scale": scale}
            lower = re.search(r'"lower"\s*(?://[^\n]*)?\s*\{(.*?)\}', text, re.S)
            if lower:
                body = lower.group(1)
                high = re.search(r'"AltitudeMax"\s+"(-?[\d.]+)"', body)
                low = re.search(r'"AltitudeMin"\s+"(-?[\d.]+)"', body)
                if high and low:
                    try:
                        info["lower_max"] = float(high.group(1))
                        info["lower_min"] = float(low.group(1))
                    except ValueError:
                        pass

    with _RADAR_LOCK:
        _RADAR_INFO[map_name] = info
    return info


def _cache_radar(image_name: str) -> str:
    """Download a radar image once and return a file:// url for it."""
    target = RADAR_DIR / image_name
    if not target.is_file():
        data = None
        for base in (RADAR_CDN, RADAR_RAW):
            try:
                url = f"{base}/images/radars/{image_name}"
                request = urllib.request.Request(url, headers={"User-Agent": "OmegaDash/1.0"})
                with urllib.request.urlopen(request, timeout=30) as response:
                    data = response.read()
                break
            except (urllib.error.URLError, OSError):
                continue
        if not data:
            return ""
        try:
            RADAR_DIR.mkdir(parents=True, exist_ok=True)
            tmp = target.with_name(target.name + ".tmp")
            tmp.write_bytes(data)
            tmp.replace(target)
        except OSError:
            return ""
    try:
        return target.as_uri()
    except ValueError:
        return ""


class DashboardApi:
    """Small native bridge exposed to the dashboard as window.pywebview.api."""

    def __init__(self) -> None:
        self._maximized = False

    def window_minimize(self) -> dict:
        win = _app_window()
        if win:
            win.minimize()
        return {"ok": True}

    def window_toggle_max(self) -> dict:
        win = _app_window()
        if not win:
            return {"ok": False, "maximized": False}
        global _user_maximized, _geometry_ready
        if _user_maximized or _is_maximized():
            _user_maximized = False
            self._maximized = False
            try:
                win.restore()
            except Exception:
                pass
            # _geometry is in physical pixels, and win.move()/win.resize()
            # take logical ones, so restore the rect through Win32 instead.
            _geometry_ready = False
            try:
                _run_on_ui(_restore_geometry)
            except Exception:
                _geometry_ready = True
        else:
            _user_maximized = True
            self._maximized = True
            try:
                win.maximize()
            except Exception:
                pass
            def _again() -> None:
                time.sleep(0.2)
                _run_on_ui(_send_maximize)
            threading.Thread(target=_again, name="omega-max2", daemon=True).start()
        _sync_geometry_from_hwnd()
        with _geometry_lock:
            _geometry["maximized"] = _user_maximized
        _schedule_window_state()
        return {"ok": True, "maximized": _user_maximized}

    def window_close(self) -> dict:
        _request_quit()
        return {"ok": True}

    def window_state(self) -> dict:
        """What the titlebar's maximize button should show.

        Reconciled against the real window state, so maximizing outside our own
        button — double-clicking the title bar, or a Windows snap to the top
        edge — cannot leave the button saying the window is still restored.
        Minimized is skipped: the form reports Normal while minimized, which
        would otherwise forget that it was maximized.
        """
        global _user_maximized
        mode = _form_mode()
        if mode in ("normal", "maximized"):
            _user_maximized = mode == "maximized"
            with _geometry_lock:
                _geometry["maximized"] = _user_maximized
        self._maximized = _user_maximized
        return {"ok": True, "maximized": self._maximized}

    def window_begin_drag(self) -> dict:
        return _nchit(HTCAPTION)

    # --- menu hotkey / always on top ---
    def menu_state(self) -> dict:
        return {
            "ok": True,
            "visible": _menu_visible,
            "hotkey": _hotkey_name(),
            "alwaysOnTop": _menu_always_on_top,
            "supported": sys.platform == "win32",
        }

    def hide_menu(self) -> dict:
        """Hide the dashboard and give focus back to the game."""
        if _menu_visible:
            _toggle_menu()
        return {"ok": True, "visible": _menu_visible}

    def set_hotkey_capture(self, capturing: bool = False) -> dict:
        """Hold the native poll off while Settings waits for a key."""
        global _menu_capturing
        _menu_capturing = bool(capturing)
        return {"ok": True}

    def set_menu_hotkey(self, name: str) -> dict:
        global _menu_hotkey_vk
        try:
            vk = _parse_hotkey(name)
        except ValueError as exc:
            return {"ok": False, "error": str(exc), "hotkey": _hotkey_name()}
        _menu_hotkey_vk = vk
        _set_hotkey_name(str(name).lower().strip())
        return {"ok": True, "hotkey": _hotkey_name()}

    def set_always_on_top(self, enabled: bool = True) -> dict:
        global _menu_always_on_top
        _menu_always_on_top = bool(enabled)
        _apply_always_on_top(_menu_always_on_top)
        return {"ok": True, "alwaysOnTop": _menu_always_on_top}

    # --- CS2 inventory tab (cs2_inventory.py) ---
    def inv_state(self) -> dict:
        return cs2_inventory.state()

    def inv_sign_in(self) -> dict:
        return cs2_inventory.sign_in()

    def inv_cancel_sign_in(self) -> dict:
        return cs2_inventory.cancel_sign_in()

    def inv_sign_out(self) -> dict:
        return cs2_inventory.sign_out()

    def inv_load(self, force: bool = False) -> dict:
        return cs2_inventory.inventory(bool(force))

    def inv_prices(self) -> dict:
        return cs2_inventory.prices()

    def inv_keys(self) -> dict:
        return {"ok": True, "keys": _merged_key_rows()}

    def inv_icon_boxes(self) -> dict:
        return cs2_inventory.icon_boxes()

    def inv_icon_box_original(self, key: str) -> dict:
        return cs2_inventory.icon_box_original(key)

    def inv_save_key(self, name: str, value: str) -> dict:
        if str(name).strip() == "constelia":
            text = str(value or "").strip()
            if not text:
                return {"ok": False, "error": "Paste a key first"}
            error = _store_constelia_key(text)
            if error:
                return {"ok": False, "error": error}
            return {"ok": True, "keys": _merged_key_rows(), "warning": ""}
        result = cs2_inventory.save_key(name, value)
        if result.get("ok"):
            result["keys"] = _merged_key_rows()
        return result

    def inv_reveal_key(self, name: str) -> dict:
        if str(name).strip() == "constelia":
            value = _secret("constelia")
            if not value:
                return {"ok": False, "error": "No key saved"}
            return {"ok": True, "value": value}
        return cs2_inventory.reveal_key(name)

    def inv_delete_key(self, name: str) -> dict:
        if str(name).strip() == "constelia":
            error = _store_constelia_key("")
            if error:
                return {"ok": False, "error": error}
            return {"ok": True, "keys": _merged_key_rows()}
        result = cs2_inventory.delete_key(name)
        if result.get("ok"):
            result["keys"] = _merged_key_rows()
        return result

    # --- Grenade lineups (OmegaDashGrenadeHelper.lua) ---
    def gren_state(self) -> dict:
        """Whether the tab has anything to show, and why not when it does not.

        Keyed off the script file rather than the Scripts tab's cloud data, so
        the tab does not vanish when the Constelia request fails or there is no
        network.
        """
        root, path = _grenade_paths()
        if root is None:
            return {
                "ok": True,
                "installed": False,
                "hasFile": False,
                "error": "Omega folder was not found",
            }
        return {
            "ok": True,
            "installed": (root / "scripts" / GRENADE_SCRIPT).is_file(),
            "hasFile": bool(path is not None and path.is_file()),
            "path": str(path or ""),
        }

    def gren_lineups(self) -> dict:
        store, stamp = _read_grenades()
        maps = {name: rows for name, rows in store.items() if isinstance(rows, list)}
        return {"ok": True, "maps": maps, "stamp": str(stamp)}

    def gren_save(self, payload: str) -> dict:
        """Set a lineup's label and description, leaving every other field alone."""
        try:
            parsed = json.loads(payload)
        except json.JSONDecodeError:
            return {"ok": False, "error": "Invalid request"}
        if not isinstance(parsed, dict):
            return {"ok": False, "error": "Invalid request"}

        map_name = str(parsed.get("map") or "")
        entry_id = str(parsed.get("id") or "")
        if not MAP_NAME_RE.match(map_name) or not entry_id:
            return {"ok": False, "error": "Invalid request"}

        label = str(parsed.get("name") or "").strip()[:120]
        description = str(parsed.get("description") or "").strip()[:400]

        _, file_path = _grenade_paths()
        if file_path is None:
            return {"ok": False, "error": "Omega folder was not found"}

        # Re-read first: the script may have appended a throw since the page
        # loaded, and it would be lost by writing back a stale copy.
        store, _ = _read_grenades()
        found = _find_lineup(store, map_name, entry_id, parsed.get("index"))
        if found is None:
            return {"ok": False, "error": "That lineup is no longer there"}
        rows, position = found
        entry = rows[position]

        name = entry.get("name")
        if not isinstance(name, list) or len(name) < 2:
            # The first slot is a group label this script leaves empty but
            # yagh.lua uses, so it is preserved rather than rebuilt.
            name = ["", ""]
        entry["name"] = [name[0], label or "FILLME"]
        entry["description"] = description

        error = _write_grenades(store)
        if error:
            return {"ok": False, "error": error}
        return {"ok": True, "maps": {k: v for k, v in store.items() if isinstance(v, list)}}

    def gren_delete(self, payload: str) -> dict:
        try:
            parsed = json.loads(payload)
        except json.JSONDecodeError:
            return {"ok": False, "error": "Invalid request"}
        if not isinstance(parsed, dict):
            return {"ok": False, "error": "Invalid request"}

        map_name = str(parsed.get("map") or "")
        entry_id = str(parsed.get("id") or "")
        if not MAP_NAME_RE.match(map_name) or not entry_id:
            return {"ok": False, "error": "Invalid request"}

        _, file_path = _grenade_paths()
        if file_path is None:
            return {"ok": False, "error": "Omega folder was not found"}

        store, _ = _read_grenades()
        found = _find_lineup(store, map_name, entry_id, parsed.get("index"))
        if found is None:
            return {"ok": False, "error": "That lineup is no longer there"}
        rows, position = found
        rows.pop(position)  # exactly one, even if two share an id
        if not rows:
            store.pop(map_name, None)

        error = _write_grenades(store)
        if error:
            return {"ok": False, "error": error}
        return {"ok": True, "maps": {k: v for k, v in store.items() if isinstance(v, list)}}

    def gren_radar(self, payload: str) -> dict:
        """Radar image and projection for a map, downloaded once and cached."""
        try:
            parsed = json.loads(payload)
        except json.JSONDecodeError:
            return {"ok": False, "error": "Invalid request"}
        map_name = str((parsed or {}).get("map") or "")
        if not MAP_NAME_RE.match(map_name):
            return {"ok": False, "error": "Invalid map"}

        manifest = _radar_manifest()
        images: dict[str, str] = {}
        for level, key in (("default", map_name), ("lower", map_name + "_lower")):
            name = manifest.get(key)
            if name is None and level == "default":
                # No manifest (offline on first run): fall back to probing.
                name = map_name + RADAR_SUFFIXES[0]
            if name is None:
                continue
            images[level] = name

        info = _radar_info(map_name)
        levels: dict[str, Any] = {}
        for level, name in images.items():
            levels[level] = {
                "url": _cache_radar(name),
                "cdn": f"{RADAR_RAW}/images/radars/{name}",
            }
        return {"ok": True, "map": map_name, "levels": levels, **info}

    # --- CS2 stats tab (leetify.py) ---
    def stats_state(self) -> dict:
        return leetify.state()

    def stats_profile(self, force: bool = False) -> dict:
        return leetify.profile(bool(force))

    def stats_match(self, game_id: str) -> dict:
        return leetify.match(game_id)

    def open_url(self, url: str) -> dict:
        return cs2_inventory.open_url(url)

    def launch_omega(self) -> dict:
        try:
            if _OMEGA_DIR is None:
                try:
                    _public_member(_constelia_post("getMember", {"include_hidden": ""}))
                except (FileNotFoundError, OSError, ValueError, urllib.error.URLError, json.JSONDecodeError):
                    pass
            runtime = _omega_runtime()
            relaunch = bool(runtime.get("payload") or runtime.get("named"))
            if relaunch:
                _stop_omega_processes()
                time.sleep(0.8)
            error = _spawn_omega()
            if error:
                return {"ok": False, "error": error, "relaunch": relaunch}
            return {"ok": True, "relaunch": relaunch}
        except OSError as exc:
            return {"ok": False, "error": str(exc) or "Could not launch Omega"}

    def omega_status(self) -> dict:
        runtime = _omega_runtime()
        return {
            "ok": True,
            "running": bool(runtime.get("payload") or runtime.get("named")),
            "payload": bool(runtime.get("payload")),
            "named": bool(runtime.get("named")),
        }

    def read_omega_log(self, payload: str = "") -> dict:
        try:
            parsed = json.loads(payload) if payload else {}
        except json.JSONDecodeError:
            parsed = {}
        if not isinstance(parsed, dict):
            parsed = {}
        try:
            offset = int(parsed.get("offset") or 0)
        except (TypeError, ValueError):
            offset = 0
        path = _last_session_log()
        if path is None:
            return {
                "ok": False,
                "error": "Omega folder was not found",
                "path": "",
                "offset": 0,
                "size": 0,
                "text": "",
                "reset": True,
            }
        if not path.is_file():
            return {
                "ok": False,
                "error": "Omega last-session log was not found",
                "path": str(path),
                "offset": 0,
                "size": 0,
                "text": "",
                "reset": True,
            }
        try:
            with path.open("rb") as fh:
                size = fh.seek(0, os.SEEK_END)
                reset = False
                start = offset
                if start < 0 or start > size:
                    start = 0
                    reset = True
                if start == 0 and size > LOG_MAX_BYTES:
                    start = size - LOG_MAX_BYTES
                    reset = True
                fh.seek(start)
                if start > 0:
                    fh.readline()
                raw = fh.read()
                new_offset = fh.tell()
        except OSError as exc:
            return {
                "ok": False,
                "error": str(exc) or "Could not read Omega log",
                "path": str(path),
                "offset": offset,
                "size": 0,
                "text": "",
                "reset": True,
            }
        text = raw.decode("utf-8", errors="replace").replace("\r\n", "\n").replace("\r", "\n")
        return {
            "ok": True,
            "path": str(path),
            "offset": new_offset,
            "size": size,
            "text": text,
            "reset": reset,
            "truncated": start > 0,
            "omegaRestart": _take_watch_notice(),
        }

    def window_begin_resize(self, edge: str = "se") -> dict:
        hit = RESIZE_HITS.get(str(edge or "").lower())
        if not hit:
            return {"ok": False}
        return _nchit(hit)

    def export_log(self, payload: str) -> dict[str, str | bool]:
        try:
            parsed = json.loads(payload)
        except json.JSONDecodeError:
            return {"ok": False, "error": "Invalid log payload"}
        if not isinstance(parsed, dict):
            return {"ok": False, "error": "Invalid log payload"}
        kind = str(parsed.get("format") or "").strip().lower()
        content = parsed.get("content")
        if kind not in {"html", "txt"}:
            return {"ok": False, "error": "Invalid export format"}
        if not isinstance(content, str) or not content.strip():
            return {"ok": False, "error": "Nothing to export"}
        if len(content) > 40_000_000:
            return {"ok": False, "error": "Log is too large to export"}
        stamp = time.strftime("%Y-%m-%d")
        if kind == "html":
            title = "Export log (HTML)"
            ext = ".html"
            types = [("HTML log", "*.html"), ("All files", "*.*")]
            initial = f"omegadash-log-{stamp}.html"
        else:
            title = "Export log (text)"
            ext = ".txt"
            types = [("Text log", "*.txt"), ("All files", "*.*")]
            initial = f"omegadash-log-{stamp}.txt"

        root = Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        filename = filedialog.asksaveasfilename(
            parent=root,
            title=title,
            defaultextension=ext,
            filetypes=types,
            initialfile=initial,
        )
        root.destroy()

        if not filename:
            return {"ok": False, "error": "cancelled"}

        Path(filename).write_text(content, encoding="utf-8")
        return {"ok": True, "path": filename}

    def get_forum_widget(self) -> dict:
        try:
            return {"ok": True, "data": _public_widget(_constelia_post("getForumWidget"))}
        except FileNotFoundError:
            return {"ok": False, "error": "Constelia API key is not set"}
        except urllib.error.HTTPError as exc:
            return {"ok": False, "error": _http_error_message(exc, "Could not load Constelia profile")}
        except urllib.error.URLError:
            return {"ok": False, "error": "Could not reach Constelia"}
        except json.JSONDecodeError:
            return {"ok": False, "error": "Constelia returned an invalid response"}
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc) or "Could not load Constelia profile"}

    def get_member(self) -> dict:
        try:
            return {
                "ok": True,
                "data": _public_member(_constelia_post("getMember", {"include_hidden": ""})),
            }
        except FileNotFoundError:
            return {"ok": False, "error": "Constelia API key is not set"}
        except urllib.error.HTTPError as exc:
            return {"ok": False, "error": _http_error_message(exc, "Could not load Constelia member")}
        except urllib.error.URLError:
            return {"ok": False, "error": "Could not reach Constelia"}
        except json.JSONDecodeError:
            return {"ok": False, "error": "Constelia returned an invalid response"}
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc) or "Could not load Constelia member"}

    def get_encyclopedia(self) -> dict:
        try:
            items = _encyclopedia_state()["items"]
            if not items:
                items = _encyclopedia_state(force=True)["items"]
            if not items:
                return {"ok": False, "error": "Could not load cloud scripts"}
            return {"ok": True, "data": _with_community_notes(items)}
        except urllib.error.HTTPError as exc:
            return {"ok": False, "error": _http_error_message(exc, "Could not load cloud scripts")}
        except urllib.error.URLError:
            return {"ok": False, "error": "Could not reach Constelia"}
        except json.JSONDecodeError:
            return {"ok": False, "error": "Constelia returned an invalid response"}
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc) or "Could not load cloud scripts"}

    def get_leaderboard(self, force: bool = False) -> dict:
        refresh = force is True or force == 1 or str(force).lower() == "true"
        try:
            rows = _community_leaderboard(force=refresh)
            if not rows:
                rows = _community_leaderboard(force=True)
            if not rows:
                return {"ok": False, "error": "Could not load leaderboard"}
            return {"ok": True, "data": rows}
        except FileNotFoundError:
            return {"ok": False, "error": "Constelia API key is not set"}
        except urllib.error.HTTPError as exc:
            return {"ok": False, "error": _http_error_message(exc, "Could not load leaderboard")}
        except urllib.error.URLError:
            return {"ok": False, "error": "Could not reach Constelia"}
        except json.JSONDecodeError:
            return {"ok": False, "error": "Constelia returned an invalid response"}
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc) or "Could not load leaderboard"}

    def get_omega_software(self, force: bool = False) -> dict:
        refresh = force is True or force == 1 or str(force).lower() == "true"
        try:
            data = _community_software(force=refresh)
            if not data:
                data = _community_software(force=True)
            if not data:
                return {"ok": False, "error": "Could not load Omega version"}
            return {"ok": True, "data": data}
        except FileNotFoundError:
            return {"ok": False, "error": "Constelia API key is not set"}
        except urllib.error.HTTPError as exc:
            return {"ok": False, "error": _http_error_message(exc, "Could not load Omega version")}
        except urllib.error.URLError:
            return {"ok": False, "error": "Could not reach Constelia"}
        except json.JSONDecodeError:
            return {"ok": False, "error": "Constelia returned an invalid response"}
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc) or "Could not load Omega version"}

    def set_script(self, script_id: object) -> dict:
        sid = _as_script_id(script_id)
        if sid is None:
            return {"ok": False, "error": "Invalid script id"}
        try:
            _constelia_post("setMember", {"option": "script"}, {"id": str(sid)})
            return {
                "ok": True,
                "data": _public_member(
                    _constelia_post("getMember", {"needs_update": "", "include_hidden": ""})
                ),
            }
        except FileNotFoundError:
            return {"ok": False, "error": "Constelia API key is not set"}
        except urllib.error.HTTPError as exc:
            return {"ok": False, "error": _http_error_message(exc, "Could not toggle script")}
        except urllib.error.URLError:
            return {"ok": False, "error": "Could not reach Constelia"}
        except json.JSONDecodeError:
            return {"ok": False, "error": "Constelia returned an invalid response"}
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc) or "Could not toggle script"}

    def set_script_config(self, payload: object) -> dict:
        if isinstance(payload, str):
            try:
                parsed = json.loads(payload)
            except json.JSONDecodeError:
                return {"ok": False, "error": "Invalid config"}
        elif isinstance(payload, dict):
            parsed = payload
        else:
            return {"ok": False, "error": "Invalid config"}
        if not isinstance(parsed, dict):
            return {"ok": False, "error": "Invalid config"}
        try:
            incoming = _incoming_settings(parsed.get("settings"))
            script_id = _as_script_id(parsed.get("id"))
            if script_id is None:
                key = str(parsed.get("key") or "")
                if key.startswith("id:"):
                    script_id = _as_script_id(key[3:])
            name_hint = str(parsed.get("name") or "")
            if not name_hint:
                key = str(parsed.get("key") or "")
                if key.startswith("name:"):
                    name_hint = key[5:]
            member = _constelia_post("getMember", {"include_hidden": ""})
            config = _apply_script_config(member, script_id, name_hint, incoming)
            blob = json.dumps(config, separators=(",", ":"), ensure_ascii=False)
            if len(blob.encode("utf-8")) > 500_000:
                return {"ok": False, "error": "Cloud configuration is too large"}
            _constelia_post(
                "setMember",
                {"option": "configuration", "sync": "", "needs_sync": ""},
                {"value": blob},
                lenient=True,
            )
            return {
                "ok": True,
                "data": _public_member(
                    _constelia_post("getMember", {"needs_update": "", "include_hidden": ""})
                ),
            }
        except FileNotFoundError:
            return {"ok": False, "error": "Constelia API key is not set"}
        except urllib.error.HTTPError as exc:
            return {"ok": False, "error": _http_error_message(exc, "Could not save script config")}
        except urllib.error.URLError:
            return {"ok": False, "error": "Could not reach Constelia"}
        except json.JSONDecodeError:
            return {"ok": False, "error": "Constelia returned an invalid response"}
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc) or "Could not save script config"}

    def sync_member(self) -> dict:
        try:
            return {
                "ok": True,
                "data": _public_member(_constelia_post("getMember", {"needs_update": "", "include_hidden": ""})),
            }
        except FileNotFoundError:
            return {"ok": False, "error": "Constelia API key is not set"}
        except urllib.error.HTTPError as exc:
            return {"ok": False, "error": _http_error_message(exc, "Could not sync Omega")}
        except urllib.error.URLError:
            return {"ok": False, "error": "Could not reach Constelia"}
        except json.JSONDecodeError:
            return {"ok": False, "error": "Constelia returned an invalid response"}
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc) or "Could not sync Omega"}

    def set_protection(self, level: object) -> dict:
        try:
            n = int(level)
        except (TypeError, ValueError):
            return {"ok": False, "error": "Invalid protection level"}
        if n not in PROTECTION_NAMES:
            return {"ok": False, "error": "Invalid protection level"}
        try:
            _constelia_post("setMember", {"option": "protection"}, {"level": str(n)})
            return {
                "ok": True,
                "data": {
                    "protection": n,
                    "protection_name": PROTECTION_NAMES[n],
                },
            }
        except FileNotFoundError:
            return {"ok": False, "error": "Constelia API key is not set"}
        except urllib.error.HTTPError as exc:
            return {"ok": False, "error": _http_error_message(exc, "Could not set protection")}
        except urllib.error.URLError:
            return {"ok": False, "error": "Could not reach Constelia"}
        except json.JSONDecodeError:
            return {"ok": False, "error": "Constelia returned an invalid response"}
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc) or "Could not set protection"}

    def open_forum(self, kind: str) -> dict[str, bool | str]:
        url = FORUM_LINKS.get(kind)
        if not url:
            return {"ok": False, "error": "Unknown forum link"}
        webbrowser.open(url)
        return {"ok": True}

    def open_url(self, url: str) -> dict:
        text = str(url or "").strip()
        parsed = urllib.parse.urlparse(text)
        if parsed.scheme not in {"http", "https", "steam"}:
            return {"ok": False, "error": "That link cannot be opened"}
        webbrowser.open(text)
        return {"ok": True}

    def get_api_keys(self) -> dict:
        return {"ok": True, "data": _api_key_status()}

    def save_api_keys(self, payload: str) -> dict:
        """Kept for callers outside the API keys dialog, which uses inv_save_key."""
        try:
            parsed = json.loads(payload)
        except json.JSONDecodeError:
            return {"ok": False, "error": "Invalid keys"}
        if not isinstance(parsed, dict):
            return {"ok": False, "error": "Invalid keys"}
        for name in SECRET_NAMES:
            value = parsed.get(name)
            if name not in parsed or value is None:
                continue
            error = _store_constelia_key(str(value).strip())
            if error:
                return {"ok": False, "error": error}
        return {"ok": True, "data": _api_key_status()}

    def reveal_api_key(self, name: str) -> dict:
        if name not in SECRET_NAMES:
            return {"ok": False, "error": "Unknown key"}
        value = _secret(str(name))
        if not value:
            return {"ok": False, "error": "No key saved"}
        return {"ok": True, "data": {"name": name, "value": value}}

    def load_ui_settings(self) -> dict:
        try:
            if not SETTINGS_PATH.is_file():
                return {"ok": True, "data": {}}
            parsed = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
            return {"ok": True, "data": parsed if isinstance(parsed, dict) else {}}
        except (OSError, json.JSONDecodeError):
            return {"ok": True, "data": {}}

    def save_ui_settings(self, payload: str) -> dict[str, bool | str]:
        try:
            parsed = json.loads(payload)
            if not isinstance(parsed, dict):
                return {"ok": False, "error": "Invalid settings"}
            allowed = {"theme", "compactNav", "altNav", "frostNav", "frostLogs", "frostStrength", "frostScale", "autoHideNav", "reduceMotion", "themeSpeed", "simulateLoot", "staticGradients", "bgFx", "bgFxOpts", "hiddenScripts", "hiddenScriptFields", "scriptBaselines", "cloudSortPopular", "cloudHideLibraries", "omegaRestartOnStall", "fullscreenMaximize", "colorSlots", "menuHotkey", "menuAlwaysOnTop"}
            clean = {key: parsed[key] for key in allowed if key in parsed}
            if "themeSpeed" in clean:
                try:
                    clean["themeSpeed"] = max(1, min(10, int(clean["themeSpeed"])))
                except (TypeError, ValueError):
                    clean.pop("themeSpeed", None)
            if "frostStrength" in clean:
                try:
                    clean["frostStrength"] = max(1, min(10, int(clean["frostStrength"])))
                except (TypeError, ValueError):
                    clean.pop("frostStrength", None)
            if "frostScale" in clean:
                try:
                    clean["frostScale"] = int(clean["frostScale"])
                except (TypeError, ValueError):
                    clean.pop("frostScale", None)
            if "bgFx" in clean:
                value = str(clean.get("bgFx") or "off").strip().lower()
                clean["bgFx"] = value if value in {"off", "particles", "neural", "mesh", "hive", "stars", "ripples", "orbits"} else "off"
                if clean["bgFx"] == "orbits":
                    clean["bgFx"] = "hive"
                if clean["bgFx"] == "ripples":
                    clean["bgFx"] = "stars"
            if "bgFxOpts" in clean:
                raw = clean.get("bgFxOpts") if isinstance(clean.get("bgFxOpts"), dict) else {}
                if isinstance(raw.get("orbits"), dict) and not isinstance(raw.get("hive"), dict):
                    raw = {**raw, "hive": raw.get("orbits") or {}}
                if isinstance(raw.get("ripples"), dict) and not isinstance(raw.get("stars"), dict):
                    raw = {**raw, "stars": raw.get("ripples") or {}}
                keys = {
                    "particles": ("count", "speed", "attract", "size", "links", "click", "clickAmt"),
                    "neural": ("count", "speed", "link", "mouse", "glow", "click", "clickAmt"),
                    "mesh": ("density", "pull", "radius", "click", "clickAmt", "clickScale"),
                    "hive": ("density", "radius", "glow", "click", "clickAmt"),
                    "stars": ("density", "size", "sizeJitter", "twinkle", "twinkleSpeed", "parallax", "showers", "showerJitter", "meteorSize", "meteorJitter", "meteorSpeed", "meteorSpeedScale", "burnout", "burnoutJitter"),
                }
                out: dict[str, dict[str, int]] = {}
                for mode, fields in keys.items():
                    block = raw.get(mode) if isinstance(raw.get(mode), dict) else {}
                    kept: dict[str, int] = {}
                    for field in fields:
                        fallback = 1 if field == "click" else 0 if field == "parallax" else 5
                        try:
                            kept[field] = max(0, min(10, int(block.get(field, fallback))))
                        except (TypeError, ValueError):
                            kept[field] = fallback
                    out[mode] = kept
                clean["bgFxOpts"] = out
            if "hiddenScripts" in clean:
                raw = clean.get("hiddenScripts")
                if isinstance(raw, list):
                    keys: list[str] = []
                    seen: set[str] = set()
                    for item in raw:
                        key = str(item).strip()[:80]
                        if not key or key in seen or key == "name:":
                            continue
                        if not (key.startswith("id:") or key.startswith("name:")):
                            continue
                        seen.add(key)
                        keys.append(key)
                        if len(keys) >= 200:
                            break
                    clean["hiddenScripts"] = keys
                else:
                    clean.pop("hiddenScripts", None)
            if "hiddenScriptFields" in clean:
                raw = clean.get("hiddenScriptFields")
                if isinstance(raw, dict):
                    hidden_fields: dict[str, dict[str, bool]] = {}
                    for key, fields in raw.items():
                        name = str(key).strip()[:80]
                        if not name or name == "name:" or name in hidden_fields:
                            continue
                        if not (name.startswith("id:") or name.startswith("name:")):
                            continue
                        src = fields if isinstance(fields, dict) else {}
                        kept: dict[str, bool] = {}
                        for field, on in list(src.items())[:80]:
                            fname = str(field).strip()[:80]
                            if fname and on:
                                kept[fname] = True
                        if kept:
                            hidden_fields[name] = kept
                        if len(hidden_fields) >= 200:
                            break
                    clean["hiddenScriptFields"] = hidden_fields
                else:
                    clean.pop("hiddenScriptFields", None)
            if "scriptBaselines" in clean:
                raw = clean.get("scriptBaselines")
                if isinstance(raw, dict):
                    baselines: dict[str, dict] = {}
                    for key, cfg in raw.items():
                        name = str(key).strip()[:80]
                        if not name or name == "name:" or name in baselines:
                            continue
                        if not (name.startswith("id:") or name.startswith("name:")):
                            continue
                        if not isinstance(cfg, dict):
                            continue
                        baselines[name] = {
                            str(field): _clip_setting(val)
                            for field, val in list(cfg.items())[:48]
                        }
                        if len(baselines) >= 200:
                            break
                    clean["scriptBaselines"] = baselines
                else:
                    clean.pop("scriptBaselines", None)
            if "colorSlots" in clean:
                raw = clean.get("colorSlots")
                src = raw if isinstance(raw, list) else []
                slots: list[str] = []
                for i in range(5):
                    item = str(src[i] if i < len(src) else "").strip().lstrip("#").upper()
                    if re.fullmatch(r"[0-9A-F]{6}([0-9A-F]{2})?", item):
                        slots.append(item if len(item) == 8 else f"{item}FF")
                    else:
                        slots.append("")
                clean["colorSlots"] = slots
            SETTINGS_PATH.write_text(json.dumps(clean, indent=2), encoding="utf-8")
            _refresh_fullscreen_pref()
            _load_menu_prefs()
            return {"ok": True}
        except (OSError, json.JSONDecodeError):
            return {"ok": False, "error": "Could not save settings"}

    def get_loot_history(self) -> dict:
        try:
            return {"ok": True, "data": telemetry.list_loot_rolls()}
        except (OSError, sqlite3.Error):
            return {"ok": False, "error": "Could not load loot history", "data": []}

    def roll_loot(self, simulate: bool = False) -> dict:
        try:
            extra = {"option": "roll_loot"}
            simulating = simulate is True or simulate == 1 or str(simulate).lower() == "true"
            if simulating:
                extra["sim"] = ""
            raw = _constelia_post("setMember", extra)
            if "success" in raw:
                success = bool(raw.get("success"))
            else:
                success = bool(raw.get("message")) and not raw.get("error")
            message = str(raw.get("message") or raw.get("error") or "")
            if not message and not success:
                message = "Loot roll failed"
            if success:
                telemetry.record_loot_roll(simulating, True, message)
            return {
                "ok": success,
                "success": success,
                "message": message,
                "data": {"success": success, "message": message},
                "history": telemetry.list_loot_rolls(),
            }
        except FileNotFoundError:
            return {"ok": False, "success": False, "message": "Constelia API key is not set"}
        except urllib.error.HTTPError as exc:
            return {"ok": False, "success": False, "message": _http_error_message(exc, "Could not roll loot")}
        except urllib.error.URLError:
            return {"ok": False, "success": False, "message": "Could not reach Constelia"}
        except json.JSONDecodeError:
            return {"ok": False, "success": False, "message": "Constelia returned an invalid response"}
        except (OSError, ValueError) as exc:
            return {"ok": False, "success": False, "message": str(exc) or "Could not roll loot"}


def main() -> None:
    global _geometry, _OMEGA_DIR, _user_maximized
    os.chdir(APP_DIR)
    _filter_chromium_stderr()
    _prime_omega_dir()
    telemetry.init_db()
    _ensure_omega_dir()
    state = _load_window_state()
    _geometry = dict(state)
    api = DashboardApi()
    api._maximized = bool(state.get("maximized"))
    _user_maximized = bool(state.get("maximized"))
    _refresh_fullscreen_pref()
    _load_menu_prefs()
    _start_rootlink_watch()
    create_args = {
        # Logical pixels here; _restore_geometry snaps the exact physical rect
        # once the window is up.
        "width": _to_logical(state["width"]),
        "height": _to_logical(state["height"]),
        "min_size": (MIN_WINDOW["width"], MIN_WINDOW["height"]),
        "background_color": "#080b0f",
        "text_select": False,
        "frameless": True,
        "easy_drag": False,
        "shadow": True,
        "resizable": True,
        "on_top": _menu_always_on_top,
    }
    if "x" in state and "y" in state and _on_screen(
        state["x"], state["y"], state["width"], state["height"]
    ):
        create_args["x"] = _to_logical(state["x"])
        create_args["y"] = _to_logical(state["y"])
    window = webview.create_window(
        APP_TITLE,
        url=(BUNDLE_DIR / "index.html").as_uri(),
        js_api=api,
        **create_args,
    )
    window.events.shown += _hide_native_caption
    window.events.shown += _on_window_shown
    window.events.loaded += _maximize_when_ready
    window.events.resized += _on_resized
    window.events.moved += _on_moved
    window.events.closing += _on_closing
    window.events.closed += _on_closed

    # WebView2 is used automatically on Windows when its runtime is available.
    icon = BUNDLE_DIR / "icons" / "omegadash.ico"
    # Persistent storage keeps the Steam sign-in for the CS2 inventory tab.
    webview.start(
        debug="--debug" in sys.argv,
        private_mode=False,
        storage_path=str(WEBVIEW_DATA_DIR),
        icon=str(icon) if icon.is_file() else None,
    )


if __name__ == "__main__":
    main()
