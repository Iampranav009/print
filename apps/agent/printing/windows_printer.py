from __future__ import annotations
import json
import logging
import os
from pathlib import Path
import subprocess
import sys
from typing import Callable
from printing.discovery import printer_availability
from printing.validation import (
    clamp_copies,
    validate_file_path,
    validate_page_range,
    validate_paper_size,
    validate_printer_name,
)

log = logging.getLogger("printbuddy-agent")


def _find_in_path(exe_name: str) -> str | None:
    cwd = Path.cwd().resolve()
    for entry in os.environ.get("PATH", "").split(os.pathsep):
        cleaned = entry.strip().strip('"')
        if not cleaned or cleaned == ".":
            continue
        dir_path = Path(cleaned)
        try:
            if dir_path.resolve() == cwd:
                continue
        except OSError:
            continue
        candidate = dir_path / exe_name
        if candidate.is_file():
            return str(candidate)
    return None


def get_sumatra_executable() -> str:
    """Resolve path to SumatraPDF executable. Never returns a relative fallback."""
    env_path = os.environ.get("SUMATRAPDF_PATH")
    if env_path and os.path.isfile(env_path):
        return env_path

    path_hit = _find_in_path("SumatraPDF.exe")
    if path_hit:
        return path_hit

    local_app_data = os.environ.get("LOCALAPPDATA", "")
    prog_files = os.environ.get("ProgramFiles", "C:\\Program Files")
    prog_files_x86 = os.environ.get("ProgramFiles(x86)", "C:\\Program Files (x86)")

    candidates = [
        os.path.join(local_app_data, "HIMMER", "SumatraPDF.exe") if local_app_data else "",
        os.path.join(local_app_data, "SumatraPDF", "SumatraPDF.exe") if local_app_data else "",
        os.path.join(prog_files, "SumatraPDF", "SumatraPDF.exe"),
        os.path.join(prog_files_x86, "SumatraPDF", "SumatraPDF.exe"),
    ]
    for candidate in candidates:
        if candidate and os.path.isfile(candidate):
            return candidate

    raise FileNotFoundError(
        "SumatraPDF.exe was not found. Reinstall HIMMER or set SUMATRAPDF_PATH to a valid executable."
    )


_WIN_JOB_PRINTED_TOKENS = ("complete", "printed", "retained")
_WIN_JOB_FAILED_TOKENS = ("error", "blocked", "offline", "paperout", "deleted", "deleting", "userintervention")


def query_windows_job_status(
    spooler_job_id: str | int,
    printer_name: str | None = None,
) -> tuple[str, str | None]:
    """Query the Windows Print Spooler for a job ID when one was recorded.

    Note: SumatraPDF CLI does not return a Windows spooler job ID, so normal
    Windows prints leave spooler_job_id NULL. This helper supports recovery if
    a Windows spooler job ID is recorded (e.g., future native spooler or tests).
    """
    try:
        job_id_int = int(str(spooler_job_id).strip())
    except (TypeError, ValueError):
        return "failed", f"Invalid Windows spooler job ID: {spooler_job_id!r}"

    if sys.platform != "win32":
        return "failed", f"Windows spooler query unavailable on {sys.platform}"

    try:
        if sys.getwindowsversion().major >= 10:
            if not printer_name:
                return "failed", f"Missing printer name for Windows spooler job {job_id_int}"
            validate_printer_name(printer_name)
            ps_script = (
                "$ErrorActionPreference='Stop'; "
                "$p=[Console]::In.ReadToEnd() | ConvertFrom-Json; "
                "Get-PrintJob -PrinterName $p.printer -ID ([int]$p.id) | "
                "Select-Object Id,JobStatus | ConvertTo-Json -Compress"
            )
            result = subprocess.run(
                ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps_script],
                input=json.dumps({"printer": printer_name, "id": job_id_int}),
                capture_output=True,
                text=True,
                encoding="utf-8-sig",
                timeout=15,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            if result.returncode != 0 or not (result.stdout or "").strip():
                return "failed", f"Windows print job {job_id_int} not found in spooler"
            data = json.loads(result.stdout)
            if isinstance(data, list):
                data = data[0] if data else {}
            status_text = str(data.get("JobStatus") or "")
            lower = status_text.lower()
            if any(tok in lower for tok in _WIN_JOB_FAILED_TOKENS):
                return "failed", f"Windows print job {job_id_int} failed ({status_text})"
            if any(tok in lower for tok in _WIN_JOB_PRINTED_TOKENS):
                return "printed", None
            return "failed", f"Windows print job {job_id_int} incomplete ({status_text or 'unknown'})"

        # Windows 7 fallback via win32print
        import win32print  # type: ignore

        if not printer_name:
            return "failed", f"Missing printer name for Windows spooler job {job_id_int}"
        handle = win32print.OpenPrinter(printer_name)
        try:
            info = win32print.GetJob(handle, job_id_int, 1)
        finally:
            win32print.ClosePrinter(handle)
        status_bits = int(info.get("Status") or 0)
        # JOB_STATUS_ERROR=0x02, DELETING=0x04, OFFLINE=0x20, PAPEROUT=0x40, DELETED=0x100, BLOCKED=0x200
        if status_bits & (0x0002 | 0x0004 | 0x0020 | 0x0040 | 0x0100 | 0x0200):
            return "failed", f"Windows print job {job_id_int} error (status={status_bits})"
        # JOB_STATUS_PRINTED=0x80, JOB_STATUS_COMPLETE=0x1000
        if status_bits & (0x0080 | 0x1000):
            return "printed", None
        return "failed", f"Windows print job {job_id_int} did not complete (status={status_bits})"
    except Exception as exc:
        return "failed", f"Could not query Windows spooler job {job_id_int}: {exc}"


