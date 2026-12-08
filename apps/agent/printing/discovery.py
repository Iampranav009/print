"""Discover OS printer queues independently of pairing and selected printers."""
from __future__ import annotations
import json
import logging
import subprocess
import sys

log = logging.getLogger("printbuddy-agent")

# Win32 PrinterState / EnumPrinters Status bitflags (winspool.h)
_STATUS_ERROR = 0x00000002
_STATUS_PAPER_JAM = 0x00000008
_STATUS_PAPER_OUT = 0x00000010
_STATUS_OFFLINE = 0x00000080
_STATUS_NOT_AVAILABLE = 0x00001000  # 0x400 is PRINTING, which is normal and must not count as offline
_STATUS_NO_TONER = 0x00040000
_STATUS_DOOR_OPEN = 0x00400000


def _classify_win_cim_printer(row: dict) -> tuple[str, bool]:
    """Map Win32_Printer CIM fields to status ('ready'|'offline'|'paper_jam'|'out_of_paper') and available."""
    detected = row.get("DetectedErrorState")
    ext_detected = row.get("ExtendedDetectedErrorState")
    printer_status = row.get("PrinterStatus")
    printer_state = int(row.get("PrinterState") or 0)
    work_offline = bool(row.get("WorkOffline"))

    # Paper jam: DetectedErrorState==8 (Jammed) or bit 0x08
    if detected == 8 or (printer_state & _STATUS_PAPER_JAM):
        return "paper_jam", False
    # Out of paper: DetectedErrorState==4 (No Paper), ExtendedDetectedErrorState==6 (No Paper), or bit 0x10
    if detected == 4 or ext_detected == 6 or (printer_state & _STATUS_PAPER_OUT):
        return "out_of_paper", False
    # Offline / stopped / door open / no toner / other fatal error
    if (
        work_offline
        or printer_status in (6, 7)
        or detected in (6, 7, 9, 10, 11)
        or ext_detected in (9, 10, 11)
        or (printer_state & (_STATUS_OFFLINE | _STATUS_NOT_AVAILABLE | _STATUS_ERROR | _STATUS_DOOR_OPEN | _STATUS_NO_TONER))
    ):
        return "offline", False
    return "ready", True


def _classify_win7_status_bits(status_bits: int) -> tuple[str, bool]:
    """Map EnumPrinters Status bitmask to ('ready'|'offline'|'paper_jam'|'out_of_paper') and available."""
    if status_bits & _STATUS_PAPER_JAM:
        return "paper_jam", False
    if status_bits & _STATUS_PAPER_OUT:
        return "out_of_paper", False
    if status_bits & (_STATUS_OFFLINE | _STATUS_NOT_AVAILABLE | _STATUS_ERROR | _STATUS_DOOR_OPEN | _STATUS_NO_TONER):
        return "offline", False
    return "ready", True


def get_discovered_printers() -> list[dict]:
    if sys.platform == "win32" and sys.getwindowsversion().major >= 10:
        result = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
             "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-CimInstance Win32_Printer | Select-Object Name,DriverName,PrinterStatus,PrinterState,DetectedErrorState,ExtendedDetectedErrorState,WorkOffline,Default | ConvertTo-Json -Compress"],
            capture_output=True, text=True, encoding="utf-8-sig", timeout=15,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        if result.returncode:
            raise RuntimeError("Windows printer discovery failed. Check the Print Spooler service.")
        rows = json.loads(result.stdout) if result.stdout.strip() else []
        if isinstance(rows, dict):
            rows = [rows]
        printers: list[dict] = []
        for p in rows:
            if not p.get("Name"):
                continue
            status, available = _classify_win_cim_printer(p)
            printers.append({
                "name": p["Name"],
                "driver": p.get("DriverName"),
                "status": status,
                "available": available,
                "isDefault": bool(p.get("Default")),
            })
        return printers
    if sys.platform == "win32":
        # EnumPrinters is available on Windows 7; Get-Printer requires Windows 8.
        import win32print
        flags = win32print.PRINTER_ENUM_LOCAL | win32print.PRINTER_ENUM_CONNECTIONS
        try:
            default = win32print.GetDefaultPrinter()
        except win32print.error:
            default = None
        printers = []
        for p in win32print.EnumPrinters(flags, None, 2):
            if not p.get("pPrinterName"):
                continue
            status, available = _classify_win7_status_bits(int(p.get("Status") or 0))
            printers.append({
                "name": p["pPrinterName"],
                "driver": p.get("pDriverName"),
                "status": status,
                "available": available,
                "isDefault": p["pPrinterName"] == default,
            })
        return printers
    if sys.platform == "linux":
        import cups
        connection = cups.Connection()
        default = connection.getDefault()
        return [{"name": name, "driver": value.get("printer-make-and-model"), "isDefault": name == default,
                 "available": value.get("printer-state") != 5, "status": "stopped" if value.get("printer-state") == 5 else "ready"}
                for name, value in connection.getPrinters().items()]
    return []


def printer_availability(printer_name: str) -> tuple[bool, str]:
    """Return whether a named OS queue is installed and currently reachable."""
    try:
        printers = get_discovered_printers()
    except Exception:
        return False, "Windows could not read its printer list. Restart the Print Spooler service and try again."
    printer = next((item for item in printers if item.get("name") == printer_name), None)
    if not printer:
        return False, f'"{printer_name}" is not installed on this computer.'
    if printer.get("available") is False:
        status = printer.get("status")
        if status == "paper_jam":
            return False, f'"{printer_name}" has a paper jam. Clear the jam and try again.'
        if status == "out_of_paper":
            return False, f'"{printer_name}" is out of paper. Load paper and try again.'
        return False, f'"{printer_name}" is offline in Windows. Turn it on, reconnect its USB or network cable, and print a Windows test page first.'
    return True, ""
