import { TabelaValesOrdem } from "./TabelaValesOrdem";
import React from "react";
import { demonstrativoOrdem, totaisValesOrdem } from "../lib/demonstrativoOrdem";
import { createPortal } from "react-dom";
import { Printer, WalletCards, X } from "lucide-react";
import { OrdemCobranca } from "../types";
import { formatCurrency, formatDate, whatsappUrl } from "../lib/utils";

interface Props {
  ordem: OrdemCobranca;
  onOpenOrdem: () => void;
  onClose: () => void;
}

export function OrdemCobrancaDemonstrativoModal({ ordem, onClose, onOpenOrdem }: Props) {
  const linkWhatsApp = whatsappUrl(ordem.clienteTelefone);

  return createPortal(
    <div id="print-cobranca-vales" className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/75 px-[8vw] py-[4vh] backdrop-blur-sm print:p-0">
      <div role="dialog" aria-modal="true" aria-labelledby="titulo-demonstrativo-ordem" className="flex max-h-[92vh] w-full max-w-[1100px] flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <header className="print:hidden flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div>
            <h2 id="titulo-demonstrativo-ordem" className="font-black uppercase text-slate-950">Demonstrativo atualizado para cobrança</h2>
            <p className="text-xs font-bold text-slate-500">Ordem #{ordem.numeroSequencial} · posição atual dos pagamentos</p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {linkWhatsApp && <a href={linkWhatsApp} aria-label="Abrir WhatsApp" title="Abrir WhatsApp" target="_blank" rel="noreferrer noopener" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-xs font-black uppercase text-white"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M20.5 11.7a8.5 8.5 0 0 1-12.6 7.5L3 20.5l1.3-4.8A8.5 8.5 0 1 1 20.5 11.7Z"/><path d="M8.3 7.2c-.7.2-1 1.2-.8 2.2.5 2.6 3.5 5.5 6.1 6.1 1 .2 2-.1 2.2-.8l.4-1.1-2.5-1.2-.9 1c-1.4-.6-2.5-1.7-3.1-3.1l1-.9-1.2-2.5Z" strokeLinejoin="round"/></svg></a>}
            <button type="button" aria-label="Imprimir / salvar PDF" title="Imprimir / salvar PDF" onClick={() => window.print()} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-slate-900 px-4 text-xs font-black uppercase text-white"><Printer size={16}/></button>
            <button type="button" onClick={onOpenOrdem} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-4 text-xs font-black uppercase text-white"><WalletCards size={16}/> Abrir ordem</button>
            <button type="button" onClick={onClose} aria-label="Fechar demonstrativo" className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-xs font-black uppercase text-slate-800 hover:bg-slate-100"><X size={16}/> Fechar</button>
          </div>
        </header>

        <div className="overflow-y-auto bg-slate-200 p-2 sm:p-4 print:overflow-visible print:bg-white print:p-0">
          <DemonstrativoOrdemConteudo ordem={ordem}/>
        </div>
      </div>
    </div>,
    document.body
  );
}

