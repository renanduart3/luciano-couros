# Teste da central de cobrança

Abra Configurações → Automação com o usuário gerente. Mantenha o envio automático desligado enquanto testa os canais. O botão de teste envia apenas ao vendedor escolhido e usa um PDF fictício ou a imagem da loja.

## WhatsApp

O WhatsApp roda dentro do próprio sistema, num processo separado. Não precisa de Docker, programa extra nem mensalidade.

1. Use um chip só para os avisos, instalado num celular com WhatsApp. Assim o número principal da loja não corre risco.
2. Em Configurações → Automação → Conexão do WhatsApp, clique em Conectar. No celular, abra WhatsApp → Aparelhos conectados → Conectar um aparelho e leia o QR.
3. A sessão fica salva na pasta de dados do sistema. Após reinícios do computador ou quedas de rede, o sistema reconecta sozinho.
4. Cadastre o telefone de cada vendedor com DDI e DDD, salve e envie o teste.

Se algo travar:

- **Reconectar** reinicia só a conexão, sem perder o pareamento.
- **Desconectar e limpar sessão** apaga o pareamento. Use quando o celular foi trocado ou a conexão não volta; depois leia o QR de novo.
- Se o processo do WhatsApp parar, ele é reiniciado automaticamente. As vendas e o restante do sistema não são afetados.
- Com o envio automático pelo WhatsApp ligado, se a conexão ficar fora por mais de 30 minutos, os administradores com Telegram cadastrado recebem um aviso.

A integração não é oficial do WhatsApp. Atualizações do WhatsApp podem exigir uma nova versão do sistema.

## Telegram (canal principal)

A tela Configurações → Automação segue quatro passos, com o andamento no topo.

1. **Bot:** no Telegram, @BotFather → `/newbot` → nome → usuário terminado em `bot`. Cole o token e clique em **Salvar token** (fica só no servidor). Feito uma vez.
2. **Vendedores:** clique em **Convidar** na linha da pessoa. Ela aponta a câmera do celular para o QR, abre no Telegram e toca em **Iniciar**. O vínculo aparece sozinho, sem clicar em nada. Se ela não estiver na loja, use **Copiar link** e mande. O chat não é editável; **Desvincular** pede confirmação.
3. **Próximos envios:** tabela com um cliente por linha e os próximos 7 ou 14 dias nas colunas. O sinal verde marca cada dia em que o aviso deve sair, calculado com os saldos de hoje e as mesmas regras da rotina; a coluna de hoje mostra a situação do envio (agendado, enviado, desligado…). Cada linha tem o último aviso e a frequência do cliente: "às Ter, Qui" para dias da semana, ou "a cada N dias", que dá para mudar ali mesmo (o ícone de voltar devolve ao padrão geral). No topo aparecem: se a rotina está ativa e quando verificou pela última vez, desde quando o sistema está ligado, os envios de hoje que ainda não saíram e o motivo, e quantos clientes com saldo estão sem responsável. **Escolher responsáveis** abre a lista de clientes (só os sem responsável ou todos com saldo, com busca): marque vários, escolha a pessoa e use **Definir como único**, **Adicionar** ou **Tirar**; **Vendedor da última venda** aplica a sugestão de cada um. Também dá para ajustar cliente a cliente na própria linha. Nada é gravado até **Salvar responsáveis**.
4. **Regras:** valem para todos; personalize na ficha quando precisar. À mostra ficam só o essencial: **Vales em aberto**, **Parcelas vencidas** e os **dias de contato**. **Mais opções** abre o resto (a vencer, ordens, cheques, saldo acima de um valor, atraso mínimo, repetir a cada N dias e orientação ao vendedor); abre sozinho quando alguma delas está em uso. Depois, ligue o **Envio automático** e salve.

O WhatsApp está desativado na tela por enquanto; o código continua no sistema para voltar no futuro.

**Valores:** o "Saldo devedor" de cada cliente na mensagem é o mesmo "Pendente" da ficha. Vales em ordem de cobrança aparecem como "Em ordem de cobrança #N" e entram no saldo. Se o cliente tem bônus, a mensagem mostra o bônus e quanto fica a pagar depois dele. Se as parcelas não fecharem com o saldo da ficha, a mensagem pede conferência antes de cobrar.

## O que é avisado

