"""HIMMER's Windows setup window and background tray app."""
from __future__ import annotations
import json
import os
from datetime import datetime
from pathlib import Path
import queue
import sys
import threading
import tempfile
import ctypes
from ctypes import wintypes
import tkinter as tk
from tkinter import messagebox
import customtkinter as ctk
import webbrowser
import requests
from local_settings import CONFIG_DIR, load_settings, save_settings, set_keep_awake
from pairing import parse_link, redeem_link, TRUSTED_HOST
from printing.discovery import get_discovered_printers

_SINGLE_INSTANCE_MUTEX = "Local\\HIMMER-Agent-GUI"
_SHOW_WINDOW_EVENT = "Local\\HIMMER-Agent-Show"
_ERROR_ALREADY_EXISTS = 183

# ── HIMMER brand palette (globals.css) ────────────────────────────────────────
_BG      = "#f6f7f2"   # canvas
_SURFACE = "#ffffff"   # card
_PRIMARY = "#052E1B"   # deep forest green — primary button, header
_BRAND   = "#00CE68"   # CTA green — highlights, success, checkbox
_BRAND_H = "#00a854"   # brand pressed
_BRAND_S = "#e6faf1"   # brand soft bg
_TEXT    = "#162d24"   # primary label
_MUTED   = "#5b6961"   # secondary label
_FAINT   = "#8e8e93"   # hint / placeholder
_BORDER  = "#d2d2d7"   # border
_ERR_FG  = "#ef4444"   # destructive
_WARN_FG = "#f59e0b"   # warning

ctk.set_appearance_mode("light")


def _f(size: int = 12, weight: str = "normal") -> ctk.CTkFont:
    return ctk.CTkFont(family="Segoe UI", size=size, weight=weight)


