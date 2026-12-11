import { queryAll, queryOne } from "./db.js";
import { anexarFinanceiroVales } from "./posicaoFinanceira.js";

/**
 * Relatório de vales de um cliente com a carteira de cheques e boletos.
 *
 * Um título entregue já abate o saldo do vale no momento do registro. Este
 * relatório separa o que está em aberto sem cobertura do que só parece pago
 * porque ainda depende de um cheque ou boleto ser compensado.
 */

const cents = (v: unknown) => Math.round(Number(v || 0) * 100);
const reais = (c: number) => Math.round(c) / 100;

export type SituacaoTitulo = "a_vencer" | "vencido" | "compensado" | "recusado";

function situacaoTitulo(status: string, vencimento: string, hoje: string): SituacaoTitulo {
  if (status === "compensado") return "compensado";
  if (status === "recusado") return "recusado";
  return vencimento < hoje ? "vencido" : "a_vencer";
}

/** Reparte o valor do título entre os vales pagos pelo mesmo recebimento, sem perder centavos. */
function repartir(valorCents: number, alocacoes: Array<{ vendaId: string; valor: number }>) {
  const total = alocacoes.reduce((s, a) => s + cents(a.valor), 0);
  let acumulado = 0, anterior = 0;
  return alocacoes.map(a => {
    acumulado += cents(a.valor);
    const atual = total ? Math.round(valorCents * acumulado / total) : 0;
    const parte = atual - anterior;
    anterior = atual;
    return { vendaId: a.vendaId, valorCents: parte };
  });
}

