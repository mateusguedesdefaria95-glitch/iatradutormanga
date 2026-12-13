import pytest
from PIL import Image

from backend.app import ocr, regions

cv2 = pytest.importorskip("cv2")
np = pytest.importorskip("numpy")

RIGHT_CENTER = (700, 300)
LEFT_CENTER = (250, 300)


def _balloon(canvas, center, text):
    cv2.ellipse(canvas, center, (110, 80), 0, 0, 360, (255, 255, 255), -1)
    cv2.ellipse(canvas, center, (110, 80), 0, 0, 360, (0, 0, 0), 3)
    cv2.putText(canvas, text, (center[0] - 55, center[1] + 10), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (0, 0, 0), 2)


def synthetic_page(with_balloons=True) -> Image.Image:
    canvas = np.full((1000, 1000, 3), 255, dtype=np.uint8)
    # painel com arte cinza e um painel em branco, sem texto
    cv2.rectangle(canvas, (40, 40), (960, 560), (0, 0, 0), 4)
    canvas[44:556, 44:956] = 170
    cv2.rectangle(canvas, (40, 620), (340, 920), (0, 0, 0), 4)
    if with_balloons:
        _balloon(canvas, RIGHT_CENTER, "WAIT")
        _balloon(canvas, LEFT_CENTER, "NO!!")
    return Image.fromarray(canvas)


def _center(box):
    return ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)


def test_detects_only_balloons_not_blank_panel_or_margin():
    boxes = regions.detect_balloons(synthetic_page())
    assert len(boxes) == 2
    for box, expected in zip(boxes, (RIGHT_CENTER, LEFT_CENTER)):
        cx, cy = _center(box)
        assert abs(cx - expected[0]) < 15 and abs(cy - expected[1]) < 15


def test_reading_order_follows_direction():
    page = synthetic_page()
    rtl = regions.detect_balloons(page, rtl=True)
    ltr = regions.detect_balloons(page, rtl=False)
    assert _center(rtl[0])[0] > _center(rtl[1])[0]  # direita primeiro
    assert _center(ltr[0])[0] < _center(ltr[1])[0]  # esquerda primeiro


def test_page_without_balloons_returns_nothing():
    assert regions.detect_balloons(synthetic_page(with_balloons=False)) == []


def test_tiny_image_is_ignored():
    assert regions.detect_balloons(Image.new("RGB", (16, 16), "white")) == []


def test_large_page_is_downscaled_and_boxes_map_back():
    page = synthetic_page().resize((3000, 3000), Image.LANCZOS)
    boxes = regions.detect_balloons(page)
    assert len(boxes) == 2
    cx, cy = _center(boxes[0])
    assert abs(cx - RIGHT_CENTER[0] * 3) < 45 and abs(cy - RIGHT_CENTER[1] * 3) < 45


def test_ocr_japanese_reads_each_balloon(monkeypatch):
    seen = []

    def fake_engine(image):
        seen.append(image.size)
        return f"texto {len(seen)}"

    monkeypatch.setattr(ocr, "_manga_ocr", lambda: fake_engine)
    result = ocr.run_ocr(synthetic_page(), "ja")
    assert result["detection"] == "balloons"
    assert [r["text"] for r in result["regions"]] == ["texto 1", "texto 2"]
    assert all(w < 400 and h < 300 for w, h in seen)  # recortes, não a página inteira
    assert result["text"] == "texto 1\ntexto 2"


def test_ocr_japanese_falls_back_to_whole_page(monkeypatch):
    sizes = []

    def fake_engine(image):
        sizes.append(image.size)
        return "página"

    monkeypatch.setattr(ocr, "_manga_ocr", lambda: fake_engine)
    page = synthetic_page(with_balloons=False)
    result = ocr.run_ocr(page, "ja")
    assert result["detection"] == "page"
    assert len(result["regions"]) == 1
    assert sizes == [page.size]
    assert result["regions"][0]["box"] == [[0, 0], [1000, 0], [1000, 1000], [0, 1000]]


def test_ocr_japanese_with_no_text_returns_no_regions(monkeypatch):
    monkeypatch.setattr(ocr, "_manga_ocr", lambda: (lambda image: "  "))
    result = ocr.run_ocr(synthetic_page(), "ja")
    assert result["regions"] == []
    assert result["text"] == ""
