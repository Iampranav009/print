"""Regression tests for V-21 (in-process re-pair), V-23 (capability refresh on printer change), V-24 (reconcile checks server state)."""
from __future__ import annotations

import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import agent
import job_queue


class ReconcileServerStateTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.cfg = Path(self._tmp.name) / "HIMMER"
        self.cfg.mkdir()
        agent._auth_revoked.clear()
        agent._close_queue()

    def tearDown(self):
        agent._close_queue()
        self._tmp.cleanup()

    def _env(self):
        return patch.multiple(
            agent,
            CONFIG_DIR=self.cfg,
            PENDING_STATUS_FILE=self.cfg / "pending-print-status.json",
            PENDING_CLEANUP_FILE=self.cfg / "pending-temp-cleanup.json",
            PRINTER_NAME="TestPrinter",
            AGENT_TOKEN="test-token",
            API_BASE="https://api.example.test",
        )

    def _run(self, get_side_effect):
        posted = []
        with self._env():
            q = agent._get_queue()
            q.enqueue_job({"id": "job-crash"}, now=100)
            q.mark_printing("job-crash", now=101)
            with patch.object(agent.requests, "get", side_effect=get_side_effect), \
                 patch.object(agent.requests, "post", side_effect=lambda u, **kw: posted.append(kw["json"]) or Mock(status_code=200)):
                agent.reconcile_startup_queue(flush=True, now=200)
            return posted, q.get_job("job-crash")["status"]

    @staticmethod
    def _server(status):
        resp = Mock(status_code=200)
        resp.json.return_value = {"id": "job-crash", "status": status}
        return lambda url, **kw: resp

    def test_vendor_retried_job_is_not_failed(self):
        posted, status = self._run(self._server("dispatched"))
        self.assertEqual(posted, [])
        self.assertEqual(status, job_queue.STATUS_DONE)

    def test_job_still_printing_on_server_is_failed(self):
        posted, _ = self._run(self._server("printing"))
        self.assertEqual(posted, [{"status": "print_failed", "reason": "Agent restarted before spool submission"}])

    def test_unreachable_server_falls_back_to_failing(self):
        def boom(url, **kw):
            raise agent.requests.ConnectionError("offline")
        posted, _ = self._run(boom)
        self.assertEqual(len(posted), 1)
        self.assertEqual(posted[0]["status"], "print_failed")


class CapabilityRefreshTests(unittest.TestCase):
    def test_printer_change_requests_capability_refresh(self):
        resp = Mock(status_code=200)
        resp.json.return_value = {"printerConfig": {"os_printer_name": "New printer"}}
        agent._caps_refresh_requested.clear()
        with patch.object(agent, "PRINTER_NAME", "Old printer"), \
             patch.object(agent, "get_discovered_printers", return_value=[]), \
             patch.object(agent.requests, "post", return_value=resp):
            agent.heartbeat()
            self.assertEqual(agent.PRINTER_NAME, "New printer")
        self.assertTrue(agent._caps_refresh_requested.is_set())
        agent._caps_refresh_requested.clear()

    def test_unchanged_printer_does_not_request_refresh(self):
        resp = Mock(status_code=200)
        resp.json.return_value = {"printerConfig": {"os_printer_name": "Same"}}
        agent._caps_refresh_requested.clear()
        with patch.object(agent, "PRINTER_NAME", "Same"), \
             patch.object(agent, "get_discovered_printers", return_value=[]), \
             patch.object(agent.requests, "post", return_value=resp):
            agent.heartbeat()
        self.assertFalse(agent._caps_refresh_requested.is_set())


class RepairRestartTests(unittest.TestCase):
    def test_restart_runtime_stops_old_worker_and_reports(self):
        try:
            import desktop
        except Exception:
            self.skipTest("desktop UI dependencies unavailable")
        old = threading.Thread(target=lambda: None)
        old.start()
        fake = Mock()
        fake.agent_thread = old
        fake.stop_event = threading.Event()
        done = threading.Event()
        fake.events.put.side_effect = lambda item: done.set() or setattr(fake, "last", item)
        desktop.HimmerWindow.restart_runtime(fake)
        self.assertTrue(done.wait(5))
        self.assertTrue(fake.stop_event.is_set())
        self.assertEqual(fake.last, ("runtime_restart", False))

    def test_new_worker_gets_the_current_stop_event(self):
        try:
            import desktop
        except Exception:
            self.skipTest("desktop UI dependencies unavailable")
        fake = Mock()
        fake.stop_event = threading.Event()
        seen = {}
        with patch.object(agent, "main", side_effect=lambda stop_event=None: seen.setdefault("ev", stop_event) or True):
            desktop.HimmerWindow._start_worker(fake)
            fake.agent_thread.join(5)
        self.assertIs(seen["ev"], fake.stop_event)


if __name__ == "__main__":
    unittest.main()
