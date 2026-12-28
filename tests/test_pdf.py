import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, call, patch

from readkit import readkit as engine


class ProgressiveTests(unittest.TestCase):
    def test_reuse_completed_pages_and_recompute_invalid_checkpoint(self):
        with TemporaryDirectory() as temp, patch.object(engine, "_scan", Path(temp)), \
                patch.object(engine, "_scan_total", 3, create=True), \
                patch.object(engine, "_windows_batch", side_effect=[["one"], [""], ["three"]]) as batch:
            self.assertEqual(engine._ocr_windows_pdf([1, 2, 3]), ["one", "", "three"])
            (Path(temp)/"windows-3.json").write_text("{")
            batch.reset_mock()
            batch.side_effect = [["new"]]
            self.assertEqual(engine._ocr_windows_pdf([1, 2, 3]), ["one", "", "new"])
            batch.assert_called_once_with([3])
            self.assertIsNone(engine._checkpoint("vision", 1))
            self.assertFalse(list(Path(temp).glob("*.part")))

    def test_queue_marker_does_not_reuse_missing_or_truncated_image(self):
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            marker = folder / "queued.json"
            image = folder / "first.png"
            payload = b"\x89PNG\r\n\x1a\npreview"
            marker.write_text(json.dumps(dict(total=2, imageBytes=len(payload))))
            self.assertFalse(engine._queued_preview(folder, 2))
            image.write_bytes(payload[:8])
            self.assertFalse(engine._queued_preview(folder, 2))
            image.write_bytes(payload)
            self.assertTrue(engine._queued_preview(folder, 2))
            self.assertFalse(engine._queued_preview(folder, 3))
            marker.write_text("{")
            self.assertFalse(engine._queued_preview(folder, 2))

    def test_changed_upload_cannot_reuse_page_text(self):
        with TemporaryDirectory() as temp, patch.object(engine, "_ingest") as ingest:
            job = Path(temp) / ".readkit/imports/job-123abc"
            job.mkdir(parents=True)
            pdf = job / "Scan.pdf"
            args = Mock(file=str(pdf), out=temp, progressive=True)
            (job / "scan.json").write_text(json.dumps(dict(name=pdf.name, id=job.name)))
            pdf.write_bytes(b"original")
            engine.cmd_ingest(args)
            pdf.write_bytes(b"modified")
            with self.assertRaisesRegex(ValueError, "PDF"):
                engine.cmd_ingest(args)
            ingest.assert_called_once_with(args)
            self.assertIsNone(engine._scan)

    def test_bounded_preview(self):
        module = Mock()
        page = Mock(rect=Mock(width=4000, height=8000))
        with patch.dict("sys.modules", pymupdf=module):
            engine._preview(page)
            module.Matrix.assert_called_once_with(.2, .2)


class PreviewTests(unittest.TestCase):
    def test_center_print_and_image_cleanup(self):
        module = Mock()
        page = Mock()
        page.rect.width = 540
        pix = page.get_pixmap.return_value
        pix.width = 90
        with patch.dict(engine.sys.modules, {"pymupdf": module}):
            for shade, keep_small in [(250, False), (255, False), (120, True)]:
                pix.samples = (bytes([100])*45 + bytes([shade]) + bytes([100])*44)*120
                self.assertEqual(engine._continuous_print(page), keep_small)
            page.get_pixmap.side_effect = ValueError("bad preview")
            with self.assertRaisesRegex(ValueError, "bad preview"):
                engine._continuous_print(page)
            self.assertEqual(module.TOOLS.store_shrink.call_args_list, [call(100)]*4)


