"""MkDocs hook that syncs root `assets/` into `docs/assets/` before build without duplicating files in Git."""

import shutil
from pathlib import Path


def on_pre_build(config):
    root = Path(__file__).resolve().parents[1]
    src = root / "assets"
    dst = root / "docs" / "assets"
    if src.exists():
        dst.mkdir(parents=True, exist_ok=True)
        for item in src.iterdir():
            if item.is_file():
                target = dst / item.name
                if not target.exists() or item.stat().st_mtime > target.stat().st_mtime:
                    shutil.copy2(item, target)
