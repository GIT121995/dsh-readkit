"""Interrupt removal in a disposable DSH profile on either side of commit."""
import http.client
import json
import os
from pathlib import Path
import runpy
import sys
import tempfile

dsh = runpy.run_path(str(Path(__file__).with_name("dsh-soak.py")))
cli = Path(os.environ["APPDATA"]) / "npm/node_modules/@deepseek-ai/dsh/lib/bin.js"


def interrupt(request, host):
    try:
        request("remove?id=book0", {})
    except (http.client.RemoteDisconnected, ConnectionError):
        pass
    else:
        raise AssertionError("The test host did not exit at the selected boundary")
    host.wait(timeout=20)


def tree(folder):
    return {p.relative_to(folder): p.read_bytes() for p in folder.rglob("*") if p.is_file()}


def arm(module, source, boundary):
    # Only the module extracted into this temporary directory is edited.
    assert source.count(boundary) == 1
    module.write_bytes(source.replace(boundary, boundary + b" process.exit(71);"))


def check_shelf(request, ids):
    shelf = request("books")
    assert not shelf.get("readingUnavailable")
    rows = {b["id"]: b for b in shelf["books"]}
    for name in ids:
        assert rows[name]["reading"]["last"] == 2
        assert rows[name]["reading"]["positions"]["2"]["ratio"] == .4
        assert request(f"chapter?id={name}&no=2")["text"].endswith("needle " + name + " 2")
    return rows


with tempfile.TemporaryDirectory(prefix="rk-restart-") as tmp:
    root = Path(tmp)
    library = dsh["prepare"](root, Path(sys.argv[1]).resolve())
    module = root / "home/profiles/web/node_modules/dsh-readkit/removal.js"
    original = module.read_bytes()
    job = library / ".readkit/removal-v1"
    names = ("book0", "book1")
    arm(module, original, b"await rename(path.join(job, name + '.next'), path.join(root, name));")
    with dsh["serve"](root, cli, library) as (host, request, _):
        for book in request("books")["books"]:
            name = book["id"]
            if name not in names:
                continue
            request("reading", dict(id=name, readingKey=book["readingKey"], base=0,
                    state=dict(last=2, updated=10, positions={"2": dict(mode="original", ratio=.4)},
                               completed=[1], mode="original", ratio=15, level="B2")))
            chapter = request(f"chapter?id={name}&no=2")
            request("retell", dict(id=name, no=2, sourceHash=chapter["sourceHash"],
                                   action="save", base=0, text="保留复述 " + name))
        check_shelf(request, names)
        before = tree(library)
        interrupt(request, host)
    assert (job / "pending").is_file() and not (job / "book").exists()
    assert (library / ".readkit/reading.json").read_bytes() != before[Path(".readkit/reading.json")]
    arm(module, original, b"await rename(dir, path.join(job, 'book'));")
    with dsh["serve"](root, cli, library) as (host, request, _):
        assert len(check_shelf(request, names)) == 12
        assert tree(library) == before
        print("restart before commit: full tree restored", flush=True)
        interrupt(request, host)
    assert (job / "book").is_dir() and not (library / "book0").exists()
    module.write_bytes(original)
    with dsh["serve"](root, cli, library) as (_, request, _):
        rows = check_shelf(request, ["book1"])
        assert "book0" not in rows and len(rows) == 11 and not job.exists()
        assert len(json.loads((library / ".readkit/reading.json").read_bytes())["books"]) == 1
        for name, data in before.items():
            if name.parts[0] != "book0" and name != Path(".readkit/reading.json"):
                assert (library / name).read_bytes() == data
        print("restart after commit: journal cleared, other books and records intact", flush=True)
