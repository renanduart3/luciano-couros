import React, { useEffect, useMemo, useState } from "react";
import { Save, Search, X } from "lucide-react";
import { handleResponse } from "../lib/api";
import { formatCurrency as moeda } from "../lib/utils";
import { Etiqueta, Selecao, botaoPrimario, botaoSecundario, campoBase, rotulo } from "./automacaoUi";
import type { Destinatario, SituacaoResponsaveis } from "../lib/regrasAutomacao";

const iguais = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));

/**
 * Define os responsáveis de vários clientes de uma vez: marque os clientes, escolha a pessoa e aplique.
 * Nada é gravado até clicar em Salvar.
 */
export function ResponsaveisEmLote({ info, pessoas, aoSalvar, aoFechar }: {
  info: SituacaoResponsaveis;
  pessoas: Destinatario[];
  aoSalvar: (r: SituacaoResponsaveis & { aplicados: number }) => void;
  aoFechar: () => void;
}) {
  const [filtro, setFiltro] = useState<"sem" | "todos">(info.semResponsavel.length ? "sem" : "todos");
  const [busca, setBusca] = useState("");
  const [rascunho, setRascunho] = useState<Record<string, string[]>>({});
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [pessoa, setPessoa] = useState(pessoas[0]?.id ?? "");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const original = useMemo(() => Object.fromEntries(info.clientes.map((c) => [c.clienteId, c.responsaveis])), [info]);
  useEffect(() => { setRascunho(original); setMarcados(new Set()); }, [original]);

  const nome = (id: string) => pessoas.find((p) => p.id === id)?.nome ?? "Usuário";
  const termo = busca.trim().toLocaleLowerCase("pt-BR");
  const visiveis = info.clientes.filter((c) =>
    (filtro === "todos" || !(original[c.clienteId] ?? []).length) && (!termo || c.cliente.toLocaleLowerCase("pt-BR").includes(termo)));
  const alterados = info.clientes.filter((c) => !iguais(rascunho[c.clienteId] ?? [], original[c.clienteId] ?? []));
  const todosMarcados = visiveis.length > 0 && visiveis.every((c) => marcados.has(c.clienteId));
  const alvo = visiveis.filter((c) => marcados.has(c.clienteId));

  const mudar = (ids: string[], fn: (atual: string[], clienteId: string) => string[]) =>
    setRascunho((r) => ({ ...r, ...Object.fromEntries(ids.map((id) => [id, [...new Set(fn(r[id] ?? [], id))]])) }));
  const alternar = (id: string) => setMarcados((m) => {
    const novo = new Set(m);
    if (novo.has(id)) novo.delete(id); else novo.add(id);
    return novo;
  });
  const ids = alvo.map((c) => c.clienteId);
  const sugestoes = alvo.filter((c) => c.sugerido);

  async function salvar() {
    setSalvando(true);
    setErro("");
    try {
      const r = await fetch("/api/automacao/responsaveis", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ atribuicoes: alterados.map((c) => ({ clienteId: c.clienteId, responsaveis: rascunho[c.clienteId] ?? [] })) }),
      }).then((x) => handleResponse<SituacaoResponsaveis & { aplicados: number }>(x));
      aoSalvar(r);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao salvar.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-extrabold text-slate-900">Responsáveis dos clientes</p>
        <div role="radiogroup" aria-label="Quais clientes mostrar" className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5">
          {([["sem", `Sem responsável (${info.semResponsavel.length})`], ["todos", `Todos com saldo (${info.comSaldo})`]] as const).map(([v, t]) => (
            <button key={v} type="button" role="radio" aria-checked={filtro === v} onClick={() => { setFiltro(v); setMarcados(new Set()); }}
              className={`rounded-lg px-3 py-1 text-xs font-bold ${filtro === v ? "bg-emerald-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>{t}</button>
          ))}
        </div>
        <label className="relative ml-auto">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input aria-label="Buscar cliente" placeholder="Buscar cliente" className={campoBase + " w-48 py-1.5 pl-8 text-xs"}
            value={busca} onChange={(e) => setBusca(e.target.value)} />
        </label>
        <button type="button" aria-label="Fechar" onClick={aoFechar} className="rounded-lg p-1.5 text-slate-400 hover:bg-white"><X size={16} /></button>
      </div>

      {/* Ações para os clientes marcados */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-white p-2 shadow-sm">
        <span className="text-xs font-bold text-slate-600">{alvo.length ? `${alvo.length} marcado${alvo.length > 1 ? "s" : ""}:` : "Marque os clientes e escolha:"}</span>
        <Selecao aria-label="Pessoa para aplicar" value={pessoa} onChange={(e) => setPessoa(e.target.value)} className="min-w-[12rem]">
          {pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.telegram ? "" : " (sem Telegram)"}</option>)}
        </Selecao>
        <button type="button" className={botaoSecundario} disabled={!alvo.length || !pessoa} title="Fica só esta pessoa nos marcados"
          onClick={() => mudar(ids, () => [pessoa])}>Definir como único</button>
        <button type="button" className={botaoSecundario} disabled={!alvo.length || !pessoa} title="Mantém quem já está e acrescenta esta pessoa"
          onClick={() => mudar(ids, (atual) => [...atual, pessoa])}>Adicionar</button>
        <button type="button" className={botaoSecundario} disabled={!alvo.length || !pessoa}
          onClick={() => mudar(ids, (atual) => atual.filter((x) => x !== pessoa))}>Tirar</button>
        <span className="mx-1 hidden h-6 w-px bg-slate-200 sm:block" />
        <button type="button" className={botaoSecundario} disabled={!sugestoes.length}
          title="Coloca o vendedor da última venda de cada cliente marcado"
          onClick={() => mudar(sugestoes.map((c) => c.clienteId), (_a, id) => [info.clientes.find((c) => c.clienteId === id)!.sugerido!.id])}>
          Vendedor da última venda
        </button>
      </div>

      <div className="max-h-80 overflow-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-[1] bg-slate-50 text-left">
            <tr>
              <th className="w-8 px-3 py-2">
                <input type="checkbox" aria-label="Marcar todos" className="h-4 w-4 accent-emerald-600" checked={todosMarcados}
                  onChange={() => setMarcados(todosMarcados ? new Set() : new Set(visiveis.map((c) => c.clienteId)))} />
              </th>
              {["Cliente", "Saldo", "Responsáveis"].map((t) => <th key={t} className={rotulo + " px-3 py-2"}>{t}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visiveis.length === 0 && (
              <tr><td colSpan={4} className="px-3 py-4 text-center text-slate-500">
                {filtro === "sem" ? "Todos os clientes com saldo têm responsável." : "Nenhum cliente encontrado."}
              </td></tr>
            )}
            {visiveis.map((c) => {
              const lista = rascunho[c.clienteId] ?? [];
              const mudou = !iguais(lista, original[c.clienteId] ?? []);
              return (
                <tr key={c.clienteId} className={marcados.has(c.clienteId) ? "bg-emerald-50/60" : ""}>
                  <td className="px-3 py-2">
                    <input type="checkbox" aria-label={"Marcar " + c.cliente} className="h-4 w-4 accent-emerald-600"
                      checked={marcados.has(c.clienteId)} onChange={() => alternar(c.clienteId)} />
                  </td>
                  <td className="px-3 py-2">
                    <span className="font-medium text-slate-900">{c.cliente}</span>
                    {mudou && <span className="ml-2"><Etiqueta cor="ambar">alterado</Etiqueta></span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">{moeda(c.saldo)}</td>
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap items-center gap-1.5">
                      {lista.map((id) => (
                        <span key={id} className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-white py-0.5 pl-2 pr-0.5 text-xs font-bold text-slate-800">
                          {nome(id)}
                          <button type="button" aria-label={`Tirar ${nome(id)} de ${c.cliente}`} onClick={() => mudar([c.clienteId], (a) => a.filter((x) => x !== id))}
                            className="rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-700"><X size={12} /></button>
                        </span>
                      ))}
                      <select aria-label={"Adicionar responsável a " + c.cliente} value=""
                        className="rounded-lg border border-dashed border-slate-300 bg-transparent px-1.5 py-0.5 text-xs text-slate-500 hover:border-emerald-400"
                        onChange={(e) => e.target.value && mudar([c.clienteId], (a) => [...a, e.target.value])}>
                        <option value="">+ adicionar</option>
                        {pessoas.filter((p) => !lista.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                      </select>
                      {!lista.length && c.sugerido && <span className="text-[11px] text-slate-400">sugestão: {c.sugerido.nome}</span>}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {erro && <p role="alert" className="mr-auto text-sm font-bold text-red-700">{erro}</p>}
        {alterados.length > 0 && <Etiqueta cor="ambar">{alterados.length} {alterados.length === 1 ? "cliente alterado" : "clientes alterados"}</Etiqueta>}
        <button type="button" className={botaoSecundario} disabled={!alterados.length || salvando} onClick={() => setRascunho(original)}>Desfazer</button>
        <button type="button" className={botaoPrimario} disabled={!alterados.length || salvando} onClick={() => void salvar()}>
          <Save size={14} /> Salvar responsáveis
        </button>
      </div>
    </div>
  );
}
