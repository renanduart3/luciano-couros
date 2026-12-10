import { Cliente, Venda } from "../types";
import { formatDate, todayLocalIso } from "./utils";

// Somente consulta: valores atuais dos vales, sem duplicar sua dívida pelas ordens.
// O bônus não baixa os vales sozinho: aparece como crédito que pode abater o saldo.
export function demonstrativoSaldoCliente(cliente: Cliente, vendas: Venda[], saldoBonus = 0) {
  const vales = vendas.filter(v => v.clienteId === cliente.id && !v.deletedAt &&
    v.status === "pendente" && Number(v.saldoRestante) > 0.005)
    .sort((a, b) => a.data.localeCompare(b.data) || a.numeroSequencial - b.numeroSequencial);
  const somar = (campo: "totalLiquido" | "valorPago" | "saldoRestante") =>
    vales.reduce((s, v) => s + Math.round(Number(v[campo] || 0) * 100), 0) / 100;
  const saldo = somar("saldoRestante");
  const bonus = Math.max(0, Math.round(Number(saldoBonus || 0) * 100)) / 100;
  const totais = { totalVale: somar("totalLiquido"), totalPago: somar("valorPago"), saldo };
  const credito = {
    bonus,
    aPagar: Math.max(0, Math.round((saldo - bonus) * 100)) / 100,
    bonusRestante: Math.max(0, Math.round((bonus - saldo) * 100)) / 100,
  };
  const linhas = vales.length > 15
    ? [{ id: "consolidado", descricao: `${vales.length} vales pendentes — consolidado`, ...totais }]
    : vales.map(v => ({ id: v.id, descricao: `Vale #${v.numeroSequencial} · ${formatDate(v.data)}`,
      totalVale: Number(v.totalLiquido), totalPago: Number(v.valorPago), saldo: Number(v.saldoRestante) }));
  return { cliente, data: todayLocalIso(), quantidadeVales: vales.length, linhas, totais, credito };
}
