"""HIMMER Print Agent — polls the API for jobs and prints them.

Supports three print modes (PRINTBUDDY_PRINT_MODE):
  simulate — log the command that would run, sleep, report printed
  virtual  — send to a cups-pdf virtual printer (exercises real CUPS path)
  real     — send to a physical printer via CUPS (Linux) or SumatraPDF (Windows)
"""
from __future__ import annotations

import inspect
import json
import logging
import os
import random
import re
import sys
import tempfile
import threading
import time
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Callable
from urllib.parse import urlparse, urlsplit, urlunsplit
import requests

import config as _config_mod
from agent_version import AGENT_VERSION
import job_queue
import local_settings
from printing.capabilities import discover_capabilities, FULL_DEFAULT
from printing.cups_printer import (
    build_cups_options,
    format_cups_command,
    print_cups,
    query_cups_job_status,
)
from printing.discovery import get_discovered_printers
from printing.windows_printer import print_windows, query_windows_job_status
from audio import announcer as audio

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
log = logging.getLogger("printbuddy-agent")

MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024  # 50 MB
MAX_BACKOFF_SECONDS = 60.0
_PERMANENT_STATUS_4XX = frozenset({400, 404, 409, 422})
_VALID_HEARTBEAT_STATUSES = frozenset({"online", "offline", "paper_jam", "out_of_paper"})
_URL_QUERY_RE = re.compile(r"(https?://[^\s\"'<>?#]+)\?[^\s\"'<>#]*")

_ORIG_REQUESTS_GET = requests.get
_ORIG_REQUESTS_POST = requests.post
_session = requests.Session()

_state_lock = threading.RLock()
_cash_lock = threading.Lock()
_cleanup_lock = threading.Lock()
_queue_lock = threading.Lock()
_thread_local = threading.local()
_auth_revoked = threading.Event()

_job_queue: job_queue.JobQueue | None = None
_job_queue_path: Path | None = None
_last_known_caps: dict | None = None
_caps_refresh_requested = threading.Event()  # set when the selected printer changes
CASH_REQUEST_HANDLER = None
CONNECTION_STATUS_HANDLER = None
_seen_cash_requests: set[str] = set()

# Load non-saved defaults/env at import time so tests never hit host config.json/DPAPI.
_initial_cfg = _config_mod.load_config(include_saved=False)
API_BASE: str = _initial_cfg["API_BASE"]
SHOP_ID: str = _initial_cfg["SHOP_ID"]
AGENT_TOKEN: str = _initial_cfg["AGENT_TOKEN"]
PRINTER_NAME: str = _initial_cfg["PRINTER_NAME"]
POLL_INTERVAL: int = _initial_cfg["POLL_INTERVAL"]
HEARTBEAT_INTERVAL: int = _initial_cfg["HEARTBEAT_INTERVAL"]
PRINT_MODE: str = _initial_cfg["PRINT_MODE"]
SIMULATE_PRINT_SECONDS: int = _initial_cfg["SIMULATE_PRINT_SECONDS"]
SIMULATE_FAIL: str = _initial_cfg["SIMULATE_FAIL"]
CAPABILITY_REFRESH_MINUTES: int = _initial_cfg["CAPABILITY_REFRESH_MINUTES"]
AGENT_SOUND_ENABLED: bool | None = _initial_cfg["AGENT_SOUND_ENABLED"]
CONFIG_DIR: Path = _initial_cfg["CONFIG_DIR"]

HEADERS = {"Authorization": f"Bearer {AGENT_TOKEN}"}
PENDING_STATUS_FILE = CONFIG_DIR / "pending-print-status.json"
PENDING_CLEANUP_FILE = CONFIG_DIR / "pending-temp-cleanup.json"


def _queue_db_path() -> Path:
    return CONFIG_DIR / "agent_queue.db"


def _get_queue() -> job_queue.JobQueue:
    global _job_queue, _job_queue_path
    with _queue_lock:
        target = _queue_db_path()
        if _job_queue is None or _job_queue_path != target:
            if _job_queue is not None:
                _job_queue.close()
            _job_queue = job_queue.JobQueue(target)
            _job_queue_path = target
        return _job_queue


def _close_queue() -> None:
    global _job_queue, _job_queue_path
    with _queue_lock:
        if _job_queue is not None:
            _job_queue.close()
            _job_queue = None
            _job_queue_path = None


def reload_config() -> dict:
    """Reload configuration including saved DPAPI/config.json settings."""
    global API_BASE, SHOP_ID, AGENT_TOKEN, PRINTER_NAME, POLL_INTERVAL, HEARTBEAT_INTERVAL
    global PRINT_MODE, SIMULATE_PRINT_SECONDS, SIMULATE_FAIL, CAPABILITY_REFRESH_MINUTES
    global AGENT_SOUND_ENABLED, CONFIG_DIR, HEADERS, PENDING_STATUS_FILE, PENDING_CLEANUP_FILE
    global _job_queue, _job_queue_path

    cfg = _config_mod.load_config(include_saved=True)
    with _state_lock:
        API_BASE = cfg["API_BASE"]
        SHOP_ID = cfg["SHOP_ID"]
        AGENT_TOKEN = cfg["AGENT_TOKEN"]
        PRINTER_NAME = cfg["PRINTER_NAME"]
        POLL_INTERVAL = cfg["POLL_INTERVAL"]
        HEARTBEAT_INTERVAL = cfg["HEARTBEAT_INTERVAL"]
        PRINT_MODE = cfg["PRINT_MODE"]
        SIMULATE_PRINT_SECONDS = cfg["SIMULATE_PRINT_SECONDS"]
        SIMULATE_FAIL = cfg["SIMULATE_FAIL"]
        CAPABILITY_REFRESH_MINUTES = cfg["CAPABILITY_REFRESH_MINUTES"]
        AGENT_SOUND_ENABLED = cfg["AGENT_SOUND_ENABLED"]
        CONFIG_DIR = cfg["CONFIG_DIR"]
        HEADERS = {"Authorization": f"Bearer {AGENT_TOKEN}"}
        PENDING_STATUS_FILE = CONFIG_DIR / "pending-print-status.json"
        PENDING_CLEANUP_FILE = CONFIG_DIR / "pending-temp-cleanup.json"
    with _queue_lock:
        if _job_queue is not None and _job_queue_path != _queue_db_path():
            _job_queue.close()
            _job_queue = None
            _job_queue_path = None
    return cfg


