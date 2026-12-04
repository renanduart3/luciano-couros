/** Texto para comparar: sem acento, minúsculo e com espaços simples. */
export const normalizarTextoBusca = (valor: unknown) => String(valor ?? "")
  .normalize("NFD").replace(/[̀-ͯ]/g, "")
  .toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();

const somenteDigitos = (valor: unknown) => String(valor ?? "").replace(/\D/g, "");

/** Nome, telefone ou CPF/CNPJ; ignora acento, maiúsculas e a pontuação do documento. */
export function clienteCorrespondeBusca(cliente: { nome?: string | null; telefone?: string | null; documento?: string | null }, busca: string) {
  const termo = normalizarTextoBusca(busca);
  if (!termo) return true;
  if (normalizarTextoBusca(cliente.nome).includes(termo)) return true;
  const digitos = somenteDigitos(busca);
  if (digitos.length >= 3 && digitos.length === termo.replace(/[\s().\-/]/g, "").length) {
    return somenteDigitos(cliente.telefone).includes(digitos) || somenteDigitos(cliente.documento).includes(digitos);
  }
  return normalizarTextoBusca(cliente.telefone).includes(termo) || normalizarTextoBusca(cliente.documento).includes(termo);
}

/** Ordem alfabética como o usuário espera: "bruno" junto de "BRUNO", "Ângela" junto de "Angela". */
export const compararNomes = (a: string, b: string) => a.localeCompare(b, "pt-BR", { sensitivity: "base" });
