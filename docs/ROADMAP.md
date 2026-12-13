# Roadmap — MangaTradutor AI

Visão geral do desenvolvimento. Cada etapa concluída tem um documento próprio em `docs/ETAPA_N.md`.

## Etapas concluídas

| Etapa | Entrega | Documento |
|---|---|---|
| 3 | OCR inicial (manga-ocr e EasyOCR) e pipeline de imagem | `ETAPA_3.md` |
| 4 | Endpoint `POST /translate` com provedor compatível com OpenAI | `ETAPA_4.md` |
| 5 | Integração da extensão com OCR e tradução | `ETAPA_5.md` |
| 6 | Fila de tradução em lote com progresso e cancelamento | `ETAPA_6.md` |
| 7 | CORS fechado, chamadas pelo service worker, popup enxuto, página de envio refeita | `ETAPA_7.md` |
| 8 | OCR japonês por balão (detecção de balões com OpenCV) | `ETAPA_8.md` |
| 9 | Tradução sobre os balões, com ajuste de fonte | `ETAPA_9.md` |
| 10 | Webtoons em blocos, OCR por balão em todos os idiomas, download de imagens de outros sites | `ETAPA_10.md` |

## Pendências conhecidas

Ordenadas por prioridade sugerida.

### 1. Executar o que foi escrito
- Rodar `python -m pytest -q` em um ambiente com `fastapi`, `httpx` e `pytest-asyncio` instalados. Os testes da etapa 7 foram escritos sem poder ser executados; os da etapa 8 (`test_regions.py`) já foram executados.
- Testar a extensão no Chrome/Edge com o backend FastAPI de verdade (as etapas 9 e 10 foram verificadas em um Chromium com o código do backend e OCR simulado, em `tests/e2e/`): sobreposição nos balões, lote, tradução automática por site, página de envio e o teste de conexão nas configurações.
- Confirmar que o service worker permanece ativo durante um OCR demorado (primeiro carregamento do manga-ocr).

### 2. Ajustar a detecção de balões com páginas reais
- A etapa 8 detecta balões por heurística (OpenCV), validada só em páginas sintéticas. Testar com páginas reais de mangá e ajustar os limiares de `regions.py` (`WHITE_THRESHOLD`, `MIN_TEXT_RATIO`, `MIN_SOLIDITY` etc.).
- Limites conhecidos: balões sem contorno ou cortados na borda não são detectados, e texto solto sobre área clara vira falso positivo. Se a heurística não bastar, considerar um modelo treinado de detecção de balões.

### 2b. Texto fora dos balões claros
- Legendas, quadros de narração, balões escuros com texto claro, balões sem contorno e onomatopeias não são detectados e são ignorados quando há outros balões na página. Avaliar um detector treinado de regiões de texto (por exemplo, um modelo de detecção de texto em quadrinhos) em vez da heurística.

### 2c. Sites que não entregam a imagem
- URLs assinadas, imagens embaralhadas e leitores que desenham a página em `canvas`, `iframe` ou `background-image` não são cobertos.

### 3. Backend em outra máquina ou URL
- Hoje a proteção é o CORS fechado. Se o backend for exposto fora de `127.0.0.1`, adicionar autenticação por token e limite de uso.

### 4. Interface React/Vite (`extension/`)
- Contém apenas serviços (`backend.ts`, `ocr.ts`, `settings.ts`) e configuração. Faltam `index.html`, ponto de entrada, `background.js` e ícones citados no manifest, então o build não deve funcionar. A versão do pacote é 0.3.0.
- Decidir entre concluir e consolidar com a extensão da raiz, ou remover a pasta.

### 5. Testes
- Falta teste do caminho feliz de `decode_image`. `run_ocr` com adaptador simulado já tem testes (`test_regions.py`).
- Não há testes automatizados para os scripts da extensão.

## Próximas etapas (a priorizar)
- Remoção real do texto original (inpainting) e lettering, em vez da elipse branca.
- Máscara do balão no formato real (hoje a cobertura é uma elipse do tamanho da caixa).
- Leitor CBR/CBZ.
- Consolidação das duas interfaces da extensão em um único pacote.
