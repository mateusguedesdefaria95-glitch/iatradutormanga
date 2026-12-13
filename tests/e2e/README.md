# Teste ponta a ponta da extensão

Carrega a extensão real (arquivos da raiz do repositório) em um Chromium e a usa contra um site de teste:

- imagem do mesmo domínio (captura direta pelo canvas);
- imagem em **outro domínio, sem CORS e protegida por Referer** (download pelo service worker);
- tira de **webtoon** alta (800 x 9000), com balões detectados em blocos;
- outro idioma de origem (inglês).

O backend usado é `mock_backend.py`: roda o código real de `backend/app` (decodificação, detecção de balões, `run_ocr`)
com motores de OCR simulados, então não precisa de `fastapi`, `manga-ocr` nem chave de provedor. As imagens são geradas
por código (`make_fixtures.py`).

## Como rodar

```bash
cd tests/e2e
npm install
npx playwright install chromium
npm test
```

Requer Python 3 com `numpy`, `opencv-python-headless` e `Pillow` (`pip install -r ../../backend/requirements-ocr-ja.txt` já os traz).
As portas 8765 (backend), 9000 e 9100 (site e imagens) precisam estar livres. Capturas de tela ficam em `$TMPDIR/mangatradutor-e2e`.
