import React, { useState } from "react";
import type { Compra, Fornecedor } from "../types";
import { api } from "../lib/api";
import { formatCurrency, formatDate, parseBrazilianNumber, todayLocalIso } from "../lib/utils";
import { useEhGerente } from "../auth/AuthContext";
import { useConfirmacao } from "./ConfirmacaoDialog";

/** Formas aceitas para pagar uma compra ao fornecedor. */
export const FORMAS_PAGAMENTO_COMPRA = [
  { value: "pix", label: "PIX" },
  { value: "dinheiro", label: "Dinheiro" },
  { value: "boleto", label: "Boleto" },
  { value: "transferencia", label: "Transferência" },
  { value: "cartao", label: "Cartão" },
  { value: "cheque", label: "Cheque" },
] as const;
export const rotuloFormaCompra = (forma: string) =>
  forma === "entrada" ? "Entrada" : FORMAS_PAGAMENTO_COMPRA.find((f) => f.value === forma)?.label ?? forma;

type Rascunho = { id: string; data: string; formaPagamento: string; valor: number; observacao: string };
const novaChave = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
const moedaCampo = (valor: number) => valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const centavos = (valor: number) => Math.round(valor * 100);

/**
 * Gestão de pagamentos das compras: a mesma tela da gestão de recebimentos dos vales,
 * no sentido contrário. Monta a lista de pagamentos (uma ou várias formas) e abate
 * as compras selecionadas da mais antiga para a mais nova.
 */
