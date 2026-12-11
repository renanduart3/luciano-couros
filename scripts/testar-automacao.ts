import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import type { AddressInfo } from "node:net";
import { centralInicial } from "../src/lib/regrasAutomacao.js";

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "luciano-automacao-"));
process.env.BACKUP_DIR = path.join(process.env.DATA_DIR, "backups");
process.env.TELEGRAM_BOT_TOKEN = "token-ficticio";
const { initDatabase, execute, queryOne } = await import("../server/db.js");
const { executarAutomacao, rotasAutomacao } = await import("../server/automacao.js");
const { whatsapp } = await import("../server/whatsapp.js");
// O processo real do WhatsApp não sobe no teste; o envio é simulado.
const enviadosWhatsApp: { numero: string; dados: Buffer }[] = [];
let whatsappOnline = true;
whatsapp.conectado = () => whatsappOnline;
whatsapp.enviar = async (numero, _legenda, arquivo) => {
  enviadosWhatsApp.push({ numero, dados: arquivo.dados });
};
initDatabase();
execute("INSERT INTO clientes (id,nome) VALUES ('cliente-test','Cliente de teste')");
execute("INSERT INTO usuarios (id,nome,perfil) VALUES ('vend-test','Vendedor de teste','vendedor')");
const diasAtras = (dias: number) => {
  const hoje = new Date();
  hoje.setDate(hoje.getDate() - dias);
  return hoje.toLocaleDateString("sv-SE");
};
for (const dias of [40, 41]) {
  execute(
    `INSERT INTO vendas(id,numeroSequencial,clienteId,vendedorId,data,subtotal,desconto,totalLiquido,valorPago,saldoRestante,status,vencimento)
    VALUES(?,?,'cliente-test','vend-test',?,100,0,100,0,100,'pendente',?)`,
    ["v" + dias, 99000 + dias, diasAtras(50), diasAtras(dias)],
  );
  execute(
    "INSERT INTO vale_parcelas(id,vendaId,numero,vencimento,valor,saldo,status) VALUES(?,?,1,?,100,100,'pendente')",
    ["p" + dias, "v" + dias, diasAtras(dias)],
  );
}
const app = express();
app.use(express.json(), rotasAutomacao());
const http = app.listen(0, "127.0.0.1");
const fetchLocal = fetch;
const requisicoes: { url: string; body: RequestInit["body"] }[] = [];
globalThis.fetch = async (url, opcoes) => {
  requisicoes.push({ url: String(url), body: opcoes?.body });
  return Response.json({ ok: true, result: {} });
};
try {
  await new Promise<void>((resolve) => http.once("listening", resolve));
  const base = "http://127.0.0.1:" + (http.address() as AddressInfo).port;
  async function api(rota: string, method = "GET", dados?: unknown) {
    const resposta = await fetchLocal(base + rota, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dados),
    });
    const body = await resposta.json();
    assert.ok(resposta.ok, JSON.stringify(body));
    return body;
  }
  const cfg = {
    ...centralInicial,
    ativo: true,
    horario: "00:00",
    regras: { ...centralInicial.regras, observacao: "Ligar à tarde" },
  };
  assert.deepEqual((await api("/")).vendedores.map(p=>p.id), ["usuario_admin"]);
  const destinos = [{id:"usuario_admin",waha:"",telegram:""}, { id: "vend-test", waha: "5511999999999", telegram: "12345" }];
  // O chat do Telegram só entra pelo convite: a tela não consegue gravá-lo nem trocá-lo.
  await api("/", "PUT", { central: cfg, vendedores: destinos });
  assert.equal(queryOne<{ telegram: string }>("SELECT telegram FROM automacao_destinos WHERE id='vend-test'").telegram, "");
  const vincular = (id: string, chat: string) => execute("UPDATE automacao_destinos SET telegram=? WHERE id=?", [chat, id]);
  vincular("vend-test", "12345");
  await api("/", "PUT", { central: cfg, vendedores: [destinos[0], { ...destinos[1], telegram: "77777" }] });
  assert.equal(queryOne<{ telegram: string }>("SELECT telegram FROM automacao_destinos WHERE id='vend-test'").telegram, "12345");
  await api("/clientes/cliente-test", "PUT", { atraso: 40, observacao: "" });
  // Sem responsável escolhido, o cliente fica fora da automação.
  assert.equal((await api("/previa")).length, 0);
  const ficha = "/clientes/cliente-test";
  // Qualquer usuário ativo pode ser responsável, mesmo fora da lista de contatos.
  assert.deepEqual((await api(ficha)).vendedores.map(p => p.id).sort(), ["usuario_admin", "vend-test"]);
  assert.deepEqual((await api(ficha)).destinatarios, []);
  await api(ficha,"PUT",{destinatarios:[], atraso:40});
  await executarAutomacao();
  assert.equal(requisicoes.length,0);
  assert.equal(enviadosWhatsApp.length,0);
  assert.equal((await api("/previa")).length,0);
  await api(ficha,"PUT",{destinatarios:["usuario_admin","vend-test","vend-test"], atraso:40});
  assert.deepEqual((await api("/previa")).map(p=>p.vendedor),["Administrador","Vendedor de teste"]);
  await api(ficha,"PUT",{destinatarios:null});
  assert.equal((await api("/previa")).length,0);
  await api(ficha,"PUT",{destinatarios:["vend-test"],atraso:40,observacao:""});
  const previa = await api("/previa");
  assert.equal(previa[0].vendedor,"Vendedor de teste");
  assert.equal(previa.length, 1);
  assert.match(previa[0].clientes[0].total, /100,00/);
  cfg.regras.minimo = 101;
  await api("/", "PUT", { central: cfg, vendedores: destinos });
  assert.equal((await api("/previa")).length, 0);
  assert.deepEqual((await api("/clientes/cliente-test")).excecoes, { atraso: 40, observacao: "" });
  await api("/clientes/cliente-test", "PUT", {});
  assert.match((await api("/previa"))[0].clientes[0].total, /200,00/);
  await executarAutomacao();
  assert.equal(enviadosWhatsApp.length, 1);
  assert.equal(enviadosWhatsApp[0].numero, "5511999999999");
  assert.equal(enviadosWhatsApp[0].dados.subarray(0, 5).toString(), "%PDF-");
  await executarAutomacao();
  assert.equal(enviadosWhatsApp.length, 1);
  execute("UPDATE automacao_envios SET dia=?", [diasAtras(6)]);
  await executarAutomacao();
  assert.equal(enviadosWhatsApp.length, 1);
  execute("UPDATE automacao_envios SET dia=?", [diasAtras(7)]);
  await executarAutomacao();
  assert.equal(enviadosWhatsApp.length, 2);
  assert.equal(requisicoes.length, 0);
  // WhatsApp fora do ar: com reserva, o aviso sai em texto pelo Telegram do mesmo contato.
  whatsappOnline = false;
  execute("DELETE FROM automacao_envios");
  assert.equal((await api("/previa"))[0].situacao, "Elegível pelo canal reserva");
  await executarAutomacao();
  assert.ok(requisicoes.at(-1).url.endsWith("/sendMessage"));
  const textoReserva = JSON.parse(requisicoes.at(-1).body as string);
  assert.equal(textoReserva.chat_id, "12345");
  assert.match(textoReserva.text, /CLIENTE DE TESTE/);
  assert.match(textoReserva.text, /Total vencido: R\$\s?200,00/);
  assert.equal(queryOne<{ canal: string }>("SELECT canal FROM automacao_envios").canal, "telegram");
  // Sem reserva, o relatório espera a conexão voltar e nada é registrado.
  execute("DELETE FROM automacao_envios");
  await api("/", "PUT", { central: { ...cfg, reserva: false }, vendedores: destinos });
  assert.equal((await api("/previa"))[0].situacao, "Canal desconectado");
  const antesSemReserva = requisicoes.length;
  await executarAutomacao();
  assert.equal(requisicoes.length, antesSemReserva);
  assert.equal(queryOne<{ n: number }>("SELECT count(*) n FROM automacao_envios").n, 0);
  // Queda longa: avisa uma vez o administrador pelo Telegram.
  const situacaoReal = whatsapp.situacao;
  const queda = { estado: "desconectado" as const, desde: new Date(Date.now() - 31 * 60000).toISOString() };
  whatsapp.situacao = () => queda;
  vincular("usuario_admin", "999");
  await api("/", "PUT", { central: { ...cfg, reserva: false }, vendedores: destinos });
  await executarAutomacao();
  await executarAutomacao();
  const alertas = requisicoes.filter((r) => r.url.endsWith("/sendMessage") && JSON.parse(r.body as string).chat_id === "999");
  assert.equal(alertas.length, 1);
  assert.equal(JSON.parse(alertas[0].body as string).chat_id, "999");
  whatsapp.situacao = situacaoReal;
  whatsappOnline = true;
  await api("/", "PUT", { central: cfg, vendedores: destinos });
  execute("DELETE FROM automacao_envios");
  await executarAutomacao();
  execute("UPDATE automacao_envios SET dia=?", [diasAtras(7)]);
  await executarAutomacao();
  await api("/testar", "POST", { canal: "telegram", id: "vend-test", formato: "imagem" });
  assert.ok(requisicoes.at(-1).url.endsWith("/sendPhoto"));
  const form = requisicoes.at(-1).body as FormData;
  assert.equal(form.get("chat_id"), "12345");
  assert.equal((form.get("photo") as File).type, "image/png");
  await api("/testar", "POST", { canal: "telegram", id: "vend-test", formato: "pdf" });
  assert.ok(requisicoes.at(-1).url.endsWith("/sendDocument"));
  assert.equal(queryOne<{ n: number }>("SELECT count(*) n FROM automacao_envios").n, 2);
  // Remover o contato apaga os destinos: o vendedor continua responsável, mas fica sem destino.
  await api("/", "PUT", {central:cfg, vendedores:[]});
  assert.equal((await api("/previa"))[0].situacao,"Sem destino");
  assert.deepEqual((await api(ficha)).destinatarios,["vend-test"]);
  assert.equal((await fetchLocal(base+"/testar",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:"vend-test",canal:"telegram"})})).status,400);
  await api("/", "PUT", {central:cfg, vendedores:destinos});
  vincular("vend-test", "12345");
  // Destino de volta; os avisos de hoje já foram registrados, então aguarda o intervalo.
  assert.equal((await api("/previa"))[0].situacao,"Aguardando intervalo ou revisão");
  // Desvincular apaga só o chat do Telegram, mantendo o WhatsApp.
  const desvinculado = await api("/telegram/vinculo/vend-test", "DELETE");
  assert.deepEqual(desvinculado.vendedores.find(v => v.id === "vend-test").telegram, "");
  assert.equal(desvinculado.vendedores.find(v => v.id === "vend-test").waha, "5511999999999");
  assert.ok(queryOne("SELECT 1 FROM auditoria WHERE acao='automacao_telegram_desvinculo'"));
  assert.equal((await fetchLocal(base + "/telegram/vinculo/vend-test", { method: "DELETE" })).status, 404);
  assert.equal(desvinculado.demonstracao, false);
  // Agenda: quem já recebeu hoje aparece como enviado, com o próximo previsto pela periodicidade.
  vincular("vend-test", "12345");
  const hoje = diasAtras(0);
  const emDias = (n: number) => diasAtras(-n);
  const doCliente = (ag: { itens: { clienteId: string }[] }) => ag.itens.find((i) => i.clienteId === "cliente-test") as Record<string, unknown>;
  let agenda = await api("/agenda");
  assert.equal(doCliente(agenda).situacao, "enviado");
  assert.equal(doCliente(agenda).seguinte, emDias(7));
  assert.equal(doCliente(agenda).periodicidadePropria, false);
  // Periodicidade só deste cliente: muda a previsão e preserva as outras escolhas da ficha.
  await api(ficha, "PUT", { atraso: 39 });
  agenda = await api(ficha + "/periodicidade", "PUT", { periodicidade: 2 });
  assert.equal(doCliente(agenda).seguinte, emDias(2));
  assert.deepEqual((await api(ficha)).excecoes, { atraso: 39, periodicidade: 2 });
  // Computador desligado no dia previsto: o envio aparece hoje, marcado com o dia em que deveria ter saído.
  execute("DELETE FROM automacao_envios");
  execute("INSERT INTO automacao_envios(dia,clienteId,vendedorId,canal,estado) VALUES(?,'cliente-test','vend-test','telegram','enviado')", [diasAtras(5)]);
  agenda = await api("/agenda");
  assert.equal(doCliente(agenda).dia, hoje);
  assert.equal(doCliente(agenda).situacao, "saindo");
  assert.equal(doCliente(agenda).atrasadoDesde, diasAtras(3));
  // Sem internet logo após ligar: nada é registrado (não vira "conferir") e o envio sai quando a rede volta.
  await api("/", "PUT", { central: { ...cfg, canal: "telegram", reserva: false }, vendedores: destinos });
  const fetchSimulado = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } }); };
  for (const espera of [0, 61_000]) {
    // Uma vez com a confirmação recente do Telegram e outra já vencida (checagem antes de enviar).
    const agora = Date.now;
    Date.now = () => agora() + espera;
    try { await executarAutomacao(); } finally { Date.now = agora; }
    assert.equal(queryOne<{ n: number }>("SELECT count(*) n FROM automacao_envios WHERE dia=?", [hoje]).n, 0);
  }
  agenda = await api("/agenda");
  assert.equal(doCliente(agenda).situacao, "aguardando canal");
  assert.match(agenda.canalFora, /internet/);
  globalThis.fetch = fetchSimulado;
  await executarAutomacao();
  assert.equal(queryOne<{ estado: string }>("SELECT estado FROM automacao_envios WHERE dia=?", [hoje]).estado, "enviado");
  assert.equal((await api("/agenda")).canalFora, "");
  agenda = await api(ficha + "/periodicidade", "PUT", { periodicidade: null });
  assert.deepEqual((await api(ficha)).excecoes, { atraso: 39 });
  assert.equal(doCliente(agenda).seguinte, emDias(7));
  // Responsáveis em lote: substitui a lista de cada cliente; recusa usuário inativo e cliente inexistente.
  let lote = await api("/responsaveis", "PUT", { atribuicoes: [{ clienteId: "cliente-test", responsaveis: ["usuario_admin", "vend-test", "vend-test"] }] });
  assert.equal(lote.aplicados, 1);
  assert.deepEqual(lote.clientes.find((c: { clienteId: string }) => c.clienteId === "cliente-test").responsaveis, ["usuario_admin", "vend-test"]);
  assert.deepEqual((await api(ficha)).destinatarios, ["usuario_admin", "vend-test"]);
  const recusa = (dados: unknown) => fetchLocal(base + "/responsaveis", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados) });
  assert.equal((await recusa({ atribuicoes: [{ clienteId: "cliente-test", responsaveis: ["ninguem"] }] })).status, 409);
  assert.equal((await recusa({ atribuicoes: [{ clienteId: "nao-existe", responsaveis: [] }] })).status, 404);
  assert.equal((await recusa({ atribuicoes: [] })).status, 400);
  lote = await api("/responsaveis", "PUT", { atribuicoes: [{ clienteId: "cliente-test", responsaveis: ["vend-test"] }] });
  assert.deepEqual(lote.semResponsavel, []);
  assert.ok(queryOne("SELECT 1 FROM auditoria WHERE acao='automacao_responsaveis_lote'"));
  execute("UPDATE vale_parcelas SET status='paga',saldo=0");
  assert.equal((await api("/previa")).length, 0);
  assert.equal((await api("/agenda")).itens.length, 0);
  console.log(
    "OK: herança, remoção de exceções, atraso estrito, saldo mínimo, periodicidade, PDF, imagem, destinos, baixas, canal reserva e aviso de queda.",
  );
} finally {
  globalThis.fetch = fetchLocal;
  http.close();
}
