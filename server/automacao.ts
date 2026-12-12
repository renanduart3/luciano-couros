import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import QRCode from "qrcode";
import { Router } from "express";
import { z } from "zod";
import { db, execute, isMockModeEnabled, queryAll, queryOne, runInTransaction } from "./db.js";
import {
  centralInicial,
  centralSchema,
  intervaloEnvio,
  destinatarioSchema,
  regrasSchema,
  type Central,
  type Destinatario,
  type PainelAutomacao,
  type Regras,
} from "../src/lib/regrasAutomacao.js";
import {
  enviarArquivo, enviarTextoTelegram, FalhaCanal, formatoTokenTelegram, gravarTokenTelegram, identificarBot,
  lerMensagensBot, nomeBotSalvo, origemTokenTelegram, relatorioPdf, removerTokenTelegram, telegramNoAr, tokenTelegram,
} from "./canaisAutomacao.js";
import {
  diasEntre, linhasAviso, mensagemVendedor, motivosAviso, selecionarAvisos,
  type AvisoCliente, type ContaCliente, type OrdemAberta, type ParcelaAberta, type TituloAberto, type ValeAberto,
} from "./avisosCobranca.js";
import { whatsapp } from "./whatsapp.js";
import type {
  AgendaAutomacao, Canal, MensagemEnviada, ProximoEnvio, ResumoPrevia, SituacaoEnvio, TelegramSituacao,
} from "../src/lib/regrasAutomacao.js";

// ~7,5 MB de PNG; o parser JSON da rota aceita 12 MB.
const MAX_IMAGEM_BASE64 = 10_000_000;
const ASSINATURA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function config<T>(chave: string, inicial: T): T {
  const row = queryOne<{ dados: string }>("SELECT dados FROM automacao_config WHERE chave=?", [chave]);
  return row ? JSON.parse(row.dados) : inicial;
}
function gravar(chave: string, valor: unknown) {
  execute("INSERT OR REPLACE INTO automacao_config VALUES (?,?)", [chave, JSON.stringify(valor)]);
}
function central(): Central {
  const salva = config<Partial<Central>>("central", {});
  return { ...centralInicial, ...salva, regras: { ...centralInicial.regras, ...regrasAtuais(salva.regras) } };
}
function regrasAtuais(salvas: Partial<Regras> = {}): Partial<Regras> {
  return Object.fromEntries(Object.entries(salvas).filter(([campo]) => Object.hasOwn(regrasSchema.shape, campo)));
}
const excecoes = (id: string) => regrasAtuais(config<Partial<Regras>>("cliente/" + id, {}));
const usuariosAtivos = () =>
  queryAll<Destinatario>(`SELECT u.id,u.nome,u.perfil,coalesce(d.waha,'') waha,coalesce(d.telegram,'') telegram
 FROM usuarios u LEFT JOIN automacao_destinos d ON d.id=u.id WHERE u.ativo=1 AND u.perfil IN ('administrador','vendedor') ORDER BY u.createdAt,u.id`);
const listaCliente = (id: string) => config<string[] | null>("destinatarios/" + id, null);
const administrador = (pessoas: Destinatario[]) => pessoas.find(p => p.perfil === "administrador")?.id;
function vendedores(usuarios = usuariosAtivos()) {
  const ids = config<string[] | null>("contatosElegiveis", null);
  if (ids !== null) {
    const habilitados = new Set(ids);
    return usuarios.filter(p => habilitados.has(p.id));
  }
  // Primeira abertura da versão: preservar contatos e seleções individuais anteriores.
  const anteriores = queryAll<{id:string}>(`SELECT DISTINCT j.value id FROM automacao_config c,
    json_each(c.dados) j WHERE c.chave LIKE 'destinatarios/%' AND j.type='text'`);
  const selecionados = new Set(anteriores.map(p => p.id));
  return usuarios.filter(p => p.id === administrador(usuarios) || p.waha || p.telegram || selecionados.has(p.id));
}
// Responsáveis pelo cliente: qualquer administrador ou vendedor ativo. Sem ninguém, o cliente não recebe avisos.
const responsaveis = (clienteId: string) => listaCliente(clienteId) ?? [];
function ficha(id: string) {
  const pessoas = usuariosAtivos();
  return {
    central: central(), excecoes: excecoes(id), vendedores: pessoas,
    destinatarios: responsaveis(id).filter(id => pessoas.some(p => p.id === id)),
  };
}
function painel(): PainelAutomacao {
  const usuarios = usuariosAtivos();
  return {
    central: central(),
    vendedores: vendedores(usuarios),
    usuariosDisponiveis: usuarios,
    demonstracao: isMockModeEnabled(),
    historico: historicoMensagens(),
  };
}

// Cada mensagem é um lote; registros antigos, sem lote, contam como uma mensagem cada.
const chaveLote = (t: string) => `CASE WHEN ${t}.lote='' THEN 'id' || ${t}.id ELSE ${t}.lote END`;
const MENSAGENS_NO_HISTORICO = 10;
const lotesRecentes = `SELECT ${chaveLote("r")} FROM automacao_envios r GROUP BY ${chaveLote("r")} ORDER BY MAX(r.id) DESC LIMIT ${MENSAGENS_NO_HISTORICO}`;
/** As 10 mensagens mais recentes, mais as que ainda aguardam conferência (essas nunca somem da tela). */
function historicoMensagens(): MensagemEnviada[] {
  const linhas = queryAll<{ id: number; chave: string; dia: string; cliente: string | null; vendedor: string | null; canal: Canal; estado: string; detalhe: string; resumo: string }>(
    `SELECT e.id, ${chaveLote("e")} chave, e.dia, c.nome cliente, u.nome vendedor, e.canal, e.estado, e.detalhe, e.resumo
    FROM automacao_envios e LEFT JOIN clientes c ON c.id=e.clienteId LEFT JOIN usuarios u ON u.id=e.vendedorId
    WHERE ${chaveLote("e")} IN (${lotesRecentes}) OR e.estado IN ('em envio','conferir')
    ORDER BY e.id DESC`,
  );
  const mensagens = new Map<string, MensagemEnviada>();
  for (const l of linhas) {
    const m = mensagens.get(l.chave) ?? { id: l.id, dia: l.dia, vendedor: l.vendedor ?? "", canal: l.canal, estado: l.estado, detalhe: l.detalhe, clientes: [] };
    m.id = Math.min(m.id, l.id);
    m.clientes.unshift({ cliente: l.cliente ?? "Cliente removido", resumo: l.resumo });
    mensagens.set(l.chave, m);
  }
  return [...mensagens.values()];
}
/**
 * Mantém o histórico pequeno para sempre: fora das 10 mensagens mais recentes, guarda só o necessário
 * para as regras (o último aviso de cada cliente para cada responsável e o último que foi entregue).
 */
