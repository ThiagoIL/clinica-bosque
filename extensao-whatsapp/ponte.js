// Roda dentro do sistema da clínica (só nos endereços que você autorizou na janelinha da extensão).
// Faz a ponte entre o botão do WhatsApp da página e a extensão.
(() => {
  if (window.__clinicaWhatsappPonte) return;
  window.__clinicaWhatsappPonte = true;

  // avisa a página de que a extensão está instalada e ativa neste site
  document.documentElement.dataset.whatsappExtensao = "1";

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.tipo !== "clinica-whatsapp:abrir" || typeof data.id !== "string" || typeof data.url !== "string") return;

    const responder = (ok) => window.postMessage({ tipo: "clinica-whatsapp:resultado", id: data.id, ok }, window.location.origin);
    try {
      chrome.runtime.sendMessage({ tipo: "abrir-whatsapp", url: data.url }, (resposta) => {
        responder(!chrome.runtime.lastError && !!resposta && resposta.ok === true);
      });
    } catch {
      responder(false); // extensão atualizada ou removida com a página aberta: a página abre uma aba normal
    }
  });
})();
