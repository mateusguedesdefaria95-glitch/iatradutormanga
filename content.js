const overlayState = new Map(); // img -> { overlay, observer }
let hoverEnabled = true;
let busy = false;
let batchCancelled = false;
let scanTimer = null;
const LANGUAGE_CODES = {"Português (Brasil)":"pt-BR","English":"en","Español":"es","Français":"fr","Deutsch":"de","Italiano":"it","Русский":"ru","日本語":"ja","한국어":"ko","中文":"zh","中文 (繁體)":"zh-TW","Bahasa Indonesia":"id","Tiếng Việt":"vi","ไทย":"th","العربية":"ar","Türkçe":"tr","Polski":"pl"};
const MAX_PNG_CHARS = 12 * 1024 * 1024;     // acima disso o PNG vira JPEG
const MAX_UPLOAD_CHARS = 16 * 1024 * 1024;  // data URL de ~12 MB de bytes, o limite do backend

chrome.storage.sync.get({ hoverButton: true, autoSites: [] }, settings => {
  hoverEnabled = settings.hoverButton;
  scanImages();
  if (settings.autoSites.includes(location.hostname)) translateAll();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  if (changes.hoverButton) {
    hoverEnabled = changes.hoverButton.newValue;
    if (hoverEnabled) scanImages();
  }
  if (changes.autoSites) {
    const before = changes.autoSites.oldValue || [];
    const after = changes.autoSites.newValue || [];
    if (after.includes(location.hostname) && !before.includes(location.hostname)) translateAll();
  }
});

