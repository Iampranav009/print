"""Unit, reconciliation, migration, and crash-simulation tests for durable SQLite job queue."""
from __future__ import annotations

import json
import logging
import sqlite3
import sys
import tempfile
import threading
import time
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
import requests

import agent
import job_queue
from printing import cups_printer, windows_printer


class SimulatedCrash(BaseException):
    """Simulates sudden process termination (e.g. SIGKILL/power loss) bypassing except Exception."""


def _make_http_error(status_code: int, message: str = "error") -> requests.exceptions.HTTPError:
    resp = Mock()
    resp.status_code = status_code
    return requests.exceptions.HTTPError(message, response=resp)


def _make_download_response(content: bytes = b"%PDF-1.4\n%test\n"):
    resp = Mock()
    resp.status_code = 200
    resp.headers = {"Content-Length": str(len(content))}
    resp.iter_content.return_value = [content]
    resp.__enter__ = Mock(return_value=resp)
    resp.__exit__ = Mock(return_value=False)
    return resp


class JobQueueUnitTests(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self._tmpdir.name)
        self.db_path = self.tmp_path / "HIMMER" / "agent_queue.db"
        self.queue = job_queue.JobQueue(self.db_path)

    def tearDown(self):
        self.queue.close()
        self._tmpdir.cleanup()

    def test_wal_mode_synchronous_normal_and_schema(self):
        conn = sqlite3.connect(str(self.db_path))
        try:
            mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
            self.assertEqual(str(mode).lower(), "wal")
            cols = {row[1] for row in conn.execute("PRAGMA table_info(job_queue)").fetchall()}
            expected = {
                "job_id",
                "status",
                "payload_json",
                "local_pdf_path",
                "spooler_job_id",
                "failure_reason",
                "attempts",
                "last_error",
                "created_at",
                "updated_at",
            }
            self.assertEqual(cols, expected)
        finally:
            conn.close()

    def test_enqueue_job_is_idempotent_and_strips_signed_download_url(self):
        job = {
            "id": "job-1",
            "status": "dispatched",
            "copies": 2,
            "color": True,
            "downloadUrl": "https://storage.example.com/sign/doc.pdf?token=SECRET_URL_TOKEN",
            "download_url": "https://storage.example.com/sign/doc2.pdf?token=SECRET_2",
        }
        row1, inserted1 = self.queue.enqueue_job(job, now=1000)
        self.assertTrue(inserted1)
        self.assertEqual(row1["job_id"], "job-1")
        self.assertEqual(row1["status"], job_queue.STATUS_QUEUED)
        self.assertNotIn("SECRET_URL_TOKEN", row1["payload_json"])
        self.assertNotIn("SECRET_2", row1["payload_json"])
        stored_payload = json.loads(row1["payload_json"])
        self.assertNotIn("downloadUrl", stored_payload)
        self.assertNotIn("download_url", stored_payload)
        self.assertEqual(stored_payload["copies"], 2)

        # Second insert with same job_id is ignored even after status advances.
        self.queue.mark_printing("job-1", local_pdf_path="C:/tmp/doc.pdf", now=1001)
        row2, inserted2 = self.queue.enqueue_job(
            {**job, "copies": 99, "downloadUrl": "https://storage.example.com/new?token=NEW"},
            now=1002,
        )
        self.assertFalse(inserted2)
        self.assertEqual(row2["status"], job_queue.STATUS_PRINTING)
        self.assertEqual(json.loads(row2["payload_json"])["copies"], 2)

    def test_every_state_transition_and_fifo_pending_acks(self):
        self.queue.enqueue_job({"id": "job-a", "copies": 1}, now=100)
        self.queue.mark_downloading("job-a", local_pdf_path="/tmp/a.pdf", now=101)
        row = self.queue.get_job("job-a")
        self.assertEqual(row["status"], job_queue.STATUS_DOWNLOADING)
        self.assertEqual(row["local_pdf_path"], "/tmp/a.pdf")

        self.queue.mark_printing("job-a", local_pdf_path="/tmp/a.pdf", now=102)
        self.queue.set_spooler_job_id("job-a", "42", now=103)
        self.queue.clear_local_pdf_path("job-a", now=104)
        row = self.queue.get_job("job-a")
        self.assertEqual(row["status"], job_queue.STATUS_PRINTING)
        self.assertEqual(row["spooler_job_id"], "42")
        self.assertIsNone(row["local_pdf_path"])

        self.queue.mark_pending_ack("job-a", job_queue.STATUS_PRINTED_PENDING_ACK, now=105)
        self.queue.record_ack_attempt("job-a", "HTTP 503", now=106)
        row = self.queue.get_job("job-a")
        self.assertEqual(row["status"], job_queue.STATUS_PRINTED_PENDING_ACK)
        self.assertEqual(row["attempts"], 1)
        self.assertEqual(row["last_error"], "HTTP 503")

        # Second job fails; verify FIFO order in list_pending_acks
        self.queue.enqueue_job({"id": "job-b", "copies": 1}, now=107)
        self.queue.mark_pending_ack(
            "job-b",
            job_queue.STATUS_FAILED_PENDING_ACK,
            failure_reason="Out of paper",
            now=108,
        )
        pending = self.queue.list_pending_acks()
        self.assertEqual([r["job_id"] for r in pending], ["job-a", "job-b"])
        self.assertEqual(pending[1]["failure_reason"], "Out of paper")

        self.queue.mark_done("job-a", now=109)
        self.queue.mark_done("job-b", now=110)
        self.assertEqual(self.queue.list_pending_acks(), [])
        self.assertEqual(self.queue.get_job("job-a")["status"], job_queue.STATUS_DONE)

    def test_prune_done_removes_only_rows_older_than_24_hours(self):
        now = int(time.time())
        self.queue.enqueue_job({"id": "old-done"}, now=now - 90000)
        self.queue.mark_done("old-done", now=now - 86401)

        self.queue.enqueue_job({"id": "fresh-done"}, now=now - 100)
        self.queue.mark_done("fresh-done", now=now - 100)

        self.queue.enqueue_job({"id": "still-queued"}, now=now - 90000)

        pruned = self.queue.prune_done(max_age_seconds=86400, now=now)
        self.assertEqual(pruned, 1)
        self.assertIsNone(self.queue.get_job("old-done"))
        self.assertIsNotNone(self.queue.get_job("fresh-done"))
        self.assertIsNotNone(self.queue.get_job("still-queued"))

    def test_migrate_legacy_pending_status_json_and_delete_file(self):
        legacy = self.tmp_path / "pending-print-status.json"
        legacy.write_text(
            json.dumps({"job_id": "legacy-1", "status": "print_failed", "reason": "Paper jam"}),
            encoding="utf-8",
        )
        migrated = self.queue.migrate_legacy_status_file(legacy, now=500)
        self.assertTrue(migrated)
        self.assertFalse(legacy.exists())
        row = self.queue.get_job("legacy-1")
        self.assertIsNotNone(row)
        self.assertEqual(row["status"], job_queue.STATUS_FAILED_PENDING_ACK)
        self.assertEqual(row["failure_reason"], "Paper jam")

        # Corrupt legacy file is dropped cleanly without raising
        legacy.write_text("{corrupt json", encoding="utf-8")
        self.assertFalse(self.queue.migrate_legacy_status_file(legacy, now=501))
        self.assertFalse(legacy.exists())


