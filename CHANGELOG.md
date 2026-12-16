# Histórico de versões

## 1.52.3 — 16/12/2026

- Recebimento com cheques ou boletos: a grade agora aceita **até 36 linhas** por pagamento (antes eram 12). A divisão automática reparte o valor entre todas as linhas, e o recibo impresso continua na página seguinte quando passa de uma folha.

## 1.52.2 — 15/12/2026

- Demonstrativo da ordem › **Pagamentos registrados**: cheques e duplicatas aparecem com sigla e parcela — **CE** (cheque emitente), **CT** (cheque terceiro), **DE** (duplicata emitente) e **DT** (duplicata terceiro), ex.: "DE 3/8". O **CPF/CNPJ** de quem responde pelo título aparece logo abaixo, inclusive no emitente. Uma legenda das siglas fica abaixo da tabela.

## 1.52.1 — 12/12/2026

- Automação de cobrança › **Próximos envios** agora é uma tabela: cada cliente numa linha e os próximos dias nas colunas, com um sinal verde nos dias em que o aviso sai. A coluna de hoje mostra a situação do envio. Quem tem dias fixos aparece como "às Ter, Qui".
- Automação de cobrança › **O que enviar** ficou mais simples: à mostra só **Vales em aberto**, **Parcelas vencidas** e os **dias de contato**. As demais opções estão em **Mais opções** e continuam funcionando.

## 1.52.0 — 12/12/2026

- Venda, orçamento e compra: o produto escolhido entra sempre **no topo da lista**. As listas carregadas e a busca de produtos mostram primeiro o que o cliente mais compra, depois em ordem alfabética.
- Compras: a **compra começa vazia**. Use **Carregar últimas 5 compras** para trazer os itens. A forma padrão agora é **Vale — pagar depois**.
- Compras: o **orçamento novo já vem com os produtos que você costuma comprar** do fornecedor. O que não for pedir é só excluir.
- Compras: dá para **editar compra já finalizada**, inclusive o valor pago e a forma. Editar também aparece na aba Vales e nos detalhes da compra.
- Compras: nova **Gestão de pagamentos**, no mesmo formato do recebimento de vales. Lance um ou vários pagamentos (PIX, dinheiro, boleto, cheque…) para uma compra ou para vários vales selecionados. O gerente pode excluir um pagamento lançado errado.
- Ordem de cobrança: o quadro dos vales abre **ordenado pela data de emissão**. As colunas continuam ordenáveis.
- Automação de cobrança: **dias da semana do contato** (ex.: terça e quinta), no padrão geral ou na ficha do cliente. Nova opção **Vales em aberto**: lista cada vale com a data de emissão, o saldo e há quantos dias está vencido, com o total em aberto e o vencido.

## 1.51.2 — 11/12/2026

- Automação de cobrança › Próximos envios: botão **Escolher responsáveis** para definir quem cuida de vários clientes de uma vez. Mostre só os sem responsável ou todos com saldo, busque pelo nome, marque os clientes e escolha a pessoa: **Definir como único**, **Adicionar** ou **Tirar**.
- **Vendedor da última venda** continua disponível, mas agora só nos clientes marcados, e dá para trocar a sugestão por qualquer outra pessoa antes de salvar.
- Cada cliente da lista também aceita adicionar ou tirar responsáveis um a um. Nada muda até clicar em **Salvar responsáveis**.

## 1.51.1 — 11/12/2026

- Automação de cobrança: o passo 3 agora é **Próximos envios**. Mostra, dia a dia, quem vai receber o quê nos próximos 7, 14 ou 30 dias, com o último aviso de cada cliente.
- No topo do painel: se a rotina está rodando e quando verificou pela última vez, desde quando o sistema está ligado e quais envios de hoje ainda não saíram, com o motivo.
- Computador desligado no dia previsto: o cliente aparece em hoje com a etiqueta **previsto dd/mm** e o aviso sai assim que o sistema liga.
- **Periodicidade por cliente** direto na lista: mude os dias e confirme com Enter; o ícone de voltar devolve ao padrão geral. As outras escolhas da ficha não mudam.
- Sem internet logo após ligar o computador: o envio espera a conexão e é tentado de novo a cada minuto, em vez de virar "conferir" e travar o cliente o dia todo.

## 1.51.0 — 11/12/2026

- Relatórios › **Vales**: ao escolher um cliente, aparece o relatório no formato da planilha: **vale anterior**, vales do período e **total vales** de um lado; **cheques** e **duplicatas** a vencer do outro.
- Logo abaixo, o que precisa de atenção: saldo **em aberto sem cobertura**, vales que parecem pagos mas dependem de **títulos a compensar**, títulos **vencidos sem compensar** e **recusados**.
- Sub-aba **Vales**: mostra quanto de cada vale foi pago em dinheiro/pix/cartão, em cheque e em boleto, e o que ainda falta compensar. A seta abre os cheques e boletos daquele vale.
- Sub-aba **Cheques e boletos**: todos os títulos do cliente, do emitente ou de terceiros, com vencimento, situação e quais vales e ordens cada um pagou. Dá para filtrar e agrupar por mês de vencimento.
- Botão **Imprimir relatório** imprime tudo junto.

## 1.50.4 — 10/12/2026

- Automação de cobrança: **Últimas mensagens** mostra uma linha por mensagem enviada, só as 10 mais recentes; a seta ao lado dos clientes mostra o texto. As antigas saem sozinhas e o banco não cresce com o tempo. Mensagens que precisam de conferência ficam na lista até serem resolvidas.
- Computador desligado no meio de um envio: na volta, a mensagem aparece como "conferir" e o cliente volta a ser avisado no dia seguinte, sem ficar travado.
- Base de demonstração: a rotina diária e o **Executar agora** também enviam, com a mensagem marcada como TESTE, para testar sem usar a base real.

## 1.50.3 — 10/12/2026

- Criar ordem de cobrança: clique no título das colunas **Vale**, **Emissão** ou **Saldo** para ordenar a lista do maior para o menor; clicando de novo, inverte. A seta mostra a ordem em uso.

## 1.50.2 — 10/12/2026

- Relatório de vendas: o card **Ticket médio** foi trocado por **Lucro / m**, o lucro dos itens vendidos em metro dividido pelos metros vendidos. Ex.: R$ 300 de lucro em 100 m = R$ 3,00 por metro. Os descontos entram na conta.

## 1.50.1 — 10/12/2026

- ATUALIZAR SISTEMA mais confiável: encerra de verdade o servidor e o processo do WhatsApp antes de instalar, e não falha mais quando algum arquivo do projeto foi alterado na máquina.
- Sem internet, a atualização avisa o erro em vez de terminar como se tivesse atualizado. Quando não há versão nova, mostra que o sistema continua na mesma versão.
- Se a atualização falhar no meio, o sistema que já estava instalado é religado.
- O erro aparece na própria janela do ATUALIZAR SISTEMA e fica salvo em .runtime\ultima-operacao.log.

## 1.50.0 — 10/12/2026

- **Cobrança pelo Telegram:** em Configurações → Automação, quatro passos: salvar o token do bot, convidar cada vendedor (QR ou link; o vínculo aparece sozinho quando ele toca em Iniciar), definir os responsáveis dos clientes (com sugestão pelo vendedor da última venda) e ligar o envio automático.
- Todo dia, no horário escolhido, cada vendedor recebe **uma mensagem** com os clientes dele que entraram em alguma regra: parcelas vencidas há mais de N dias, parcelas a vencer, cheques e duplicatas a compensar e saldo acima do limite. Cada cliente pode ter regras próprias na ficha.
- O saldo da mensagem é o mesmo "Pendente" da ficha; vales em ordem de cobrança e bônus do cliente aparecem na mensagem. **Executar agora** dispara a rotina fora do horário, sem repetir o mesmo cliente no mesmo dia.
- O WhatsApp fica desativado na tela por enquanto.
- Demonstrativo de saldo do cliente: mostra o bônus disponível e quanto fica a pagar depois dele.
- Compras: vários orçamentos abertos por fornecedor, com editar, comprar, imprimir, duplicar, cancelar, reabrir e excluir. Cancelar a compra devolve o orçamento de origem.
- A senha de operação vale só nas vendas; as demais autorizações pedem a senha do gerente.
- Cheque e duplicata do emitente trazem nome e CPF/CNPJ do cadastro do cliente.
- Relatório de vendas: % de lucro por venda, % de lucro médio, % sobre o custo, ticket médio e preço médio por metro/unidade.

## 1.49.1 — 04/12/2026

- Editar um fornecedor ou um material por uma tela que não envia o campo "ativo" não o inativa mais; o valor atual é mantido. No fornecedor, o mesmo vale para o WhatsApp.
- Editar fornecedor ou material que não existe mais responde "não encontrado", em vez de fingir que salvou.

## 1.49.0 — 04/12/2026

- Recibo de pagamento (vale e ordem): na linha **Total vales** aparece a média das datas de emissão; na linha **Total pagamentos**, a média das datas dos pagamentos. Logo abaixo, a nova linha **Média dias** mostra quantos dias separam as duas médias. Títulos recusados não entram na média. O mesmo recibo aparece nos detalhes do vale e da ordem.
- Vale que está numa ordem de cobrança: uma faixa azul no topo, em todas as abas, avisa "Vale vinculado à ordem de cobrança #N", com os botões **Ver comprovante** e **Abrir ordem**. A aba Recebimentos do vale passa a mostrar o comprovante da ordem; "Ver só este vale" volta ao recibo individual. O aviso aparece também quando a ordem já foi finalizada.
- Detalhe da ordem: aviso de que os vales listados são pagos e alterados pela ordem, e onde fica o comprovante.
- Cadastro de clientes: a lista ficava em ordem "maiúsculas primeiro", então um cliente renomeado (ex.: "bruno" para "BRUNO") pulava para outra página e parecia sumir. Agora a ordem ignora maiúsculas e acentos, e depois de renomear a lista já mostra o cliente com o nome novo.
- Busca de clientes ignora acentos e espaços extras ("joao" encontra "JOÃO") e acha CPF/CNPJ e telefone com ou sem pontuação. Vale para o cadastro, a carteira e os pagamentos.
- Editar um cliente por uma tela que não envia o campo "ativo" não inativa mais o cliente.
- Compras: a data de hoje vinha como a de amanhã quando a compra era lançada depois das 21h. Corrigido.
- Compras: item com custo vazio ou zero não é mais aceito, porque zerava o custo do produto.
- Compras: botão **Pagar total** ao lado do valor pago, e mensagem mais clara quando o valor pago é menor que o total.
- Compras: uma compra lançada com data antiga não troca mais o custo do fornecedor pelo dessa compra; vale o da compra mais recente.
- Compras: pagamento de vale de compra exige data válida e forma de pagamento conhecida; vencimento inválido é recusado, e a edição de compra com saldo exige vencimento.

## 1.48.1 — 27/11/2026

- Configurações → Usuários e senha de operação mais simples: trocar a senha de operação é só digitar a nova duas vezes e salvar. Menos texto na tela.
- Nova senha de vendedor e desativar usuário agora são feitos na própria tela, sem as caixas do navegador. O botão "Remover", que fazia o mesmo que "Desativar", saiu.
- A troca da senha do gerente fica só em Sistema, senha do gerente e backups. O caminho do script de recuperação aparece em "Esqueceu a senha?".
- Estornar recebimento na carteira do cliente pede a senha de operação numa janela do sistema, com a senha escondida.

## 1.48.0 — 27/11/2026