class HimmerWindow:
    def __init__(self, root: ctk.CTk, background: bool = False, show_event_handle=None):
        self.root = root
        self.events: queue.Queue = queue.Queue()
        self.printers: list = []
        self.scan_busy = False
        self.connect_busy = False
        self.installed_handoff = False
        self.auth_revoked = False
        self.stop_event = threading.Event()
        self.tray = None
        self.runtime = False
        self.exit_code = 0
        self.settings: dict = {}
        self.settings_error: str | None = None
        self.cash_windows: dict = {}
        self.cash_buttons: dict = {}
        self._show_event_handle = show_event_handle
        try:
            self.settings = load_settings()
        except Exception:
            self.settings_error = "Saved connection could not be opened. Paste a new connection link."

        # ── Window ────────────────────────────────────────────
        root.title("HIMMER")
        root.geometry("780x760")
        root.minsize(700, 640)
        root.configure(fg_color=_BG)
        root.resizable(True, True)

        # Window icon
        try:
            _ico = (Path(sys._MEIPASS) / "HIMMER.ico") if getattr(sys, "frozen", False) else (Path(__file__).parent / "HIMMER.ico")
            if _ico.exists():
                root.iconbitmap(str(_ico))
        except Exception:
            pass

        # ── Header (60px) ─────────────────────────────────────
        hdr = ctk.CTkFrame(root, fg_color=_PRIMARY, corner_radius=0, height=60)
        hdr.pack(fill="x")
        hdr.pack_propagate(False)
        hdr_row = ctk.CTkFrame(hdr, fg_color="transparent")
        hdr_row.place(relx=0, rely=0.5, anchor="w", x=20)
        ctk.CTkLabel(hdr_row, text="HIMMER", font=_f(20, "bold"), text_color="white").pack(side="left")
        ctk.CTkLabel(hdr_row, text="  Print Agent", font=_f(12), text_color="#6bcca0").pack(side="left", pady=(3, 0))

        # ── Main area ─────────────────────────────────────────
        canvas_frame = ctk.CTkFrame(root, fg_color=_BG, corner_radius=0)
        canvas_frame.pack(fill="both", expand=True)
        body = ctk.CTkFrame(canvas_frame, fg_color="transparent")
        body.pack(fill="x", padx=18, pady=14)

        # ── 1. Printers ───────────────────────────────────────
        self._section(body, "1", "Printers on this computer",
                      'Select a printer then use "Print a test page" to verify it works.')
        pc = self._card_body(body)

        list_wrap = ctk.CTkFrame(pc, fg_color="#f4f4f5", corner_radius=8,
                                  border_width=1, border_color=_BORDER)
        list_wrap.pack(fill="x")
        self.printer_list = tk.Listbox(
            list_wrap, height=4, font=("Segoe UI", 10), relief="flat", bd=0,
            selectbackground=_PRIMARY, selectforeground="white",
            bg="#f4f4f5", fg=_TEXT, highlightthickness=0, activestyle="none", cursor="hand2")
        self.printer_list.pack(fill="x", padx=1, pady=1)

        self.scan_status = tk.StringVar(value="Finding printers…")
        ctk.CTkLabel(pc, textvariable=self.scan_status,
                     font=_f(10), text_color=_FAINT, anchor="w").pack(anchor="w", pady=(4, 0))

        sep = ctk.CTkFrame(pc, fg_color=_BORDER, height=1, corner_radius=0)
        sep.pack(fill="x", pady=10)

        self.connection_status = tk.StringVar(value="Not connected to a shop")
        self._conn_lbl = ctk.CTkLabel(pc, textvariable=self.connection_status,
                                       font=_f(12, "bold"), text_color=_MUTED, anchor="w")
        self._conn_lbl.pack(anchor="w")

        self.assignment_status = tk.StringVar(
            value="Connect your shop below, then set up printers in the vendor dashboard.")
        ctk.CTkLabel(pc, textvariable=self.assignment_status,
                     font=_f(10), text_color=_MUTED, anchor="w",
                     wraplength=700, justify="left").pack(anchor="w", pady=(2, 10))

        pa = ctk.CTkFrame(pc, fg_color="transparent")
        pa.pack(anchor="w")
        self._outline_btn(pa, "Refresh printers", lambda: self.scan(manual=True)).pack(side="left")
        self._outline_btn(pa, "Print a test page", self.test_printer).pack(side="left", padx=8)

        # ── 2. Connect ────────────────────────────────────────
        ctk.CTkLabel(body, text="", font=_f(4)).pack()  # spacer
        self._section(body, "2", "Connect your shop",
                      "Open your HIMMER dashboard → Agent Download → copy the connection link.")
        cc = self._card_body(body)

        self.link = tk.StringVar()
        self.entry = ctk.CTkEntry(
            cc, textvariable=self.link, font=_f(11),
            placeholder_text="https://himmer.in/agent/connect#…",
            fg_color=_SURFACE, border_color=_BORDER, border_width=1,
            text_color=_TEXT, placeholder_text_color=_FAINT,
            corner_radius=8, height=40)
        self.entry.pack(fill="x", pady=(0, 10))

        self.consent = tk.BooleanVar(value=False)
        ctk.CTkCheckBox(
            cc,
            text="Install HIMMER and PDF printing support; start automatically after Windows sign-in.",
            variable=self.consent, font=_f(11), text_color=_TEXT,
            fg_color=_PRIMARY, hover_color=_BRAND, checkmark_color="white",
            border_color=_BORDER, corner_radius=4).pack(anchor="w", pady=(0, 12))

        btn_row = ctk.CTkFrame(cc, fg_color="transparent")
        btn_row.pack(anchor="w")
        self.connect_button = ctk.CTkButton(
            btn_row, text="Install and connect", command=self.connect,
            fg_color=_PRIMARY, hover_color="#083d25", text_color="white",
            corner_radius=10, height=42, font=_f(13, "bold"), width=180)
        self.connect_button.pack(side="left")
        self._outline_btn(btn_row, "Open dashboard", self.dashboard, width=140).pack(side="left", padx=8)
        self._outline_btn(btn_row, "Test speaker", self.test_speaker, width=110).pack(side="left")

        # ── Status strip ──────────────────────────────────────
        self.status = tk.StringVar(
            value=self.settings_error or "Ready — paste a connection link above to get started.")
        self._status_frame = ctk.CTkFrame(body, fg_color=_BRAND_S, corner_radius=8,
                                           border_width=1, border_color="#c3f0d8")
        self._status_frame.pack(fill="x", pady=(12, 0))
        self._status_lbl = ctk.CTkLabel(
            self._status_frame, textvariable=self.status,
            font=_f(11), text_color=_TEXT, justify="left",
            anchor="w", wraplength=720)
        self._status_lbl.pack(anchor="w", padx=14, pady=9)
        if self.settings_error:
            self._paint_status("error")

        # ── Activity log ──────────────────────────────────────
        ctk.CTkLabel(body, text="", font=_f(4)).pack()
        log_hdr = ctk.CTkFrame(body, fg_color="transparent")
        log_hdr.pack(fill="x")
        ctk.CTkLabel(log_hdr, text="Activity log",
                     font=_f(11, "bold"), text_color=_TEXT).pack(side="left")
        ctk.CTkLabel(log_hdr, text="  — errors and status updates appear here",
                     font=_f(10), text_color=_FAINT).pack(side="left", pady=(1, 0))

        log_card = ctk.CTkFrame(body, fg_color=_SURFACE, corner_radius=10,
                                 border_width=1, border_color=_BORDER)
        log_card.pack(fill="x", pady=(6, 0))
        self.log_box = ctk.CTkTextbox(
            log_card, height=130, font=("Courier New", 9),
            fg_color=_SURFACE, border_width=0, corner_radius=10,
            text_color=_TEXT, wrap="word", state="disabled")
        self.log_box.pack(fill="x", padx=2, pady=2)
        _tb = self.log_box._textbox
        _tb.tag_config("ERROR",   foreground=_ERR_FG)
        _tb.tag_config("WARN",    foreground=_WARN_FG)
        _tb.tag_config("SUCCESS", foreground="#00a854")
        _tb.tag_config("INFO",    foreground=_MUTED)
        _tb.tag_config("SYSTEM",  foreground=_FAINT)

        # ── Footer ────────────────────────────────────────────
        ctk.CTkLabel(body,
                     text="The agent runs in the Windows tray and starts after sign-in. Keep the computer awake and connected.",
                     font=_f(10), text_color=_FAINT, justify="left", anchor="w").pack(anchor="w", pady=(10, 2))

        self._log("HIMMER Print Agent started.", "SYSTEM")
        if self.settings_error:
            self._log(self.settings_error, "ERROR")

        root.protocol("WM_DELETE_WINDOW", self.close)
        root.after(100, self.pump)
        root.after(10, self.scan)
        installed = Path(sys.executable).resolve() == (CONFIG_DIR / "HIMMER.exe").resolve()
        if self.settings.get("AGENT_TOKEN") and (installed or background):
            self.start_runtime()
            if background:
                root.withdraw()

    # ── Layout helpers ────────────────────────────────────────────────────────

    def _section(self, parent, number: str, title: str, hint: str) -> None:
        row = ctk.CTkFrame(parent, fg_color="transparent")
        row.pack(fill="x", pady=(0, 4))
        ctk.CTkLabel(row, text=f"{number}.", font=_f(13, "bold"),
                     text_color=_BRAND, width=24, anchor="e").pack(side="left")
        inner = ctk.CTkFrame(row, fg_color="transparent")
        inner.pack(side="left", padx=(6, 0))
        ctk.CTkLabel(inner, text=title, font=_f(13, "bold"),
                     text_color=_TEXT, anchor="w").pack(anchor="w")
        ctk.CTkLabel(inner, text=hint, font=_f(10),
                     text_color=_MUTED, anchor="w").pack(anchor="w")

    def _card_body(self, parent) -> ctk.CTkFrame:
        card = ctk.CTkFrame(parent, fg_color=_SURFACE, corner_radius=12,
                            border_width=1, border_color=_BORDER)
        card.pack(fill="x", pady=(0, 2))
        inner = ctk.CTkFrame(card, fg_color="transparent")
        inner.pack(fill="x", padx=16, pady=14)
        return inner

    def _outline_btn(self, parent, text: str, cmd, width: int = 130) -> ctk.CTkButton:
        return ctk.CTkButton(
            parent, text=text, command=cmd, width=width, height=38,
            fg_color=_SURFACE, hover_color="#f4f4f5",
            text_color=_TEXT, border_width=1, border_color=_BORDER,
            corner_radius=8, font=_f(11))

    def _log(self, message: str, level: str = "INFO") -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        tb = self.log_box._textbox
        tb.configure(state="normal")
        tb.insert("end", f"[{ts}]  {message}\n", level)
        tb.see("end")
        tb.configure(state="disabled")

    def _set_status(self, text: str, level: str = "info") -> None:
        self.status.set(text)
        self._paint_status(level)
        self._log(text, level.upper() if level != "info" else "INFO")

    def _paint_status(self, level: str) -> None:
        cfg = {
            "info":    (_BRAND_S,  "#c3f0d8", _TEXT),
            "success": (_BRAND_S,  "#a7f3d0", "#065f46"),
            "error":   ("#fef2f2", "#fecaca", _ERR_FG),
            "warning": ("#fefce8", "#fde68a", _WARN_FG),
        }
        bg, border, fg = cfg.get(level, cfg["info"])
        self._status_frame.configure(fg_color=bg, border_color=border)
        self._status_lbl.configure(text_color=fg)

    def _show_connect_modal(self, success: bool, title: str, body: str) -> None:
        """Centered modal overlay shown after a connect attempt."""
        popup = ctk.CTkToplevel(self.root)
        popup.title("HIMMER")
        popup.resizable(False, False)
        try:
            _ico = (Path(sys._MEIPASS) / "HIMMER.ico") if getattr(sys, "frozen", False) else (Path(__file__).parent / "HIMMER.ico")
            if _ico.exists():
                popup.iconbitmap(str(_ico))
        except Exception:
            pass
        pw, ph = 380, 310
        self.root.update_idletasks()
        rx = self.root.winfo_x() + (self.root.winfo_width() - pw) // 2
        ry = self.root.winfo_y() + (self.root.winfo_height() - ph) // 2
        popup.geometry(f"{pw}x{ph}+{rx}+{ry}")
        popup.configure(fg_color=_SURFACE)
        popup.after(100, popup.lift)
        popup.after(150, popup.grab_set)

        frame = ctk.CTkFrame(popup, fg_color="transparent")
        frame.pack(fill="both", expand=True, padx=28, pady=24)

        icon_bg   = "#dcfce7" if success else "#fee2e2"
        icon_sym  = "✓" if success else "✕"
        icon_fg   = "#16a34a" if success else _ERR_FG
        circle = ctk.CTkFrame(frame, fg_color=icon_bg, corner_radius=36, width=72, height=72)
        circle.pack()
        circle.pack_propagate(False)
        ctk.CTkLabel(circle, text=icon_sym, font=_f(26, "bold"), text_color=icon_fg).place(relx=0.5, rely=0.5, anchor="center")

        ctk.CTkLabel(frame, text=title, font=_f(17, "bold"), text_color=_TEXT).pack(pady=(12, 0))
        ctk.CTkLabel(frame, text=body, font=_f(11), text_color=_MUTED,
                     wraplength=324, justify="center").pack(pady=(4, 20))

        btn_fg  = _PRIMARY if success else _ERR_FG
        btn_hv  = "#083d25" if success else "#dc2626"
        btn_txt = "Start printing" if success else "Try again"
        ctk.CTkButton(frame, text=btn_txt, command=popup.destroy,
                      fg_color=btn_fg, hover_color=btn_hv, text_color="white",
                      corner_radius=10, height=42, font=_f(13, "bold")).pack(fill="x")

    # ── App logic ─────────────────────────────────────────────────────────────

    def dashboard(self):
        webbrowser.open(f"https://{TRUSTED_HOST}/vendor/printer")

    def scan(self, manual: bool = False):
        if self.runtime and not manual:
            return
        if self.scan_busy:
            return
        self.scan_busy = True
        def work():
            try:
                printers = get_discovered_printers()
            except Exception:
                self.events.put(("scan_error", "Cannot read printers. Check the Windows Print Spooler service."))
                return
            try:
                if self.settings.get("AGENT_TOKEN") and not self.runtime and not self.installed_handoff:
                    response = requests.post(
                        f"{self.settings['PRINTBUDDY_API_BASE']}/api/agent/heartbeat",
                        headers={"Authorization": f"Bearer {self.settings['AGENT_TOKEN']}"},
                        # setupPreview: this window never prints, so it must not mark the shop as connected.
                        json={"discoveredPrinters": printers, "setupPreview": True}, timeout=10)
                    response.raise_for_status()
                    self.events.put(("connection", {**response.json(), "connected": True}))
            except Exception:
                if self.settings.get("AGENT_TOKEN") and not self.runtime and not self.installed_handoff:
                    self.events.put(("connection", {"connected": False}))
            finally:
                self.events.put(("printers", printers))
        threading.Thread(target=work, daemon=True).start()

    def connect(self):
        if self.runtime and not self.auth_revoked:
            messagebox.showinfo("Already connected",
                                "This computer is already connected. Quit HIMMER from the tray before switching shops.")
            return
        if self.connect_busy:
            return
        try:
            parse_link(self.link.get())
        except ValueError as error:
            self._set_status(str(error), "error")
            return
        if not self.consent.get():
            self._set_status("Tick the installation permission above to continue.", "warning")
            return
        self.connect_busy = True
        self.connect_button.configure(state="disabled")
        self._set_status("Validating connection link and preparing PDF printing…", "info")
        link = self.link.get()
        restart_in_process = self.runtime and self.auth_revoked
        def work():
            try:
                from windows_setup import install_app, register_startup, start_installed
                settings = redeem_link(link)
                executable = install_app()
                settings["SUMATRAPDF_PATH"] = str(CONFIG_DIR / "SumatraPDF.exe")
                save_settings(settings)
                register_startup(executable)
                if not restart_in_process:
                    start_installed()
                self.events.put(("connected", settings))
            except Exception as error:
                text = str(error) if not isinstance(error, requests.RequestException) else \
                    "Could not reach HIMMER. Check the internet connection, then try again."
                self.events.put(("error", text))
        threading.Thread(target=work, daemon=True).start()

    def test_speaker(self):
        def work():
            try:
                from audio.announcer import WindowsSpeechEngine
                WindowsSpeechEngine(70).speak("HIMMER is ready. Payment announcements will play here.")
                self.events.put(("status", ("Speaker test completed. Did you hear the spoken message?", "success")))
            except Exception:
                self.events.put(("status", ("Speaker test failed. Check Windows output device and installed speech voice.", "error")))
        threading.Thread(target=work, daemon=True).start()

    def test_printer(self):
        selected = self.printer_list.curselection()
        if not selected:
            self._set_status("Select a printer in the list above to print a test page.", "warning")
            return
        if not (CONFIG_DIR / "SumatraPDF.exe").exists():
            self._set_status("Connect HIMMER first so it can install PDF printing support.", "warning")
            return
        printer = self.printers[selected[0]]["name"]
        if self.printers[selected[0]].get("available") is False:
            self._set_status(
                f'Cannot print: "{printer}" is offline in Windows. Turn it on, reconnect its cable, and try again.',
                "error")
            return
        self._set_status(f"Sending one test page to {printer}…", "info")
        def work():
            from printing.test_page import make_test_page
            from printing.windows_printer import print_windows
            path = None
            try:
                os.environ["SUMATRAPDF_PATH"] = str(CONFIG_DIR / "SumatraPDF.exe")
                with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as file:
                    file.write(make_test_page())
                    path = file.name
                ok, reason = print_windows(printer, path, {"id": "test-page", "color": False, "copies": 1})
                self.events.put(("status", (
                    "Test page sent. Check the printer output." if ok
                    else f"Test failed: {reason}",
                    "success" if ok else "error")))
            except Exception:
                self.events.put(("status", ("Could not send the test page. Check the printer connection.", "error")))
            finally:
                if path:
                    Path(path).unlink(missing_ok=True)
        threading.Thread(target=work, daemon=True).start()

    def start_runtime(self):
        import pystray
        from PIL import Image
        self.runtime = True
        self.connect_button.configure(state="disabled")
        shop = self.settings.get("SHOP_NAME", "your shop")
        self._set_status(f"Connected to {shop}. Printing runs in the background.", "success")

        # Tray icon — load from HIMMER.ico via PIL
        try:
            _ico = (Path(sys._MEIPASS) / "HIMMER.ico") if getattr(sys, "frozen", False) else (Path(__file__).parent / "HIMMER.ico")
            tray_img = Image.open(str(_ico)).resize((64, 64), Image.LANCZOS).convert("RGBA")
        except Exception:
            from PIL import ImageDraw
            tray_img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
            draw = ImageDraw.Draw(tray_img)
            draw.rounded_rectangle((2, 2, 62, 62), radius=14, fill=_PRIMARY)
            draw.rounded_rectangle((14, 24, 50, 50), radius=5, fill=_BRAND)

        def quit_app():
            self.events.put(("quit", None))
        self.tray = pystray.Icon("HIMMER", tray_img, f"HIMMER — {shop}", menu=pystray.Menu(
            pystray.MenuItem("Open HIMMER", lambda: self.events.put(("show", None)), default=True),
            pystray.MenuItem("Open dashboard", self.dashboard),
            pystray.MenuItem("Test speaker", self.test_speaker),
            pystray.MenuItem("Quit HIMMER", quit_app)))
        threading.Thread(target=self.tray.run, daemon=True).start()

        self._start_worker()

    def _start_worker(self):
        stop_event = self.stop_event

        def worker():
            try:
                import agent
                agent.CASH_REQUEST_HANDLER = lambda job: self.events.put(("cash_request", job))
                agent.CONNECTION_STATUS_HANDLER = lambda state: self.events.put(("connection", state))
                started = agent.main(stop_event=stop_event)
                if started is False:
                    self.events.put(("duplicate_instance", None))
            except Exception:
                self.events.put(("fatal", None))
        self.agent_thread = threading.Thread(target=worker, name="print-worker", daemon=True)
        self.agent_thread.start()

    def restart_runtime(self):
        """Re-pair in a live tray app: the old worker idles after a 401, and a second process cannot start (single-instance mutex)."""
        old_thread = self.agent_thread
        self.stop_event.set()

        def work():
            old_thread.join(timeout=30)
            self.events.put(("runtime_restart", old_thread.is_alive()))
        threading.Thread(target=work, daemon=True).start()

    def close(self):
        if self.runtime:
            self.root.withdraw()
        elif not self.connect_busy:
            self.root.destroy()

    def _update_printer_list(self, printers: list[dict]) -> None:
        sel = self.printer_list.curselection()
        sel_name = self.printers[sel[0]]["name"] if sel and sel[0] < len(self.printers) else None
        self.printers = printers
        self.printer_list.delete(0, tk.END)
        for i, p in enumerate(printers):
            st = p.get("status")
            if p.get("available") is False:
                suffix = " — Paper jam" if st == "paper_jam" else (" — Out of paper" if st == "out_of_paper" else " — Offline")
            else:
                suffix = " — Installed"
            default = " (default)" if p.get("isDefault") else ""
            self.printer_list.insert(tk.END, f"  {p['name']}{suffix}{default}")
            if p["name"] == sel_name:
                self.printer_list.selection_set(i)
        n = len(printers)
        self.scan_status.set(
            f"{n} printer{'s' if n != 1 else ''} found · refreshes automatically"
            if printers else "No printers found. Add a printer in Windows Settings.")

    def pump(self):
        if self._show_event_handle and sys.platform == "win32":
            try:
                if ctypes.windll.kernel32.WaitForSingleObject(self._show_event_handle, 0) == 0:
                    self.root.deiconify()
                    self.root.lift()
            except Exception:
                pass
        try:
            while True:
                kind, value = self.events.get_nowait()
                if kind in ("printers", "scan_error"):
                    self.scan_busy = False
                    if kind == "printers":
                        self._update_printer_list(value)
                    else:
                        self.scan_status.set(value)
                        self._log(value, "ERROR")
                    if not self.runtime:
                        self.root.after(5_000, self.scan)

                elif kind == "connection":
                    connected = value.get("connected")
                    if value.get("authRevoked"):
                        self.auth_revoked = True
                        self.connect_button.configure(state="normal")
                        self.connection_status.set("Connection expired or revoked — paste a new connection link.")
                        self._conn_lbl.configure(text_color=_ERR_FG)
                        self.assignment_status.set("Re-pair this computer from your HIMMER dashboard to resume printing.")
                        self._set_status("Connection expired or revoked. Paste a new connection link above.", "error")
                        continue
                    self.connection_status.set(
                        f"Connected to {self.settings.get('SHOP_NAME', 'your shop')}"
                        if connected else "Shop connection lost — check internet or reconnect.")
                    self._conn_lbl.configure(text_color=_BRAND if connected else _ERR_FG)
                    if connected and "discoveredPrinters" in value:
                        self._update_printer_list(value["discoveredPrinters"])
                    config = value.get("printerConfig") or {}
                    bw = config.get("bw_os_printer_name") or config.get("os_printer_name")
                    color = config.get("color_os_printer_name") or config.get("os_printer_name")
                    if connected:
                        ready = "Ready" if value.get("printerOnline") else "Not ready — check printer power and assignments"
                        if config.get("mode") == "test":
                            ready = "Test mode — switch to real mode in the vendor panel."
                        self.assignment_status.set(
                            f"B&W: {bw or 'Not selected'}   ·   Colour: {color or 'Not selected'}   ·   {ready}"
                            if not value.get("discoveryError")
                            else "Cannot read printers. Check the Windows Print Spooler service.")
                    else:
                        self.assignment_status.set("Printer readiness cannot be confirmed while disconnected.")

                elif kind == "connected":
                    restart = self.runtime and self.auth_revoked
                    self.settings = value
                    self.connect_busy = False
                    self.installed_handoff = True
                    self.auth_revoked = False
                    if restart:
                        self.connect_button.configure(state="disabled")
                        self.restart_runtime()
                    self.link.set("")
                    shop = value["SHOP_NAME"]
                    self._set_status(f"Connected to {shop}. Ready! Open the dashboard to choose printers.", "success")
                    self._show_connect_modal(
                        True, "Connected!",
                        f"Your shop \"{shop}\" is now connected.\nReturn to the dashboard to choose printers.")

                elif kind == "runtime_restart":
                    if value:
                        self._set_status("Could not restart printing. Quit HIMMER from the tray and open it again.", "error")
                    else:
                        self.stop_event = threading.Event()
                        self._start_worker()

                elif kind == "error":
                    self.connect_busy = False
                    self.connect_button.configure(state="normal")
                    self._set_status(value, "error")
                    self._show_connect_modal(False, "Connection failed", value)

                elif kind == "status":
                    text, level = value if isinstance(value, tuple) else (value, "info")
                    self._set_status(text, level)

                elif kind == "show":
                    self.root.deiconify()
                    self.root.lift()

                elif kind == "cash_request":
                    self.show_cash_request(value)

                elif kind == "cash_result":
                    job_id, ok, message = value
                    if ok:
                        self.cash_buttons.pop(job_id, None)
                        win = self.cash_windows.pop(job_id, None)
                        if win and win.winfo_exists():
                            win.destroy()
                    else:
                        win = self.cash_windows.get(job_id)
                        win_alive = bool(win and win.winfo_exists())
                        if win_alive:
                            for btn in self.cash_buttons.get(job_id, ()):
                                btn.configure(state="normal")
                        else:
                            self.cash_windows.pop(job_id, None)
                            self.cash_buttons.pop(job_id, None)
                            try:
                                import agent
                                agent.forget_cash_request(job_id)
                            except Exception:
                                pass
                        messagebox.showerror("Cash payment", message, parent=win if win_alive else self.root)
                        self._log(f"Cash payment update failed: {message}", "ERROR")

                elif kind == "duplicate_instance":
                    self.exit_code = 0
                    if self.tray:
                        self.tray.stop()
                    self.root.destroy()
                    return

                elif kind == "quit":
                    self.stop_event.set()
                    self._set_status("Finishing the current job before quitting…", "warning")
                    self.root.deiconify()
                    self.root.after(250, self.finish_quit)

                elif kind == "fatal":
                    self.exit_code = 1
                    if self.tray:
                        self.tray.stop()
                    self.root.destroy()
                    return
        except queue.Empty:
            pass
        self.root.after(100, self.pump)

    def dismiss_cash_request(self, job_id: str) -> None:
        self.cash_buttons.pop(job_id, None)
        win = self.cash_windows.pop(job_id, None)
        if win and win.winfo_exists():
            win.destroy()
        try:
            import agent
            agent.forget_cash_request(job_id)
        except Exception:
            pass

    def show_cash_request(self, job):
        job_id = job.get("id")
        if not job_id:
            return
        existing = self.cash_windows.get(job_id)
        if existing is not None:
            if existing.winfo_exists():
                existing.deiconify()
                existing.lift()
                return
            self.cash_windows.pop(job_id, None)
            self.cash_buttons.pop(job_id, None)
        popup = ctk.CTkToplevel(self.root)
        self.cash_windows[job_id] = popup
        popup.title("HIMMER — Cash payment")
        popup.attributes("-topmost", True)
        popup.resizable(False, False)
        try:
            _ico = (Path(sys._MEIPASS) / "HIMMER.ico") if getattr(sys, "frozen", False) else (Path(__file__).parent / "HIMMER.ico")
            if _ico.exists():
                popup.iconbitmap(str(_ico))
        except Exception:
            pass
        w, h = 400, 340
        popup.geometry(f"{w}x{h}+{max(0, popup.winfo_screenwidth() - w - 24)}+{max(0, popup.winfo_screenheight() - h - 72)}")
        popup.configure(fg_color=_SURFACE)

        f = ctk.CTkFrame(popup, fg_color="transparent")
        f.pack(fill="both", expand=True, padx=24, pady=20)

        pages = int(job.get("pages") or 0)
        copies = int(job.get("copies") or 1)
        kind = "Colour" if job.get("color") else "Black & white"
        amount = float(job.get("price_paise") or 0) / 100
        name = job.get("display_name") or "Customer"

        ctk.CTkLabel(f, text="Cash payment", font=_f(17, "bold"), text_color=_TEXT).pack(anchor="w")
        ctk.CTkLabel(f, text=f"{name} is waiting at the counter",
                     font=_f(11), text_color=_MUTED).pack(anchor="w", pady=(2, 12))

        detail = ctk.CTkFrame(f, fg_color="#f4f4f5", corner_radius=8,
                               border_width=1, border_color=_BORDER)
        detail.pack(fill="x")
        di = ctk.CTkFrame(detail, fg_color="transparent")
        di.pack(fill="x", padx=14, pady=10)
        ctk.CTkLabel(di, text=f"{pages} page{'s' if pages != 1 else ''} × {copies} cop{'ies' if copies != 1 else 'y'}",
                     font=_f(12), text_color=_TEXT, anchor="w").pack(anchor="w")
        ctk.CTkLabel(di, text=f"{kind}  ·  {job.get('paper') or 'A4'}",
                     font=_f(11), text_color=_MUTED, anchor="w").pack(anchor="w", pady=(2, 0))

        ctk.CTkLabel(f, text=f"₹{amount:.2f}", font=_f(30, "bold"),
                     text_color="#065f46").pack(anchor="w", pady=(10, 14))

        row = ctk.CTkFrame(f, fg_color="transparent")
        row.pack(fill="x", side="bottom")
        btn_yes = ctk.CTkButton(row, text="Payment received",
                      command=lambda: self.decide_cash(job_id, "received"),
                      fg_color=_PRIMARY, hover_color="#083d25", text_color="white",
                      corner_radius=8, height=42, font=_f(12, "bold"), width=170)
        btn_yes.pack(side="left")
        btn_no = ctk.CTkButton(row, text="Not received",
                      command=lambda: self.decide_cash(job_id, "not_received"),
                      fg_color=_SURFACE, hover_color="#f4f4f5",
                      text_color=_ERR_FG, border_width=1, border_color=_BORDER,
                      corner_radius=8, height=42, font=_f(11), width=120)
        btn_no.pack(side="right")
        self.cash_buttons[job_id] = (btn_yes, btn_no)

        popup.bell()
        popup.protocol("WM_DELETE_WINDOW", lambda jid=job_id: self.dismiss_cash_request(jid))

    def decide_cash(self, job_id, decision):
        for btn in self.cash_buttons.get(job_id, ()):
            btn.configure(state="disabled")
        def work():
            try:
                r = requests.post(
                    f"{self.settings['PRINTBUDDY_API_BASE']}/api/agent/cash-jobs",
                    headers={"Authorization": f"Bearer {self.settings['AGENT_TOKEN']}"},
                    json={"jobId": job_id, "decision": decision}, timeout=15)
                r.raise_for_status()
                self.events.put(("cash_result", (job_id, True, "")))
            except Exception:
                self.events.put(("cash_result", (job_id, False,
                    "Could not update the cash payment. Check the internet connection and try again.")))
        threading.Thread(target=work, daemon=True).start()

    def finish_quit(self):
        if self.agent_thread.is_alive():
            self.root.after(250, self.finish_quit)
            return
        if self.tray:
            self.tray.stop()
        set_keep_awake(False)
        self.root.destroy()


