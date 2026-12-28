import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from readkit import readkit as engine


# Only the disposable child changes os.replace, then exits without cleanup.
CHILD = """
import os, sys
from pathlib import Path
from readkit import readkit as engine
root, stop, *names = sys.argv[1:]
replace = os.replace
def interrupt(src, dest):
    replace(src, dest)
    if Path(dest) == Path(root) / stop:
        os._exit(71)
os.replace = interrupt
engine.publish_files({Path(root)/name: ('new '+name).encode() for name in names})
"""


class PublicationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def crash(self, directory, stop, names):
        proc = subprocess.run([sys.executable, "-c", CHILD, directory, stop, *names], timeout=20)
        self.assertEqual(proc.returncode, 71)

    def test_restored_journal_keeps_its_commit_point_in_another_library(self):
        for names in (["01.md", "_glossary.md", "00_translation.json"], ["index.html", "meta.json"]):
            for stop in names:
                with self.subTest(stop=stop), tempfile.TemporaryDirectory() as tmp:
                    root = Path(tmp)
                    source, archive, target = (root / name for name in ("source", "archive", "target"))
                    rel = "Book/translations/zh" if names[0] == "01.md" else "Book/illustrated/01-v1"
                    folder = source / rel
                    folder.mkdir(parents=True)
                    (source / "Book/00_meta.json").write_bytes(b"{}")
                    for name in names:
                        (folder / name).write_bytes(("old " + name).encode())
                    self.crash(folder, stop, names)
                    interrupted = engine.library_snapshot(source)
                    for action, src, dest in [("backup", source, archive), ("restore", archive, target)]:
                        subprocess.run([sys.executable, "-B", "-S", engine.__file__, action, src, dest],
                                       stdout=subprocess.DEVNULL, check=True, timeout=20)
                    self.assertEqual(engine.library_snapshot(target), interrupted)
                    prefix = "new " if stop == names[-1] else "old "
                    for _ in range(2):
                        engine.recover_publication(target / rel)
                        self.assertEqual({f.name: f.read_bytes() for f in (target / rel).iterdir()},
                                         {name: (prefix + name).encode() for name in names})
                    self.assertEqual(engine.library_snapshot(source), interrupted)
                    self.assertEqual(engine.library_snapshot(archive / "library"), interrupted)

    def test_release_does_not_remove_or_report_failure_for_next_owner(self):
        lock = self.root / ".edition-write-v1"
        unlink = Path.unlink

        def handoff(token, **kwargs):
            unlink(token, **kwargs)
            if token.parent == lock:
                lock.rmdir()
            lock.mkdir()
            (lock / "next-owner").write_bytes(b"held")

        with patch.object(Path, "unlink", handoff):
            engine.edition_command(SimpleNamespace(book=self.root, func=lambda _: None))
        self.assertEqual((lock / "next-owner").read_bytes(), b"held")

    def test_translation_read_recovers_interrupted_glossary_and_body(self):
        folder = self.root / "translations/zh"
        folder.mkdir(parents=True)
        names = ["01.md", "_glossary.md", "00_translation.json"]
        for name in names:
            (folder / name).write_bytes(b'{"chapters":{}}')
        self.crash(folder, "_glossary.md", names)
        engine.load_translation_manifest(self.root)
        for name in names:
            self.assertEqual((folder / name).read_bytes(), b'{"chapters":{}}')

    def test_illustration_read_recovers_interrupted_html(self):
        folder = self.root / "illustrated/01-v1"
        folder.mkdir(parents=True)
        (folder / "index.html").write_bytes(b"original")
        (folder / "meta.json").write_bytes(b'{"status":"ready"}')
        self.crash(folder, "index.html", ["index.html", "meta.json"])
        engine.illustration_meta(self.root, "01-v1")
        self.assertEqual((folder / "index.html").read_bytes(), b"original")

    def test_commit_survives_exit_after_manifest_move(self):
        names = ["index.html", "meta.json"]
        self.crash(self.root, "meta.json", names)
        engine.recover_publication(self.root)
        for name in names:
            self.assertEqual((self.root / name).read_bytes(), ("new " + name).encode())
        self.assertFalse((self.root / ".publish-v1").exists())

    def test_first_publication_rolls_back_without_prior_body(self):
        self.crash(self.root, "01.md", ["01.md", "00_translation.json"])
        engine.recover_publication(self.root)
        self.assertFalse((self.root / "01.md").exists())

    def test_external_edits_block_recovery_and_keep_original(self):
        body = self.root / "01.md"
        body.write_bytes(b"original")
        self.crash(self.root, "01.md", ["01.md", "00_translation.json"])
        body.write_bytes(b"reader edit")
        with self.assertRaises(SystemExit):
            engine.recover_publication(self.root)
        self.assertEqual(body.read_bytes(), b"reader edit")
        self.assertEqual((self.root / ".publish-v1/old0").read_bytes(), b"original")

    def test_offline_host_reads_previous_version_without_rewriting(self):
        for name, manifest in [("01.md", "00_translation.json"), ("index.html", "meta.json")]:
            body = self.root / name
            body.write_bytes(b"original")
            self.crash(self.root, name, [name, manifest])
            js = """import { publishedBytes } from './publication.js'
const data = await publishedBytes(process.argv[1])
process.stdout.write(data)"""
            output = subprocess.check_output(["node", "--input-type=module", "-e", js, body])
            self.assertEqual(output, b"original")
            self.assertTrue((self.root / ".publish-v1").exists())
            engine.recover_publication(self.root)

    def test_restart_can_continue_a_second_interruption_during_rollback(self):
        names = ["01.md", "_glossary.md", "00_translation.json"]
        for name in names:
            (self.root / name).write_bytes(b"old")
        self.crash(self.root, "_glossary.md", names)
        self.crash(self.root, "01.md", names)
        engine.recover_publication(self.root)
        self.assertEqual(sorted(p.name for p in self.root.iterdir()), sorted(names))
        for name in names:
            self.assertEqual((self.root / name).read_bytes(), b"old")

    def test_preflight_checks_both_bodies_before_rollback(self):
        names = ["01.md", "_glossary.md", "00_translation.json"]
        for name in names:
            (self.root / name).write_bytes(b"old")
        self.crash(self.root, "_glossary.md", names)
        (self.root / "_glossary.md").write_bytes(b"external")
        with self.assertRaises(SystemExit):
            engine.recover_publication(self.root)
        self.assertEqual((self.root / "01.md").read_bytes(), b"new 01.md")
        self.assertEqual((self.root / ".publish-v1/old0").read_bytes(), b"old")

    def test_preflight_preserves_corrupt_commit_and_unrelated_files(self):
        self.crash(self.root, "index.html", ["index.html", "meta.json"])
        job = self.root / ".publish-v1"
        marker = job / "commit"
        current = marker.read_bytes()
        marker.write_bytes(b"partial")
        with self.assertRaises(SystemExit):
            engine.recover_publication(self.root)
        self.assertEqual(marker.read_bytes(), b"partial")
        marker.write_bytes(current)
        unknown = job / "note.md"
        unknown.write_bytes(b"keep")
        with self.assertRaises(SystemExit):
            engine.recover_publication(self.root)
        self.assertEqual(unknown.read_bytes(), b"keep")
        unknown.unlink()
        engine.recover_publication(self.root)
        self.assertFalse((self.root / "index.html").exists())

    def test_committed_edit_blocks_cleanup_without_overwriting(self):
        body = self.root / "01.md"
        body.write_bytes(b"old")
        self.crash(self.root, "00_translation.json", ["01.md", "00_translation.json"])
        body.write_bytes(b"newer")
        with self.assertRaises(SystemExit):
            engine.recover_publication(self.root)
        self.assertEqual(body.read_bytes(), b"newer")
        self.assertEqual((self.root / ".publish-v1/old0").read_bytes(), b"old")

    def test_changed_manifest_blocks_rollback(self):
        self.crash(self.root, "index.html", ["index.html", "meta.json"])
        (self.root / "meta.json").write_bytes(b"external")
        with self.assertRaises(SystemExit):
            engine.recover_publication(self.root)
        self.assertEqual((self.root / "meta.json").read_bytes(), b"external")
        self.assertTrue((self.root / ".publish-v1").is_dir())


