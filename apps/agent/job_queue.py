"""Durable SQLite offline queue for HIMMER paid print jobs."""
from __future__ import annotations

from contextlib import contextmanager
import json
import logging
from pathlib import Path
import sqlite3
import threading
import time
from typing import Any, Iterator

import local_settings

log = logging.getLogger("printbuddy-agent")

STATUS_QUEUED = "queued"
STATUS_DOWNLOADING = "downloading"
STATUS_PRINTING = "printing"
STATUS_PRINTED_PENDING_ACK = "printed_pending_ack"
STATUS_FAILED_PENDING_ACK = "failed_pending_ack"
STATUS_DONE = "done"

VALID_STATUSES = frozenset({
    STATUS_QUEUED,
    STATUS_DOWNLOADING,
    STATUS_PRINTING,
    STATUS_PRINTED_PENDING_ACK,
    STATUS_FAILED_PENDING_ACK,
    STATUS_DONE,
})
PENDING_ACK_STATUSES = (STATUS_PRINTED_PENDING_ACK, STATUS_FAILED_PENDING_ACK)

_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS job_queue (
  job_id           TEXT PRIMARY KEY,
  status           TEXT NOT NULL,
  payload_json     TEXT NOT NULL,
  local_pdf_path   TEXT,
  spooler_job_id   TEXT,
  failure_reason   TEXT,
  attempts         INTEGER NOT NULL DEFAULT 0,
  last_error       TEXT,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_job_queue_status ON job_queue (status, updated_at);
"""


def sanitize_job_payload(job: dict[str, Any]) -> dict[str, Any]:
    """Return a copy of job metadata without ephemeral signed download URLs."""
    cleaned = dict(job)
    cleaned.pop("downloadUrl", None)
    cleaned.pop("download_url", None)
    return cleaned


def _strip_url_from_json(payload_json: str) -> str:
    try:
        parsed = json.loads(payload_json)
        if isinstance(parsed, dict) and ("downloadUrl" in parsed or "download_url" in parsed):
            return json.dumps(sanitize_job_payload(parsed))
    except Exception:
        pass
    return payload_json


def _epoch(now: int | None) -> int:
    return int(time.time()) if now is None else int(now)


def _row_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(row) if row is not None else None


class JobQueue:
    """Thread-safe, transaction-scoped SQLite job queue at CONFIG_DIR/agent_queue.db."""

    def __init__(self, db_path: Path | str):
        self.db_path = Path(db_path)
        self._lock = threading.RLock()
        local_settings.ensure_config_dir(self.db_path.parent)
        self._conn: sqlite3.Connection | None = sqlite3.connect(
            str(self.db_path),
            timeout=30.0,
            isolation_level=None,
            check_same_thread=False,
        )
        self._conn.row_factory = sqlite3.Row
        try:
            with self._lock:
                self._conn.execute("PRAGMA journal_mode=WAL")
                self._conn.execute("PRAGMA synchronous=NORMAL")
                self._conn.execute("PRAGMA busy_timeout=5000")
                with self._tx() as conn:
                    for stmt in (s.strip() for s in _SCHEMA_SQL.split(";") if s.strip()):
                        conn.execute(stmt)
        except BaseException:
            self.close()
            raise

    def __enter__(self) -> JobQueue:
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.close()

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                self._conn.close()
                self._conn = None

    @contextmanager
    def _tx(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            if self._conn is None:
                raise RuntimeError("JobQueue connection is closed")
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                yield self._conn
            except BaseException:
                self._conn.execute("ROLLBACK")
                raise
            else:
                self._conn.execute("COMMIT")

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            if self._conn is None:
                raise RuntimeError("JobQueue connection is closed")
            row = self._conn.execute(
                "SELECT * FROM job_queue WHERE job_id = ?",
                (job_id,),
            ).fetchone()
            return _row_to_dict(row)

    def list_jobs(self, statuses: tuple[str, ...] | None = None) -> list[dict[str, Any]]:
        with self._lock:
            if self._conn is None:
                raise RuntimeError("JobQueue connection is closed")
            if statuses:
                placeholders = ",".join("?" for _ in statuses)
                rows = self._conn.execute(
                    f"SELECT * FROM job_queue WHERE status IN ({placeholders}) ORDER BY created_at ASC, rowid ASC",
                    tuple(statuses),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    "SELECT * FROM job_queue ORDER BY created_at ASC, rowid ASC"
                ).fetchall()
            return [dict(r) for r in rows]

    def list_pending_acks(self) -> list[dict[str, Any]]:
        return self.list_jobs(PENDING_ACK_STATUSES)

    def enqueue_job(self, job: dict[str, Any], *, now: int | None = None) -> tuple[dict[str, Any], bool]:
        """Insert a fetched job idempotently as 'queued' without persisting signed URLs."""
        job_id = str(job["id"])
        ts = _epoch(now)
        payload_json = json.dumps(sanitize_job_payload(job))
        with self._tx() as conn:
            cursor = conn.execute(
                """
                INSERT OR IGNORE INTO job_queue (
                    job_id, status, payload_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?)
                """,
                (job_id, STATUS_QUEUED, payload_json, ts, ts),
            )
            inserted = cursor.rowcount > 0
            row = conn.execute("SELECT * FROM job_queue WHERE job_id = ?", (job_id,)).fetchone()
            return dict(row), inserted

    def mark_downloading(
        self,
        job_id: str,
        *,
        local_pdf_path: str | None = None,
        now: int | None = None,
    ) -> dict[str, Any] | None:
        ts = _epoch(now)
        with self._tx() as conn:
            existing = conn.execute(
                "SELECT payload_json, local_pdf_path FROM job_queue WHERE job_id = ?",
                (job_id,),
            ).fetchone()
            if existing is None:
                return None
            cleaned_json = _strip_url_from_json(existing["payload_json"])
            next_path = local_pdf_path if local_pdf_path is not None else existing["local_pdf_path"]
            conn.execute(
                """
                UPDATE job_queue
                   SET status = ?, payload_json = ?, local_pdf_path = ?, updated_at = ?
                 WHERE job_id = ?
                """,
                (STATUS_DOWNLOADING, cleaned_json, next_path, ts, job_id),
            )
            row = conn.execute("SELECT * FROM job_queue WHERE job_id = ?", (job_id,)).fetchone()
            return _row_to_dict(row)

    def set_local_pdf_path(
        self,
        job_id: str,
        local_pdf_path: str | None,
        *,
        strip_url: bool = True,
        now: int | None = None,
    ) -> None:
        ts = _epoch(now)
        with self._tx() as conn:
            if strip_url:
                existing = conn.execute(
                    "SELECT payload_json FROM job_queue WHERE job_id = ?",
                    (job_id,),
                ).fetchone()
                if existing is None:
                    return
                cleaned_json = _strip_url_from_json(existing["payload_json"])
                conn.execute(
                    """
                    UPDATE job_queue
                       SET local_pdf_path = ?, payload_json = ?, updated_at = ?
                     WHERE job_id = ?
                    """,
                    (local_pdf_path, cleaned_json, ts, job_id),
                )
            else:
                conn.execute(
                    "UPDATE job_queue SET local_pdf_path = ?, updated_at = ? WHERE job_id = ?",
                    (local_pdf_path, ts, job_id),
                )

    def clear_local_pdf_path(self, job_id: str, *, now: int | None = None) -> None:
        self.set_local_pdf_path(job_id, None, strip_url=False, now=now)

    def requeue(self, job_id: str, *, now: int | None = None) -> None:
        ts = _epoch(now)
        with self._tx() as conn:
            conn.execute(
                """
                UPDATE job_queue
                   SET status = ?, local_pdf_path = NULL, spooler_job_id = NULL, updated_at = ?
                 WHERE job_id = ?
                """,
                (STATUS_QUEUED, ts, job_id),
            )

    def mark_printing(
        self,
        job_id: str,
        *,
        local_pdf_path: str | None = None,
        spooler_job_id: str | None = None,
        now: int | None = None,
    ) -> dict[str, Any] | None:
        ts = _epoch(now)
        with self._tx() as conn:
            existing = conn.execute(
                "SELECT payload_json, local_pdf_path, spooler_job_id FROM job_queue WHERE job_id = ?",
                (job_id,),
            ).fetchone()
            if existing is None:
                return None
            cleaned_json = _strip_url_from_json(existing["payload_json"])
            next_path = local_pdf_path if local_pdf_path is not None else existing["local_pdf_path"]
            next_spooler = spooler_job_id if spooler_job_id is not None else existing["spooler_job_id"]
            conn.execute(
                """
                UPDATE job_queue
                   SET status = ?, payload_json = ?, local_pdf_path = ?, spooler_job_id = ?, updated_at = ?
                 WHERE job_id = ?
                """,
                (STATUS_PRINTING, cleaned_json, next_path, next_spooler, ts, job_id),
            )
            row = conn.execute("SELECT * FROM job_queue WHERE job_id = ?", (job_id,)).fetchone()
            return _row_to_dict(row)

    def set_spooler_job_id(
        self,
        job_id: str,
        spooler_job_id: str | None,
        *,
        now: int | None = None,
    ) -> None:
        ts = _epoch(now)
        with self._tx() as conn:
            conn.execute(
                "UPDATE job_queue SET spooler_job_id = ?, updated_at = ? WHERE job_id = ?",
                (spooler_job_id, ts, job_id),
            )

    def mark_pending_ack(
        self,
        job_id: str,
        status: str,
        *,
        failure_reason: str | None = None,
        clear_pdf_path: bool = False,
        now: int | None = None,
    ) -> dict[str, Any]:
        if status not in PENDING_ACK_STATUSES:
            raise ValueError(f"Invalid pending ack status: {status!r}")
        ts = _epoch(now)
        with self._tx() as conn:
            existing = conn.execute(
                "SELECT payload_json, local_pdf_path FROM job_queue WHERE job_id = ?",
                (job_id,),
            ).fetchone()
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO job_queue (
                        job_id, status, payload_json, local_pdf_path, failure_reason, created_at, updated_at
                    ) VALUES (?, ?, '{}', NULL, ?, ?, ?)
                    """,
                    (job_id, status, failure_reason, ts, ts),
                )
            else:
                cleaned_json = _strip_url_from_json(existing["payload_json"])
                next_path = None if clear_pdf_path else existing["local_pdf_path"]
                conn.execute(
                    """
                    UPDATE job_queue
                       SET status = ?, payload_json = ?, local_pdf_path = ?, failure_reason = ?, updated_at = ?
                     WHERE job_id = ?
                    """,
                    (status, cleaned_json, next_path, failure_reason, ts, job_id),
                )
            row = conn.execute("SELECT * FROM job_queue WHERE job_id = ?", (job_id,)).fetchone()
            return dict(row)

    def record_ack_attempt(
        self,
        job_id: str,
        error: str | None = None,
        *,
        now: int | None = None,
    ) -> None:
        ts = _epoch(now)
        with self._tx() as conn:
            conn.execute(
                """
                UPDATE job_queue
                   SET attempts = attempts + 1, last_error = ?, updated_at = ?
                 WHERE job_id = ?
                """,
                (error, ts, job_id),
            )

    def mark_done(
        self,
        job_id: str,
        *,
        clear_pdf_path: bool = True,
        now: int | None = None,
    ) -> None:
        ts = _epoch(now)
        with self._tx() as conn:
            if clear_pdf_path:
                conn.execute(
                    """
                    UPDATE job_queue
                       SET status = ?, local_pdf_path = NULL, updated_at = ?
                     WHERE job_id = ?
                    """,
                    (STATUS_DONE, ts, job_id),
                )
            else:
                conn.execute(
                    "UPDATE job_queue SET status = ?, updated_at = ? WHERE job_id = ?",
                    (STATUS_DONE, ts, job_id),
                )

    def prune_done(self, *, max_age_seconds: int = 86400, now: int | None = None) -> int:
        cutoff = _epoch(now) - int(max_age_seconds)
        with self._tx() as conn:
            cursor = conn.execute(
                "DELETE FROM job_queue WHERE status = ? AND updated_at <= ?",
                (STATUS_DONE, cutoff),
            )
            return int(cursor.rowcount)

    def migrate_legacy_status_file(self, legacy_path: Path, *, now: int | None = None) -> bool:
        """Migrate legacy single-entry pending-print-status.json into SQLite and delete it."""
        if not legacy_path.exists():
            return False
        try:
            pending = json.loads(legacy_path.read_text(encoding="utf-8"))
            job_id = str(pending["job_id"])
            legacy_status = str(pending["status"])
            reason = pending.get("reason")
            if legacy_status == "printed":
                ack_status = STATUS_PRINTED_PENDING_ACK
            elif legacy_status == "print_failed":
                ack_status = STATUS_FAILED_PENDING_ACK
            else:
                raise ValueError(f"Unsupported legacy status: {legacy_status!r}")
        except (json.JSONDecodeError, KeyError, TypeError, ValueError) as exc:
            log.error("Corrupt pending print status file (%s) — dropping to unblock queue", exc)
            legacy_path.unlink(missing_ok=True)
            return False
        except OSError as exc:
            log.error("Could not read legacy pending print status file: %s", exc)
            return False

        ts = _epoch(now)
        with self._tx() as conn:
            existing = conn.execute(
                "SELECT status FROM job_queue WHERE job_id = ?",
                (job_id,),
            ).fetchone()
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO job_queue (
                        job_id, status, payload_json, local_pdf_path, failure_reason, created_at, updated_at
                    ) VALUES (?, ?, '{}', NULL, ?, ?, ?)
                    """,
                    (job_id, ack_status, reason, ts, ts),
                )
            elif existing["status"] != STATUS_DONE:
                conn.execute(
                    """
                    UPDATE job_queue
                       SET status = ?, local_pdf_path = NULL, failure_reason = ?, updated_at = ?
                     WHERE job_id = ?
                    """,
                    (ack_status, reason, ts, job_id),
                )

        legacy_path.unlink(missing_ok=True)
        log.info("[%s] Migrated legacy pending-print-status.json (%s) to SQLite queue", job_id[:8], ack_status)
        return True