def print_windows(
    printer_name: str,
    file_path: str,
    job: dict,
    caps: dict | None = None,
    *,
    on_spooled: Callable[[str | None], None] | None = None,
) -> tuple[bool, str | None]:
    """Print a PDF via SumatraPDF CLI on Windows.

    SumatraPDF does not emit or return a Windows Print Spooler job ID, so
    `on_spooled(None)` is invoked once SumatraPDF exits with status 0 and
    `spooler_job_id` stays NULL in the local queue.
    """
    try:
        validate_printer_name(printer_name)
        validate_file_path(file_path)
        available, unavailable_reason = printer_availability(printer_name)
        if not available:
            return False, unavailable_reason
        settings_parts: list[str] = []
        dropped: list[str] = []

        copies = clamp_copies(job.get("copies", 1))
        if copies > 1:
            settings_parts.append(f"{copies}x")

        settings_parts.append("color" if job.get("color", False) else "monochrome")

        if job.get("duplex", False):
            duplex_edge = job.get("duplexEdge") or job.get("duplex_edge") or "long"
            settings_parts.append("duplexshort" if duplex_edge == "short" else "duplexlong")

        else:
            settings_parts.append("simplex")

        settings_parts.append("landscape" if job.get("orientation") == "landscape" else "portrait")

        page_range = validate_page_range(job.get("pageRange") or job.get("page_range"))
        if page_range:
            settings_parts.append(page_range)

        paper = validate_paper_size(job.get("paper", "A4"))
        settings_parts.append(f"paper={paper}")

        number_up = job.get("numberUp") or job.get("number_up") or 1
        if number_up > 1:
            return False, "Multi-page layout must be prepared by the server before Windows printing"

        if not job.get("collate", True):
            dropped.append("collate=false (SumatraPDF always collates)")

        quality = job.get("quality", "normal")
        if quality != "normal":
            dropped.append(f"quality={quality} (not supported by SumatraPDF)")

        media_type = job.get("mediaType") or job.get("media_type") or "plain"
        if media_type and media_type != "plain":
            dropped.append(f"media_type={media_type} (not supported by SumatraPDF)")

        if job.get("reverse", False):
            dropped.append("reverse (not supported by SumatraPDF)")

        scaling = job.get("scaling", "none")
        if scaling == "fit-to-page":
            settings_parts.append("fit")
        else:
            # Both "shrink-to-fit" and "none" map to SumatraPDF "shrink":
            # scale down oversized content to fit the page, but never enlarge
            # content that already fits.  This prevents the zoom-in bug where
            # content whose PDF dimensions are declared in screen pixels
            # (e.g. a 1920 x 1080 pt raster image) overflows A4 paper entirely.
            settings_parts.append("shrink")

        for f in job.get("finishings", []):
            dropped.append(f"finishing={f} (not supported by SumatraPDF)")

        if dropped:
            return False, "Unsupported Windows options: " + "; ".join(dropped)

        settings = ",".join(settings_parts) if settings_parts else ""
        sumatra_exe = get_sumatra_executable()
        cmd = [sumatra_exe, "-print-to", printer_name]
        if settings:
            cmd.extend(["-print-settings", settings])
        cmd.append(file_path)

        log.info("[%s] Windows command: %s", str(job.get("id", "?"))[:8], " ".join(cmd))
        result = subprocess.run(cmd, capture_output=True, timeout=120, creationflags=subprocess.CREATE_NO_WINDOW)
        if result.returncode != 0:
            stderr = result.stderr.decode("utf-8", errors="replace").strip()
            stdout = result.stdout.decode("utf-8", errors="replace").strip()
            err_msg = stderr or stdout
            if err_msg:
                log.error("[%s] SumatraPDF error output: %s", str(job.get("id", "?"))[:8], err_msg)
                return False, f"SumatraPDF exit code {result.returncode}: {err_msg}"
            return False, f"SumatraPDF exit code {result.returncode}"
        if on_spooled is not None:
            on_spooled(None)
        return True, None
    except Exception as e:
        log.error("[%s] Windows print failed: %s", str(job.get("id", "?"))[:8], e)
        return False, str(e)