class SpoolerStatusTests(unittest.TestCase):
    def test_cups_captures_spooler_job_id_before_polling_and_queries_status(self):
        class FakeIPPError(Exception):
            pass

        captured_ids = []
        conn = Mock()
        conn.printFile.return_value = 99
        conn.getJobAttributes.side_effect = RuntimeError("mid-poll crash")
        fake_cups = types.SimpleNamespace(IPPError=FakeIPPError, Connection=lambda: conn)
        with patch.dict(sys.modules, {"cups": fake_cups}):
            ok, reason = cups_printer.print_cups(
                "ShopPrinter",
                "doc.pdf",
                {"id": "job-cups-1"},
                on_spooled=lambda jid: captured_ids.append(jid),
            )
        self.assertFalse(ok)
        self.assertIn("mid-poll crash", reason)
        self.assertEqual(captured_ids, ["99"])

        # Query completed job
        conn_done = Mock()
        conn_done.getJobAttributes.return_value = {"job-state": 9}
        with patch.dict(sys.modules, {"cups": types.SimpleNamespace(IPPError=FakeIPPError, Connection=lambda: conn_done)}):
            self.assertEqual(cups_printer.query_cups_job_status("99", "ShopPrinter"), ("printed", None))

        # Query stopped/canceled job
        conn_fail = Mock()
        conn_fail.getJobAttributes.return_value = {"job-state": 7, "job-state-reasons": ["job-canceled-by-user"]}
        with patch.dict(sys.modules, {"cups": types.SimpleNamespace(IPPError=FakeIPPError, Connection=lambda: conn_fail)}):
            st, rsn = cups_printer.query_cups_job_status("99", "ShopPrinter")
            self.assertEqual(st, "failed")
            self.assertIn("job-canceled-by-user", rsn)

        # Query missing/purged job on healthy printer -> printed
        conn_purged = Mock()
        conn_purged.getJobAttributes.side_effect = FakeIPPError(1030, "client-error-not-found")
        conn_purged.getJobs.return_value = {}
        conn_purged.getPrinterAttributes.return_value = {"printer-state": 3, "printer-state-reasons": ["none"]}
        with patch.dict(sys.modules, {"cups": types.SimpleNamespace(IPPError=FakeIPPError, Connection=lambda: conn_purged)}):
            self.assertEqual(cups_printer.query_cups_job_status("99", "ShopPrinter"), ("printed", None))

    def test_windows_sumatra_leaves_spooler_id_none_and_queries_spooler_when_id_given(self):
        captured_ids = []
        with patch("printing.windows_printer.printer_availability", return_value=(True, "")), \
             patch("printing.windows_printer.get_sumatra_executable", return_value="C:/HIMMER/SumatraPDF.exe"), \
             patch("printing.windows_printer.subprocess.run", return_value=Mock(returncode=0)):
            ok, reason = windows_printer.print_windows(
                "ShopPrinter",
                "doc.pdf",
                {"id": "job-win-1"},
                on_spooled=lambda jid: captured_ids.append(jid),
            )
        self.assertTrue(ok)
        self.assertIsNone(reason)
        self.assertEqual(captured_ids, [None])

        # Query mocked Get-PrintJob output on Windows
        with patch.object(windows_printer.sys, "platform", "win32"), \
             patch.object(windows_printer.sys, "getwindowsversion", return_value=types.SimpleNamespace(major=10)), \
             patch("printing.windows_printer.subprocess.run", return_value=Mock(returncode=0, stdout='{"Id": 12, "JobStatus": "Printed"}')):
            self.assertEqual(windows_printer.query_windows_job_status("12", "ShopPrinter"), ("printed", None))

        with patch.object(windows_printer.sys, "platform", "win32"), \
             patch.object(windows_printer.sys, "getwindowsversion", return_value=types.SimpleNamespace(major=10)), \
             patch("printing.windows_printer.subprocess.run", return_value=Mock(returncode=0, stdout='{"Id": 12, "JobStatus": "Error, PaperOut"}')):
            st, rsn = windows_printer.query_windows_job_status("12", "ShopPrinter")
            self.assertEqual(st, "failed")
            self.assertIn("PaperOut", rsn)


