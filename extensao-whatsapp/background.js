// Trabalha em segundo plano: recebe o pedido do sistema e leva a aba do WhatsApp Web para a conversa pedida.
const WHATSAPP = "https://web.whatsapp.com";

/** Só links de conversa do WhatsApp Web (https://web.whatsapp.com/send?...). */
function linkValido(bruto) {
  try {
    const url = new URL(bruto);
    return url.origin === WHATSAPP && url.pathname === "/send";
  } catch {
    return false;
  }
}

async function origensAutorizadas() {
  const { origens = [] } = await chrome.storage.local.get("origens");
  return origens;
}

/** Usa a aba do WhatsApp Web que já está aberta (trazendo ela para a frente); se não houver, abre uma. */
async function abrirNoWhatsapp(url) {
  const abas = await chrome.tabs.query({ url: `${WHATSAPP}/*` });
  if (abas.length > 0) {
    // se houver mais de uma, prefere a que está em uso agora
    const aba = abas.find((a) => a.active) ?? abas[0];
    await chrome.tabs.update(aba.id, { url, active: true });
    await chrome.windows.update(aba.windowId, { focused: true });
    return "reutilizada";
  }
  await chrome.tabs.create({ url });
  return "nova";
}

/** Mantém registrada a ponte nos sistemas autorizados (o navegador apaga o registro quando a extensão é atualizada). */
async function sincronizarPonte() {
  const origens = await origensAutorizadas();
  try {
    await chrome.scripting.unregisterContentScripts({ ids: ["ponte"] });
  } catch {
    // ainda não estava registrada
  }
  if (origens.length === 0) return;
  await chrome.scripting.registerContentScripts([
    {
      id: "ponte",
      js: ["ponte.js"],
      matches: origens.map((origem) => `${origem}/*`),
      runAt: "document_start",
      persistAcrossSessions: true,
    },
  ]);
}

chrome.runtime.onInstalled.addListener(() => {
  sincronizarPonte().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  sincronizarPonte().catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, responder) => {
  if (msg?.tipo === "abrir-whatsapp") {
    (async () => {
      // só aceita pedidos que vêm de uma página de um sistema autorizado
      const origem = sender.tab && sender.url ? new URL(sender.url).origin : null;
      if (!origem || !(await origensAutorizadas()).includes(origem) || !linkValido(msg.url)) return { ok: false };
      await abrirNoWhatsapp(msg.url);
      return { ok: true };
    })()
      .then(responder)
      .catch(() => responder({ ok: false }));
    return true; // resposta assíncrona
  }

  // pedidos da janelinha da extensão (a permissão do site já foi concedida lá)
  if (msg?.tipo === "autorizar" || msg?.tipo === "desautorizar") {
    (async () => {
      const origens = new Set(await origensAutorizadas());
      if (msg.tipo === "autorizar") origens.add(msg.origem);
      else origens.delete(msg.origem);
      await chrome.storage.local.set({ origens: [...origens] });
      await sincronizarPonte();
      // a página que já estava aberta passa a funcionar sem recarregar
      if (msg.tipo === "autorizar" && typeof msg.tabId === "number") {
        await chrome.scripting.executeScript({ target: { tabId: msg.tabId }, files: ["ponte.js"] });
      }
      return { ok: true };
    })()
      .then(responder)
      .catch((erro) => responder({ ok: false, erro: String(erro) }));
    return true;
  }
});
