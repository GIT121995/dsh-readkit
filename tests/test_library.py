import contextlib
import io
import subprocess
import sys
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path
from unittest.mock import patch

from readkit import readkit as engine


class LibraryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.library = self.root / "library"
        self.backup = self.root / "backup"
        self.restored = self.root / "restored"
        self.src = self.root / "示例.txt"
        self.src.write_text("A simple paragraph. " * 80, encoding="utf-8")
        self.ingest = Namespace(file=self.src, out=self.library, min_chars=800,
                                max_chars=60000, report_id=False)
        with contextlib.redirect_stdout(io.StringIO()):
            self.book = engine.cmd_ingest(self.ingest)
        self.notes = self.book / "notes"
        self.notes.mkdir()
        (self.notes / "01.md").write_text("我的笔记", encoding="utf-8")
        (self.library / ".readkit" / "learning.json").write_text("{}", encoding="utf-8")

    def copy(self, cmd, source, destination):
        with contextlib.redirect_stdout(io.StringIO()):
            engine.cmd_copy_library(Namespace(cmd=cmd, source=source, destination=destination))

    def test_publish_restores_body_when_manifest_replacement_fails(self):
        body = self.root / 'chapter.md'
        manifest = self.root / 'manifest.json'
        body.write_bytes(b'old body')
        manifest.write_bytes(b'old manifest')
        replace = engine.os.replace

        def fail_manifest(src, dest):
            if dest == manifest:
                raise OSError('manifest unavailable')
            replace(src, dest)

        with patch.object(engine.os, 'replace', side_effect=fail_manifest):
            with self.assertRaises(OSError):
                engine.publish_files({body: b'new body', manifest: b'new manifest'})
        self.assertEqual(body.read_bytes(), b'old body')
        self.assertEqual(manifest.read_bytes(), b'old manifest')
        body.unlink()
        with patch.object(engine.os, 'replace', side_effect=fail_manifest):
            with self.assertRaises(OSError):
                engine.publish_files({body: b'first body', manifest: b'new manifest'})
        self.assertFalse(body.exists())

    def test_publish_checks_both_versions_before_replacing_ready_translation(self):
        source = next((self.book / 'chapters').glob('*.md'))
        translation = self.root / 'zh.md'
        translation.write_text('# 中文标题\n\n译文', encoding='utf-8')
        args = Namespace(action='publish', book=self.book, chapter='1', file=translation)
        with contextlib.redirect_stdout(io.StringIO()):
            engine.cmd_translate(args)
        target = self.book / 'translations' / 'zh' / source.name
        manifest = target.parent / '00_translation.json'
        previous = manifest.read_bytes()
        args.expect_target_version = engine.sha256_path(target)
        args.expect_source_hash = engine.sha256_path(source)
        target.write_bytes(b'updated by reader')
        with self.assertRaisesRegex(SystemExit, '译文已变化'):
            engine.cmd_translate(args)
        args.expect_target_version = engine.sha256_path(target)
        source.write_bytes(b'new source with same paragraph count')
        with self.assertRaisesRegex(SystemExit, '原文已变化'):
            engine.cmd_translate(args)
        self.assertEqual(target.read_bytes(), b'updated by reader')
        self.assertEqual(manifest.read_bytes(), previous)

    def test_interrupted_publish_leaves_original_unchanged(self):
        before = engine.library_snapshot(self.library)
        with patch.object(Path, "rename", side_effect=OSError("disk failure")):
            with self.assertRaises(OSError), contextlib.redirect_stdout(io.StringIO()):
                engine.cmd_ingest(self.ingest)
        self.assertEqual(before, engine.library_snapshot(self.library))

    def test_round_trip_with_notes_and_hidden_files(self):
        history = self.book / ".readkit" / "retell" / "1-example.json"
        history.parent.mkdir(parents=True)
        history.write_text('[{"text":"复述","saved":1}]', encoding="utf-8")
        self.copy("backup", self.library, self.backup)
        self.copy("restore", self.backup, self.restored)
        self.assertEqual(engine.library_snapshot(self.library), engine.library_snapshot(self.restored))

    def test_process_exit_during_backup_and_restore(self):
        # Exit without finally blocks. Neither a copied staging tree nor a
        # complete destination may be mistaken for a partially restored book.
        script = """
import os, sys
from pathlib import Path
from argparse import Namespace
from readkit import readkit as engine
mode, source, dest, point = sys.argv[1:]
copy, rename = engine.shutil.copytree, Path.rename
def copying(src, dst, *args, **kwargs):
    result = copy(src, dst, *args, **kwargs)
    if point == 'copy':
        os._exit(71)
    return result
def publishing(src, dst):
    if point == 'before':
        os._exit(71)
    result = rename(src, dst)
    if point == 'after':
        os._exit(71)
    return result
engine.shutil.copytree, Path.rename = copying, publishing
engine.cmd_copy_library(Namespace(cmd=mode, source=source, destination=dest))
"""
        self.copy("backup", self.library, self.backup)
        original = engine.library_snapshot(self.library)
        archived = engine.library_snapshot(self.backup)
        for mode, source in [("backup", self.library), ("restore", self.backup)]:
            for point in ["copy", "before", "after"]:
                with self.subTest(mode=mode, point=point):
                    dest = self.root / (mode + "-" + point)
                    child = subprocess.run([sys.executable, "-B", "-c", script, mode, source, dest, point],
                                           cwd=Path(__file__).resolve().parents[1], timeout=20)
                    self.assertEqual(child.returncode, 71)
                    if point == "after":
                        with self.assertRaises(SystemExit):
                            self.copy(mode, source, dest)
                    else:
                        self.assertFalse(dest.exists())
                        self.copy(mode, source, dest)
                    expected = archived if mode == "backup" else original
                    self.assertEqual(engine.library_snapshot(dest), expected)
                    self.assertEqual(engine.library_snapshot(self.library), original)
                    self.assertEqual(engine.library_snapshot(self.backup), archived)

    def test_destination_created_during_copy_is_preserved(self):
        self.copy("backup", self.library, self.backup)
        original = engine.library_snapshot(self.backup)
        copy = engine.shutil.copytree

        def concurrent(source, dest, *args, **kwargs):
            result = copy(source, dest, *args, **kwargs)
            if source == self.backup.resolve() / "library":
                self.restored.mkdir()
                (self.restored / "note").write_bytes(b"other writer")
            return result

        with patch.object(engine.shutil, "copytree", side_effect=concurrent):
            with self.assertRaises(SystemExit):
                self.copy("restore", self.backup, self.restored)
        self.assertEqual((self.restored / "note").read_bytes(), b"other writer")
        self.assertEqual(list(self.restored.iterdir()), [self.restored / "note"])
        self.assertEqual(engine.library_snapshot(self.backup), original)

    def test_corrupt_backup_is_rejected_before_restore(self):
        self.copy("backup", self.library, self.backup)
        (self.backup / "library/.readkit/learning.json").write_bytes(b"corrupt")
        with self.assertRaises(SystemExit):
            self.copy("restore", self.backup, self.restored)
        self.assertFalse(self.restored.exists())

    def test_restore_copy_failure_is_retryable_and_keeps_source(self):
        self.copy("backup", self.library, self.backup)
        original = engine.library_snapshot(self.backup)

        def interrupted(source, dest, **kwargs):
            dest.mkdir()
            (dest / "partial").write_bytes(b"partial")
            raise OSError("simulated interruption")

        with patch.object(engine.shutil, "copytree", side_effect=interrupted):
            with self.assertRaisesRegex(OSError, "simulated interruption"):
                self.copy("restore", self.backup, self.restored)
        self.assertFalse(self.restored.exists())
        self.assertEqual(original, engine.library_snapshot(self.backup))
        self.copy("restore", self.backup, self.restored)
        self.assertEqual(engine.library_snapshot(self.library), engine.library_snapshot(self.restored))

    def test_backup_does_not_publish_a_snapshot_changed_while_copying(self):
        copytree = engine.shutil.copytree

        def change_after_copy(source, dest, *args, **kwargs):
            result = copytree(source, dest, *args, **kwargs)
            if source == self.library.resolve():
                (self.notes / "01.md").write_bytes(b"concurrent edit")
            return result

        with patch.object(engine.shutil, "copytree", side_effect=change_after_copy):
            with self.assertRaisesRegex(SystemExit, "复制期间"):
                self.copy("backup", self.library, self.backup)
        self.assertFalse(self.backup.exists())
        self.assertEqual((self.notes / "01.md").read_bytes(), b"concurrent edit")
        self.copy("backup", self.library, self.backup)
        self.copy("restore", self.backup, self.restored)
        self.assertEqual(engine.library_snapshot(self.library), engine.library_snapshot(self.restored))

    def test_existing_library_cannot_be_overwritten(self):
        self.copy("backup", self.library, self.backup)
        before = engine.library_snapshot(self.library)
        with self.assertRaises(SystemExit):
            self.copy("restore", self.backup, self.library)
        self.assertEqual(before, engine.library_snapshot(self.library))

    def test_nested_backup_rejected(self):
        with self.assertRaises(SystemExit):
            self.copy("backup", self.library, self.library / "backup")

    def test_noncanonical_parent_is_not_a_link(self):
        alias = self.library / ".." / "library"
        self.assertEqual(engine.library_snapshot(alias), engine.library_snapshot(self.library.resolve()))

    def test_link_inside_library_is_rejected(self):
        try:
            (self.notes / "linked.txt").symlink_to(self.src)
        except OSError as error:
            self.skipTest(f"Creating symlinks unavailable: {error}")
        with self.assertRaises(SystemExit):
            self.copy("backup", self.library, self.backup)
        self.assertFalse(self.backup.exists())

    def test_copy_rejects_linked_source_root(self):
        link = self.root / "source-link"
        if engine.os.name == "nt":
            result = engine.subprocess.run(["node", "-e",
                "require('node:fs').symlinkSync(process.argv[1], process.argv[2], 'junction')",
                self.library, link], capture_output=True)
            if result.returncode and b"EPERM" in result.stderr:
                self.skipTest("Creating junctions unavailable")
            result.check_returncode()
        else:
            link.symlink_to(self.library, target_is_directory=True)
        with self.assertRaises(SystemExit):
            self.copy("backup", link, self.backup)
        self.assertFalse(self.backup.exists())

    def test_copy_detects_source_changes_and_disk_failures(self):
        original = engine.shutil.copytree
        note = self.notes / "01.md"

        def change_after_copy(*args, **kwargs):
            result = original(*args, **kwargs)
            note.write_text("第二版", encoding="utf8")
            return result

        with patch.object(engine.shutil, "copytree", side_effect=change_after_copy):
            with self.assertRaises(SystemExit):
                self.copy("backup", self.library, self.backup)
        self.assertFalse(self.backup.exists())
        self.assertEqual(note.read_text("utf8"), "第二版")
        self.copy("backup", self.library, self.backup)
        before = engine.library_snapshot(self.backup)
        with patch.object(Path, "rename", side_effect=OSError("disk error")):
            with self.assertRaises(OSError):
                self.copy("restore", self.backup, self.restored)
        self.assertFalse(self.restored.exists())
        self.assertEqual(before, engine.library_snapshot(self.backup))
