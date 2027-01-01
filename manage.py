#!/usr/bin/env python3
"""Zero-dependency Antigravity Desktop installer, migrator, launcher, and packager for AGY PowerDashboard.
Python 3.10+ stdlib only. Never modifies app.asar.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path

PLUGIN_ID = "agy-powerdashboard"
LEGACY_PLUGIN_ID = "antigravity-pulse"
DATA_DIR_NAME = "AGYPowerDashboard"
LEGACY_DATA_DIR_NAME = "AntigravityPulse"

RUNTIME_ENTRIES = ("plugin.json", "assets", "shared", "sidecars", "host")
PRESERVED_RUNTIME_DIRS = frozenset({
    "data",
    "usage-v1",
    "history-v1",
    "insights-cache-v1",
    "dubias",
    "sdk",
    ".data",
    "node_modules",
})
SKIP_MIGRATE_NAMES = frozenset({
    "active-sidecar.json",
    "debug-relaunch-guard.json",
    "debug-relaunch-worker.log",
    "integration-state.json",
    "updates",
})
SAFE_SETTINGS_KEYS = ("inline", "mode", "enabled", "appResources", "profile")
KNOWN_PREFERENCE_KEYS = frozenset({
    "language", "themeMode", "panelTheme", "panelWallpaper", "sidebarDashboard",
    "hostUiLocalization", "hostNativeChinese", "hostSwarmLocalization", "hostMenuPatchDesired",
    "autoExpandBlocks", "autoExpandKinds", "stripMode", "barPlacement", "barVisualStyle",
    "quotaMount", "barOrder", "barHidden", "contextChipMode", "cacheChipMode",
    "quotaDisplay", "speedStyle", "inlineCacheHit", "cacheHitTone", "cacheHitTiers",
    "barColors", "turnFooter", "liveSessions", "barGithub", "defaultRange", "usageScope",
    "tokenUnit", "maskProjectNames", "estimatedCost", "currency", "fxRate", "pricingBasis",
    "quotaFetch", "quotaForecast", "overviewQuotaStrip", "dubiasEnabled",
    "dubiasContextShortcut", "accountSwitcher", "autoRelaunchDebug", "autoCheckUpdates",
})
MAX_WALLPAPER_BYTES = 8 * 1024 * 1024

SOURCE = Path(__file__).resolve().parent


def resolve_paths() -> dict[str, Path]:
    home = Path(os.environ.get("AGY_POWERDASHBOARD_HOME") or Path.home()).expanduser().resolve()
    if sys.platform == "win32":
        local = Path(os.environ.get("LOCALAPPDATA") or (home / "AppData" / "Local"))
        if os.environ.get("AGY_POWERDASHBOARD_HOME"):
            local = home / "AppData" / "Local"
    elif sys.platform == "darwin":
        local = home / "Library" / "Application Support"
    else:
        local = Path(os.environ.get("XDG_DATA_HOME") or (home / ".local" / "share"))
        if os.environ.get("AGY_POWERDASHBOARD_HOME"):
            local = home / ".local" / "share"

    state_dir = Path(os.environ.get("AGY_POWERDASHBOARD_STATE_DIR") or (local / DATA_DIR_NAME))
    data_dir = Path(
        os.environ.get("ANTIGRAVITY_EXECUTABLE_DATA_DIR")
        or (home / ".gemini" / "antigravity" / "sidecar_data" / PLUGIN_ID / "panel" / "data")
    )
    plugins_dir = home / ".gemini" / "config" / "plugins"
    legacy_state_dir = local / LEGACY_DATA_DIR_NAME
    legacy_data_dir = home / ".gemini" / "antigravity" / "sidecar_data" / LEGACY_PLUGIN_ID / "panel" / "data"

    return {
        "home": home,
        "local": local,
        "state_dir": state_dir,
        "settings_file": state_dir / "settings.json",
        "preferences_file": state_dir / "preferences.json",
        "wallpaper_dir": state_dir / "wallpapers",
        "data_dir": data_dir,
        "sentinel_file": data_dir / ".migrated-from-pulse-v1.json",
        "plugins_dir": plugins_dir,
        "plugin_dir": plugins_dir / PLUGIN_ID,
        "legacy_state_dir": legacy_state_dir,
        "legacy_settings_file": legacy_state_dir / "settings.json",
        "legacy_preferences_file": legacy_state_dir / "preferences.json",
        "legacy_data_dir": legacy_data_dir,
    }


def _atomic_write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, indent=2, ensure_ascii=False)
            fh.write("\n")
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, path)
    finally:
        if os.path.exists(tmp_name):
            try:
                os.unlink(tmp_name)
            except OSError:
                pass


def _read_json_safe(path: Path) -> dict | None:
    try:
        if path.is_symlink() or not path.is_file():
            return None
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return None


def _is_within(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except ValueError:
        return False


def _validate_source_outside_plugins(paths: dict[str, Path]) -> None:
    plugins_dir = paths["plugins_dir"]
    if _is_within(SOURCE, plugins_dir):
        raise RuntimeError(
            f"Source directory ({SOURCE}) must not be inside the Antigravity plugins root ({plugins_dir}). "
            f"Move the repository outside {plugins_dir} and re-run manage.py install."
        )


def _copy_runtime_tree(src: Path, dst: Path) -> None:
    if src.is_file():
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        return
    dst.mkdir(parents=True, exist_ok=True)
    for item in src.iterdir():
        if item.name in ("__pycache__", ".git", "node_modules") or item.name.endswith(".pyc"):
            continue
        target = dst / item.name
        if item.is_symlink():
            continue
        if item.is_dir():
            _copy_runtime_tree(item, target)
        elif item.is_file():
            shutil.copy2(item, target)


def _update_plugin_settings(paths: dict[str, Path], *, enabled: bool) -> None:
    """Toggle enabled state in AGY PowerDashboard's own settings.json.
    NEVER reads or writes ~/.gemini/config/config.json (owned exclusively by Antigravity).
    """
    settings_path = paths["settings_file"]
    settings = _read_json_safe(settings_path) or {}
    settings["enabled"] = bool(enabled)
    _atomic_write_json(settings_path, settings)


def _is_skipped_migrate_name(name: str) -> bool:
    if name in SKIP_MIGRATE_NAMES:
        return True
    return name.endswith((".tmp", "-journal", ".lock", ".log"))


def _copy_file_if_missing(src: Path, dst: Path) -> bool:
    try:
        if src.is_symlink() or not src.is_file() or dst.exists():
            return False
    except OSError:
        return False
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)
    return True


def _copy_tree_non_destructive(src_dir: Path, dst_dir: Path) -> int:
    copied = 0
    try:
        if src_dir.is_symlink() or not src_dir.is_dir():
            return 0
    except OSError:
        return 0
    dst_dir.mkdir(parents=True, exist_ok=True)
    for entry in src_dir.iterdir():
        if _is_skipped_migrate_name(entry.name) or entry.is_symlink():
            continue
        dst_entry = dst_dir / entry.name
        if entry.is_dir():
            copied += _copy_tree_non_destructive(entry, dst_entry)
        elif entry.is_file():
            if _copy_file_if_missing(entry, dst_entry):
                copied += 1
    return copied


def _detect_image_ext(data: bytes) -> str | None:
    if len(data) < 12 or len(data) > MAX_WALLPAPER_BYTES:
        return None
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if data[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    return None


def cmd_migrate(paths: dict[str, Path], force: bool = False) -> dict:
    sentinel_file = paths["sentinel_file"]
    existing = _read_json_safe(sentinel_file)
    if existing and existing.get("migratedAt") and not force:
        return {"migrated": True, "alreadyMigrated": True, **existing}

    legacy_prefs_file = paths["legacy_preferences_file"]
    legacy_settings_file = paths["legacy_settings_file"]
    legacy_data_dir = paths["legacy_data_dir"]

    found = any(p.exists() for p in (legacy_prefs_file, legacy_settings_file, legacy_data_dir))
    if not found:
        return {"legacyFound": False, "migrated": False}

    data_dir = paths["data_dir"]
    data_copied = {
        "usageFiles": _copy_tree_non_destructive(legacy_data_dir / "usage-v1", data_dir / "usage-v1"),
        "historyFiles": _copy_tree_non_destructive(legacy_data_dir / "history-v1", data_dir / "history-v1"),
        "insightsFiles": _copy_tree_non_destructive(legacy_data_dir / "insights-cache-v1", data_dir / "insights-cache-v1"),
        "pricingCatalog": _copy_file_if_missing(legacy_data_dir / "pricing-catalog-v1.json", data_dir / "pricing-catalog-v1.json"),
        "quotaSnapshots": _copy_file_if_missing(legacy_data_dir / "quota-snapshots-v1.json", data_dir / "quota-snapshots-v1.json"),
        "settings": False,
    }

    imported_keys: list[str] = []
    skipped_keys: list[str] = []
    legacy_prefs = _read_json_safe(legacy_prefs_file)
    if isinstance(legacy_prefs, dict):
        mapped: dict = {}
        for k, v in legacy_prefs.items():
            if k in ("schema", "revision", "languageGuideDismissed", "usageGuideDismissed") or v is None:
                continue
            if k in KNOWN_PREFERENCE_KEYS:
                mapped[k] = v
            else:
                skipped_keys.append(k)
        if "cacheChipMode" not in mapped and isinstance(mapped.get("inlineCacheHit"), bool):
            mapped["cacheChipMode"] = "both" if mapped["inlineCacheHit"] else "tokens"
        if mapped:
            current = _read_json_safe(paths["preferences_file"]) or {}
            current.update(mapped)
            current["schema"] = 2
            current["revision"] = int(datetime.now(timezone.utc).timestamp() * 1000)
            _atomic_write_json(paths["preferences_file"], current)
            imported_keys = sorted(mapped.keys())

    legacy_settings = _read_json_safe(legacy_settings_file)
    if isinstance(legacy_settings, dict) and not paths["settings_file"].exists():
        safe_settings = {k: legacy_settings[k] for k in SAFE_SETTINGS_KEYS if k in legacy_settings}
        if safe_settings:
            _atomic_write_json(paths["settings_file"], safe_settings)
            data_copied["settings"] = True

    wallpaper_copied = False
    for candidate in (
        legacy_data_dir / "wallpaper",
        paths["legacy_state_dir"] / "panel-wallpaper.png",
        paths["legacy_state_dir"] / "panel-wallpaper.jpg",
        paths["legacy_state_dir"] / "panel-wallpaper.webp",
    ):
        try:
            if candidate.is_symlink() or not candidate.is_file():
                continue
            raw = candidate.read_bytes()
            ext = _detect_image_ext(raw)
            if ext:
                paths["wallpaper_dir"].mkdir(parents=True, exist_ok=True)
                target_wp = paths["wallpaper_dir"] / f"panel-wallpaper{ext}"
                if not target_wp.exists():
                    target_wp.write_bytes(raw)
                wallpaper_copied = True
                break
        except OSError:
            continue

    sentinel = {
        "schema": 1,
        "from": LEGACY_PLUGIN_ID,
        "migratedAt": datetime.now(timezone.utc).isoformat(),
        "importedKeys": imported_keys,
        "skippedKeys": skipped_keys,
        "wallpaperCopied": wallpaper_copied,
        "dataCopied": data_copied,
    }
    _atomic_write_json(sentinel_file, sentinel)
    return {"legacyFound": True, "migrated": True, **sentinel}


def cmd_install(paths: dict[str, Path], *, migrate: bool = False, with_launcher: bool = False) -> dict:
    _validate_source_outside_plugins(paths)
    plugin_dir = paths["plugin_dir"]
    plugin_dir.mkdir(parents=True, exist_ok=True)

    for entry in RUNTIME_ENTRIES:
        src = SOURCE / entry
        if not src.exists():
            continue
        _copy_runtime_tree(src, plugin_dir / entry)

    result: dict = {
        "installed": True,
        "pluginDir": str(plugin_dir),
        "hint": (
            "Enable 'agy-powerdashboard' (and disable 'antigravity-pulse' if installed) "
            "in Antigravity Desktop -> Plugins."
        ),
    }
    if migrate:
        result["migration"] = cmd_migrate(paths)
    _update_plugin_settings(paths, enabled=True)
    if with_launcher:
        result["launcher"] = cmd_install_launcher(paths)
    return result


def cmd_uninstall(paths: dict[str, Path]) -> dict:
    plugin_dir = paths["plugin_dir"]
    removed = False
    if plugin_dir.exists() and not plugin_dir.is_symlink():
        for entry in list(plugin_dir.iterdir()):
            if entry.name in PRESERVED_RUNTIME_DIRS:
                continue
            if entry.is_dir() and not entry.is_symlink():
                shutil.rmtree(entry)
            else:
                entry.unlink(missing_ok=True)
        try:
            if not any(plugin_dir.iterdir()):
                plugin_dir.rmdir()
        except OSError:
            pass
        removed = True
    return {"uninstalled": removed, "pluginDir": str(plugin_dir)}


def cmd_status(paths: dict[str, Path]) -> dict:
    settings = _read_json_safe(paths["settings_file"]) or {}
    installed = (paths["plugin_dir"] / "plugin.json").is_file()
    sentinel = _read_json_safe(paths["sentinel_file"])
    enabled = bool(settings.get("enabled", True)) if installed else False
    return {
        "pluginId": PLUGIN_ID,
        "installed": installed,
        "enabled": enabled,
        "pluginDir": str(paths["plugin_dir"]),
        "dataDir": str(paths["data_dir"]),
        "stateDir": str(paths["state_dir"]),
        "migratedFromPulse": bool(sentinel and sentinel.get("migratedAt")),
    }


def _find_antigravity_exe() -> Path | None:
    candidates: list[Path] = []
    if sys.platform == "win32":
        local = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))
        candidates.append(local / "Programs" / "antigravity" / "Antigravity.exe")
        candidates.append(Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Antigravity" / "Antigravity.exe")
    elif sys.platform == "darwin":
        candidates.append(Path("/Applications/Antigravity.app/Contents/MacOS/Antigravity"))
    else:
        candidates.extend([Path("/opt/Antigravity/antigravity"), Path("/usr/bin/antigravity")])
    for c in candidates:
        if c.is_file():
            return c
    return None


def cmd_launch(paths: dict[str, Path], *, relaunch: bool = False) -> dict:
    exe = _find_antigravity_exe()
    if not exe:
        return {"launched": False, "error": "Antigravity desktop executable not found"}
    args = [str(exe), "--remote-debugging-port=9222", "--remote-debugging-address=127.0.0.1"]
    proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return {"launched": True, "relaunch": relaunch, "pid": proc.pid, "executable": str(exe)}


def cmd_install_launcher(paths: dict[str, Path]) -> dict:
    launcher_dir = paths["state_dir"] / "launcher"
    launcher_dir.mkdir(parents=True, exist_ok=True)
    if sys.platform == "win32":
        script = launcher_dir / "launch-antigravity-debug.cmd"
        exe = _find_antigravity_exe()
        exe_str = str(exe) if exe else "%LOCALAPPDATA%\\Programs\\antigravity\\Antigravity.exe"
        script.write_text(
            f'@echo off\r\nstart "" "{exe_str}" --remote-debugging-port=9222 --remote-debugging-address=127.0.0.1\r\n',
            encoding="utf-8",
        )
    else:
        script = launcher_dir / "launch-antigravity-debug.sh"
        exe = _find_antigravity_exe()
        exe_str = str(exe) if exe else "antigravity"
        script.write_text(
            f'#!/usr/bin/env sh\nexec "{exe_str}" --remote-debugging-port=9222 --remote-debugging-address=127.0.0.1 "$@"\n',
            encoding="utf-8",
        )
        script.chmod(0o755)
    return {"launcherScript": str(script)}


def cmd_package(paths: dict[str, Path]) -> dict:
    dist_dir = SOURCE / "dist"
    dist_dir.mkdir(parents=True, exist_ok=True)
    manifest = _read_json_safe(SOURCE / "plugin.json") or {}
    version = manifest.get("version", "1.0.0")
    archive = dist_dir / f"{PLUGIN_ID}-{version}.zip"
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for entry in (*RUNTIME_ENTRIES, "manage.py", "package.json", "docs"):
            path = SOURCE / entry
            if not path.exists():
                continue
            if path.is_file():
                zf.write(path, path.relative_to(SOURCE).as_posix())
            else:
                for sub in path.rglob("*"):
                    if any(p in ("__pycache__", ".git", "node_modules") for p in sub.parts):
                        continue
                    if sub.is_file():
                        zf.write(sub, sub.relative_to(SOURCE).as_posix())
    return {"packaged": True, "archive": str(archive)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="manage.py", description="AGY PowerDashboard manager")
    sub = parser.add_subparsers(dest="command", required=True)

    p_install = sub.add_parser("install", help="Install plugin to ~/.gemini/config/plugins/agy-powerdashboard")
    p_install.add_argument("--migrate", action="store_true", help="Migrate data from legacy antigravity-pulse")
    p_install.add_argument("--with-launcher", action="store_true", help="Create debug launcher script")

    p_migrate = sub.add_parser("migrate", help="Non-destructively migrate antigravity-pulse data")
    p_migrate.add_argument("--force", action="store_true", help="Re-run migration even if sentinel exists")

    sub.add_parser("uninstall", help="Uninstall plugin runtime files (preserves user data)")
    sub.add_parser("status", help="Show installation and migration status")
    sub.add_parser("enable", help="Enable plugin in AGYPowerDashboard/settings.json")
    sub.add_parser("disable", help="Disable plugin in AGYPowerDashboard/settings.json")

    p_launch = sub.add_parser("launch", help="Launch Antigravity with loopback debug port")
    p_launch.add_argument("--relaunch", action="store_true", help="Relaunch Antigravity")

    sub.add_parser("install-launcher", help="Install debug launcher script")
    sub.add_parser("package", help="Build distributable zip archive")

    args = parser.parse_args(argv)
    paths = resolve_paths()

    if args.command == "install":
        out = cmd_install(paths, migrate=args.migrate, with_launcher=args.with_launcher)
    elif args.command == "migrate":
        out = cmd_migrate(paths, force=args.force)
    elif args.command == "uninstall":
        out = cmd_uninstall(paths)
    elif args.command == "status":
        out = cmd_status(paths)
    elif args.command == "enable":
        _update_plugin_settings(paths, enabled=True)
        out = {"enabled": True}
    elif args.command == "disable":
        _update_plugin_settings(paths, enabled=False)
        out = {"enabled": False}
    elif args.command == "launch":
        out = cmd_launch(paths, relaunch=args.relaunch)
    elif args.command == "install-launcher":
        out = cmd_install_launcher(paths)
    elif args.command == "package":
        out = cmd_package(paths)
    else:
        parser.error(f"Unknown command: {args.command}")
        return 2

    print(json.dumps(out, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
