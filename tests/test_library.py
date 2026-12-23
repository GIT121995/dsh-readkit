import contextlib
import io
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

    def test_interrupted_publish_leaves_original_unchanged(self):
        before = engine.library_snapshot(self.library)
        with patch.object(Path, "rename", side_effect=OSError("disk failure")):
            with self.assertRaises(OSError), contextlib.redirect_stdout(io.StringIO()):
                engine.cmd_ingest(self.ingest)
        self.assertEqual(before, engine.library_snapshot(self.library))

    def test_round_trip_with_notes_and_hidden_files(self):
        self.copy("backup", self.library, self.backup)
        self.copy("restore", self.backup, self.restored)
        self.assertEqual(engine.library_snapshot(self.library), engine.library_snapshot(self.restored))

    def test_corrupt_backup_is_rejected_before_restore(self):
        self.copy("backup", self.library, self.backup)
        (self.backup / "library/.readkit/learning.json").write_bytes(b"corrupt")
        with self.assertRaises(SystemExit):
            self.copy("restore", self.backup, self.restored)
        self.assertFalse(self.restored.exists())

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