# ── URL / logging safety helpers ─────────────────────────


def scrub_url(url: str) -> str:
    """Strip query string and fragment before logging any URL."""
    try:
        parts = urlsplit(url)
        return urlunsplit((parts.scheme, parts.netloc, parts.path, "", ""))
    except Exception:
        return "<invalid-url>"


def scrub_text(text: str) -> str:
    """Remove query strings from any URL embedded in exception messages."""
    return _URL_QUERY_RE.sub(r"\1", str(text))


def _validate_download_url(url: str) -> str:
    parsed = urlparse(url.strip())
    if parsed.scheme == "https" and parsed.netloc and parsed.hostname:
        return url.strip()
    if parsed.scheme == "http" and parsed.netloc and _config_mod.is_loopback_host(parsed.hostname):
        return url.strip()
    raise ValueError(f"Refusing insecure download URL: {scrub_url(url)}")


def _http_get(url: str, **kwargs):
    if requests.get is not _ORIG_REQUESTS_GET:
        return requests.get(url, **kwargs)
    return _session.get(url, **kwargs)


def _http_post(url: str, **kwargs):
    if requests.post is not _ORIG_REQUESTS_POST:
        return requests.post(url, **kwargs)
    return _session.post(url, **kwargs)


def _mark_auth_revoked() -> None:
    if not _auth_revoked.is_set():
        _auth_revoked.set()
        log.error("Agent token rejected (401 Unauthorized). Re-pair this computer from your HIMMER dashboard.")
    if CONNECTION_STATUS_HANDLER:
        CONNECTION_STATUS_HANDLER({"connected": False, "authRevoked": True})


def _status_code_from_exc(exc: Exception) -> int | None:
    resp = getattr(exc, "response", None)
    code = getattr(resp, "status_code", None)
    return int(code) if isinstance(code, int) else None


def _backoff_delay(base_seconds: float, failures: int) -> float:
    if failures <= 0:
        return float(base_seconds)
    raw = min(MAX_BACKOFF_SECONDS, float(base_seconds) * (2 ** min(failures, 5)))
    return raw * random.uniform(0.8, 1.2)


# ── Temp file cleanup helpers ────────────────────────────


def _record_deferred_cleanup(file_path: str) -> None:
    with _cleanup_lock:
        try:
            local_settings.ensure_config_dir(CONFIG_DIR)
            existing: list[str] = []
            if PENDING_CLEANUP_FILE.exists():
                try:
                    data = json.loads(PENDING_CLEANUP_FILE.read_text(encoding="utf-8"))
                    if isinstance(data, list):
                        existing = [str(p) for p in data]
                except Exception:
                    existing = []
            if file_path not in existing:
                existing.append(file_path)
            staged = PENDING_CLEANUP_FILE.with_suffix(".tmp")
            staged.write_text(json.dumps(existing), encoding="utf-8")
            os.replace(staged, PENDING_CLEANUP_FILE)
        except Exception as exc:
            log.warning("Could not record deferred temp cleanup for %s: %s", file_path, exc)


def _safe_unlink(file_path: str | Path, *, retries: int = 3, base_delay: float = 0.25) -> bool:
    path_str = str(file_path)
    last_err: OSError | None = None
    for attempt in range(retries + 1):
        try:
            os.unlink(path_str)
            return True
        except FileNotFoundError:
            return True
        except OSError as err:
            last_err = err
            if attempt < retries:
                time.sleep(base_delay * (2 ** attempt))
    log.warning("Could not delete temp file %s (%s) — queuing deferred cleanup", path_str, last_err)
    _record_deferred_cleanup(path_str)
    return False


def cleanup_deferred_temp_files() -> None:
    """Delete leftover HIMMER temp PDFs recorded from prior runs."""
    with _cleanup_lock:
        targets: list[Path] = []
        if PENDING_CLEANUP_FILE.exists():
            try:
                data = json.loads(PENDING_CLEANUP_FILE.read_text(encoding="utf-8"))
                if isinstance(data, list):
                    targets.extend(Path(str(p)) for p in data)
            except Exception:
                pass
        temp_dir = Path(tempfile.gettempdir())
        try:
            for leftover in temp_dir.glob("himmer-job-*.pdf"):
                if leftover not in targets:
                    targets.append(leftover)
        except OSError:
            pass

        remaining: list[str] = []
        for target in targets:
            try:
                if target.exists():
                    target.unlink()
                    log.info("Cleaned up leftover temp file %s", target)
            except OSError as err:
                log.warning("Deferred cleanup could not delete %s: %s", target, err)
                remaining.append(str(target))

        try:
            if remaining:
                local_settings.ensure_config_dir(CONFIG_DIR)
                staged = PENDING_CLEANUP_FILE.with_suffix(".tmp")
                staged.write_text(json.dumps(remaining), encoding="utf-8")
                os.replace(staged, PENDING_CLEANUP_FILE)
            else:
                PENDING_CLEANUP_FILE.unlink(missing_ok=True)
        except OSError:
            pass


def forget_cash_request(job_id: str) -> None:
    with _cash_lock:
        _seen_cash_requests.discard(job_id)


# ── API helpers ──────────────────────────────────────────


