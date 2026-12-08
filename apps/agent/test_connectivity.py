import json
import types
import unittest
from unittest.mock import Mock, patch

import agent
from printing import discovery
from printing.windows_printer import print_windows


class ConnectivityTests(unittest.TestCase):
    def setUp(self):
        # The presence smoothing has its own tests below; the others check raw reporting.
        agent._reset_presence_state()
        for name, value in (("DISCOVERY_CACHE_SECONDS", 0), ("DISCOVERY_STALE_OK_SECONDS", 0), ("OFFLINE_GRACE_SECONDS", 0), ("DISCONNECT_AFTER_FAILURES", 1)):
            patcher = patch.object(agent, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def _beat(self, discovered, now):
        response = Mock(status_code=200)
        response.json.return_value = {"printerConfig": {"os_printer_name": "Shop printer"}}
        with patch.object(agent, "PRINTER_NAME", "Shop printer"),              patch.object(agent, "get_discovered_printers", return_value=discovered),              patch.object(agent.time, "monotonic", return_value=now),              patch.object(agent.requests, "post", return_value=response) as post:
            agent.heartbeat()
            return post.call_args.kwargs["json"]["printerStatus"]

    def test_brief_offline_blip_is_not_reported_but_a_lasting_one_is(self):
        blip = [{"name": "Shop printer", "available": False, "status": "offline"}]
        ready = [{"name": "Shop printer", "available": True, "status": "ready"}]
        with patch.object(agent, "OFFLINE_GRACE_SECONDS", 20):
            self.assertEqual(self._beat(ready, 100), "online")
            self.assertEqual(self._beat(blip, 105), "online")   # first bad reading
            self.assertEqual(self._beat(blip, 115), "online")   # still inside the grace window
            self.assertEqual(self._beat(ready, 118), "online")  # recovered: timer resets
            self.assertEqual(self._beat(blip, 120), "online")
            self.assertEqual(self._beat(blip, 141), "offline")  # unavailable for over 20s

    def test_heartbeat_reports_agent_version_and_build(self):
        response = Mock(status_code=200)
        response.json.return_value = {"printerConfig": {"os_printer_name": "Shop printer"}}
        with patch.object(agent, "get_discovered_printers", return_value=[]), patch.object(agent.requests, "post", return_value=response) as post:
            agent.heartbeat()
        sent = post.call_args.kwargs["json"]
        self.assertEqual(sent["agentVersion"], agent.AGENT_VERSION)
        self.assertIn(sent["agentVariant"], ("windows", "win7", "linux"))

    def test_single_failed_heartbeat_does_not_show_disconnected(self):
        callback = Mock()
        with patch.object(agent, "DISCONNECT_AFTER_FAILURES", 3),              patch.object(agent, "get_discovered_printers", return_value=[]),              patch.object(agent.requests, "post", side_effect=RuntimeError("Offline")),              patch.object(agent, "CONNECTION_STATUS_HANDLER", callback):
            agent.heartbeat()
            agent.heartbeat()
            callback.assert_not_called()
            agent.heartbeat()
            callback.assert_called_once_with({"connected": False})

    def test_scan_failure_reuses_last_good_scan_then_gives_up(self):
        ready = [{"name": "Shop printer", "available": True, "status": "ready"}]
        with patch.object(agent, "DISCOVERY_STALE_OK_SECONDS", 60):
            with patch.object(agent, "get_discovered_printers", return_value=ready), patch.object(agent.time, "monotonic", return_value=100):
                self.assertEqual(agent._discover_printers_cached(), ready)
            with patch.object(agent, "get_discovered_printers", side_effect=RuntimeError("busy")), patch.object(agent.time, "monotonic", return_value=130):
                self.assertEqual(agent._discover_printers_cached(), ready)
            with patch.object(agent, "get_discovered_printers", side_effect=RuntimeError("busy")), patch.object(agent.time, "monotonic", return_value=170):
                with self.assertRaises(RuntimeError):
                    agent._discover_printers_cached()

    def test_printing_state_bit_is_not_treated_as_offline(self):
        row = {"Name": "Shop printer", "PrinterStatus": 4, "PrinterState": 0x400, "WorkOffline": False}
        self.assertEqual(discovery._classify_win_cim_printer(row), ("ready", True))
        self.assertEqual(discovery._classify_win7_status_bits(0x400), ("ready", True))
        self.assertEqual(discovery._classify_win7_status_bits(0x1000), ("offline", False))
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
