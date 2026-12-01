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
import tkinter as tk
from tkinter import messagebox
import customtkinter as ctk
import webbrowser
import requests
from local_settings import CONFIG_DIR, load_settings, save_settings
from pairing import parse_link, redeem_link, TRUSTED_HOST
from printing.discovery import get_discovered_printers

# ── HIMMER brand palette (from globals.css) ───────────────────────────────────
_BG      = "#f6f7f2"   # --pb-canvas
_SURFACE = "#ffffff"   # --card
_PRIMARY = "#052E1B"   # --primary (deep forest green header)
_BRAND   = "#00CE68"   # --pb-brand (CTA green)
_BRAND_H = "#00a854"   # --pb-brand-pressed
_BRAND_S = "#e6faf1"   # --pb-brand-soft
_TEXT    = "#162d24"   # --pb-label
_MUTED   = "#5b6961"   # --pb-secondary-label
_FAINT   = "#8e8e93"   # --pb-tertiary-label
_BORDER  = "#d2d2d7"   # --border
_ERR_FG  = "#ef4444"   # --destructive
_WARN_FG = "#f59e0b"   # --color-yellow

ctk.set_appearance_mode("light")


def _f(size: int = 12, weight: str = "normal") -> ctk.CTkFont:
    return ctk.CTkFont(family="Segoe UI", size=size, weight=weight)