Cada cliente segue o padrão geral, com exceções na ficha do cliente (Personalizar):

- **Vencidas**: parcelas com atraso maior que o número de dias configurado, desde que a soma vencida atinja o saldo mínimo.
- **A vencer**: parcelas que vencem de hoje até N dias (0 desliga).
- **Cheques e duplicatas a compensar**: títulos aguardando compensação com vencimento até N dias, incluindo os já vencidos (0 desliga).
- **Saldo acima do limite**: soma de todas as parcelas em aberto, vencidas ou não, acima do valor (0 desliga).
- **Vales em aberto**: lista cada vale com saldo, com a data de emissão, o valor e há quantos dias está vencido (pelo vencimento pendente mais antigo), e soma o total em aberto e o vencido.

**Dias da semana do contato** (Recorrência): com algum dia marcado (ex.: terça e quinta), o cliente só entra nesses dias e o "repetir a cada" deixa de valer. Sem dias marcados, vale a periodicidade em dias. Na lista de Próximos envios esses clientes aparecem como "às Ter, Qui".

Todo dia, a partir do horário escolhido, a rotina do servidor monta **uma mensagem por vendedor** com todos os clientes dele que entraram em alguma regra. No Telegram vai em texto; no WhatsApp, em PDF. Cada cliente avisado vira uma linha no histórico (com o texto enviado), o que impede repetir o mesmo cliente para a mesma pessoa no mesmo dia e controla o intervalo entre avisos. **Executar agora** dispara a rotina fora do horário, com as mesmas travas.

## Regras e retomada

**Computador desligado:** os avisos só saem com o sistema ligado e com internet. O serviço inicia junto com o Windows, sem precisar entrar no usuário. Ao voltar, a rotina olha os saldos de hoje e manda um aviso só, sem acumular os dias em que ficou desligado. Se já passou do horário, o aviso sai em até 1 minuto. No painel Próximos envios, quem ficou para trás aparece em hoje com a etiqueta "previsto dd/mm". A periodicidade conta a partir do dia em que o aviso realmente saiu.

**Sem internet logo após ligar:** antes de enviar, a rotina confere se o Telegram responde. Se a rede ainda não subiu, nada é registrado e o envio é tentado de novo a cada minuto, no mesmo dia, até sair. Só um envio que pode ter chegado (resposta perdida no meio) vira "conferir"; esse segura o cliente só naquele dia.

**Últimas mensagens:** a tela mostra as 10 mensagens mais recentes, uma linha por mensagem, com a seta para ver o texto. As antigas saem sozinhas. O banco guarda só o necessário para as regras: o último aviso de cada cliente para cada responsável. Mensagens aguardando conferência continuam na lista até serem resolvidas.

Em Configurações → Automação → Contatos e canais, adicione cada pessoa e cadastre o destino dela em cada canal. Ao remover um contato e salvar, os destinos dele são apagados e ele deixa de receber, mesmo continuando como responsável nas fichas.

O gerente escolhe um canal para os envios automáticos. Com a opção de reserva marcada, quando o canal principal estiver fora do ar o relatório sai pelo outro canal cadastrado do contato. Sem canal disponível, o relatório espera a conexão voltar. A periodicidade conta dias corridos desde o último relatório enviado daquele cliente a cada destinatário selecionado. O horário segue o relógio do servidor. Ao voltar a funcionar, o serviço verifica os saldos atuais. Cada destinatário recebe no máximo um aviso por cliente no dia. Na ficha do cliente, aba Automação de cobrança, use **Adicionar responsável** para escolher um ou mais vendedores e administradores. Todos os escolhidos recebem os avisos daquele cliente. Sem nenhum responsável, a automação não envia nada desse cliente.

O relatório considera parcelas de vales em aberto, fora de ordem de cobrança ativa. “Mais de 40 dias” inclui o 41º dia. O valor mínimo é aplicado à soma das parcelas elegíveis do cliente. Na ficha, marcar Personalizar grava apenas aquele campo. Uma orientação personalizada vazia suprime a orientação geral. Desmarcar Personalizar restaura a herança.

Veja a prévia antes de ativar. A prévia indica os destinatários sem contato cadastrado para o canal. Se o serviço perder a confirmação do envio, confira o celular do vendedor e marque o recebimento ou libere uma nova tentativa pelo histórico.
