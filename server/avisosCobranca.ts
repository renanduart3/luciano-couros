// Seleção dos avisos de cobrança. Funções puras: recebem as linhas já lidas
// do banco e as regras de cada cliente; não consultam o banco nem enviam nada.
import { diaDaSemana, type Regras } from "../src/lib/regrasAutomacao.js";

export interface ParcelaAberta {
  clienteId: string;
  cliente: string;
  vale: number;
  parcela: number;
  vencimento: string;
  saldo: number;
}
export interface TituloAberto {
  clienteId: string;
  cliente: string;
  tipo: string;
  numero: string;
  vencimento: string;
  valor: number;
}
/** Vale com saldo em aberto: emissão e o vencimento mais antigo ainda pendente. */
export interface ValeAberto {
  clienteId: string;
  cliente: string;
  vale: number;
  emissao: string;
  saldo: number;
  vencimento: string | null;
}
/** Números oficiais do cliente, calculados como na ficha (saldo dos vales pendentes e bônus). */
export interface ContaCliente {
  devedor: number;
  bonus: number;
}
/** Ordem de cobrança com vales em aberto; o saldo é o dos vales, como na ficha. */
export interface OrdemAberta {
  clienteId: string;
  cliente: string;
  numero: number;
  saldo: number;
  /** Próxima parcela pendente da ordem, se houver. */
  vencimento: string | null;
}
export interface AvisoCliente {
  clienteId: string;
  cliente: string;
  regras: Regras;
  vencidas: ParcelaAberta[];
  aVencer: ParcelaAberta[];
  titulos: TituloAberto[];
  centavosVencidos: number;
  centavosAberto: number;
  acimaDoLimite: boolean;
  /** Saldo devedor igual ao "Pendente" da ficha do cliente. */
  centavosDevedor: number;
  centavosBonus: number;
  ordens: { numero: number; centavos: number; vencimento: string | null }[];
  /** As ordens fazem parte do que foi escolhido para enviar. */
  enviarOrdens: boolean;
  /** Parcelas + ordens não somam o saldo devedor: o vendedor é avisado para conferir. */
  divergente: boolean;
  /** Vales em aberto do cliente, do mais antigo para o mais novo. */
  vales: ValeAberto[];
  /** Os vales em aberto fazem parte do que foi escolhido para enviar. */
  enviarVales: boolean;
}

export const diasEntre = (inicio: string, fim: string) => Math.round((Date.parse(fim) - Date.parse(inicio)) / 86400000);
const centavos = (valor: number) => Math.round(valor * 100);

/**
 * Monta, por cliente, o que deve ser avisado no dia. Cada cliente usa o padrão
 * geral sobrescrito pelas suas regras individuais.
 * O administrador escolhe o que enviar; só entra o que estiver marcado:
 * - vencidas (1/0): atraso maior que `atraso` dias, somando ao menos `minimo`;
 * - aVencer: vencimento de hoje até `aVencer` dias (0 desliga);
 * - titulos: cheques/duplicatas aguardando compensação até `titulos` dias, inclusive já vencidos (0 desliga);
 * - ordens (1/0): ordens de cobrança em aberto;
 * - limite: saldo devedor (o mesmo da ficha) acima de `limite` (0 desliga);
 * - vales (1/0): todos os vales em aberto, com emissão e dias de atraso.
 * Com `diasSemana` preenchido, o cliente só entra nos dias da semana marcados.
 */