- Duas senhas diferentes. **Senha de operação**, em Configurações → Usuários e senha de operação: usada nas vendas para liberar preço, cancelar, devolver, reabrir e estornar; pode ser digitada por quem o gerente autorizar. **Senha do gerente**, em Configurações → Sistema, senha do gerente e backups: entra no sistema como gerente e dá acesso a tudo. O sistema não aceita as duas iguais.
- Ao atualizar, a senha que a loja já usava vira a senha de operação, e o gerente precisa criar uma senha nova, só dele, no próximo login.
- O comando de recuperação da senha do gerente mudou de lugar: `scripts\recuperacao\senha-gerente\RESETAR SENHA DO GERENTE.cmd`. Ele volta a senha do gerente para `Altinopolis` e não mexe na senha de operação.
- Planilhas: botões **AutoSoma** e **Média** no topo, como no Excel. Selecione os valores e clique: o resultado vai para a célula logo abaixo (ou à direita, se a seleção for uma linha). Com uma célula vazia selecionada, usa os valores logo acima.
- Planilhas: datas como `10/11/2026` são reconhecidas. A Média de datas mostra a data média, e a barra de baixo mostra data média, primeira e última ao selecionar datas.
- Planilhas: barra de ferramentas em uma linha só e grade mais alta, ocupando a tela. Limpar, excluir e recarregar ficam no botão "…".

## 1.47.0 — 27/11/2026

- Planilhas com 500 linhas e 15 colunas (A a O), no lugar de 1.000 linhas e 10 colunas. Digitação, rolagem e cálculos continuam rápidos.
- Até cinco planilhas, no lugar de três.
- Ao atualizar, o conteúdo que estava depois da linha 500 é apagado e o ajuste fica registrado na auditoria.

## 1.46.0 — 27/11/2026

- Planilhas: botão "Copiar como imagem" gera uma imagem das células selecionadas, com valores, negrito, cores e larguras das colunas, como no Excel, pronta para colar com Ctrl+V no WhatsApp ou no e-mail. Quando o navegador não permite copiar, a imagem é baixada.
- Planilhas: botão "Enviar imagem no WhatsApp" mostra a prévia e envia a seleção, com legenda, a um contato com número salvo na Automação, pelo WhatsApp conectado ao sistema.

## 1.45.0 — 26/11/2026

- WhatsApp da automação de cobrança roda dentro do próprio sistema, sem Docker nem mensalidade. O celular é pareado pelo QR na aba Automação.
- Situação da conexão na tela, com opções para reconectar e para desconectar e limpar a sessão. O WhatsApp roda num processo separado e reinicia sozinho se parar, sem afetar o restante do sistema.
- Telegram como canal reserva quando o WhatsApp estiver fora do ar. Sem canal disponível, o relatório espera a conexão voltar.
- Aviso pelo Telegram aos administradores quando o WhatsApp fica mais de 30 minutos desconectado.

## 1.44.0 — 26/11/2026

- CPF/CNPJ do titular exibido nos cheques e duplicatas de terceiro, no demonstrativo da ordem e no comprovante de pagamento do vale. Descrições longas quebram linha e a data de vencimento usa fonte menor para caber sem quebra.
- Aba de automação para o gerente definir periodicidade, atraso, saldo mínimo e orientação ao vendedor. A ficha de cada cliente permite personalizar cada campo.
- Relatórios das parcelas de vales em aberto por cliente e vendedor, com envio programado por WhatsApp via WAHA + NOWEB ou por Telegram. Inclui prévia, histórico e teste de PDF ou imagem.

## 1.43.0 — 20/11/2026

- Seleção do fornecedor antes de acessar Orçamento, Compra, Histórico e Vales. As quatro abas exibem apenas os registros do fornecedor selecionado.
- Um orçamento de compra aberto por fornecedor, reaberto automaticamente. A busca oferece apenas produtos do catálogo desse fornecedor e o orçamento pode ser levado para a conferência da compra.
- Se houver orçamentos abertos duplicados, o mais recente continua vigente e os anteriores ficam registrados como cancelados.
- Histórico de compras do cliente com fornecedor por produto na tela, na impressão e no CSV.
- Campos de PIN administrativo limitados a quatro dígitos, com opção de usar a senha do gerente. Campo de quantidade ampliado na venda.
- Caminho da pasta do Google Drive editável diretamente nas configurações de backup. O seletor do Windows continua disponível no navegador local do servidor.

## 1.42.0 — 17/11/2026

- Datas e outros textos iniciados por números preservados nas células; operações exigem `=`. Agregações ignoram textos e datas literais.
- Cópia de intervalos completos em TSV compatível com Excel e colagem com suporte a células vazias, aspas, tabulações e quebras de linha internas.
- Cor, negrito e formato de moeda aplicados a todas as células selecionadas, preservando as demais propriedades.
- Demonstração reversível de impressão da seleção das planilhas, com prévia isolada, orientação A4 e impressão/PDF apenas das células selecionadas, inclusive fora da tela.
- Ajuste de largura das colunas das planilhas por arraste no cabeçalho, teclado ou dois cliques para adequar ao conteúdo de todas as linhas. Larguras salvas por planilha e preservadas ao limpar as células.

## 1.41.1 — 14/11/2026

- Valor recebido e observação deslocados para a esquerda no comprovante de venda/vale, com mais espaço para o texto e as mesmas dimensões de impressão.

## 1.41.0 — 14/11/2026

- Acesso às planilhas no menu do gerente.
- Fórmulas de soma, média e mediana por seleção de uma linha ou coluna, com resultado na célula escolhida.
- Ao sair com alterações pendentes, opções para salvar, descartar ou continuar editando.

- Seleção de intervalos nas planilhas por arraste, Shift + clique e Shift + setas, com média, soma, mínimo, máximo e contagem de números na barra junto às abas.
- Formatação por célula nas planilhas com negrito, sem negrito e cores de texto preto, vermelho, verde e amarelo, preservada ao salvar e reabrir.
- Planilhas com salvamento no banco, até três documentos de 1.000 linhas por 10 colunas, proteção contra conflitos de edição e grade com renderização das linhas visíveis.
- Criação e troca de planilhas, edição de nome e confirmação com senha do gerente para limpar ou excluir; removidos exemplos e avisos de protótipo.
- Corrigido arredondamento de meio centavo em devoluções que causava divergência entre o total exibido e o total ao salvar, inclusive ao editar vendas com ajustes de quantidade, preço e desconto.
- Referência do fornecedor sempre visível nos produtos do orçamento; códigos de produto e fornecedor ausentes representados por `##`, inclusive no orçamento de compra e na impressão.
- Aba de observação de pagamento na gestão de recebimentos, salva para todo o vale ou ordem, separada das anotações da venda e dos lançamentos individuais.
- Filtro de produto por digitação no histórico do cliente, sem distinção entre acentos e maiúsculas, com contagens das categorias e exportação dos itens filtrados.

## 1.40.35 — 11/11/2026

- Busca por número da ordem e por número do vale vinculado na aba Ordens.
- Atualização de saldos e situações nas listas após recebimentos, sem recarregar a página.
- Vales de saldo devedor aparecem em Cobranças e ficam fora dos históricos de vendas comerciais.

## 1.40.34 — 10/11/2026

- Campo Devedor dos comprovantes calculado pelo valor original dos vales menos o total pago, inclusive quando o saldo foi transferido para outro vale.

## 1.40.33 — 04/11/2026

- Cabeçalhos e valores financeiros alinhados na grade de ordens, sem quebra dos valores monetários.
- Botões de ações dos vales com espaço reservado para evitar sobreposição em resoluções menores.
- Demonstrativo da ordem de cobrança ampliado de 170 para 185 mm na impressão, centralizado no A4.

## 1.40.32 — 03/11/2026

- Criação de ordem de cobrança com vales ordenados do maior saldo para o menor.
- Total abaixo dos valores dos vales, alinhado à coluna de saldo para facilitar a conferência da soma.

## 1.40.31 — 03/11/2026

- Demonstrativo da ordem de cobrança com largura de impressão reduzida de 200 mm para 170 mm, centralizado no A4.
- Fonte de impressão aumentada para 7,2 pt, no tamanho base do comprovante de venda, com títulos e totais em 9 pt.

## 1.40.30 — 30/10/2026

- Restaurado o status Vencido/Vencida, mantendo os registros vencidos no filtro Em aberto.


## 1.40.29 — 30/10/2026

- Vales com saldo continuam visíveis em Em aberto e Vencidos mesmo quando vinculados a uma ordem; recebimento segue direcionado à ordem.
- Identificação Em aberto · vencido em cobranças, ordens, ficha do cliente e compras.
- Filtros de atraso das cobranças consideram a próxima parcela pendente, sem classificar parcelas já pagas como vencidas.


## 1.40.28 — 30/10/2026

- Bônus e dívida ajustáveis no recebimento; acréscimos rateados nos próprios vales, com registro da origem e reversão no estorno.
- Grade de até 12 cheques ou boletos com divisão automática ou valores manuais e número obrigatório em cada título.
- Cheques e boletos listados individualmente, com número, titular, vencimento e valor; edição pela grade e remoção individual antes de salvar.
- Tela de recebimento adaptada para ordens e vales individuais, com lateral simplificada e confirmação dos valores.


## 1.40.27 — 29/10/2026

- Recebimento ampliado, com margens externas e mais espaçamento no cabeçalho, campos e lista de pagamentos.
- Compras organizado nas abas Orçamento, Compra, Histórico e Vales; Orçamentos abertos passa a ser uma subaba de Orçamento.
- Formulários de orçamento e compra separados, com navegação para conferência preservando os itens do orçamento.
- Lateral do recebimento simplificada para bônus/diferença, juros e total, com confirmação dos valores antes de salvar.
- Diferença devedora e bônus excedente podem ser reduzidos ou zerados, com registro dos ajustes, preservação do dinheiro recebido e reversão no estorno.
- Cheques e boletos na sequência nome, CPF/CNPJ, valor, vencimento e número; edição sem inclusão de novas linhas e nome do terceiro na lista.
- Botão de adicionar pagamento com texto branco e lista com fonte mais legível.


## 1.40.26 — 28/10/2026

- Cobranças com colunas Nº e Origem, links compactos para vales e ordens e remoção do texto de transferência.
- Listagem de ordens em tabela com número, status, cliente, quantidade de vales, negociado, pago, restante e ações Detalhes e Receber.
- Cheques e boletos mostram vínculos da ordem ou do vale individual, evitando repetir os vales da ordem.
- Correções de pagamentos concentradas em Receber; detalhes exibem pagamentos apenas para consulta.
- Botões de edição padronizados como Salvar em verde e Cancelar em vermelho.

## 1.40.25 — 28/10/2026

- Listagens de vales e ordens com acessos separados: Detalhes e Receber.
- Recebimentos em painel compacto, com campos por forma de pagamento, lista editável e totais recalculados antes de salvar.
- Lista consolidada em transação única, com proteção contra envio duplicado.
- Seleção de bônus preenche o saldo disponível no campo de valor; banco e telefone removidos da tela de pagamento.
- Restauração de vales e ordens cancelados com senha administrativa, preservação do histórico e recálculo dos saldos; reabertura de finalizados preservada.

## 1.40.24 — 28/10/2026

- Demonstrativo atualizado da ordem de cobrança ampliado de 160 mm para 200 mm, compensando os 4 cm faltantes na horizontal.
- Margens laterais de impressão ajustadas para 5 mm no A4, preservando margens verticais e tamanho das letras.

## 1.40.23 — 27/10/2026

