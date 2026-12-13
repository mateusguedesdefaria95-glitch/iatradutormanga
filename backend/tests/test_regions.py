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


# ---------------------------------------------------------------- tiras de webtoon e outros idiomas

STRIP_CENTERS = [(400, 600), (400, 2100), (400, 5000), (400, 8700)]  # 2100 cai na sobreposição dos blocos


def synthetic_strip(height=9000) -> Image.Image:
    canvas = np.full((height, 800, 3), 170, dtype=np.uint8)  # arte cinza, sem margem branca
    for index, center in enumerate(STRIP_CENTERS):
        if center[1] < height:
            cv2.ellipse(canvas, center, (150, 90), 0, 0, 360, (255, 255, 255), -1)
            cv2.ellipse(canvas, center, (150, 90), 0, 0, 360, (0, 0, 0), 3)
            cv2.putText(canvas, f"HELLO {index}", (center[0] - 100, center[1] + 10), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (0, 0, 0), 2)
    return Image.fromarray(canvas)


def test_tall_strip_is_scanned_in_tiles_and_overlap_is_deduplicated():
    boxes = regions.detect_balloons(synthetic_strip(), rtl=False)
    assert len(boxes) == 4  # o balão da sobreposição aparece uma única vez
    for box, (cx, cy) in zip(boxes, STRIP_CENTERS):
        bx, by = _center(box)
        assert abs(bx - cx) < 15 and abs(by - cy) < 15


def test_strip_boxes_are_in_full_image_coordinates():
    strip = synthetic_strip()
    for x0, y0, x1, y1 in regions.detect_balloons(strip, rtl=False):
        assert 0 <= x0 < x1 <= strip.width and 0 <= y0 < y1 <= strip.height


def test_strip_without_balloons_returns_nothing():
    blank = Image.fromarray(np.full((9000, 800, 3), 170, dtype=np.uint8))
    assert regions.detect_balloons(blank) == []


def test_every_ocr_language_has_a_reader_code():
    assert "ja" in ocr.SUPPORTED_LANGUAGES
    assert set(ocr.EASYOCR_CODES) == ocr.SUPPORTED_LANGUAGES - {"ja"}
    assert {"ko", "zh", "zh-tw", "en", "es", "fr", "pt", "de", "it", "ru", "id", "vi", "th", "ar"} <= ocr.SUPPORTED_LANGUAGES


def test_ocr_rejects_unsupported_language():
    with pytest.raises(ValueError):
        ocr.run_ocr(synthetic_page(), "xx")


class FakeReader:
    def __init__(self):
        self.calls = []

    def readtext(self, image, detail=1, paragraph=False):
        self.calls.append((image.shape, paragraph))
        if paragraph:  # um balão: duas linhas
            return [([[0, 0], [1, 0], [1, 1], [0, 1]], f"linha a{len(self.calls)}"), ([[0, 2], [1, 2], [1, 3], [0, 3]], "linha b")]
        return [([[0, 0], [5, 0], [5, 5], [0, 5]], "solta", 0.9)]


@pytest.mark.parametrize("language,expected_first", [("en", "linha a1 linha b"), ("zh", "linha a1linha b")])
def test_easyocr_reads_each_balloon_as_one_region(monkeypatch, language, expected_first):
    reader = FakeReader()
    monkeypatch.setattr(ocr, "_easy_reader", lambda lang: reader)
    result = ocr.run_ocr(synthetic_page(), language)
    assert result["detection"] == "balloons" and result["engine"] == "easyocr"
    assert len(result["regions"]) == 2
    assert result["regions"][0]["text"] == expected_first  # esquerda primeiro: idioma lido da esquerda para a direita
    assert all(shape[2] == 3 and paragraph for shape, paragraph in reader.calls)  # recortes RGB, modo parágrafo
    assert result["regions"][0]["box"][0][0] < result["regions"][1]["box"][0][0]


def test_arabic_balloons_are_read_right_to_left(monkeypatch):
    monkeypatch.setattr(ocr, "_easy_reader", lambda lang: FakeReader())
    result = ocr.run_ocr(synthetic_page(), "ar")
    assert result["regions"][0]["box"][0][0] > result["regions"][1]["box"][0][0]


def test_easyocr_falls_back_to_lines_without_balloons(monkeypatch):
    monkeypatch.setattr(ocr, "_easy_reader", lambda lang: FakeReader())
    result = ocr.run_ocr(synthetic_page(with_balloons=False), "ko")
    assert result["detection"] == "engine"
    assert [r["text"] for r in result["regions"]] == ["solta"]
    assert result["regions"][0]["confidence"] == 0.9


def test_decode_image_accepts_tall_strips_and_rejects_huge_ones():
    import base64, io
    def data_url(image):
        buffer = io.BytesIO(); image.save(buffer, format="PNG")
        return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode()
    assert ocr.decode_image(data_url(Image.new("RGB", (800, 20000), "white"))).size == (800, 20000)
    with pytest.raises(ocr.InvalidImage):
        ocr.decode_image(data_url(Image.new("RGB", (800, 41000), "white")))


def test_small_balloons_in_a_very_tall_strip_need_tiling():
    """Reduzir a tira inteira a 2000 px apagaria o texto pequeno: sem os blocos nada seria achado."""
    ys = [700, 2900, 5200, 7600, 11000]
    canvas = np.full((12000, 800, 3), 170, dtype=np.uint8)
    for y in ys:
        cv2.ellipse(canvas, (400, y), (80, 45), 0, 0, 360, (255, 255, 255), -1)
        cv2.ellipse(canvas, (400, y), (80, 45), 0, 0, 360, (0, 0, 0), 2)
        cv2.putText(canvas, "so small", (352, y + 4), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 1)
    boxes = regions.detect_balloons(Image.fromarray(canvas), rtl=False)
    assert len(boxes) == len(ys)
    for box, y in zip(boxes, ys):
        assert abs(_center(box)[1] - y) < 12