def _acquire_single_instance(background: bool):
    """Acquire a per-user GUI/background mutex on Windows.

    Returns (acquired, mutex_handle, show_event_handle).
    """
    if sys.platform != "win32":
        return True, None, None
    k32 = ctypes.windll.kernel32
    k32.CreateMutexW.argtypes = [ctypes.c_void_p, wintypes.BOOL, wintypes.LPCWSTR]
    k32.CreateMutexW.restype = wintypes.HANDLE
    k32.CreateEventW.argtypes = [ctypes.c_void_p, wintypes.BOOL, wintypes.BOOL, wintypes.LPCWSTR]
    k32.CreateEventW.restype = wintypes.HANDLE
    k32.SetEvent.argtypes = [wintypes.HANDLE]
    k32.SetEvent.restype = wintypes.BOOL

    mutex = k32.CreateMutexW(None, False, _SINGLE_INSTANCE_MUTEX)
    already_running = bool(mutex and k32.GetLastError() == _ERROR_ALREADY_EXISTS)
    show_event = k32.CreateEventW(None, False, False, _SHOW_WINDOW_EVENT)
    if already_running:
        if not background and show_event:
            k32.SetEvent(show_event)
        if mutex:
            k32.CloseHandle(mutex)
        if show_event:
            k32.CloseHandle(show_event)
        return False, None, None
    return True, mutex, show_event


