"""CUPS option builder and print function for HIMMER."""
from __future__ import annotations

import logging
import re
import shlex
import time
from typing import Callable
from printing.validation import (
    clamp_copies,
    validate_file_path,
    validate_page_range,
    validate_paper_size,
    validate_printer_name,
)

log = logging.getLogger("printbuddy-agent")

QUALITY_TO_IPP = {"draft": "3", "normal": "4", "high": "5"}

FINISHINGS_MAP = {
    "staple": "4",
    "punch": "5",
    "bind": "7",
    "saddle-stitch": "8",
}


def build_cups_options(job: dict, caps: dict | None = None) -> dict[str, str]:
    """Build CUPS option dict from a job, applying capability-drop rules when caps provided."""
    options: dict[str, str] = {}
    dropped: list[str] = []

    options["copies"] = str(clamp_copies(job.get("copies", 1)))

    page_range = validate_page_range(job.get("pageRange") or job.get("page_range"))
    if page_range:
        options["page-ranges"] = page_range

    # Color: dual flags — ColorModel for driver-based, print-color-mode for IPP-everywhere
    if job.get("color", False):
        options["print-color-mode"] = "color"
    else:
        options["ColorModel"] = "Gray"
        options["print-color-mode"] = "monochrome"

    # Sides / duplex
    duplex = job.get("duplex", False)
    duplex_edge = job.get("duplexEdge") or job.get("duplex_edge") or "long"
    sides_value = (
        ("two-sided-short-edge" if duplex_edge == "short" else "two-sided-long-edge")
        if duplex
        else "one-sided"
    )
    if caps and sides_value not in caps.get("sides", [sides_value]):
        dropped.append(f"sides={sides_value} → falling back to one-sided")
        sides_value = "one-sided"
    options["sides"] = sides_value

    # Paper
    paper = validate_paper_size(job.get("paper", "A4"))
    if caps and paper not in caps.get("media", [paper]):
        dropped.append(f"paper={paper} (not supported)")
    else:
        options["media"] = paper

    options["orientation-requested"] = "4" if job.get("orientation") == "landscape" else "3"

    # Number-up
    number_up = job.get("numberUp") or job.get("number_up") or 1
    if number_up > 1:
        if caps and number_up not in caps.get("number_up", [number_up]):
            dropped.append(f"number-up={number_up} (not supported)")
        else:
            options["number-up"] = str(number_up)
            options["number-up-layout"] = "lrtb"

    if not job.get("collate", True):
        options["Collate"] = "False"

    # Quality
    quality = job.get("quality", "normal")
    if caps and quality not in caps.get("quality", [quality]):
        dropped.append(f"quality={quality} (not supported)")
    elif quality in QUALITY_TO_IPP:
        options["print-quality"] = QUALITY_TO_IPP[quality]

    # Media type
    media_type = job.get("mediaType") or job.get("media_type") or "plain"
    if media_type and media_type != "plain":
        if caps and media_type not in caps.get("media_types", [media_type]):
            dropped.append(f"media-type={media_type} (not supported)")
        else:
            options["media-type"] = media_type

    if job.get("reverse", False):
        if caps and not caps.get("reverse", True):
            dropped.append("reverse (not supported)")
        else:
            options["outputorder"] = "reverse"

    # Scaling
    # "fit-to-page"   → CUPS "fit"      (always fill the printable area, may enlarge)
    # "shrink-to-fit" → CUPS "auto-fit" (shrink only, never enlarge)
    # "none"          → CUPS "auto-fit" (same as shrink-to-fit — prevents the zoom-in
    #                   bug where content whose PDF dimensions are declared in screen
    #                   pixels, e.g. a 1920 × 1080 pt raster image, overflows A4 paper
    #                   entirely when printed at 100 % scale)
    scaling = job.get("scaling", "none")
    options["print-scaling"] = {"fit-to-page": "fit"}.get(scaling, "auto-fit")

    # Finishings — map to IPP finishing codes
    supported = caps.get("finishings", []) if caps else None
    ipp_codes: list[str] = []
    for f in job.get("finishings", []):
        if supported is not None and f not in supported:
            dropped.append(f"finishing={f} (not supported)")
            continue
        if f in FINISHINGS_MAP:
            ipp_codes.append(FINISHINGS_MAP[f])
    if ipp_codes:
        options["finishings"] = ",".join(ipp_codes)

    if dropped:
        job_id = str(job.get("id", "?"))[:8]
        log.warning("[%s] Dropped options: %s", job_id, "; ".join(dropped))

    return options


