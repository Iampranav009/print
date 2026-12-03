from __future__ import annotations
import sys
import types
import unittest
from unittest.mock import Mock, patch

from printing import windows_printer
from printing.windows_printer import get_sumatra_executable, print_windows
from printing.cups_printer import build_cups_options, build_lp_args, print_cups
from printing.capabilities import discover_capabilities


class PrintOptionsTests(unittest.TestCase):
    def test_windows_explicit_settings(self):
        with patch('printing.windows_printer.printer_availability', return_value=(True, '')), \
             patch('printing.windows_printer.get_sumatra_executable', return_value='C:/HIMMER/SumatraPDF.exe'), \
             patch('printing.windows_printer.subprocess.run') as run:
            run.return_value.returncode = 0
            self.assertTrue(print_windows('Test Printer', 'test.pdf', {'copies': 2, 'duplex': False, 'orientation': 'portrait', 'scaling': 'none'})[0])
            settings = run.call_args.args[0][4]
            for token in ['2x', 'simplex', 'portrait', 'shrink', 'monochrome', 'paper=A4']:
                self.assertIn(token, settings.split(','))

    def test_windows_duplex(self):
        with patch('printing.windows_printer.printer_availability', return_value=(True, '')), \
             patch('printing.windows_printer.get_sumatra_executable', return_value='C:/HIMMER/SumatraPDF.exe'), \
             patch('printing.windows_printer.subprocess.run') as run:
            run.return_value.returncode = 0
            self.assertTrue(print_windows('Test', 'test.pdf', {'color': True, 'duplex': True, 'duplexEdge': 'short', 'orientation': 'landscape', 'scaling': 'fit-to-page'})[0])
            settings = run.call_args.args[0][4]
            for token in ['color', 'duplexshort', 'landscape', 'fit']:
                self.assertIn(token, settings.split(','))

    def test_unsupported_not_silently_printed(self):
        with patch('printing.windows_printer.printer_availability', return_value=(True, '')), patch('printing.windows_printer.subprocess.run') as run:
            self.assertFalse(print_windows('Test', 'test.pdf', {'numberUp': 2})[0])
            self.assertFalse(print_windows('Test', 'test.pdf', {'quality': 'high'})[0])
            run.assert_not_called()

    def test_cups_explicit_defaults(self):
        options = build_cups_options({})
        self.assertEqual(options['sides'], 'one-sided')
        self.assertEqual(options['orientation-requested'], '3')
        self.assertEqual(options['print-scaling'], 'auto-fit')

    def test_cups_selections(self):
        options = build_cups_options({'quality': 'high', 'duplex': True, 'numberUp': 6, 'orientation': 'landscape', 'scaling': 'shrink-to-fit'})
        self.assertEqual(options['print-quality'], '5')
        self.assertEqual(options['number-up'], '6')
        self.assertEqual(options['print-scaling'], 'auto-fit')

    def test_page_range_and_paper_and_copies_validation(self):
        with patch('printing.windows_printer.printer_availability', return_value=(True, '')), \
             patch('printing.windows_printer.get_sumatra_executable', return_value='C:/HIMMER/SumatraPDF.exe'), \
             patch('printing.windows_printer.subprocess.run') as run:
            run.return_value.returncode = 0
            # Valid range and clamped copies
            ok, _ = print_windows('Test', 'test.pdf', {'copies': 250, 'pageRange': '1-3,5', 'paper': 'Letter'})
            self.assertTrue(ok)
            tokens = run.call_args.args[0][4].split(',')
            self.assertIn('99x', tokens)
            self.assertIn('1-3', tokens)
            self.assertIn('5', tokens)
            self.assertIn('paper=Letter', tokens)

            ok2, _ = print_windows('Test', 'test.pdf', {'copies': 0})
            self.assertTrue(ok2)
            self.assertNotIn('0x', run.call_args.args[0][4].split(','))

            # Injection / invalid ranges and paper sizes must fail without calling subprocess
            run.reset_mock()
            for bad_job in [
                {'pageRange': '1-2,color,50x'},
                {'pageRange': '5-2'},
                {'pageRange': '0'},
                {'pageRange': '1-2;calc'},
                {'paper': 'A4,color'},
                {'paper': 'CustomEvil'},
                {'copies': 'abc'},
            ]:
                ok_bad, reason = print_windows('Test', 'test.pdf', bad_job)
                self.assertFalse(ok_bad, msg=f"Expected rejection for {bad_job}")
                self.assertTrue(reason)
                with self.assertRaises(ValueError):
                    build_cups_options(bad_job)
            run.assert_not_called()

    def test_get_sumatra_executable_never_falls_back_to_relative_exe(self):
        with patch.dict('os.environ', {'SUMATRAPDF_PATH': '', 'PATH': '', 'LOCALAPPDATA': '', 'ProgramFiles': '', 'ProgramFiles(x86)': ''}, clear=False), \
             patch('printing.windows_printer.os.path.isfile', return_value=False):
            with self.assertRaises(FileNotFoundError):
                get_sumatra_executable()

    def test_lp_args_uses_list_and_end_of_options_marker(self):
        opts = build_cups_options({'copies': 3, 'pageRange': '2-4', 'paper': 'A3'})
        args = build_lp_args('Office Printer', '-leading-dash.pdf', opts)
        self.assertEqual(args[:5], ['lp', '-d', 'Office Printer', '-n', '3'])
        self.assertEqual(args[-2:], ['--', '-leading-dash.pdf'])

    def test_cups_state_mapping_completed_stopped_timeout_and_missing(self):
        class FakeIPPError(Exception):
            pass

        def run_with_conn(conn):
            fake_cups = types.SimpleNamespace(IPPError=FakeIPPError, Connection=lambda: conn)
            with patch.dict(sys.modules, {'cups': fake_cups}), \
                 patch('printing.cups_printer.time.sleep'):
                return print_cups('ShopPrinter', 'doc.pdf', {'id': 'job-1234'}, max_polls=3, poll_interval=0)

        # 1. Completed (state == 9)
        conn_done = Mock()
        conn_done.printFile.return_value = 42
        conn_done.getJobAttributes.return_value = {'job-state': 9}
        self.assertEqual(run_with_conn(conn_done), (True, None))

        # 2. processing-stopped (state == 6) -> failure with job-state-reasons
        conn_stopped = Mock()
        conn_stopped.printFile.return_value = 43
        conn_stopped.getJobAttributes.return_value = {'job-state': 6, 'job-state-reasons': ['printer-stopped', 'media-jam']}
        ok, reason = run_with_conn(conn_stopped)
        self.assertFalse(ok)
        self.assertIn('media-jam', reason)

        # 3. Timeout while still processing (state == 5) -> failure with reasons
        conn_timeout = Mock()
        conn_timeout.printFile.return_value = 44
        conn_timeout.getJobAttributes.return_value = {'job-state': 5, 'job-state-reasons': 'job-printing'}
        ok_to, reason_to = run_with_conn(conn_timeout)
        self.assertFalse(ok_to)
        self.assertIn('timed out', reason_to)
        self.assertIn('job-printing', reason_to)

        # 4. Job not found after submit, present in completed jobs -> success
        conn_purged_completed = Mock()
        conn_purged_completed.printFile.return_value = 45
        conn_purged_completed.getJobAttributes.side_effect = FakeIPPError(1030, 'client-error-not-found')
        conn_purged_completed.getJobs.side_effect = lambda which_jobs='completed': {45: {}} if which_jobs == 'completed' else {}
        self.assertEqual(run_with_conn(conn_purged_completed), (True, None))

        # 5. Job not found after submit, printer stopped -> failure with reasons
        conn_lost_stopped = Mock()
        conn_lost_stopped.printFile.return_value = 46
        conn_lost_stopped.getJobAttributes.side_effect = FakeIPPError(1030, 'client-error-not-found')
        conn_lost_stopped.getJobs.return_value = {}
        conn_lost_stopped.getPrinterAttributes.return_value = {'printer-state': 5, 'printer-state-reasons': ['media-empty']}
        ok_lost, reason_lost = run_with_conn(conn_lost_stopped)
        self.assertFalse(ok_lost)
        self.assertIn('media-empty', reason_lost)

    def test_capabilities_lpoptions_color_fallback_runs_when_cups_fails_or_omits_color(self):
        lp_out = "ColorModel/Color Mode: *Grayscale Color\nPageSize/Media Size: *A4 Letter\nDuplex/Double-Sided: *None DuplexNoTumble\n"
        with patch('printing.capabilities._discover_via_cups', return_value=(None, None)), \
             patch('printing.capabilities.subprocess.run', return_value=Mock(returncode=0, stdout=lp_out)):
            caps, _ = discover_capabilities('TestPrinter', 'linux')
            self.assertTrue(caps['color'])
            self.assertEqual(caps['media'], ['A4', 'Letter'])

        # Also when ColorModel only supports Grayscale and no Duplex line is present
        lp_mono = "ColorModel/Color Mode: *Gray\nPageSize/Media Size: *A4\n"
        with patch('printing.capabilities._discover_via_cups', return_value=(None, None)), \
             patch('printing.capabilities.subprocess.run', return_value=Mock(returncode=0, stdout=lp_mono)):
            caps_mono, _ = discover_capabilities('MonoPrinter', 'linux')
            self.assertFalse(caps_mono['color'])


if __name__ == '__main__':
    unittest.main()
