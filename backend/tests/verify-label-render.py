"""Independently inspect optional PDFs emitted by tests/labels.test.ts."""
from pathlib import Path

import cv2
import numpy as np
import pymupdf
from PIL import Image

REVIEW = Path(__file__).resolve().parents[2] / ".local" / "phase10-pdf-review"
DIMENSIONS = {
    "A4": (595.2756, 841.8898),
    "THERMAL_4X6": (288, 432),
    "THERMAL_100X150": (283.4646, 425.1969),
    "THERMAL_DEVANAGARI": (288, 432),
}
INTERNAL_REFERENCE = "brajmart-shipment:a9026ca2-b527-4b23-b2f1-a2b35a7ca66e"
COMMON_TEXT = (
    "MERCHANT-BRANDED SHIPPING LABEL", "110001", "COD INR 245.50",
    "PHASE10-PRINT-FIXTURE", "LOCAL-FIXTURE-AWB", "Internal shipment QR",
    "Not an official courier label",
)
LATIN_TEXT = ("Samira Kumar", "18 West Market Road", "New Delhi", "Cotton set", "Quantity 3")

for stem, (width, height) in DIMENSIONS.items():
    with pymupdf.open(REVIEW / f"{stem}.pdf") as document:
        assert not document.is_encrypted and document.page_count == 1, stem
        page = document[0]
        assert abs(page.rect.width - width) < 0.03 and abs(page.rect.height - height) < 0.03, stem
        text = page.get_text()
        for value in COMMON_TEXT + (() if stem.endswith("DEVANAGARI") else LATIN_TEXT):
            assert value in text, (stem, value)
        assert "9876543210" not in text and "courier-fixture" not in text, stem
        assert page.first_annot is None and not page.get_links(), stem
        for x0, y0, x1, y1, *_ in page.get_text("blocks"):
            assert 5 < x0 < x1 < page.rect.width - 5 and 5 < y0 < y1 < page.rect.height - 5, stem

        raster = page.get_pixmap(matrix=pymupdf.Matrix(3, 3), alpha=False)
        pixels = np.frombuffer(raster.samples, dtype=np.uint8).reshape(raster.height, raster.width, raster.n)
        qr, _, _ = cv2.QRCodeDetector().detectAndDecode(cv2.cvtColor(pixels, cv2.COLOR_RGB2GRAY))
        assert qr == INTERNAL_REFERENCE, (stem, qr)
        preview = Image.fromarray(pixels)
        preview.thumbnail((640, 860))
        preview.save(REVIEW / f"{stem}.png")
        print(f"{stem} {page.rect.width:.2f} x {page.rect.height:.2f} pt, verified text and QR", flush=True)
