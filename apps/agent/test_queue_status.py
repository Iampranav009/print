"""Paid-job handoff, status retries, download safety, and config precedence tests."""
from __future__ import annotations

import json
import logging
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
import requests

import agent
import config
import job_queue


def _make_http_error(status_code: int, message: str = "error") -> requests.exceptions.HTTPError:
    resp = Mock()
    resp.status_code = status_code
    return requests.exceptions.HTTPError(message, response=resp)


class QueueStatusTests(unittest.TestCase):
    def tearDown(self):
        agent._close_queue()

    def test_completed_status_is_retried_after_network_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            failed = Mock()
            failed.status_code = 503
            failed.raise_for_status.side_effect = RuntimeError("offline")
            accepted = Mock()
            accepted.status_code = 200
            try:
                with patch.object(agent, "CONFIG_DIR", Path(directory)), \
                     patch.object(agent, "PENDING_STATUS_FILE", Path(directory) / "pending.json"), \
                     patch.object(agent.requests, "post", side_effect=[failed, accepted]) as post:
                    self.assertFalse(agent.update_status("job-a", "printed"))
                    self.assertEqual(agent._get_queue().get_job("job-a")["status"], job_queue.STATUS_PRINTED_PENDING_ACK)
                    self.assertTrue(agent.flush_pending_status())
                    self.assertEqual(agent._get_queue().get_job("job-a")["status"], job_queue.STATUS_DONE)
                    self.assertEqual(agent._get_queue().list_pending_acks(), [])
                    self.assertEqual(post.call_count, 2)
            finally:
                agent._close_queue()

    def test_permanent_4xx_drops_pending_status_and_unblocks_queue(self):
        for code in (400, 404, 409, 422):
            with tempfile.TemporaryDirectory() as directory:
                pending = Path(directory) / "pending.json"
                pending.write_text(json.dumps({"job_id": "job-perm", "status": "printed", "reason": None}), encoding="utf-8")
                rejected = Mock()
                rejected.status_code = code
                rejected.raise_for_status.side_effect = _make_http_error(code, f"HTTP {code}")
                try:
                    with patch.object(agent, "CONFIG_DIR", Path(directory)), \
                         patch.object(agent, "PENDING_STATUS_FILE", pending), \
                         patch.object(agent.requests, "post", return_value=rejected):
                        self.assertTrue(agent.flush_pending_status(), msg=f"HTTP {code} should unblock queue")
                        self.assertFalse(pending.exists(), msg=f"HTTP {code} should migrate/drop legacy pending file")
                        self.assertEqual(agent._get_queue().list_pending_acks(), [], msg=f"HTTP {code} should drop pending ack")
                finally:
                    agent._close_queue()

    def test_429_and_5xx_keep_pending_status_for_retry(self):
        for code in (429, 500, 502, 503):
            with tempfile.TemporaryDirectory() as directory:
                pending = Path(directory) / "pending.json"
                pending.write_text(json.dumps({"job_id": "job-retry", "status": "printed", "reason": None}), encoding="utf-8")
                transient = Mock()
                transient.status_code = code
                transient.raise_for_status.side_effect = _make_http_error(code, f"HTTP {code}")
                try:
                    with patch.object(agent, "CONFIG_DIR", Path(directory)), \
                         patch.object(agent, "PENDING_STATUS_FILE", pending), \
                         patch.object(agent.requests, "post", return_value=transient):
                        self.assertFalse(agent.flush_pending_status(), msg=f"HTTP {code} should retry")
                        self.assertFalse(pending.exists())
                        row = agent._get_queue().get_job("job-retry")
                        self.assertIsNotNone(row, msg=f"HTTP {code} must preserve pending ack in SQLite")
                        self.assertEqual(row["status"], job_queue.STATUS_PRINTED_PENDING_ACK)
                finally:
                    agent._close_queue()

    def test_409_on_printing_transition_still_blocks_printing(self):
        rejected = Mock()
        rejected.status_code = 409
        rejected.raise_for_status.side_effect = _make_http_error(409, "Conflict")
        with patch.object(agent.requests, "post", return_value=rejected):
            self.assertFalse(agent.update_status("job-printing", "printing"))

    def test_401_marks_auth_revoked_and_preserves_pending_file(self):
        with tempfile.TemporaryDirectory() as directory:
            pending = Path(directory) / "pending.json"
            callback = Mock()
            unauth = Mock()
            unauth.status_code = 401
            agent._auth_revoked.clear()
            try:
                with patch.object(agent, "CONFIG_DIR", Path(directory)), \
                     patch.object(agent, "PENDING_STATUS_FILE", pending), \
                     patch.object(agent, "CONNECTION_STATUS_HANDLER", callback), \
                     patch.object(agent.requests, "post", return_value=unauth):
                    self.assertFalse(agent.update_status("job-401", "printed"))
                    self.assertEqual(agent._get_queue().get_job("job-401")["status"], job_queue.STATUS_PRINTED_PENDING_ACK)
                    self.assertTrue(agent._auth_revoked.is_set())
                    callback.assert_called_with({"connected": False, "authRevoked": True})
            finally:
                agent._close_queue()
                agent._auth_revoked.clear()

    def test_agent_does_not_fetch_another_job_until_completion_is_accepted(self):
        with patch.object(agent, "flush_pending_status", return_value=False), \
             patch.object(agent.requests, "get") as get:
            agent.poll_and_print()
            get.assert_not_called()

    def test_download_scrubs_signed_url_query_and_enforces_https_redirects_and_size_cap(self):
        signed_url = "https://storage.example.com/object/sign/docs/job.pdf?token=SECRET_TOKEN_XYZ"
        # 1. Non-loopback http is rejected
        with self.assertLogs(agent.log, level="ERROR") as logs:
            self.assertIsNone(agent.download_file("http://evil.example.com/doc.pdf?token=SECRET_TOKEN_XYZ"))
            joined = "\n".join(logs.output)
            self.assertNotIn("SECRET_TOKEN_XYZ", joined)

        # 2. Exception containing signed URL query string is scrubbed
        with patch.object(agent.requests, "get", side_effect=requests.exceptions.ConnectionError(f"failed for {signed_url}")), \
             self.assertLogs(agent.log, level="ERROR") as logs:
            self.assertIsNone(agent.download_file(signed_url))
            joined = "\n".join(logs.output)
            self.assertIn("https://storage.example.com/object/sign/docs/job.pdf", joined)
            self.assertNotIn("SECRET_TOKEN_XYZ", joined)

        # 3. Redirects are rejected (allow_redirects=False passed, 302 rejected)
        redir = Mock()
        redir.status_code = 302
        redir.__enter__ = Mock(return_value=redir)
        redir.__exit__ = Mock(return_value=False)
        with patch.object(agent.requests, "get", return_value=redir) as get:
            self.assertIsNone(agent.download_file(signed_url))
            self.assertFalse(get.call_args.kwargs["allow_redirects"])

        # 4. Oversized stream deletes temp file and returns None
        oversized = Mock()
        oversized.status_code = 200
        oversized.headers = {}
        oversized.iter_content.return_value = [b"x" * 1024, b"y" * 1024]
        oversized.__enter__ = Mock(return_value=oversized)
        oversized.__exit__ = Mock(return_value=False)
        with tempfile.TemporaryDirectory() as directory, \
             patch.object(agent, "CONFIG_DIR", Path(directory)), \
             patch.object(agent, "PENDING_CLEANUP_FILE", Path(directory) / "cleanup.json"), \
             patch.object(agent, "MAX_DOWNLOAD_BYTES", 1500), \
             patch.object(agent.requests, "get", return_value=oversized):
            before = set(Path(tempfile.gettempdir()).glob("himmer-job-*.pdf"))
            self.assertIsNone(agent.download_file(signed_url))
            after = set(Path(tempfile.gettempdir()).glob("himmer-job-*.pdf"))
            self.assertEqual(after - before, set())

    def test_config_saved_overrides_ambient_env_and_rejects_plaintext_non_loopback(self):
        cfg = config.load_config(
            include_saved=False,
            env={"PRINTBUDDY_API_BASE": "https://ambient.example.com", "AGENT_TOKEN": "env-tok"},
            saved={"PRINTBUDDY_API_BASE": "https://www.himmer.in", "AGENT_TOKEN": "saved-tok"},
        )
        self.assertEqual(cfg["API_BASE"], "https://www.himmer.in")
        self.assertEqual(cfg["AGENT_TOKEN"], "saved-tok")

        with self.assertRaises(ValueError):
            config.load_config(
                include_saved=False,
                env={"PRINTBUDDY_API_BASE": "http://remote.example.com"},
                saved={},
            )

        # Loopback HTTP remains allowed for local development
        local_cfg = config.load_config(
            include_saved=False,
            env={"PRINTBUDDY_API_BASE": "http://127.0.0.1:3000"},
            saved={},
        )
        self.assertEqual(local_cfg["API_BASE"], "http://127.0.0.1:3000")

    def test_locked_temp_file_queues_deferred_cleanup_and_cleans_on_startup(self):
        with tempfile.TemporaryDirectory() as directory:
            cfg_dir = Path(directory)
            cleanup_file = cfg_dir / "pending-temp-cleanup.json"
            temp_pdf = cfg_dir / "himmer-job-locked.pdf"
            temp_pdf.write_bytes(b"%PDF-1.4")
            with patch.object(agent, "CONFIG_DIR", cfg_dir), \
                 patch.object(agent, "PENDING_CLEANUP_FILE", cleanup_file), \
                 patch("agent.os.unlink", side_effect=PermissionError("locked")), \
                 patch("agent.time.sleep"):
                self.assertFalse(agent._safe_unlink(temp_pdf, retries=2, base_delay=0.01))
                self.assertTrue(cleanup_file.exists())

            with patch.object(agent, "CONFIG_DIR", cfg_dir), \
                 patch.object(agent, "PENDING_CLEANUP_FILE", cleanup_file):
                agent.cleanup_deferred_temp_files()
                self.assertFalse(temp_pdf.exists())
                self.assertFalse(cleanup_file.exists())


if __name__ == "__main__":
    unittest.main()
