# WhatsApp da Clínica (extensão para Chrome e Edge)

Faz o botão do WhatsApp da agenda do sistema usar a aba do **WhatsApp Web que já está aberta**, em vez de abrir uma aba nova a cada envio.

## Instalar (uma vez em cada computador)

1. Extraia esta pasta (`extensao-whatsapp`) em um lugar que você não vai apagar (por exemplo, Documentos).
2. No Chrome, abra `chrome://extensions` (no Edge, `edge://extensions`) e ligue o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e escolha a pasta `extensao-whatsapp`.
4. Abra o sistema da clínica, clique no ícone da extensão (use o quebra-cabeça para fixá-la) e em **Usar neste site**. Aceite a permissão.
5. Deixe o **WhatsApp Web aberto e conectado** em uma aba.

## Usar

Na agenda, clique no atendimento e no botão verde do WhatsApp. A aba do WhatsApp Web que já estava aberta vem para a frente, na conversa com o paciente e com a mensagem pronta. Confira, envie e volte à aba do sistema para o próximo paciente. Se não houver aba do WhatsApp Web aberta, a extensão abre uma.

A conversa nova recarrega o WhatsApp Web por alguns segundos (é como ele abre uma conversa por link).

## O que a extensão faz e não faz

- Só troca o endereço da aba do WhatsApp Web (`web.whatsapp.com`) para a conversa pedida pelo sistema.
- Só aceita pedidos vindos do site que você autorizou na janelinha, e só links de conversa do WhatsApp Web.
- Não lê conversas, contatos nem mensagens: não injeta nenhum código dentro do WhatsApp.
- O Chrome mostra "ler e alterar dados em web.whatsapp.com". É a permissão para achar e redirecionar essa aba.
- O código está nesta pasta (`background.js`, `ponte.js`, `popup.js`) e pode ser conferido.

## Atualizar ou remover

Para atualizar, baixe o arquivo de novo, substitua a pasta e clique em "Recarregar" em `chrome://extensions`. Para remover, use "Remover" na mesma tela. Para parar de usar só em um site, abra a janelinha da extensão naquele site e clique em **Parar de usar neste site**.

Se a extensão não estiver instalada ou estiver desligada, o botão do WhatsApp continua funcionando, abrindo uma aba nova.
