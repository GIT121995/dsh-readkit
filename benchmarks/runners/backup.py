"""Compare offline backups against 1fc2c7a with a synthetic 64 MiB file."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

import psutil


def run(script, src, dest):
    start = time.perf_counter()
    peak = 0
    with subprocess.Popen([sys.executable, script, "backup", src, dest],
                          stdout=subprocess.DEVNULL) as proc:
        worker = psutil.Process(proc.pid)
        while proc.poll() is None:
            try:
                mem = worker.memory_info()
                peak = max(peak, getattr(mem, "peak_wset", mem.rss))
            except psutil.NoSuchProcess:
                break
            time.sleep(.01)
    assert proc.returncode == 0
    print(dest.name, round((time.perf_counter()-start)*1000), "ms", round(peak/2**20, 1), "MiB", flush=True)
    return json.loads((dest / "manifest.json").read_text("utf8"))


with TemporaryDirectory() as tmp:
    root = Path(tmp)
    old = root / "base.py"
    old.write_bytes(subprocess.check_output(["git", "show", "1fc2c7a:readkit/readkit.py"]))
    src = root / "library"
    (src / ".readkit").mkdir(parents=True)
    with (src / "large.bin").open("wb") as f:
        for i in range(64):
            f.write(bytes([i]) * 2**20)
    for i in range(3):
        with TemporaryDirectory(dir=root) as out:
            a = run(old, src, Path(out) / "base")
            b = run("readkit/readkit.py", src, Path(out) / "current")
            assert a == b
