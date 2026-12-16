"""Make the web copies of the Learn class videos (docs/learn.md, "Class videos").

The finished lessons are large local files that are never put in this public repository or on the public site. This
reads them and writes smaller copies, with their captions, in the folder layout the private `learn-videos` bucket
uses (migration 068):

    <out>/<class id>/<lesson id>.mp4      .es.mp4      .en.vtt      .es.vtt

The originals are only read. A copy that is already newer than its original is skipped, so a stopped run resumes.

    python scripts/prepare_course_videos.py --src C:/AI/taxacq-courses/final --src D:/.../final --out C:/AI/taxacq-courses/web

A source folder named like a class (public/learn.json "paid") belongs to that class; a state's own series (fl-laft,
wy-tax-sale, ...) belongs to state-deep-dives; learn-* are the free tutorials and are skipped. Needs ffmpeg.
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
MAX_BYTES = 45 * 1024 * 1024        # under Supabase's default 50 MB upload limit


def class_ids() -> list[str]:
    return [p["id"] for p in json.loads((REPO / "public" / "learn.json").read_text(encoding="utf-8"))["paid"]]


def class_of(folder: str, classes: list[str]) -> str | None:
    """The class a source folder's lessons belong to, or None for the free tutorials."""
    if folder.startswith("learn-"):
        return None
    return folder if folder in classes else "state-deep-dives"


def jobs(sources: list[Path], out: Path) -> list[tuple[Path, Path]]:
    classes, found = class_ids(), []
    for src in sources:
        for folder in sorted(p for p in src.iterdir() if p.is_dir()):
            cid = class_of(folder.name, classes)
            if not cid:
                continue
            for f in sorted(folder.iterdir()):
                if f.is_file() and re.fullmatch(r"[a-z][a-z0-9-]+(\.es)?\.mp4|[a-z][a-z0-9-]+\.(en|es)\.vtt", f.name):
                    found.append((f, out / cid / f.name))
    return found


def convert(job: tuple[Path, Path], crf: int = 27) -> str:
    src, dst = job
    if dst.exists() and dst.stat().st_mtime >= src.stat().st_mtime:
        return "kept"
    dst.parent.mkdir(parents=True, exist_ok=True)
    if src.suffix == ".vtt":
        shutil.copyfile(src, dst)
        return "caption"
    tmp = dst.with_name(dst.name + ".part.mp4")
    for quality in (crf, crf + 4, crf + 8):
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(src), "-map", "0:v:0", "-map", "0:a:0", "-c:v", "libx264",
                        "-preset", "medium", "-crf", str(quality), "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
                        "-movflags", "+faststart", str(tmp)], check=True, stdin=subprocess.DEVNULL)
        if tmp.stat().st_size <= MAX_BYTES:
            break
    else:
        tmp.unlink()
        raise RuntimeError(f"{src.name}: still over {MAX_BYTES} bytes")
    tmp.replace(dst)
    return "video"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--src", action="append", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    if REPO in a.out.resolve().parents or a.out.resolve() == REPO:
        print("The output folder must be outside the repository (it is public).", file=sys.stderr)
        return 2
    todo = jobs(a.src, a.out)
    if a.dry_run:
        for s, d in todo:
            print(s, "->", d)
        return 0
    counts: dict[str, int] = {}
    with ThreadPoolExecutor(max_workers=max(1, a.workers)) as pool:
        for (s, _), what in zip(todo, pool.map(convert, todo)):
            counts[what] = counts.get(what, 0) + 1
            print(what, s.name, flush=True)
    print(counts)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
