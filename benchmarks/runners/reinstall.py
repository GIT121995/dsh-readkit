"""Offline DSH package lifecycle. Pass a locally packed ReadKit tgz, optionally the DSH CLI path."""
from contextlib import contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tarfile
import tempfile

serve = runpy.run_path(str(Path(__file__).with_name("dsh-soak.py")))["serve"]


def snapshot(folder):
    return {f.relative_to(folder): sha256(f.read_bytes()).hexdigest() if f.is_file() else None
            for f in folder.rglob("*")}


def exercise(root, candidate, cli):
    home = root / "home"
    web = home / "profiles/web"
    plugin = web / "node_modules/dsh-readkit"
    web.mkdir(parents=True)
    (web / "package.json").write_text(json.dumps({
        "name": "dsh-profile-web", "private": True, "dependencies": {},
        "dsh": {"profile": {"bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"]}}
    }), encoding="utf8")
    (web / "cordis.yml").write_text("[]", encoding="utf8")
    env = dict(os.environ, DSH_HOME=str(home), CI="true", PNPM_HOME=str(root / "pnpm"),
               npm_config_offline="true", npm_config_ignore_scripts="true", PYTHONUTF8="1")

    def command(*args, cwd=root):
        return subprocess.check_output(args, cwd=cwd, env=env, encoding="utf8", timeout=90)

    def install(package):
        action = "remove" if package is None else "add"
        flags = ["--offline", "--ignore-scripts"] if package else []
        command("node", cli, "plugin", "--profile", "web", action, *flags,
                "--store-dir", root / "store", package or "dsh-readkit")
        profile = json.loads((web / "package.json").read_text("utf8"))
        bundles = profile["dsh"]["profile"]["bundles"]
        if not package:
            assert not plugin.exists() and "dsh-readkit" not in bundles
            print("removed", flush=True)
            return
        assert plugin.resolve().is_relative_to(root) and bundles.count("dsh-readkit") == 1
        with tarfile.open(package) as archive:
            for member in archive:
                if member.isfile():
                    file = plugin / member.name.removeprefix("package/")
                    assert file.resolve().is_relative_to(root)
                    assert file.read_bytes() == archive.extractfile(member).read(), member.name
        print("installed and compared", package.name, flush=True)

    def engine(*args):
        return command(sys.executable, "-B", "-S", plugin / "readkit/readkit.py", *args)

    @contextmanager
    def open_library(folder):
        # Use the minimal profile override shown in both installation guides.
        (web / "cordis.patch.yml").write_text(
            "- id: readkit\n  config:\n    library: " + json.dumps(folder.as_posix(), ensure_ascii=False) + "\n",
            encoding="utf8")
        with serve(root, cli, folder) as (_, request, _):
            yield request

    # First boot with only the shipped patch. No overrides, existing books
    # or user profile. Check the actual resolved pnpm path, not a guessed cwd.
    install(candidate)
    default = plugin.resolve() / "readkit/library"
    assert not default.exists()
    with serve(root, cli, default) as (_, api, _):
        shelf = api("books")
        assert shelf["inPackage"] and not shelf["readingUnavailable"]
        assert shelf["books"] == []
        assert api("scans")["jobs"] == []
    print("first boot: empty bundled library, in-package warning, no pending imports", flush=True)
    install(None)

    # The old package is reconstructed solely from the local release tag.
    source = root / "old"
    source.mkdir()
    subprocess.run(["git", "archive", "-o", root / "old.tar", "v0.6.0"], check=True)
    with tarfile.open(root / "old.tar") as archive:
        archive.extractall(source, filter="data")
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    packed = command(npm, "pack", "--ignore-scripts", "--offline", "--json", cwd=source)
    old = source / json.loads(packed)[0]["filename"]
    install(old)
    original, pre, working, post, rollback = [root / name for name in
        ("原书库", "before", "upgraded library", "after", "rollback")]
    book = original / "River"
    text = root / "River.txt"
    text.write_text("The river reaches the sea. " * 40, encoding="utf8")
    engine("ingest", text, "--out", original)
    (book / "notes").mkdir()
    (book / "notes/01.md").write_text("旧书笔记", encoding="utf8")
    state = dict(last=1, completed=[1], updated=100, mode="original", level="B2",
                 ratio=15, positions={"1": dict(ratio=.66, mode="original")})
    with open_library(original) as api:
        item, = api("books")["books"]
        api("reading", dict(id="River", readingKey=item["readingKey"], base=0, state=state))
        api("bookmarks", dict(id="River", no=1, offset=9))
        card = api("learning?action=vocab", dict(en="river", zh="河流"))["item"]
        review = api("learning?action=review", dict(id=card["id"], grade=3))["item"]
    initial = snapshot(original)
    engine("backup", original, pre)
    assert snapshot(pre / "library") == initial
    install(candidate)
    engine("restore", pre, working)
    assert snapshot(working) == initial
    print("upgrade from 0.6.0 verified", flush=True)

    def verify(api, revision):
        item, = api("books")["books"]
        assert item["reading"]["updated"] == revision
        assert item["reading"]["positions"]["1"]["ratio"] == (.66 if revision == 100 else .83)
        assert api("bookmarks?id=River")["bookmarks"][0]["offset"] == 9
        assert api("learning?action=vocab")["items"][0] == review
        assert "river" in api("chapter?id=River&no=1")["text"]
        return item

    # Read the original location before switching to the restored copy.
    with open_library(original) as api:
        assert not api("books")["inPackage"]
        verify(api, 100)
    assert snapshot(original) == initial
    print("existing external library recognized without migration", flush=True)
    with open_library(working) as api:
        item = verify(api, 100)
        state.update(updated=200, positions={"1": dict(ratio=.83, mode="original")})
        api("reading", dict(id="River", readingKey=item["readingKey"], base=100, state=state))
        verify(api, 200)
    upgraded = snapshot(working)
    assert initial != upgraded
    engine("backup", working, post)
    install(None)
    assert snapshot(working) == upgraded
    install(candidate)
    assert snapshot(working) == upgraded
    with open_library(working) as api:
        verify(api, 200)
    assert snapshot(working) == upgraded
    print("reinstall and newer progress verified", flush=True)
    install(old)
    engine("restore", pre, rollback)
    assert snapshot(rollback) == initial
    with open_library(rollback) as api:
        verify(api, 100)
    assert snapshot(original) == snapshot(rollback) == snapshot(pre / "library") == initial
    assert snapshot(working) == snapshot(post / "library") == upgraded
    print("rollback verified, both versions preserved", len(initial), len(upgraded), flush=True)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Verification requires assertions")
    binary = Path(sys.argv[2]) if len(sys.argv) > 2 else (
        Path(os.environ["APPDATA"]) / "npm/node_modules/@deepseek-ai/dsh/lib/bin.js")
    with tempfile.TemporaryDirectory(prefix="rk-install-") as tmp:
        exercise(Path(tmp).resolve(), Path(sys.argv[1]).resolve(), binary.resolve())
