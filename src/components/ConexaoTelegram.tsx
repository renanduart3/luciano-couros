import React, { useEffect, useState } from "react";
import { handleResponse } from "../lib/api";
import type { PainelAutomacao, TelegramSituacao } from "../lib/regrasAutomacao";
import { botaoSecundario, campoBase } from "./automacaoUi";
import { InfoTip } from "./InfoTip";

export const chamarTelegram = <T,>(rota: string, method = "GET", dados?: unknown) =>
  fetch("/api/automacao/telegram" + rota, {
    method,
    headers: { "Content-Type": "application/json" },
    body: dados === undefined ? undefined : JSON.stringify(dados),
  }).then((r) => handleResponse<T>(r));

/** Bot do Telegram: token guardado só no servidor e leitura dos convites aceitos (/start). */
export function ConexaoTelegram({
  bloqueado, aoVincular, aoMudar,
}: { bloqueado: boolean; aoVincular: (p: PainelAutomacao) => void; aoMudar?: (s: TelegramSituacao) => void }) {
  const [situacao, setSituacao] = useState<TelegramSituacao>();
  const [token, setToken] = useState("");
  const [mensagem, setMensagem] = useState("");
  const [ocupado, setOcupado] = useState(false);
  function atualizar(s: TelegramSituacao) {
    setSituacao(s);
    aoMudar?.(s);
  }
  useEffect(() => {
    chamarTelegram<TelegramSituacao>("").then(atualizar).catch((e) => setMensagem(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function agir(fn: () => Promise<void>) {
    setOcupado(true);
    setMensagem("");
    try { await fn(); } catch (e) { setMensagem(e instanceof Error ? e.message : "Falha na operação."); } finally { setOcupado(false); }
  }
  const etiqueta = !situacao
    ? <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-600">Consultando…</span>
    : situacao.configurado && situacao.bot
      ? <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">Conectado · @{situacao.bot}</span>
      : situacao.configurado
        ? <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">{situacao.erro || "Token cadastrado"}</span>
        : <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-bold text-red-800">Sem bot</span>;
  return (
    <fieldset disabled={ocupado} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-bold text-slate-900">Bot do Telegram</h4>
        <InfoTip texto="No Telegram, abra o @BotFather, envie /newbot, escolha nome e usuário do bot e cole aqui o token que ele responder. O token fica só no servidor." />
        {etiqueta}
        {situacao?.origem === "servidor" && <InfoTip texto="Token definido no .env do servidor. Um token salvo por esta tela tem prioridade." />}
      </div>
      {situacao && situacao.origem !== "tela" && (
        <div className="flex flex-wrap gap-2">
          <input aria-label="Token do bot do Telegram" type="password" autoComplete="off" className={campoBase + " w-full max-w-md flex-1"}
            placeholder="Cole o token do BotFather" value={token} onChange={(e) => setToken(e.target.value.trim())} />
          <button type="button" className={botaoSecundario} disabled={!token} onClick={() => agir(async () => {
            atualizar(await chamarTelegram<TelegramSituacao>("", "PUT", { token }));
            setToken("");
            setMensagem("Token validado e salvo no servidor.");
          })}>Salvar token</button>
        </div>
      )}
      {situacao?.configurado && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={botaoSecundario} disabled={bloqueado} onClick={() => agir(async () => {
            const r = await chamarTelegram<{ vinculados: string[]; semConvite: string[]; painel: PainelAutomacao }>("/vincular", "POST");
            aoVincular(r.painel);
            setMensagem([
              r.vinculados.length ? "Vinculado: " + r.vinculados.join(", ") + "." : "Nenhum convite novo aceito.",
              r.semConvite.length ? "Iniciaram o bot sem o convite: " + r.semConvite.join(", ") + "." : "",
            ].join(" ").trim());
          })}>Buscar vínculos</button>
          <InfoTip texto="Gere o convite na linha do contato e mande para a pessoa. Depois que ela tocar em Iniciar no bot, clique em Buscar vínculos." />
          {situacao.origem === "tela" && (
            <button type="button" className={botaoSecundario + " ml-auto"} onClick={() => {
              if (!confirm("Remover o token do bot? Os envios pelo Telegram param até cadastrar outro.")) return;
              void agir(async () => atualizar(await chamarTelegram<TelegramSituacao>("", "DELETE")));
            }}>Remover token</button>
          )}
        </div>
      )}
      {mensagem && <p role="status" className="text-sm text-slate-700">{mensagem}</p>}
    </fieldset>
  );
}
