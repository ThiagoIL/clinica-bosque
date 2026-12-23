# Clínica Bosque — sistema de gestão

Sistema web para uma clínica (instalação única, sem multi-tenant): cadastro de pacientes e profissionais,
lançamento de consultas/sessões/terapias com agendamento recorrente, agenda com filtros, financeiro
(contas a receber, contas a pagar, extrato e fluxo de caixa) e controle de estoque.

**Stack:** Next.js 16 (App Router, Server Actions) · TypeScript · PostgreSQL · Prisma 7 · Tailwind CSS 4.

## Módulos

**Filtros e buscas padronizados.** Agenda, Atendimento, Lançamentos e as sessões do paciente usam os mesmos filtros, sempre na mesma ordem: Paciente, Profissional, Especialidade, período (De/Até), Tipo, Paciente ABA e Situação; as demais telas seguem o mesmo padrão (campo de busca, período, Situação, botões Filtrar e Limpar). Paciente e profissional (e item de estoque, favorecido) são campos de pesquisa por digitação em todo o sistema, em filtros e formulários: o paciente é buscado no servidor (nome em qualquer ordem, CPF ou telefone) e as listas menores filtram na hora.

Nas listas, a linha tem apenas o botão **Editar** (ou clique no nome). A exclusão fica dentro da tela de edição.

