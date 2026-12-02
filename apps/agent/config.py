from __future__ import annotations

import ipaddress
import os
from pathlib import Path
from typing import Any, Mapping
from urllib.parse import urlparse

import local_settings

_CONFIG_CACHE: dict[str, Any] | None = None

_EXPORTED_KEYS = {
    "API_BASE",
    "SHOP_ID",
    "AGENT_TOKEN",
    "PRINTER_NAME",
    "POLL_INTERVAL",
    "HEARTBEAT_INTERVAL",
    "PRINT_MODE",
    "SIMULATE_PRINT_SECONDS",
    "SIMULATE_FAIL",
    "CAPABILITY_REFRESH_MINUTES",
    "AGENT_SOUND_ENABLED",
    "CONFIG_DIR",
}


def is_loopback_host(hostname: str | None) -> bool:
    if not hostname:
        return False
    host = hostname.strip().strip("[]").lower()
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def validate_api_base(url: str) -> str:
    cleaned = url.strip().rstrip("/")
    parsed = urlparse(cleaned)
    if parsed.scheme == "https" and parsed.netloc and parsed.hostname:
        return cleaned
    if parsed.scheme == "http" and parsed.netloc and is_loopback_host(parsed.hostname):
        return cleaned
    raise ValueError(
        f"API_BASE must use https:// (http:// is only allowed for loopback dev): {cleaned!r}"
    )


def _read_dotenv_values() -> dict[str, str]:
    merged: dict[str, str] = {}
    try:
        from dotenv import dotenv_values
    except ImportError:
        return merged
    env_dir = Path(__file__).resolve().parent
    for filename in (".env", ".env.local"):
        path = env_dir / filename
        if path.is_file():
            for key, val in dotenv_values(path).items():
                if val is not None:
                    merged[key] = str(val)
    return merged


def load_config(
    *,
    include_saved: bool = True,
    env: Mapping[str, str] | None = None,
    saved: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Resolve agent configuration without mutating os.environ.

    Precedence: saved config.json/DPAPI > ambient env > .env.local/.env > defaults.
    """
    merged_env: dict[str, str] = {}
    if env is None:
        merged_env.update(_read_dotenv_values())
        merged_env.update(os.environ)
    else:
        merged_env.update({k: str(v) for k, v in env.items()})

    saved_cfg: dict[str, Any] = {}
    if saved is not None:
        saved_cfg = dict(saved)
    elif include_saved:
        saved_cfg = local_settings.load_settings()

    def _pick(keys: tuple[str, ...], default: str) -> str:
        for key in keys:
            if key in saved_cfg and saved_cfg[key] is not None:
                return str(saved_cfg[key])
        for key in keys:
            if key in merged_env and merged_env[key] != "":
                return str(merged_env[key])
        return default

    raw_api_base = _pick(("PRINTBUDDY_API_BASE", "API_BASE"), "http://localhost:3000")
    api_base = validate_api_base(raw_api_base)

    sound_raw: Any = None
    if "AGENT_SOUND_ENABLED" in saved_cfg and saved_cfg["AGENT_SOUND_ENABLED"] is not None:
        sound_raw = saved_cfg["AGENT_SOUND_ENABLED"]
    elif "AGENT_SOUND_ENABLED" in merged_env:
        sound_raw = merged_env["AGENT_SOUND_ENABLED"]

    if isinstance(sound_raw, bool):
        sound_enabled: bool | None = sound_raw
    elif sound_raw is not None:
        sound_enabled = str(sound_raw).lower() in ("1", "true", "yes")
    else:
        sound_enabled = None

    return {
        "API_BASE": api_base,
        "SHOP_ID": _pick(("SHOP_ID",), "00000000-0000-0000-0000-000000000001"),
        "AGENT_TOKEN": _pick(("AGENT_TOKEN",), "paste_token_from_seed_output_here"),
        "PRINTER_NAME": _pick(("PRINTER_NAME",), "HP_LaserJet"),
        "POLL_INTERVAL": max(1, int(_pick(("POLL_INTERVAL",), "3"))),
        "HEARTBEAT_INTERVAL": max(1, int(_pick(("HEARTBEAT_INTERVAL",), "5"))),
        "PRINT_MODE": _pick(("PRINTBUDDY_PRINT_MODE", "PRINT_MODE"), "simulate"),
        "SIMULATE_PRINT_SECONDS": max(0, int(_pick(("SIMULATE_PRINT_SECONDS",), "3"))),
        "SIMULATE_FAIL": _pick(("SIMULATE_FAIL",), "none"),
        "CAPABILITY_REFRESH_MINUTES": max(1, int(_pick(("CAPABILITY_REFRESH_MINUTES",), "30"))),
        "AGENT_SOUND_ENABLED": sound_enabled,
        "CONFIG_DIR": local_settings.CONFIG_DIR,
    }


def reload() -> dict[str, Any]:
    global _CONFIG_CACHE
    _CONFIG_CACHE = load_config(include_saved=True)
    return _CONFIG_CACHE


def __getattr__(name: str) -> Any:
    global _CONFIG_CACHE
    if name in _EXPORTED_KEYS:
        if _CONFIG_CACHE is None:
            _CONFIG_CACHE = load_config(include_saved=True)
        return _CONFIG_CACHE[name]
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
