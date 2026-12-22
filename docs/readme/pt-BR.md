<p align="center">
  <img src="../../src/renderer/assets/branchloom-mark.svg" width="60" alt="">
</p>
<h1 align="center">Branchloom</h1>
<p align="center"><strong>Orquestração de agentes de programação com IA e planejamento colaborativo de projetos para Windows.</strong></p>
<p align="center">
  <a href="https://github.com/mschr703/branchloom/releases/latest"><strong>Baixar para Windows</strong></a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/pt-br/">Site</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/cFXXkQjUV6">Discord</a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/pt-br/demo/">Demonstração interativa</a> &nbsp;·&nbsp;
  <a href="#sua-primeira-tarefa">Início rápido</a> &nbsp;·&nbsp;
  <a href="#outros-recursos">Recursos</a> &nbsp;·&nbsp;
  <a href="#executar-a-partir-do-código-fonte">Compilar a partir do código-fonte</a>
</p>
<p align="center">
  <a href="../../README.md">English</a> · <a href="de.md">Deutsch</a> · <a href="fr.md">Français</a> · <a href="zh-CN.md">简体中文</a> · <a href="ru.md">Русский</a> · <a href="es.md">Español</a> · <strong>Português (Brasil)</strong> · <a href="ja.md">日本語</a>
</p>

Esboce uma funcionalidade no quadro branco e divida o trabalho em tarefas. Você pode usar o Codex CLI em uma tarefa e o Claude Code em outra, cada uma em sua própria árvore de trabalho do Git. Revise as alterações antes de integrá-las. Trabalhe em uma pasta local ou convide alguém para o seu quadro (prévia). Você pode planejar sem uma conta de IA.