| Módulo | O que faz |
| --- | --- |
| **Pacientes** | Prontuário em abas, com foto do paciente e painel de sessões (a aba **Sessões** mostra todos os atendimentos, agendados, concluídos, ausentes e cancelados, com filtro por profissional, período, tipo e situação, em páginas de 30) (próxima, presentes, ausentes, canceladas): **Cadastro** (dados pessoais, plano e carteirinha, familiar/responsável), **Anamnese** (ficha completa de avaliação), **Sessões** (atendimentos e as evoluções de todos os profissionais), **Financeiro** (pacotes, cobranças, pagamentos e dados de cobrança) e **Documentos** (anexos). **Importar planilha**: cadastra vários pacientes de um arquivo do Excel (.xlsx) a partir de um modelo para baixar; o botão *Conferir* mostra o resultado sem gravar e *Importar* cadastra. Os nomes são padronizados (minúsculas com a 1ª letra de cada nome em maiúscula, mantendo da/de/do), CPF ou nome + nascimento já cadastrados são ignorados e as linhas com problema são listadas. Reconhece também planilhas exportadas de outros sistemas (colunas lidas pelo título, como “Nome Completo”, “Telefone Celular”, “Convênio/Particular”; células com “-” contam como vazias; mantém a data de cadastro, a situação e a profissão; separa o número do fim do endereço). Só o nome é indispensável: um dado inválido (CPF, e-mail, data…) é ignorado com aviso, sem perder o paciente. Até 10 mil pacientes por arquivo. O botão **Relatórios** do paciente abre um menu ao passar o mouse, com os dois relatórios (impressão/PDF ou Word, nos modelos da clínica em `templates/relatorios`): a **declaração de comparecimento** (sessões com o paciente presente, com filtro por profissional e por sessão e marcação das datas; o texto traz o serviço e o nome do profissional que atendeu, e nas terapias ABA continua "sessão de ABA"; o texto pode ser editado) e a **tabela de atendimentos** (período, com filtro por profissional e por sessão). |
| **Profissionais** | Médicos, terapeutas e também fornecedores e prestadores: função/tipo de serviço (dos Serviços, ou digitada), especialidade, CPF/CNPJ, contato e a marca **Atende pacientes** (quem não atende não aparece na agenda nem nos lançamentos, só em contratos, contas a pagar e estoque). Podem ser excluídos enquanto não tiverem atendimentos, contratos ou contas a pagar; depois disso, apenas desativados. |
| **Especialidades** | Cadastro usado no cadastro do profissional e nos filtros da agenda e dos lançamentos. |
| **Serviços** | Catálogo de serviços e duração. Podem ser excluídos enquanto não foram usados em lançamentos. |
| **Mensagens do WhatsApp** | Em *Cadastros*: modelos de texto para padronizar os avisos aos pacientes (lembrete de consulta, reagendamento, cancelamento…). O texto usa variáveis entre chaves (`{primeiro_nome}`, `{paciente}`, `{data}`, `{dia_semana}`, `{horario}`, `{profissional}`, `{servico}`, `{clinica}`), inseridas por botões, com **prévia** ao lado; variáveis inexistentes são barradas ao salvar. Um modelo é o **padrão** (sugerido na agenda); modelos inativos não aparecem. Acesso pelo módulo *Cadastros* (quem só usa a agenda consegue escolher o modelo, mas não editar). Vêm 3 modelos prontos. |
| **Planos de saúde e tabela de preços** | Cadastro de convênios (o plano **Particular** sempre existe) e uma tabela de preços por plano para serviços e produtos, com opção de copiar de outro plano com ajuste percentual. O paciente tem um plano e o valor do lançamento é sugerido pela tabela. |
| **Lançamentos** | O usuário ligado a um profissional só vê e lança os próprios. No novo lançamento, paciente, profissional e serviço são campos com **pesquisa** (digite parte do nome). Os pacientes (milhares) são **buscados no servidor conforme se digita** (nome em qualquer ordem, sem precisar de acento, ou parte do CPF/telefone; até 20 por vez), em vez de carregar a lista inteira a cada tela: o mesmo vale para o filtro de paciente do Financeiro. Ao trocar de menu aparece na hora um **esqueleto de carregamento**, para o clique não parecer travado. A caixa **Paciente ABA** (logo depois do serviço) marca o lançamento como ABA; a lista tem filtro *Paciente ABA* (todos / somente ABA / não ABA). Seleciona paciente, profissional, tipo do atendimento (consulta, retorno ou sessão), serviço, valor e a repetição (diária, semanal, quinzenal, mensal) com **dias da semana** à escolha e término por **quantidade de sessões, data ou mês**. Gera todos os agendamentos e o financeiro (por sessão, pacote único ou parcelado). Pode ser **editado** ou **excluído** direto da lista (exclusão barrada quando há cobrança paga: nesse caso, cancele o lançamento). |
| **Agenda** | O usuário ligado a um profissional só enxerga os próprios atendimentos (administradores veem todos). Visões dia/semana/mês; o **mesmo profissional pode ter vários atendimentos no mesmo horário** (aparecem lado a lado; só o paciente não pode estar em dois lugares ao mesmo tempo), mas ao marcar, reagendar, arrastar ou reativar por cima de um horário ocupado o sistema mostra o **alerta de conflito** e pergunta se marca mesmo assim; os conflitos (inclusive os antigos) aparecem com um **triângulo** na agenda, e o card lista com quem; dá para **bloquear o horário** (no lançamento ou no card, mostrado com um **cadeado**), e aí ninguém consegue marcar outro atendimento daquele profissional em cima; **cada paciente tem uma cor** na agenda (a barra da esquerda do cartão continua mostrando a situação); o **atendimento em grupo** (opção no lançamento e na edição, com ícone de pessoas) deixa vários pacientes no mesmo horário com o mesmo profissional sem conflito entre eles, mas qualquer outro compromisso do profissional no horário (atendimento comum, evento ou grupo em outro horário) continua aparecendo como conflito; ao lançar pelo *Novo lançamento* ou pelas horas da agenda, o sistema **volta para a agenda** com os mesmos filtros (por exemplo, o paciente filtrado) e avisa qual lançamento foi criado, para já lançar o próximo; o botão **Adicionar evento** (ao lado de *Novo lançamento*) cria um **evento do profissional** sem paciente nem cobrança (palestra, reunião, curso…), com nome, descrição, data, início e término, que aparece na agenda em destaque, pode ser editado ou excluído ao clicar, entra no alerta de conflito e, se marcado *Bloquear a agenda nesse período*, impede novos atendimentos em cima (os eventos somem quando se filtra por paciente, tipo, ABA ou situação); filtros por especialidade (campo com pesquisa), profissional, paciente (busca por nome) e **Paciente ABA**; **arraste** um atendimento para outro dia ou horário e **estique a borda de baixo** para mudar a duração (encaixa de 15 em 15 min, como no Google Agenda); se o atendimento faz parte de um lançamento com repetição, o sistema pergunta se a mudança vale **só para ele** ou para **este e os próximos**; no card há o **lápis** (editar o lançamento) e a **lixeira**, que exclui **só aquela sessão** (os outros atendimentos do lançamento continuam e o horário fica livre; na cobrança por sessão sai também a cobrança em aberto daquele dia, e no pacote ou parcelado as cobranças não mudam; sessão com pagamento ou evolução não pode ser excluída; para excluir o lançamento inteiro, use a tela do lançamento); os atendimentos de lançamentos ABA aparecem com um **cérebro**. Ao clicar em um atendimento: informar a situação (agendamento confirmado, paciente presente, paciente ausente, paciente cancelou, profissional cancelou), reagendar, ir para o atendimento ou para o paciente. A janela (centralizada na tela) mostra quem informou a situação. O **ícone do WhatsApp**, no rodapé da janela, abre a conversa com o paciente no **WhatsApp Web** (no celular abre o aplicativo do WhatsApp); o aplicativo do WhatsApp para computador não é usado. **Limitação do navegador:** o WhatsApp Web impede que outros sites controlem a aba dele (cabeçalho `Cross-Origin-Opener-Policy: same-origin-allow-popups`), então o sistema não consegue reaproveitar uma aba já aberta e, em geral, cada envio abre uma aba nova do WhatsApp Web; para usar a mesma aba, há a extensão do navegador **WhatsApp da Clínica** (pasta `extensao-whatsapp`, para Chrome e Edge): o sistema a baixa em *Cadastros > Mensagens do WhatsApp* (com o passo a passo da instalação) e, instalada e autorizada no site, o botão leva a aba do WhatsApp Web que já está aberta para a conversa do paciente, sem abrir outra (a conversa recarrega o WhatsApp Web por alguns segundos). Sem a extensão o botão continua como descrito acima. A mensagem já vem pronta, com data, horário, serviço e profissional, para conferir e enviar; um seletor ao lado escolhe o **modelo da mensagem** (cadastrados em *Mensagens do WhatsApp*; o padrão já vem marcado); usa o telefone do paciente (ou o segundo telefone, ou o do responsável). Para funcionar, o computador precisa estar com o WhatsApp (aplicativo ou Web) conectado (a clínica escaneia o QR code uma vez). No celular (inclusive com o sistema instalado), o ícone abre direto o aplicativo do WhatsApp. |
| **Atendimento** | Tela do profissional: só os atendimentos do usuário logado (o usuário precisa estar vinculado a um profissional em *Usuários*), com filtro de **data inicial e final**, situação e a **evolução** de cada atendimento. O **administrador** vê os atendimentos de todos (e filtra por profissional). Quem registrou a evolução ou informou a situação fica gravado com o nome do usuário, inclusive quando é o administrador. As evoluções aparecem na aba Sessões do paciente. Faz parte do módulo Agenda. |
| **Financeiro** | Contas a receber e a pagar (com parcelamento e baixa), extrato por conta com saldo corrido e fluxo de caixa (realizado × previsto). Nos totais de Contas a receber, Contas a pagar e Painel, o valor em aberto soma só **o que está vencido mais o mês atual** (com um período escolhido no filtro, soma o período); a lista abre do mesmo jeito e a situação "Todas em aberto" mostra também as futuras. **Senha do financeiro:** o *Painel financeiro* e o *Fluxo de caixa* (só do administrador) pedem uma senha própria, que vale também para o administrador; na primeira vez ela é criada na própria tela, depois fica liberada por 1 hora naquele navegador (botão *Trancar* para pedir de novo), 5 erros trancam por 5 minutos, e a troca (ou recuperação) é feita com a senha da conta do administrador. **Folha:** a folha do dia 5 (CLT) tem o seu próprio INSS, do salário mínimo (R$ 121,58, em *Parâmetros da folha*); a do dia 10 segue com o INSS dela. No cadastro do profissional, ao escolher a folha do dia 5 somem tudo o que é do dia 10 (forma de pagamento, valores por serviço, INSS de R$ 178,31, nota e taxa dos atendimentos próprios) e ficam só o valor fixo mensal e o INSS do salário mínimo; a taxa dos próprios já cadastrada é mantida. **Plano de saúde no lançamento:** o *Novo lançamento* pergunta o plano (vem preenchido com o do cadastro do paciente); trocar ali atualiza o valor sugerido pela tabela e vale só para aquele lançamento, sem mudar o cadastro. **Mensalidade:** ao colocar um lançamento em mensalidade (edição do lançamento ABA) o sistema pergunta se a mensalidade vale para **todos os serviços do paciente** (uma só, não importa quantos atendimentos, serviços ou lançamentos) ou **só para aquele serviço**; em cada caso há **uma única conta a receber por mês** (do paciente ou do serviço), não uma por lançamento; o valor do mês é a maior mensalidade entre os lançamentos dela que têm sessão naquele mês (não soma em dobro). **Mensalidade de todos os serviços e os outros lançamentos:** quando um lançamento vira essa mensalidade e o paciente tem outros serviços, o sistema **pergunta quais estão incluídos nela**: só os marcados têm as contas em aberto canceladas (com a observação, sem apagar; o que já foi pago não muda); os demais ficam **cobrados à parte** e podem ter valor por sessão ou mensalidade própria (só daquele serviço). No Novo lançamento há a caixa "Cobrar este serviço à parte da mensalidade"; na tela do lançamento há os botões "Cobrar este serviço à parte" e "Incluir na mensalidade". Cobrança cancelada por causa da mensalidade **volta a ficar em aberto** quando o lançamento passa a ser cobrado à parte ou a mensalidade fixa deixa de valer (sessão cancelada continua sem cobrança), o que já foi pago não é cobrado de novo, e a conta acompanha cancelamentos, exclusões e mudanças de mês das sessões; ao iniciar o sistema, as contas antigas (uma por lançamento) são reorganizadas. |
| **Contratos** | **Gestão de contratos** com profissionais e fornecedores (o cadastro fica em Profissionais, que também são os favorecidos das contas a pagar): ativos, a vencer, vencidos e encerrados, com **anexos** (PDF, imagens, Word, Excel…). O painel inicial avisa dos contratos que vencem em 30 dias. |
| **Estoque** | Itens, saldo mínimo, entradas/saídas/ajustes; compra pode gerar conta a pagar. **Desligado por padrão**: só aparece se o fornecedor liberar o módulo. |
| **Usuários e perfis de acesso** | O *Administrador da empresa* tem acesso total aos módulos liberados e gerencia usuários. Os demais usuários seguem um **perfil de acesso**, que define por módulo: sem acesso, *Consulta* (só vê) ou *Edita*. Cada usuário também pode ser marcado como **profissional** (telas Atendimento, Agenda e Lançamentos só com o que é dele). O **financeiro** (módulo e aba Financeiro do paciente) só aparece para quem tem o módulo liberado no perfil de acesso, também para médicos e terapeutas. Usuários só podem ser excluídos enquanto não tiverem registros (evolução, situação de atendimento); depois, apenas desativados. Cada usuário altera a própria senha em *Minha conta*. |