export function selecionarAvisos(
  parcelas: ParcelaAberta[],
  titulos: TituloAberto[],
  dia: string,
  padrao: Regras,
  individuais: (clienteId: string) => Partial<Regras>,
  contas: (clienteId: string) => ContaCliente | undefined = () => undefined,
  ordens: OrdemAberta[] = [],
  vales: ValeAberto[] = [],
): AvisoCliente[] {
  const avisos = new Map<string, AvisoCliente>();
  const aviso = (clienteId: string, cliente: string) => {
    let atual = avisos.get(clienteId);
    if (!atual) {
      atual = {
        clienteId, cliente, regras: { ...padrao, ...individuais(clienteId) },
        vencidas: [], aVencer: [], titulos: [], centavosVencidos: 0, centavosAberto: 0, acimaDoLimite: false,
        centavosDevedor: 0, centavosBonus: 0, ordens: [], enviarOrdens: false, divergente: false,
        vales: [], enviarVales: false,
      };
      avisos.set(clienteId, atual);
    }
    return atual;
  };
  for (const p of parcelas) {
    if (!(p.saldo > 0.005)) continue;
    const a = aviso(p.clienteId, p.cliente);
    a.centavosAberto += centavos(p.saldo);
    const atraso = diasEntre(p.vencimento, dia);
    if (atraso > 0) {
      if (a.regras.vencidas && atraso > a.regras.atraso) {
        a.vencidas.push(p);
        a.centavosVencidos += centavos(p.saldo);
      }
    } else if (atraso <= 0 && a.regras.aVencer > 0 && -atraso <= a.regras.aVencer) a.aVencer.push(p);
  }
  for (const o of ordens) {
    if (!(o.saldo > 0.005)) continue;
    aviso(o.clienteId, o.cliente).ordens.push({ numero: o.numero, centavos: centavos(o.saldo), vencimento: o.vencimento });
  }
  for (const v of vales) {
    if (!(v.saldo > 0.005)) continue;
    aviso(v.clienteId, v.cliente).vales.push(v);
  }
  for (const t of titulos) {
    const a = aviso(t.clienteId, t.cliente);
    if (a.regras.titulos > 0 && diasEntre(dia, t.vencimento) <= a.regras.titulos) a.titulos.push(t);
  }
  const resultado: AvisoCliente[] = [];
  const semana = diaDaSemana(dia);
  for (const a of avisos.values()) {
    // Contato em dias fixos da semana: fora deles o cliente não entra.
    if (a.regras.diasSemana?.length && !a.regras.diasSemana.includes(semana)) continue;
    if (a.centavosVencidos < centavos(a.regras.minimo)) {
      a.vencidas = [];
      a.centavosVencidos = 0;
    }
    const conta = contas(a.clienteId);
    const centavosOrdens = a.ordens.reduce((s, o) => s + o.centavos, 0);
    a.centavosDevedor = conta ? centavos(conta.devedor) : a.centavosAberto + centavosOrdens;
    a.centavosBonus = conta ? Math.max(0, centavos(conta.bonus)) : 0;
    a.divergente = !!conta && Math.abs(a.centavosAberto + centavosOrdens - a.centavosDevedor) > 1;
    a.acimaDoLimite = a.regras.limite > 0 && a.centavosDevedor > centavos(a.regras.limite);
    a.enviarOrdens = !!a.regras.ordens && a.ordens.length > 0;
    a.vales.sort((x, y) => x.emissao.localeCompare(y.emissao) || x.vale - y.vale);
    a.enviarVales = !!a.regras.vales && a.vales.length > 0;
    if (a.vencidas.length || a.aVencer.length || a.titulos.length || a.enviarOrdens || a.acimaDoLimite || a.enviarVales) resultado.push(a);
  }
  return resultado.sort((x, y) => x.cliente.localeCompare(y.cliente, "pt-BR"));
}