class PdfTests(unittest.TestCase):
    def setUp(self):
        preview = patch.object(engine, "_continuous_print", return_value=True)
        self.printed = preview.start()
        self.addCleanup(preview.stop)

    def test_scans_with_gutters_or_faint_print_preserve_original_limit(self):
        doc = Mock(page_count=3)
        doc.__getitem__ = Mock(return_value=Mock(rect=Mock(width=540, height=740)))
        self.printed.side_effect = [True, False]
        self.assertEqual(engine._rapidocr_detection_limit(doc), 1280)
        self.assertEqual(self.printed.call_count, 2)

    def test_single_text_layer_and_lazy_ocr(self):
        page = Mock()
        page.rect.width = 600
        layer = page.get_textpage.return_value
        layer.extractBLOCKS.return_value = []
        layer.extractText.return_value = "Water flows down the hill. " * 10
        layer.extractDICT.return_value = {"blocks": []}
        doc = Mock(page_count=1)
        doc.__iter__ = Mock(return_value=iter([page]))
        doc.get_toc.return_value = []
        with patch.object(engine, "_ocr_pdf") as ocr:
            text, info = engine._extract_pdf(doc, 195)
        page.get_textpage.assert_called_once_with(flags=195)
        page.get_text.assert_not_called()
        layer.extractDICT.assert_called_once()
        ocr.assert_not_called()
        self.assertIn("Water flows", text)
        self.assertFalse(info["scanned"])

    def test_scan_with_missing_engine_retains_failure_reason(self):
        with patch.object(engine, "_ocr_engine_order", return_value=["rapidocr"]), \
             patch.object(engine, "_ocr_rapidocr_pdf", side_effect=ImportError("missing")):
            pages, info = engine._ocr_pdf(object())
        self.assertIsNone(pages)
        self.assertIn("missing", info["ocr_error"])

    def test_long_scan_reuses_one_engine_in_page_order(self):
        doc = Mock(page_count=12)
        doc.__getitem__ = Mock(return_value=Mock(rect=Mock(width=540, height=740)))
        doc.__iter__ = Mock(return_value=iter(range(12)))
        with patch.object(engine.os, "cpu_count", return_value=16), \
             patch.object(engine, "_rapidocr_create_engine") as create, \
             patch.object(engine, "_rapidocr_page_text", side_effect=lambda _, page: str(page)) as read:
            self.assertEqual(engine._ocr_rapidocr_pdf(doc), list(map(str, range(12))))
        create.assert_called_once_with(2, 1152)
        self.assertEqual([args.args for args in read.call_args_list],
                         [(create.return_value, page) for page in range(12)])

    def test_small_or_narrow_scan_retains_original_detector(self):
        doc = Mock(page_count=2)
        for w, h in [(180, 210), (540, 1450)]:
            doc.__getitem__ = Mock(side_effect=[Mock(rect=Mock(width=740, height=540)),
                                                Mock(rect=Mock(width=w, height=h))])
            self.assertIsNone(engine._rapidocr_detection_limit(doc))

    def test_detector_cap_only_overrides_detection(self):
        module = Mock()
        with patch.dict(engine.sys.modules, {"rapidocr": module}):
            engine._rapidocr_create_engine(2, None)
            defaults = module.RapidOCR.call_args.kwargs["params"]
            self.assertFalse(any(k.startswith("Det.") for k in defaults))
            engine._rapidocr_create_engine(2, 1152)
            self.assertEqual(module.RapidOCR.call_args.kwargs["params"], {
                **defaults, "Det.limit_type": "max", "Det.limit_side_len": 1152,
            })

    def test_ocr_restores_opencv_thread_count_after_failure(self):
        doc = Mock(page_count=1)
        doc.__getitem__ = Mock(return_value=Mock(rect=Mock(width=540, height=740)))
        doc.__iter__ = Mock(return_value=iter([1]))
        cv = Mock()
        cv.getNumThreads.return_value = 8
        with patch.dict(engine.sys.modules, {"cv2": cv}), \
             patch.object(engine, "_rapidocr_create_engine"), \
             patch.object(engine, "_rapidocr_page_text", side_effect=ValueError("bad page")):
            with self.assertRaisesRegex(RuntimeError, "bad page"):
                engine._ocr_rapidocr_pdf(doc)
        self.assertEqual(cv.setNumThreads.call_args_list, [call(1), call(8)])

    def test_empty_scan_does_not_load_models(self):
        with patch.object(engine, "_rapidocr_create_engine") as create:
            self.assertEqual(engine._ocr_rapidocr_pdf(Mock(page_count=0)), [])
        create.assert_not_called()

    def test_ocr_split_columns_keep_internal_order_and_reject_ambiguous_layouts(self):
        text = [str(i) + "山谷中的河流缓缓穿过村庄" for i in range(12)]
        def box(x, y):
            return [(x, y), (x+170, y), (x+170, y+20), (x, y+20)]
        boxes = [box(30 if i%2 == 0 else 290, i//2*35) for i in range(12)]
        reorder = engine._ocr_reading_order
        self.assertEqual(reorder(text, boxes, 500), text[::2] + text[1::2])
        for other in (None, boxes[:-1], [box(120, 0)] + boxes[1:],
                      [box(76 if i%2 == 0 else 255, i//2*35) for i in range(12)],
                      [box(30, i*35) for i in range(12)],
                      [box(30 if i%2 == 0 else 290, i//2*35 + i%2*400) for i in range(12)]):
            self.assertEqual(reorder(text, other, 500), text)
        self.assertEqual(reorder(["短"]*12, boxes, 500), ["短"]*12)

    def test_rapidocr_keeps_rgb_pixels_in_bgr_order(self):
        try:
            import pymupdf
            import cv2
            import numpy as np
        except ImportError:
            self.skipTest("optional RapidOCR image libraries missing")
        page = Mock()
        pix = page.get_pixmap.return_value
        pix.width, pix.height = 2, 1
        pix.samples_mv = memoryview(bytes([255, 5, 0, 2, 6, 200]))
        recognize = Mock(return_value=Mock(txts=["first", "second"]))
        with patch.object(pymupdf, "TOOLS") as tools:
            self.assertEqual(engine._rapidocr_page_text(recognize, page), "first\nsecond")
            tools.store_shrink.assert_called_once_with(100)
        image, = recognize.call_args.args
        np.testing.assert_array_equal(image, [[[0, 5, 255], [200, 6, 2]]])
        pix.tobytes.assert_not_called()