def build_lp_args(printer_name: str, file_path: str, options: dict[str, str]) -> list[str]:
    """Build a safe argument list for lp (no shell interpolation)."""
    validate_printer_name(printer_name)
    validate_file_path(file_path)
    copies = str(clamp_copies(options.get("copies", "1")))
    args = ["lp", "-d", printer_name, "-n", copies]
    for k, v in options.items():
        if k == "copies":
            continue
        args.extend(["-o", f"{k}={v}"])
    args.extend(["--", file_path])
    return args


def format_cups_command(printer_name: str, file_path: str, options: dict[str, str]) -> str:
    return shlex.join(build_lp_args(printer_name, file_path, options))


def _format_reasons(raw_reasons) -> str:
    if not raw_reasons:
        return ""
    if isinstance(raw_reasons, (list, tuple)):
        items = [str(r) for r in raw_reasons if r and str(r) != "none"]
    else:
        items = [str(raw_reasons)] if str(raw_reasons) != "none" else []
    return ", ".join(items)


def _is_not_found_error(exc: Exception) -> bool:
    args = getattr(exc, "args", ())
    if args and args[0] == 1030:  # IPP_NOT_FOUND (0x0406)
        return True
    msg = str(exc).lower()
    return "not-found" in msg or "not found" in msg or "does not exist" in msg


def _resolve_missing_cups_job(conn, printer_name: str, cups_job_id: int, exc: Exception) -> tuple[str, str | None]:
    """Determine whether a missing job completed/purged, is still active, or failed.

    Returns ("completed" | "active" | "failed", reason).
    """
    try:
        completed = conn.getJobs(which_jobs="completed")
        if isinstance(completed, dict) and cups_job_id in completed:
            return "completed", None
    except Exception:
        pass

    try:
        active = conn.getJobs(which_jobs="not-completed")
        if isinstance(active, dict) and cups_job_id in active:
            return "active", None
    except Exception:
        pass

    try:
        p_attrs = conn.getPrinterAttributes(printer_name)
        p_state = p_attrs.get("printer-state", 0)
        p_reasons = _format_reasons(p_attrs.get("printer-state-reasons"))
        if p_state == 5 or any(
            err in p_reasons.lower()
            for err in ("error", "jam", "empty", "offline", "stopped", "door-open", "paused")
        ):
            detail = p_reasons or f"printer-state={p_state}"
            return "failed", f"CUPS job {cups_job_id} lost ({detail})"
        if p_state in (3, 4):
            log.warning(
                "CUPS job %d no longer in queue while printer %s is healthy (state=%s); assuming PreserveJobHistory purged completed job",
                cups_job_id, printer_name, p_state,
            )
            return "completed", None
    except Exception:
        pass

    return "failed", f"CUPS job {cups_job_id} not found: {exc}"


_LP_JOB_ID_RE = re.compile(r"request id is\s+\S+-(\d+)\b")


def parse_lp_job_id(stdout: str) -> str | None:
    """Extract numeric CUPS job id from `lp` stdout (e.g. 'request id is Printer-42')."""
    match = _LP_JOB_ID_RE.search(stdout or "")
    return match.group(1) if match else None