### Console do fornecedor

Área restrita, com login próprio e separado dos usuários da clínica, em um **caminho do mesmo domínio**:
`https://seu-dominio/sistema-admin` (configurável em `PLATFORM_ADMIN_PATH`; escolha algo pouco óbvio).
Não precisa de domínio nem certificado extras. Opcionalmente também pode responder em domínio(s) dedicado(s)
(`PLATFORM_ADMIN_HOSTS`).

- **Bloquear / liberar o sistema** (ex.: falta de pagamento), com mensagem exibida à clínica. O bloqueio vale em
  poucos segundos para quem já está logado, e o console continua acessível para você liberar.
- **Módulos liberados**: o fornecedor escolhe quais módulos aparecem. O que ele desliga some para todos, inclusive
  para o administrador da empresa (os dados são mantidos). O administrador da empresa distribui, entre os módulos
  liberados, o acesso de cada perfil.
- **Usuários da administração**: mais de uma pessoa pode acessar o console (criar, editar, redefinir senha e desativar).
- Histórico de bloqueios, liberações, mudanças de módulos e de usuários.

O caminho interno do console não existe fora dele (retorna 404), o cookie do console só é enviado a esse caminho
e as sessões do console e da clínica não se misturam.

## Rodando localmente

Pré-requisitos: Node 22+ e um PostgreSQL (o `docker-compose.yml` sobe um).