function eligible(img) {
  return img instanceof HTMLImageElement && img.complete &&
    img.naturalWidth > 140 && img.naturalHeight > 140 &&
    !img.dataset.mtProcessed && !img.dataset.mtBusy;
}
function addHoverButton(img) {
  if (!hoverEnabled || img.parentElement?.querySelector(":scope > .mt-hover")) return;
  const parent = img.parentElement;
  if (!parent) return;
  if (getComputedStyle(parent).position === "static") parent.style.position = "relative";
  const button = document.createElement("button");
  button.className = "mt-hover";
  button.textContent = "Traduzir";
  button.type = "button";
  button.addEventListener("click", event => {
    event.preventDefault(); event.stopPropagation(); translateImage(img, true);
  });
  parent.appendChild(button);
}
function scanImages() {
  document.querySelectorAll("img").forEach(img => { if (eligible(img)) addHoverButton(img); });
}
function scheduleScan() {
  if (scanTimer) return;
  scanTimer = setTimeout(() => { scanTimer = null; scanImages(); }, 300);
}
class UploadTooLarge extends Error {}
function encodeCanvas(canvas) {
  const png = canvas.toDataURL("image/png");
  if (png.length <= MAX_PNG_CHARS) return png;
  for (const quality of [0.9, 0.75, 0.6]) {
    const jpeg = canvas.toDataURL("image/jpeg", quality);
    if (jpeg.length <= MAX_UPLOAD_CHARS) return jpeg;
  }
  throw new UploadTooLarge("Imagem grande demais para enviar ao backend (limite de 12 MB).");
}
function drawToDataUrl(source, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas indisponível.");
  context.drawImage(source, 0, 0);
  return encodeCanvas(canvas); // em canvas "contaminado" por outro domínio, falha aqui
}
async function downloadBitmap(url) {
  let reply;
  try {
    reply = await chrome.runtime.sendMessage({ type: "FETCH_IMAGE", url, pageUrl: location.href });
  } catch {
    throw new Error("A extensão foi atualizada ou reiniciada. Recarregue a página e tente novamente.");
  }
  if (!reply?.ok) throw new Error(reply?.error || "Não foi possível baixar a imagem.");
  const bytes = Uint8Array.from(atob(reply.base64), char => char.charCodeAt(0));
  try {
    return await createImageBitmap(new Blob([bytes], { type: reply.mime }));
  } catch {
    throw new Error("O navegador não conseguiu decodificar a imagem baixada.");
  }
}
// Primeiro tenta o canvas direto (imagens do mesmo domínio ou com CORS). Se o navegador bloquear,
// o service worker baixa a imagem e ela é redesenhada a partir dos bytes, o que também converte
// formatos como WebP/AVIF para PNG/JPEG, que o backend entende.
async function captureImage(img) {
  try {
    return drawToDataUrl(img, img.naturalWidth, img.naturalHeight);
  } catch (error) {
    if (error instanceof UploadTooLarge) throw error;
  }
  const src = img.currentSrc || img.src;
  if (!/^https?:/i.test(src)) throw new Error("Não foi possível capturar esta imagem.");
  const bitmap = await downloadBitmap(src);
  try {
    return drawToDataUrl(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close?.();
  }
}
function languageCode(label) {
  return LANGUAGE_CODES[label] || "pt-BR";
}
function detailMessage(payload, fallback) {
  return typeof payload?.detail === "string" && payload.detail ? payload.detail : fallback;
}
async function callBackend(path, body, timeoutMs) {
  let reply;
  try {
    reply = await chrome.runtime.sendMessage({ type: "BACKEND_REQUEST", path, body, timeoutMs });
  } catch {
    throw new Error("A extensão foi atualizada ou reiniciada. Recarregue a página e tente novamente.");
  }
  if (!reply) throw new Error("A extensão não respondeu. Recarregue a página e tente novamente.");
  if (reply.networkError) throw new Error(reply.networkError);
  return reply;
}
function showTranslation(img, translations, collapsed = false) {
  let panel = img.parentElement?.querySelector(":scope > .mt-translation");
  if (!panel) { panel = document.createElement("div"); panel.className = "mt-translation"; img.parentElement?.appendChild(panel); }
  panel.replaceChildren();
  let container = panel;
  if (collapsed) {
    // A tradução já aparece sobre os balões; a lista fica recolhida para copiar ou conferir o texto.
    container = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Ver texto traduzido";
    container.appendChild(summary);
    panel.appendChild(container);
  } else {
    const title = document.createElement("strong"); title.textContent = "Tradução"; panel.appendChild(title);
  }
  translations.forEach(text => { const p = document.createElement("p"); p.textContent = text; container.appendChild(p); });
}
function fitBalloon(el) {
  const w = el.offsetWidth, h = el.offsetHeight;
  if (!w || !h) return;
  const padX = w * 0.12, padY = h * 0.1;
  el.style.padding = padY + "px " + padX + "px";
  const span = el.firstElementChild;
  const availableHeight = h - 2 * padY;
  let size = Math.min(24, Math.max(9, h / 3));
  span.style.fontSize = size + "px";
  while (size > 8 && span.offsetHeight > availableHeight) { size -= 1; span.style.fontSize = size + "px"; }
}
function layoutOverlay(img, overlay) {
  overlay.style.left = img.offsetLeft + "px";
  overlay.style.top = img.offsetTop + "px";
  overlay.style.width = img.clientWidth + "px";
  overlay.style.height = img.clientHeight + "px";
  overlay.querySelectorAll(".mt-balloon").forEach(fitBalloon);
}
function removeOverlay(img) {
  const state = overlayState.get(img);
  if (!state) return;
  state.observer.disconnect();
  state.overlay.remove();
  overlayState.delete(img);
}
function showOverlay(img, items) {
  removeOverlay(img);
  const parent = img.parentElement;
  if (!parent || !img.naturalWidth || !img.naturalHeight) return false;
  if (getComputedStyle(parent).position === "static") parent.style.position = "relative";
  const overlay = document.createElement("div");
  overlay.className = "mt-overlay";
  items.forEach(({ box, text }) => {
    if (!text) return;
    const xs = box.map(point => point[0]), ys = box.map(point => point[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const balloon = document.createElement("div");
    balloon.className = "mt-balloon";
    balloon.title = text;
    balloon.style.left = (x0 / img.naturalWidth * 100) + "%";
    balloon.style.top = (y0 / img.naturalHeight * 100) + "%";
    balloon.style.width = ((x1 - x0) / img.naturalWidth * 100) + "%";
    balloon.style.height = ((y1 - y0) / img.naturalHeight * 100) + "%";
    const span = document.createElement("span");
    span.textContent = text;
    balloon.appendChild(span);
    overlay.appendChild(balloon);
  });
  if (!overlay.childElementCount) return false;
  parent.appendChild(overlay);
  layoutOverlay(img, overlay);
  const observer = new ResizeObserver(() => layoutOverlay(img, overlay));
  observer.observe(img);
  overlayState.set(img, { overlay, observer });
  return true;
}
async function translateImage(img, showAlert = false) {
  if (busy || !eligible(img)) return {ok:false,error:"Imagem já processada ou em processamento."};
  busy = true; img.dataset.mtBusy = "1";
  try {
    const settings = await chrome.storage.sync.get({sourceLanguage:"ja",targetLanguage:"Português (Brasil)",context:"",overlay:true});
    const imageData = await captureImage(img);
    const ocr = await callBackend("/ocr", {image_data_url:imageData,language:settings.sourceLanguage}, 120000);
    if (!ocr.ok) throw new Error(detailMessage(ocr.payload, "Falha no OCR (HTTP "+ocr.status+")."));
    const result = ocr.payload.result || {};
    const regions = (result.regions || []).filter(r=>r.text);
    const items = regions.length ? regions.map(r=>({text:r.text,box:r.box})) : (result.text ? [{text:result.text,box:null}] : []);
    if (!items.length) throw new Error("Nenhum texto foi reconhecido na imagem.");
    const tr = await callBackend("/translate", {texts:items.map(item=>item.text),source_language:settings.sourceLanguage||"auto",target_language:languageCode(settings.targetLanguage),context:settings.context||""}, 60000);
    if (!tr.ok) throw new Error(detailMessage(tr.payload, "Falha na tradução (HTTP "+tr.status+")."));
    const translations = tr.payload.result?.translations || [];
    // Só dá para posicionar sobre o balão quando o OCR leu por balão (as caixas são os balões).
    const canOverlay = settings.overlay && result.detection === "balloons" &&
      items.length === translations.length && items.every(item => Array.isArray(item.box) && item.box.length >= 4);
    const overlaid = canOverlay && showOverlay(img, items.map((item, index) => ({ box: item.box, text: translations[index] })));
    if (!overlaid) removeOverlay(img);
    showTranslation(img, translations, overlaid);
    img.dataset.mtProcessed = "1";
    return {ok:true};
  } catch(error) {
    const message=error?.message || "Não foi possível traduzir esta imagem.";
    if(showAlert) alert("MangaTradutor AI: "+message);
    return {ok:false,error:message};
  } finally { delete img.dataset.mtBusy; busy=false; }
}
async function saveBatchProgress(progress) {
  await chrome.storage.local.set({mtBatchProgress:progress});
}
async function translateAll() {
  if (busy) return {ok:false,message:"Já existe uma tradução em andamento."};
  batchCancelled=false;
  scanImages();
  const images=[...document.querySelectorAll("img")].filter(eligible);
  const total=images.length;
  let completed=0, succeeded=0, failed=0;
  await saveBatchProgress({running:true,cancelled:false,total,completed,succeeded,failed,current:0,message:total?"Preparando fila…":"Nenhuma imagem elegível encontrada."});
  for(let i=0;i<images.length;i++){
    if(batchCancelled) break;
    const img=images[i];
    await saveBatchProgress({running:true,cancelled:false,total,completed,succeeded,failed,current:i+1,message:"Traduzindo imagem "+(i+1)+" de "+total});
    const result=await translateImage(img,false);
    completed++;
    if(result.ok) succeeded++; else failed++;
    await saveBatchProgress({running:true,cancelled:false,total,completed,succeeded,failed,current:i+1,message:result.ok?"Imagem "+(i+1)+" concluída.":"Imagem "+(i+1)+" falhou: "+result.error});
  }
  const cancelled=batchCancelled;
  await saveBatchProgress({running:false,cancelled,total,completed,succeeded,failed,current:completed,message:cancelled?"Processamento cancelado.":(total?"Lote concluído.":"Nenhuma imagem elegível encontrada.")});
  return {ok:true,total,completed,succeeded,failed,cancelled};
}
function restore() {
  [...overlayState.keys()].forEach(removeOverlay);
  document.querySelectorAll(".mt-translation").forEach(p=>p.remove());
  document.querySelectorAll("img[data-mt-processed]").forEach(img=>delete img.dataset.mtProcessed);
}
const observer=new MutationObserver(scheduleScan);
observer.observe(document.documentElement,{childList:true,subtree:true});
// Imagens carregadas depois (lazy load) não alteram o DOM; o evento load não borbulha, então usamos captura.
document.addEventListener("load",event=>{if(event.target instanceof HTMLImageElement)scheduleScan();},true);
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
  if(message.type==="TRANSLATE_PAGE"){scanImages();sendResponse({message:"Imagens detectadas. Use Traduzir tudo para processar a fila ou o botão em uma imagem."});}
  else if(message.type==="TRANSLATE_ALL"){translateAll().then(sendResponse);return true;}
  else if(message.type==="CANCEL_BATCH"){batchCancelled=true;sendResponse({ok:true,message:"Cancelamento solicitado."});}
  else if(message.type==="RESTORE_PAGE"){restore();sendResponse({message:"Traduções sobrepostas removidas."});}
});
const style=document.createElement("style");
style.textContent=`.mt-hover{position:absolute;z-index:2147483646;right:8px;top:8px;background:#f06419;color:#fff;border:0;border-radius:18px;padding:8px 12px;font:600 12px Arial;cursor:pointer;box-shadow:0 2px 8px #0004}.mt-translation{position:relative;z-index:2147483645;background:#fff;color:#171717;border:1px solid #f06419;border-radius:8px;padding:10px 12px;margin:8px 0;font:14px/1.5 Arial;max-height:240px;overflow:auto;box-shadow:0 2px 10px #0002}.mt-translation strong{color:#d94f0b}.mt-translation p{margin:6px 0}.mt-translation summary{cursor:pointer;color:#d94f0b;font-weight:700}.mt-overlay{position:absolute;z-index:2147483644;pointer-events:none}.mt-balloon{position:absolute;box-sizing:border-box;display:flex;align-items:center;justify-content:center;text-align:center;background:#fff;color:#111;border:2px solid #111;border-radius:50%;overflow:hidden;font-family:"Comic Sans MS","Segoe UI",Arial,sans-serif;font-weight:600;line-height:1.15}.mt-balloon span{display:block;max-width:100%;word-break:break-word;overflow-wrap:anywhere}`;
document.documentElement.appendChild(style);