- Fundos brancos nos comprovantes, vales e demonstrativos para economizar toner, com destaque cinza claro restrito aos totais.
- Removidos os preenchimentos dos cabeçalhos, rodapés e linhas de devolução, preservando bordas e identificação dos valores.
- Demonstrativo e recibo de recebimentos da ordem alinhados à largura útil de 160 mm dos vales, mantendo altura variável e paginação.
- Validados 13 cenários de impressão, incluindo fundos, larguras, duas vias e as 15 linhas dos vales.

## 1.40.22 — 26/10/2026

- Corrigido o saldo devedor de vales com transferências anteriores, evitando cobrar novamente valores já destinados a um vale residual.
- Novas finalizações salvam uma cópia independente do demonstrativo no banco, com pagamentos e devedor daquele momento, acessível nas abas Vale finalizado e Ordem finalizada.
- Comprovantes finais preservados após reabertura, novas finalizações e pagamentos nos vales residuais; documento do vale e recibos de recebimento mantidos separados.
- Corrigidos o carregamento das finalizações na listagem e a troca de documentos para impedir perda da aba ou exibição de recebimentos anteriores.
- Validados o exemplo do vale de R$ 109,90 com pagamento de R$ 40,00, a finalização do residual, os recibos, a persistência e a navegação das abas.

## 1.40.21 — 23/10/2026

- Cobranças e ordens iniciam com o filtro Em aberto; documentos sem saldo ficam em Quitados e Todos.
- Situações dos vales padronizadas como Em aberto, Quitado e Vencido; ordens também classificadas pelo saldo financeiro e vencimento.
- Valor original identificado como Valor do vale, com indicação de saldo transferido para evitar confusão com dívida em aberto.
- Data de novas ordens definida pelo servidor no dia da criação, no fuso de São Paulo; emissão e demais dados originais dos vales preservados integralmente no agrupamento.
- Data da ordem exibida nos detalhes e coluna de emissão dos vales identificada explicitamente no demonstrativo.

## 1.40.20 — 22/10/2026

- Restaurado o layout do comprovante de vendas com exatamente 15 linhas por via, na altura do formulário da impressora do cliente.
- Forma de pagamento, valor recebido e observação permanecem na mesma faixa; observações excedentes são cortadas sem deslocar a tabela, a assinatura ou o total.
- Bônus, transferências, descontos, ajustes de devolução e crédito na carteira acomodados na área inferior, sem reduzir a quantidade de linhas ou alterar as medidas das duas vias.

## 1.40.19 — 19/10/2026

- Recibos acumulados de vales e ordens exibem Total, Pago, Devedor e Bônus em duas linhas compactas, sem saldo negativo ou demonstrativo de bônus redundante.
- Pagamentos por cheque e boleto mostram as siglas CQ, CQ-TER, BO e BO-TER com o nome do titular.
- Layout dos recibos de recebimento reduzido e preparado em preto e branco para impressão em uma página A4 nos casos revisados.

## 1.40.18 — 19/10/2026

- Finalização de ordens ganha comprovante próprio em duas vias, com a soma dos vales, total pago e saldo ou bônus; a aba Comprovante aparece após finalizar e é removida ao reabrir.
- Detalhes da ordem e rodapé do demonstrativo mostram Total, Pago, Devedor e Bônus calculados sobre a soma dos valores originais dos vales.
- Comprovantes e demonstrativo impresso passam a usar fundo branco e menos negrito para economizar tinta.

## 1.40.17 — 19/10/2026

- O demonstrativo de bônus do recibo de vale calcula o excedente pela diferença entre o total dos pagamentos exibidos e o valor original do vale, sem somar créditos anteriores de devoluções.

## 1.40.16 — 17/10/2026

- Demonstrativo da ordem de cobrança com apenas o total dos vales, total único dos pagamentos e saldo calculado pela diferença entre eles; títulos aguardando compensação já entram no total pago.
- Pagamentos do demonstrativo exibem o valor na última coluna e o nome do titular após o número de cheques e boletos, quando informado.
- Recibo de pagamento da ordem mostra TOTAL PAGAMENTOS na tabela e SALDO (TOTAL VALES - TOTAL PAGAMENTOS) em uma linha separada abaixo.

## 1.40.15 — 17/10/2026

- Bônus disponível como forma de pagamento, com valor editável e validação do saldo da carteira; removidos o seletor anterior e os textos adicionais nos indicadores e na grade de pagamentos.
- Vales vinculados à ordem exibem número, data, valor e totais de pago e devedor.
- Vales de saldo devedor mostram a origem e o valor nos campos unitário e total da impressão.
- A finalização do vale abre diretamente o comprovante acumulado de recebimentos. O demonstrativo de acerto mostra a linha PAGO negativa e identifica o excedente como bônus gerado.
- Comprovantes exibem o pagamento integral, incluindo o excedente convertido em bônus, com rateio para pagamentos compartilhados; adicionados saldo devedor, demonstrativo de bônus e destaque da transferência para outro vale.

## 1.40.14 — 16/10/2026

- A indicação “Pagamentos gerenciados pela ordem” e o acesso à ordem aparecem somente para vales efetivamente vinculados a uma ordem aberta. Vales finalizados sem ordem e vínculos de ordens canceladas deixam de exibir essa indicação.

## 1.40.13 — 16/10/2026

- Histórico de vendas sem os atalhos redundantes de devolução na lista e nos detalhes; a devolução continua disponível no fluxo da venda.
- Em vales finalizados, “Reabrir para editar” fica no rodapé, à direita.
- Grade de pagamentos sem a linha “Excedente em bônus” abaixo do valor recebido.

## 1.40.12 — 16/10/2026

- Vales gerados com saldo devedor mostram a origem somente na linha de criação do Histórico, com link direto para a ordem de cobrança; origens sem ordem mantêm links para os vales anteriores.
- A aba Recebimentos vazia ocupa a área da modal, mantendo os botões de cancelar e finalizar no rodapé.

## 1.40.11 — 16/10/2026

- Exclusão e estorno de recebimentos recalculam o pago a partir dos lançamentos ativos quando devoluções ou edições antigas limitaram o valor gravado do vale.
- Devoluções antigas que geravam bônus integral passam a abater a dívida ao excluir o pagamento; bônus vinculados ao vale são revertidos na mesma transação, com bloqueio se a carteira não tiver saldo para o ajuste.
- A confirmação da exclusão mostra o saldo previsto dos vales e o bônus revertido. Testes cobrem devoluções antigas, edições, bônus já utilizado e base local em cópias descartáveis.

## 1.40.10 — 16/10/2026

- A confirmação de finalização de ordens e vales oferece prévias de Demonstrativo e Recebimento sem perder os campos preenchidos.
- Nos vales, a prévia de recebimentos permite escolher entre os comprovantes registrados; a modal mantém rolagem e campos adaptados a telas menores.

## 1.40.9 — 16/10/2026

- Modais de detalhes de ordens e vales mantêm altura estável entre abas, com margem em relação às bordas da tela e rolagem no conteúdo.
- Cabeçalhos reorganizados: identificação e situação separadas da navegação, com botão de fechar fixo no canto superior direito.

## 1.40.8 — 16/10/2026

- Filtro de cliente e abas de Cobranças, Ordens e Cheques e boletos na mesma faixa; situação inicial “Todos” e filtro “A vencer” para títulos dentro do intervalo de vencimento informado.
- Detalhes do vale com janela mais ampla e cabeçalho compacto, reunindo identificação, abas e ações em telas largas.
- Campos e colunas da grade de pagamentos alinhados; comprovantes acumulados de vales e ordens sem o quadro final de valor, devedor e total pago.

## 1.40.7 — 15/10/2026

- O valor da ordem no comprovante acumulado usa a soma dos valores originais dos vales vinculados, igual ao TOTAL VALES, mesmo quando o total negociado da ordem é menor.

## 1.40.6 — 15/10/2026

- Recibos acumulados de ordens e vales mostram VALE, Nº VALE, data de emissão, valor original e TOTAL VALES.
- Cheques e duplicatas aparecem individualmente nos pagamentos, com número, situação, data de compensação ou vencimento e valor aplicado; pagamentos compartilhados preservam o total do documento.

## 1.40.5 — 15/10/2026

- Devoluções de vales com saldo pendente abatem a dívida e as parcelas, sem criar bônus. Devoluções acima do saldo ou com saldo histórico divergente exigem conciliação.
- Mensagens da tela de devolução refletem o novo cálculo; teste cobre pagamento, devolução e estorno com recomposição do saldo.
- Preparada conciliação pontual e auditada do bônus indevido de R$ 380 no Vale #138, com conferência prévia e backup; depende da base atual do cliente para aplicação.

## 1.40.4 — 15/10/2026

- Recibos de recebimento exibem TOTAL na tabela de pagamentos e VALOR VALE ou VALOR DA ORDEM, DEVEDOR e TOTAL PAGO no resumo.
- Saldo devedor dos comprovantes acompanha o vale residual após finalização, inclusive transferências posteriores; saldos gravados como zero indevidamente são conferidos com o valor pago.
- Protótipo da planilha incorporado ao código com dados de exemplo, sem persistência ou acesso no menu enquanto aguarda aprovação.

## 1.40.3 — 14/10/2026

- Finalização de vales e ordens: rótulos Devedor e Bônus, ajuste administrativo do bônus com auditoria e reabertura, e geração obrigatória de vale para o saldo restante.
- Ações de finalizar e cancelar no rodapé, com cancelamento em vermelho.

- Bandeja do Windows: “Sair” substitui “Fechar somente o ícone” e “Recarregar ícone”, parando o servidor antes de encerrar o controle.
- Ícone aberto pelo atalho da área de trabalho, sem inicialização automática no login; o atalho inicia novamente o servidor após sair.

Todas as alterações relevantes do sistema serão registradas neste arquivo.

O projeto usa versionamento semântico: `MAJOR.MINOR.PATCH`.

## 1.40.2 — 2026-10-14

- Aba Recebimentos nas ordens com comprovante acumulado, pagamentos em ordem de registro e totais exclusivos da ordem.
- Removido o ícone de comprovante individual das linhas de pagamento das ordens.

## 1.40.1 — 2026-10-14

- Nova aba Recebimentos no vale com comprovante acumulado e impressão; removido o ícone repetido nas linhas de pagamento.
- Comprovante individual com número e valor original do vale no topo; saldo exibido somente no total restante.

## 1.40.0 — 2026-10-14

- Comprovante individual do vale com valor original, saldo atual e pagamentos acumulados por ordem de registro.
- Vales vinculados às ordens mostram os valores originais e saldos reais, distinguindo o saldo incluído na ordem.
- Filtro de cliente compartilhado entre cobranças, ordens e cheques/boletos; histórico com navegação dos vínculos.
- Modal de pagamento ampliado, divisão automática dos títulos por toggle e melhorias nos campos de cartão.
- Exclusão de pagamentos com estorno e registro no histórico, sem confirmação redundante; ícones de títulos restritos a cheques e boletos.

## 1.39.2 — 2026-10-13

- Devolução usa o último preço efetivamente vendido do produto ao cliente, com consulta da data da venda.
- Edição do preço de devolução na seleção e nas linhas, com diálogo mostrando preço/data e senha administrativa obrigatória.
- Preço excepcional restrito à devolução, com validação no servidor e preservação dos cálculos de crédito e do histórico.

## 1.39.1 — 2026-10-09

