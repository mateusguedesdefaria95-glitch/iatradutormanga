# Etapa 9 — Tradução sobre os balões

## Implementado
- **Sobreposição nos balões.** Quando o OCR japonês lê por balão (`detection: "balloons"`), a extensão desenha a tradução sobre cada balão: uma elipse branca com contorno, posicionada pela caixa que o backend devolve, que cobre o texto original.
- **Ajuste automático da fonte.** O texto é reduzido (de 24 px até 8 px) até caber no balão.
- **Acompanha a imagem.** Um `ResizeObserver` reposiciona e reajusta as sobreposições quando a imagem muda de tamanho (janela redimensionada, leitor responsivo).
- **Painel recolhido.** O texto traduzido continua disponível em uma lista recolhida ("Ver texto traduzido"), útil para copiar ou conferir quando o texto ficou pequeno. Sem sobreposição, o painel aparece aberto como antes.
- **Opção no popup.** "Traduzir sobre os balões" (ligada por padrão). Desligada, só o painel abaixo da imagem é mostrado.
- **Restaurar** remove as sobreposições e os painéis.
- A sobreposição só é usada quando as caixas representam balões. Com leitura por página inteira (`page`) ou por linhas do EasyOCR (`engine`), a tradução aparece somente no painel.
- Versões: extensão da raiz e API em 0.9.0.

## Como foi verificado
Em um Chromium com `chrome.*` e backend simulados, usando a página sintética da etapa 8 e as caixas da detecção real:
- as duas sobreposições ficam na posição e no tamanho esperados (tolerância de 1,5 px), com o texto traduzido e a fonte cabendo no balão;
- ao reduzir a imagem à metade, a posição, o tamanho e o ajuste da fonte acompanham;
- **Restaurar** remove tudo;
- com a opção desligada, ou com `detection: "page"`, não há sobreposição e o painel aparece aberto;
- não houve erros no console.

Esse teste usa Playwright e não está no repositório.

## Limitações
- Não foi testado com páginas reais de mangá, com o `manga-ocr` real, nem na extensão carregada no Chrome ou no Edge.
- O texto original é coberto por uma elipse branca do tamanho do balão detectado. Balões retangulares, de pensamento ou irregulares ficam com a forma errada, e balões detectados com caixa maior ou menor que o real podem deixar parte do texto original visível ou cobrir parte da arte.
- O texto é centralizado, sem quebra de linha inteligente nem fonte de mangá; traduções longas para balões pequenos ficam com letra pequena.
- Sites que sobrepõem outros elementos à imagem ou a trocam dinamicamente (por exemplo, leitores que redesenham a imagem em canvas) podem desalinhar ou perder a sobreposição.
- Não há remoção real do texto original (inpainting) nem lettering; o balão branco apenas o esconde.