```bash
cp .env.example .env            # ajuste DATABASE_URL, AUTH_SECRET e ADMIN_*
docker compose up -d db         # ou use um Postgres seu
npm install
npx prisma migrate deploy       # aplica as migrations
npm run db:seed                 # (opcional) dados de demonstração
npm run dev                     # http://localhost:3000
```

No primeiro start, o app cria automaticamente o administrador (`ADMIN_EMAIL` / `ADMIN_PASSWORD`),
as categorias financeiras padrão e a conta "Caixa" — só quando ainda não há usuários.

Scripts úteis: `npm run lint` (checagem de tipos), `npm run build`, `npm run db:migrate` (criar migration em dev),
`npm run db:studio`.

## Variáveis de ambiente

| Variável | Descrição |
| --- | --- |
| `DATABASE_URL` | String de conexão do PostgreSQL. |
| `AUTH_SECRET` | Segredo da sessão (mín. 32 caracteres). Gere com `openssl rand -base64 48`. |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Administrador inicial (usado só quando não há usuários). |
| `PLATFORM_ADMIN_PATH` | Caminho do console do fornecedor no domínio da clínica. Padrão `/sistema-admin`; `off` desativa. |
| `PLATFORM_ADMIN_HOSTS` | (Opcional) Domínio(s) dedicado(s) ao console, separados por vírgula. |
| `PLATFORM_ADMIN_EMAIL`, `PLATFORM_ADMIN_PASSWORD`, `PLATFORM_ADMIN_NAME` | Conta do fornecedor, criada no primeiro start (só se ainda não existir nenhuma). Troque a senha em *Minha conta* do console. |
| `TZ` | Fuso horário do servidor (`America/Sao_Paulo`). |