- Ordem com abas no mesmo padrão dos vales: detalhes, demonstrativo, histórico e anotações.
- Vales e totais à esquerda; pagamentos à direita, com valor abatido e confirmado por registro.
- Inclusão de pagamento em modal, com bônus e atualização imediata da lista e dos saldos.
- Resumo financeiro objetivo e ações em lote recolhidas para reduzir o excesso de informações.

## 1.39.0 — 2026-10-09

- Cabeçalho do vale exibe nome e CPF/CNPJ do cliente; valores financeiros ficam na vertical ao lado dos pagamentos.
- Pagamentos adicionados em modal simplificada, com atualização imediata da lista, bônus na mesma linha e sem observações individuais.
- Abas de anotações em vales e ordens, com preservação das observações existentes, auditoria e proteção contra sobrescrita concorrente.
- Histórico de devoluções em aba própria; textos repetidos removidos dos detalhes e das configurações de backup.
- Backup diário sempre local, com cópia verificada para a pasta do Drive e retenção de 7 dias nos dois destinos. Falhas e novas tentativas independentes.
- Teste de permissões ao configurar backups e orientação de instalação no cliente; limpeza dos temporários SQLite.

## 1.38.5 — 2026-10-06

- Comprovantes de vendas e vales ordenam materiais por nome, mantendo as devoluções separadas e as duas vias.
- Bônus nos pagamentos de vales passa a ser habilitado por toggle; saldo da carteira e valor aparecem após ativar, com limpeza ao desativar e preservação dos pagamentos históricos.
- Mais espaço no rodapé dos detalhes do recebimento e status dos pagamentos em negrito.
- Detalhes do vale sem listagem duplicada dos materiais; itens continuam na aba Comprovante.
- Comprovante de pagamento sem endereço/telefone do cliente e linhas de data/operador; coluna Pagamento exibe a data do recebimento.
- Campos de quantidade orientam a venda fracionada (0,50 m, 0,20 m e 0,05 m) e usam teclado decimal no celular.

## 1.38.4 — 2026-10-06

- Publicação de consolidação do fluxo de bônus por toggle, dos ajustes do grid de vendas e do backup automático com retenção de 7 dias.
- Conferência de TypeScript, build, regressões financeiras, agendamento, restauração e recuperação de backups, além do abatimento parcial via Pix/vale no navegador.

## 1.38.3 — 2026-10-05

- Removida a opção Bônus das formas de pagamento de novas vendas. O toggle controla exclusivamente o crédito abatido; o restante pode ser recebido por outra forma ou ficar no vale.
- Preservada a identificação de pagamentos históricos com bônus durante a edição.

## 1.38.2 — 2026-10-05

- Uso do bônus na venda controlado por toggle, inicialmente desligado; saldo e campo de valor aparecem somente após ativar.
- Resumo exibe o valor abatido pelo bônus, separado do valor recebido. Desativar o uso ou trocar de cliente limpa o crédito aplicado.

## 1.38.1 — 2026-10-05

- Grid de vendas vazio mais compacto, com campos próximos ao cabeçalho das colunas.
- Removido o texto explicativo sobre quantidade livre e bônus da linha de devolução.
- Validação da devolução com mensagens curtas para seleção do produto e quantidade maior que zero.

## 1.38.0 — 2026-10-05

- Assistente Windows para migrar bancos e backups para uma pasta externa, com validação SQLite, apontamento persistente e preservação dos originais.
- Backups concluídos e validados antes da confirmação, nomes separados por ambiente e retenção de 7 dias corrigida para arquivos e diretórios de atualização.
- Restauração com validação de nomes, integridade, cópia preventiva e proteção contra mistura de produção e demonstração.
- Atualizador usa o mesmo apontamento; documentação para sincronizar somente backups pelo Google Drive.
- Agenda diária configurável pela plataforma, seleção de pasta, recuperação de horários perdidos e alertas após falhas consecutivas.
- Retenção de 7 dias aplicada também às configurações antigas; a última cópia válida e cópias protegidas continuam preservadas.
- Testes de migração com WAL, retenção e restauração real em bancos isolados.

## 1.37.0 — 2026-10-05

- Devoluções durante a venda com seleção de produtos já comprados, quantidade livre, valores negativos e crédito do excedente na carteira.
- Alternância adição/devolução abaixo do resumo dos itens; quantidade em metros considera somente os itens vendidos.
- Estorno, exclusão, reabertura e edição financeira preservam vínculos, pagamentos compartilhados, bônus e vales residuais, com validação transacional.
- Comprovantes de saldo usam a descrição compacta da ordem de origem; detalhes permitem consultar os vales e materiais da cadeia.
- Correções de digitação de números e datas, demonstrativos, impressão e conciliação financeira offline.
- Seleção de vales oferece geração de ordem; removida a ação redundante de registrar pagamento.
- Regressões financeiras e testes em cópias isoladas da base real do cliente.

## 1.36.0 — 2026-09-30

- Bônus gerado por vale ou venda aparece somente nos respectivos detalhes, não nas listagens. O detalhe do vale exibe o bônus próprio ao lado de Devedor, Pago e Restante, sem duplicar o saldo geral do cliente.
- Ficha do cliente mostra paginação explícita na lista de clientes e pagina o histórico de vendas.
- Removidos da ficha os cartões de lucro, vales e média de vales. Nova tabela apresenta somente vales ainda devidos, identifica os vencidos e oferece acesso direto ao vale no gerenciamento.
- Testes validam a seleção dos vales pendentes, seu vencimento e o resumo de bônus no detalhe.

## 1.35.0 — 2026-09-30

- Devolução parcial ou total de itens pelo histórico de vendas e pelos detalhes dos vales, com quantidade informada, senha administrativa e registro auditável.
- Devoluções de vales geram bônus integral para o cliente sem alterar a dívida ou as parcelas; o bônus pode ser usado depois em um pagamento. Vendas comuns já pagas continuam gerando crédito.
- Listas e detalhes de vendas e vales destacam o bônus gerado por devoluções e pagamentos excedentes vinculados ao documento.
- Comprovantes agrupam as linhas devolvidas após os itens originais, em vermelho, mantendo no máximo 15 linhas por folha e o layout das duas vias.
- Relatórios e indicadores descontam as mercadorias devolvidas sem confundir o valor líquido vendido com o saldo financeiro ainda devido pelo vale.
- Testes cobrem quantidades, autorização, bônus, dívidas, relatórios e paginação do comprovante.

## 1.34.3 — 2026-09-24

- Removido o bloco redundante de valores vinculados nos detalhes da ordem e o restante repetido abaixo da tabela.
- A coluna de pagamentos passa a exibir o total pago, incluindo cheques e boletos aguardando e desconsiderando títulos recusados ou removidos.

## 1.34.2 — 2026-09-24

- Removido o texto explicativo sobre o bônus gerado no detalhe do vale.
- Textos auxiliares das telas foram eliminados ou encurtados, preservando apenas alertas operacionais essenciais.

## 1.34.1 — 2026-09-24

- Ordens passam a exibir somente Negociado, Pago e Restante; vales exibem Devedor, Pago e Restante, considerando cheques e boletos aguardando dentro de Pago.
- O cabeçalho do vale mostra o saldo de bônus disponível na carteira quando o cliente possui crédito, seguindo o comportamento já usado nas ordens.

## 1.34.0 — 2026-09-24

- Ordens e vales distinguem valor confirmado, títulos a compensar, pagamento presumido, restante devido e excedente previsto; cheques e boletos futuros continuam editáveis.
- Gerente pode finalizar ordens e vales, zerar diferenças ou transferir o restante para um novo vale com referência explícita a todos os documentos de origem, sem duplicar a receita da venda.
- Detalhes dos recebimentos exibem vínculos navegáveis, dados completos dos títulos e acesso textual ao comprovante; a lista de ordens passa a ter paginação de 10, 20 ou 50 itens.
- Parcelas iguais no cartão são consolidadas na apresentação (por exemplo, `4x de R$ 300,00`).
- O resumo financeiro de ordens e vales permanece fixo fora da área rolável; títulos aguardando passam a compor o pagamento e os relatórios desde o registro, saindo do balanço somente quando recusados ou removidos.
- Cadastro de cheques e boletos segue a sequência nome, CPF/CNPJ, valor, vencimento, número específico do documento e observação; boleto exibe somente “Nº boleto” e cheque somente “Nº cheque”. Diferenças de um centavo no rateio do cartão não fragmentam mais a descrição visual das parcelas.

## 1.33.1 — 2026-09-22

- Alinhamento consistente entre cabeçalhos, valores e ações dos pagamentos em vales, ordens e detalhes dos recebimentos.
- Lixeira disponível nos pagamentos individuais, com confirmação, senha gerencial e estorno auditável; preservadas as ações da ordem.
- Pagamentos em blocos responsivos no celular, com ações visíveis e alvos de toque de 44 px.
- Topo do vale reorganizado em identificação, abas de navegação e ações compactas; devolução e cancelamento acessíveis pelo menu Mais ações.

## 1.33.0 — 2026-09-22

- Cadastro de cheques e boletos em grade, com valores novos em branco, sem coluna de observação e consulta de CPF/CNPJ corrigida.
- Cards Valor, Recebido e Restante nos vales; Negociado permanece nas ordens. Excedentes, compensação por vencimento, adiamentos e recusas refletidos nos relatórios.
- Coluna Recebido por pagamento mostra a composição confirmada do vale ou da ordem, incluindo recebimentos compartilhados e compensação parcial.
- Ações de títulos, comprovantes, edição e estorno por ícones com descrições acessíveis; removidas explicações repetidas dos vales.
- Recebimentos vinculados a ordens direcionam a edição para a ordem, com navegação direta.

## 1.32.0 — 2026-09-16

- CPF/CNPJ em cheques e boletos agora consulta o cadastro e preenche automaticamente o nome do cliente, com aviso não bloqueante quando não houver correspondência.
- A consulta ocorre ao completar o documento ou sair do campo, evita requisições repetidas e mantém espaço fixo para o feedback sem deslocar o formulário.
- Pagamentos registrados apresentam a coluna simplesmente como Data.

## 1.31.1 — 2026-09-16

- Demonstrativo de cobrança usa a data prevista de cada boleto ou cheque; PIX, débito e crédito mantêm a data informada no pagamento, inclusive quando futura.
- Coluna renomeada para Data / prevista para refletir os dois tipos de data.
- Testes cobrem datas distintas de registro, vencimento e compensação, títulos de emitente e terceiro, diferentes situações e pagamentos futuros.

## 1.31.0 — 2026-09-16

- Pagamentos de vários vales exigem ordem de cobrança, com proteção na interface e nas rotas atuais e legadas da API.
- Vales vinculados a ordens abertas ficam somente para consulta; edição individual é liberada após encerramento.
- Links de navegação entre demonstrativo, ordens, vales e detalhes dos títulos e boletos.
- Demonstrativo com cabeçalho compacto, coluna de descrição VALE, botão Abrir ordem e ações de impressão e WhatsApp por ícones.
- Pagamentos registrados exibem a data do pagamento, inclusive para cheques e boletos, sem usar o vencimento do título.
- Removido o aviso que deslocava os botões ao selecionar vários vales.
- Testes de agrupamento, bloqueios, cancelamento, quitação, datas e regressões financeiras em bases isoladas.

## 1.30.2 — 2026-09-11