class PublicationRenameTests(unittest.TestCase):
    @unittest.skipUnless(os.name == "nt", "Windows sharing semantics")
    def test_live_handle_then_release(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "stage"
            source.mkdir()
            target = Path(tmp) / ".publish-v1"
            file = source / "commit"
            file.write_bytes(b"original")
            with file.open("rb") as held:
                with self.assertRaises(PermissionError):
                    source.rename(target)
                with patch.object(engine.time, "sleep", side_effect=lambda _: held.close()) as pause:
                    engine._rename_publication(source, target)
                    pause.assert_called()
            self.assertEqual((target / "commit").read_bytes(), b"original")

    def test_retry_limit_and_conflict(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "stage"
            source.mkdir()
            target = Path(tmp) / ".publish-v1"
            busy = PermissionError("busy")
            busy.winerror = 32
            with patch.object(Path, "rename", side_effect=busy) as move, patch.object(engine.time, "sleep") as pause:
                with self.assertRaises(PermissionError):
                    engine._rename_publication(source, target)
                self.assertEqual(move.call_count, 6)
                self.assertEqual(pause.call_count, 5)
                target.mkdir()
                (target / "commit").write_bytes(b"other")
                with self.assertRaises(PermissionError):
                    engine._rename_publication(source, target)
                self.assertEqual(move.call_count, 7)
                self.assertEqual((target / "commit").read_bytes(), b"other")
                move.side_effect = FileNotFoundError()
                with self.assertRaises(FileNotFoundError):
                    engine._rename_publication(source, Path(tmp) / "new")
                self.assertEqual(move.call_count, 8)

    def test_transient_rename_at_each_publication_boundary(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            body, manifest = folder / "index.html", folder / "meta.json"
            body.write_bytes(b"old")
            manifest.write_bytes(b"{}")
            move = Path.rename
            attempts = []

            def intermittent(source, target):
                attempts.append(target.name)
                if len(attempts) in (1, 3):
                    busy = PermissionError("sharing violation")
                    busy.winerror = 5
                    raise busy
                return move(source, target)

            with patch.object(Path, "rename", intermittent):
                engine.publish_files({body: b"new", manifest: b'{"status":"ready"}'})
            self.assertEqual(len(attempts), 4)
            self.assertEqual(body.read_bytes(), b"new")
            self.assertEqual(manifest.read_bytes(), b'{"status":"ready"}')
            self.assertEqual(set(folder.iterdir()), {body, manifest})