export function relatorioValesCliente(clienteId: string, inicio: string | undefined, fim: string | undefined, hoje: string) {
  const cliente = queryOne<any>("SELECT id, nome, documento, telefone FROM clientes WHERE id = ?", [clienteId]);
  if (!cliente) return null;

  const vales = anexarFinanceiroVales(queryAll<any>(
    `SELECT * FROM vendas
     WHERE clienteId = ? AND deletedAt IS NULL AND status <> 'cancelada' AND vencimento IS NOT NULL
     ORDER BY data ASC, numeroSequencial ASC`, [clienteId]));
  const valePorId = new Map(vales.map(v => [v.id, v]));

  // Títulos atuais (vários por recebimento) e cheques do modelo antigo (um por vale).
  const titulosNovos = queryAll<any>(
    `SELECT rt.id, rt.recebimentoId, rt.tipo, rt.vencimento, rt.dataCompensacao, rt.nomeTitular,
            rt.documentoTitular, COALESCE(rt.banco, '') AS banco, rt.numeroDocumento, rt.valor,
            rt.status, rt.motivoStatus, rt.observacao, rc.data AS dataRecebimento
     FROM recebimento_titulos rt
     JOIN recebimentos_cliente rc ON rc.id = rt.recebimentoId
     WHERE rt.clienteId = ? AND rt.deletedAt IS NULL AND rc.deletedAt IS NULL
       AND rc.status IN ('ativo', 'recusado')`, [clienteId]);
  const alocacoes = queryAll<any>(
    `SELECT a.recebimentoId, a.vendaId, a.valor, v.numeroSequencial
     FROM recebimento_alocacoes a JOIN recebimentos_cliente rc ON rc.id = a.recebimentoId
     JOIN vendas v ON v.id = a.vendaId
     WHERE rc.clienteId = ? AND a.deletedAt IS NULL ORDER BY a.vendaId`, [clienteId]);
  const numeroVenda = new Map<string, number>(alocacoes.map(a => [a.vendaId, Number(a.numeroSequencial)]));
  const alocPorRecebimento = new Map<string, any[]>();
  for (const a of alocacoes) alocPorRecebimento.set(a.recebimentoId, [...(alocPorRecebimento.get(a.recebimentoId) || []), a]);
  const ordensPorRecebimento = new Map<string, Array<{ ordemId: string; numeroSequencial: number }>>();
  for (const o of queryAll<any>(
    `SELECT DISTINCT ocr.recebimentoId, ocr.ordemId, oc.numeroSequencial
     FROM ordem_cobranca_recebimentos ocr JOIN ordens_cobranca oc ON oc.id = ocr.ordemId
     WHERE oc.clienteId = ? AND ocr.deletedAt IS NULL ORDER BY oc.numeroSequencial`, [clienteId]))
    ordensPorRecebimento.set(o.recebimentoId, [...(ordensPorRecebimento.get(o.recebimentoId) || []), { ordemId: o.ordemId, numeroSequencial: Number(o.numeroSequencial) }]);

  const titulos = titulosNovos.map(t => ({
    id: t.id,
    origem: "recebimento" as const,
    tipo: String(t.tipo || ""),
    especie: String(t.tipo || "").startsWith("duplicata") ? "boleto" as const : "cheque" as const,
    deTerceiro: String(t.tipo || "").endsWith("terceiro"),
    titular: t.nomeTitular || "",
    documentoTitular: t.documentoTitular || "",
    banco: t.banco || "",
    numero: t.numeroDocumento || "",
    valor: Number(t.valor || 0),
    vencimento: t.vencimento,
    dataRecebimento: t.dataRecebimento,
    dataCompensacao: t.dataCompensacao || null,
    status: t.status,
    situacao: situacaoTitulo(t.status, t.vencimento, hoje),
    motivo: t.motivoStatus || t.observacao || "",
    vales: repartir(cents(t.valor), alocPorRecebimento.get(t.recebimentoId) || []),
    ordens: ordensPorRecebimento.get(t.recebimentoId) || []
  }));

  for (const i of queryAll<any>(
    `SELECT i.*, v.data AS dataVale FROM instrumentos_recebimento i JOIN vendas v ON v.id = i.vendaId
     WHERE i.clienteId = ? AND i.deletedAt IS NULL AND i.status <> 'cancelado'`, [clienteId])) {
    const status = i.status === "em_carteira" ? "aguardando" : i.status;
    titulos.push({
      id: i.id, origem: "recebimento", tipo: String(i.tipo || ""),
      especie: String(i.tipo || "").startsWith("duplicata") ? "boleto" : "cheque",
      deTerceiro: String(i.tipo || "").endsWith("terceiro") || Boolean(i.cpfTerceiro),
      titular: i.emitente || "", documentoTitular: i.cpfTerceiro || i.cpfTitular || "", banco: i.banco || "",
      numero: i.numeroDocumento || "", valor: Number(i.valor || 0), vencimento: i.vencimento,
      dataRecebimento: i.dataVale, dataCompensacao: null, status,
      situacao: situacaoTitulo(status, i.vencimento, hoje), motivo: i.observacao || "",
      vales: [{ vendaId: i.vendaId, valorCents: cents(i.valor) }], ordens: []
    });
  }

  // Composição de cada vale: quanto veio de títulos, por espécie e situação.
  const composicao = new Map<string, { cheque: number; boleto: number; aCompensar: number; recusado: number; titulos: any[] }>();
  for (const t of titulos) for (const parte of t.vales) {
    if (!valePorId.has(parte.vendaId)) continue;
    const c = composicao.get(parte.vendaId) || { cheque: 0, boleto: 0, aCompensar: 0, recusado: 0, titulos: [] };
    if (t.situacao === "recusado") c.recusado += parte.valorCents;
    else {
      c[t.especie] += parte.valorCents;
      if (t.status === "aguardando") c.aCompensar += parte.valorCents;
    }
    c.titulos.push({ id: t.id, especie: t.especie, deTerceiro: t.deTerceiro, numero: t.numero, titular: t.titular,
      vencimento: t.vencimento, situacao: t.situacao, valorNoVale: reais(parte.valorCents) });
    composicao.set(parte.vendaId, c);
  }

  const linhasVales = vales.map(v => {
    const f = v.financeiro;
    const c = composicao.get(v.id) || { cheque: 0, boleto: 0, aCompensar: 0, recusado: 0, titulos: [] };
    const emTitulos = c.cheque + c.boleto;
    const outros = Math.max(0, cents(f.presumido) - emTitulos);
    const aberto = cents(f.restantePresumido);
    const vencido = aberto > 0.5 && v.vencimento < hoje;
    const situacao = aberto <= 0.5
      ? (c.aCompensar > 0 ? "quitado_a_compensar" : "quitado")
      : vencido ? "vencido" : cents(f.presumido) > 0 ? "parcial" : "em_aberto";
    return {
      id: v.id, numeroSequencial: v.numeroSequencial, data: v.data, vencimento: v.vencimento,
      valor: f.negociado, recebidoOutros: reais(outros), emCheque: reais(c.cheque), emBoleto: reais(c.boleto),
      aCompensar: reais(c.aCompensar), recusado: reais(c.recusado), saldoAberto: reais(aberto), situacao,
      diasAtraso: vencido ? Math.floor((Date.parse(hoje + "T12:00:00Z") - Date.parse(v.vencimento + "T12:00:00Z")) / 86400000) : 0,
      titulos: c.titulos
    };
  });

  const noPeriodo = (data: string) => (!inicio || data >= inicio) && (!fim || data <= fim);
  const anteriores = linhasVales.filter(v => inicio && v.data < inicio);
  const doPeriodo = linhasVales.filter(v => noPeriodo(v.data));
  const soma = (lista: any[], campo: string) => reais(lista.reduce((s, x) => s + cents(x[campo]), 0));

  const titulosLista = titulos.map(t => ({
    ...t,
    diasParaVencer: Math.round((Date.parse(t.vencimento + "T12:00:00Z") - Date.parse(hoje + "T12:00:00Z")) / 86400000),
    vales: t.vales.map(p => ({ vendaId: p.vendaId, numeroSequencial: valePorId.get(p.vendaId)?.numeroSequencial ?? numeroVenda.get(p.vendaId) ?? null, valor: reais(p.valorCents) }))
  })).sort((a, b) => a.vencimento.localeCompare(b.vencimento) || a.numero.localeCompare(b.numero));

  const somaTitulos = (filtro: (t: typeof titulosLista[number]) => boolean) => soma(titulosLista.filter(filtro), "valor");
  const aVencer = (t: any) => t.situacao === "a_vencer";

  const resumo = {
    valeAnterior: soma(anteriores, "saldoAberto"),
    valesPeriodo: doPeriodo.filter(v => v.saldoAberto > 0.005).map(v => ({ id: v.id, numeroSequencial: v.numeroSequencial, data: v.data, valor: v.valor, saldoAberto: v.saldoAberto })),
    totalVales: reais(cents(soma(anteriores, "saldoAberto")) + cents(soma(doPeriodo, "saldoAberto"))),
    emitidoNoPeriodo: soma(doPeriodo, "valor"),
    aVencerCheques: somaTitulos(t => aVencer(t) && t.especie === "cheque"),
    aVencerBoletos: somaTitulos(t => aVencer(t) && t.especie === "boleto"),
    aVencerTerceiros: somaTitulos(t => aVencer(t) && t.deTerceiro),
    totalAVencer: somaTitulos(aVencer),
    vencidosSemCompensar: somaTitulos(t => t.situacao === "vencido"),
    recusados: somaTitulos(t => t.situacao === "recusado"),
    compensadosPeriodo: somaTitulos(t => t.situacao === "compensado" && Boolean(t.dataCompensacao) && noPeriodo(t.dataCompensacao!)),
    saldoSemCobertura: soma(linhasVales, "saldoAberto"),
    saldoVencido: soma(linhasVales.filter(v => v.situacao === "vencido"), "saldoAberto"),
    cobertoATitulos: somaTitulos(t => t.status === "aguardando")
  };

  // Na aba de vales entram os do período e qualquer vale anterior que ainda
  // dependa de algo: saldo em aberto, título a compensar ou título recusado.
  const valesExibidos = linhasVales.filter(v => noPeriodo(v.data) || v.saldoAberto > 0.005 || v.aCompensar > 0.005 || v.recusado > 0.005)
    .sort((a, b) => b.data.localeCompare(a.data) || b.numeroSequencial - a.numeroSequencial);

  return { cliente, periodo: { inicio: inicio || null, fim: fim || null }, hoje, resumo, vales: valesExibidos, titulos: titulosLista };
}
