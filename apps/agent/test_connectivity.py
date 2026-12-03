import json
import types
import unittest
from unittest.mock import Mock, patch

import agent
from printing import discovery
from printing.windows_printer import print_windows


class ConnectivityTests(unittest.TestCase):
    def test_offline_printer_is_rejected_before_sumatra_runs(self):
        with patch("printing.windows_printer.printer_availability", return_value=(False, "Printer is offline")), patch("printing.windows_printer.subprocess.run") as run:
            self.assertEqual(print_windows("Canon", "test.pdf", {}), (False, "Printer is offline"))
            run.assert_not_called()

    def test_window_shows_saved_routes_and_connection_loss(self):
        import customtkinter as ctk
        import desktop
        ctk.set_appearance_mode("light")
        root = ctk.CTk()
        root.withdraw()
        try:
            with patch.object(desktop, "load_settings", return_value={}):
                window = desktop.HimmerWindow(root)
            window.settings = {"SHOP_NAME": "Test shop"}
            window.events.put(("connection", {"connected": True, "printerOnline": True, "printerConfig": {"bw_os_printer_name": "Laser printer", "color_os_printer_name": "Color printer", "mode": "real"}}))
            window.pump()
            self.assertIn("Test shop", window.connection_status.get())
            self.assertIn("B&W: Laser printer", window.assignment_status.get())
            self.assertIn("Colour: Color printer", window.assignment_status.get())
            window.events.put(("connection", {"connected": False}))
            window.pump()
            self.assertIn("connection lost", window.connection_status.get())
            self.assertIn("cannot be confirmed", window.assignment_status.get())

            # Cash popup: failure preserves window & re-enables buttons; dismiss allows re-show; success destroys
            window.show_cash_request({"id": "cash-1", "pages": 2, "copies": 1, "price_paise": 500})
            self.assertIn("cash-1", window.cash_windows)
            btn_yes, btn_no = window.cash_buttons["cash-1"]
            btn_yes.configure(state="disabled")
            btn_no.configure(state="disabled")
            with patch("desktop.messagebox.showerror"):
                window.events.put(("cash_result", ("cash-1", False, "Network down")))
                window.pump()
            self.assertIn("cash-1", window.cash_windows)
            self.assertEqual(btn_yes.cget("state"), "normal")
            self.assertEqual(btn_no.cget("state"), "normal")

            with patch.object(agent, "_seen_cash_requests", {"cash-1"}):
                window.dismiss_cash_request("cash-1")
                self.assertNotIn("cash-1", window.cash_windows)
                self.assertNotIn("cash-1", agent._seen_cash_requests)

            window.show_cash_request({"id": "cash-2", "pages": 1, "copies": 1, "price_paise": 200})
            window.events.put(("cash_result", ("cash-2", True, "")))
            window.pump()
            self.assertNotIn("cash-2", window.cash_windows)
        finally:
            root.destroy()

    def test_discovery_failure_still_reports_computer_connection(self):
        response = Mock()
        response.json.return_value = {"printerConfig": {"os_printer_name": "Shop printer"}, "printerOnline": False}
        callback = Mock()
        with patch.object(agent, "get_discovered_printers", side_effect=RuntimeError("Spooler stopped")), patch.object(agent.requests, "post", return_value=response) as post, patch.object(agent, "CONNECTION_STATUS_HANDLER", callback), patch.object(agent, "PRINTER_NAME", ""):
            agent.heartbeat()
            self.assertTrue(post.call_args.kwargs["json"]["discoveryError"])
            self.assertNotIn("discoveredPrinters", post.call_args.kwargs["json"])
            self.assertTrue(callback.call_args.args[0]["connected"])
            self.assertTrue(callback.call_args.args[0]["discoveryError"])
            self.assertEqual(agent.PRINTER_NAME, "Shop printer")

    def test_network_failure_marks_desktop_disconnected(self):
        callback = Mock()
        with patch.object(agent, "get_discovered_printers", return_value=[]), patch.object(agent.requests, "post", side_effect=RuntimeError("Offline")), patch.object(agent, "CONNECTION_STATUS_HANDLER", callback):
            self.assertEqual(agent.heartbeat(), {})
            callback.assert_called_once_with({"connected": False})

    def test_windows_discovery_preserves_offline_and_default(self):
        rows = [
            {"Name": "Ready printer", "Default": True, "PrinterStatus": 3, "WorkOffline": False},
            {"Name": "Unplugged", "PrinterStatus": 7, "WorkOffline": True},
            {"Name": "Jammed", "PrinterStatus": 3, "DetectedErrorState": 8, "WorkOffline": False},
            {"Name": "Empty", "PrinterStatus": 3, "DetectedErrorState": 4, "WorkOffline": False},
        ]
        with patch.object(discovery.sys, "platform", "win32"), patch.object(discovery.sys, "getwindowsversion", return_value=types.SimpleNamespace(major=10)), patch.object(discovery.subprocess, "run", return_value=Mock(returncode=0, stdout=json.dumps(rows))):
            printers = discovery.get_discovered_printers()
            self.assertTrue(printers[0]["available"])
            self.assertTrue(printers[0]["isDefault"])
            self.assertFalse(printers[1]["available"])
            self.assertEqual(printers[1]["status"], "offline")
            self.assertFalse(printers[2]["available"])
            self.assertEqual(printers[2]["status"], "paper_jam")
            self.assertFalse(printers[3]["available"])
            self.assertEqual(printers[3]["status"], "out_of_paper")

    def test_heartbeat_reports_paper_jam_and_out_of_paper_statuses(self):
        response = Mock()
        response.status_code = 200
        response.json.return_value = {"printerConfig": {"os_printer_name": "Shop printer"}}
        for reported_status in ("paper_jam", "out_of_paper", "offline"):
            discovered = [{"name": "Shop printer", "available": False, "status": reported_status}]
            with patch.object(agent, "PRINTER_NAME", "Shop printer"), \
                 patch.object(agent, "get_discovered_printers", return_value=discovered), \
                 patch.object(agent.requests, "post", return_value=response) as post:
                agent.heartbeat()
                self.assertEqual(post.call_args.kwargs["json"]["printerStatus"], reported_status)


if __name__ == "__main__":
    unittest.main()