def _compute_heartbeat_printer_status(printer_name: str, discovered: list[dict]) -> str:
    matched = next((p for p in discovered if p.get("name") == printer_name), None)
    if not matched:
        return "offline"
    if matched.get("available") is False:
        st = matched.get("status")
        if st in _VALID_HEARTBEAT_STATUSES:
            return st
        return "offline"
    return "online"


# The Windows 7 app is the only build made with Python 3.8, so that tells the two Windows builds apart.
AGENT_VARIANT = "linux" if sys.platform != "win32" else ("win7" if sys.version_info[:2] <= (3, 8) else "windows")

# Windows reports a printer as offline/error for a moment while it wakes, switches network
# protocol or spools a job. Those blips must not flip the shop offline for customers.
DISCOVERY_CACHE_SECONDS = 10   # reuse one printer scan for this long (each scan spawns PowerShell)
DISCOVERY_STALE_OK_SECONDS = 60  # if a scan fails (spooler busy while printing), reuse the last good one
OFFLINE_GRACE_SECONDS = 20     # a printer must look unavailable this long before we report it so
_discovery_cache: tuple[float, list[dict] | None] = (0.0, None)
_unavailable_since: float | None = None
DISCONNECT_AFTER_FAILURES = 3  # one dropped heartbeat (Wi-Fi blip, slow server) must not show "disconnected"
_heartbeat_failures = 0


def _reset_presence_state() -> None:
    global _discovery_cache, _unavailable_since, _heartbeat_failures
    _discovery_cache = (0.0, None)
    _unavailable_since = None
    _heartbeat_failures = 0


def _discover_printers_cached() -> list[dict]:
    global _discovery_cache
    now = time.monotonic()
    cached_at, cached = _discovery_cache
    if cached is not None and now - cached_at < DISCOVERY_CACHE_SECONDS:
        return cached
    try:
        found = get_discovered_printers()
    except Exception:
        if cached is not None and now - cached_at < DISCOVERY_STALE_OK_SECONDS:
            log.warning("Printer scan failed; using the previous result.")
            return cached
        raise
    _discovery_cache = (now, found)
    return found


def _apply_offline_grace(printer_name: str, discovered: list[dict], status: str) -> tuple[list[dict], str]:
    """Keep a selected printer 'online' until it has looked unavailable for OFFLINE_GRACE_SECONDS."""
    global _unavailable_since
    if status == "online":
        _unavailable_since = None
        return discovered, status
    now = time.monotonic()
    if _unavailable_since is None:
        _unavailable_since = now
    installed = any(p.get("name") == printer_name for p in discovered)
    if installed and now - _unavailable_since < OFFLINE_GRACE_SECONDS:
        patched = [
            {**p, "available": True, "status": "ready"} if p.get("name") == printer_name else p
            for p in discovered
        ]
        return patched, "online"
    return discovered, status


def heartbeat(printer_status: str = "online") -> dict:
    global PRINTER_NAME, _last_known_caps
    try:
        with _state_lock:
            current_printer = PRINTER_NAME
            api_base = API_BASE
            headers = dict(HEADERS)

        payload: dict = {"printerStatus": printer_status}
        try:
            discovered = _discover_printers_cached()
            resolved = _compute_heartbeat_printer_status(current_printer, discovered)
            discovered, _ = _apply_offline_grace(current_printer, discovered, resolved)
            payload["discoveredPrinters"] = discovered
        except Exception:
            discovered = []
            payload["discoveryError"] = True
            log.warning("Printer discovery failed; reporting the computer connection separately.")
        payload["printerName"] = current_printer
        payload["agentVersion"] = AGENT_VERSION
        payload["agentVariant"] = AGENT_VARIANT
        resolved_status = _compute_heartbeat_printer_status(current_printer, discovered)
        payload["printerStatus"] = resolved_status

        resp = _http_post(
            f"{api_base}/api/agent/heartbeat",
            json=payload,
            headers=headers,
            timeout=10,
        )
        if getattr(resp, "status_code", None) == 401:
            _mark_auth_revoked()
            return {}
        resp.raise_for_status()
        data = resp.json()
        global _heartbeat_failures
        _heartbeat_failures = 0
        if CONNECTION_STATUS_HANDLER:
            CONNECTION_STATUS_HANDLER({
                **data,
                "connected": True,
                "discoveryError": payload.get("discoveryError", False),
                "discoveredPrinters": discovered,
            })
        printer_cfg = data.get("printerConfig")
        if printer_cfg is not None:
            selected = printer_cfg.get("os_printer_name") or ""
            with _state_lock:
                if selected != PRINTER_NAME:
                    PRINTER_NAME = selected
                    _last_known_caps = None
                    _caps_refresh_requested.set()
                    log.info("Printer selection updated from dashboard: %s", selected or "not configured")
        log.info("Heartbeat sent to server (printer_status=%s)", resolved_status)
        return data
    except Exception as e:
        if _status_code_from_exc(e) == 401:
            _mark_auth_revoked()
            return {}
        _heartbeat_failures += 1
        if CONNECTION_STATUS_HANDLER and _heartbeat_failures >= DISCONNECT_AFTER_FAILURES:
            CONNECTION_STATUS_HANDLER({"connected": False})
        log.warning("Heartbeat failed: %s", scrub_text(str(e)))
        return {}


def _post_job_status(job_id: str, status: str, reason: str | None = None) -> tuple[str, str | None]:
    """POST job status to server and return ('ok'|'permanent_4xx'|'unauthorized'|'retryable', error_text)."""
    payload: dict = {"status": status}
    if reason:
        payload["reason"] = reason
    with _state_lock:
        api_base = API_BASE
        headers = dict(HEADERS)
    try:
        resp = _http_post(
            f"{api_base}/api/agent/jobs/{job_id}/status",
            json=payload,
            headers=headers,
            timeout=10,
        )
        resp_status = getattr(resp, "status_code", None)
        if resp_status == 401:
            _mark_auth_revoked()
            return "unauthorized", "HTTP 401"
        resp.raise_for_status()
        return "ok", None
    except requests.exceptions.HTTPError as e:
        code = _status_code_from_exc(e)
        if code == 401:
            _mark_auth_revoked()
            return "unauthorized", "HTTP 401"
        if code in _PERMANENT_STATUS_4XX:
            return "permanent_4xx", f"HTTP {code}"
        return "retryable", scrub_text(str(e))
    except Exception as e:
        return "retryable", scrub_text(str(e))


