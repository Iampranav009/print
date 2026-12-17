from __future__ import annotations
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import windows_setup


class InstallWhileAgentRunningTests(unittest.TestCase):
    def _install(self, copy_effects):
        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(windows_setup, "CONFIG_DIR", Path(tmp)), \
                 patch.object(windows_setup.sys, "frozen", True, create=True), \
                 patch.object(windows_setup.sys, "executable", str(Path(tmp) / "HIMMER-Setup.exe")), \
                 patch.object(windows_setup, "ensure_config_dir"), \
                 patch.object(windows_setup, "ensure_print_support"), \
                 patch.object(windows_setup.time, "sleep"), \
                 patch.object(windows_setup, "stop_running_agent") as stop, \
                 patch.object(windows_setup, "start_installed") as start, \
                 patch.object(windows_setup.shutil, "copy2", side_effect=copy_effects) as copy:
                self.start = start
                result = windows_setup.install_app()
                return result, stop, copy

    def test_locked_exe_stops_agent_then_installs(self):
        _, stop, copy = self._install([PermissionError(), None])
        stop.assert_called_once()
        self.assertEqual(copy.call_count, 2)
        self.start.assert_not_called()

    def test_free_exe_does_not_touch_agent(self):
        _, stop, _ = self._install([None])
        stop.assert_not_called()

    def test_still_locked_after_retries_restarts_old_app(self):
        # The running app was stopped to replace it; a failed update must bring it back.
        with self.assertRaises(RuntimeError) as ctx:
            self._install([PermissionError()] * 31)
        self.start.assert_called_once()
        self.assertIn("restarted", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
