/**
 * Ordem das listas de itens (venda, orçamento e compra): primeiro o que o cliente
 * (ou a loja, na compra) leva com mais frequência, depois em ordem alfabética.
 */
export function compararPorFrequencia(
  a: { vezes?: number | null; nome?: string | null },
  b: { vezes?: number | null; nome?: string | null },
) {
  return Number(b.vezes || 0) - Number(a.vezes || 0)
    || String(a.nome || "").localeCompare(String(b.nome || ""), "pt-BR", { sensitivity: "base" });
}

export function ordenarPorFrequencia<T>(lista: T[], vezes: (item: T) => number | null | undefined, nome: (item: T) => string | null | undefined) {
  return lista
    .map((item) => ({ item, chave: { vezes: vezes(item), nome: nome(item) } }))
    .sort((a, b) => compararPorFrequencia(a.chave, b.chave))
    .map(({ item }) => item);
}