def update_status(job_id: str, status: str, reason: str | None = None) -> bool:
    terminal = status in ("printed", "print_failed")
    if terminal:
        ack_status = (
            job_queue.STATUS_PRINTED_PENDING_ACK
            if status == "printed"
            else job_queue.STATUS_FAILED_PENDING_ACK
        )
        queue = _get_queue()
        queue.mark_pending_ack(job_id, ack_status, failure_reason=reason)
        outcome, err = _post_job_status(job_id, status, reason)
        if outcome == "ok":
            queue.mark_done(job_id)
            log.info("[%s] → %s%s", job_id[:8], status, f" ({reason})" if reason else "")
            return True
        if outcome == "permanent_4xx":
            log.warning(
                "[%s] Permanent %s reporting %s — dropping pending status to unblock queue",
                job_id[:8], err, status,
            )
            queue.mark_done(job_id)
            return True
        queue.record_ack_attempt(job_id, err)
        if outcome != "unauthorized":
            log.error("[%s] Failed to update status to %s: %s", job_id[:8], status, err)
        return False

    outcome, err = _post_job_status(job_id, status, reason)
    _thread_local.last_nonterminal_outcome = outcome
    if outcome == "ok":
        log.info("[%s] → %s%s", job_id[:8], status, f" ({reason})" if reason else "")
        return True
    if outcome == "permanent_4xx":
        log.error("[%s] Server rejected %s with %s", job_id[:8], status, err)
    elif outcome != "unauthorized":
        log.error("[%s] Failed to update status to %s: %s", job_id[:8], status, err)
    return False


def flush_pending_status() -> bool:
    """Flush all pending terminal status acks in FIFO order before accepting new paid jobs."""
    has_legacy = PENDING_STATUS_FILE.exists()
    has_db = _queue_db_path().exists() or _job_queue is not None
    if not has_legacy and not has_db:
        return True

    queue = _get_queue()
    if has_legacy:
        queue.migrate_legacy_status_file(PENDING_STATUS_FILE)

    pending = queue.list_pending_acks()
    for row in pending:
        job_id = row["job_id"]
        server_status = (
            "printed"
            if row["status"] == job_queue.STATUS_PRINTED_PENDING_ACK
            else "print_failed"
        )
        reason = row.get("failure_reason")
        outcome, err = _post_job_status(job_id, server_status, reason)
        if outcome == "ok":
            queue.mark_done(job_id)
            log.info("[%s] → %s%s", job_id[:8], server_status, f" ({reason})" if reason else "")
        elif outcome == "permanent_4xx":
            log.warning(
                "[%s] Permanent %s reporting %s — dropping pending status to unblock queue",
                job_id[:8], err, server_status,
            )
            queue.mark_done(job_id)
        else:
            queue.record_ack_attempt(job_id, err)
            if outcome != "unauthorized":
                log.error("[%s] Failed to update status to %s: %s", job_id[:8], server_status, err)
            return False
    return True


def post_capabilities(capabilities: dict, make_and_model: str | None = None) -> None:
    with _state_lock:
        api_base = API_BASE
        headers = dict(HEADERS)
    try:
        resp = _http_post(
            f"{api_base}/api/agent/printers/capabilities",
            json={"capabilities": capabilities, "make_and_model": make_and_model},
            headers=headers,
            timeout=10,
        )
        if getattr(resp, "status_code", None) == 401:
            _mark_auth_revoked()
            return
        resp.raise_for_status()
        data = resp.json()
        if data.get("applied") is False:
            log.info("Capabilities not applied: %s", data.get("reason"))
        else:
            log.info("Capabilities posted to server (make_and_model=%s)", make_and_model)
    except Exception as e:
        if _status_code_from_exc(e) == 401:
            _mark_auth_revoked()
            return
        log.warning("Failed to post capabilities: %s", scrub_text(str(e)))


def download_file(
    url: str,
    *,
    on_temp_created: Callable[[str], None] | None = None,
) -> str | None:
    safe_url = scrub_url(url)
    try:
        validated_url = _validate_download_url(url)
    except ValueError as e:
        log.error("Download blocked: %s", scrub_text(str(e)))
        return None

    fd: int | None = None
    path: str | None = None
    try:
        with _http_get(validated_url, timeout=60, stream=True, allow_redirects=False) as resp:
            status_code = getattr(resp, "status_code", 200)
            if isinstance(status_code, int) and 300 <= status_code < 400:
                log.error("Download failed for %s: redirects are not allowed (HTTP %d)", safe_url, status_code)
                return None
            resp.raise_for_status()

            content_length = resp.headers.get("Content-Length") if getattr(resp, "headers", None) else None
            if content_length is not None:
                try:
                    if int(content_length) > MAX_DOWNLOAD_BYTES:
                        log.error("Download aborted for %s: Content-Length %s exceeds %d bytes", safe_url, content_length, MAX_DOWNLOAD_BYTES)
                        return None
                except (TypeError, ValueError):
                    pass

            fd, path = tempfile.mkstemp(prefix="himmer-job-", suffix=".pdf")
            if on_temp_created is not None:
                on_temp_created(path)
            total_bytes = 0
            with os.fdopen(fd, "wb") as f:
                fd = None
                for chunk in resp.iter_content(chunk_size=65536):
                    if not chunk:
                        continue
                    total_bytes += len(chunk)
                    if total_bytes > MAX_DOWNLOAD_BYTES:
                        raise ValueError(f"Download exceeded {MAX_DOWNLOAD_BYTES} byte limit")
                    f.write(chunk)
            log.info("Downloaded %d bytes from %s to %s", total_bytes, safe_url, path)
            return path
    except Exception as e:
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass
        if path:
            _safe_unlink(path, retries=1, base_delay=0.05)
        log.error("Download failed (%s): %s", safe_url, scrub_text(str(e)))
        return None