- Criação e edição de vendas usam os mesmos totais em centavos, com descontos por item e desconto geral; reabrir vendas e orçamentos preserva a precisão do percentual.
- Edição reconhece a troca de produto ou fornecedor mesmo quando o identificador do item é mantido, preservando as restrições de materiais já devolvidos.
- Créditos de devoluções continuam abatidos após editar a venda; divergências entre o total exibido e o calculado impedem o salvamento.
- Comprovantes das duas vias mostram os descontos e ajustes que explicam a diferença entre o subtotal dos itens e o total da venda.
- Testes cobrem troca, inclusão, remoção, preço, quantidade, reedição, descontos, devoluções, comprovantes e regressão financeira.

## 1.30.1 — 2026-09-11

- Relatórios distribuem o total líquido registrado entre os itens vendidos, considerando descontos e quantidades devolvidas, inclusive ao filtrar materiais.
- Corrigido o tratamento de valor líquido zero, evitando receita e lucro indevidos em itens gratuitos.
- Testes de regressão cobrem rateio, filtros, descontos e devoluções parciais e integrais.

## 1.30.0 — 2026-09-10

- Estorno e exclusão individual ou em lote dos pagamentos da ordem, com senha gerencial, auditoria e reversão integral em caso de falha.
- Estornos restauram previsões editáveis sem movimentação financeira, com proteção contra registro duplicado e edição desatualizada.
- Atualização dos saldos entre detalhes, listagem e vales; ordens canceladas deixam de indicar saldo em aberto na agenda.
- Compensação automática de cheques e boletos programados, com suspensão após intervenção manual e histórico financeiro.
- Vales vinculados a ordens abertas aparecem apenas no filtro Todos; novos pagamentos são inseridos no topo.
- Cartão de crédito simplificado para valor total e seleção de 1x a 12x, com distribuição automática dos centavos.
- Finalização com geração de novo vale residual não está incluída nesta versão.

## 1.29.1 — 2026-09-10

- Resumo de pagamentos das ordens com colunas alinhadas para descrição, valor e situação.
- Demonstrativo da ordem lista cada cheque/boleto individualmente, sem repetir o montante do recebimento agrupador.
- Rodapé concentra negociado, pago compensado e restante a pagar; títulos aguardando não são apresentados como pagos.
- Comprovantes de venda e de saldo devedor do cliente permanecem inalterados.

## 1.29.0 — 2026-09-10

- Ordens de cobrança por montante, com pagamentos independentes e formas distintas; parcelamento no crédito e cronogramas anteriores preservados para consulta.
- Vales individuais permitem adicionar pagamentos separados, com edição e estorno protegidos por senha gerencial, saldo devedor e bônus por excedente.
- Corrigida a atualização após estorno de recebimentos e removida a compensação automática de títulos apenas pela data de vencimento.
- Ficha do cliente com demonstrativo próprio de vales pendentes: total do vale, total pago e saldo devedor; mais de 15 vales são consolidados com os três totais.
- Comprovante de venda preservado sem alterações; demonstrativo de cobrança em componente separado.
- Testes de integração cobrem formas mistas, títulos, bônus, senha, estornos e edição do montante; testes do demonstrativo validam filtros e consolidação em centavos.

## 1.28.1 — 2026-09-08

- Boletos e cheques abrem Detalhes em janela própria; edição e comprovante ficam dentro dela, sem expandir o grid.
- Campos e botões de pagamento compactos em ordens, vales e títulos, com senha de largura limitada e fontes legíveis.

- Renegociação com campos alinhados, tabela compacta de vencimentos/valores e ações organizadas em layout responsivo.
- Forma de pagamento escolhida na renegociação fica salva nas novas parcelas e pré-selecionada ao receber, permitindo alteração sem modificar pagamentos anteriores.
- Datas mensais da renegociação usam cálculo seguro de calendário, incluindo fim de mês e anos bissextos.

## 1.28.0 — 2026-09-08

- Novas linhas de boleto/cheque sugerem o mês seguinte à última data preenchida, ajustando o dia ao calendário (inclusive anos bissextos), sem alterar datas já informadas.
- Saldo de parcela pode ser renegociado na mesma ordem, com novas datas/valores, pagamentos preservados e registro da transferência no histórico, sem criar outro vale.
- Pagamento acima do saldo da parcela gera bônus; pagamento parcial mantém saldo para receber ou renegociar. Títulos preservam o valor original.
- Cheques, boletos e crédito aceitam até 12 linhas, com sugestões em centavos que preservam valores manuais. Total dos títulos é exibido em texto, sem instrução repetitiva.
- Cheques e boletos usam edição junto à linha, sem modal de gerenciamento ou botão separado de reabertura; status do recebimento e dos títulos são alterados por dropdown.
- Pagamentos nas ordens e nos vales são editados na própria linha, com data, valor, forma e status por dropdown; ao salvar, os campos voltam a texto.
- Histórico da ordem compacto e somente leitura, incluindo alterações de pagamentos e do parcelamento a partir dos registros de auditoria.
- Vales e parcelas de ordens permitem voltar para em aberto com conferência do impacto, senha do gerente e estorno dos recebimentos, lançamentos financeiros e movimentos de bônus em uma única transação.
- Recebimentos compartilhados identificam todos os vales e parcelas afetados antes da confirmação. Alterações concorrentes, bônus já consumido e negociações conflitantes bloqueiam estornos inconsistentes.
- A edição gerencial passa a trabalhar com o montante do pagamento, distribuindo automaticamente os valores entre os vales sem exibir campos de alocação.
- Recusa integral e reconfirmação de cheques ou boletos recalculam os saldos e preservam a parcela de origem.
- Arquivar materiais exige senha do gerente validada no servidor e mantém registro na auditoria.
- A atualização dos saldos preserva os detalhes abertos na tela de vales.

## 1.27.1 — 2026-09-08

- Produtos inativos deixam de aparecer nas seleções operacionais de orçamento e venda, permanecendo disponíveis apenas na gestão cadastral.
- Orçamentos antigos passam a remover da edição e da conversão em venda os produtos ou fornecedores que ficaram inativos ou indisponíveis, informando o usuário antes do fechamento.
- O fechamento da venda valida a disponibilidade dos produtos antecipadamente e retorna diagnóstico estruturado com código, produto, motivo e identificador da requisição.
- Erros de venda passam a registrar o mesmo identificador no navegador e no servidor, facilitando a investigação pela aba Rede e pelos logs da aplicação.

## 1.27.0 — 2026-09-04

- Ordens de cobrança abertas passam a permitir alterar vencimentos e valores, adicionar parcelas e remover parcelas ainda sem recebimento.
- O editor oferece redistribuição automática dos valores e exige que a soma permaneça igual ao total negociado.
- Parcelas que já receberam pagamentos ficam bloqueadas contra remoção ou alteração, preservando referências, comprovantes e histórico financeiro.
- Alterações concorrentes são detectadas antes de salvar e cada mudança do parcelamento fica registrada na auditoria.

## 1.26.0 — 2026-09-04

- Ordens de cobrança passam a manter um demonstrativo reabrível com CPF/CNPJ, telefone, vales vinculados e situação atual de cada parcela.
- O demonstrativo fica dimensionado dentro da tela de Ordens e concentra no cabeçalho as ações de WhatsApp, fechamento e impressão ou salvamento em PDF.
- Os detalhes das ordens e dos vales ganham acesso direto ao WhatsApp Web do cliente quando houver telefone válido cadastrado, mantendo a listagem de ordens limpa.
- O resumo de parcelas da ordem fica mais compacto, destacando valor, total pago e saldo restante por vencimento.
- Relatórios de vendas ganham análises consolidadas de materiais e clientes, com filtros e ordenações adequados, preservando o cálculo existente de custos em Itens por cliente.

## 1.25.0 — 2026-09-04

- Pagamentos registrados em ordens de cobrança passam a identificar claramente a parcela correspondente, inclusive nos cheques e boletos vinculados.
- Cada recebimento de ordem fica restrito à parcela selecionada e aceita no máximo cinco cheques ou duplicatas, preservando compatibilidade na edição de registros antigos.
- Detalhes da ordem ganham um cabeçalho compacto para compartilhamento, com cliente, CPF/CNPJ, vales vinculados e resumo de parcelas e pagamentos organizado para captura de tela.
- Relatório de vendas ganha a dimensão `Materiais por cliente`, com código, produto, fornecedor, quantidade líquida por unidade, número de vendas, última compra e valor adquirido.
- Todos os relatórios passam a oferecer ordenações adequadas por nomes, datas, quantidades e valores, mantendo a mesma ordem na tela, paginação e exportação CSV.
- Indicadores comerciais deixam de contabilizar vendas canceladas, descontam devoluções e evitam atribuir fornecedores históricos ambíguos aos materiais.

## 1.24.0 — 2026-09-03

- Ordens de cobrança abertas passam a permitir adicionar e remover vales do mesmo cliente sem exigir o cancelamento da negociação.
- Alterações nos vales vinculados recalculam automaticamente o total da ordem e distribuem o saldo entre as parcelas ainda pendentes, preservando pagamentos e histórico.
- Vales que já receberam pagamentos na ordem ficam protegidos contra remoção acidental; o sistema orienta editar ou cancelar o recebimento antes da alteração.
- Projeção de vencimentos passa a tratar datas vazias ou inválidas sem interromper a interface, com validação complementar no servidor.
- Falhas inesperadas da interface exibem uma página amigável com opções para recarregar ou voltar ao início, substituindo a tela branca.
- Listagem de vales ganha opções de 10, 20 ou 50 itens por página, usando 20 como padrão, e ordenação por número ou valor.
- Listagem de ordens ganha ordenação por número da ordem ou valor negociado.

## 1.23.1 — 2026-08-28

- Relatório de vendas passa a exibir o resumo compacto abaixo da listagem e da paginação, com valores financeiros primeiro, quantidades depois e os valores correspondentes a metros e unidades por último.
- A antiga área `Clientes` passa a se chamar `Itens por cliente` e fica organizada como uma subaba de `Vendas`, mantendo seus filtros, divisões por metros e unidades e dados administrativos protegidos.
- Resumos do período e do histórico geral do cliente ficam abaixo dos itens vendidos, em cartões menores e ordenados para facilitar a conferência.
- Edição de pagamentos com múltiplos cheques ou duplicatas volta a aceitar recebimentos parciais, integrais ou acima da dívida, limitando o abatimento ao saldo dos vales e transformando o excedente em bônus.
- Alterações nos valores dos títulos recalculam a distribuição automaticamente e mostram pagamento, abatimento, saldo restante e bônus previsto antes da confirmação.

## 1.23.0 — 2026-08-28

- Comprovantes de recebimento de cheques e duplicatas passam a seguir o padrão visual do sistema, com cliente, títulos pagos, formas de pagamento, vencimentos, situação, bônus, observação e assinaturas.
- Comprovantes ficam disponíveis para consulta e reimpressão na gestão de cheques e boletos, no histórico da carteira, nos pagamentos do vale e nos eventos da ordem de cobrança.
- Dados do comprovante são carregados novamente ao abrir, refletindo edições, compensações e recusas feitas depois do lançamento.
- Recebimentos antigos permanecem compatíveis mesmo quando não possuem os novos dados de ordens, bônus, operador, endereço ou telefone.
- Comprovantes de venda mantêm forma, valor recebido e observação na mesma linha, sem quebra que prejudique a leitura.

## 1.19.1 — 2026-08-26

- Pagamentos com cartão de crédito passam a mostrar, antes da confirmação, a quantidade e o valor das parcelas junto ao valor total.
- Forma de pagamento e parcelamento ficam visíveis posteriormente nas vendas, comprovantes, caixa, histórico do cliente, carteira, vales e ordens de cobrança.
- Divisões com diferença de centavos apresentam a composição exata das parcelas; lançamentos anteriores sem quantidade registrada permanecem compatíveis como 1x.
- Validação do servidor mantém o limite de 1x a 12x e agora devolve erro de entrada adequado no fluxo legado quando o limite é ultrapassado.

