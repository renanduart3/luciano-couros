// Seleção dos avisos de cobrança e fluxo completo pelo Telegram, com a API do Telegram simulada.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import type { AddressInfo } from "node:net";
import { centralInicial, regrasIniciais, type Regras } from "../src/lib/regrasAutomacao.js";

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "luciano-avisos-"));
process.env.BACKUP_DIR = path.join(process.env.DATA_DIR, "backups");
delete process.env.TELEGRAM_BOT_TOKEN;
const { selecionarAvisos, mensagemVendedor, motivosAviso } = await import("../server/avisosCobranca.js");
const { dividirMensagem } = await import("../server/canaisAutomacao.js");

// ---------- 1. Seleção pura ----------
const hoje = "2026-12-09";
const parcela = (clienteId: string, vencimento: string, saldo: number, vale = 1) =>
  ({ clienteId, cliente: "Cliente " + clienteId, vale, parcela: 1, vencimento, saldo });
const regras = (r: Partial<Regras> = {}): Regras => ({ ...regrasIniciais, ...r });
{
  // Vales em aberto: emissão, saldo e dias vencidos, com o total em aberto e o vencido.
  // 2026-12-09 é quarta (3); com contato só terça e quinta, o cliente não entra hoje.
  const vales = [
    { clienteId: "g", cliente: "Geraldo", vale: 12, emissao: "2026-10-02", saldo: 500, vencimento: "2026-11-27" },
    { clienteId: "g", cliente: "Geraldo", vale: 15, emissao: "2026-11-20", saldo: 200, vencimento: "2026-12-20" },
    { clienteId: "g", cliente: "Geraldo", vale: 9, emissao: "2026-09-01", saldo: 50, vencimento: null },
  ];
  const ligado = regras({ vencidas: 0, vales: 1 });
  const [g] = selecionarAvisos([], [], hoje, ligado, () => ({}), () => undefined, [], vales);
  assert.deepEqual(g.vales.map(v => v.vale), [9, 12, 15]);
  const texto = mensagemVendedor("Ana", hoje, [g]);
  assert.match(texto, /Vale #12 · emitido em 02\/10\/2026 · R\$\s?500,00 · vencido há 12 dias/);
  assert.match(texto, /Vale #15 · emitido em 20\/11\/2026 · R\$\s?200,00 · vence 20\/12\/2026/);
  assert.match(texto, /Vale #9 .* sem vencimento/);
  assert.match(texto, /Total em aberto: R\$\s?750,00 · vencido: R\$\s?500,00/);
  assert.deepEqual(motivosAviso(g), ["3 vales em aberto"]);
  assert.equal(selecionarAvisos([], [], hoje, regras({ vencidas: 0 }), () => ({}), () => undefined, [], vales).length, 0);
  const tercaQuinta = (id: string) => (id === "g" ? { diasSemana: [2, 4] } : {});
  assert.equal(selecionarAvisos([], [], hoje, ligado, tercaQuinta, () => undefined, [], vales).length, 0);
  assert.equal(selecionarAvisos([], [], "2026-12-10", ligado, tercaQuinta, () => undefined, [], vales).length, 1);
  assert.equal(selecionarAvisos([], [], "2026-12-08", ligado, tercaQuinta, () => undefined, [], vales).length, 1);
}
{
  // Atraso estrito: com atraso 10, o 10º dia não entra e o 11º entra.
  const r = selecionarAvisos(
    [parcela("a", "2026-11-29", 50), parcela("a", "2026-11-28", 70, 2)], [], hoje, regras({ atraso: 10 }), () => ({}),
  );
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].vencidas.map(p => p.vale), [2]);
  assert.equal(r[0].centavosVencidos, 7000);
}
{
  // Saldo mínimo aplicado à soma vencida do cliente; regra individual sobrepõe a geral.
  const linhas = [parcela("a", "2026-12-01", 30), parcela("a", "2026-12-02", 30, 2), parcela("b", "2026-12-01", 30)];
  const r = selecionarAvisos(linhas, [], hoje, regras({ minimo: 50 }), id => (id === "b" ? { minimo: 10 } : {}));
  assert.deepEqual(r.map(a => [a.clienteId, a.centavosVencidos]), [["a", 6000], ["b", 3000]]);
  const semB = selecionarAvisos(linhas, [], hoje, regras({ minimo: 50 }), id => (id === "b" ? { minimo: 31 } : {}));
  assert.deepEqual(semB.map(a => a.clienteId), ["a"]);
}
{
  // A vencer: de hoje até N dias; 0 desliga. Parcelas futuras não contam como vencidas.
  const linhas = [parcela("a", hoje, 10), parcela("a", "2026-12-12", 10, 2), parcela("a", "2026-12-13", 10, 3)];
  assert.equal(selecionarAvisos(linhas, [], hoje, regras(), () => ({})).length, 0);
  const r = selecionarAvisos(linhas, [], hoje, regras({ aVencer: 3 }), () => ({}));
  assert.deepEqual(r[0].aVencer.map(p => p.vale), [1, 2]);
  assert.equal(r[0].vencidas.length, 0);
  assert.deepEqual(motivosAviso(r[0]), ["2 a vencer"]);
  // Só o cliente que pediu o lembrete recebe.
  const individual = selecionarAvisos(
    [...linhas, parcela("b", hoje, 10)], [], hoje, regras(), id => (id === "b" ? { aVencer: 1 } : {}),
  );
  assert.deepEqual(individual.map(a => a.clienteId), ["b"]);
}
{
  // Cheques/duplicatas aguardando: até N dias, incluindo os já vencidos.
  const titulo = (vencimento: string, numero: string) =>
    ({ clienteId: "c", cliente: "Cliente c", tipo: "cheque", numero, vencimento, valor: 100 });
  const titulos = [titulo("2026-12-01", "1"), titulo("2026-12-11", "2"), titulo("2026-12-20", "3")];
  assert.equal(selecionarAvisos([], titulos, hoje, regras(), () => ({})).length, 0);
  const r = selecionarAvisos([], titulos, hoje, regras({ titulos: 2 }), () => ({}));
  assert.deepEqual(r[0].titulos.map(t => t.numero), ["1", "2"]);
  assert.match(mensagemVendedor("Ana", hoje, r), /A compensar: cheque 1 .*venceu há 8 dias/);
}
{
  // Limite: soma de tudo em aberto, vencido ou não, estritamente acima do valor.
  const linhas = [parcela("a", "2027-01-10", 600), parcela("a", "2027-02-10", 400, 2)];
  assert.equal(selecionarAvisos(linhas, [], hoje, regras({ limite: 1000 }), () => ({})).length, 0);
  const r = selecionarAvisos(linhas, [], hoje, regras({ limite: 999.99 }), () => ({}));
  assert.ok(r[0].acimaDoLimite);
  assert.match(mensagemVendedor("Ana", hoje, r), /Saldo devedor: R\$\s?1\.000,00 \(acima do limite de R\$\s?999,99\)/);
}
{
  // Contas oficiais: saldo da ficha, ordens de cobrança e bônus entram na mensagem e precisam fechar.
  const linhas = [parcela("a", "2026-11-01", 100), parcela("a", "2027-01-10", 50, 2)];
  const conta = { devedor: 400, bonus: 120 };
  const ordens = [{ clienteId: "a", cliente: "Cliente a", numero: 14, saldo: 250, vencimento: "2026-12-04" }];
  const [a] = selecionarAvisos(linhas, [], hoje, regras(), () => ({}), () => conta, ordens);
  assert.equal(a.centavosDevedor, 40000);
  assert.equal(a.divergente, false);
  const texto = mensagemVendedor("Ana", hoje, [a]);
  assert.match(texto, /Em ordem de cobrança #14: R\$\s?250,00/);
  assert.match(texto, /Total vencido: R\$\s?100,00/);
  assert.match(texto, /Saldo devedor: R\$\s?400,00/);
  assert.match(texto, /Bônus disponível: R\$\s?120,00 · a pagar após o bônus: R\$\s?280,00/);
  assert.doesNotMatch(texto, /conferência/);
  // Limite usa o saldo da ficha (com ordens), não só as parcelas soltas.
  assert.ok(selecionarAvisos(linhas, [], hoje, regras({ limite: 300 }), () => ({}), () => conta, ordens)[0].acimaDoLimite);
  // Bônus maior que a dívida: a pagar fica zerado, nunca negativo.
  const [b] = selecionarAvisos(linhas, [], hoje, regras(), () => ({}), () => ({ ...conta, bonus: 999 }), ordens);
  assert.match(mensagemVendedor("Ana", hoje, [b]), /a pagar após o bônus: R\$\s?0,00/);
  // Parcelas e ordens que não somam o saldo da ficha geram alerta de conferência.
  const [c] = selecionarAvisos(linhas, [], hoje, regras(), () => ({}), () => ({ ...conta, devedor: 400.5 }), ordens);
  assert.ok(c.divergente);
  assert.match(mensagemVendedor("Ana", hoje, [c]), /precisam de conferência/);
}
{
  // O administrador escolhe o que vai: sem "vencidas", parcelas vencidas não entram.
  const linhas = [parcela("a", "2026-11-01", 100)];
  assert.equal(selecionarAvisos(linhas, [], hoje, regras({ vencidas: 0 }), () => ({})).length, 0);
  assert.equal(selecionarAvisos(linhas, [], hoje, regras(), id => (id === "a" ? { vencidas: 0 } : {})).length, 0);
  // Ordens só vão quando marcadas; cliente com dívida só em ordem passa a ser avisado.
  const ordens = [{ clienteId: "o", cliente: "Só ordem", numero: 7, saldo: 300, vencimento: "2026-12-01" }];
  assert.equal(selecionarAvisos([], [], hoje, regras(), () => ({}), undefined, ordens).length, 0);
  const [o] = selecionarAvisos([], [], hoje, regras(), id => (id === "o" ? { ordens: 1 } : {}), () => ({ devedor: 300, bonus: 0 }), ordens);
  assert.ok(o.enviarOrdens);
  assert.deepEqual(motivosAviso(o), ["1 ordem de cobrança"]);
  const texto = mensagemVendedor("Ana", hoje, [o]);
  assert.match(texto, /Ordem de cobrança #7: saldo R\$\s?300,00 · próxima parcela 01\/12\/2026 \(vencida há 8 dias\)/);
  assert.match(texto, /Saldo devedor: R\$\s?300,00/);
  assert.doesNotMatch(texto, /conferência/);
}
{
  // Mensagens longas são divididas por cliente, sem passar do limite do Telegram.
  const partes = dividirMensagem(Array.from({ length: 200 }, (_, i) => "Cliente " + i + "\n" + "x".repeat(60)).join("\n\n"));
  assert.ok(partes.length > 1 && partes.every(p => p.length <= 4000));
  assert.ok(partes[1].startsWith("Cliente "));
}

// ---------- 2. Fluxo pelo servidor ----------
const { initDatabase, execute, queryAll, queryOne } = await import("../server/db.js");
const { executarAutomacao, rotasAutomacao } = await import("../server/automacao.js");
initDatabase();
const diasAtras = (dias: number) => {
  const d = new Date();
  d.setDate(d.getDate() - dias);
  return d.toLocaleDateString("sv-SE");
};
execute("INSERT INTO usuarios (id,nome,perfil) VALUES ('vend-a','Vendedor A','vendedor'),('vend-b','Vendedor B','vendedor')");
let venda = 0;
function vale(clienteId: string, vencimento: string, saldo: number) {
  venda++;
  execute(
    `INSERT INTO vendas(id,numeroSequencial,clienteId,vendedorId,data,subtotal,desconto,totalLiquido,valorPago,saldoRestante,status,vencimento)
    VALUES(?,?,?,'vend-a',?,?,0,?,0,?,'pendente',?)`,
    ["tv" + venda, 88000 + venda, clienteId, diasAtras(60), saldo, saldo, saldo, vencimento],
  );
  execute("INSERT INTO vale_parcelas(id,vendaId,numero,vencimento,valor,saldo,status) VALUES(?,?,1,?,?,?,'pendente')",
    ["tp" + venda, "tv" + venda, vencimento, saldo, saldo]);
}
for (const [id, nome] of [["cli-1", "Alfa Couros"], ["cli-2", "Beta Selaria"], ["cli-3", "Gama Bolsas"]])
  execute("INSERT INTO clientes (id,nome) VALUES (?,?)", [id, nome]);
vale("cli-1", diasAtras(20), 150);
vale("cli-2", diasAtras(5), 80);
vale("cli-3", diasAtras(-2), 300); // vence daqui a 2 dias
execute("INSERT INTO recebimentos_cliente (id,clienteId,data,valorRecebido,formaPagamento) VALUES ('rec-1','cli-3',?,500,'cheque')", [diasAtras(1)]);
execute(`INSERT INTO recebimento_titulos (id,recebimentoId,clienteId,tipo,nomeTitular,documentoTitular,valor,vencimento,numeroDocumento)
  VALUES ('tit-1','rec-1','cli-3','cheque','Gama','000',500,?,'000123')`, [diasAtras(-1)]);

// Alfa também tem um vale em ordem de cobrança e bônus: a mensagem precisa mostrar o mesmo saldo da ficha.
vale("cli-1", diasAtras(40), 70);
execute("INSERT INTO ordens_cobranca (id,numeroSequencial,clienteId,dataEmissao,totalOriginal,saldo) VALUES ('ord-1',501,'cli-1',?,70,70)", [diasAtras(30)]);
execute("INSERT INTO ordem_cobranca_vales (id,ordemId,vendaId,valorVinculado,saldo) VALUES ('ov-1','ord-1',?,70,70)", ["tv" + venda]);
execute("INSERT INTO cliente_bonus_movimentos (id,clienteId,data,tipo,valor) VALUES ('bm-1','cli-1',?,'credito',50),('bm-2','cli-1',?,'debito',20)", [diasAtras(10), diasAtras(5)]);

const TOKEN = "123456789:" + "A".repeat(35);
const fetchLocal = fetch;
const telegram: { metodo: string; corpo: any }[] = [];
let atualizacoes: any[] = [];
globalThis.fetch = async (url, opcoes) => {
  const texto = String(url);
  if (!texto.startsWith("https://api.telegram.org/")) return fetchLocal(url, opcoes);
  const metodo = texto.split("/").pop()!.split("?")[0];
  const corpo = typeof opcoes?.body === "string" ? JSON.parse(opcoes.body) : texto;
  telegram.push({ metodo, corpo });
  if (!texto.includes("/bot" + TOKEN + "/")) return new Response("{}", { status: 401 });
  if (metodo === "getMe") return Response.json({ ok: true, result: { username: "LucianoCobrancaBot" } });
  if (metodo === "getUpdates") {
    const offset = Number(new URL(texto).searchParams.get("offset"));
    return Response.json({ ok: true, result: atualizacoes.filter(u => u.update_id >= offset) });
  }
  return Response.json({ ok: true, result: {} });
};
const app = express();
app.use(express.json(), rotasAutomacao());
const http = app.listen(0, "127.0.0.1");
try {
  await new Promise<void>(resolve => http.once("listening", resolve));
  const base = "http://127.0.0.1:" + (http.address() as AddressInfo).port;
  async function api(rota: string, method = "GET", dados?: unknown, status = 200) {
    const resposta = await fetchLocal(base + rota, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados) });
    const body = await resposta.json();
    assert.equal(resposta.status, status, JSON.stringify(body));
    return body;
  }
  const enviados = () => telegram.filter(t => t.metodo === "sendMessage");

  // Token: formato validado, conferido no Telegram e guardado fora do banco, sem voltar à tela.
  assert.deepEqual(await api("/telegram"), { configurado: false, origem: null });
  await api("/telegram", "PUT", { token: "abc" }, 400);
  await api("/telegram", "PUT", { token: "123456789:" + "B".repeat(35) }, 502);
  const situacao = await api("/telegram", "PUT", { token: TOKEN });
  assert.deepEqual(situacao, { configurado: true, origem: "tela", bot: "LucianoCobrancaBot" });
  assert.ok(!JSON.stringify(situacao).includes(TOKEN));
  assert.equal(JSON.parse(readFileSync(path.join(process.env.DATA_DIR!, "telegram-bot.json"), "utf8")).token, TOKEN);
  assert.equal(queryOne<{ n: number }>("SELECT count(*) n FROM automacao_config WHERE dados LIKE ?", ["%" + TOKEN + "%"]).n, 0);

  // Convite pessoal + /start: o chat é vinculado ao vendedor certo; /start sem convite não vincula ninguém.
  const { link, qr } = await api("/telegram/convite/vend-a");
  assert.match(qr, /^data:image\/png;base64,/);
  const codigo = link.split("start=")[1];
  assert.match(link, /^https:\/\/t\.me\/LucianoCobrancaBot\?start=[a-f0-9]{24}$/);
  assert.equal((await api("/telegram/convite/vend-a")).link, link);
  const mensagem = (update_id: number, id: number, text: string, type = "private") =>
    ({ update_id, message: { chat: { id, type }, from: { first_name: "Pessoa" + id }, text } });
  atualizacoes = [
    mensagem(10, 777, "/start " + codigo),
    mensagem(11, 888, "/start"),
    mensagem(12, 999, "/start " + codigo, "group"),
  ];
  const vinculo = await api("/telegram/vincular", "POST");
  assert.deepEqual(vinculo.vinculados, ["Vendedor A"]);
  assert.deepEqual(vinculo.semConvite, ["Pessoa888"]);
  assert.equal(vinculo.painel.vendedores.find((v: any) => v.id === "vend-a").telegram, "777");
  assert.equal(enviados().at(-1).corpo.chat_id, "777");
  // O convite usado deixa de valer e as mensagens lidas não são processadas de novo.
  assert.deepEqual((await api("/telegram/vincular", "POST")).vinculados, []);
  assert.notEqual((await api("/telegram/convite/vend-a")).link, link);
  atualizacoes.push(mensagem(13, 555, "/start " + codigo));
  assert.deepEqual((await api("/telegram/vincular", "POST")).vinculados, []);

  // Sugestão em lote: clientes com saldo e sem responsável recebem o vendedor da venda mais recente.
  const antes = await api("/responsaveis");
  assert.equal(antes.comSaldo, 3);
  assert.deepEqual(antes.semResponsavel.map((c: any) => [c.cliente, c.sugerido?.id]),
    [["Alfa Couros", "vend-a"], ["Beta Selaria", "vend-a"], ["Gama Bolsas", "vend-a"]]);
  assert.equal(antes.semResponsavel[0].saldo, 220);
  const sugerido = await api("/responsaveis/sugerir", "POST");
  assert.equal(sugerido.aplicados, 3);
  assert.deepEqual(sugerido.semResponsavel, []);
  assert.deepEqual((await api("/clientes/cli-2")).destinatarios, ["vend-a"]);
  assert.equal((await api("/responsaveis/sugerir", "POST")).aplicados, 0);

  // Responsáveis: vend-a cuida de Alfa e Gama; vend-b (sem Telegram) cuida de Beta.
  const painel = await api("/");
  const destinos = painel.usuariosDisponiveis.map(({ id, waha, telegram }: any) => ({ id, waha, telegram }));
  const cfg = {
    ...centralInicial, ativo: true, canal: "telegram", reserva: false, horario: "23:59",
    regras: { ...centralInicial.regras, atraso: 10 },
  };
  await api("/", "PUT", { central: cfg, vendedores: destinos });
  await api("/clientes/cli-1", "PUT", { destinatarios: ["vend-a"] });
  await api("/clientes/cli-2", "PUT", { destinatarios: ["vend-b"], atraso: 3 });
  await api("/clientes/cli-3", "PUT", { destinatarios: ["vend-a"], aVencer: 3, titulos: 2 });

  const previa = await api("/previa");
  const prevA = previa.find((p: any) => p.vendedorId === "vend-a");
  assert.deepEqual(prevA.clientes.map((c: any) => c.cliente), ["Alfa Couros", "Gama Bolsas"]);
  assert.deepEqual(prevA.clientes[1].motivos, ["1 a vencer", "1 título a compensar"]);
  assert.equal(prevA.situacao, "Elegível");
  assert.equal(previa.find((p: any) => p.vendedorId === "vend-b").situacao, "Sem destino");

  // Teste manual: conteúdo real, marcado como teste, sem registrar envio.
  const antesTeste = enviados().length;
  assert.equal((await api("/testar", "POST", { canal: "telegram", id: "vend-a", formato: "resumo" })).clientes, 2);
  assert.match(enviados().at(-1).corpo.text, /^TESTE · nada foi registrado/);
  assert.equal(enviados().length, antesTeste + 1);
  assert.equal(queryOne<{ n: number }>("SELECT count(*) n FROM automacao_envios").n, 0);

  // Antes do horário, a rotina não envia; "executar agora" ignora o horário.
  assert.equal(await executarAutomacao(), undefined);
  assert.equal(enviados().length, antesTeste + 1);
  const execucao = await api("/executar", "POST");
  assert.equal(execucao.lotes, 1);
  const aviso = enviados().at(-1);
  assert.equal(aviso.corpo.chat_id, "777");
  assert.match(aviso.corpo.text, /Vendedor A · 2 clientes/);
  assert.match(aviso.corpo.text, /ALFA COUROS\n• Vencida: vale #\d+ parc\. 1 .*\(20 dias\)/);
  assert.match(aviso.corpo.text, /GAMA BOLSAS\n• A vencer: .*\(em 2 dias\)/);
  assert.doesNotMatch(aviso.corpo.text, /BETA/);
  // Conferência contábil: o saldo de cada cliente na mensagem é o mesmo "Pendente" da ficha.
  const moedaTeste = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  for (const [id, nome] of [["cli-1", "ALFA COUROS"], ["cli-3", "GAMA BOLSAS"]]) {
    const ficha = queryOne<{ t: number }>("SELECT COALESCE(SUM(saldoRestante),0) t FROM vendas WHERE clienteId=? AND status='pendente' AND deletedAt IS NULL", [id]).t;
    const bloco = aviso.corpo.text.split("\n\n").find((b: string) => b.startsWith(nome))!;
    assert.ok(bloco.includes("Saldo devedor: " + moedaTeste(ficha)), bloco);
  }
  const alfa = aviso.corpo.text.split("\n\n").find((b: string) => b.startsWith("ALFA"))!;
  assert.match(alfa, /Em ordem de cobrança #501: R\$\s?70,00/);
  assert.match(alfa, /Total vencido: R\$\s?150,00/);
  assert.match(alfa, /Bônus disponível: R\$\s?30,00 · a pagar após o bônus: R\$\s?190,00/);
  assert.doesNotMatch(aviso.corpo.text, /conferência/);
  // Auditoria: uma linha por cliente, mesmo lote, com o texto enviado.
  const linhas = queryAll<any>("SELECT clienteId,vendedorId,canal,estado,lote,resumo FROM automacao_envios ORDER BY clienteId");
  assert.deepEqual(linhas.map(l => [l.clienteId, l.vendedorId, l.canal, l.estado]),
    [["cli-1", "vend-a", "telegram", "enviado"], ["cli-3", "vend-a", "telegram", "enviado"]]);
  assert.equal(new Set(linhas.map(l => l.lote)).size, 1);
  assert.match(linhas[1].resumo, /A compensar: cheque 000123/);
  assert.ok(queryOne("SELECT 1 FROM auditoria WHERE acao='automacao_execucao_manual'"));
  const ultima = (await api("/")).historico[0];
  assert.deepEqual(ultima.clientes.map((c: any) => c.cliente), ["Alfa Couros", "Gama Bolsas"]);
  assert.match(ultima.clientes[0].resumo, /•/);

  // Sem duplicar no mesmo dia, nem pela rotina nem por nova execução manual.
  const total = enviados().length;
  assert.equal((await api("/executar", "POST")).lotes, 0);
  assert.equal(enviados().length, total);
  assert.equal((await api("/previa")).find((p: any) => p.vendedorId === "vend-a").situacao, "Aguardando intervalo ou revisão");

  // Novo cliente no mesmo dia: vai sozinho, sem repetir os já avisados.
  execute("INSERT INTO clientes (id,nome) VALUES ('cli-4','Delta Arreios')");
  vale("cli-4", diasAtras(30), 90);
  await api("/clientes/cli-4", "PUT", { destinatarios: ["vend-a"] });
  assert.equal((await api("/executar", "POST")).lotes, 1);
  assert.match(enviados().at(-1).corpo.text, /Vendedor A · 1 cliente\n\nDELTA ARREIOS/);

  // Base de demonstração: a rotina também envia, para testes, com a mensagem marcada como teste.
  const modoDemo = path.join(process.env.DATA_DIR!, "mock_config.json");
  writeFileSync(modoDemo, JSON.stringify({ mockEnabled: true }));
  execute("INSERT INTO clientes (id,nome) VALUES ('cli-5','Epsilon Selas')");
  vale("cli-5", diasAtras(30), 40);
  await api("/clientes/cli-5", "PUT", { destinatarios: ["vend-a"] });
  assert.equal((await api("/executar", "POST")).lotes, 1);
  assert.match(enviados().at(-1).corpo.text, /^TESTE · base de demonstração[^\n]*\n\nAvisos de cobrança[\s\S]*EPSILON SELAS/);
  writeFileSync(modoDemo, JSON.stringify({ mockEnabled: false }));

  // Histórico: só as 10 mensagens mais recentes; fora delas fica só o necessário para as regras.
  {
    const salvo = queryAll<any>("SELECT * FROM automacao_envios");
    execute("DELETE FROM automacao_envios");
    for (let i = 30; i >= 1; i--)
      execute("INSERT INTO automacao_envios(dia,clienteId,vendedorId,canal,estado,lote,resumo) VALUES(?,?,?,'telegram',?,?,'• texto')",
        [diasAtras(i + 1), i % 2 ? "cli-1" : "cli-3", "vend-a", i === 30 ? "conferir" : "enviado", "lote-" + i]);
    // Desligado no meio de um envio: na volta vira "conferir" e não trava o cliente nos dias seguintes.
    execute("INSERT INTO automacao_envios(dia,clienteId,vendedorId,canal,estado,lote,resumo) VALUES(?,'cli-4','vend-a','telegram','em envio','lote-caiu','• texto')", [diasAtras(1)]);
    await executarAutomacao();
    const restantes = queryAll<any>("SELECT clienteId,estado,lote,resumo FROM automacao_envios ORDER BY id");
    const historico = (await api("/")).historico;
    assert.equal(historico.length, 11, "10 recentes + 1 aguardando conferência");
    assert.equal(historico.find((m: any) => m.clientes[0].cliente === "Delta Arreios").estado, "conferir");
    assert.ok(historico.some((m: any) => m.estado === "conferir" && m.clientes[0].resumo), "conferência antiga continua com o texto");
    assert.equal(restantes.length, 11, "nada além das mensagens da tela é necessário aqui");
    assert.ok(restantes.filter(r => !["lote-caiu", "lote-30"].includes(r.lote)).every(r => Number(r.lote.slice(5)) <= 9));
    // Envio incerto segura só o próprio dia: Delta volta a ser avisado hoje.
    assert.equal((await api("/previa")).find((p: any) => p.vendedorId === "vend-a").clientes.some((c: any) => c.cliente === "Delta Arreios"), true);
    execute("DELETE FROM automacao_envios");
    for (const r of salvo) execute(`INSERT INTO automacao_envios(${Object.keys(r).join(",")}) VALUES(${Object.keys(r).map(() => "?").join(",")})`, Object.values(r));
  }

  // Falha definitiva do Telegram fica registrada no lote e não é reenviada sozinha.
  execute("DELETE FROM automacao_envios");
  const fetchTelegram = globalThis.fetch;
  globalThis.fetch = async (url, opcoes) =>
    String(url).includes("/sendMessage") ? new Response("{}", { status: 403 }) : fetchTelegram(url, opcoes);
  await api("/executar", "POST");
  globalThis.fetch = fetchTelegram;
  const falhas = queryAll<any>("SELECT estado,detalhe FROM automacao_envios");
  assert.ok(falhas.length === 4 && falhas.every(f => f.estado === "falhou" && /Iniciar/.test(f.detalhe)));

  // Sem token, o Telegram fica indisponível e nada é registrado.
  execute("DELETE FROM automacao_envios");
  await api("/telegram", "DELETE");
  assert.ok(!existsSync(path.join(process.env.DATA_DIR!, "telegram-bot.json")));
  assert.equal((await api("/previa")).find((p: any) => p.vendedorId === "vend-a").situacao, "Canal desconectado");
  assert.equal((await api("/executar", "POST")).lotes, 0);
  assert.equal(queryOne<{ n: number }>("SELECT count(*) n FROM automacao_envios").n, 0);
  await api("/testar", "POST", { canal: "telegram", id: "vend-a", formato: "resumo" }, 400);

  // Com os envios desligados, executar agora é recusado.
  await api("/", "PUT", { central: { ...cfg, ativo: false }, vendedores: destinos });
  await api("/executar", "POST", undefined, 409);
  console.log("OK: seleção (atraso, mínimo, a vencer, títulos, limite), token, convite /start, resumo por vendedor, teste manual, deduplicação, auditoria e falhas.");
} finally {
  globalThis.fetch = fetchLocal;
  http.close();
}