def ack_announcements(ids: list[str]) -> None:
    if not ids:
        return
    with _state_lock:
        api_base = API_BASE
        headers = dict(HEADERS)
    try:
        resp = _http_post(
            f"{api_base}/api/agent/announcements/ack",
            json={"ids": ids},
            headers=headers,
            timeout=10,
        )
        if getattr(resp, "status_code", None) == 401:
            _mark_auth_revoked()
            return
        resp.raise_for_status()
        log.debug("Acked %d announcement(s)", len(ids))
    except Exception as e:
        if _status_code_from_exc(e) == 401:
            _mark_auth_revoked()
            return
        log.warning("Failed to ack announcements: %s", scrub_text(str(e)))


def poll_cash_requests() -> None:
    """Surface new cash jobs to the Windows desktop without releasing them."""
    if CASH_REQUEST_HANDLER is None:
        return
    with _state_lock:
        api_base = API_BASE
        headers = dict(HEADERS)
    try:
        resp = _http_get(f"{api_base}/api/agent/cash-jobs", headers=headers, timeout=10)
        if getattr(resp, "status_code", None) == 401:
            _mark_auth_revoked()
            return
        resp.raise_for_status()
        pending = resp.json().get("jobs", [])
        pending_ids = {job.get("id") for job in pending if job.get("id")}
        to_notify: list[dict] = []
        with _cash_lock:
            _seen_cash_requests.intersection_update(pending_ids)
            for job in pending:
                job_id = job.get("id")
                if job_id and job_id not in _seen_cash_requests:
                    _seen_cash_requests.add(job_id)
                    to_notify.append(job)
        for job in to_notify:
            CASH_REQUEST_HANDLER(job)
    except Exception as e:
        if _status_code_from_exc(e) == 401:
            _mark_auth_revoked()
            return
        log.warning("Cash request poll failed: %s", scrub_text(str(e)))


# ── Forced failure logic ─────────────────────────────────


def check_forced_failure(job: dict) -> str | None:
    """Return a failure reason string, or None if the job should succeed."""
    per_job = job.get("simulateFail")
    if per_job and per_job != "none":
        return per_job

    if SIMULATE_FAIL and SIMULATE_FAIL != "none":
        return SIMULATE_FAIL

    return None


# ── Print mode: simulate ─────────────────────────────────


def _supports_kwarg(fn, name: str) -> bool:
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        return False
    return name in sig.parameters or any(
        p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()
    )


def print_simulate(
    file_path: str,
    job: dict,
    *,
    on_spooled: Callable[[str | None], None] | None = None,
) -> tuple[bool, str | None]:
    with _state_lock:
        printer_name = PRINTER_NAME
        caps = dict(_last_known_caps) if _last_known_caps else None
    options = build_cups_options(job, caps)
    cmd = format_cups_command(printer_name, file_path, options)
    log.info("[%s] SIMULATE would run: %s", job["id"][:8], cmd)

    failure = check_forced_failure(job)
    if failure:
        log.info("[%s] SIMULATE forced failure: %s", job["id"][:8], failure)
        return False, failure

    log.info("[%s] SIMULATE sleeping %ds...", job["id"][:8], SIMULATE_PRINT_SECONDS)
    time.sleep(SIMULATE_PRINT_SECONDS)
    if on_spooled is not None:
        on_spooled(None)
    return True, None


# ── Print mode: virtual (cups-pdf) ──────────────────────


def print_virtual(
    file_path: str,
    job: dict,
    *,
    on_spooled: Callable[[str | None], None] | None = None,
) -> tuple[bool, str | None]:
    failure = check_forced_failure(job)
    if failure:
        log.info("[%s] VIRTUAL forced failure: %s", job["id"][:8], failure)
        return False, failure

    with _state_lock:
        printer_name = PRINTER_NAME
        caps = dict(_last_known_caps) if _last_known_caps else None
    if on_spooled is not None and _supports_kwarg(print_cups, "on_spooled"):
        return print_cups(printer_name, file_path, job, caps, on_spooled=on_spooled)
    return print_cups(printer_name, file_path, job, caps)


# ── Print mode: real ─────────────────────────────────────


def print_real(
    file_path: str,
    job: dict,
    *,
    on_spooled: Callable[[str | None], None] | None = None,
) -> tuple[bool, str | None]:
    with _state_lock:
        default_printer = PRINTER_NAME
        caps = dict(_last_known_caps) if _last_known_caps else None
    printer_name = job.get("osPrinterName", default_printer)
    if not printer_name:
        return False, "Select and save a printer in the shop dashboard first"
    failure = check_forced_failure(job)
    if failure:
        log.info("[%s] REAL forced failure: %s", job["id"][:8], failure)
        return False, failure

    effective_caps = caps if printer_name == default_printer else None
    if sys.platform == "linux":
        if on_spooled is not None and _supports_kwarg(print_cups, "on_spooled"):
            return print_cups(printer_name, file_path, job, effective_caps, on_spooled=on_spooled)
        return print_cups(printer_name, file_path, job, effective_caps)
    elif sys.platform == "win32":
        if on_spooled is not None and _supports_kwarg(print_windows, "on_spooled"):
            return print_windows(printer_name, file_path, job, effective_caps, on_spooled=on_spooled)
        return print_windows(printer_name, file_path, job, effective_caps)
    else:
        return False, f"Unsupported platform: {sys.platform}"