## 1.19.0 — 2026-08-21

- Vales ganham uma Central de Cheques enxuta, reunindo em uma linha cada cheque recebido e seus vínculos com vales e ordens de cobrança.
- A central oferece indicadores, busca e filtros por situação, vencimento e origem, além de atalhos para abrir a origem, compensar ou recusar o cheque sem perder o contexto da tela.
- Compensação passa a registrar sua data efetiva; recusas continuam restaurando os saldos e todas as ações gerenciais permanecem protegidas e auditadas.
- Pagamentos por cartão de crédito passam a solicitar o número de parcelas, de 1x a 12x, em vendas, vales, carteira do cliente, ordens de cobrança, edição gerencial e fluxo legado.
- O parcelamento é persistido, validado no servidor e apresentado no histórico das ordens, com 1x como padrão para compatibilidade com lançamentos anteriores.
- A nova experiência de cheques foi ajustada para desktop e celular, preservando filtros e a aba selecionada após cada ação.

## 1.18.4 — 2026-08-18

- Dados completos do cheque passam a aparecer no histórico da ordem, nos pagamentos de cada vale e no histórico da carteira do cliente.
- Pagamentos individuais, múltiplos e vinculados a ordens identificam tipo, número, banco, vencimento, CPF do titular, CPF do terceiro quando aplicável e situação do cheque.
- Fluxo legado da carteira passa a solicitar e persistir os mesmos campos obrigatórios ao selecionar cheque.
- Listagem principal de vales troca vencimento por emissão, remove a coluna saldo e adiciona a data do último pagamento ativo de cada vale.
- Layouts de impressão permanecem inalterados.

## 1.18.3 — 2026-08-18

- Registrar um pagamento na ordem de cobrança atualiza ordem, parcelas e vales de forma assíncrona sem fechar a modal.
- Removida a remontagem global redundante após o lançamento, preservando a posição e o contexto para registros sucessivos.

## 1.18.2 — 2026-08-18

- Forma de pagamento da ordem é movida para o canto direito da faixa de navegação entre parcelas e histórico, ficando fora do cabeçalho capturado junto à tabela.
- Ao selecionar cheque, seus campos são exibidos em uma linha própria logo abaixo da navegação e antes da tabela de parcelamento.
- O cabeçalho de parcelamento preserva somente a identificação do cliente e CPF/CNPJ; tabela, regras de pagamento e layouts de impressão permanecem inalterados.

## 1.18.1 — 2026-08-18

- Removida a área separada de Compensação; pagamentos e cheques voltam a ser gerenciados nos detalhes do próprio vale e da ordem de cobrança.
- Cada recebimento mantém sua própria forma de pagamento e pode ser alterado pelo gerente entre dinheiro, cartões, cheques, duplicatas, bônus e PIX.
- Detalhes do vale passam a listar inclusive pagamentos já quitados ou recusados, com acesso direto à edição de valor, data, forma, situação, cheque, observação e rateio.
- Parcelas e histórico da ordem passam a abrir o mesmo editor gerencial, preservando uma única regra para pagamentos individuais, múltiplos e negociados.
- Trocas sucessivas entre cheque e outras formas reutilizam o instrumento existente, recalculam vales, parcelas, ordens e bônus e registram cada alteração na auditoria.
- Cheque recusado restaura os valores aplicados e não gera nem consome bônus do cliente; o registro continua disponível para correção posterior.
- Os layouts de impressão permanecem inalterados.

## 1.18.0 — 2026-08-18

- Vales recebem uma área de Compensação com filtros para cheques aguardando, compensados, recusados ou todos, incluindo busca por cliente, cheque e número do vale.
- Gerente pode editar situação, data, valor recebido, distribuição entre vales, tipo, vencimento, documentos, banco, número, observação e motivo do cheque mediante senha.
- Cheque recusado restaura automaticamente os saldos dos vales e das ordens, remove bônus originado pelo recebimento e nunca utiliza bônus do cliente como parte do cheque.
- Títulos recusados permanecem acessíveis e podem ser corrigidos ou reativados, preservando a liberdade operacional sem apagar o histórico.
- Cada alteração gerencial registra situação e valores anteriores e novos na auditoria, com histórico visível dentro da própria edição do título.
- Modais de cobrança, ordem, pagamento múltiplo e edição de títulos passam a reservar 5% de respiro vertical e 10% lateral na tela.
- O respiro é exclusivamente visual; os layouts de impressão permanecem inalterados.

## 1.17.0 — 2026-08-18

- Vales selecionados do mesmo cliente passam a aceitar um pagamento múltiplo direto, distribuído automaticamente dos saldos mais antigos para os mais novos, sem exigir uma ordem de cobrança.
- Pagamentos acima da dívida geram bônus para o cliente; pagamentos parciais mantêm o restante identificado no próprio vale para cobranças futuras.
- Formas de pagamento são unificadas entre vendas, vales individuais, baixas múltiplas e ordens: dinheiro, débito, crédito, cheque do emitente ou de terceiro, duplicata do emitente ou de terceiro, bônus e PIX.
- Cheques recebem vencimento, CPF do titular, CPF do terceiro quando aplicável, banco e número, com validação e persistência dos dados no recebimento.
- Modal da ordem ganha mais espaço útil, identifica cliente e CPF/CNPJ no parcelamento e simplifica os vales vinculados para vale, emissão, valor e totalizador final.
- Ações das parcelas ficam alinhadas e reduzidas a `Registrar` e `Editar`; a edição preserva o histórico por meio de estorno controlado antes do novo lançamento.
- Registro de pagamentos mantém a modal aberta e atualiza saldos e ordens de forma assíncrona, permitindo lançamentos sucessivos sem interromper o atendimento.
- O botão redundante de renegociação é removido; `Cancelar ordem` preserva pagamentos já realizados e libera o saldo restante dos vales para uma nova estratégia.
- Filtros e tabelas de ordens são compactados para priorizar número do vale, cliente, período e situação, sem alterações nos layouts de impressão.

## 1.16.0 — 2026-08-18

- Vales ganham ordens de cobrança próprias, com seleção por cliente, planejamento flexível de até 36 parcelas, demonstrativo e histórico completo da negociação.
- Pagamentos das ordens podem ser baixados por parcela e continuam vinculados aos vales de origem, com suporte a pagamentos parciais, estornos e saldo de bônus do cliente.
- Renegociação encerra somente a estratégia atual, preserva tudo o que já foi pago e libera o restante de cada vale para uma nova ordem e outro parcelamento.
- Confirmação de renegociação e cancelamento passa a usar o modal visual do sistema, incluindo senha do gerente e motivo opcional, sem diálogos nativos do navegador.
- Detalhes do vale exibem um botão destacado para abrir a ordem ativa vinculada, e saldos parcialmente pagos são identificados como “restante do vale” ao preparar a próxima cobrança.
- Ordens de vales recebem filtros independentes por número do vale, cliente, data inicial, data final e situação.
- Hierarquia tipográfica de tela volta a respeitar os tamanhos menores de subtítulos, rótulos e textos auxiliares, reduzindo a densidade visual sem alterar os layouts de impressão.
- Tela de vales remove a descrição redundante do cabeçalho e mantém a operação concentrada nos filtros, saldos e ações úteis.

## 1.15.2 — 2026-08-11

- Na variante de 15 itens, dados do cliente ganham 5 mm de altura e tipografia mais legível, enquanto as colunas `QTD.` e `UNITÁRIO` ficam mais compactas para ampliar a discriminação; o retorno para 18 itens restaura automaticamente o layout anterior.
- Versão de avaliação do comprovante reduz o limite de 18 para 15 itens por folha e usa o espaço liberado para ampliar o respiro do cabeçalho, da observação e do rodapé, mantendo o retorno ao layout compacto em uma única configuração.
- Comprovante reserva 5 mm entre cada via e a linha de corte, com rodapé de altura fixa para evitar sobreposição em diferentes níveis de zoom.
- Impressão do comprovante recebe folga física dentro da folha A4 e remove a altura fixa do shell da aplicação, impedindo a geração de uma página adicional em branco.

## 1.15.1 — 2026-08-10

- Enviar itens do orçamento para a venda mantém o orçamento expandido, permitindo incluir vários materiais em sequência.
- Inclusões bem-sucedidas exibem um toast confirmando quantos itens foram adicionados à venda.
- Colunas de quantidade e preço ficam mais compactas, liberando espaço para o material e para o indicador reduzido “NA VENDA”.

## 1.15.0 — 2026-08-08

- Usuários com perfil vendedor passam a visualizar somente o menu de Vendas no desktop e no celular.
- Navegações internas ou estados antigos que apontem para outros módulos são bloqueados e retornam o vendedor para Vendas.
- O perfil gerente preserva acesso integral a todos os módulos do sistema.

## 1.14.0 — 2026-08-08

- Nova compra passa a carregar automaticamente a lista consolidada e sem duplicidades dos produtos presentes nas cinco compras mais recentes do fornecedor selecionado.
- Cada produto recente mantém o custo da ocorrência mais nova, enquanto o catálogo completo continua disponível pela busca manual.
- Produtos associados ao fornecedor recebem edição de custo, preço-base e observação com PIN administrativo obrigatório.
- Proteção da edição é validada também na API, registrada em auditoria e impede que o cadastro comum sobrescreva uma associação ativa.

## 1.13.1 — 2026-08-08

- Comprovante de venda remove a faixa de forma de pagamento e saldo do Vale abaixo dos itens.
- O mesmo espaço passa a exibir sempre uma linha fixa de observação, vazia quando não preenchida e limitada a 100 caracteres sem expansão vertical.
- Devoluções recebem observação opcional de até 100 caracteres, exibida prioritariamente no comprovante atualizado quando informada.

## 1.13.0 — 2026-08-08

- Fornecedor dos itens vendidos no relatório de clientes passa a priorizar o fornecedor registrado na própria venda, com recuperações seguras para dados antigos.
- Relatórios recebem carregamento progressivo durante a rolagem, reduzindo a quantidade de linhas renderizadas simultaneamente.
- Relatório individual do cliente separa o total geral histórico, no topo, dos totalizadores exclusivos do período filtrado, posicionados ao final da listagem.
- Quantidades vendidas em metros deixam de ser somadas com unidades e outras medidas; abas próprias permitem analisar e comparar cada grupo.
- Totais históricos do cliente passam a ser calculados diretamente pelo SQLite em uma única consulta agregada, sem carregar vendas antigas no navegador.

## 1.12.0 — 2026-08-08

- Produtos habituais do cliente passam a ser ordenados pela quantidade líquida acumulada, desconsiderando vendas canceladas e quantidades devolvidas.
- Botão de expandir ou recolher o orçamento reposicionado ao lado direito do título, com espaçamento próprio.
- Referências de produto e fornecedor limitadas a quatro caracteres no cadastro e na API.
- Comprovante de venda recebe colunas compactas e equivalentes para referência do produto e do fornecedor, ambas com até quatro caracteres.
- Cancelamento de venda no histórico passa a exigir a senha do gerente, com validação obrigatória no servidor e registro na auditoria.
- Relatório individual do cliente recebe a coluna administrativa “Lucro / qtd.”, protegida pela mesma senha dos dados de custo e incluída na exportação liberada.

## 1.11.3 — 2026-08-06

