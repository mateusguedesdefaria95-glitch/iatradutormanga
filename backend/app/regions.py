"""Detecção heurística de balões de fala, para fazer o OCR por região.

A heurística procura áreas claras e fechadas (o interior do balão, separado do fundo da
página pelo contorno preto) que contenham texto escuro. Não é um modelo treinado: balões
sem contorno, texto solto sobre a arte e áreas claras com detalhes escuros podem falhar
ou gerar falsos positivos. Quando nada é encontrado, quem chama deve usar a página inteira.

OpenCV e NumPy são opcionais: sem eles, `detect_balloons` devolve uma lista vazia.
"""
from __future__ import annotations

from PIL import Image

Box = tuple[int, int, int, int]  # x0, y0, x1, y1 na imagem original

MAX_DETECT_SIDE = 2000       # a detecção roda em uma versão reduzida da página
WHITE_THRESHOLD = 215        # pixels a partir deste tom de cinza contam como "claros"
MIN_AREA_FRACTION = 0.0005   # menor balão aceito, em fração da página
MAX_AREA_FRACTION = 0.25     # áreas maiores são painéis em branco, não balões
MIN_SOLIDITY = 0.75          # área / área do fecho convexo (balões são quase convexos)
MIN_TEXT_RATIO = 0.015       # fração mínima de pixels escuros dentro do balão
MAX_TEXT_RATIO = 0.40
MIN_TEXT_PIXELS = 25
MAX_ASPECT = 6.0
PADDING = 6                  # margem (px da imagem original) ao redor do balão
MAX_REGIONS = 60             # /translate aceita no máximo 80 trechos


def _load_cv():
    try:
        import cv2
        import numpy as np
    except ImportError:
        return None, None
    return cv2, np


def _intersection(a: Box, b: Box) -> int:
    width = min(a[2], b[2]) - max(a[0], b[0])
    height = min(a[3], b[3]) - max(a[1], b[1])
    return max(0, width) * max(0, height)


def _area(box: Box) -> int:
    return (box[2] - box[0]) * (box[3] - box[1])


def _drop_containers(boxes: list[Box]) -> list[Box]:
    """Se uma área maior contém outra candidata, fica a menor (mais precisa)."""
    kept = []
    for box in boxes:
        contains_smaller = any(
            other is not box
            and _area(other) < _area(box)
            and _intersection(box, other) >= 0.8 * _area(other)
            for other in boxes
        )
        if not contains_smaller:
            kept.append(box)
    return kept


def reading_order(boxes: list[Box], rtl: bool = True) -> list[Box]:
    """Ordena de cima para baixo e, na mesma linha, da direita para a esquerda (mangá)."""
    rows: list[list[Box]] = []
    for box in sorted(boxes, key=lambda b: (b[1] + b[3]) / 2):
        center_y = (box[1] + box[3]) / 2
        for row in rows:
            anchor = row[0]
            if anchor[1] <= center_y <= anchor[3]:
                row.append(box)
                break
        else:
            rows.append([box])
    ordered: list[Box] = []
    for row in rows:
        row.sort(key=lambda b: (b[0] + b[2]) / 2, reverse=rtl)
        ordered.extend(row)
    return ordered


def detect_balloons(image: Image.Image, rtl: bool = True) -> list[Box]:
    cv2, np = _load_cv()
    if cv2 is None:
        return []
    width, height = image.size
    if width < 32 or height < 32:
        return []
    scale = min(1.0, MAX_DETECT_SIDE / max(width, height))
    small = image if scale == 1.0 else image.resize(
        (max(1, round(width * scale)), max(1, round(height * scale))), Image.LANCZOS
    )
    gray = cv2.cvtColor(np.asarray(small.convert("RGB")), cv2.COLOR_RGB2GRAY)
    h, w = gray.shape
    page_area = h * w
    white = (gray >= WHITE_THRESHOLD).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(white, connectivity=4)

    boxes: list[Box] = []
    for label in range(1, count):
        x, y, bw, bh, _area_px = (int(v) for v in stats[label])
        if x <= 1 or y <= 1 or x + bw >= w - 1 or y + bh >= h - 1:
            continue  # encosta na borda: é o fundo da página, não um balão
        if max(bw, bh) / max(1, min(bw, bh)) > MAX_ASPECT:
            continue
        mask = (labels[y:y + bh, x:x + bw] == label).astype(np.uint8)
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not contours:
            continue
        contour = max(contours, key=cv2.contourArea)
        filled_area = cv2.contourArea(contour)
        if not (MIN_AREA_FRACTION * page_area <= filled_area <= MAX_AREA_FRACTION * page_area):
            continue
        hull_area = cv2.contourArea(cv2.convexHull(contour))
        if hull_area <= 0 or filled_area / hull_area < MIN_SOLIDITY:
            continue
        filled = np.zeros_like(mask)
        cv2.drawContours(filled, [contour], -1, 1, thickness=-1)
        text_pixels = int(filled.sum()) - int(mask.sum())  # buracos escuros = texto
        ratio = text_pixels / filled_area
        if text_pixels < MIN_TEXT_PIXELS or not (MIN_TEXT_RATIO <= ratio <= MAX_TEXT_RATIO):
            continue
        boxes.append((x, y, x + bw, y + bh))

    boxes = _drop_containers(boxes)
    result: list[Box] = []
    for x0, y0, x1, y1 in reading_order(boxes, rtl=rtl)[:MAX_REGIONS]:
        result.append((
            max(0, round(x0 / scale) - PADDING),
            max(0, round(y0 / scale) - PADDING),
            min(width, round(x1 / scale) + PADDING),
            min(height, round(y1 / scale) + PADDING),
        ))
    return result