# ── Dispatch by mode ─────────────────────────────────────


PRINT_HANDLERS = {
    "simulate": print_simulate,
    "virtual": print_virtual,
    "real": print_real,
}


def print_file(
    file_path: str,
    job: dict,
    *,
    on_spooled: Callable[[str | None], None] | None = None,
) -> tuple[bool, str | None]:
    handler = PRINT_HANDLERS.get(PRINT_MODE)
    if not handler:
        return False, f"Unknown PRINTBUDDY_PRINT_MODE: {PRINT_MODE}"
    if on_spooled is not None and _supports_kwarg(handler, "on_spooled"):
        return handler(file_path, job, on_spooled=on_spooled)
    return handler(file_path, job)


# ── Capability detection ─────────────────────────────────


def detect_capabilities() -> tuple[dict, str | None]:
    """Discover capabilities for the configured printer.

    In simulate mode, returns the full default set with make_and_model=None.
    In virtual/real modes, delegates to printing.capabilities.discover_capabilities.
    On any failure, returns the full default set — never None.
    """
    if PRINT_MODE == "simulate":
        log.info("Simulate mode — using default capabilities")
        return dict(FULL_DEFAULT), None

    with _state_lock:
        printer_name = PRINTER_NAME
    try:
        caps, make_and_model = discover_capabilities(printer_name, sys.platform)
        return caps, make_and_model
    except Exception as e:
        log.warning("Capability detection raised unexpectedly: %s — using defaults", e)
        return dict(FULL_DEFAULT), None


# ── Sound settings helpers ───────────────────────────────


def _apply_sound_settings(hb_data: dict) -> None:
    """Update audio module from heartbeat response. Local env override wins."""
    if "soundSettings" not in hb_data:
        return  # A network failure must not turn off saved sound settings.
    remote = hb_data["soundSettings"]
    remote_enabled = bool(remote.get("enabled", False))
    effective_enabled = (
        AGENT_SOUND_ENABLED if AGENT_SOUND_ENABLED is not None else remote_enabled
    )
    audio.configure(
        enabled=effective_enabled,
        volume=int(remote.get("volume", 80)),
        language=str(remote.get("language", "en")),
    )


# ── Startup reconciliation & Main loop ───────────────────


def query_spooler_job_status(spooler_job_id: str, printer_name: str | None = None) -> tuple[str, str | None]:
    """Query the OS print spooler for a previously submitted job ID."""
    if PRINT_MODE == "virtual" or sys.platform == "linux":
        return query_cups_job_status(spooler_job_id, printer_name)
    if sys.platform == "win32":
        return query_windows_job_status(spooler_job_id, printer_name)
    return "failed", f"Unsupported platform for spooler query: {sys.platform}"


def _server_job_status(job_id: str) -> str | None:
    """Server-side status of a job, or None when it cannot be determined (offline, no token, error)."""
    with _state_lock:
        api_base = API_BASE
        headers = dict(HEADERS)
        has_token = bool(AGENT_TOKEN)
    if not has_token:
        return None
    try:
        resp = _http_get(f"{api_base}/api/agent/jobs/{job_id}", headers=headers, timeout=10)
        if getattr(resp, "status_code", None) == 401:
            _mark_auth_revoked()
            return None
        resp.raise_for_status()
        status = resp.json().get("status")
        return status if isinstance(status, str) else None
    except Exception as e:
        log.warning("[%s] Could not check server job state: %s", job_id[:8], scrub_text(str(e)))
        return None


def _fail_interrupted_print(queue: job_queue.JobQueue, job_id: str, reason: str, now: int | None) -> None:
    """Fail a print interrupted by a crash, unless the server moved on (e.g. the vendor retried it)."""
    server_status = _server_job_status(job_id)
    if server_status is not None and server_status != "printing":
        queue.mark_done(job_id, now=now)
        log.info("[%s] Server job is %s, not printing — skipping print_failed", job_id[:8], server_status)
        return
    queue.mark_pending_ack(
        job_id,
        job_queue.STATUS_FAILED_PENDING_ACK,
        failure_reason=reason,
        clear_pdf_path=True,
        now=now,
    )


def reconcile_startup_queue(*, flush: bool = True, now: int | None = None) -> bool:
    """Reconcile any in-flight SQLite jobs after process start and flush pending acks."""
    queue = _get_queue()
    if PENDING_STATUS_FILE.exists():
        queue.migrate_legacy_status_file(PENDING_STATUS_FILE, now=now)

    with _state_lock:
        default_printer = PRINTER_NAME

    for row in queue.list_jobs():
        job_id = row["job_id"]
        status = row["status"]
        local_pdf = row.get("local_pdf_path")

        if status == job_queue.STATUS_DOWNLOADING:
            if local_pdf:
                _safe_unlink(local_pdf, retries=1, base_delay=0.05)
            queue.mark_pending_ack(
                job_id,
                job_queue.STATUS_FAILED_PENDING_ACK,
                failure_reason="Agent restarted during download",
                clear_pdf_path=True,
                now=now,
            )
            log.warning("[%s] Interrupted during download — marked for failure ack/refund", job_id[:8])

        elif status == job_queue.STATUS_PRINTING:
            if local_pdf:
                _safe_unlink(local_pdf, retries=1, base_delay=0.05)
            spooler_job_id = row.get("spooler_job_id")
            if spooler_job_id:
                try:
                    payload = json.loads(row.get("payload_json") or "{}")
                except Exception:
                    payload = {}
                printer_name = payload.get("osPrinterName") or default_printer
                outcome, reason = query_spooler_job_status(str(spooler_job_id), printer_name)
                if outcome == "printed":
                    queue.mark_pending_ack(
                        job_id,
                        job_queue.STATUS_PRINTED_PENDING_ACK,
                        clear_pdf_path=True,
                        now=now,
                    )
                    log.info("[%s] Spooler confirmed job %s printed after restart", job_id[:8], spooler_job_id)
                else:
                    _fail_interrupted_print(
                        queue, job_id,
                        reason or f"Agent restarted during print (spooler job {spooler_job_id} failed)", now)
                    log.warning("[%s] Spooler job %s did not complete (%s) — marked failed", job_id[:8], spooler_job_id, reason)
            else:
                # Never double-print when a crash occurred before a spooler job ID was recorded.
                _fail_interrupted_print(queue, job_id, "Agent restarted before spool submission", now)
                log.warning("[%s] Interrupted before spool submission — marked failed (no reprint)", job_id[:8])

        elif status in job_queue.PENDING_ACK_STATUSES:
            if local_pdf and _safe_unlink(local_pdf, retries=1, base_delay=0.05):
                queue.clear_local_pdf_path(job_id, now=now)

        elif status == job_queue.STATUS_QUEUED:
            if local_pdf and _safe_unlink(local_pdf, retries=1, base_delay=0.05):
                queue.clear_local_pdf_path(job_id, now=now)

    pruned = queue.prune_done(max_age_seconds=86400, now=now)
    if pruned:
        log.info("Pruned %d completed job row(s) older than 24h", pruned)

    if flush:
        return flush_pending_status()
    return True


