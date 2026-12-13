const DEFAULT_BACKEND = "http://127.0.0.1:8765";
const ALLOWED_PATHS = new Set(["/health", "/ocr", "/translate"]);
const MAX_IMAGE_DOWNLOAD_BYTES = 30 * 1024 * 1024;
let nextRuleId = 1;

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.get({ autoSites: [], hoverButton: true, overlay: true }, settings => chrome.storage.sync.set(settings));
});

// As chamadas ao backend saem do service worker, e não da página: assim o backend não
// precisa liberar CORS para sites e nenhum site consegue usar a API local.
async function backendRequest(message) {
  if (!ALLOWED_PATHS.has(message.path)) {
    return { ok: false, status: 0, payload: {}, networkError: "Rota do backend não permitida." };
  }
  const { backendUrl } = await chrome.storage.sync.get({ backendUrl: DEFAULT_BACKEND });
  const base = (backendUrl || DEFAULT_BACKEND).replace(/\/$/, "");
  const hasBody = message.body !== undefined;
  // Mantém o service worker ativo durante OCR/tradução demorados.
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);
  try {
    const response = await fetch(base + message.path, {
      method: hasBody ? "POST" : "GET",
      headers: hasBody ? { "Content-Type": "application/json" } : {},
      body: hasBody ? JSON.stringify(message.body) : undefined,
      signal: AbortSignal.timeout(Math.min(message.timeoutMs || 60000, 180000))
    });
    const payload = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, payload };
  } catch (error) {
    const timedOut = error?.name === "TimeoutError";
    return {
      ok: false,
      status: 0,
      payload: {},
      networkError: timedOut
        ? "O backend demorou demais para responder."
        : "Não foi possível conectar ao backend. Verifique se ele está em execução."
    };
  } finally {
    clearInterval(keepAlive);
  }
}

function toBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(binary);
}

// Imagens de outro domínio não podem ser lidas pelo canvas da página (CORS). O service worker,
// que tem permissão de host, baixa os bytes; o Referer da página é enviado porque muitos
// leitores bloqueiam o carregamento fora do próprio site (hotlink).
async function fetchImage(message) {
  let url;
  try {
    url = new URL(message.url);
  } catch {
    return { ok: false, error: "Endereço da imagem inválido." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: "Só é possível baixar imagens http(s)." };
  }
  const ruleId = nextRuleId++;
  let ruleAdded = false;
  try {
    if (/^https?:\/\//.test(message.pageUrl || "")) {
      await chrome.declarativeNetRequest.updateSessionRules({
        addRules: [{
          id: ruleId,
          priority: 1,
          action: { type: "modifyHeaders", requestHeaders: [{ header: "referer", operation: "set", value: message.pageUrl }] },
          condition: { requestDomains: [url.hostname], resourceTypes: ["xmlhttprequest", "other"], tabIds: [chrome.tabs.TAB_ID_NONE] }
        }]
      });
      ruleAdded = true;
    }
    const response = await fetch(url.href, { credentials: "include", signal: AbortSignal.timeout(60000) });
    if (!response.ok) return { ok: false, error: "O site recusou o download da imagem (HTTP " + response.status + ")." };
    const mime = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!mime.startsWith("image/")) return { ok: false, error: "O endereço não devolveu uma imagem." };
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_IMAGE_DOWNLOAD_BYTES) {
      return { ok: false, error: "Imagem vazia ou grande demais para processar." };
    }
    return { ok: true, mime, base64: toBase64(bytes) };
  } catch (error) {
    return { ok: false, error: error?.name === "TimeoutError" ? "O download da imagem demorou demais." : "Não foi possível baixar a imagem." };
  } finally {
    if (ruleAdded) {
      chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] }).catch(() => {});
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (message?.type === "OPEN_UPLOAD") {
    chrome.tabs.create({ url: chrome.runtime.getURL("upload.html") });
    sendResponse({ ok: true });
    return false;
  }
  if (message?.type === "BACKEND_REQUEST") {
    backendRequest(message).then(sendResponse);
    return true;
  }
  if (message?.type === "FETCH_IMAGE") {
    fetchImage(message).then(sendResponse);
    return true;
  }
  return false;
});
