import React, { useEffect, useRef, useState } from "react";
import { BellRing, Check, ChevronDown, Copy, History, ListChecks, Loader2, MessageCircle, Play, QrCode, Save, Send, UserPlus, Users, X } from "lucide-react";
import { handleResponse } from "../lib/api";
import { ConexaoTelegram, chamarTelegram } from "./ConexaoTelegram";
import { InfoTip } from "./InfoTip";
import { Cartao, Etiqueta, Interruptor, Selecao, botaoPrimario, botaoSecundario, campo, campoBase, rotulo } from "./automacaoUi";
import { formatCurrency as moeda } from "../lib/utils";
import {
  ajudaRegras, camposRegras, type Canal, type Destinatario, type PainelAutomacao, type Regras,
  type ResumoPrevia, type SituacaoResponsaveis, type TelegramSituacao,
} from "../lib/regrasAutomacao";

const nomes: Record<Canal, string> = { waha: "WhatsApp", telegram: "Telegram" };
const icones: Record<Canal, React.ReactNode> = {
  waha: <MessageCircle size={15} />,
  telegram: <Send size={15} />,
};
const chamar = <T,>(rota: string, method = "GET", dados?: unknown) =>
  fetch("/api/automacao" + rota, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dados),
  }).then((r) => handleResponse<T>(r));
const perfil = (p: Destinatario) => (p.perfil === "administrador" ? "Administrador" : "Vendedor");
const corEstado = (estado: string) =>
  estado === "enviado" ? "verde" : estado === "falhou" ? "vermelho" : "ambar";

