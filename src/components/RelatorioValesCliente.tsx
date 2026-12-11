import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Eye, FileText, Landmark, Printer, ReceiptText } from "lucide-react";
import { api } from "../lib/api";
import { formatCurrency, formatDate } from "../lib/utils";
import type { RelatorioValesCliente as Relatorio, SituacaoTituloRelatorio, SituacaoValeRelatorio, TituloRelatorioVale } from "../types";

type SubAba = "vales" | "titulos";

const ROTULO_VALE: Record<SituacaoValeRelatorio, string> = {
  quitado: "Quitado",
  quitado_a_compensar: "Pago com títulos a compensar",
  parcial: "Parcial",
  em_aberto: "Em aberto",
  vencido: "Vencido",
};
const COR_VALE: Record<SituacaoValeRelatorio, string> = {
  quitado: "bg-emerald-100 text-emerald-800",
  quitado_a_compensar: "bg-amber-100 text-amber-800",
  parcial: "bg-blue-100 text-blue-800",
  em_aberto: "bg-slate-200 text-slate-800",
  vencido: "bg-red-100 text-red-800",
};
const ROTULO_TITULO: Record<SituacaoTituloRelatorio, string> = {
  a_vencer: "A vencer",
  vencido: "Vencido sem compensar",
  compensado: "Compensado",
  recusado: "Recusado",
};
const COR_TITULO: Record<SituacaoTituloRelatorio, string> = {
  a_vencer: "bg-yellow-100 text-yellow-900",
  vencido: "bg-orange-100 text-orange-900",
  compensado: "bg-emerald-100 text-emerald-800",
  recusado: "bg-red-100 text-red-800",
};

const especieTexto = (t: { especie: "cheque" | "boleto"; deTerceiro: boolean }) => `${t.especie === "boleto" ? "Boleto" : "Cheque"} ${t.deTerceiro ? "de terceiro" : "do emitente"}`;
const mesTexto = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString("pt-BR", { month: "long", year: "numeric" });

const Linha: React.FC<{ rotulo: React.ReactNode; valor: number; forte?: boolean; destaque?: string }> = ({ rotulo, valor, forte, destaque }) => {
  return <div className={`flex items-center justify-between gap-3 border-b border-slate-300 px-3 py-1.5 ${forte ? "font-black" : "font-semibold"}`}>
    <span className="min-w-0 truncate">{rotulo}</span><span className={`shrink-0 tabular-nums ${destaque || ""}`}>{formatCurrency(valor)}</span>
  </div>;
};

function Indicador({ titulo, valor, dica, cor }: { titulo: string; valor: number; dica: string; cor: string }) {
  return <div className="rounded-xl border border-slate-300 bg-white p-3 shadow-sm">
    <p className="text-[10px] font-black uppercase text-slate-500">{titulo}</p>
    <p className={`mt-1 text-lg font-black tabular-nums ${cor}`}>{formatCurrency(valor)}</p>
    <p className="mt-1 text-[11px] leading-snug text-slate-500">{dica}</p>
  </div>;
}