export function DemonstrativoOrdemConteudo({ ordem }: { ordem: OrdemCobranca }) {
  const resumo = demonstrativoOrdem(ordem);
  const totais = totaisValesOrdem(ordem);
  return (
          <section className="order-statement mx-auto max-w-[900px] overflow-hidden rounded-lg border-2 border-slate-900 bg-white text-slate-950 print:max-w-none">
            <header className="flex items-start justify-between gap-4 border-b-2 border-slate-900 bg-white px-4 py-3 text-slate-950">
              <div>
                <div className="flex items-center gap-2"><WalletCards size={20}/><strong className="text-base font-bold uppercase">Ordem de cobrança #{ordem.numeroSequencial}</strong></div>
                <p className="mt-1 text-xs text-slate-600">DEMONSTRATIVO ATUALIZADO · POSIÇÃO DE PAGAMENTOS</p>
              </div>
              <div className="text-right text-xs"><span className="block text-slate-600">DATA DA ORDEM</span>{formatDate(ordem.dataEmissao)}<span className="mt-1 block text-[9px] text-slate-600">ATUALIZADO EM {formatDate(ordem.updatedAt)}</span></div>
            </header>

            <div className="border-b-2 border-slate-900 bg-white px-4 py-1.5">
              <span className="text-[10px] uppercase text-slate-600">Cliente</span>
              <h3 className="text-base leading-tight font-semibold uppercase text-slate-950">{ordem.clienteNome}</h3>
              <div className="flex flex-wrap gap-x-5 gap-y-0 text-xs text-slate-700">
                <span>CPF/CNPJ: {ordem.clienteDocumento || "NÃO INFORMADO"}</span>
                {ordem.clienteTelefone && <span>TELEFONE: {ordem.clienteTelefone}</span>}
              </div>
            </div>

            <TabelaValesOrdem ordem={ordem} somenteTotal/>

            <div className="border-t-2 border-slate-900 p-3">
              <h3 className="mb-2 text-xs font-semibold">Pagamentos registrados</h3>
              <div className="overflow-x-auto"><table className="w-full min-w-[550px] table-fixed text-xs print:min-w-0">
                <thead className="bg-white"><tr><th className="w-32 whitespace-nowrap px-1.5 py-2 text-left text-[10px]">Data / vencimento</th><th className="p-2 text-left">Forma / documento</th><th className="w-28 p-2 text-left">Situação</th><th className="w-28 p-2 text-right">Valor</th></tr></thead>
                <tbody>{resumo.linhas.map(l => <tr key={l.id} className="border-t border-slate-200">
                  <td className="whitespace-nowrap px-1.5 py-2 text-[10px]">{formatDate(l.data)}</td>
                  <td className="p-2 break-words">{l.forma}{l.referencia && ` · #${l.referencia}`}{l.titular && ` - ${l.titular}`}{l.documentoTitular && <span className="block text-[10px] text-slate-600">CPF/CNPJ: {l.documentoTitular}</span>}</td>
                  <td className={`p-2 ${l.status === 'compensado' ? 'text-emerald-800' : 'text-amber-900'}`}>{l.status === 'compensado' ? 'Pago' : l.status === 'recusado' ? 'Recusado' : 'Aguardando'}</td>
                  <td className="p-2 text-right font-mono whitespace-nowrap">{formatCurrency(l.valor)}</td>
                </tr>)}</tbody>
                <tfoot className="border-t-2 border-slate-900 bg-white font-semibold">
                  <tr><td colSpan={3} className="p-2">TOTAL</td><td className="p-2 text-right font-mono">{formatCurrency(resumo.pago)}</td></tr>
                </tfoot>
              </table></div>
              {resumo.linhas.some(l => l.titulo) && <p className="mt-1 text-[9px] text-slate-500">CE cheque emitente · CT cheque terceiro · DE duplicata emitente · DT duplicata terceiro</p>}
              {!ordem.pagamentos?.length && <p className="text-xs text-slate-500">Nenhum pagamento registrado.</p>}
            </div>

            {ordem.observacao && <div className="border-t border-slate-300 bg-white px-4 py-3 text-xs"><strong className="block text-[10px] font-semibold uppercase text-slate-600">Observação da negociação</strong><span className="text-slate-800">{ordem.observacao}</span></div>}

            <footer className="border-t-2 border-slate-900 bg-white px-4 py-3">
              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                {([['TOTAL', totais.total], ['PAGO', totais.pago], ['DEVEDOR', totais.devedor], ['BÔNUS', totais.bonus]] as const).map(([rotulo, valor]) =>
                  <div key={rotulo} className="border-l border-slate-300 pl-2"><span className="block text-[10px] uppercase text-slate-600">{rotulo}</span><strong className="font-mono text-base text-slate-950">{formatCurrency(valor)}</strong></div>)}
              </div>
              {resumo.aguardando > 0.005 && <p className="mt-2 text-xs text-slate-700">Aguardando compensação: {formatCurrency(resumo.aguardando)} (incluído em Pago)</p>}
            </footer>
          </section>
  );
}
