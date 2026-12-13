# Etapa 8 — OCR japonês por balão

## Implementado
- **Detecção de balões** em `backend/app/regions.py`. A heurística procura áreas claras e fechadas, separadas do fundo da página pelo contorno do balão, que contenham texto escuro. Descarta fundo da página (encosta na borda), painéis em branco (grandes demais ou sem texto), formas muito alongadas ou pouco convexas e, quando uma candidata contém outra menor, fica a menor.
- **OCR por região.** Para japonês, cada balão é recortado e lido separadamente pelo manga-ocr, que foi feito para recortes de balão e não para páginas inteiras. O resultado traz uma região por balão, com a caixa do balão em `box`.
- **Ordem de leitura** de mangá: de cima para baixo e, na mesma linha, da direita para a esquerda. É uma heurística; quadros com balões altos ou sobrepostos podem sair fora de ordem.
- **Fallback.** Se nenhum balão for detectado (ou nenhum tiver texto), a página inteira é lida como antes, em uma única região.
- **Campo `detection`** na resposta de `POST /ocr`: `balloons` (por balão), `page` (página inteira) ou `engine` (idiomas lidos pelo EasyOCR, que já devolve várias regiões).
- A extensão não precisou mudar: ela já enviava cada região como um trecho separado para `/translate`, então agora a tradução chega balão a balão, na ordem de leitura.
- OpenCV e NumPy entram em `requirements-ocr-ja.txt` e são importados só quando a detecção roda. Sem eles, o OCR japonês continua funcionando em modo página inteira.
- Versões: extensão da raiz e API em 0.8.0.

## Limitações
- É uma heurística, não um modelo treinado. Foi validada em páginas sintéticas e em imagens com compressão JPEG forte, **não em páginas reais de mangá**. Os limiares (`regions.py`) provavelmente precisam de ajuste com páginas de verdade.
- Texto solto sobre uma área clara e fechada (um painel branco com legenda, por exemplo) é detectado como se fosse um balão.
- Balões sem contorno, balões que encostam na borda da imagem, texto sobre a arte e balões de pensamento muito irregulares não são detectados; nesses casos o texto pode ficar de fora quando outros balões da mesma página forem encontrados.
- Páginas em tons de cinza escuros ou com fundo que não seja claro reduzem a detecção.
- A tradução continua em painel abaixo da imagem; usar as caixas para posicionar o texto sobre o balão é a etapa seguinte.
- Os testes novos (`backend/tests/test_regions.py`) usam imagens geradas por código e um OCR simulado, então não exigem manga-ocr.