export function RelatorioValesCliente({ clienteId, dataInicio, dataFim, onAbrirVale }: {
  clienteId: string; dataInicio: string; dataFim: string; onAbrirVale: (id: string) => void;
}) {
  const [dados, setDados] = useState<Relatorio | null>(null);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState("");
  const [subAba, setSubAba] = useState<SubAba>("vales");
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [especie, setEspecie] = useState<"" | "cheque" | "boleto">("");
  const [origem, setOrigem] = useState<"" | "emitente" | "terceiro">("");
  const [situacao, setSituacao] = useState<"" | "pendentes" | SituacaoTituloRelatorio>("pendentes");
  const [agruparMes, setAgruparMes] = useState(true);

  useEffect(() => {
    let ativo = true;
    setLoading(true); setErro("");
    api.getRelatorioValesCliente({ clienteId, startDate: dataInicio, endDate: dataFim })
      .then(r => { if (ativo) setDados(r); })
      .catch(e => { if (ativo) setErro(e.message || "Não foi possível carregar o relatório de vales."); })
      .finally(() => { if (ativo) setLoading(false); });
    return () => { ativo = false; };
  }, [clienteId, dataInicio, dataFim]);

  const titulosFiltrados = useMemo(() => (dados?.titulos || []).filter(t =>
    (!especie || t.especie === especie)
    && (!origem || (origem === "terceiro") === t.deTerceiro)
    && (!situacao || (situacao === "pendentes" ? t.situacao === "a_vencer" || t.situacao === "vencido" : t.situacao === situacao))
  ), [dados, especie, origem, situacao]);

  const grupos = useMemo(() => {
    if (!agruparMes) return [{ chave: "todos", titulo: "", itens: titulosFiltrados }];
    const mapa = new Map<string, TituloRelatorioVale[]>();
    for (const t of titulosFiltrados) mapa.set(t.vencimento.slice(0, 7), [...(mapa.get(t.vencimento.slice(0, 7)) || []), t]);
    return [...mapa.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([chave, itens]) => ({ chave, titulo: mesTexto(chave + "-01"), itens }));
  }, [titulosFiltrados, agruparMes]);

  if (loading) return <div className="rounded-2xl border border-slate-300 bg-white p-12 text-center font-black text-slate-600">CARREGANDO VALES DO CLIENTE...</div>;
  if (erro) return <div className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 p-4 font-black text-red-900"><AlertTriangle size={18} />{erro}</div>;
  if (!dados) return null;
  const r = dados.resumo;
  const somaValor = (lista: TituloRelatorioVale[]) => lista.reduce((s, t) => s + Math.round(t.valor * 100), 0) / 100;
  const alternar = (id: string) => setAbertos(atual => { const novo = new Set(atual); novo.has(id) ? novo.delete(id) : novo.add(id); return novo; });

  return <div data-testid="relatorio-vales-cliente" className="space-y-4">
    {/* Posição no formato da planilha do cliente: vales à esquerda, títulos a vencer à direita. */}
    <div className="overflow-hidden rounded-2xl border border-slate-400 bg-white shadow-sm print:shadow-none">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-400 bg-slate-50 px-4 py-3">
        <div>
          <h2 className="text-lg font-black uppercase text-slate-950">Relatório de vales</h2>
          <p className="text-sm font-bold text-slate-700">{dados.cliente.nome}{dados.cliente.documento ? ` · ${dados.cliente.documento}` : ""}</p>
          <p className="text-xs font-bold text-slate-500">Del {formatDate(dados.hoje)}{dados.periodo.inicio ? ` · vales emitidos de ${formatDate(dados.periodo.inicio)} a ${formatDate(dados.periodo.fim || dados.hoje)}` : ""}</p>
        </div>
        <button type="button" onClick={() => window.print()} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-emerald-700 px-4 text-xs font-black text-white print:hidden"><Printer size={15} />Imprimir relatório</button>
      </div>
      <div className="grid md:grid-cols-2 md:divide-x md:divide-slate-400 print:grid-cols-2 print:divide-x">
        <div data-testid="posicao-vales">
          <Linha rotulo="Vale anterior" valor={r.valeAnterior} />
          {r.valesPeriodo.map(v => <Linha key={v.id} rotulo={<>Vale nº {v.numeroSequencial} <span className="text-xs text-slate-500">({formatDate(v.data)}{Math.abs(v.saldoAberto - v.valor) > 0.005 ? `, de ${formatCurrency(v.valor)}` : ""})</span></>} valor={v.saldoAberto} />)}
          {!r.valesPeriodo.length && <p className="border-b border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-500">Nenhum vale em aberto emitido no período.</p>}
          <Linha rotulo="Total vales" valor={r.totalVales} forte />
        </div>
        <div data-testid="posicao-titulos">
          <div className="border-b border-slate-300 bg-yellow-300 px-3 py-1.5 text-center font-black uppercase">A vencer</div>
          <Linha rotulo="Cheques" valor={r.aVencerCheques} />
          <Linha rotulo="Duplicatas / boletos" valor={r.aVencerBoletos} />
          <Linha rotulo={<span className="text-xs text-slate-500">dos quais de terceiros</span>} valor={r.aVencerTerceiros} destaque="text-xs text-slate-500" />
          <Linha rotulo="Total a vencer" valor={r.totalAVencer} forte />
        </div>
      </div>
    </div>

    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Indicador titulo="Em aberto sem cobertura" valor={r.saldoSemCobertura} cor="text-slate-950" dica={r.saldoVencido > 0.005 ? `${formatCurrency(r.saldoVencido)} já vencido.` : "Saldo de vales que nenhum pagamento cobre."} />
      <Indicador titulo="Coberto por títulos a compensar" valor={r.cobertoATitulos} cor="text-amber-700" dica="Vales que parecem pagos, mas dependem de cheque ou boleto compensar." />
      <Indicador titulo="Vencidos sem compensar" valor={r.vencidosSemCompensar} cor="text-orange-700" dica="Títulos com vencimento passado que ainda não foram confirmados." />
      <Indicador titulo="Recusados" valor={r.recusados} cor="text-red-700" dica={`Cheques ou boletos que voltaram. Compensados no período: ${formatCurrency(r.compensadosPeriodo)}.`} />
    </div>

    <div className="grid grid-cols-2 gap-1 rounded-xl border border-blue-200 bg-blue-50 p-1 print:hidden">
      <button type="button" data-testid="relatorio-vales-subaba-vales" onClick={() => setSubAba("vales")} className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-black uppercase ${subAba === "vales" ? "bg-blue-700 text-white" : "text-blue-900"}`}><ReceiptText size={15} />Vales ({dados.vales.length})</button>
      <button type="button" data-testid="relatorio-vales-subaba-titulos" onClick={() => setSubAba("titulos")} className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-black uppercase ${subAba === "titulos" ? "bg-blue-700 text-white" : "text-blue-900"}`}><Landmark size={15} />Cheques e boletos ({dados.titulos.length})</button>
    </div>

    <section className={`${subAba === "vales" ? "" : "hidden"} overflow-x-auto rounded-2xl border border-slate-300 bg-white print:block print:break-before-auto`}>
      <h3 className="hidden px-3 pt-3 text-sm font-black uppercase print:block">Vales</h3>
      <table className="w-full min-w-[960px] text-left text-xs">
        <thead className="bg-slate-100 text-[10px] font-black uppercase text-slate-600"><tr>
          <th className="p-2" /><th className="p-2">Vale</th><th className="p-2">Emissão / venc.</th><th className="p-2 text-right">Valor</th>
          <th className="p-2 text-right">Dinheiro / pix / cartão</th><th className="p-2 text-right">Em cheque</th><th className="p-2 text-right">Em boleto</th>
          <th className="p-2 text-right">A compensar</th><th className="p-2 text-right">Em aberto</th><th className="p-2">Situação</th><th className="p-2 print:hidden" />
        </tr></thead>
        <tbody>
          {dados.vales.map(v => <React.Fragment key={v.id}>
            <tr data-testid={`relatorio-vale-linha-${v.numeroSequencial}`} className="border-t border-slate-200 align-top">
              <td className="p-2">{v.titulos.length > 0 && <button type="button" aria-label={`Ver títulos do vale ${v.numeroSequencial}`} onClick={() => alternar(v.id)} className="rounded p-1 text-slate-600 hover:bg-slate-100 print:hidden">{abertos.has(v.id) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>}</td>
              <td className="p-2 font-black">Nº {v.numeroSequencial}</td>
              <td className="p-2">{formatDate(v.data)}<p className="text-slate-500">vence {formatDate(v.vencimento)}</p></td>
              <td className="p-2 text-right font-bold tabular-nums">{formatCurrency(v.valor)}</td>
              <td className="p-2 text-right tabular-nums">{formatCurrency(v.recebidoOutros)}</td>
              <td className="p-2 text-right tabular-nums">{formatCurrency(v.emCheque)}</td>
              <td className="p-2 text-right tabular-nums">{formatCurrency(v.emBoleto)}</td>
              <td className={`p-2 text-right tabular-nums ${v.aCompensar > 0.005 ? "font-black text-amber-700" : "text-slate-400"}`}>{formatCurrency(v.aCompensar)}</td>
              <td className={`p-2 text-right font-black tabular-nums ${v.saldoAberto > 0.005 ? "text-slate-950" : "text-slate-400"}`}>{formatCurrency(v.saldoAberto)}</td>
              <td className="p-2"><span className={`inline-block rounded px-2 py-1 text-[10px] font-black uppercase ${COR_VALE[v.situacao]}`}>{ROTULO_VALE[v.situacao]}</span>
                {v.diasAtraso > 0 && <p className="mt-1 text-[10px] font-bold text-red-700">{v.diasAtraso} dia(s) em atraso</p>}
                {v.recusado > 0.005 && <p className="mt-1 text-[10px] font-bold text-red-700">{formatCurrency(v.recusado)} em título recusado</p>}</td>
              <td className="p-2 print:hidden"><button type="button" aria-label={`Abrir vale ${v.numeroSequencial}`} onClick={() => onAbrirVale(v.id)} className="rounded-lg border border-slate-300 p-1.5 text-slate-700 hover:bg-slate-50"><Eye size={14} /></button></td>
            </tr>
            {(abertos.has(v.id) || false) && v.titulos.map(t => <tr key={t.id} className="bg-slate-50 text-[11px]">
              <td /><td colSpan={2} className="px-2 py-1 text-slate-600">↳ {especieTexto(t)} nº {t.numero}</td>
              <td colSpan={3} className="px-2 py-1 text-slate-600">{t.titular} · vence {formatDate(t.vencimento)}</td>
              <td colSpan={2} className="px-2 py-1 text-right font-bold tabular-nums">{formatCurrency(t.valorNoVale)}</td>
              <td colSpan={3} className="px-2 py-1"><span className={`rounded px-2 py-0.5 text-[10px] font-black uppercase ${COR_TITULO[t.situacao]}`}>{ROTULO_TITULO[t.situacao]}</span></td>
            </tr>)}
          </React.Fragment>)}
          {!dados.vales.length && <tr><td colSpan={11} className="p-6 text-center font-bold text-slate-500">Nenhum vale no período nem pendência anterior.</td></tr>}
        </tbody>
      </table>
    </section>

    <section className={`${subAba === "titulos" ? "" : "hidden"} space-y-3 print:block`}>
      <h3 className="hidden text-sm font-black uppercase print:block">Cheques e boletos</h3>
      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-300 bg-white p-3 print:hidden">
        <label className="text-xs font-black text-slate-700">TIPO<select data-testid="titulos-filtro-especie" value={especie} onChange={e => setEspecie(e.target.value as any)} className="mt-1 block min-h-10 rounded-lg border border-slate-400 bg-slate-100 px-3 font-bold"><option value="">CHEQUES E BOLETOS</option><option value="cheque">SÓ CHEQUES</option><option value="boleto">SÓ BOLETOS</option></select></label>
        <label className="text-xs font-black text-slate-700">EMITIDO POR<select data-testid="titulos-filtro-origem" value={origem} onChange={e => setOrigem(e.target.value as any)} className="mt-1 block min-h-10 rounded-lg border border-slate-400 bg-slate-100 px-3 font-bold"><option value="">EMITENTE E TERCEIROS</option><option value="emitente">PRÓPRIO CLIENTE</option><option value="terceiro">TERCEIROS</option></select></label>
        <label className="text-xs font-black text-slate-700">SITUAÇÃO<select data-testid="titulos-filtro-situacao" value={situacao} onChange={e => setSituacao(e.target.value as any)} className="mt-1 block min-h-10 rounded-lg border border-slate-400 bg-slate-100 px-3 font-bold"><option value="pendentes">AINDA NÃO COMPENSADOS</option><option value="a_vencer">A VENCER</option><option value="vencido">VENCIDOS SEM COMPENSAR</option><option value="compensado">COMPENSADOS</option><option value="recusado">RECUSADOS</option><option value="">TODOS</option></select></label>
        <label className="flex min-h-10 items-center gap-2 text-xs font-black text-slate-700"><input type="checkbox" checked={agruparMes} onChange={e => setAgruparMes(e.target.checked)} />AGRUPAR POR MÊS DE VENCIMENTO</label>
        <p className="ml-auto text-xs font-black text-slate-700">{titulosFiltrados.length} título(s) · {formatCurrency(somaValor(titulosFiltrados))}</p>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-slate-300 bg-white">
        <table className="w-full min-w-[980px] text-left text-xs">
          <thead className="bg-slate-100 text-[10px] font-black uppercase text-slate-600"><tr>
            <th className="p-2">Vencimento</th><th className="p-2">Tipo</th><th className="p-2">Nº / banco</th><th className="p-2">Titular</th>
            <th className="p-2 text-right">Valor</th><th className="p-2">Situação</th><th className="p-2">Pagou</th>
          </tr></thead>
          <tbody>
            {grupos.map(g => <React.Fragment key={g.chave}>
              {g.titulo && <tr className="border-t border-slate-300 bg-slate-50"><td colSpan={4} className="px-2 py-1.5 text-[11px] font-black uppercase text-slate-700">{g.titulo}</td><td className="px-2 py-1.5 text-right text-[11px] font-black tabular-nums">{formatCurrency(somaValor(g.itens))}</td><td colSpan={2} className="px-2 py-1.5 text-[10px] font-bold text-slate-500">{g.itens.length} título(s)</td></tr>}
              {g.itens.map(t => <tr key={t.id} data-testid={`relatorio-titulo-${t.numero}`} className="border-t border-slate-200 align-top">
                <td className="p-2 font-bold">{formatDate(t.vencimento)}{t.situacao === "a_vencer" && <p className="text-[10px] text-slate-500">{t.diasParaVencer === 0 ? "vence hoje" : `em ${t.diasParaVencer} dia(s)`}</p>}{t.situacao === "vencido" && <p className="text-[10px] font-bold text-orange-700">há {-t.diasParaVencer} dia(s)</p>}</td>
                <td className="p-2">{t.especie === "boleto" ? "Boleto" : "Cheque"}<p className={`text-[10px] font-black uppercase ${t.deTerceiro ? "text-purple-700" : "text-slate-500"}`}>{t.deTerceiro ? "de terceiro" : "do emitente"}</p></td>
                <td className="p-2 font-bold">{t.numero || "—"}{t.banco && <p className="text-[10px] font-normal text-slate-500">{t.banco}</p>}</td>
                <td className="p-2">{t.titular || "—"}{t.documentoTitular && <p className="text-[10px] text-slate-500">{t.documentoTitular}</p>}</td>
                <td className="p-2 text-right font-black tabular-nums">{formatCurrency(t.valor)}</td>
                <td className="p-2"><span className={`inline-block rounded px-2 py-1 text-[10px] font-black uppercase ${COR_TITULO[t.situacao]}`}>{ROTULO_TITULO[t.situacao]}</span>
                  {t.dataCompensacao && t.situacao === "compensado" && <p className="mt-1 text-[10px] text-emerald-700">em {formatDate(t.dataCompensacao)}</p>}
                  {t.motivo && t.situacao === "recusado" && <p className="mt-1 text-[10px] text-red-700">{t.motivo}</p>}
                  <p className="mt-1 text-[10px] text-slate-500">recebido em {formatDate(t.dataRecebimento)}</p></td>
                <td className="p-2">{t.vales.length ? t.vales.map(v => <p key={v.vendaId}>Vale nº {v.numeroSequencial ?? "?"} <span className="text-slate-500">({formatCurrency(v.valor)})</span></p>) : <span className="text-slate-400">—</span>}
                  {t.ordens.map(o => <p key={o.ordemId} className="inline-flex items-center gap-1 text-[10px] text-blue-700"><FileText size={11} />Ordem nº {o.numeroSequencial}</p>)}</td>
              </tr>)}
            </React.Fragment>)}
            {!titulosFiltrados.length && <tr><td colSpan={7} className="p-6 text-center font-bold text-slate-500">Nenhum cheque ou boleto com esses filtros.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  </div>;
}