def _call_download_file(url: str, on_temp_created: Callable[[str], None]) -> str | None:
    if _supports_kwarg(download_file, "on_temp_created"):
        return download_file(url, on_temp_created=on_temp_created)
    return download_file(url)


def _call_print_file(
    file_path: str,
    job: dict,
    on_spooled: Callable[[str | None], None],
) -> tuple[bool, str | None]:
    if _supports_kwarg(print_file, "on_spooled"):
        return print_file(file_path, job, on_spooled=on_spooled)
    return print_file(file_path, job)


LONG_POLL_SECONDS = 3
_poll_was_held = False  # True when the server honoured ?wait, so the next poll can follow immediately


def poll_and_print() -> bool:
    """Poll once for a ready job and print it. Returns False on transient poll/network errors."""
    if _auth_revoked.is_set():
        return False
    if not flush_pending_status():
        return False
    with _state_lock:
        api_base = API_BASE
        headers = dict(HEADERS)
        default_printer = PRINTER_NAME
    try:
        poll_started = time.monotonic()
        # wait=3 asks the server to hold the request until a job is ready (older servers ignore it).
        resp = _http_get(
            f"{api_base}/api/agent/jobs/next?wait={LONG_POLL_SECONDS}",
            headers=headers,
            timeout=LONG_POLL_SECONDS + 10,
        )
        global _poll_was_held
        _poll_was_held = time.monotonic() - poll_started >= LONG_POLL_SECONDS - 0.5
        if getattr(resp, "status_code", None) == 401:
            _mark_auth_revoked()
            return False
        resp.raise_for_status()
        data = resp.json()
    except requests.exceptions.RequestException as e:
        if _status_code_from_exc(e) == 401:
            _mark_auth_revoked()
            return False
        log.warning("Poll failed (server/network): %s", scrub_text(str(e)))
        return False
    except Exception as e:
        log.warning("Poll failed: %s", scrub_text(str(e)))
        return False

    # Process server-pushed announcements (e.g. payment_failed events).
    pending_announcements = data.get("announcements", [])
    if pending_announcements:
        ids_to_ack = []
        for ann in pending_announcements:
            ann_id = ann.get("id")
            kind = ann.get("kind")
            if kind == "payment_failed":
                audio.announce_payment_failed()
            if ann_id:
                ids_to_ack.append(ann_id)
        ack_announcements(ids_to_ack)

    job = data.get("job")
    if not job:
        return True
    if PRINT_MODE == "real" and not job.get("osPrinterName", default_printer):
        log.warning("Waiting for an installed printer to be selected in the dashboard.")
        return True

    job_id = job["id"]
    status = job["status"]

    if status in ("dispatched", "released", "awaiting_release"):
        queue = _get_queue()
        existing_row, _inserted = queue.enqueue_job(job)
        if existing_row["status"] != job_queue.STATUS_QUEUED:
            log.info("[%s] Ignoring duplicate fetch; job already tracked with status=%s", job_id[:8], existing_row["status"])
            return True

        log.info("[%s] Job ready (%s) — auto-printing now...", job_id[:8], status)

        # Announce payment received immediately when a paid job arrives.
        audio.announce_payment_received(
            amount_paise=job.get("pricePaise", 0),
            copies=job.get("copies", 1),
        )

        download_url = job.get("downloadUrl")
        if not download_url:
            queue.mark_pending_ack(
                job_id,
                job_queue.STATUS_FAILED_PENDING_ACK,
                failure_reason="No download URL",
                clear_pdf_path=True,
            )
            audio.announce_print_failed()
            update_status(job_id, "print_failed", "No download URL")
            return True

        queue.mark_downloading(job_id)
        file_path = _call_download_file(
            download_url,
            lambda p: queue.set_local_pdf_path(job_id, p, strip_url=True),
        )
        if not file_path:
            queue.mark_pending_ack(
                job_id,
                job_queue.STATUS_FAILED_PENDING_ACK,
                failure_reason="File download failed",
                clear_pdf_path=True,
            )
            audio.announce_print_failed()
            update_status(job_id, "print_failed", "File download failed")
            return True

        queue.set_local_pdf_path(job_id, file_path, strip_url=True)

        # Never send paper for a job the server did not accept as ours.
        _thread_local.last_nonterminal_outcome = None
        if not update_status(job_id, "printing"):
            _safe_unlink(file_path, retries=1, base_delay=0.05)
            if getattr(_thread_local, "last_nonterminal_outcome", None) == "permanent_4xx":
                queue.mark_done(job_id, clear_pdf_path=True)
            else:
                queue.requeue(job_id)
            return True

        queue.mark_printing(job_id, local_pdf_path=file_path)

        def _on_spooled(spooler_job_id: str | None) -> None:
            if spooler_job_id is not None:
                queue.set_spooler_job_id(job_id, str(spooler_job_id))
            if _safe_unlink(file_path):
                queue.clear_local_pdf_path(job_id)
                log.info("[%s] Cleaned up temp file %s", job_id[:8], file_path)

        try:
            success, reason = _call_print_file(file_path, job, _on_spooled)
        except Exception as e:
            log.exception("[%s] Unexpected print error", job_id[:8])
            if _safe_unlink(file_path):
                queue.clear_local_pdf_path(job_id)
            queue.mark_pending_ack(
                job_id,
                job_queue.STATUS_FAILED_PENDING_ACK,
                failure_reason=str(e),
                clear_pdf_path=False,
            )
            audio.announce_print_failed()
            update_status(job_id, "print_failed", str(e))
            return True

        if _safe_unlink(file_path):
            queue.clear_local_pdf_path(job_id)
            log.info("[%s] Cleaned up temp file %s", job_id[:8], file_path)

        if success:
            queue.mark_pending_ack(
                job_id,
                job_queue.STATUS_PRINTED_PENDING_ACK,
                clear_pdf_path=False,
            )
            log.info("[%s] Successfully printed!", job_id[:8])
            audio.announce_print_complete()
            update_status(job_id, "printed")
        else:
            err_reason = reason or "Printer error"
            queue.mark_pending_ack(
                job_id,
                job_queue.STATUS_FAILED_PENDING_ACK,
                failure_reason=err_reason,
                clear_pdf_path=False,
            )
            log.error("[%s] Print failed: %s", job_id[:8], reason)
            audio.announce_print_failed()
            update_status(job_id, "print_failed", err_reason)
        return True
    return True


