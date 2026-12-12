import { z } from "zod";

export const regrasSchema = z
  .object({
    periodicidade: z.number().int().min(1).max(365),
    // Dias da semana do contato (0 = domingo … 6 = sábado). Com algum dia marcado, a periodicidade não vale:
    // o cliente entra só nesses dias.
    diasSemana: z.array(z.number().int().min(0).max(6)).max(7),
    // 1 envia todos os vales em aberto do cliente, com a data de emissão e os dias de atraso; 0 não envia.
    vales: z.number().int().min(0).max(1),
    // 1 envia as parcelas vencidas; 0 não envia.
    vencidas: z.number().int().min(0).max(1),
    atraso: z.number().int().min(0).max(3650),
    minimo: z.number().min(0).max(999999999),
    // 0 desliga cada aviso abaixo.
    aVencer: z.number().int().min(0).max(60),
    titulos: z.number().int().min(0).max(60),
    // 1 envia as ordens de cobrança em aberto; 0 não envia.
    ordens: z.number().int().min(0).max(1),
    limite: z.number().min(0).max(999999999),
    observacao: z.string().trim().max(500),
  })
  .strict();
export type Regras = z.infer<typeof regrasSchema>;
export const regrasIniciais: Regras = {
  periodicidade: 7, diasSemana: [], vales: 0, vencidas: 1, atraso: 0, minimo: 0, aVencer: 0, titulos: 0, ordens: 0, limite: 0, observacao: "",
};
export const NOMES_DIAS_SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;
/** Dia da semana de uma data AAAA-MM-DD (0 = domingo). */
export const diaDaSemana = (dia: string) => new Date(Date.parse(dia)).getUTCDay();
/** Dias entre dois avisos do mesmo cliente: com dias da semana marcados, pode sair em cada um deles. */
export const intervaloEnvio = (regras: Pick<Regras, "periodicidade" | "diasSemana">) =>
  regras.diasSemana?.length ? 1 : regras.periodicidade;
export const descreverDiasSemana = (dias: readonly number[]) =>
  [...dias].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => NOMES_DIAS_SEMANA[d]).join(", ");
export const camposRegras = {
  periodicidade: "Repetir o aviso do mesmo cliente a cada (dias)",
  diasSemana: "Dias da semana do contato",
  vales: "Vales em aberto",
  vencidas: "Parcelas vencidas",
  atraso: "Cobrar com atraso acima de (dias)",
  minimo: "Saldo vencido mínimo por cliente (R$)",
  aVencer: "Lembrar parcelas a vencer (dias)",
  titulos: "Cheques e duplicatas a compensar (dias)",
  ordens: "Ordens de cobrança em aberto",
  limite: "Avisar saldo devedor acima de (R$)",
  observacao: "Orientação ao vendedor (opcional)",
} satisfies Record<keyof Regras, string>;
export const ajudaRegras: Partial<Record<keyof Regras, string>> = {
  periodicidade: "Dias corridos entre dois avisos do mesmo cliente para o mesmo vendedor. 1 = todo dia, 7 = uma vez por semana.",
  ordens: "Lista as ordens de cobrança do cliente com o saldo e a próxima parcela.",
  diasSemana: "Marque os dias em que o vendedor deve falar com o cliente (ex.: terça e quinta). Com algum dia marcado, o \"repetir a cada\" deixa de valer.",
  vales: "Lista cada vale em aberto com a data de emissão, o saldo e há quantos dias está vencido, e soma o total em aberto e o vencido.",
  atraso: "Parcelas vencidas há mais dias que este número entram no aviso. 0 inclui qualquer atraso.",
  minimo: "A soma das parcelas vencidas do cliente precisa chegar a este valor.",
  aVencer: "Lembra as parcelas que vencem de hoje até N dias. 0 não avisa.",
  titulos: "Lista cheques e duplicatas aguardando compensação com vencimento até N dias, incluindo os já vencidos. 0 não avisa.",
  limite: "Avisa quando o saldo devedor do cliente (o mesmo da ficha) passa deste valor.",
};