def query_cups_job_status(
    spooler_job_id: str | int,
    printer_name: str | None = None,
    *,
    max_polls: int = 10,
    poll_interval: float = 0.5,
) -> tuple[str, str | None]:
    """Query CUPS for a previously submitted job ID and map to ('printed' | 'failed', reason)."""
    try:
        cups_job_id = int(str(spooler_job_id).strip())
    except (TypeError, ValueError):
        return "failed", f"Invalid CUPS job ID: {spooler_job_id!r}"

    try:
        import cups  # type: ignore

        conn = cups.Connection()
        last_reasons = ""
        for attempt in range(max_polls + 1):
            try:
                attrs = conn.getJobAttributes(cups_job_id)
            except Exception as exc:
                if _is_not_found_error(exc):
                    outcome, reason = _resolve_missing_cups_job(conn, printer_name or "", cups_job_id, exc)
                    if outcome == "completed":
                        return "printed", None
                    if outcome == "active":
                        if attempt < max_polls:
                            time.sleep(poll_interval)
                            continue
                        return "failed", f"CUPS job {cups_job_id} still active after agent restart"
                    return "failed", reason or f"CUPS job {cups_job_id} lost"
                return "failed", f"CUPS query failed for job {cups_job_id}: {exc}"

            state = attrs.get("job-state", 0)
            last_reasons = _format_reasons(attrs.get("job-state-reasons"))
            if state >= 9:
                return "printed", None
            if state == 6:
                detail = f"CUPS job stopped ({last_reasons})" if last_reasons else "CUPS job stopped"
                return "failed", detail
            if state in (7, 8):
                detail = f"CUPS job canceled or aborted ({last_reasons})" if last_reasons else "CUPS job canceled or aborted"
                return "failed", detail
            if attempt < max_polls:
                time.sleep(poll_interval)

        detail = f"CUPS job {cups_job_id} timed out after restart ({last_reasons})" if last_reasons else f"CUPS job {cups_job_id} timed out after restart"
        return "failed", detail
    except Exception as exc:
        return "failed", f"Could not query CUPS job {cups_job_id}: {exc}"


def print_cups(
    printer_name: str,
    file_path: str,
    job: dict,
    caps: dict | None = None,
    *,
    max_polls: int = 120,
    poll_interval: float = 1.0,
    on_spooled: Callable[[str | None], None] | None = None,
) -> tuple[bool, str | None]:
    try:
        import cups  # type: ignore

        validate_printer_name(printer_name)
        validate_file_path(file_path)
        conn = cups.Connection()
        options = build_cups_options(job, caps)
        cmd = format_cups_command(printer_name, file_path, options)
        log.info("[%s] CUPS command: %s", str(job.get("id", "?"))[:8], cmd)

        cups_job_id = conn.printFile(printer_name, file_path, "HIMMER Job", options)
        log.info("[%s] CUPS job submitted: %d", str(job.get("id", "?"))[:8], cups_job_id)
        if on_spooled is not None:
            on_spooled(str(cups_job_id))

        last_reasons = ""
        for _ in range(max_polls):
            try:
                attrs = conn.getJobAttributes(cups_job_id)
            except Exception as exc:
                if _is_not_found_error(exc):
                    outcome, reason = _resolve_missing_cups_job(conn, printer_name, cups_job_id, exc)
                    if outcome == "completed":
                        return True, None
                    if outcome == "active":
                        time.sleep(poll_interval)
                        continue
                    return False, reason
                raise

            state = attrs.get("job-state", 0)
            last_reasons = _format_reasons(attrs.get("job-state-reasons"))
            if state >= 9:
                return True, None
            if state == 6:
                detail = f"CUPS job stopped ({last_reasons})" if last_reasons else "CUPS job stopped"
                return False, detail
            if state in (7, 8):
                detail = f"CUPS job canceled or aborted ({last_reasons})" if last_reasons else "CUPS job canceled or aborted"
                return False, detail
            time.sleep(poll_interval)

        detail = f"CUPS job timed out ({last_reasons})" if last_reasons else "CUPS job timed out"
        return False, detail
    except Exception as e:
        log.error("[%s] CUPS print failed: %s", str(job.get("id", "?"))[:8], e)
        return False, str(e)