function podarHistorico() {
  const necessario = `e.estado IN ('em envio','conferir') OR ${chaveLote("e")} IN (${lotesRecentes})
    OR e.id=(SELECT MAX(x.id) FROM automacao_envios x WHERE x.clienteId=e.clienteId AND x.vendedorId=e.vendedorId)
    OR e.id=(SELECT MAX(x.id) FROM automacao_envios x WHERE x.clienteId=e.clienteId AND x.vendedorId=e.vendedorId AND x.estado='enviado')`;
  execute(`DELETE FROM automacao_envios WHERE id IN (SELECT e.id FROM automacao_envios e WHERE NOT (${necessario}))`);
  // O texto da mensagem só interessa enquanto ela aparece na tela.
  execute(`UPDATE automacao_envios AS e SET resumo='' WHERE e.resumo<>'' AND e.estado NOT IN ('em envio','conferir')
    AND ${chaveLote("e")} NOT IN (${lotesRecentes})`);
}

// Todas as parcelas em aberto: as vencidas, as a vencer e o saldo total entram nas regras.
function parcelas() {
  return queryAll<ParcelaAberta>(
    `SELECT c.id clienteId,c.nome cliente,v.numeroSequencial vale,
    p.numero parcela,p.vencimento,p.saldo FROM vale_parcelas p JOIN vendas v ON v.id=p.vendaId
    JOIN clientes c ON c.id=v.clienteId
    WHERE c.ativo=1 AND c.deletedAt IS NULL AND v.deletedAt IS NULL AND v.status<>'cancelada'
    AND v.finalizadoAt IS NULL AND p.deletedAt IS NULL AND p.status='pendente' AND p.saldo>0.005
    AND NOT EXISTS(SELECT 1 FROM ordem_cobranca_vales o WHERE o.vendaId=v.id AND o.ativo=1)
    ORDER BY c.nome,v.numeroSequencial,p.numero`,
  );
}
// Cheques e duplicatas recebidos que ainda aguardam compensação.
function titulosAbertos() {
  return queryAll<TituloAberto>(
    `SELECT c.id clienteId,c.nome cliente,t.tipo,t.numeroDocumento numero,t.vencimento,t.valor
    FROM recebimento_titulos t JOIN recebimentos_cliente r ON r.id=t.recebimentoId
    JOIN clientes c ON c.id=t.clienteId
    WHERE t.deletedAt IS NULL AND t.status='aguardando' AND r.deletedAt IS NULL AND r.status='ativo'
    AND c.ativo=1 AND c.deletedAt IS NULL ORDER BY t.vencimento,t.numeroDocumento`,
  );
}
// Mesmos cálculos da ficha do cliente: "Pendente" = saldo dos vales pendentes; bônus = créditos - débitos.
function contasClientes() {
  const contas = new Map<string, ContaCliente>();
  const conta = (id: string) => {
    let c = contas.get(id);
    if (!c) contas.set(id, (c = { devedor: 0, bonus: 0 }));
    return c;
  };
  for (const r of queryAll<{ clienteId: string; total: number }>(
    "SELECT clienteId, COALESCE(SUM(saldoRestante),0) total FROM vendas WHERE status='pendente' AND deletedAt IS NULL GROUP BY clienteId",
  )) conta(r.clienteId).devedor = Number(r.total);
  for (const r of queryAll<{ clienteId: string; total: number }>(
    `SELECT clienteId, COALESCE(SUM(CASE WHEN tipo='credito' THEN valor ELSE -valor END),0) total
    FROM cliente_bonus_movimentos WHERE deletedAt IS NULL GROUP BY clienteId`,
  )) conta(r.clienteId).bonus = Number(r.total);
  return contas;
}
// Ordens com vales em aberto. O saldo é o dos vales (o mesmo que entra no "Pendente" da ficha).
function ordensAbertas() {
  return queryAll<OrdemAberta>(
    `SELECT c.id clienteId, c.nome cliente, o.numeroSequencial numero, SUM(v.saldoRestante) saldo,
      (SELECT MIN(p.vencimento) FROM ordem_cobranca_parcelas p
        WHERE p.ordemId=o.id AND p.deletedAt IS NULL AND p.status='pendente' AND p.saldo>0.005) vencimento
    FROM ordem_cobranca_vales ov JOIN vendas v ON v.id=ov.vendaId JOIN ordens_cobranca o ON o.id=ov.ordemId
    JOIN clientes c ON c.id=v.clienteId
    WHERE ov.ativo=1 AND v.status='pendente' AND v.deletedAt IS NULL AND v.finalizadoAt IS NULL
    AND c.ativo=1 AND c.deletedAt IS NULL
    GROUP BY c.id, o.id HAVING SUM(v.saldoRestante) > 0.005 ORDER BY o.numeroSequencial`,
  );
}
// Vales com saldo (os mesmos do "Pendente" da ficha), com a emissão e o vencimento pendente mais antigo.
function valesAbertos() {
  return queryAll<ValeAberto>(
    `SELECT c.id clienteId, c.nome cliente, v.numeroSequencial vale, v.data emissao, v.saldoRestante saldo,
      COALESCE((SELECT MIN(p.vencimento) FROM vale_parcelas p
        WHERE p.vendaId=v.id AND p.deletedAt IS NULL AND p.status='pendente' AND p.saldo>0.005), v.vencimento) vencimento
    FROM vendas v JOIN clientes c ON c.id=v.clienteId
    WHERE v.status='pendente' AND v.deletedAt IS NULL AND v.saldoRestante>0.005
    AND c.ativo=1 AND c.deletedAt IS NULL
    ORDER BY c.nome, v.data, v.numeroSequencial`,
  );
}
type Lote = { pessoa: Destinatario; avisos: AvisoCliente[] };
/** Agrupa os avisos do dia por destinatário (vendedor responsável ou administrador padrão). */
function lotesPrevistos(dia: string, cfg: Central): Lote[] {
  const ativos = new Map(usuariosAtivos().map(p => [p.id, p]));
  const lotes = new Map<string, Lote>();
  const contas = contasClientes();
  for (const aviso of selecionarAvisos(parcelas(), titulosAbertos(), dia, cfg.regras, excecoes, id => contas.get(id), ordensAbertas(), valesAbertos())) {
    const ids = responsaveis(aviso.clienteId);
    for (const id of new Set(ids)) {
      const pessoa = ativos.get(id);
      if (!pessoa) continue;
      const lote = lotes.get(id) ?? { pessoa, avisos: [] };
      lote.avisos.push(aviso);
      lotes.set(id, lote);
    }
  }
  return [...lotes.values()];
}
function relogio() {
  const agora = new Date();
  return { dia: agora.toLocaleDateString("sv-SE"), hora: agora.toTimeString().slice(0, 5) };
}
function situacao(cliente: string, vendedor: string, dia: string, intervalo: number) {
  return queryOne(
    // Envio sem confirmação segura só o próprio dia: no dia seguinte o cliente volta a ser avisado com os saldos novos.
    `SELECT id FROM automacao_envios WHERE clienteId=? AND vendedorId=? AND
    (dia=? OR (estado='enviado' AND julianday(?)-julianday(dia)<?)) LIMIT 1`,
    [cliente, vendedor, dia, dia, intervalo],
  );
}
const moeda = (valor: number) => valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const canalOnline = (canal: Canal) => (canal === "telegram" ? !!tokenTelegram() : whatsapp.conectado());
function canalDisponivel(cfg: Central, pessoa: Destinatario): Canal | undefined {
  const outro: Canal = cfg.canal === "waha" ? "telegram" : "waha";
  const ordem = cfg.reserva ? [cfg.canal, outro] : [cfg.canal];
  return ordem.find((canal) => pessoa[canal] && canalOnline(canal));
}
const PRAZO_ALERTA = 30 * 60000;
let quedaAvisada = "";
async function alertarQuedaWhatsApp(cfg: Central) {
  const { estado, desde } = whatsapp.situacao();
  const usaWhatsApp = cfg.ativo && cfg.canal === "waha";
  if (!usaWhatsApp || estado === "conectado" || quedaAvisada === desde) return;
  if (Date.now() - Date.parse(desde) < PRAZO_ALERTA) return;
  quedaAvisada = desde;
  const administradores = vendedores().filter((p) => p.perfil === "administrador" && p.telegram);
  for (const adm of administradores)
    await enviarTextoTelegram(
      adm.telegram,
      "O WhatsApp da automação de cobrança está desconectado há mais de 30 minutos. Abra Configurações → Automação para reconectar.",
    ).catch(() => undefined);
}
let trabalhando = false;
// Sinais de vida da rotina, mostrados no painel de próximos envios.
const ligadoDesde = new Date().toISOString();
let ultimaVerificacao = "";
let canalFora = "";
/** Telegram recebe texto; WhatsApp recebe o mesmo conteúdo em PDF. */
async function enviarResumo(canal: Canal, destino: string, mensagem: string, clientes: number) {
  if (canal === "telegram") return enviarTextoTelegram(destino, mensagem);
  const arquivo = await relatorioPdf("Avisos de cobrança", mensagem.split("\n"));
  await enviarArquivo(canal, destino, `Avisos de cobrança de hoje: ${clientes} ${clientes === 1 ? "cliente" : "clientes"}.`, arquivo);
}
function auditar(acao: string, detalhes: Record<string, unknown>) {
  execute("INSERT INTO auditoria (id, usuarioId, acao, entidade, entidadeId, detalhes) VALUES (?,NULL,?,'automacao',NULL,?)", [
    "aud_" + randomBytes(8).toString("hex"), acao, JSON.stringify(detalhes),
  ]);
}
async function situacaoTelegram(): Promise<TelegramSituacao> {
  const origem = origemTokenTelegram();
  if (!origem) return { configurado: false, origem };
  const bot = nomeBotSalvo();
  if (bot) return { configurado: true, origem, bot };
  try {
    return { configurado: true, origem, bot: await identificarBot() };
  } catch (e) {
    return { configurado: true, origem, erro: e instanceof FalhaCanal ? e.message : "Falha ao consultar o bot." };
  }
}
/** Clientes com saldo na ficha e quem cuida deles; sugere o vendedor da venda mais recente. */
function situacaoResponsaveis() {
  const ativos = new Map(usuariosAtivos().map(p => [p.id, p]));
  const clientes = queryAll<{ clienteId: string; cliente: string; saldo: number; ultimoVendedor: string | null }>(
    `SELECT c.id clienteId, c.nome cliente, SUM(v.saldoRestante) saldo,
      (SELECT u.vendedorId FROM vendas u WHERE u.clienteId=c.id AND u.deletedAt IS NULL AND u.vendedorId IS NOT NULL
        ORDER BY u.data DESC, u.numeroSequencial DESC LIMIT 1) ultimoVendedor
    FROM vendas v JOIN clientes c ON c.id=v.clienteId
    WHERE v.status='pendente' AND v.deletedAt IS NULL AND c.ativo=1 AND c.deletedAt IS NULL
    GROUP BY c.id HAVING SUM(v.saldoRestante) > 0.005 ORDER BY c.nome`,
  );
  const todos = clientes.map(c => {
    const vendedor = c.ultimoVendedor ? ativos.get(c.ultimoVendedor) : undefined;
    return {
      clienteId: c.clienteId, cliente: c.cliente, saldo: Number(c.saldo),
      responsaveis: [...new Set(responsaveis(c.clienteId))].filter(id => ativos.has(id)),
      sugerido: vendedor ? { id: vendedor.id, nome: vendedor.nome } : undefined,
    };
  });
  const semResponsavel = todos
    .filter(c => !c.responsaveis.length)
    .map(({ clienteId, cliente, saldo, sugerido }) => ({ clienteId, cliente, saldo, sugerido }));
  return { comSaldo: clientes.length, semResponsavel, clientes: todos };
}
const somarDias = (dia: string, n: number) => new Date(Date.parse(dia) + n * 86400000).toISOString().slice(0, 10);
const HORIZONTE_AGENDA = 30;
/**
 * Próximo envio de cada cliente para cada responsável, simulando as regras dia a dia com os saldos de hoje
 * (pagamentos futuros podem tirar o cliente da lista). Usa as mesmas regras e a mesma periodicidade da rotina.
 */