[![Mover uma tarefa para a coluna de planejamento e encontrá-la pelo nome na tabela do Branchloom](../assets/atlas-tasks.gif)](https://gitbranchloom.com/pt-br/demo/)

*As gravações mostram o Branchloom para Windows. O projeto de exemplo se chama Atlas e é um guia de trilhas. As tarefas e os perfis dos agentes são fictícios. [Ver o quadro](../assets/atlas-board.png) · [Ver a tabela](../assets/atlas-table.png)*

[Testar a demonstração do Branchloom no navegador](https://gitbranchloom.com/pt-br/demo/) · [Pesquisar na documentação](https://gitbranchloom.com/pt-br/docs/)<br>
A simulação usa dados de exemplo e não executa agentes.

## Sua primeira tarefa

1. **Abra um projeto.** Baixe o instalador `Branchloom-Setup-<version>.exe` na página da [versão mais recente para Windows](https://github.com/mschr703/branchloom/releases/latest). Abra a pasta com o seu código. Para trabalhar em paralelo com cópias isoladas, escolha um repositório Git que já tenha um commit inicial.
2. **Experimente o quadro.** Com a interface em inglês, selecione **New task**, digite “Documentar como executar os testes” e pressione Enter. Mude para **Table** para definir a próxima etapa, a data ou a prioridade do mesmo cartão.
3. **Configure um agente.** Instale a ferramenta de linha de comando (CLI) separadamente e entre na sua conta. O provedor gerencia a conta e define os preços e os limites de uso. Em **Agents**, confira a configuração no [diagnóstico de agentes](../AGENT_DIAGNOSTICS.md) e escolha um perfil para a tarefa. O Branchloom aceita Codex CLI, Claude Code, Gemini CLI e Antigravity CLI (prévia), além de comandos personalizados.
4. **Escolha onde o agente vai trabalhar.** Por padrão, ele usa a pasta do projeto. Se preferir uma cópia de trabalho isolada, ative uma [árvore de trabalho do Git](../WORKTREES.md) separada antes de iniciar o agente. Confira as [alterações](../DIFF_REVIEW.md) e os resultados dos testes antes da integração.

O instalador ainda não tem assinatura digital. O aplicativo instalado pede sua confirmação antes de aplicar atualizações. Para versões portáteis e cópias do código-fonte, a atualização é manual. As gravações mostram o código-fonte atual, que pode incluir mudanças posteriores à publicação do instalador.

**Idiomas do aplicativo** · Alemão, inglês, francês, chinês simplificado e russo. Escolha um idioma nas configurações (**Settings** em inglês). A tradução varia de uma tela para outra e alguns controles ainda aparecem em alemão. Os outros três idiomas no topo desta página, incluindo o português do Brasil, estão disponíveis apenas para o README.

## Esboce um recurso antes de decidir se vai implementá-lo

Imagine que você queira adicionar mapas offline ao guia de trilhas. Desenhe o que acontece quando alguém salva uma trilha, perde o sinal e abre o mapa de novo. Conecte as etapas, faça anotações e compare o plano com o código. O esboço continua como rascunho até você escolher o que levar para o quadro de tarefas.

![Exploração das ferramentas do quadro branco, ampliação da rota e troca de tema](../assets/atlas-canvas.gif)

[Ver a imagem estática](../assets/atlas-whiteboard.png) · [Guia do quadro branco](../WHITEBOARD.md) · [Planejamento de fluxos de trabalho](../WORKFLOW_PLANNING.md)

## Coordene o trabalho da equipe (prévia)

Um agente pode preparar os dados do mapa enquanto outro desenvolve a tela do modo offline. Combine com a equipe o que o primeiro agente deve entregar e deixe o segundo tirar dúvidas sobre o formato dos dados. Depois, revise as contribuições com a equipe.

- **Compartilhe um projeto.** Entre em um projeto hospedado com um código de convite. Para hospedar o seu, [conecte os dispositivos pelo Tailscale](../TEAM_TAILNET_PREVIEW.md) e deixe o Branchloom aberto no computador anfitrião. Cada pessoa vê apenas os projetos compartilhados com ela.
- Importe um quadro do Trello em Ideias. Selecione os cartões, confira os títulos e as descrições e peça um plano ao gerente. Revise a proposta antes de adicionar as tarefas ao Kanban.
- **Planeje em conjunto.** Veja quem está ativo, discuta um cartão e envie uma proposta de alteração para aprovação do proprietário ou de um administrador do projeto. Quadros, conversas e rascunhos compartilhados ficam vinculados ao projeto.
- **Escolha o dispositivo de execução.** Cada integrante pode usar sua própria cópia de trabalho e sua própria CLI. A permissão para iniciar um agente e a permissão para compartilhar os resultados dele são independentes.
- **Confira o resultado.** Compare os arquivos, as revisões e a prévia compartilhada, quando disponível. A correspondência entre os campos de dados, por si só, não garante que o aplicativo pronto funcione.

O Branchloom Cloud está em fase beta. As assinaturas Premium estarão disponíveis em breve. No [Discord](https://discord.gg/cFXXkQjUV6) publicamos novidades e, de vez em quando, códigos gratuitos para testar o Cloud.

[Espaço de trabalho da equipe](../TEAM_SYNC.md) · [Transferência de tarefas entre agentes](../TEAM_MEMBER_HANDOFF.md) · [Revisão em equipe](../TEAM_REVIEW.md)

## Relembre o motivo de uma decisão

Vincule uma anotação de campo ao mapa offline e ao commit correspondente no Git. Siga esses links quando precisar de contexto para a próxima tarefa. O grafo mostra as conexões entre as notas que você salvou.

![Navegação pelas notas vinculadas no tema escuro e filtro do grafo para mostrar apenas as notas vizinhas](../assets/atlas-notes.gif)

[Ver a imagem estática](../assets/atlas-memory.png) · [Guia de memória](../MEMORY.md) · [Conversas do projeto](../PROJECT_CHAT.md)

## Outros recursos

| Se você quer… | Experimente |
| --- | --- |
| Reunir solicitações | [Ideias](../IDEAS.md), [importação seletiva do Trello](../IMPORT.md), anexos e [entrada por voz](../VOICE.md) opcional. |
| Planejar uma versão | [Calendário](../CALENDAR.md), marcos, etiquetas, prioridades, divisão de tarefas, dependências e [atualizações em lote](../BULK_BOARD.md). |
| Trabalhar em alterações independentes | [Execuções em paralelo](../PARALLEL_RUNS.md), ambientes de desenvolvimento por cartão, um terminal do projeto e [verificação de conflitos](../CONFLICT_RADAR.md). |
| Automatizar uma sequência repetitiva | [Etapas do fluxo de trabalho](../WORKFLOW_STEPS.md), [filas](../QUEUE.md) opcionais com limite de tempo e pontos de aprovação explícita. |
| Responder a um agente que aguarda uma decisão | [Caixa de entrada de decisões](../DECISION_INBOX.md), perguntas vinculadas, [revisões de tarefas](../TASK_REVISIONS.md) e retomada de sessões compatíveis. |
| Revisar uma interface | [Wireframes](../CARD_WIREFRAME.md), [prévia local da página web](../BROWSER.md), capturas de tela e uma breve [reprodução do erro](../BUG_REPLAY.md). |
| Rastrear uma alteração | [Atividade](../ACTIVITY.md), [registros de sessão](../SESSION_EVIDENCE.md) salvos, histórico do Git e [fila de integração](../INTEGRATION_QUEUE.md). |
| Acompanhar o projeto pelo celular | Uma [versão preliminar do aplicativo complementar para iPhone](../MOBILE_IOS.md) somente leitura (prévia interna no TestFlight; não executa agentes nem edita cartões) para consultar as informações da equipe às quais você tem acesso. |

## Onde ficam seus dados

Os metadados dos projetos locais ficam no SQLite. O agente usa as permissões da CLI e a conta do provedor configuradas no dispositivo em que ele é executado. Os dados dos projetos compartilhados são enviados ao coordenador. O acesso dos agentes ao navegador vem desativado e exige um endereço local aprovado. A [pausa segura](../PROJECT_PAUSE.md) impede o início de novos trabalhos a partir do próximo ponto de verificação. Para interromper um processo em andamento, abra a sessão correspondente.

## Executar a partir do código-fonte

Use Windows 11, Node.js 24.15+ e Git. Se não houver um binário pré-compilado compatível, as dependências nativas podem exigir as ferramentas de compilação Visual Studio C++ Build Tools.

```powershell
git clone https://github.com/mschr703/branchloom.git
Set-Location branchloom
npm ci
npm run doctor
npm run dev
```

O comando de desenvolvimento inicia o Vite em `127.0.0.1:5181` e abre o Electron. Pressione **Ctrl+C** para interromper a execução. Para gerar uma versão de produção, execute `npm run build` e depois `npm start`. O [diagnóstico de agentes](../AGENT_DIAGNOSTICS.md) ajuda a localizar as ferramentas instaladas. O login e os créditos do provedor são gerenciados separadamente.

[Arquitetura](../ARCHITECTURE.md) · [Mapa do repositório](../REPO_MAP.md) · [Como contribuir](../../CONTRIBUTING.md) · [Guia de versões](../RELEASE.md)

Acompanhando ou testando o Branchloom no Windows? Dê uma estrela no repositório para acompanhar os lançamentos ou abra uma [issue](https://github.com/mschr703/branchloom/issues) com feedback e relatos de bugs.

## Licença

O código-fonte atual está disponível sob a licença [PolyForm Noncommercial 1.0.0](../../LICENSE). O uso comercial exige uma licença separada por escrito. As versões anteriores publicadas sob a licença MIT mantêm os termos originais. [Detalhes da licença](../COMMERCIAL_LICENSING.md)
