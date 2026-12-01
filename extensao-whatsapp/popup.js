// Janelinha da extensão: autoriza (ou retira) o sistema da clínica que está na aba atual.
const conteudo = document.getElementById("conteudo");

function el(tag, props = {}, ...filhos) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  for (const f of filhos) e.append(f);
  return e;
}

async function origemDaAbaAtual() {
  const [aba] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const url = new URL(aba.url);
    const ok = (url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1") && url.hostname !== "web.whatsapp.com";
    return ok ? { origem: url.origin, tabId: aba.id } : null;
  } catch {
    return null; // páginas internas do navegador não têm endereço que possamos autorizar
  }
}

async function desenhar(mensagem) {
  const { origens = [] } = await chrome.storage.local.get("origens");
  const atual = await origemDaAbaAtual();
  conteudo.replaceChildren();

  if (mensagem) conteudo.append(el("p", { className: "aviso" }, mensagem));

  if (atual && origens.includes(atual.origem)) {
    conteudo.append(
      el("p", { className: "ok" }, "Funcionando neste site:"),
      el("p", { className: "site" }, atual.origem),
      el("p", {}, "O botão do WhatsApp do sistema agora usa a aba do WhatsApp Web que já está aberta."),
    );
    const parar = el("button", { className: "sec", textContent: "Parar de usar neste site" });
    parar.onclick = async () => {
      await chrome.runtime.sendMessage({ tipo: "desautorizar", origem: atual.origem });
      await chrome.permissions.remove({ origins: [`${atual.origem}/*`] });
      desenhar();
    };
    conteudo.append(parar);
  } else if (atual) {
    conteudo.append(
      el("p", {}, "Site desta aba:"),
      el("p", { className: "site" }, atual.origem),
      el("p", {}, "Este é o sistema da clínica? Autorize para o botão do WhatsApp usar a aba do WhatsApp Web que já está aberta."),
    );
    const usar = el("button", { textContent: "Usar neste site" });
    usar.onclick = async () => {
      // o pedido de permissão precisa ser a primeira coisa depois do clique
      const concedida = await chrome.permissions.request({ origins: [`${atual.origem}/*`] });
      if (!concedida) return desenhar("Permissão não concedida. Sem ela a extensão não funciona neste site.");
      const resposta = await chrome.runtime.sendMessage({ tipo: "autorizar", origem: atual.origem, tabId: atual.tabId });
      desenhar(resposta?.ok ? "" : "Não foi possível ativar. Tente de novo.");
    };
    conteudo.append(usar);
  } else {
    conteudo.append(el("p", {}, "Abra esta janelinha com a aba do sistema da clínica à frente, para autorizar o site."));
  }

  if (origens.length > 0) {
    conteudo.append(el("p", {}, el("small", {}, "Sites autorizados:")), el("ul", {}, ...origens.map((o) => el("li", {}, el("small", {}, o)))));
  }
  conteudo.append(el("p", {}, el("small", {}, "Deixe o WhatsApp Web aberto e conectado em uma aba. Sem ele aberto, a extensão abre um.")));
}

desenhar();