class AgentQueueIntegrationTests(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self.cfg_dir = Path(self._tmpdir.name) / "HIMMER"
        self.cfg_dir.mkdir(parents=True, exist_ok=True)
        agent._auth_revoked.clear()
        agent._close_queue()

    def tearDown(self):
        agent._close_queue()
        agent._auth_revoked.clear()
        self._tmpdir.cleanup()

    def _patch_agent_env(self):
        return patch.multiple(
            agent,
            CONFIG_DIR=self.cfg_dir,
            PENDING_STATUS_FILE=self.cfg_dir / "pending-print-status.json",
            PENDING_CLEANUP_FILE=self.cfg_dir / "pending-temp-cleanup.json",
            PRINT_MODE="simulate",
            SIMULATE_PRINT_SECONDS=0,
            SIMULATE_FAIL="none",
            PRINTER_NAME="TestPrinter",
        )

    def test_poll_and_print_records_states_before_side_effects_unlinks_pdf_and_deduplicates(self):
        observed_states = []
        created_paths = []
        job = {
            "id": "job-e2e-1",
            "status": "dispatched",
            "copies": 1,
            "color": False,
            "pricePaise": 500,
            "downloadUrl": "https://storage.example.com/doc.pdf?token=SECRET_URL",
        }
        next_resp = Mock(status_code=200)
        next_resp.json.return_value = {"job": job}
        dl_resp = _make_download_response()

        def fake_get(url, **kwargs):
            if "/api/agent/jobs/next" in url:
                return next_resp
            observed_states.append(("before_download", agent._get_queue().get_job("job-e2e-1")["status"]))
            return dl_resp

        def fake_post(url, **kwargs):
            body = kwargs.get("json", {})
            st = body.get("status")
            row = agent._get_queue().get_job("job-e2e-1")
            observed_states.append((f"before_post_{st}", row["status"], row["local_pdf_path"]))
            resp = Mock(status_code=200)
            resp.json.return_value = {}
            return resp

        def fake_print(file_path, j, *, on_spooled=None):
            created_paths.append(file_path)
            row = agent._get_queue().get_job("job-e2e-1")
            observed_states.append(("during_print", row["status"], row["local_pdf_path"], Path(file_path).exists()))
            if on_spooled:
                on_spooled("101")
                row_after_spool = agent._get_queue().get_job("job-e2e-1")
                observed_states.append(("after_spool", row_after_spool["spooler_job_id"], row_after_spool["local_pdf_path"], Path(file_path).exists()))
            return True, None

        with self._patch_agent_env(), \
             patch.object(agent.requests, "get", side_effect=fake_get), \
             patch.object(agent.requests, "post", side_effect=fake_post), \
             patch.object(agent, "print_file", side_effect=fake_print) as mock_print, \
             patch.object(agent.audio, "announce_payment_received"), \
             patch.object(agent.audio, "announce_print_complete"):
            self.assertTrue(agent.poll_and_print())
            # Second poll returning the exact same job_id must NOT print twice.
            self.assertTrue(agent.poll_and_print())
            self.assertEqual(mock_print.call_count, 1)

            final_row = agent._get_queue().get_job("job-e2e-1")
            self.assertEqual(final_row["status"], job_queue.STATUS_DONE)
            self.assertNotIn("SECRET_URL", final_row["payload_json"])

        self.assertEqual(observed_states[0], ("before_download", job_queue.STATUS_DOWNLOADING))
        self.assertEqual(observed_states[1][0], "before_post_printing")
        self.assertEqual(observed_states[1][1], job_queue.STATUS_DOWNLOADING)
        self.assertIsNotNone(observed_states[1][2])
        self.assertEqual(observed_states[2], ("during_print", job_queue.STATUS_PRINTING, created_paths[0], True))
        self.assertEqual(observed_states[3], ("after_spool", "101", None, False))
        self.assertEqual(observed_states[4], ("before_post_printed", job_queue.STATUS_PRINTED_PENDING_ACK, None))
        self.assertFalse(Path(created_paths[0]).exists())

    def test_fifo_ack_flush_ordering_permanent_drop_and_transient_keep(self):
        with self._patch_agent_env():
            q = agent._get_queue()
            q.enqueue_job({"id": "job-1"}, now=100)
            q.mark_pending_ack("job-1", job_queue.STATUS_PRINTED_PENDING_ACK, now=100)
            q.enqueue_job({"id": "job-2"}, now=101)
            q.mark_pending_ack("job-2", job_queue.STATUS_FAILED_PENDING_ACK, failure_reason="Jam", now=101)
            q.enqueue_job({"id": "job-3"}, now=102)
            q.mark_pending_ack("job-3", job_queue.STATUS_PRINTED_PENDING_ACK, now=102)

            posted = []

            def post_side_effect(url, **kwargs):
                posted.append((url.split("/")[-2], kwargs["json"]))
                if "job-1" in url:
                    return Mock(status_code=200)
                if "job-2" in url:
                    r = Mock(status_code=409)
                    r.raise_for_status.side_effect = _make_http_error(409, "Conflict")
                    return r
                r = Mock(status_code=503)
                r.raise_for_status.side_effect = _make_http_error(503, "Unavailable")
                return r

            with patch.object(agent.requests, "post", side_effect=post_side_effect), \
                 patch.object(agent.requests, "get") as mock_get:
                # job-1 (200->done), job-2 (409->dropped/done), job-3 (503->kept, returns False, blocks jobs/next)
                self.assertFalse(agent.poll_and_print())
                mock_get.assert_not_called()

            self.assertEqual([p[0] for p in posted], ["job-1", "job-2", "job-3"])
            self.assertEqual(posted[1][1], {"status": "print_failed", "reason": "Jam"})
            self.assertEqual(q.get_job("job-1")["status"], job_queue.STATUS_DONE)
            self.assertEqual(q.get_job("job-2")["status"], job_queue.STATUS_DONE)
            self.assertEqual(q.get_job("job-3")["status"], job_queue.STATUS_PRINTED_PENDING_ACK)
            self.assertEqual(q.get_job("job-3")["attempts"], 1)

            # Now job-3 succeeds and unblocks jobs/next
            next_empty = Mock(status_code=200)
            next_empty.json.return_value = {"job": None}
            with patch.object(agent.requests, "post", return_value=Mock(status_code=200)) as post_ok, \
                 patch.object(agent.requests, "get", return_value=next_empty) as get_ok:
                self.assertTrue(agent.poll_and_print())
                post_ok.assert_called_once()
                get_ok.assert_called_once()
            self.assertEqual(q.get_job("job-3")["status"], job_queue.STATUS_DONE)

    def test_startup_reconciliation_for_every_state_and_24h_prune(self):
        with self._patch_agent_env():
            q = agent._get_queue()
            now = int(time.time())

            # Legacy pending-print-status.json
            legacy_file = self.cfg_dir / "pending-print-status.json"
            legacy_file.write_text(json.dumps({"job_id": "job-legacy", "status": "printed", "reason": None}), encoding="utf-8")

            # 1. downloading -> unlink partial PDF, failed_pending_ack
            dl_pdf = self.cfg_dir / "partial-dl.pdf"
            dl_pdf.write_bytes(b"%PDF-partial")
            q.enqueue_job({"id": "job-dl"}, now=now - 50)
            q.mark_downloading("job-dl", local_pdf_path=str(dl_pdf), now=now - 49)

            # 2. printing WITH spooler_job_id -> query spooler (1 printed, 1 failed)
            q.enqueue_job({"id": "job-sp-ok", "osPrinterName": "CupsPrinter"}, now=now - 48)
            q.mark_printing("job-sp-ok", spooler_job_id="501", now=now - 47)
            q.enqueue_job({"id": "job-sp-fail", "osPrinterName": "CupsPrinter"}, now=now - 46)
            q.mark_printing("job-sp-fail", spooler_job_id="502", now=now - 45)

            # 3. printing WITHOUT spooler_job_id -> unlink PDF, NEVER reprint, failed_pending_ack
            nosp_pdf = self.cfg_dir / "nospool.pdf"
            nosp_pdf.write_bytes(b"%PDF-1.4")
            q.enqueue_job({"id": "job-no-sp"}, now=now - 44)
            q.mark_printing("job-no-sp", local_pdf_path=str(nosp_pdf), now=now - 43)

            # 4. queued -> stays queued (will re-fetch via jobs/next)
            q.enqueue_job({"id": "job-queued", "downloadUrl": "https://expired.example/x?t=1"}, now=now - 42)

            # 5. *_pending_ack with leftover PDF -> unlink PDF & flush
            ack_pdf = self.cfg_dir / "leftover-ack.pdf"
            ack_pdf.write_bytes(b"%PDF-1.4")
            q.enqueue_job({"id": "job-ack"}, now=now - 41)
            q.mark_pending_ack("job-ack", job_queue.STATUS_PRINTED_PENDING_ACK, now=now - 40)
            q.set_local_pdf_path("job-ack", str(ack_pdf), now=now - 40)

            # 6. done rows: old (>24h) pruned, recent kept
            q.enqueue_job({"id": "job-done-old"}, now=now - 90000)
            q.mark_done("job-done-old", now=now - 86401)
            q.enqueue_job({"id": "job-done-fresh"}, now=now - 100)
            q.mark_done("job-done-fresh", now=now - 100)

            posted = []

            def fake_spooler_query(spooler_id, printer_name=None):
                if spooler_id == "501":
                    return "printed", None
                return "failed", "CUPS job stopped (media-jam)"

            def fake_post(url, **kwargs):
                posted.append((url.split("/")[-2], kwargs["json"]))
                return Mock(status_code=200)

            with patch.object(agent, "query_spooler_job_status", side_effect=fake_spooler_query), \
                 patch.object(agent, "print_file") as mock_print, \
                 patch.object(agent.requests, "post", side_effect=fake_post):
                self.assertTrue(agent.reconcile_startup_queue(flush=True, now=now))
                mock_print.assert_not_called()

            self.assertFalse(legacy_file.exists())
            self.assertFalse(dl_pdf.exists())
            self.assertFalse(nosp_pdf.exists())
            self.assertFalse(ack_pdf.exists())
            self.assertIsNone(q.get_job("job-done-old"))
            self.assertIsNotNone(q.get_job("job-done-fresh"))
            self.assertEqual(q.get_job("job-queued")["status"], job_queue.STATUS_QUEUED)

            posted_map = dict(posted)
            self.assertEqual(posted_map["job-legacy"], {"status": "printed"})
            self.assertEqual(posted_map["job-dl"], {"status": "print_failed", "reason": "Agent restarted during download"})
            self.assertEqual(posted_map["job-sp-ok"], {"status": "printed"})
            self.assertEqual(posted_map["job-sp-fail"], {"status": "print_failed", "reason": "CUPS job stopped (media-jam)"})
            self.assertEqual(posted_map["job-no-sp"], {"status": "print_failed", "reason": "Agent restarted before spool submission"})
            self.assertEqual(posted_map["job-ack"], {"status": "printed"})

    def test_crash_simulations_between_steps_recover_safely_on_restart(self):
        # Crash 1: Kill during download_file after temp file creation
        with self._patch_agent_env():
            job_dl = {"id": "crash-dl", "status": "dispatched", "downloadUrl": "https://storage.example.com/a.pdf?t=1"}
            next_resp = Mock(status_code=200)
            next_resp.json.return_value = {"job": job_dl}

            class CrashStream:
                status_code = 200
                headers = {}
                def raise_for_status(self): pass
                def __enter__(self): return self
                def __exit__(self, *a): return False
                def iter_content(self, chunk_size=65536):
                    yield b"%PDF-partial"
                    raise SimulatedCrash("SIGKILL during download")

            with patch.object(agent.requests, "get", side_effect=[next_resp, CrashStream()]), \
                 patch.object(agent.audio, "announce_payment_received"):
                with self.assertRaises(SimulatedCrash):
                    agent.poll_and_print()

            row = agent._get_queue().get_job("crash-dl")
            self.assertEqual(row["status"], job_queue.STATUS_DOWNLOADING)
            partial_path = Path(row["local_pdf_path"])
            self.assertTrue(partial_path.exists())

            # Simulate restart
            agent._close_queue()
            posted = []
            with patch.object(agent.requests, "post", side_effect=lambda u, **kw: posted.append(kw["json"]) or Mock(status_code=200)):
                self.assertTrue(agent.reconcile_startup_queue())
            self.assertFalse(partial_path.exists())
            self.assertEqual(posted, [{"status": "print_failed", "reason": "Agent restarted during download"}])

        # Crash 2: Kill inside print_file BEFORE spool submission (no spooler_job_id) -> never double-print!
        with self._patch_agent_env():
            job_pre = {"id": "crash-prespool", "status": "dispatched", "downloadUrl": "https://storage.example.com/b.pdf?t=2"}
            next_resp = Mock(status_code=200)
            next_resp.json.return_value = {"job": job_pre}

            def crash_before_spool(file_path, j, *, on_spooled=None):
                raise SimulatedCrash("SIGKILL before SumatraPDF")

            with patch.object(agent.requests, "get", side_effect=[next_resp, _make_download_response()]), \
                 patch.object(agent.requests, "post", return_value=Mock(status_code=200)), \
                 patch.object(agent, "print_file", side_effect=crash_before_spool), \
                 patch.object(agent.audio, "announce_payment_received"):
                with self.assertRaises(SimulatedCrash):
                    agent.poll_and_print()

            row = agent._get_queue().get_job("crash-prespool")
            self.assertEqual(row["status"], job_queue.STATUS_PRINTING)
            self.assertIsNone(row["spooler_job_id"])
            leftover_pdf = Path(row["local_pdf_path"])
            self.assertTrue(leftover_pdf.exists())

            agent._close_queue()
            posted = []
            with patch.object(agent, "print_file") as mock_reprint, \
                 patch.object(agent.requests, "get", side_effect=RuntimeError("offline")), \
                 patch.object(agent.requests, "post", side_effect=lambda u, **kw: posted.append(kw["json"]) or Mock(status_code=200)):
                self.assertTrue(agent.reconcile_startup_queue())
                mock_reprint.assert_not_called()
            self.assertFalse(leftover_pdf.exists())
            self.assertEqual(posted, [{"status": "print_failed", "reason": "Agent restarted before spool submission"}])

        # Crash 3: Kill inside CUPS polling AFTER spooler_job_id recorded -> restart queries CUPS & acks printed
        with self._patch_agent_env(), patch.object(agent, "PRINT_MODE", "virtual"):
            job_cups = {"id": "crash-cups", "status": "dispatched", "downloadUrl": "https://storage.example.com/c.pdf?t=3"}
            next_resp = Mock(status_code=200)
            next_resp.json.return_value = {"job": job_cups}

            class FakeIPPError(Exception):
                pass

            conn_crash = Mock()
            conn_crash.printFile.return_value = 77
            conn_crash.getJobAttributes.side_effect = SimulatedCrash("SIGKILL mid-CUPS poll")
            fake_cups_crash = types.SimpleNamespace(IPPError=FakeIPPError, Connection=lambda: conn_crash)

            with patch.dict(sys.modules, {"cups": fake_cups_crash}), \
                 patch.object(agent.requests, "get", side_effect=[next_resp, _make_download_response()]), \
                 patch.object(agent.requests, "post", return_value=Mock(status_code=200)), \
                 patch.object(agent.audio, "announce_payment_received"):
                with self.assertRaises(SimulatedCrash):
                    agent.poll_and_print()

            row = agent._get_queue().get_job("crash-cups")
            self.assertEqual(row["status"], job_queue.STATUS_PRINTING)
            self.assertEqual(row["spooler_job_id"], "77")
            self.assertIsNone(row["local_pdf_path"])

            agent._close_queue()
            conn_ok = Mock()
            conn_ok.getJobAttributes.return_value = {"job-state": 9}
            fake_cups_ok = types.SimpleNamespace(IPPError=FakeIPPError, Connection=lambda: conn_ok)
            posted = []
            with patch.dict(sys.modules, {"cups": fake_cups_ok}), \
                 patch.object(agent.requests, "post", side_effect=lambda u, **kw: posted.append(kw["json"]) or Mock(status_code=200)):
                self.assertTrue(agent.reconcile_startup_queue())
            self.assertEqual(posted, [{"status": "printed"}])

        # Crash 4: Kill while still queued -> restart re-fetches fresh signed URL via jobs/next and prints
        with self._patch_agent_env():
            q = agent._get_queue()
            q.enqueue_job({"id": "crash-queued", "status": "dispatched", "copies": 1})
            self.assertTrue(agent.reconcile_startup_queue(flush=False))
            self.assertEqual(q.get_job("crash-queued")["status"], job_queue.STATUS_QUEUED)

            fresh_job = {
                "id": "crash-queued",
                "status": "dispatched",
                "copies": 1,
                "downloadUrl": "https://storage.example.com/fresh.pdf?token=FRESH_URL",
            }
            next_resp = Mock(status_code=200)
            next_resp.json.return_value = {"job": fresh_job}
            requested_urls = []

            def fake_get(url, **kwargs):
                requested_urls.append(url)
                if "/api/agent/jobs/next" in url:
                    return next_resp
                return _make_download_response()

            with patch.object(agent.requests, "get", side_effect=fake_get), \
                 patch.object(agent.requests, "post", return_value=Mock(status_code=200)), \
                 patch.object(agent.audio, "announce_payment_received"), \
                 patch.object(agent.audio, "announce_print_complete"):
                self.assertTrue(agent.poll_and_print())

            self.assertIn("https://storage.example.com/fresh.pdf?token=FRESH_URL", requested_urls)
            self.assertEqual(q.get_job("crash-queued")["status"], job_queue.STATUS_DONE)

    def test_main_runs_startup_reconciliation_after_lock_before_polling(self):
        call_order = []
        stop = threading.Event()

        def fake_reconcile():
            call_order.append("reconcile")
            self.assertTrue((self.cfg_dir / "agent.lock").exists())
            return True

        def fake_poll():
            call_order.append("poll")
            stop.set()
            return True

        fake_cfg = {
            "API_BASE": "https://www.himmer.in",
            "SHOP_ID": "shop-12345678",
            "AGENT_TOKEN": "tok",
            "PRINTER_NAME": "TestPrinter",
            "POLL_INTERVAL": 1,
            "HEARTBEAT_INTERVAL": 60,
            "PRINT_MODE": "simulate",
            "SIMULATE_PRINT_SECONDS": 0,
            "SIMULATE_FAIL": "none",
            "CAPABILITY_REFRESH_MINUTES": 30,
            "AGENT_SOUND_ENABLED": False,
            "CONFIG_DIR": self.cfg_dir,
        }

        root_logger = logging.getLogger()
        before_handlers = set(root_logger.handlers)
        try:
            with patch.object(agent._config_mod, "load_config", return_value=fake_cfg), \
                 patch.object(agent.local_settings, "set_keep_awake"), \
                 patch.object(agent, "cleanup_deferred_temp_files", side_effect=lambda: call_order.append("cleanup")), \
                 patch.object(agent, "reconcile_startup_queue", side_effect=fake_reconcile), \
                 patch.object(agent, "heartbeat", return_value={}), \
                 patch.object(agent, "detect_capabilities", return_value=({}, None)), \
                 patch.object(agent, "post_capabilities"), \
                 patch.object(agent, "poll_cash_requests"), \
                 patch.object(agent, "poll_and_print", side_effect=fake_poll), \
                 patch.object(agent.audio, "init"), \
                 patch.object(agent.audio, "shutdown"):
                self.assertTrue(agent.main(stop_event=stop))
        finally:
            agent._close_queue()
            for h in list(root_logger.handlers):
                if h not in before_handlers:
                    root_logger.removeHandler(h)
                    h.close()

        self.assertEqual(call_order, ["cleanup", "reconcile", "poll"])


if __name__ == "__main__":
    unittest.main()
