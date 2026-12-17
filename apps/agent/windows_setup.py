"""Install the signed-in user's app and autostart without administrator privileges."""
from __future__ import annotations
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import struct
import time
import zipfile
import requests
from local_settings import CONFIG_DIR, ensure_config_dir

SUMATRA_URL = "https://www.sumatrapdfreader.org/dl/rel/3.6.1/SumatraPDF-3.6.1-64.zip"
SUMATRA_SHA256 = "98b33a518d42986856d225064b0cd2d3643ecf78cbf84ab873d26cc51877a544"
# Only the ZIP archive SHA-256 is pinned above; set SUMATRA_EXE_SHA256 if pinning the extracted binary directly.
SUMATRA_EXE_SHA256: str | None = None


def powershell(script: str, payload: dict | None = None) -> None:
    result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; " + script],
                            input=json.dumps(payload or {}), text=True, capture_output=True, timeout=45,
                            creationflags=subprocess.CREATE_NO_WINDOW)
    if result.returncode:
        raise RuntimeError("Windows could not finish setup. Check your account permissions and try again.")


def ensure_print_support() -> Path:
    target = CONFIG_DIR / "SumatraPDF.exe"
    if target.exists():
        if SUMATRA_EXE_SHA256:
            digest = hashlib.sha256(target.read_bytes()).hexdigest().lower()
            if digest == SUMATRA_EXE_SHA256.lower():
                return target
        else:
            return target
    bundled = Path(getattr(sys, "_MEIPASS", Path(__file__).parent)) / "SumatraPDF.exe"
    if bundled.is_file():
        ensure_config_dir(CONFIG_DIR)
        temporary = CONFIG_DIR / "SumatraPDF.exe.tmp"
        shutil.copy2(bundled, temporary)
        os.replace(temporary, target)
        return target
    if struct.calcsize("P") == 4:
        raise RuntimeError("The legacy installer is missing its printing engine. Download the complete Windows 7 installer again.")
    response = requests.get(SUMATRA_URL, timeout=90)
    response.raise_for_status()
    if hashlib.sha256(response.content).hexdigest() != SUMATRA_SHA256:
        raise RuntimeError("The PDF printing download could not be verified. Please contact support.")
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        names = [name for name in archive.namelist() if Path(name).name.lower().endswith('.exe')]
        if len(names) != 1:
            raise RuntimeError("Unexpected PDF printing package.")
        data = archive.read(names[0])
    ensure_config_dir(CONFIG_DIR)
    temporary = CONFIG_DIR / "SumatraPDF.exe.tmp"
    temporary.write_bytes(data)
    os.replace(temporary, target)
    return target


def stop_running_agent() -> None:
    # The installer is HIMMER-Setup.exe, so matching the image name only hits the installed agent.
    # Paid jobs live in the agent's SQLite queue and resume when the new agent starts.
    subprocess.run(["taskkill", "/F", "/T", "/IM", "HIMMER.exe"], capture_output=True, timeout=15,
                   creationflags=subprocess.CREATE_NO_WINDOW)


def install_app() -> Path:
    if not getattr(sys, "frozen", False):
        raise RuntimeError("Use the Windows download to install HIMMER.")
    ensure_config_dir(CONFIG_DIR)
    destination = CONFIG_DIR / "HIMMER.exe"
    if Path(sys.executable).resolve() != destination.resolve():
        try:
            shutil.copy2(sys.executable, destination)
        except PermissionError:
            stop_running_agent()
            for _ in range(30):  # Windows (and antivirus scans) can take several seconds to release the exe.
                time.sleep(0.5)
                try:
                    shutil.copy2(sys.executable, destination)
                    break
                except PermissionError:
                    continue
            else:
                # We stopped the running app above; never leave the shop with nothing collecting paid jobs.
                try:
                    start_installed()
                except Exception:
                    pass
                raise RuntimeError(
                    "Could not update HIMMER, so the current version was restarted and keeps printing. "
                    "Restart this computer, then run this installer again."
                ) from None
    ensure_print_support()
    return destination


def legacy_windows() -> bool:
    return sys.platform == "win32" and sys.getwindowsversion().major < 10


def register_startup(executable: Path) -> None:
    if legacy_windows():
        import winreg
        # Per-user logon startup is supported on Win7 without admin rights or PS3.
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Run") as key:
            winreg.SetValueEx(key, "HIMMER Agent", 0, winreg.REG_SZ, subprocess.list2cmdline([str(executable), "--background"]))
        return
    powershell("""
      $p=[Console]::In.ReadToEnd() | ConvertFrom-Json;
      $user=[System.Security.Principal.WindowsIdentity]::GetCurrent().Name;
      $action=New-ScheduledTaskAction -Execute $p.exe -Argument '--background' -WorkingDirectory $p.directory;
      $trigger=New-ScheduledTaskTrigger -AtLogOn -User $user;
      $principal=New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited;
      $settings=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew;
      Register-ScheduledTask -TaskName 'HIMMER Agent' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null;
      $shell=New-Object -ComObject WScript.Shell;
      $shortcut=$shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) 'HIMMER.lnk'));
      $shortcut.TargetPath=$p.exe; $shortcut.WorkingDirectory=$p.directory; $shortcut.Save();
    """, {"exe": str(executable), "directory": str(CONFIG_DIR)})


def start_installed() -> None:
    if legacy_windows():
        subprocess.Popen([str(CONFIG_DIR / "HIMMER.exe"), "--background"], creationflags=subprocess.CREATE_NO_WINDOW)
        return
    # Start via the task so Windows can restart a failed process.
    powershell("Start-ScheduledTask -TaskName 'HIMMER Agent'")


def uninstall_startup() -> None:
    if legacy_windows():
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Run", 0, winreg.KEY_SET_VALUE) as key:
                winreg.DeleteValue(key, "HIMMER Agent")
        except FileNotFoundError:
            pass
        return
    powershell("Unregister-ScheduledTask -TaskName 'HIMMER Agent' -Confirm:$false -ErrorAction SilentlyContinue")