- Corrigida a prévia aberta imediatamente após finalizar uma venda, que reconstruía os itens no navegador e descartava a referência do fornecedor retornada pelo servidor.
- Criação da venda passa a devolver o documento completo com itens e referências já resolvidos, mantendo fallback compatível com servidores anteriores.

## 1.11.2 — 2026-08-06

- Comprovantes antigos passam a recuperar a referência do fornecedor pelo vínculo atual do produto quando o item não possui fornecedor gravado e existe uma única associação ativa.
- Resolução da referência deixa de depender de colunas SQL duplicadas, garantindo o preenchimento consistente na venda e no orçamento.

## 1.11.1 — 2026-08-06

- Tela de login redesenhada com área da marca clara, painel vinho e fechadura interativa para revelar ou recolher os campos de acesso.
- Opção de dados de demonstração e suas rotas administrativas removidas do sistema.
- Comprovantes de venda passam a exibir a referência completa do fornecedor e recuperam o cadastro vinculado quando o item histórico não a possui.
- Comprovantes de orçamento recebem a coluna de referência do fornecedor com a mesma recuperação dos registros já existentes.

## 1.11.0 — 2026-08-05

- Acesso ao sistema passa a exigir usuário e senha, com sessão local de até 16 horas e opção de bloquear/trocar usuário sem fechar o servidor.
- Gerente recebe acesso exclusivo às Configurações, ao cadastro de vendedores, aos backups e ao modo de demonstração.
- Vendedores deixam de visualizar ações destrutivas e o servidor bloqueia exclusões, cancelamentos, estornos e devoluções fora do perfil gerente.
- Cadastro de vendedores usa senha provisória com troca obrigatória no primeiro acesso, ativação, desativação e redefinição controladas pelo gerente.
- Recuperação local do gerente passa a ser feita pelo comando `RESETAR SENHA DO GERENTE.cmd`, com senha temporária `Altinopolis` e troca obrigatória no próximo login.
- Tentativas de login inválidas recebem bloqueio temporário após cinco falhas consecutivas.
- Vendas passam a registrar o vendedor responsável para identificação futura e auditoria.
- Ranking de materiais mais vendidos passa a exibir a quantidade total e sua unidade de medida.
- Comprovante de venda passa a mostrar os quatro primeiros caracteres da referência do fornecedor sem ampliar o layout atual.
- Referências de fornecedor passam a aceitar no máximo quatro caracteres no cadastro e nos vínculos de produtos.

## 1.10.0 — 2026-08-04

- Interface geral compactada para aproveitar melhor a largura, reduzir rolagem e preservar áreas de toque no celular.
- Ícones da navegação lateral ampliados e cabeçalhos, cartões, filtros e tabelas reorganizados com maior densidade visual.
- Orçamento da venda passa a iniciar recolhido, mantendo a operação principal visível e a abertura em um clique.
- Relatórios recebem área exclusiva de Vendas, visão agregada por cliente e destaque para os materiais mais vendidos.
- Filtros de período e forma de pagamento da visão geral passam a ocupar a mesma linha no desktop.
- Custos, lucro e valor de venda sensível dos relatórios de clientes ficam protegidos pelo botão compacto de custo com PIN.
- Vales recebem seleção de cobranças para apresentação ao cliente, incluindo devoluções abatidas e resumo preparado para captura de tela.
- Filtro de clientes dos Vales passa a usar toda a base cadastrada e a ação redundante “Registrar recebimento” é removida da listagem.
- Recebimentos de Vales deixam de consultar bônus já abatidos e tratam o valor aplicado exclusivamente como pagamento recebido.
- Distribuição de recebimentos passa a mostrar valor original, total já pago e saldo restante de cada dívida.
- Compras recebem uma aba própria de Vales para acompanhar contas assumidas com fornecedores.
- Selecionar “Vale — pagar depois” ao finalizar uma compra registra valor original, entrada, saldo e vencimento em um único documento financeiro.
- Vales de compras aceitam pagamentos parciais, histórico detalhado, filtros por fornecedor e situação, paginação e quitação controlada.
- Pagamentos de compras impedem valores acima do saldo e preservam a atualização transacional do total pago e do saldo restante.
- Itens da conferência de compras passam a ser ordenados da maior para a menor quantidade.
- Comprovantes recebem tipografia ligeiramente maior sem alterar o encaixe de impressão.
- Consultas financeiras e de itens foram agrupadas para evitar carregamentos N+1 nos fluxos de compras, vendas e relatórios.

## 1.9.0 — 2026-08-03

- Módulo de Compras separado em três áreas coesas: Compra, Histórico e Orçamentos abertos.
- Compra passa a carregar qualquer orçamento aberto do fornecedor para conferência de quantidades, metragem e custos recebidos.
- Vários orçamentos de compra podem permanecer abertos simultaneamente para o mesmo fornecedor.
- Produtos habituais do fornecedor são sugeridos sem impedir a inclusão flexível de outros produtos ativos.
- Produtos novos confirmados em uma compra passam a integrar automaticamente a associação do fornecedor, com remoção manual disponível na aba Produtos associados.
- Histórico de compras recebe busca, filtro por fornecedor, paginação, baixa de pagamentos e edição segura da compra.
- Histórico de compras recebe visualização rápida com produtos, quantidades, custos, pagamentos e observações.
- Edição de compra preserva pagamentos registrados, recalcula custos e impede sobrescrita concorrente ou total inferior ao valor já pago.
- Orçamentos de compra recebem filtro por fornecedor, paginação e ações para visualizar, editar e excluir.
- Prévia do pedido ao fornecedor oculta custos internos e mantém Imprimir e Salvar PDF no topo, inclusive no celular.
- Orçamentos de clientes recebem filtro específico por cliente e ação direta de visualização, mantendo edição, exclusão e paginação.
- Consultas de compras, itens e pagamentos passam a usar carregamento em lote para evitar consultas N+1.

## 1.8.7 — 2026-07-30

- Ficha do cliente recebe indicadores compactos, objetivos e com melhor aproveitamento de espaço.
- Visão geral dos relatórios passa a ordenar e paginar os materiais mais vendidos de dez em dez.
- Análise consolidada de clientes movida para a visão geral, com ranking por total comprado, filtro de situação e paginação.
- Relatório por cliente fica dedicado exclusivamente ao detalhamento individual de itens, valores, custos e lucro.
- Vales recebem busca direta pelo número identificador do documento.
- Comprovante de venda deixa de exibir vencimento e estabiliza o alinhamento da observação entre navegadores e impressoras.
- Devoluções passam a persistir separadamente o valor abatido da dívida e o bônus gerado.
- Histórico de devoluções adicionado ao detalhe do Vale e à ficha do cliente, com data, itens e impacto financeiro.
- Ficha do cliente passa a carregar as devoluções vinculadas às vendas, evitando movimentações invisíveis.
- Relatórios de materiais, custos e lucro deixam de contabilizar quantidades já devolvidas.
- Migração automática recupera o impacto financeiro das devoluções existentes sem alterar os bancos do cliente.

## 1.8.6 — 2026-07-28

- Produtos passam a centralizar configurações comerciais independentes para vários fornecedores, sem permitir o mesmo fornecedor repetido no material.
- Referência global do fornecedor passa a identificar suas variantes de produto nas buscas, vendas, orçamentos e preços dos clientes.
- Listagens de materiais da venda e do orçamento exibem uma opção por fornecedor, com referência, unidade e respectivo preço de venda.
- Preço do cliente passa a ser controlado pela combinação cliente, produto e fornecedor, preservando separadamente a última autorização gerencial de cada variante.
- Venda, orçamento, histórico e importações preservam fornecedor, referência, custo e preço usados em cada item.
- Mesmo produto pode coexistir em uma venda ou orçamento quando associado a fornecedores diferentes.
- Validação indevida de preço corrigida: o preço configurado no fornecedor deixa de solicitar autorização quando não foi alterado.
- Tabela de preços do cliente passa a exibir separadamente cada fornecedor e mantém exclusão protegida por PIN.
- Seletores e listagens operacionais recebem navegação e seleção por teclado.
- Seleção principal de cliente na venda e no orçamento passa a usar lista alfabética, sem filtragem durante a digitação.
- Venda e orçamento permanecem ocultos até a seleção de um cliente, evitando a exibição confusa de telas bloqueadas.
- Área útil das tabelas de venda e orçamento ampliada, inclusive quando ainda não existem itens.
- Mensagens operacionais passam a desaparecer automaticamente após dez segundos.
- Parcelamento de Vale limitado a parcelas mínimas de R$ 100,00, com validação no formulário e no servidor.
- Campo de observação da venda ampliado e limitado a 100 caracteres no formulário, servidor, edição do Vale e comprovante.
- Impressão da venda inclui a observação sem quebrar o layout e deixa de gerar folha adicional em branco.
- Confirmações nativas do Windows substituídas por diálogos padronizados com o visual do sistema.
- Tratamentos defensivos adicionados para clientes e associações nulas, evitando telas brancas durante venda e orçamento.
- Controle do ícone da bandeja aprimorado e adicionado atalho para reabrir o painel quando o serviço continua ativo.

## 1.8.5 — 2026-07-26

- Prazos rápidos de 30, 60, 90, 120 e 150 dias passam a indicar visualmente quando já foram aplicados.
- Botões de prazo aplicados ficam desabilitados até a parcela correspondente ser removida ou ter sua data alterada.
- Checkboxes e seleção em lote removidos da listagem de Vales no computador e no celular.
- Paginação da grade de Vales integrada ao cartão e mantida visível em todos os filtros.
- Venda parcelada passa a verificar a compatibilidade do servidor antes do registro, evitando perda silenciosa das parcelas quando o serviço estiver desatualizado.

## 1.8.4 — 2026-07-26

- Tabela de períodos garantida diretamente em Vale → Detalhes, abaixo dos cards financeiros e antes dos materiais.
- Vales antigos sem parcelas detalhadas passam a exibir uma parcela inicial baseada no vencimento e saldo existentes.
- Planejamento de Vales antigos pode ser refeito no próprio detalhe com prazos de 30, 60, 90, 120 e 150 dias.
- Datas e valores são editáveis na tabela e o salvamento continua protegido por PIN.

## 1.8.3 — 2026-07-26

- Parcelamento do Vale exibido como tabela real dentro do detalhe.
- Tabela apresenta parcela, data prevista, valor previsto, valor pago, saldo e situação.
- Prazos de 30, 60, 90, 120 e 150 dias continuam gerando datas futuras a partir da data atual.
- Edição do planejamento passa a ocorrer em uma tabela com datas e valores editáveis, protegida por PIN.
- Fluxo completo validado pela interface, desde a venda com Vale até a reabertura das parcelas editadas.

## 1.8.2 — 2026-07-26

- Menu lateral do desktop mantido permanentemente no formato compacto.
- Vínculo de materiais corrigido para aceitar e preservar um ou vários fornecedores.
- Ação redundante de fornecedores removida da listagem de materiais.
- Detalhe do Vale passa a buscar o parcelamento atualizado e mantém compatibilidade com servidores ainda não reiniciados.
- Tabela de parcelas do Vale garantida com datas, valores, saldos e edição protegida por PIN.
- Cancelamento da edição das parcelas restaura corretamente o planejamento salvo.
- Histórico de vendas simplificado, com comprovante no detalhe e edição retornando corretamente ao histórico ao cancelar.
- Rotas desconhecidas da API passam a responder JSON e não são mais encaminhadas ao HTML da aplicação.
- Tratamento de respostas inválidas impede a mensagem técnica `Unexpected token '<'`.