def main(stop_event: threading.Event | None = None) -> bool:
    global _last_known_caps
    stop_event = stop_event or threading.Event()
    _auth_revoked.clear()
    _caps_refresh_requested.clear()

    reload_config()
    local_settings.ensure_config_dir(CONFIG_DIR)
    # Hold an OS lock for the lifetime of this process, including manual launches.
    lock = open(CONFIG_DIR / "agent.lock", "a+b")
    lock.seek(0)
    if not lock.read(1):
        lock.write(b"0")
        lock.flush()
    lock.seek(0)
    try:
        if sys.platform == "win32":
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        log.error("HIMMER Agent is already running for this user.")
        lock.close()
        return False

    cleanup_deferred_temp_files()
    reconcile_startup_queue()
    local_settings.set_keep_awake(True)

    handler = RotatingFileHandler(CONFIG_DIR / "agent.log", maxBytes=1_000_000, backupCount=2, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(message)s"))
    logging.getLogger().addHandler(handler)

    log.info(
        "HIMMER Agent starting — mode=%s printer=%s shop_id=%s poll=%ds",
        PRINT_MODE,
        PRINTER_NAME,
        SHOP_ID[:8] + "...",
        POLL_INTERVAL,
    )

    try:
        # Fetch the saved printer before discovering its capabilities or polling jobs.
        hb_data = heartbeat()
        if not _auth_revoked.is_set():
            _caps_refresh_requested.clear()  # the detection below already covers the selection from the first heartbeat
            caps, make_and_model = detect_capabilities()
            with _state_lock:
                _last_known_caps = caps
            post_capabilities(caps, make_and_model)
            hb_data = heartbeat()

        # Initialise audio using the first heartbeat's settings.
        remote = hb_data.get("soundSettings", {})
        remote_enabled = bool(remote.get("enabled", False))
        effective_enabled = (
            AGENT_SOUND_ENABLED if AGENT_SOUND_ENABLED is not None else remote_enabled
        )
        audio.init(
            enabled=effective_enabled,
            volume=int(remote.get("volume", 80)),
            language=str(remote.get("language", "en")),
        )

        # Discovery/heartbeat continues even while the print spooler is busy.
        def report_loop():
            hb_failures = 0
            while not stop_event.is_set():
                wait_secs = _backoff_delay(HEARTBEAT_INTERVAL, hb_failures)
                if stop_event.wait(wait_secs):
                    break
                if _auth_revoked.is_set():
                    stop_event.wait()
                    break
                data = heartbeat()
                if data:
                    hb_failures = 0
                    _apply_sound_settings(data)
                else:
                    hb_failures += 1

        reporter = threading.Thread(target=report_loop, name="heartbeat-worker", daemon=True)
        reporter.start()
        last_cap_time = time.monotonic()
        cap_refresh_secs = CAPABILITY_REFRESH_MINUTES * 60
        poll_failures = 0

        while not stop_event.is_set():
            if _auth_revoked.is_set():
                stop_event.wait()
                break

            poll_cash_requests()
            poll_ok = poll_and_print()
            poll_failures = 0 if poll_ok else (poll_failures + 1)

            now = time.monotonic()
            refresh_due = now - last_cap_time >= cap_refresh_secs or _caps_refresh_requested.is_set()
            if not _auth_revoked.is_set() and refresh_due:
                _caps_refresh_requested.clear()
                caps, make_and_model = detect_capabilities()
                with _state_lock:
                    _last_known_caps = caps
                post_capabilities(caps, make_and_model)
                last_cap_time = now

            # After a held poll the wait already happened server-side; only pause briefly.
            idle = 0.3 if (_poll_was_held and poll_failures == 0) else _backoff_delay(POLL_INTERVAL, poll_failures)
            stop_event.wait(idle)
        return True
    except KeyboardInterrupt:
        log.info("HIMMER Agent stopped cleanly by user.")
        return True
    finally:
        stop_event.set()
        local_settings.set_keep_awake(False)
        audio.shutdown()
        _close_queue()
        lock.close()


if __name__ == "__main__":
    main()
