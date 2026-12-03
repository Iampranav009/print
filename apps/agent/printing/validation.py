"""Shared validation helpers for Windows (SumatraPDF) and Linux (CUPS) print options."""
from __future__ import annotations

import re
from typing import Any

_PAGE_RANGE_RE = re.compile(r"^[1-9]\d*(?:-[1-9]\d*)?(?:,[1-9]\d*(?:-[1-9]\d*)?)*$")

_PAPER_SIZE_MAP: dict[str, str] = {
    "a3": "A3",
    "a4": "A4",
    "a5": "A5",
    "a6": "A6",
    "letter": "Letter",
    "legal": "Legal",
    "tabloid": "Tabloid",
}

ALLOWED_PAPER_SIZES = frozenset(_PAPER_SIZE_MAP.values())


def clamp_copies(raw: Any) -> int:
    """Validate and clamp copies to [1, 99]."""
    if raw is None or isinstance(raw, bool):
        return 1
    try:
        copies = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Invalid copies value: {raw!r}") from exc
    return max(1, min(99, copies))


def validate_page_range(raw: Any) -> str | None:
    """Validate pageRange as strict numeric ranges (e.g. '1-3,5')."""
    if raw is None:
        return None
    if not isinstance(raw, str):
        raise ValueError(f"Invalid page range type: {type(raw).__name__}")
    cleaned = raw.strip()
    if not cleaned:
        return None
    if not _PAGE_RANGE_RE.fullmatch(cleaned):
        raise ValueError(f"Invalid page range: {raw!r}")
    for part in cleaned.split(","):
        if "-" in part:
            start_s, end_s = part.split("-", 1)
            if int(start_s) > int(end_s):
                raise ValueError(f"Invalid descending page range: {part!r}")
    return cleaned


def validate_paper_size(raw: Any, default: str = "A4") -> str:
    """Validate paper size against an explicit allowlist."""
    if raw is None or raw == "":
        return default
    if not isinstance(raw, str):
        raise ValueError(f"Invalid paper size: {raw!r}")
    canonical = _PAPER_SIZE_MAP.get(raw.strip().lower())
    if not canonical:
        raise ValueError(f"Unsupported paper size: {raw!r}")
    return canonical


def validate_printer_name(name: str) -> str:
    if not isinstance(name, str) or not name.strip():
        raise ValueError("Printer name is empty")
    if name.startswith("-") or any(ch in name for ch in ("\x00", "\r", "\n")):
        raise ValueError(f"Invalid printer name: {name!r}")
    return name


def validate_file_path(file_path: str) -> str:
    if not isinstance(file_path, str) or not file_path.strip():
        raise ValueError("File path is empty")
    if any(ch in file_path for ch in ("\x00", "\r", "\n")):
        raise ValueError("Invalid characters in file path")
    return file_path