def main():
    if "--self-test" in sys.argv:
        path = Path(sys.argv[sys.argv.index("--self-test") + 1])
        root = ctk.CTk(); root.withdraw()
        root.update(); root.destroy()
        from printing.test_page import make_test_page
        path.write_text(json.dumps({
            "ok": True,
            "printers": get_discovered_printers(),
            "test_pdf": make_test_page().startswith(b"%PDF")}), encoding="utf-8")
        return

    background = "--background" in sys.argv
    installed = Path(sys.executable).resolve() == (CONFIG_DIR / "HIMMER.exe").resolve()
    try:
        has_token = bool(load_settings().get("AGENT_TOKEN"))
    except Exception:
        # A corrupt config or failed DPAPI decrypt must not stop the window opening; it shows the error and asks to reconnect.
        has_token = False
    will_run_runtime = background or (installed and has_token)
    mutex_handle = None
    show_event_handle = None
    if will_run_runtime:
        acquired, mutex_handle, show_event_handle = _acquire_single_instance(background)
        if not acquired:
            return

    set_keep_awake(True)
    ctk.set_appearance_mode("light")
    try:
        root = ctk.CTk()
        app = HimmerWindow(root, background=background, show_event_handle=show_event_handle)
        root.mainloop()
        raise SystemExit(app.exit_code)
    finally:
        set_keep_awake(False)
        if sys.platform == "win32":
            k32 = ctypes.windll.kernel32
            if show_event_handle:
                k32.CloseHandle(show_event_handle)
            if mutex_handle:
                k32.CloseHandle(mutex_handle)


if __name__ == "__main__":
    main()