/** Lista suspensa com marcação múltipla; os escolhidos aparecem como etiquetas removíveis. */
function SelecaoMultipla({ pessoas, selecionados, aoMudar }: {
  pessoas: Destinatario[]; selecionados: string[]; aoMudar: (ids: string[]) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fechar = (e: MouseEvent) => { if (!caixa.current?.contains(e.target as Node)) setAberto(false); };
    document.addEventListener("mousedown", fechar);
    return () => document.removeEventListener("mousedown", fechar);
  }, [aberto]);
  const escolhidos = selecionados.map((id) => pessoas.find((p) => p.id === id)).filter(Boolean) as Destinatario[];
  const alternar = (id: string) =>
    aoMudar(selecionados.includes(id) ? selecionados.filter((s) => s !== id) : [...selecionados, id]);
  const semTelegram = (p: Destinatario) => !p.telegram;
  return (
    <div ref={caixa} className="relative">
      <div className="flex min-h-[46px] flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-1.5 pl-2">
        {escolhidos.length === 0 && <span className="px-1 text-sm text-slate-400">Nenhum responsável selecionado</span>}
        {escolhidos.map((p) => (
          <span key={p.id} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white py-1 pl-2.5 pr-1 text-xs font-bold text-slate-800 shadow-sm">
            {p.nome}
            <span className="font-normal text-slate-500">· {perfil(p)}</span>
            {semTelegram(p) && <InfoTip className="text-amber-600" texto="Sem Telegram vinculado. Vincule em Configurações → Automação para esta pessoa receber." />}
            <button type="button" aria-label={"Tirar " + p.nome} onClick={() => alternar(p.id)}
              className="rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-700"><X size={13} /></button>
          </span>
        ))}
        <button type="button" aria-haspopup="listbox" aria-expanded={aberto} onClick={() => setAberto((v) => !v)}
          className="ml-auto inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50">
          <UserPlus size={14} /> Adicionar responsável <ChevronDown size={14} />
        </button>
      </div>
      {aberto && (
        <ul role="listbox" aria-multiselectable="true" aria-label="Responsáveis pela cobrança"
          className="absolute right-0 z-30 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl sm:w-80">
          {pessoas.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">Nenhum usuário ativo.</li>}
          {pessoas.map((p) => {
            const marcado = selecionados.includes(p.id);
            return (
              <li key={p.id} role="option" aria-selected={marcado}>
                <button type="button" onClick={() => alternar(p.id)}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm ${marcado ? "bg-emerald-50" : "hover:bg-slate-50"}`}>
                  <span className={`flex h-4 w-4 items-center justify-center rounded border ${marcado ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300"}`}>
                    {marcado && <Check size={12} />}
                  </span>
                  <span className="flex-1">
                    <span className="block font-bold text-slate-900">{p.nome}</span>
                    <span className="text-xs text-slate-500">{perfil(p)}</span>
                  </span>
                  {p.telegram ? <Etiqueta cor="azul">{icones.telegram} Telegram</Etiqueta> : <Etiqueta cor="cinza">sem Telegram</Etiqueta>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Convite com QR: o vendedor aponta a câmera, toca em Iniciar e o vínculo é detectado sozinho. */
function ConviteModal({ pessoa, aoFechar, aoVincular }: {
  pessoa: Destinatario; aoFechar: () => void; aoVincular: (p: PainelAutomacao) => void;
}) {
  const [convite, setConvite] = useState<{ link: string; qr?: string; bot?: string }>();
  const [erro, setErro] = useState("");
  const [vinculado, setVinculado] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const avisar = useRef(aoVincular);
  avisar.current = aoVincular;
  useEffect(() => {
    let ativo = true;
    chamarTelegram<{ link: string; qr?: string; bot?: string }>("/convite/" + encodeURIComponent(pessoa.id))
      .then((c) => ativo && setConvite(c))
      .catch((e) => ativo && setErro(e.message));
    return () => { ativo = false; };
  }, [pessoa.id]);
  useEffect(() => {
    if (!convite || vinculado) return;
    let ativo = true;
    const inicio = Date.now();
    const verificar = async () => {
      if (!ativo || Date.now() - inicio > 10 * 60000) return;
      try {
        const r = await chamarTelegram<{ painel: PainelAutomacao }>("/vincular", "POST");
        if (!ativo) return;
        avisar.current(r.painel);
        if (r.painel.usuariosDisponiveis?.find((u) => u.id === pessoa.id)?.telegram) return setVinculado(true);
      } catch { /* tenta de novo no próximo ciclo */ }
      if (ativo) setTimeout(verificar, 3000);
    };
    const t = setTimeout(verificar, 3000);
    return () => { ativo = false; clearTimeout(t); };
  }, [convite, vinculado, pessoa.id]);
  return (
    <div role="dialog" aria-modal="true" aria-label={"Convite do Telegram para " + pessoa.nome}
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && aoFechar()}>
      <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 text-center shadow-2xl">
        <div className="flex items-start justify-between gap-3 text-left">
          <div>
            <h3 className="text-base font-extrabold text-slate-950">Convidar {pessoa.nome}</h3>
            <p className="text-xs text-slate-500">{perfil(pessoa)}{convite?.bot ? " · bot @" + convite.bot : ""}</p>
          </div>
          <button type="button" aria-label="Fechar" onClick={aoFechar} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
        </div>
        {erro ? <p className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800">{erro}</p>
          : vinculado ? (
            <div className="space-y-3 py-6">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700"><Check size={28} /></span>
              <p className="text-sm font-bold text-emerald-800">{pessoa.nome} está vinculado. Ele já recebeu uma confirmação no Telegram.</p>
              <button type="button" className={botaoPrimario} onClick={aoFechar}>Concluir</button>
            </div>
          ) : !convite ? <p className="py-10 text-sm text-slate-500">Gerando convite…</p> : (
            <>
              {convite.qr && <img src={convite.qr} alt="QR do convite" className="mx-auto h-56 w-56 rounded-xl border border-slate-200 p-2" />}
              <ol className="space-y-1 text-left text-sm text-slate-700">
                <li><b>1.</b> No celular de {pessoa.nome}, abra a câmera e aponte para o código.</li>
                <li><b>2.</b> Abra o link no Telegram e toque em <b>Iniciar</b>.</li>
              </ol>
              <div className="flex items-center justify-center gap-2 text-xs font-bold text-slate-500">
                <Loader2 size={14} className="animate-spin" /> Aguardando {pessoa.nome} tocar em Iniciar…
              </div>
              <div className="flex flex-wrap justify-center gap-2 border-t border-slate-100 pt-3">
                <button type="button" className={botaoSecundario} onClick={() =>
                  navigator.clipboard?.writeText(convite.link).then(() => setCopiado(true))}>
                  <Copy size={13} /> {copiado ? "Link copiado" : "Copiar link"}
                </button>
                <InfoTip texto="Se a pessoa não estiver na loja, copie o link e mande para ela. Cada convite vale uma vez e só para esta pessoa." />
              </div>
            </>
          )}
      </div>
    </div>
  );
}

function Segmentos2({ valor, aoMudar }: { valor: "padrao" | "proprio"; aoMudar: (v: "padrao" | "proprio") => void }) {
  const opcoes = [["padrao", "Usar o padrão geral"], ["proprio", "Escolher para este cliente"]] as const;
  return (
    <div role="radiogroup" aria-label="Origem das regras" className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1">
      {opcoes.map(([v, texto]) => (
        <button key={v} type="button" role="radio" aria-checked={valor === v} onClick={() => aoMudar(v)}
          className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${valor === v ? "bg-white text-emerald-700 shadow ring-1 ring-emerald-200" : "text-slate-500 hover:text-slate-800"}`}>
          {texto}
        </button>
      ))}
    </div>
  );
}

/** O que vai para o vendedor, item a item, e de quanto em quanto tempo. */
function EditorRegras({ valor, aoMudar, bloqueado, id }: {
  valor: Regras; aoMudar: (r: Regras) => void; bloqueado: boolean; id: string;
}) {
  const definir = (r: Partial<Regras>) => aoMudar({ ...valor, ...r });
  const numeroCampo = (nome: keyof Regras, rotuloTexto: string, opcoes: { min?: number; passo?: number; prefixo?: string; largura?: string } = {}) => (
    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
      {rotuloTexto}
      {opcoes.prefixo && <span className="font-bold text-slate-500">{opcoes.prefixo}</span>}
      <input aria-label={camposRegras[nome]} id={id + nome} className={campoBase + " " + (opcoes.largura ?? "w-20") + " py-1.5"} type="number"
        disabled={bloqueado} min={opcoes.min ?? 0} step={opcoes.passo ?? 1}
        value={Number.isNaN(valor[nome]) ? "" : (valor[nome] as number)}
        onChange={(e) => definir({ [nome]: e.target.valueAsNumber })} />
    </label>
  );
  const itens: { chave: string; titulo: string; ligado: boolean; alternar: (l: boolean) => void; ajuda?: string; detalhe?: React.ReactNode }[] = [
    {
      chave: "vencidas", titulo: "Parcelas vencidas", ligado: !!valor.vencidas, ajuda: ajudaRegras.atraso,
      alternar: (l) => definir({ vencidas: l ? 1 : 0 }),
      detalhe: <>{numeroCampo("atraso", "com atraso acima de", { largura: "w-16" })}<span className="text-xs text-slate-600">dias,</span>
        {numeroCampo("minimo", "somando ao menos", { prefixo: "R$", passo: 0.01, largura: "w-28" })}</>,
    },
    {
      chave: "aVencer", titulo: "Parcelas a vencer", ligado: valor.aVencer > 0, ajuda: ajudaRegras.aVencer,
      alternar: (l) => definir({ aVencer: l ? 3 : 0 }),
      detalhe: <>{numeroCampo("aVencer", "que vencem nos próximos", { min: 1, largura: "w-16" })}<span className="text-xs text-slate-600">dias</span></>,
    },
    {
      chave: "ordens", titulo: "Ordens de cobrança em aberto", ligado: !!valor.ordens, ajuda: ajudaRegras.ordens,
      alternar: (l) => definir({ ordens: l ? 1 : 0 }),
    },
    {
      chave: "titulos", titulo: "Cheques e duplicatas a compensar", ligado: valor.titulos > 0, ajuda: ajudaRegras.titulos,
      alternar: (l) => definir({ titulos: l ? 5 : 0 }),
      detalhe: <>{numeroCampo("titulos", "com vencimento até", { min: 1, largura: "w-16" })}<span className="text-xs text-slate-600">dias (inclui os já vencidos)</span></>,
    },
    {
      chave: "limite", titulo: "Saldo devedor acima de um valor", ligado: valor.limite > 0, ajuda: ajudaRegras.limite,
      alternar: (l) => definir({ limite: l ? 1000 : 0 }),
      detalhe: numeroCampo("limite", "acima de", { prefixo: "R$", passo: 0.01, largura: "w-28" }),
    },
  ];
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_18rem]">
      <div className="space-y-2">
        <p className={rotulo}>O que enviar ao vendedor</p>
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {itens.map((item) => (
            <li key={item.chave} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5 ${item.ligado ? "" : "bg-slate-50/60"}`}>
              <label className="inline-flex min-w-[15rem] items-center gap-2 text-sm font-bold text-slate-800">
                <input type="checkbox" className="h-4 w-4 accent-emerald-600" disabled={bloqueado} checked={item.ligado}
                  onChange={(e) => item.alternar(e.target.checked)} />
                {item.titulo}
                {item.ajuda && <InfoTip texto={item.ajuda} />}
              </label>
              {item.ligado && item.detalhe && <span className="flex flex-wrap items-center gap-2">{item.detalhe}</span>}
            </li>
          ))}
        </ul>
        <p className="text-xs text-slate-500">Cada cliente enviado mostra também o saldo devedor da ficha e o bônus, se houver.</p>
      </div>
      <div className="space-y-4">
        <div className="space-y-2">
          <p className={rotulo}>Recorrência</p>
          <label className="flex items-center gap-2 rounded-xl border border-slate-200 p-3 text-sm text-slate-700">
            Repetir a cada
            <input aria-label={camposRegras.periodicidade} className={campoBase + " w-16 py-1.5"} type="number" min={1} disabled={bloqueado}
              value={Number.isNaN(valor.periodicidade) ? "" : valor.periodicidade}
              onChange={(e) => definir({ periodicidade: e.target.valueAsNumber })} />
            {valor.periodicidade === 1 ? "dia" : "dias"}
            <InfoTip texto={ajudaRegras.periodicidade!} />
          </label>
        </div>
        <label className="block space-y-2">
          <span className={rotulo + " block"}>{camposRegras.observacao}</span>
          <textarea aria-label={camposRegras.observacao} className={campo} disabled={bloqueado} maxLength={500} rows={3}
            placeholder="Ex.: ligar antes de visitar" value={valor.observacao ?? ""} onChange={(e) => definir({ observacao: e.target.value })} />
        </label>
      </div>
    </div>
  );
}

export function AutomacaoView({ clienteId }: { clienteId?: string }) {
  const rota = clienteId ? "/clientes/" + encodeURIComponent(clienteId) : "";
  const [painel, setPainel] = useState<PainelAutomacao>();
  const [mensagem, setMensagem] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [telegram, setTelegram] = useState<TelegramSituacao>();
  const [convidando, setConvidando] = useState<Destinatario>();
  const [responsaveisInfo, setResponsaveisInfo] = useState<SituacaoResponsaveis>();
  const [teste, setTeste] = useState("");
  const [previa, setPrevia] = useState<ResumoPrevia[]>();
  const [mensagemAberta, setMensagemAberta] = useState<number>();
  const [alterado, setAlterado] = useState(false);
  const [area, setArea] = useState<"geral" | "teste">("geral");
  const [falhou, setFalhou] = useState(false);
  useEffect(() => {
    let atual = true;
    chamar<PainelAutomacao>(rota)
      .then((p) => { if (atual) setPainel(p); })
      .catch((e) => { if (atual) setMensagem(e.message); });
    if (!clienteId)
      chamar<SituacaoResponsaveis>("/responsaveis").then((r) => { if (atual) setResponsaveisInfo(r); }).catch(() => undefined);
    return () => { atual = false; };
  }, [rota, clienteId]);
  // Vínculos do Telegram chegam do servidor e não são editáveis: aplicar só eles preserva o que está sem salvar.
  function mesclarVinculos(p: PainelAutomacao) {
    const chats = new Map((p.usuariosDisponiveis ?? []).map((u) => [u.id, u.telegram]));
    const aplicar = (lista?: Destinatario[]) => lista?.map((u) => ({ ...u, telegram: chats.get(u.id) ?? u.telegram }));
    setPainel((atual) => atual && { ...atual, vendedores: aplicar(atual.vendedores), usuariosDisponiveis: aplicar(atual.usuariosDisponiveis) });
    setPrevia(undefined);
  }
  // O retorno aparece perto do botão usado: na barra de salvar ou no cartão de teste.
  async function agir(fn: () => Promise<void>, onde: "geral" | "teste" = "geral") {
    setOcupado(true);
    setMensagem("");
    setArea(onde);
    setFalhou(false);
    try {
      await fn();
    } catch (e) {
      setFalhou(true);
      setMensagem(e instanceof Error ? e.message : "Falha na operação.");
    } finally {
      setOcupado(false);
    }
  }
  if (!painel) return <p role="status" className="p-4 text-sm text-slate-500">{mensagem || "Carregando automação…"}</p>;
  const { central, vendedores = [], excecoes = {} } = painel;
  function mudar(p: PainelAutomacao) {
    setPainel(p);
    setAlterado(true);
    setPrevia(undefined);
    setMensagem("");
  }
  const mudarCentral = (c: Partial<typeof central>) => mudar({ ...painel, central: { ...central, ...c } });
  const salvar = () =>
    agir(async () => {
      const p = await chamar<PainelAutomacao>(
        rota,
        "PUT",
        clienteId
          ? { ...excecoes, destinatarios: painel.destinatarios }
          : {
              // WhatsApp desativado por enquanto: o envio sai só pelo Telegram, sem canal reserva.
              central: { ...central, canal: "telegram", reserva: false },
              vendedores: (painel.usuariosDisponiveis ?? vendedores).map(({ id, waha, telegram }) => ({ id, waha, telegram })),
            },
      );
      setPainel(p);
      setAlterado(false);
      setMensagem("Configurações salvas.");
    });

  // Cliente: segue o padrão geral ou tem a sua própria escolha completa.
  const proprio = !!clienteId && Object.keys(excecoes).length > 0;
  const regrasEfetivas: Regras = { ...central.regras, ...excecoes };
  const regras = (
    <EditorRegras id={rota} valor={regrasEfetivas} bloqueado={!!clienteId && !proprio}
      aoMudar={(r) => (clienteId ? mudar({ ...painel, excecoes: r }) : mudarCentral({ regras: r }))} />
  );
  const barraSalvar = (
    <div className={`${alterado ? "sticky bottom-0 z-10 shadow-lg" : "shadow-sm"} flex flex-wrap items-center justify-end gap-3 rounded-2xl border border-slate-100 bg-white/95 p-3 backdrop-blur`}>
      {mensagem && area === "geral" && <p role="status" className={`mr-auto text-sm ${falhou ? "font-bold text-red-700" : "text-slate-700"}`}>{mensagem}</p>}
      {alterado && <Etiqueta cor="ambar">Alterações não salvas</Etiqueta>}
      <button type="button" className={botaoPrimario} disabled={!alterado} onClick={salvar}>
        <Save size={15} /> Salvar {clienteId ? "regras do cliente" : "configurações"}
      </button>
    </div>
  );

  if (clienteId) {
    const selecionados = painel.destinatarios ?? [];
    return (
      <fieldset disabled={ocupado} className="automacao-cobranca space-y-4">
        <Cartao icone={<Users size={18} />} titulo="Responsáveis pela cobrança"
          ajuda={<InfoTip texto="Cada pessoa escolhida recebe pelo bot do Telegram os avisos deste cliente. Sem ninguém, a automação não envia nada deste cliente." />}
          acoes={selecionados.length
            ? <Etiqueta cor="verde">Automação ativa para este cliente</Etiqueta>
            : <Etiqueta cor="ambar">Sem responsável: nada será enviado</Etiqueta>}>
          <SelecaoMultipla
            pessoas={vendedores}
            selecionados={selecionados}
            aoMudar={(destinatarios) => mudar({ ...painel, destinatarios })}
          />
        </Cartao>
        <Cartao icone={<ListChecks size={18} />} titulo="O que enviar sobre este cliente"
          ajuda={<InfoTip texto="Use o padrão geral (Configurações → Automação) ou escolha só para este cliente o que vai para o vendedor e a recorrência." />}>
          <div className="mb-4">
            <Segmentos2 valor={proprio ? "proprio" : "padrao"} aoMudar={(v) =>
              mudar({ ...painel, excecoes: v === "proprio" ? { ...central.regras } : {} })} />
          </div>
          {regras}
        </Cartao>
        {barraSalvar}
      </fieldset>
    );
  }

  const pessoas = painel.usuariosDisponiveis ?? vendedores;
  const vinculados = pessoas.filter((p) => p.telegram);
  const botOk = !!telegram?.configurado && !!telegram.bot;
  const clientesOk = !!responsaveisInfo && responsaveisInfo.comSaldo > 0 && responsaveisInfo.semResponsavel.length === 0;
  const passos = [
    { texto: "Bot", ok: botOk },
    { texto: `Vendedores ${vinculados.length}/${pessoas.length}`, ok: vinculados.length > 0 },
    { texto: responsaveisInfo ? `Clientes ${responsaveisInfo.comSaldo - responsaveisInfo.semResponsavel.length}/${responsaveisInfo.comSaldo}` : "Clientes", ok: clientesOk },
    { texto: "Ligado", ok: central.ativo },
  ];
  const numero = (n: number, ok: boolean) => (
    <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-extrabold ${ok ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-600"}`}>
      {ok ? <Check size={14} /> : n}
    </span>
  );
  return (
    <fieldset disabled={ocupado} className="automacao-cobranca space-y-5">
      {convidando && (
        <ConviteModal pessoa={convidando} aoFechar={() => setConvidando(undefined)} aoVincular={mesclarVinculos} />
      )}
      <Cartao icone={<BellRing size={18} />} titulo="Cobrança automática pelo Telegram"
        ajuda={<InfoTip texto="Todo dia, a partir do horário, cada responsável recebe no Telegram uma mensagem com os clientes dele que entraram em alguma regra. Os valores são os mesmos da ficha do cliente." />}
        acoes={painel.demonstracao && (
          <span className="inline-flex items-center gap-1">
            <Etiqueta cor="ambar">Base de demonstração</Etiqueta>
            <InfoTip texto="Base de teste: a rotina diária e o Executar agora enviam normalmente, com clientes fictícios, e a mensagem chega marcada como TESTE. Configurações, responsáveis e histórico daqui não valem para a base normal." />
          </span>
        )}>
        <div className="flex flex-wrap items-end gap-6">
          <div className="space-y-2">
            <p className={rotulo}>Envio automático</p>
            <Interruptor ligado={central.ativo} aoMudar={(ativo) => mudarCentral({ ativo })} rotulo={central.ativo ? "Ligado" : "Desligado"} />
          </div>
          <label className="space-y-2">
            <span className={rotulo + " block"}>Enviar todo dia a partir de</span>
            <input aria-label="Horário local do servidor" className={campoBase + " w-32"} type="time" value={central.horario}
              onChange={(e) => mudarCentral({ horario: e.target.value })} />
          </label>
          <ol className="ml-auto flex flex-wrap gap-2" aria-label="Andamento da configuração">
            {passos.map((p, i) => (
              <li key={i} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${p.ok ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-500"}`}>
                {p.ok ? <Check size={13} /> : <span>{i + 1}.</span>} {p.texto}
              </li>
            ))}
          </ol>
        </div>
      </Cartao>

      <Cartao icone={numero(1, botOk)} titulo="Bot do Telegram"
        ajuda={<InfoTip texto="Feito uma vez. No Telegram: @BotFather → /newbot → nome → usuário terminado em bot. Cole aqui o token que ele responder." />}>
        <ConexaoTelegram bloqueado={false} aoMudar={setTelegram} aoVincular={mesclarVinculos} />
      </Cartao>

      <Cartao icone={numero(2, vinculados.length > 0)} titulo="Vendedores no Telegram"
        ajuda={<InfoTip texto="Clique em Convidar e peça para a pessoa apontar a câmera do celular para o QR. Ela toca em Iniciar no Telegram e o vínculo aparece aqui sozinho." />}
        acoes={<Etiqueta cor={vinculados.length === pessoas.length ? "verde" : "cinza"}>{vinculados.length} de {pessoas.length} vinculados</Etiqueta>}>
        <div className="overflow-hidden rounded-xl border border-slate-200">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-slate-100">
              {pessoas.map((pessoa) => (
                <tr key={pessoa.id}>
                  <td className="px-3 py-2.5">
                    <span className="block font-bold text-slate-900">{pessoa.nome}</span>
                    <span className="text-xs text-slate-500">{perfil(pessoa)}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    {pessoa.telegram
                      ? <span className="inline-flex items-center gap-2"><Etiqueta cor="verde"><Check size={12} /> Vinculado</Etiqueta>
                          <span aria-label={"Chat do Telegram de " + pessoa.nome} className="font-mono text-[11px] text-slate-400">chat {pessoa.telegram}</span></span>
                      : <Etiqueta cor="cinza">Não vinculado</Etiqueta>}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {pessoa.telegram ? (
                      <button type="button" className={botaoSecundario} onClick={() => {
                        if (!confirm(`Desvincular o Telegram de ${pessoa.nome}? Ele para de receber os avisos até aceitar um novo convite.`)) return;
                        void agir(async () => {
                          mesclarVinculos(await chamarTelegram<PainelAutomacao>("/vinculo/" + encodeURIComponent(pessoa.id), "DELETE"));
                          setMensagem(`Telegram de ${pessoa.nome} desvinculado.`);
                        });
                      }}>Desvincular</button>
                    ) : (
                      <button type="button" className={botaoPrimario} disabled={!botOk}
                        title={botOk ? undefined : "Conecte o bot no passo 1"} onClick={() => setConvidando(pessoa)}>
                        <QrCode size={14} /> Convidar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Cartao>

      <Cartao icone={numero(3, clientesOk)} titulo="Clientes e responsáveis"
        ajuda={<InfoTip texto="Cada cliente com saldo precisa de pelo menos um responsável para ser cobrado. Para escolher outro ou mais de um, abra a ficha do cliente → Automação de cobrança." />}
        acoes={responsaveisInfo && <Etiqueta cor={responsaveisInfo.semResponsavel.length ? "ambar" : "verde"}>
          {responsaveisInfo.comSaldo} com saldo · {responsaveisInfo.semResponsavel.length} sem responsável
        </Etiqueta>}>
        {!responsaveisInfo ? <p className="text-sm text-slate-500">Carregando clientes…</p>
          : responsaveisInfo.comSaldo === 0 ? <p className="text-sm text-slate-500">Nenhum cliente com saldo em aberto.</p>
          : responsaveisInfo.semResponsavel.length === 0 ? <p className="text-sm text-emerald-800">Todos os clientes com saldo têm responsável.</p>
          : (() => {
            const sugeridos = responsaveisInfo.semResponsavel.filter((c) => c.sugerido).length;
            return (
              <div className="space-y-3">
                {sugeridos > 0 && (
                  <div className="flex flex-wrap items-center gap-3 rounded-xl bg-emerald-50 p-3">
                    <p className="text-sm text-emerald-900">
                      <b>{sugeridos}</b> {sugeridos === 1 ? "cliente pode receber" : "clientes podem receber"} como responsável o vendedor da última venda.
                    </p>
                    <button type="button" className={botaoPrimario + " ml-auto"} onClick={() => {
                      if (!confirm(`Definir o vendedor da última venda como responsável de ${sugeridos} ${sugeridos === 1 ? "cliente" : "clientes"}? Clientes que já têm responsável não mudam.`)) return;
                      void agir(async () => {
                        const r = await chamar<SituacaoResponsaveis & { aplicados: number }>("/responsaveis/sugerir", "POST");
                        setResponsaveisInfo(r);
                        setMensagem(`Responsável definido em ${r.aplicados} ${r.aplicados === 1 ? "cliente" : "clientes"}.`);
                      });
                    }}>Aplicar sugestão</button>
                  </div>
                )}
                <ul className="max-h-60 divide-y divide-slate-100 overflow-auto rounded-xl border border-slate-200 text-sm">
                  {responsaveisInfo.semResponsavel.map((c) => (
                    <li key={c.clienteId} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <span className="font-medium text-slate-900">{c.cliente}</span>
                      <span className="text-slate-500">{moeda(c.saldo)}</span>
                      <span className="ml-auto text-xs text-slate-500">
                        {c.sugerido ? <>Sugestão: <b>{c.sugerido.nome}</b></> : "Sem vendedor nas vendas: escolha na ficha"}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })()}
      </Cartao>

      <Cartao icone={numero(4, true)} titulo="O que enviar (padrão para todos os clientes)"
        ajuda={<InfoTip texto="Marque o que vai para o vendedor e de quanto em quanto tempo. Na ficha de um cliente dá para escolher diferente só para ele." />}>
        {regras}
      </Cartao>

      {barraSalvar}

      <Cartao icone={<Play size={18} />} titulo="Testar e enviar"
        ajuda={<InfoTip texto="O teste vai só para a pessoa escolhida, com os avisos reais de hoje marcados como TESTE, e não conta como envio. Salve as alterações antes." />}>
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            <Selecao aria-label="Vendedor de teste" value={teste} onChange={(e) => setTeste(e.target.value)}>
              <option value="">{vinculados.length ? "Enviar teste para…" : "Ninguém vinculado ainda"}</option>
              {vinculados.map((v) => <option value={v.id} key={v.id}>{v.nome}</option>)}
            </Selecao>
            <button type="button" className={botaoSecundario} disabled={!teste || alterado} onClick={() => agir(async () => {
              const r = await chamar<{ clientes?: number }>("/testar", "POST", { id: teste, canal: "telegram", formato: "resumo" });
              setMensagem(`Teste entregue ao Telegram${r.clientes ? ` com ${r.clientes} ${r.clientes === 1 ? "cliente" : "clientes"}` : " (sem avisos hoje para esta pessoa)"}. Nada foi registrado como envio.`);
            }, "teste")}><Send size={14} /> Enviar teste</button>
            <span className="mx-1 hidden h-8 w-px bg-slate-200 sm:block" />
            <button type="button" className={botaoSecundario} disabled={alterado}
              onClick={() => agir(async () => setPrevia(await chamar<ResumoPrevia[]>("/previa")), "teste")}>Ver prévia de hoje</button>
            <button type="button" className={botaoSecundario} disabled={alterado || !central.ativo}
              title={!central.ativo ? "Ligue o envio automático" : undefined} onClick={() => {
              if (!confirm("Enviar agora os avisos de hoje aos responsáveis? Quem já recebeu hoje não recebe de novo.")) return;
              void agir(async () => {
                const r = await chamar<{ lotes: number; painel: PainelAutomacao }>("/executar", "POST");
                setPainel(r.painel);
                setPrevia(undefined);
                setMensagem(r.lotes ? `Avisos enviados a ${r.lotes} ${r.lotes === 1 ? "pessoa" : "pessoas"}.` : "Nada novo para enviar agora.");
              }, "teste");
            }}><Play size={14} /> Executar agora</button>
          </div>
          {mensagem && area === "teste" && (
            <p role="status" className={`rounded-xl px-3 py-2 text-sm ${falhou ? "bg-red-50 font-bold text-red-800" : "bg-emerald-50 text-emerald-800"}`}>{mensagem}</p>
          )}
          {previa && (
            <div className="space-y-2">
              {previa.length === 0 ? <p className="text-sm text-slate-500">Nenhum cliente atende às regras hoje.</p> : previa.map((p) => (
                <details key={p.vendedorId} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-sm">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900">{p.vendedor}</span>
                    <span className="text-slate-500">{p.clientes.length} {p.clientes.length === 1 ? "cliente" : "clientes"}</span>
                    <Etiqueta cor={p.situacao.startsWith("Elegível") ? "verde" : "ambar"}>{p.situacao === "Sem destino" ? "Sem Telegram vinculado" : p.situacao}</Etiqueta>
                  </summary>
                  <ul className="mt-2 space-y-1">
                    {p.clientes.map((c, i) => (
                      <li key={i} className="flex flex-wrap gap-2">
                        <span className="font-medium">{c.cliente}</span>
                        <span className="text-slate-500">{c.motivos.join(" · ")}</span>
                        {c.situacao !== "Elegível" && <Etiqueta cor="cinza">{c.situacao}</Etiqueta>}
                      </li>
                    ))}
                  </ul>
                  <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-white p-3 font-sans text-xs text-slate-700">{p.mensagem}</pre>
                </details>
              ))}
            </div>
          )}
        </div>
      </Cartao>

      <Cartao icone={<History size={18} />} titulo="Últimas mensagens"
        ajuda={<InfoTip texto="Mostra as 10 mensagens mais recentes; as antigas saem da lista sozinhas. Mensagens que precisam de conferência ficam até você resolver." />}
        acoes={<button type="button" className={botaoSecundario} disabled={alterado}
          onClick={() => agir(async () => setPainel(await chamar<PainelAutomacao>("")))}>Atualizar</button>}>
        {!painel.historico?.length ? <p className="text-sm text-slate-500">Nenhuma mensagem automática enviada ainda.</p> : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left">
                <tr>{["Dia", "Para", "Clientes", "Canal", "Situação", ""].map((t, i) => <th key={i} className={rotulo + " px-3 py-2"}>{t}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {painel.historico.map((h) => (
                  <React.Fragment key={h.id}>
                  <tr>
                    <td className="whitespace-nowrap px-3 py-2">{h.dia.split("-").reverse().join("/")}</td>
                    <td className="px-3 py-2">{h.vendedor}</td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1">
                        {h.clientes.length === 1 ? h.clientes[0].cliente : `${h.clientes.length} clientes`}
                        <button type="button" className="inline-flex items-center text-slate-500 hover:text-slate-900" aria-expanded={mensagemAberta === h.id}
                          aria-label={mensagemAberta === h.id ? "Esconder mensagem" : "Ver mensagem"} onClick={() => setMensagemAberta(atual => atual === h.id ? undefined : h.id)}>
                          <ChevronDown size={15} className={mensagemAberta === h.id ? "rotate-180" : ""} />
                        </button>
                      </span>
                    </td>
                    <td className="px-3 py-2"><span className="inline-flex items-center gap-1 text-slate-600">{icones[h.canal]} {nomes[h.canal]}</span></td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1">
                        <Etiqueta cor={corEstado(h.estado)}>{h.estado}</Etiqueta>
                        {h.detalhe && <InfoTip texto={h.detalhe} />}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      {h.estado !== "enviado" && (
                        <span className="inline-flex gap-1">
                          {(["recebido", "repetir"] as const).map((acao) => (
                            <button key={acao} type="button" className={botaoSecundario} disabled={alterado}
                              onClick={() => agir(async () => setPainel(await chamar<PainelAutomacao>("/envios/" + h.id + "/revisar", "POST", { acao })))}>
                              {acao === "recebido" ? "Confirmar recebimento" : "Liberar nova tentativa"}
                            </button>
                          ))}
                        </span>
                      )}
                    </td>
                  </tr>
                  {mensagemAberta === h.id && (
                    <tr className="bg-slate-50">
                      <td colSpan={6} className="px-3 py-2">
                        <pre className="whitespace-pre-wrap font-sans text-xs text-slate-700">{h.clientes.map(c => c.resumo ? `${c.cliente.toUpperCase()}\n${c.resumo}` : c.cliente).join("\n\n")}</pre>
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Cartao>
    </fieldset>
  );
}