export function PagamentoComprasModal({ fornecedor, compras, onClose, onSaved }: {
  fornecedor: Pick<Fornecedor, "id" | "nome"> & { documento?: string | null };
  compras: Compra[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const gerente = useEhGerente();
  const confirmacao = useConfirmacao();
  // A mais antiga recebe o pagamento primeiro.
  const ordenadas = [...compras].sort((a, b) =>
    String(a.vencimento || a.data).localeCompare(String(b.vencimento || b.data)) || a.numeroSequencial - b.numeroSequencial);
  const totalDivida = centavos(ordenadas.reduce((soma, compra) => soma + Number(compra.saldoRestante), 0)) / 100;
  const [data, setData] = useState(todayLocalIso());
  const [formaPagamento, setFormaPagamento] = useState("pix");
  const [valor, setValor] = useState(moedaCampo(totalDivida));
  const [observacao, setObservacao] = useState("");
  const [lista, setLista] = useState<Rascunho[]>([]);
  const [editando, setEditando] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");

  const totalLista = lista.reduce((soma, item) => soma + centavos(item.valor), 0) / 100;
  const restante = Math.max(0, centavos(totalDivida) - centavos(totalLista)) / 100;
  const valorInformado = parseBrazilianNumber(valor);
  const ocupado = salvando || confirmando;

  const limparEntrada = (restanteDepois: number) => {
    setEditando(null);
    setFormaPagamento("pix");
    setValor(moedaCampo(restanteDepois));
    setObservacao("");
  };
  const adicionar = () => {
    if (ocupado) return;
    if (!Number.isFinite(valorInformado) || valorInformado <= 0) return setErro("Informe um valor maior que zero.");
    const outros = lista.filter((item) => item.id !== editando);
    const somaOutros = outros.reduce((soma, item) => soma + centavos(item.valor), 0);
    if (somaOutros + centavos(valorInformado) > centavos(totalDivida)) return setErro("Os pagamentos não podem passar do saldo das compras.");
    const item: Rascunho = { id: editando || novaChave(), data, formaPagamento, valor: centavos(valorInformado) / 100, observacao: observacao.trim() };
    setLista(editando ? lista.map((registro) => (registro.id === editando ? item : registro)) : [...lista, item]);
    setErro("");
    limparEntrada(Math.max(0, centavos(totalDivida) - somaOutros - centavos(valorInformado)) / 100);
  };
  const registrar = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (salvando || !lista.length) return;
    if (editando) return setErro("Conclua a edição antes de salvar.");
    if (event) { setErro(""); setConfirmando(true); return; }
    setSalvando(true);
    try {
      await api.pagarComprasLote({
        fornecedorId: fornecedor.id,
        compraIds: ordenadas.map((compra) => compra.id),
        pagamentos: lista.map((item) => ({ data: item.data, valor: item.valor, formaPagamento: item.formaPagamento, observacao: item.observacao || undefined })),
      });
      setConfirmando(false);
      await onSaved();
      onClose();
    } catch (e: any) {
      setErro(e.message || "Não foi possível salvar os pagamentos.");
    } finally {
      setSalvando(false);
    }
  };
  const excluirRegistrado = async (compra: Compra, pagamentoId: string, valorPagamento: number) => {
    if (!await confirmacao.confirmar({
      titulo: "Excluir pagamento",
      mensagem: `Excluir o pagamento de ${formatCurrency(valorPagamento)} da compra #${compra.numeroSequencial}? O valor volta para o saldo a pagar.`,
      textoConfirmar: "Excluir pagamento",
    })) return;
    setSalvando(true);
    try {
      await api.excluirPagamentoCompra(compra.id, pagamentoId);
      await onSaved();
      onClose();
    } catch (e: any) {
      setErro(e.message || "Não foi possível excluir o pagamento.");
    } finally {
      setSalvando(false);
    }
  };

  const registrados = ordenadas.flatMap((compra) => (compra.pagamentos || []).map((pagamento) => ({ compra, pagamento })))
    .sort((a, b) => b.pagamento.data.localeCompare(a.pagamento.data));
  const titulo = ordenadas.length === 1 ? `Compra #${ordenadas[0].numeroSequencial}` : `${ordenadas.length} compras`;

  return <>
    {confirmacao.dialogo}
    {confirmando && <div className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-950/70 p-4">
      <section role="alertdialog" aria-modal="true" aria-labelledby="confirmar-pagamento-compra" className="receber-confirmacao">
        <h2 id="confirmar-pagamento-compra">ATENÇÃO</h2>
        <div>
          <p>Tem certeza que deseja registrar o pagamento de <strong>{formatCurrency(totalLista)}</strong> ao fornecedor:</p>
          <p><strong>{fornecedor.nome}</strong></p>
          <div className="receber-certificacao"><strong>CERTIFICAÇÃO DOS VALORES</strong>
            <p>Saldo das compras: <b>{formatCurrency(totalDivida)}</b><br />Total pago agora: <b>{formatCurrency(totalLista)}</b><br />Restará a pagar: <b>{formatCurrency(restante)}</b></p>
          </div>
          {erro && <p role="alert" className="text-red-700">{erro}</p>}
        </div>
        <footer>
          <button type="button" autoFocus disabled={salvando} onClick={() => void registrar()}>{salvando ? "Salvando…" : "Sim"}</button>
          <button type="button" disabled={salvando} onClick={() => setConfirmando(false)}>Não</button>
        </footer>
      </section>
    </div>}
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/70 p-3">
      <form noValidate inert={confirmando} onSubmit={registrar} role="dialog" aria-modal="true" aria-labelledby="pagamento-compras-titulo" className="receber-painel">
        <header>
          <h2 id="pagamento-compras-titulo">Gestão de pagamentos · {titulo}</h2>
          <div>
            <button type="submit" disabled={ocupado || !lista.length || Boolean(editando)} className="receber-salvar">{salvando ? "Salvando…" : "Salvar pagamentos"}</button>
            <button type="button" disabled={salvando} onClick={onClose}>Fechar</button>
          </div>
        </header>
        <fieldset disabled={salvando}>
          <div className="receber-identificacao">
            <label>Fornecedor<input readOnly value={fornecedor.nome} /></label>
            <label>CPF/CNPJ<input readOnly value={fornecedor.documento || ""} /></label>
            <label>A pagar<input readOnly value={formatCurrency(totalDivida)} /></label>
            <label>Data<input type="date" value={data} onChange={(e) => setData(e.target.value)} /></label>
          </div>
          <div className="receber-entrada">
            <aside className="receber-documentos">
              <strong>Compras a pagar</strong>
              <ul>{ordenadas.map((compra) => <li key={compra.id}>#{compra.numeroSequencial} · {formatDate(compra.data)} · {formatCurrency(Number(compra.saldoRestante))}</li>)}</ul>
              <span>Soma das compras <b>{formatCurrency(totalDivida)}</b></span>
            </aside>
            <div className="receber-forma">
              <label>Forma de pagamento
                <select value={formaPagamento} onChange={(e) => { setFormaPagamento(e.target.value); setErro(""); }}>
                  {FORMAS_PAGAMENTO_COMPRA.map((forma) => <option key={forma.value} value={forma.value}>{forma.label}</option>)}
                </select>
              </label>
              <label>Valor do pagamento<input aria-label="Valor do pagamento" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} /></label>
            </div>
            <div className="receber-especificos">
              <label>Observação (opcional)<input aria-label="Observação do pagamento" maxLength={300} value={observacao} onChange={(e) => setObservacao(e.target.value)} placeholder="Ex.: comprovante, nº do cheque" /></label>
            </div>
          </div>
          <div className="receber-lancamentos">
            <nav>
              <div className="flex gap-2">
                <button type="button" onClick={adicionar} className={`receber-adicionar rounded-lg ${editando ? "bg-emerald-700" : "bg-blue-700"} px-3 py-2 text-xs font-bold text-white`}>{editando ? "Salvar" : "+ Adicionar pagamento"}</button>
                {editando && <button type="button" onClick={() => limparEntrada(restante)} className="rounded-lg bg-red-700 px-3 py-2 text-xs text-white">Cancelar</button>}
              </div>
            </nav>
            <div className="receber-lista">
              <div className="overflow-auto rounded-lg border bg-white">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 text-left"><tr><th className="p-2">Data</th><th>Forma</th><th>Observação</th><th>Valor</th><th>Ações</th></tr></thead>
                  <tbody>{lista.map((item) => <tr key={item.id} className="border-t">
                    <td className="p-2">{formatDate(item.data)}</td>
                    <td>{rotuloFormaCompra(item.formaPagamento)}</td>
                    <td>{item.observacao || "—"}</td>
                    <td className="font-mono">{formatCurrency(item.valor)}</td>
                    <td className="space-x-3">
                      <button type="button" onClick={() => { setEditando(item.id); setData(item.data); setFormaPagamento(item.formaPagamento); setValor(moedaCampo(item.valor)); setObservacao(item.observacao); }} className="text-blue-700">Editar</button>
                      <button type="button" disabled={Boolean(editando)} onClick={() => setLista(lista.filter((registro) => registro.id !== item.id))} className="text-red-700">Remover</button>
                    </td>
                  </tr>)}</tbody>
                </table>
                {!lista.length && <p className="p-3 text-xs text-slate-500">Adicione os pagamentos antes de salvar.</p>}
              </div>
            </div>
            <aside className="receber-totais">
              <label>Total pago agora<output>{formatCurrency(totalLista)}</output></label>
              <label>Restará a pagar<output>{formatCurrency(restante)}</output></label>
            </aside>
          </div>
          {registrados.length > 0 && <section className="mt-3">
            <h3 className="mb-1 font-bold">Pagamentos registrados{gerente ? " · correções" : ""}</h3>
            {lista.length > 0 && <p>Salve ou remova os novos lançamentos antes de corrigir pagamentos anteriores.</p>}
            <div className="overflow-auto"><table className="payments-table w-full min-w-[640px] text-xs">
              <thead><tr>{["Data", "Compra", "Forma de pagamento", "Observação", "Valor", ...(gerente ? ["Ações"] : [])].map((t) => <th key={t} className="p-2 text-left">{t}</th>)}</tr></thead>
              <tbody>{registrados.map(({ compra, pagamento }) => <tr key={pagamento.id} className="border-t">
                <td className="p-2">{formatDate(pagamento.data)}</td>
                <td className="p-2">#{compra.numeroSequencial}</td>
                <td className="p-2">{rotuloFormaCompra(pagamento.formaPagamento)}</td>
                <td className="p-2">{pagamento.observacao || "—"}</td>
                <td className="p-2 font-mono">{formatCurrency(Number(pagamento.valor))}</td>
                {gerente && <td className="p-2"><button type="button" disabled={lista.length > 0 || salvando} onClick={() => void excluirRegistrado(compra, pagamento.id, Number(pagamento.valor))} className="text-red-700">Excluir</button></td>}
              </tr>)}</tbody>
            </table></div>
          </section>}
          {erro && !confirmando && <p role="alert" className="mt-2 text-red-700">{erro}</p>}
        </fieldset>
      </form>
    </div>
  </>;
}