function agenda(): AgendaAutomacao {
  const cfg = central();
  const { dia: hoje, hora } = relogio();
  const pessoas = new Map(usuariosAtivos().map(p => [p.id, p]));
  const dados = { parcelas: parcelas(), titulos: titulosAbertos(), contas: contasClientes(), ordens: ordensAbertas(), vales: valesAbertos() };
  const cacheExcecoes = new Map<string, Partial<Regras>>();
  const excecoesDe = (id: string) => {
    if (!cacheExcecoes.has(id)) cacheExcecoes.set(id, excecoes(id));
    return cacheExcecoes.get(id)!;
  };
  const avisosPorDia: Map<string, AvisoCliente>[] = [];
  for (let d = 0; d <= HORIZONTE_AGENDA; d++) {
    const dia = somarDias(hoje, d);
    const lista = selecionarAvisos(dados.parcelas, dados.titulos, dia, cfg.regras, excecoesDe, id => dados.contas.get(id), dados.ordens, dados.vales);
    avisosPorDia.push(new Map(lista.map(a => [a.clienteId, a])));
  }
  const ultimos = new Map(
    queryAll<{ clienteId: string; vendedorId: string; dia: string }>(
      "SELECT clienteId, vendedorId, MAX(dia) dia FROM automacao_envios WHERE estado='enviado' AND dia<? GROUP BY clienteId, vendedorId",
      [hoje],
    ).map(r => [r.clienteId + "|" + r.vendedorId, r.dia]),
  );
  const deHoje = new Map(
    queryAll<{ clienteId: string; vendedorId: string; estado: string }>(
      "SELECT clienteId, vendedorId, estado FROM automacao_envios WHERE dia=?", [hoje],
    ).map(r => [r.clienteId + "|" + r.vendedorId, r.estado]),
  );
  // Clientes que aparecem em algum dia do horizonte, com os responsáveis ativos.
  const clientes = new Map<string, string>();
  for (const dia of avisosPorDia) for (const a of dia.values()) clientes.set(a.clienteId, a.cliente);
  const itens: ProximoEnvio[] = [];
  for (const [clienteId, cliente] of clientes) {
    const proprias = excecoesDe(clienteId);
    const diasSemana = proprias.diasSemana ?? cfg.regras.diasSemana ?? [];
    // Com dias da semana marcados, o próprio filtro de dias decide; o intervalo vira 1 dia.
    const periodicidade = intervaloEnvio({ periodicidade: proprias.periodicidade ?? cfg.regras.periodicidade, diasSemana });
    for (const pessoaId of new Set(responsaveis(clienteId))) {
      const pessoa = pessoas.get(pessoaId);
      if (!pessoa) continue;
      const chave = clienteId + "|" + pessoaId;
      const estadoHoje = deHoje.get(chave);
      let ultimo = ultimos.get(chave);
      // Primeiro dia em que o cliente entra nas regras e o intervalo desde o último envio já passou.
      const proximo = (inicio: number, desde = ultimo) => {
        for (let d = inicio; d <= HORIZONTE_AGENDA; d++) {
          const dia = somarDias(hoje, d);
          if (desde && diasEntre(desde, dia) < periodicidade) continue;
          const aviso = avisosPorDia[d].get(clienteId);
          if (aviso) return { dia, aviso, d };
        }
      };
      // Todos os dias previstos no horizonte, a partir de um envio (simula os envios seguintes).
      const previstos = (inicio: number, desde = ultimo) => {
        const dias: string[] = [];
        for (let achado = proximo(inicio, desde); achado; achado = proximo(achado.d + 1, achado.dia)) dias.push(achado.dia);
        return dias;
      };
      const base = {
        clienteId, cliente, pessoaId, pessoa: pessoa.nome, periodicidade, diasSemana,
        periodicidadePropria: proprias.periodicidade !== undefined || proprias.diasSemana !== undefined,
      };
      if (estadoHoje) {
        // Já há registro hoje: enviado, aguardando conferência ou com falha.
        const aviso = avisosPorDia[0].get(clienteId);
        const ultimoAnterior = ultimo;
        ultimo = hoje;
        itens.push({
          ...base, dia: hoje, motivos: aviso ? motivosAviso(aviso) : [], ultimoEnvio: ultimoAnterior,
          situacao: estadoHoje === "enviado" ? "enviado" : estadoHoje === "falhou" ? "falhou" : "conferir",
          seguinte: estadoHoje === "enviado" ? proximo(1)?.dia : undefined,
          diasPrevistos: [hoje, ...previstos(1, hoje)],
        });
        continue;
      }
      const achado = proximo(0);
      if (!achado) continue;
      const ehHoje = achado.dia === hoje;
      const previsto = ultimo ? somarDias(ultimo, periodicidade) : undefined;
      const situacao: SituacaoEnvio = !cfg.ativo ? "desligado"
        : !pessoa[cfg.canal] ? "sem destino"
        : !ehHoje || hora < cfg.horario ? "agendado"
        : !canalDisponivel(cfg, pessoa) || canalFora ? "aguardando canal"
        : "saindo";
      itens.push({
        ...base, dia: achado.dia, situacao, motivos: motivosAviso(achado.aviso), ultimoEnvio: ultimo,
        atrasadoDesde: ehHoje && previsto && previsto < hoje ? previsto : undefined,
        diasPrevistos: [achado.dia, ...previstos(achado.d + 1, achado.dia)],
      });
    }
  }
  itens.sort((a, b) => a.dia.localeCompare(b.dia) || a.cliente.localeCompare(b.cliente, "pt-BR") || a.pessoa.localeCompare(b.pessoa, "pt-BR"));
  return {
    hoje, hora, horario: cfg.horario, ativo: cfg.ativo, ligadoDesde, ultimaVerificacao, canalFora,
    horizonte: HORIZONTE_AGENDA, itens,
  };
}
export async function executarAutomacao({ ignorarHorario = false } = {}) {
  if (trabalhando) return;
  trabalhando = true;
  // Na base de demonstração a rotina também roda, para testes; a mensagem sai marcada como teste.
  const demonstracao = isMockModeEnabled();
  try {
    ultimaVerificacao = new Date().toISOString();
    // Fora de um envio, nada pode estar "em envio": o sistema foi desligado ou caiu no meio do envio anterior.
    execute(`UPDATE automacao_envios SET estado='conferir',
      detalhe='O sistema foi desligado durante o envio. Confira no celular se a mensagem chegou.' WHERE estado='em envio'`);
    podarHistorico();
    const cfg = central();
    const { dia, hora } = relogio();
    await alertarQuedaWhatsApp(cfg);
    if (!cfg.ativo || (!ignorarHorario && hora < cfg.horario)) return;
    for (const { pessoa, avisos: todos } of lotesPrevistos(dia, cfg)) {
      const vendedorId = pessoa.id;
      const canal = canalDisponivel(cfg, pessoa);
      // Sem canal no ar, o aviso espera o próximo ciclo em vez de registrar falha.
      if (!canal) continue;
      const avisos = todos.filter(a => !situacao(a.clienteId, vendedorId, dia, intervaloEnvio(a.regras)));
      if (!avisos.length) continue;
      // Trocou de base no meio do ciclo: para e recomeça no próximo, já na base certa.
      if (isMockModeEnabled() !== demonstracao) return;
      // Logo após ligar o computador a internet pode ainda não ter subido: espera em vez de registrar falha.
      if (canal === "telegram") {
        canalFora = (await telegramNoAr()) ?? "";
        if (canalFora) return;
      }
      const lote = randomUUID();
      // Uma linha por cliente: a chave (dia, cliente, vendedor) impede repetir o aviso no mesmo dia.
      const registrados = runInTransaction(() =>
        avisos.filter(a => execute(
          `INSERT OR IGNORE INTO automacao_envios(dia,clienteId,vendedorId,canal,estado,lote,resumo)
          VALUES(?,?,?,?,'em envio',?,?)`,
          [dia, a.clienteId, vendedorId, canal, lote, linhasAviso(a, dia).join("\n")],
        ).changes > 0),
      );
      if (!registrados.length) continue;
      // Captura o banco original mesmo se o usuário mudar para o modo de demonstração durante o envio.
      const atualizar = db.prepare("UPDATE automacao_envios SET estado=?, detalhe=? WHERE lote=?");
      try {
        const mensagem = mensagemVendedor(pessoa.nome, dia, registrados);
        await enviarResumo(canal, pessoa[canal], demonstracao ? "TESTE · base de demonstração (clientes fictícios)\n\n" + mensagem : mensagem, registrados.length);
        atualizar.run("enviado", "", lote);
      } catch (e) {
        if (e instanceof FalhaCanal && e.semConexao) {
          // Nada saiu: apaga o registro para o próximo ciclo tentar de novo no mesmo dia.
          db.prepare("DELETE FROM automacao_envios WHERE lote=?").run(lote);
          canalFora = e.message;
          return;
        }
        atualizar.run(
          e instanceof FalhaCanal && !e.incerta ? "falhou" : "conferir",
          e instanceof FalhaCanal ? e.message : "Confira o recebimento antes de repetir.",
          lote,
        );
      }
      // Apenas um vendedor por ciclo. O próximo ciclo relê baixas, regras e destinatários.
      return true;
    }
  } finally {
    trabalhando = false;
  }
}
export function rotasAutomacao() {
  const router = Router();
  router.get("/", (_req, res) => res.json(painel()));
  router.get("/whatsapp", (_req, res) => res.json(whatsapp.situacao()));
  router.post("/whatsapp/:acao", (req, res) => {
    const acao = req.params.acao;
    if (acao === "conectar") whatsapp.conectar();
    else if (acao === "reconectar") whatsapp.reconectar();
    else if (acao === "limpar") whatsapp.limpar();
    else return res.status(404).json({ error: "Ação desconhecida." });
    res.json(whatsapp.situacao());
  });
  router.put("/", (req, res) => {
    const dados = z
      .object({ central: centralSchema, vendedores: z.array(destinatarioSchema) })
      .safeParse(req.body);
    if (!dados.success)
      return res
        .status(400)
        .json({
          error: "Confira os parâmetros e destinos. Use apenas dígitos para telefone e chat privado.",
        });
    const ativos = new Set(usuariosAtivos().map((v) => v.id));
    const contatos = dados.data.vendedores;
    if (contatos.some((v) => !ativos.has(v.id)))
      return res.status(409).json({ error: "A lista de usuários mudou. Reabra a aba." });
    const idsElegiveis = new Set(contatos.map(p => p.id));
    if (idsElegiveis.size !== contatos.length) return res.status(400).json({error:"Contato repetido."});
    const numeros = contatos.map((v) => v.waha).filter(Boolean);
    if (numeros.length !== new Set(numeros).size)
      return res.status(400).json({ error: "Cada vendedor deve ter seu próprio destino." });
    // O chat do Telegram só muda pelo convite (/start) ou pelo botão Desvincular; o valor enviado pela tela é ignorado.
    const chats = new Map(queryAll<{ id: string; telegram: string }>("SELECT id,telegram FROM automacao_destinos").map(d => [d.id, d.telegram]));
    for (const v of contatos) v.telegram = chats.get(v.id) ?? "";
    runInTransaction(() => {
      gravar("central", dados.data.central);
      gravar("contatosElegiveis", [...idsElegiveis]);
      // Quem sai da lista de contatos perde os destinos e deixa de receber, mas continua nas fichas dos clientes.
      execute(`UPDATE automacao_destinos SET waha='', telegram='' WHERE id NOT IN (SELECT value FROM json_each(?))`, [
        JSON.stringify([...idsElegiveis]),
      ]);
      for (const v of contatos)
        execute("INSERT OR REPLACE INTO automacao_destinos VALUES(?,?,?)", [v.id, v.waha, v.telegram]);
    });
    res.json(painel());
  });
  router.use("/clientes/:id", (req, res, next) => {
    if (!queryOne("SELECT id FROM clientes WHERE id=? AND deletedAt IS NULL", [req.params.id]))
      return res.status(404).json({ error: "Cliente não encontrado." });
    next();
  });
  router.get("/clientes/:id", (req, res) =>
    res.json(ficha(req.params.id)),
  );
  router.put("/clientes/:id", (req, res) => {
    const dados = regrasSchema.partial().extend({destinatarios: z.array(z.string().min(1)).nullable().optional()}).safeParse(req.body);
    if (!dados.success)
      return res.status(400).json({ error: "Confira o intervalo, o atraso, o saldo e a orientação." });
    const {destinatarios, ...regras} = dados.data;
    const ativos = new Set(usuariosAtivos().map(p => p.id));
    if (destinatarios?.some(id => !ativos.has(id)))
      return res.status(409).json({error:"A lista de usuários ativos mudou. Reabra a ficha."});
    runInTransaction(() => {
      gravar("cliente/" + req.params.id, regras);
      if (destinatarios !== undefined)
        gravar("destinatarios/" + req.params.id, [...new Set(destinatarios ?? [])]);
    });
    res.json(ficha(req.params.id));
  });
  // Muda só a periodicidade do cliente, preservando as outras escolhas da ficha. null volta ao padrão geral.
  router.put("/clientes/:id/periodicidade", (req, res) => {
    const dados = z.object({ periodicidade: regrasSchema.shape.periodicidade.nullable() }).safeParse(req.body);
    if (!dados.success) return res.status(400).json({ error: "Use um número de dias entre 1 e 365." });
    const atuais = excecoes(req.params.id);
    const { periodicidade: _anterior, ...outras } = atuais;
    const novas = dados.data.periodicidade === null ? outras : { ...atuais, periodicidade: dados.data.periodicidade };
    gravar("cliente/" + req.params.id, novas);
    auditar("automacao_periodicidade_cliente", { clienteId: req.params.id, periodicidade: dados.data.periodicidade });
    res.json(agenda());
  });
  router.get("/agenda", (_req, res) => res.json(agenda()));
  router.get("/previa", (_req, res) => {
    const c = central(),
      { dia } = relogio();
    const previa: ResumoPrevia[] = lotesPrevistos(dia, c).map(({ pessoa, avisos }) => {
      const canal = canalDisponivel(c, pessoa);
      const clientes = avisos.map(a => ({
        cliente: a.cliente,
        total: moeda(a.centavosVencidos / 100),
        motivos: motivosAviso(a),
        situacao: situacao(a.clienteId, pessoa.id, dia, intervaloEnvio(a.regras)) ? "Aguardando intervalo ou revisão" : "Elegível",
      }));
      const pendentes = avisos.filter((_a, i) => clientes[i].situacao === "Elegível");
      return {
        vendedorId: pessoa.id,
        vendedor: pessoa.nome,
        situacao: !canal
          ? pessoa[c.canal] ? "Canal desconectado" : "Sem destino"
          : !pendentes.length ? "Aguardando intervalo ou revisão"
          : canal === c.canal ? "Elegível" : "Elegível pelo canal reserva",
        clientes,
        mensagem: mensagemVendedor(pessoa.nome, dia, pendentes.length ? pendentes : avisos),
      };
    });
    res.json(previa);
  });
  // Dispara agora a rotina diária (ignora o horário, respeita intervalos e o limite de um aviso por dia).
  router.post("/executar", async (_req, res) => {
    if (!central().ativo) return res.status(409).json({ error: "Ative os envios automáticos e salve antes de executar." });
    if (trabalhando) return res.status(409).json({ error: "Já há um envio em andamento. Aguarde." });
    let lotes = 0;
    while (lotes < 200 && (await executarAutomacao({ ignorarHorario: true }))) lotes++;
    auditar("automacao_execucao_manual", { lotes });
    res.json({ lotes, painel: painel() });
  });
  router.get("/telegram", async (_req, res) => res.json(await situacaoTelegram()));
  router.put("/telegram", async (req, res) => {
    const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    if (!formatoTokenTelegram.test(token))
      return res.status(400).json({ error: "Token inválido. Copie a linha inteira que o BotFather enviou (números:letras)." });
    try {
      const bot = await identificarBot(token);
      gravarTokenTelegram(token, bot);
      auditar("automacao_telegram_token", { bot });
      res.json(await situacaoTelegram());
    } catch (e) {
      res.status(502).json({ error: e instanceof FalhaCanal ? e.message : "Falha ao validar o token." });
    }
  });
  router.delete("/telegram", async (_req, res) => {
    removerTokenTelegram();
    auditar("automacao_telegram_token_removido", {});
    res.json(await situacaoTelegram());
  });
  // Link pessoal: ao tocar em Iniciar, o bot recebe "/start <código>" e o sistema sabe de quem é o chat.
  router.get("/telegram/convite/:id", async (req, res) => {
    const pessoa = usuariosAtivos().find(p => p.id === req.params.id);
    if (!pessoa) return res.status(404).json({ error: "Usuário não encontrado." });
    try {
      const bot = nomeBotSalvo() ?? (await identificarBot());
      const chave = "telegramConvite/" + pessoa.id;
      const codigo = config<string | null>(chave, null) ?? randomBytes(12).toString("hex");
      gravar(chave, codigo);
      const link = `https://t.me/${bot}?start=${codigo}`;
      // QR para o vendedor apontar a câmera do celular: abre o bot já com o convite.
      const qr = await QRCode.toDataURL(link, { margin: 1, width: 260 }).catch(() => undefined);
      res.json({ link, qr, bot });
    } catch (e) {
      res.status(400).json({ error: e instanceof FalhaCanal ? e.message : "Falha ao gerar o convite." });
    }
  });
  router.get("/responsaveis", (_req, res) => res.json(situacaoResponsaveis()));
  // Grava de uma vez os responsáveis de vários clientes (a lista de cada cliente substitui a anterior).
  router.put("/responsaveis", (req, res) => {
    const dados = z.object({
      atribuicoes: z.array(z.object({ clienteId: z.string().min(1), responsaveis: z.array(z.string().min(1)).max(50) })).min(1).max(5000),
    }).safeParse(req.body);
    if (!dados.success) return res.status(400).json({ error: "Escolha ao menos um cliente." });
    const ativos = new Set(usuariosAtivos().map(p => p.id));
    const atribuicoes = dados.data.atribuicoes;
    if (atribuicoes.some(a => a.responsaveis.some(id => !ativos.has(id))))
      return res.status(409).json({ error: "A lista de usuários ativos mudou. Reabra a aba." });
    const existentes = new Set(
      queryAll<{ id: string }>("SELECT id FROM clientes WHERE deletedAt IS NULL AND id IN (SELECT value FROM json_each(?))",
        [JSON.stringify(atribuicoes.map(a => a.clienteId))]).map(c => c.id),
    );
    if (atribuicoes.some(a => !existentes.has(a.clienteId)))
      return res.status(404).json({ error: "Algum cliente não existe mais. Atualize a lista." });
    runInTransaction(() => {
      for (const a of atribuicoes) gravar("destinatarios/" + a.clienteId, [...new Set(a.responsaveis)]);
      auditar("automacao_responsaveis_lote", { clientes: atribuicoes });
    });
    res.json({ aplicados: atribuicoes.length, ...situacaoResponsaveis() });
  });
  // Preenche só os clientes com saldo e sem responsável, usando o vendedor da venda mais recente.
  router.post("/responsaveis/sugerir", (_req, res) => {
    const { semResponsavel } = situacaoResponsaveis();
    const aplicar = semResponsavel.filter(c => c.sugerido);
    runInTransaction(() => {
      for (const c of aplicar) gravar("destinatarios/" + c.clienteId, [c.sugerido!.id]);
      auditar("automacao_responsaveis_sugeridos", { clientes: aplicar.map(c => ({ clienteId: c.clienteId, usuarioId: c.sugerido!.id })) });
    });
    res.json({ aplicados: aplicar.length, ...situacaoResponsaveis() });
  });
  router.delete("/telegram/vinculo/:id", (req, res) => {
    const atual = queryOne<{ telegram: string }>("SELECT telegram FROM automacao_destinos WHERE id=?", [req.params.id]);
    if (!atual?.telegram) return res.status(404).json({ error: "Este contato não está vinculado ao Telegram." });
    runInTransaction(() => {
      execute("UPDATE automacao_destinos SET telegram='' WHERE id=?", [req.params.id]);
      execute("DELETE FROM automacao_config WHERE chave=?", ["telegramConvite/" + req.params.id]);
      auditar("automacao_telegram_desvinculo", { usuarioId: req.params.id });
    });
    res.json(painel());
  });
  router.post("/telegram/vincular", async (_req, res) => {
    let mensagens;
    try {
      mensagens = await lerMensagensBot(config<number>("telegramOffset", 0));
    } catch (e) {
      return res.status(502).json({ error: e instanceof FalhaCanal ? e.message : "Falha ao ler o bot." });
    }
    const convites = new Map(
      queryAll<{ chave: string; dados: string }>("SELECT chave,dados FROM automacao_config WHERE chave LIKE 'telegramConvite/%'")
        .map(c => [JSON.parse(c.dados) as string, c.chave.slice("telegramConvite/".length)]),
    );
    const pessoas = new Map(usuariosAtivos().map(p => [p.id, p]));
    const vinculados: { id: string; nome: string; chatId: string }[] = [];
    const semConvite = new Set<string>();
    for (const m of mensagens) {
      const codigo = /^\/start\s+([A-Za-z0-9_-]{8,64})\s*$/.exec(m.texto)?.[1];
      const pessoa = codigo ? pessoas.get(convites.get(codigo) ?? "") : undefined;
      if (!m.privado || !pessoa) {
        if (m.privado && m.texto.startsWith("/start")) semConvite.add(m.nome || "Contato sem nome");
        continue;
      }
      vinculados.push({ id: pessoa.id, nome: pessoa.nome, chatId: m.chatId });
    }
    const ultimo = Math.max(-1, ...mensagens.map(m => m.updateId));
    runInTransaction(() => {
      if (ultimo >= 0) gravar("telegramOffset", ultimo + 1);
      const elegiveis = config<string[] | null>("contatosElegiveis", null);
      for (const v of vinculados) {
        // Um chat pertence a uma só pessoa; o convite usado deixa de valer.
        execute("UPDATE automacao_destinos SET telegram='' WHERE telegram=? AND id<>?", [v.chatId, v.id]);
        execute(
          `INSERT INTO automacao_destinos(id,waha,telegram) VALUES(?, '', ?)
          ON CONFLICT(id) DO UPDATE SET telegram=excluded.telegram`,
          [v.id, v.chatId],
        );
        execute("DELETE FROM automacao_config WHERE chave=?", ["telegramConvite/" + v.id]);
        if (elegiveis && !elegiveis.includes(v.id)) elegiveis.push(v.id);
      }
      if (elegiveis) gravar("contatosElegiveis", elegiveis);
    });
    for (const v of vinculados) {
      auditar("automacao_telegram_vinculo", { usuarioId: v.id });
      await enviarTextoTelegram(v.chatId, `Pronto, ${v.nome}: este chat vai receber os avisos de cobrança do sistema.`).catch(() => undefined);
    }
    res.json({ vinculados: vinculados.map(v => v.nome), semConvite: [...semConvite], painel: painel() });
  });
  router.post("/testar", async (req, res) => {
    const dados = z
      .object({
        canal: z.enum(["waha", "telegram"]),
        id: z.string(),
        formato: z.enum(["pdf", "imagem", "resumo"]).default("pdf"),
      })
      .safeParse(req.body);
    if (!dados.success) return res.status(400).json({ error: "Selecione canal e vendedor." });
    const { canal, id } = dados.data,
      destino = vendedores().find((v) => v.id === id)?.[canal];
    // O teste vai só para quem o gerente escolheu e chega marcado como teste, por isso vale também na demonstração.
    if (!destino)
      return res.status(400).json({
        error: canal === "telegram" ? "Este contato ainda não tem Telegram vinculado." : "Este contato não tem WhatsApp salvo.",
      });
    auditar("automacao_teste", { canal, usuarioId: id, formato: dados.data.formato });
    if (canal === "telegram" && !tokenTelegram())
      return res.status(400).json({ error: "Cadastre o token do bot do Telegram antes de testar." });
    try {
      if (dados.data.formato === "resumo") {
        // Conteúdo real de hoje, sem registrar envio: não conta para intervalo nem para o limite diário.
        const { dia } = relogio();
        const avisos = lotesPrevistos(dia, central()).find(l => l.pessoa.id === id)?.avisos ?? [];
        const corpo = avisos.length ? mensagemVendedor(vendedores().find(v => v.id === id)!.nome, dia, avisos) : "Nenhum aviso hoje para este contato.";
        await enviarResumo(canal, destino, "TESTE · nada foi registrado como enviado.\n\n" + corpo, avisos.length);
        return res.json({ ok: true, clientes: avisos.length });
      }
      const arquivo =
        dados.data.formato === "imagem"
          ? { nome: "marca.png", tipo: "image/png", dados: await readFile("src/img/logo.png") }
          : await relatorioPdf("Teste da central", ["Relatório de exemplo, sem dados de clientes."]);
      await enviarArquivo(canal, destino, "Teste de envio da central.", arquivo);
      res.json({ ok: true });
    } catch (e) {
      res.status(502).json({ error: e instanceof FalhaCanal ? e.message : "Falha ao preparar o teste." });
    }
  });
  // Contatos com WhatsApp salvo, usados pelo envio manual de imagens (ex.: seleção da planilha).
  router.get("/contatos-whatsapp", (_req, res) =>
    res.json({
      conectado: whatsapp.conectado(),
      contatos: vendedores().filter(v => v.waha).map(({ id, nome, waha }) => ({ id, nome, numero: waha })),
    }),
  );
  router.post("/enviar-imagem", async (req, res) => {
    const dados = z
      .object({
        id: z.string().min(1),
        legenda: z.string().max(1000).default(""),
        nome: z.string().regex(/^[\w.-]{1,120}\.png$/).default("planilha.png"),
        imagem: z.string().min(1).max(MAX_IMAGEM_BASE64),
      })
      .safeParse(req.body);
    if (!dados.success) return res.status(400).json({ error: "Selecione o contato e gere a imagem novamente." });
    const destino = vendedores().find(v => v.id === dados.data.id)?.waha;
    if (!destino) return res.status(400).json({ error: "Este contato não tem WhatsApp salvo na Automação." });
    if (isMockModeEnabled()) return res.status(400).json({ error: "Use a base normal para enviar pelo WhatsApp." });
    const conteudo = Buffer.from(dados.data.imagem, "base64");
    if (!conteudo.subarray(0, 8).equals(ASSINATURA_PNG)) return res.status(400).json({ error: "A imagem enviada não é um PNG válido." });
    try {
      await enviarArquivo("waha", destino, dados.data.legenda.trim(), { nome: dados.data.nome, tipo: "image/png", dados: conteudo });
      res.json({ ok: true });
    } catch (e) {
      const incerta = e instanceof FalhaCanal && e.incerta;
      res.status(incerta ? 504 : 502).json({
        error: e instanceof FalhaCanal
          ? incerta ? e.message + " Confira no celular antes de reenviar." : e.message
          : "Falha ao enviar a imagem.",
      });
    }
  });
  router.post("/envios/:id/revisar", (req, res) => {
    if (trabalhando || !["recebido", "repetir"].includes(req.body?.acao))
      return res.status(409).json({ error: "Aguarde o fim do envio e selecione uma ação." });
    // A ação vale para a mensagem inteira (todos os clientes do mesmo lote).
    const condicao = `WHERE estado IN ('em envio','conferir','falhou') AND (id=?
      OR (lote<>'' AND lote=(SELECT lote FROM automacao_envios WHERE id=?)))`;
    const parametros = [req.params.id, req.params.id];
    if (req.body.acao === "recebido")
      execute("UPDATE automacao_envios SET estado='enviado', detalhe='Confirmado pelo gerente' " + condicao, parametros);
    else execute("DELETE FROM automacao_envios " + condicao, parametros);
    res.json(painel());
  });
  return router;
}