export const canais = ["waha", "telegram"] as const;
export type Canal = (typeof canais)[number];
export const destinatarioSchema = z
  .object({
    id: z.string().min(1),
    waha: z.string().regex(/^(?:[1-9]\d{7,14})?$/),
    telegram: z.string().regex(/^(?:[1-9]\d{0,15})?$/),
  })
  .strict();
export type Destinatario = z.infer<typeof destinatarioSchema> & { nome: string; perfil: string };
export const centralSchema = z
  .object({
    ativo: z.boolean(),
    canal: z.enum(canais),
    // Quando o canal principal está fora do ar, envia pelo outro canal cadastrado.
    reserva: z.boolean(),
    horario: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    regras: regrasSchema,
  })
  .strict();
export type Central = z.infer<typeof centralSchema>;
export const centralInicial: Central = {
  ativo: false,
  canal: "waha",
  reserva: true,
  horario: "09:00",
  regras: regrasIniciais,
};
export interface PainelAutomacao {
  central: Central;
  excecoes?: Partial<Regras>;
  vendedores?: Destinatario[];
  usuariosDisponiveis?: Destinatario[];
  destinatarios?: string[] | null;
  demonstracao?: boolean;
  /** Uma linha por mensagem enviada: as 10 mais recentes e as que aguardam conferência. */
  historico?: MensagemEnviada[];
}
export interface MensagemEnviada {
  id: number;
  dia: string;
  vendedor: string;
  canal: Canal;
  estado: string;
  detalhe: string;
  clientes: { cliente: string; resumo: string }[];
}
export interface TelegramSituacao {
  configurado: boolean;
  origem: "tela" | "servidor" | null;
  bot?: string;
  erro?: string;
}
export interface SituacaoResponsaveis {
  comSaldo: number;
  semResponsavel: { clienteId: string; cliente: string; saldo: number; sugerido?: { id: string; nome: string } }[];
  /** Todos os clientes com saldo, com os responsáveis atuais (só usuários ativos). */
  clientes: { clienteId: string; cliente: string; saldo: number; responsaveis: string[]; sugerido?: { id: string; nome: string } }[];
}
export interface ResumoPrevia {
  vendedorId: string;
  vendedor: string;
  situacao: string;
  clientes: { cliente: string; total: string; motivos: string[]; situacao: string }[];
  mensagem: string;
}

/** Situação de um próximo envio no painel. */
export type SituacaoEnvio =
  | "enviado" // já saiu hoje
  | "conferir" // saiu sem confirmação: segura o cliente hoje até alguém conferir
  | "falhou"
  | "saindo" // passou do horário: sai no próximo ciclo (até 1 minuto)
  | "agendado"
  | "aguardando canal" // passou do horário, mas o Telegram não responde (internet ou bot)
  | "sem destino" // responsável sem Telegram vinculado
  | "desligado"; // envio automático desligado
export interface ProximoEnvio {
  clienteId: string;
  cliente: string;
  pessoaId: string;
  pessoa: string;
  /** Dia previsto (AAAA-MM-DD). */
  dia: string;
  situacao: SituacaoEnvio;
  motivos: string[];
  periodicidade: number;
  /** Dias da semana do contato (0 = domingo); vazio usa a periodicidade. */
  diasSemana?: number[];
  /** A periodicidade foi escolhida só para este cliente. */
  periodicidadePropria: boolean;
  ultimoEnvio?: string;
  /** Deveria ter saído antes (computador desligado, sem internet): sai assim que possível. */
  atrasadoDesde?: string;
  /** Para quem já recebeu hoje: o envio seguinte previsto. */
  seguinte?: string;
  /** Todos os dias com envio previsto no horizonte (o primeiro é `dia`), com os saldos de hoje. */
  diasPrevistos?: string[];
}
export interface AgendaAutomacao {
  hoje: string;
  hora: string;
  horario: string;
  ativo: boolean;
  ligadoDesde: string;
  ultimaVerificacao: string;
  canalFora: string;
  horizonte: number;
  itens: ProximoEnvio[];
}