## Deploy no Easypanel

1. **Banco:** no projeto, crie um serviço **Postgres** (versão 15+). Anote o host interno, usuário, senha e nome do banco.
2. **App:** crie um serviço do tipo **App** a partir do repositório Git (branch `main`) com **Build → Dockerfile**
   (o `Dockerfile` está na raiz). Porta do container: **3000**.
3. **Variáveis de ambiente** do app:
   ```
   DATABASE_URL=postgresql://USUARIO:SENHA@HOST_INTERNO:5432/NOME_DO_BANCO
   AUTH_SECRET=<valor aleatório com 32+ caracteres>
   ADMIN_NAME=Administrador
   ADMIN_EMAIL=<e-mail do administrador>
   ADMIN_PASSWORD=<senha forte>
   TZ=America/Sao_Paulo
   ```
4. **Domínio/HTTPS:** adicione o domínio na aba *Domains* do serviço (o Easypanel emite o certificado).
   O **console do fornecedor** usa o mesmo domínio, em `/sistema-admin` (ou o caminho de `PLATFORM_ADMIN_PATH`),
   com as variáveis `PLATFORM_ADMIN_*`. Não é preciso criar outro domínio.
5. **Deploy.** A cada start o container aplica as migrations pendentes (`prisma migrate deploy`) antes de subir o servidor.
   O endpoint `GET /api/health` serve para o health check.
6. **Backups:** habilite os backups do serviço Postgres no Easypanel (ou agende `pg_dump`). Os dados clínicos
   e financeiros ficam todos no banco.

> Troque a senha do administrador depois do primeiro acesso e mantenha `AUTH_SECRET` e `ADMIN_PASSWORD`
> fora do repositório (apenas nas variáveis de ambiente do Easypanel).

## Estrutura

```
prisma/            schema, migrations (inclui a guarda de sobreposição do paciente) e seed
src/app/(app)/     telas autenticadas (agenda, pacientes, financeiro, estoque…)
src/app/login/     autenticação
src/lib/           banco, auth, datas, dinheiro, validação, agendamento
src/components/    componentes de UI
src/proxy.ts       barreira de acesso (redireciona para /login sem sessão)
```

## Próximos passos sugeridos

- Bloqueio automático por data de vencimento da mensalidade (hoje o bloqueio é manual, no console).
- Venda de produtos nos lançamentos (os preços de produtos já ficam na tabela de preços).
- Relatórios (produção por profissional, inadimplência) e exportação CSV.
- Lembretes de consulta por WhatsApp/e-mail e portal do paciente.
- Prontuário/evolução clínica com anexos.