const moeda = (valorCentavos: number) =>
  (valorCentavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const data = (iso: string) => iso.split("-").reverse().join("/");

/** Dias de atraso do vale no dia (0 se não venceu ou não tem vencimento). */
export const atrasoVale = (v: ValeAberto, dia: string) => (v.vencimento ? Math.max(0, diasEntre(v.vencimento, dia)) : 0);

export function motivosAviso(a: AvisoCliente) {
  const motivos: string[] = [];
  if (a.enviarVales) motivos.push(a.vales.length + (a.vales.length > 1 ? " vales" : " vale") + " em aberto");
  if (a.vencidas.length) motivos.push("Vencido " + moeda(a.centavosVencidos));
  if (a.aVencer.length) motivos.push(a.aVencer.length + " a vencer");
  if (a.titulos.length) motivos.push(a.titulos.length + (a.titulos.length > 1 ? " títulos" : " título") + " a compensar");
  if (a.enviarOrdens) motivos.push(a.ordens.length + (a.ordens.length > 1 ? " ordens" : " ordem") + " de cobrança");
  if (a.acimaDoLimite) motivos.push("Saldo acima do limite");
  return motivos;
}

export function linhasAviso(a: AvisoCliente, dia: string) {
  const linhas: string[] = [];
  if (a.enviarVales) {
    let centavosAbertos = 0;
    let centavosVencidosVales = 0;
    for (const v of a.vales) {
      const atraso = atrasoVale(v, dia);
      centavosAbertos += centavos(v.saldo);
      if (atraso > 0) centavosVencidosVales += centavos(v.saldo);
      const situacao = atraso > 0 ? `vencido há ${atraso} ${atraso === 1 ? "dia" : "dias"}`
        : v.vencimento ? (v.vencimento === dia ? "vence hoje" : `vence ${data(v.vencimento)}`)
        : "sem vencimento";
      linhas.push(`• Vale #${v.vale} · emitido em ${data(v.emissao)} · ${moeda(centavos(v.saldo))} · ${situacao}`);
    }
    linhas.push(`Total em aberto: ${moeda(centavosAbertos)}` + (centavosVencidosVales ? ` · vencido: ${moeda(centavosVencidosVales)}` : ""));
  }
  for (const p of a.vencidas)
    linhas.push(`• Vencida: vale #${p.vale} parc. ${p.parcela} · ${data(p.vencimento)} (${diasEntre(p.vencimento, dia)} dias) · ${moeda(centavos(p.saldo))}`);
  for (const p of a.aVencer) {
    const faltam = diasEntre(dia, p.vencimento);
    linhas.push(`• A vencer: vale #${p.vale} parc. ${p.parcela} · ${data(p.vencimento)} (${faltam === 0 ? "hoje" : faltam === 1 ? "amanhã" : "em " + faltam + " dias"}) · ${moeda(centavos(p.saldo))}`);
  }
  for (const t of a.titulos) {
    const faltam = diasEntre(dia, t.vencimento);
    const quando = faltam < 0 ? "venceu há " + -faltam + " dias" : faltam === 0 ? "vence hoje" : "vence em " + faltam + " dias";
    linhas.push(`• A compensar: ${t.tipo} ${t.numero} · ${data(t.vencimento)} (${quando}) · ${moeda(centavos(t.valor))}`);
  }
  for (const o of a.ordens) {
    // Com os vales listados, os vales das ordens já aparecem acima.
    if (!a.enviarOrdens && a.enviarVales) continue;
    if (!a.enviarOrdens) {
      // Só informa, para o saldo devedor fechar com a ficha.
      linhas.push(`• Em ordem de cobrança #${o.numero}: ${moeda(o.centavos)}`);
      continue;
    }
    let proxima = "";
    if (o.vencimento) {
      const d = diasEntre(o.vencimento, dia);
      proxima = ` · próxima parcela ${data(o.vencimento)} (${d > 0 ? "vencida há " + d + " dias" : d === 0 ? "vence hoje" : "em " + -d + " dias"})`;
    }
    linhas.push(`• Ordem de cobrança #${o.numero}: saldo ${moeda(o.centavos)}${proxima}`);
  }
  if (a.vencidas.length) linhas.push(`Total vencido: ${moeda(a.centavosVencidos)}`);
  linhas.push(`Saldo devedor: ${moeda(a.centavosDevedor)}` +
    (a.acimaDoLimite ? ` (acima do limite de ${moeda(centavos(a.regras.limite))})` : ""));
  if (a.centavosBonus > 0)
    linhas.push(`Bônus disponível: ${moeda(a.centavosBonus)} · a pagar após o bônus: ${moeda(Math.max(0, a.centavosDevedor - a.centavosBonus))}`);
  if (a.divergente) linhas.push("⚠ Os valores deste cliente precisam de conferência no sistema antes de cobrar.");
  if (a.regras.observacao) linhas.push("Obs.: " + a.regras.observacao);
  return linhas;
}

/** Uma mensagem por vendedor, com um bloco por cliente. */
export function mensagemVendedor(vendedor: string, dia: string, avisos: AvisoCliente[]) {
  const cabecalho = `Avisos de cobrança · ${data(dia)}\n${vendedor} · ${avisos.length} ${avisos.length === 1 ? "cliente" : "clientes"}`;
  return [cabecalho, ...avisos.map((a) => [a.cliente.toUpperCase(), ...linhasAviso(a, dia)].join("\n"))].join("\n\n");
}