class HimmerWindow:
    def __init__(self, root: ctk.CTk, background: bool = False):
        self.root = root
        self.events = queue.Queue()
        self.printers = []
        self.scan_busy = False
        self.connect_busy = False
        self.stop_event = threading.Event()
        self.tray = None
        self.runtime = False
        self.exit_code = 0
        self.settings = {}
        self.settings_error = None
        self.cash_windows = {}
        try:
            self.settings = load_settings()
        except Exception:
            self.settings_error = "Saved connection could not be opened. Paste a new connection link."

        # ── Window ────────────────────────────────────────────
        root.title("HIMMER")
        root.geometry("800x860")
        root.minsize(720, 720)
        root.configure(fg_color=_BG)

        # Window icon
        try:
            _ico = (Path(sys._MEIPASS) / "HIMMER.ico") if getattr(sys, "frozen", False) else (Path(__file__).parent / "HIMMER.ico")
            if _ico.exists():
                root.iconbitmap(str(_ico))
        except Exception:
            pass

        # ── Header ────────────────────────────────────────────
        hdr = ctk.CTkFrame(root, fg_color=_PRIMARY, corner_radius=0, height=68)
        hdr.pack(fill="x")
        hdr.pack_propagate(False)
        hdr_row = ctk.CTkFrame(hdr, fg_color="transparent")
        hdr_row.place(relx=0, rely=0.5, anchor="w", x=24)
        ctk.CTkLabel(hdr_row, text="HIMMER", font=_f(22, "bold"),
                     text_color="white").pack(side="left")
        ctk.CTkLabel(hdr_row, text="  Print Agent",
                     font=_f(13), text_color="#6bcca0").pack(side="left", pady=(3, 0))

        # ── Scrollable content ────────────────────────────────
        scroll = ctk.CTkScrollableFrame(
            root, fg_color=_BG, corner_radius=0,
            scrollbar_button_color=_BORDER, scrollbar_button_hover_color=_MUTED)
        scroll.pack(fill="both", expand=True)
        body = ctk.CTkFrame(scroll, fg_color="transparent")
        body.pack(fill="x", padx=20, pady=16)

        # ── Printers card ─────────────────────────────────────
        pc = self._card(body)

        ctk.CTkLabel(pc, text="Printers on this computer",
                     font=_f(14, "bold"), text_color=_TEXT, anchor="w").pack(anchor="w")
        ctk.CTkLabel(pc, text='Select a printer and use "Print a test page" to verify it works.',
                     font=_f(11), text_color=_MUTED, anchor="w").pack(anchor="w", pady=(2, 8))

        list_wrap = ctk.CTkFrame(pc, fg_color="#f2f2f7", corner_radius=8,
                                  border_width=1, border_color=_BORDER)
        list_wrap.pack(fill="x", pady=(0, 6))
        self.printer_list = tk.Listbox(
            list_wrap, height=5, font=("Segoe UI", 10), relief="flat", bd=0,
            selectbackground=_BRAND, selectforeground=_PRIMARY, bg="#f2f2f7",
            fg=_TEXT, highlightthickness=0, activestyle="none", cursor="hand2")
        self.printer_list.pack(fill="x", padx=1, pady=1)

        self.scan_status = tk.StringVar(value="Finding printers…")
        ctk.CTkLabel(pc, textvariable=self.scan_status, font=_f(10),
                     text_color=_FAINT, anchor="w").pack(anchor="w")

        sep = ctk.CTkFrame(pc, fg_color=_BORDER, height=1, corner_radius=0)
        sep.pack(fill="x", pady=10)

        self.connection_status = tk.StringVar(value="Shop not connected")
        self._conn_lbl = ctk.CTkLabel(pc, textvariable=self.connection_status,
                                       font=_f(12, "bold"), text_color=_MUTED, anchor="w")
        self._conn_lbl.pack(anchor="w")
        self.assignment_status = tk.StringVar(
            value="Connect your shop below, then choose print destinations in the vendor panel.")
        ctk.CTkLabel(pc, textvariable=self.assignment_status, font=_f(10),
                     text_color=_MUTED, anchor="w", wraplength=700,
                     justify="left").pack(anchor="w", pady=(2, 10))

        pa = ctk.CTkFrame(pc, fg_color="transparent")
        pa.pack(anchor="w")
        self._secondary_btn(pa, "Refresh printers", self.scan).pack(side="left")
        self._secondary_btn(pa, "Print a test page", self.test_printer).pack(side="left", padx=8)

        # ── Connection card ───────────────────────────────────
        cc = self._card(body, top=12)

        ctk.CTkLabel(cc, text="Connect your shop",
                     font=_f(14, "bold"), text_color=_TEXT, anchor="w").pack(anchor="w")
        ctk.CTkLabel(cc,
                     text="Open your HIMMER dashboard → Agent Download → copy the connection link, then paste it here.",
                     font=_f(11), text_color=_MUTED, anchor="w",
                     wraplength=700, justify="left").pack(anchor="w", pady=(2, 10))

        self.link = tk.StringVar()
        self.entry = ctk.CTkEntry(
            cc, textvariable=self.link, font=_f(11),
            placeholder_text="https://www.himmer.in/agent/connect#…",
            fg_color=_SURFACE, border_color=_BORDER, border_width=1,
            text_color=_TEXT, corner_radius=8, height=42)
        self.entry.pack(fill="x", pady=(0, 10))

        self.consent = tk.BooleanVar(value=False)
        ctk.CTkCheckBox(
            cc,
            text="Install HIMMER and PDF printing support; start automatically after Windows sign-in.",
            variable=self.consent, font=_f(11), text_color=_TEXT,
            fg_color=_BRAND, hover_color=_BRAND_H, checkmark_color=_PRIMARY,
            border_color=_BORDER, corner_radius=4).pack(anchor="w", pady=(0, 12))

        btn_row = ctk.CTkFrame(cc, fg_color="transparent")
        btn_row.pack(anchor="w")
        self.connect_button = ctk.CTkButton(
            btn_row, text="Install and connect", command=self.connect,
            fg_color=_BRAND, hover_color=_BRAND_H, text_color=_PRIMARY,
            corner_radius=8, height=42, font=_f(13, "bold"), width=180)
        self.connect_button.pack(side="left")
        self._secondary_btn(btn_row, "Open dashboard", self.dashboard, width=140).pack(side="left", padx=8)
        self._secondary_btn(btn_row, "Test speaker", self.test_speaker, width=110).pack(side="left")

        # ── Status strip ──────────────────────────────────────
        self.status = tk.StringVar(
            value=self.settings_error or "Ready — no printer selection needed to discover printers.")
        self._status_frame = ctk.CTkFrame(body, fg_color=_BRAND_S, corner_radius=8,
                                           border_width=1, border_color="#c3f0d8")
        self._status_frame.pack(fill="x", pady=(12, 0))
        self._status_lbl = ctk.CTkLabel(
            self._status_frame, textvariable=self.status, font=_f(11),
            text_color=_TEXT, justify="left", anchor="w", wraplength=720)
        self._status_lbl.pack(anchor="w", padx=14, pady=10)
        if self.settings_error:
            self._paint_status("error")

        # ── Activity log card ─────────────────────────────────
        lc = self._card(body, top=12)
        log_top = ctk.CTkFrame(lc, fg_color="transparent")
        log_top.pack(fill="x")
        ctk.CTkLabel(log_top, text="Activity log",
                     font=_f(12, "bold"), text_color=_TEXT).pack(side="left")
        ctk.CTkLabel(log_top, text="  — errors and status updates appear here",
                     font=_f(10), text_color=_FAINT).pack(side="left", pady=(2, 0))

        self.log_box = ctk.CTkTextbox(
            lc, height=150, font=("Segoe UI", 10), fg_color="#f2f2f7",
            border_width=1, border_color=_BORDER, corner_radius=8,
            text_color=_TEXT, wrap="word", state="disabled")
        self.log_box.pack(fill="x", pady=(8, 0))
        _tb = self.log_box._textbox
        _tb.tag_config("ERROR",   foreground=_ERR_FG)
        _tb.tag_config("WARN",    foreground=_WARN_FG)
        _tb.tag_config("SUCCESS", foreground="#00a854")
        _tb.tag_config("INFO",    foreground=_MUTED)
        _tb.tag_config("SYSTEM",  foreground=_FAINT)

        # ── Footer ────────────────────────────────────────────
        ctk.CTkLabel(body,
                     text="Keep this computer awake and signed in. You can close the dashboard.\n"
                          "Printing uses your installed Windows printer drivers.",
                     font=_f(10), text_color=_FAINT, justify="left",
                     anchor="w").pack(anchor="w", pady=(12, 4))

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

    # ── UI helpers ────────────────────────────────────────────────────────────

    def _card(self, parent: ctk.CTkFrame, top: int = 0) -> ctk.CTkFrame:
        card = ctk.CTkFrame(parent, fg_color=_SURFACE, corner_radius=12,
                            border_width=1, border_color=_BORDER)
        card.pack(fill="x", pady=(top, 0))
        padded = ctk.CTkFrame(card, fg_color="transparent")
        padded.pack(fill="x", padx=18, pady=16)
        return padded

    def _secondary_btn(self, parent, text: str, cmd, width: int = 130) -> ctk.CTkButton:
        return ctk.CTkButton(
            parent, text=text, command=cmd, width=width, height=38,
            fg_color="#f2f2f7", hover_color=_BORDER,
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

    # ── App logic (unchanged) ─────────────────────────────────────────────────

    def dashboard(self):
        webbrowser.open(f"https://{TRUSTED_HOST}/vendor/printer")

    def scan(self):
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
                if self.settings.get("AGENT_TOKEN") and not self.runtime:
                    response = requests.post(f"{self.settings['PRINTBUDDY_API_BASE']}/api/agent/heartbeat",
                        headers={"Authorization": f"Bearer {self.settings['AGENT_TOKEN']}"},
                        json={"discoveredPrinters": printers}, timeout=10)
                    response.raise_for_status()
                    self.events.put(("connection", {**response.json(), "connected": True}))
            except Exception:
                if self.settings.get("AGENT_TOKEN") and not self.runtime:
                    self.events.put(("connection", {"connected": False}))
            finally:
                self.events.put(("printers", printers))
        threading.Thread(target=work, daemon=True).start()

    def connect(self):
        if self.runtime:
            messagebox.showinfo("Already connected", "This computer is connected. Quit HIMMER from the tray before changing shops.")
            return
        if self.connect_busy:
            return
        try:
            parse_link(self.link.get())
        except ValueError as error:
            self._set_status(str(error), "error"); return
        if not self.consent.get():
            self._set_status("Tick the installation permission above to continue.", "warning"); return
        self.connect_busy = True
        self.connect_button.configure(state="disabled")
        self._set_status("Installing HIMMER and preparing PDF printing…", "info")
        link = self.link.get()
        def work():
            try:
                from windows_setup import install_app, register_startup, start_installed
                executable = install_app()
                register_startup(executable)
                settings = redeem_link(link)
                settings["SUMATRAPDF_PATH"] = str(CONFIG_DIR / "SumatraPDF.exe")
                save_settings(settings)
                start_installed()
                try:
                    requests.post(f"{settings['PRINTBUDDY_API_BASE']}/api/agent/heartbeat",
                                  headers={"Authorization": f"Bearer {settings['AGENT_TOKEN']}"},
                                  json={"discoveredPrinters": get_discovered_printers()}, timeout=15).raise_for_status()
                except Exception:
                    pass
                self.events.put(("connected", settings))
            except Exception as error:
                text = str(error) if not isinstance(error, requests.RequestException) else "Could not reach HIMMER. Check the internet connection, then try again. If your link was used, create a new one."
                self.events.put(("error", text))
        threading.Thread(target=work, daemon=True).start()

    def test_speaker(self):
        def work():
            try:
                from audio.announcer import WindowsSpeechEngine
                WindowsSpeechEngine(70).speak("HIMMER is ready. Payment announcements will play here.")
                self.events.put(("status", ("Speaker test completed. Did you hear the spoken message?", "success")))
            except Exception:
                self.events.put(("status", ("Speaker test failed. Check the Windows output device and installed speech voice.", "error")))
        threading.Thread(target=work, daemon=True).start()

    def test_printer(self):
        selected = self.printer_list.curselection()
        if not selected:
            self._set_status("Select a printer in the list above to print a test page.", "warning"); return
        if not (CONFIG_DIR / "SumatraPDF.exe").exists():
            self._set_status("Connect HIMMER first so it can install PDF printing support.", "warning"); return
        printer = self.printers[selected[0]]["name"]
        if self.printers[selected[0]].get("available") is False:
            self._set_status(f'Cannot print: "{printer}" is offline in Windows. Turn it on, reconnect its cable, and print a Windows test page first.', "error")
            return
        self._set_status(f"Sending one test page to {printer}…", "info")
        def work():
            from printing.test_page import make_test_page
            from printing.windows_printer import print_windows
            path = None
            try:
                os.environ["SUMATRAPDF_PATH"] = str(CONFIG_DIR / "SumatraPDF.exe")
                with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as file:
                    file.write(make_test_page()); path = file.name
                ok, reason = print_windows(printer, path, {"id": "test-page", "color": False, "copies": 1})
                self.events.put(("status", ("Test page sent. Check the printer output." if ok else f"Test failed: {reason}", "success" if ok else "error")))
            except Exception:
                self.events.put(("status", ("Could not create or send the test page. Check the app log and printer connection.", "error")))
            finally:
                if path:
                    Path(path).unlink(missing_ok=True)
        threading.Thread(target=work, daemon=True).start()

    def start_runtime(self):
        import pystray
        from PIL import Image, ImageDraw
        self.runtime = True
        self.connect_button.configure(state="disabled")
        self._set_status(f"Connected to {self.settings.get('SHOP_NAME', 'your shop')}. Printing runs in the background.", "success")
        icon = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
        draw = ImageDraw.Draw(icon)
        draw.rounded_rectangle((2, 2, 62, 62), radius=14, fill=_PRIMARY)
        draw.rounded_rectangle((14, 24, 50, 50), radius=5, fill=_BRAND)
        draw.rectangle((22, 10, 42, 28), fill=_BRAND)
        def quit_app():
            self.events.put(("quit", None))
        self.tray = pystray.Icon("HIMMER", icon, "HIMMER", menu=pystray.Menu(
            pystray.MenuItem("Open HIMMER", lambda: self.events.put(("show", None)), default=True),
            pystray.MenuItem("Open dashboard", self.dashboard),
            pystray.MenuItem("Test speaker", self.test_speaker),
            pystray.MenuItem("Quit HIMMER", quit_app)))
        threading.Thread(target=self.tray.run, daemon=True).start()
        def worker():
            try:
                import agent
                agent.CASH_REQUEST_HANDLER = lambda job: self.events.put(("cash_request", job))
                agent.CONNECTION_STATUS_HANDLER = lambda state: self.events.put(("connection", state))
                agent.main(stop_event=self.stop_event)
            except Exception:
                self.events.put(("fatal", None))
        self.agent_thread = threading.Thread(target=worker, name="print-worker", daemon=True)
        self.agent_thread.start()

    def close(self):
        if self.runtime:
            self.root.withdraw()
        elif not self.connect_busy:
            self.root.destroy()

    def pump(self):
        try:
            while True:
                kind, value = self.events.get_nowait()
                if kind in ("printers", "scan_error"):
                    self.scan_busy = False
                    if kind == "printers":
                        selected = self.printer_list.curselection()
                        selected_name = self.printers[selected[0]]["name"] if selected and selected[0] < len(self.printers) else None
                        self.printers = value
                        self.printer_list.delete(0, tk.END)
                        for index, printer in enumerate(value):
                            self.printer_list.insert(tk.END, "  " + printer["name"] + (" — Offline" if printer.get("available") is False else " — Installed") + (" (Windows default)" if printer.get("isDefault") else ""))
                            if printer["name"] == selected_name:
                                self.printer_list.selection_set(index)
                        self.scan_status.set(f"{len(value)} printer{'s' if len(value) != 1 else ''} found · refreshes automatically" if value else "No printers found. Add your printer in Windows Settings.")
                    else:
                        self.scan_status.set(value)
                        self._log(value, "ERROR")
                    self.root.after(5_000, self.scan)
                elif kind == "connection":
                    connected = value.get("connected")
                    self.connection_status.set(
                        f"Connected to {self.settings.get('SHOP_NAME', 'your shop')}" if connected
                        else "Shop connection lost — check internet or reconnect.")
                    self._conn_lbl.configure(text_color=_BRAND if connected else _ERR_FG)
                    config = value.get("printerConfig") or {}
                    bw = config.get("bw_os_printer_name") or config.get("os_printer_name")
                    color = config.get("color_os_printer_name") or config.get("os_printer_name")
                    if connected:
                        readiness = "Ready" if value.get("printerOnline") else "Not ready — check printer power and saved assignments"
                        if config.get("mode") == "test":
                            readiness = "Test mode — switch to real mode in the vendor panel to print."
                        self.assignment_status.set(f"B&W: {bw or 'Not selected'}   ·   Colour: {color or 'Not selected'}   ·   {readiness}" if not value.get("discoveryError") else "Cannot read printers. Check the Windows Print Spooler service.")
                    else:
                        self.assignment_status.set("Printer readiness cannot be confirmed while disconnected.")
                elif kind == "connected":
                    self.settings = value
                    self.connect_busy = False
                    self.link.set("")
                    self._set_status(f"Connected to {value['SHOP_NAME']}. Ready! Choose your printers in the dashboard.", "success")
                elif kind == "error":
                    self.connect_busy = False
                    self.connect_button.configure(state="normal")
                    self._set_status(value, "error")
                elif kind == "status":
                    text, level = value if isinstance(value, tuple) else (value, "info")
                    self._set_status(text, level)
                elif kind == "show":
                    self.root.deiconify(); self.root.lift()
                elif kind == "cash_request":
                    self.show_cash_request(value)
                elif kind == "cash_result":
                    job_id, ok, message = value
                    window = self.cash_windows.pop(job_id, None)
                    if window and window.winfo_exists():
                        window.destroy()
                    if not ok:
                        messagebox.showerror("Cash payment", message)
                        self._log(f"Cash payment update failed: {message}", "ERROR")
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

    def show_cash_request(self, job):
        job_id = job.get("id")
        if not job_id or job_id in self.cash_windows:
            return
        popup = ctk.CTkToplevel(self.root)
        self.cash_windows[job_id] = popup
        popup.title("HIMMER — Cash payment")
        popup.attributes("-topmost", True)
        popup.resizable(False, False)
        width, height = 420, 360
        x = max(0, popup.winfo_screenwidth() - width - 24)
        y = max(0, popup.winfo_screenheight() - height - 72)
        popup.geometry(f"{width}x{height}+{x}+{y}")
        popup.configure(fg_color=_SURFACE)
        try:
            _ico = (Path(sys._MEIPASS) / "HIMMER.ico") if getattr(sys, "frozen", False) else (Path(__file__).parent / "HIMMER.ico")
            if _ico.exists():
                popup.iconbitmap(str(_ico))
        except Exception:
            pass

        frame = ctk.CTkFrame(popup, fg_color="transparent")
        frame.pack(fill="both", expand=True, padx=24, pady=20)

        name = job.get("display_name") or "Customer"
        pages = int(job.get("pages") or 0)
        copies = int(job.get("copies") or 1)
        kind = "Colour" if job.get("color") else "Black & white"
        amount = float(job.get("price_paise") or 0) / 100

        ctk.CTkLabel(frame, text="Cash payment", font=_f(18, "bold"),
                     text_color=_TEXT).pack(anchor="w")
        ctk.CTkLabel(frame, text=f"{name} is waiting at the counter",
                     font=_f(12), text_color=_MUTED).pack(anchor="w", pady=(3, 14))

        detail_box = ctk.CTkFrame(frame, fg_color="#f2f2f7", corner_radius=8,
                                   border_width=1, border_color=_BORDER)
        detail_box.pack(fill="x", pady=(0, 4))
        detail_inner = ctk.CTkFrame(detail_box, fg_color="transparent")
        detail_inner.pack(fill="x", padx=14, pady=12)
        ctk.CTkLabel(detail_inner, text=f"{pages} page{'s' if pages != 1 else ''} × {copies} cop{'ies' if copies != 1 else 'y'}",
                     font=_f(12), text_color=_TEXT, anchor="w").pack(anchor="w")
        ctk.CTkLabel(detail_inner, text=f"{kind}  ·  {job.get('paper') or 'A4'}",
                     font=_f(11), text_color=_MUTED, anchor="w").pack(anchor="w", pady=(2, 0))

        ctk.CTkLabel(frame, text=f"₹{amount:.2f}", font=_f(32, "bold"),
                     text_color="#065f46").pack(anchor="w", pady=(12, 16))

        actions = ctk.CTkFrame(frame, fg_color="transparent")
        actions.pack(fill="x", side="bottom")
        ctk.CTkButton(actions, text="Payment received",
                      command=lambda: self.decide_cash(job_id, "received"),
                      fg_color=_BRAND, hover_color=_BRAND_H, text_color=_PRIMARY,
                      corner_radius=8, height=42, font=_f(13, "bold"),
                      width=180).pack(side="left")
        ctk.CTkButton(actions, text="Not received",
                      command=lambda: self.decide_cash(job_id, "not_received"),
                      fg_color="#f2f2f7", hover_color=_BORDER,
                      text_color=_ERR_FG, border_width=1, border_color=_BORDER,
                      corner_radius=8, height=42, font=_f(12),
                      width=130).pack(side="right")

        popup.bell()
        popup.protocol("WM_DELETE_WINDOW", lambda: popup.withdraw())

    def decide_cash(self, job_id, decision):
        def work():
            try:
                response = requests.post(
                    f"{self.settings['PRINTBUDDY_API_BASE']}/api/agent/cash-jobs",
                    headers={"Authorization": f"Bearer {self.settings['AGENT_TOKEN']}"},
                    json={"jobId": job_id, "decision": decision}, timeout=15)
                response.raise_for_status()
                self.events.put(("cash_result", (job_id, True, "")))
            except Exception:
                self.events.put(("cash_result", (job_id, False, "Could not update the cash payment. Check the internet connection and try again.")))
        threading.Thread(target=work, daemon=True).start()

    def finish_quit(self):
        if self.agent_thread.is_alive():
            self.root.after(250, self.finish_quit)
            return
        if self.tray:
            self.tray.stop()
        self.root.destroy()


def main():
    if "--self-test" in sys.argv:
        path = Path(sys.argv[sys.argv.index("--self-test") + 1])
        import agent
        import pystray
        root = ctk.CTk(); root.withdraw()
        root.update(); root.destroy()
        from printing.test_page import make_test_page
        path.write_text(json.dumps({"ok": True, "printers": get_discovered_printers(), "test_pdf": make_test_page().startswith(b"%PDF")}), encoding="utf-8")
        return
    ctk.set_appearance_mode("light")
    root = ctk.CTk()
    app = HimmerWindow(root, background="--background" in sys.argv)
    root.mainloop()
    raise SystemExit(app.exit_code)


if __name__ == "__main__":
    main()