## 1.8.1 — 2026-07-25

- Tela de finalização restaurada com somente as ações Imprimir e Fechar.
- Parcelamento previsto mantido exclusivamente no detalhe do vale, com datas, valores, saldos e edição protegida por PIN.
- Ação de alteração da venda removida do detalhe do vale.
- Histórico de vendas passa a oferecer as ações diretas Detalhe, Editar e Excluir.
- Edição reutiliza a própria tela de venda e funciona independentemente da forma de pagamento original.
- Pagamentos já registrados são preservados durante a edição da venda.
- Aumento do total de uma venda paga gera corretamente saldo e vencimento para acompanhamento em Vales.

## 1.8.0 — 2026-07-25

- Cadastro de materiais passa a aceitar custo manual e vínculo pesquisável com vários fornecedores.
- Campos numéricos da venda e do orçamento iniciam vazios, mantendo apenas o placeholder.
- Produtos repetidos são bloqueados na venda, no orçamento e também pela API.
- Preços da venda e do orçamento ficam bloqueados por padrão.
- Alteração de preço exige validação real do PIN no servidor, libera uma única edição e bloqueia novamente após salvar.
- Último preço autorizado passa a ser a referência atual do produto para cada cliente.
- Vales recebem planejamento flexível em parcelas com prazos rápidos de 30 a 150 dias.
- Períodos de pagamento aparecem no detalhe do vale com valor, vencimento, situação e edição inline protegida por PIN.
- Listagem de vales ordenada da venda mais recente para a mais antiga e paginada.
- Exclusão de vale preserva o histórico e retira o documento da contabilidade ativa.
- Devoluções parciais abatem primeiro o vale e convertem eventual excedente pago em bônus.
- Carteira de bônus adicionada à ficha do cliente.
- Venda vinculada pode ser alterada diretamente pelo vale com PIN e preservação das devoluções existentes.
- Impressão isolada da tela e limitada ao comprovante atual com duas vias.

## 1.7.8 — 2026-07-24

- Módulo Vales definido como área operacional de cobrança e recebimento.
- Filtros adicionados por cliente, situação e período de vencimento.
- Consulta ampliada para débitos em aberto, vencidos, a vencer, quitados ou todos.
- Seleção conjunta de todos os débitos em aberto de um cliente.
- Envio pelo WhatsApp com itens, vencimentos, saldos individuais e total consolidado.
- Telefone do WhatsApp preenchido automaticamente pelo cadastro do cliente.
- Paginação e tabela compacta adicionadas à listagem de vales.

## 1.7.7 — 2026-07-24

- Vales passam a exibir os produtos, quantidades, unidades, preços e totais da venda original.
- Detalhe financeiro mostra valor original, valor pago, saldo atual e vencimento.
- Mesmo comprovante de venda em duas vias disponível para visualização e impressão no vale.
- Relatório de vales recebe a mesma visão de detalhes e comprovante.
- Exportação CSV de vales complementada com os itens de cada documento.
- Consulta de vendas e relatório unificada para impedir divergências de itens e valores.

## 1.7.6 — 2026-07-24

- Seletor de produtos da venda removido do limite vertical da grade.
- Lista de resultados passa a ocupar dinamicamente o espaço disponível na tela.
- Dropdown reposicionado automaticamente para cima quando não houver espaço abaixo.
- Rolagem mantida somente quando a quantidade de produtos exceder a área visível.

## 1.7.5 — 2026-07-24

- Logo reposicionada e ampliada nos comprovantes de venda e orçamento.
- Data e número do documento reorganizados em linhas alinhadas no cabeçalho.
- Rodapé dos comprovantes corrigido com número de itens, total de metros e valor total.
- Texto da ação após finalizar a venda simplificado para “Imprimir”.
- Contêineres de venda e orçamento redesenhados com menos bordas e melhor hierarquia visual.

## 1.7.4 — 2026-07-24

- Orçamento vigente carregado somente por escolha explícita no dropdown.
- Seleção múltipla corrigida com ação contextual junto à grade.
- Itens transferidos são acrescentados à venda atual sem substituir os anteriores.
- Produtos já inseridos na venda ficam bloqueados no orçamento e identificados visualmente.
- Disponibilidade restaurada ao remover o item da venda atual.
- Ação coletiva removida do rodapé; mantido somente “Salvar orçamento”.
- Orçamento pode ser recolhido ou expandido.
- Grades, resumo e checkout redesenhados com maior densidade, contraste e títulos em caixa alta.
- Espaçamentos, cabeçalhos e campos reduzidos para diminuir a rolagem.

## 1.7.3 — 2026-07-24

- Orçamento vigente persistido e carregado automaticamente por cliente.
- Garantia de apenas um orçamento aberto por cliente.
- Orçamento mantido após sua utilização em uma venda.
- Orçamento vigente exibido na ficha do cliente, com opção de exclusão.
- Lista acumulada do cliente complementada pelos itens do orçamento vigente.
- Inclusão individual ou por seleção dos itens do orçamento na venda atual.
- Ação direta para carregar o orçamento vigente na grade da venda.
- Orçamento e venda reorganizados em blocos horizontais, um abaixo do outro.
- Seção “Produtos por fornecedor” removida do módulo de fornecedores.

## 1.7.2 — 2026-07-24

- Quantidades do orçamento iniciadas em zero.
- Orçamento pode carregar todos os produtos acumulados do cliente ou uma das últimas sete vendas.
- Itens com quantidade informada podem ser incluídos diretamente na venda atual.
- Coluna de falta removida do orçamento.
- Campos editáveis destacados com fundos diferentes da grade.
- Alterações e remoções no orçamento deixam de modificar produtos ou preços permanentes do cliente.
- Preço do cliente atualizado somente após a conclusão da venda com o último preço praticado.
- Textos e indicadores redundantes removidos da tela de venda.

## 1.7.1 — 2026-07-24

- Itens da venda e do orçamento reorganizados em grades compactas no estilo planilha.
- Inclusão de produtos feita pela primeira linha da grade, como uma nova linha da tabela.
- Orçamento operacional identificado como “Orçamento do cliente”.
- Seção duplicada “Lista habitual do orçamento” removida do perfil do cliente.
- Produtos e preços do cliente consolidados em “Preços praticados para este cliente”.
- Produto incluído no orçamento passa a integrar automaticamente os preços do cliente.
- Remoção individual disponível nos preços do cliente e sincronizada com o orçamento aberto.

## 1.7.0 — 2026-07-24

- Cliente selecionado antes da operação e compartilhado entre venda e lista de pedido.
- Orçamento operacional transformado em uma lista ativa por cliente, sem listagem genérica na tela de venda.
- Lista do pedido preservada no perfil do cliente após a conversão em venda.
- Preço especial do cliente aplicado automaticamente; na ausência dele, é usado o preço-padrão do produto.
- Devolução parcial de itens pelo histórico da venda, protegida por PIN e sem apagar a venda original.
- Crédito proporcional da devolução registrado automaticamente na carteira do cliente.
- Crédito da carteira disponível como forma de recebimento em vendas futuras, inclusive com saldo restante.
- Cancelamento protegido contra vendas que já possuem devoluções e estorno automático do crédito usado quando aplicável.

## 1.6.0 — 2026-07-24

- Venda e orçamento reunidos em uma operação dividida no desktop e alternável no celular.
- Tela de venda simplificada, com a análise detalhada transferida para Relatórios de Clientes.
- Relatório por cliente e período com todos os itens vendidos, quantidades, desconto, valores, custo, lucro, fornecedor e margem protegidos por PIN.
- Orçamento com lista habitual do cliente e marcação dos materiais faltantes no estoque.
- Lista habitual do orçamento disponível na ficha do cliente, com alterações protegidas por PIN.
- Orçamentos alterados protegidos por PIN e itens faltantes excluídos ao levar o orçamento para venda.
- Comprovantes com quantidade total e desconto concedido.
- Pré-visualizações de venda, histórico e orçamento contidas na largura do navegador.

## 1.5.1 — 2026-07-24

- Orçamentos organizados por cliente em uma lista própria, com criação, edição, conversão em venda e exclusão.
- Lista de orçamentos com paginação no desktop e cartões otimizados para celular.
- Formulário de criação e edição adaptado para conferência dos itens no celular.
- Removido o limite global de um único orçamento aberto.
- Seleção do cliente destacada no topo do formulário.
- Desconto do orçamento informado em porcentagem, com cálculo automático do valor.
- Histórico de vendas disponível durante o orçamento, com filtro por período e importação de itens.
- PIN administrativo obrigatório para salvar orçamento abaixo do preço atual do cliente.
- Comprovante do orçamento no padrão visual da venda, com uma via centralizada.
- Impressão A4 ajustada para margens de 2,5 cm no topo e laterais e 5 cm na parte inferior.
- Textos auxiliares reduzidos para deixar a operação mais direta.

## 1.5.0 — 2026-07-24

- Novo módulo de Orçamentos com somente um orçamento aberto por vez.
- Orçamento com cliente, validade, produtos, preços, desconto, observações e impressão/PDF.
- Conversão do orçamento em venda sem redigitar cliente, itens, quantidades, preços ou desconto.
- Preço atual do cliente atualizado automaticamente após cada venda, preservando os valores das vendas anteriores.
- Produtos habituais deixam de ser inseridos automaticamente na venda.
- Reaproveitamento de vendas anteriores passa a usar somente seleção em grupo, com aviso visual dos itens adicionados.

## 1.4.0 — 2026-07-24

- Cadastro de produtos simplificado como catálogo-base do sistema.
- Preço personalizado transferido para o perfil de cada cliente, com comparação ao preço-base e ao último preço praticado.
- Visão de custo, lucro unitário, margem e frequência de compra por cliente e produto.
- Consulta sobreposta de vendas anteriores durante a venda, com filtro por período e reaproveitamento de itens e preços.
- Paginação padronizada nas principais listagens operacionais.

## 1.3.0 — 2026-07-22

- Relatórios reorganizados em Visão geral, Clientes, Fornecedores e Vales.
- Filtros rápidos de período e filtros específicos para cada área.
- Relatório de clientes com compras, recebimentos, dívida atual e bônus.
- Relatório de fornecedores por fornecedor e material, sem duplicar compras com vários itens.
- Relatório de vales por cliente, emissão, vencimento e situação.
- Exportação CSV respeitando a área e os filtros selecionados.

## 1.2.0 — 2026-07-22

- Carteira financeira por cliente com dívidas selecionáveis.
- Pagamentos parciais e distribuição automática entre as vendas escolhidas.
- Bônus auditável: utilização em novas baixas e geração somente pelo valor excedente.
- Histórico detalhado das alocações de cada recebimento.
- Estorno protegido pelo PIN do administrador, restaurando dívidas e bônus em uma única transação.
- Interface responsiva da carteira dentro do módulo de Vales.

## 1.1.0 — 2026-07-22

- Seletor das últimas sete vendas do cliente dentro da Análise durante a venda.
- Importação seletiva de itens, quantidades e preços sem duplicar produtos habituais.
- Cadastro opcional de produtos por fornecedor.
- Histórico de último custo, última compra e quantidade de compras por fornecedor.
- Compras novas vinculam automaticamente produto e fornecedor.

## 1.0.0 — 2026-07-22

- Primeira versão formalmente versionada da Luciano Couros.
- Operação local de vendas, clientes, fornecedores, vales, produtos e relatórios.
- Comprovante A4 com duas vias para venda, vale e cheque.
- Atualizador local com preservação do banco de dados.
- Interface responsiva com PWA e acesso pela rede local.
