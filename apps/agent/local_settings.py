"""Per-user settings. Windows protects the saved credential with DPAPI."""
from __future__ import annotations
import base64
import ctypes
from ctypes import wintypes
import json
import logging
import os
from pathlib import Path
import subprocess
import sys

log = logging.getLogger("printbuddy-agent")

CONFIG_DIR = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / ".config"))) / "HIMMER"

_ES_CONTINUOUS = 0x80000000
_ES_SYSTEM_REQUIRED = 0x00000001


def set_keep_awake(enabled: bool) -> bool:
    """Prevent or allow Windows sleep/hibernate while the agent is running."""
    if sys.platform != "win32":
        return False
    try:
        fn = ctypes.windll.kernel32.SetThreadExecutionState
        fn.argtypes = [wintypes.DWORD]
        fn.restype = wintypes.DWORD
        flags = (_ES_CONTINUOUS | _ES_SYSTEM_REQUIRED) if enabled else _ES_CONTINUOUS
        return bool(fn(flags))
    except Exception as exc:
        log.warning("Could not update Windows keep-awake state: %s", exc)
        return False


def restrict_dir_acl(directory: Path) -> None:
    """Restrict directory permissions to the current Windows user and SYSTEM."""
    if sys.platform != "win32":
        return
    username = os.environ.get("USERNAME", "")
    domain = os.environ.get("USERDOMAIN", "")
    principal = f"{domain}\\{username}" if (domain and username) else username
    if not principal:
        return
    try:
        result = subprocess.run(
            [
                "icacls.exe",
                str(directory),
                "/inheritance:r",
                "/grant:r",
                f"{principal}:(OI)(CI)F",
                "SYSTEM:(OI)(CI)F",
            ],
            capture_output=True,
            text=True,
            timeout=15,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        if result.returncode != 0:
            log.warning("Could not restrict ACL on %s: %s", directory, result.stderr.strip() or result.stdout.strip())
    except Exception as exc:
        log.warning("Could not restrict ACL on %s: %s", directory, exc)


def ensure_config_dir(path: Path | None = None) -> Path:
    """Create the agent config directory and lock down its ACL on creation."""
    target = path or CONFIG_DIR
    created = not target.exists()
    target.mkdir(parents=True, exist_ok=True)
    if created:
        restrict_dir_acl(target)
    return target


class Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]


def crypt(data: bytes, decrypt: bool = False) -> bytes:
    if sys.platform != "win32":
        raise RuntimeError("Windows credential protection is unavailable")
    buffer = ctypes.create_string_buffer(data)
    source = Blob(len(data), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte)))
    result = Blob()
    function = ctypes.windll.crypt32.CryptUnprotectData if decrypt else ctypes.windll.crypt32.CryptProtectData
    if not function(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(result)):
        raise RuntimeError("Could not access the saved Windows credential")
    try:
        return ctypes.string_at(result.data, result.size)
    finally:
        ctypes.windll.kernel32.LocalFree.argtypes = [ctypes.c_void_p]
        ctypes.windll.kernel32.LocalFree(result.data)


def load_settings() -> dict:
    path = CONFIG_DIR / "config.json"
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    encrypted = data.pop("AGENT_TOKEN_DPAPI", None)
    if encrypted:
        data["AGENT_TOKEN"] = crypt(base64.b64decode(encrypted), decrypt=True).decode("utf-8")
    return data


def save_settings(settings: dict) -> None:
    ensure_config_dir(CONFIG_DIR)
    data = dict(settings)
    if sys.platform == "win32" and data.get("AGENT_TOKEN"):
        data["AGENT_TOKEN_DPAPI"] = base64.b64encode(crypt(data.pop("AGENT_TOKEN").encode())).decode("ascii")
    temporary = CONFIG_DIR / "config.json.tmp"
    with open(temporary, "w", encoding="utf-8") as file:
        json.dump(data, file, indent=2)
    if sys.platform != "win32":
        temporary.chmod(0o600)
    os.replace(temporary, CONFIG_DIR / "config.json")
