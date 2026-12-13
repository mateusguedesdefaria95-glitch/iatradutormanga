"""Optional OCR adapters for Japanese manga and multilingual comic text."""
from __future__ import annotations
import base64, binascii, io
from functools import lru_cache
from typing import Any
from PIL import Image, UnidentifiedImageError
from .regions import detect_balloons

MAX_IMAGE_BYTES = 12 * 1024 * 1024
SUPPORTED_LANGUAGES = {"ja", "ko", "zh", "en"}

class OCRUnavailable(RuntimeError):
    pass

class InvalidImage(ValueError):
    pass

def decode_image(data_url: str) -> Image.Image:
    if not isinstance(data_url, str) or not data_url.startswith("data:image/") or "," not in data_url:
        raise InvalidImage("Envie uma imagem no formato data:image/...;base64,...")
    header, encoded = data_url.split(",", 1)
    if ";base64" not in header:
        raise InvalidImage("A imagem precisa estar codificada em base64.")
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        raise InvalidImage("Conteúdo base64 inválido.") from None
    if not raw or len(raw) > MAX_IMAGE_BYTES:
        raise InvalidImage("Imagem vazia ou maior que o limite de 12 MB.")
    try:
        image = Image.open(io.BytesIO(raw))
        image.verify()
        image = Image.open(io.BytesIO(raw)).convert("RGB")
    except (UnidentifiedImageError, OSError, ValueError):
        raise InvalidImage("O arquivo enviado não é uma imagem válida.") from None
    if image.width > 10000 or image.height > 16000:
        raise InvalidImage("Dimensões da imagem excedem o limite de processamento.")
    return image

@lru_cache(maxsize=1)
def _manga_ocr():
    try:
        from manga_ocr import MangaOcr
    except ImportError as exc:
        raise OCRUnavailable("OCR japonês não instalado. Instale o extra: pip install -r backend/requirements-ocr-ja.txt") from exc
    return MangaOcr()

@lru_cache(maxsize=4)
def _easy_reader(language: str):
    try:
        import easyocr
    except ImportError as exc:
        raise OCRUnavailable("OCR multilíngue não instalado. Instale o extra: pip install -r backend/requirements-ocr-multilingual.txt") from exc
    code = {"ko": "ko", "zh": "ch_sim", "en": "en"}[language]
    return easyocr.Reader([code, "en"] if code != "en" else ["en"], gpu=False)

def _box_polygon(x0: int, y0: int, x1: int, y1: int) -> list[list[int]]:
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]

def _ocr_japanese(image: Image.Image) -> tuple[list[dict[str, Any]], str]:
    """manga-ocr foi feito para recortes de balão: lê cada balão detectado e, se não houver
    nenhum (ou nenhum texto), lê a página inteira como uma única região."""
    engine = _manga_ocr()
    regions: list[dict[str, Any]] = []
    for x0, y0, x1, y1 in detect_balloons(image, rtl=True):
        text = str(engine(image.crop((x0, y0, x1, y1)))).strip()
        if text:
            regions.append({"text": text, "confidence": None, "box": _box_polygon(x0, y0, x1, y1)})
    if regions:
        return regions, "balloons"
    text = str(engine(image)).strip()
    if not text:
        return [], "page"
    return [{"text": text, "confidence": None, "box": _box_polygon(0, 0, image.width, image.height)}], "page"

def run_ocr(image: Image.Image, language: str) -> dict[str, Any]:
    if language not in SUPPORTED_LANGUAGES:
        raise ValueError(f"Idioma OCR não suportado: {language}")
    if language == "ja":
        regions, detection = _ocr_japanese(image)
        engine_name = "manga-ocr"
    else:
        detection = "engine"
        results = _easy_reader(language).readtext(image, detail=1, paragraph=False)
        regions = []
        for box, text, confidence in results:
            regions.append({"text": text, "confidence": round(float(confidence), 4), "box": [[round(float(x)),round(float(y))] for x,y in box]})
        engine_name = "easyocr"
    return {"language": language, "engine": engine_name, "detection": detection, "image": {"width": image.width, "height": image.height}, "regions": regions, "text": "\n".join(r["text"] for r in regions)}
