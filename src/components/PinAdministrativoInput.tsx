import { useState } from "react";

type PinAdministrativoInputProps = {
  value: string;
  onChange: (value: string) => void;
  label: string;
  className: string;
  autoFocus?: boolean;
  required?: boolean;
  onEnter?: () => void;
  /** Pede a senha do gerente (letras e números) em vez da senha de operação das vendas. */
  administrativa?: boolean;
};

export function PinAdministrativoInput({ value, onChange, label, className, autoFocus, required, onEnter, administrativa = false }: PinAdministrativoInputProps) {
  const [usarSenha, setUsarSenha] = useState(administrativa);
  const comLetras = administrativa || usarSenha;

  return <span className="inline-flex min-w-0 w-full flex-col items-start gap-1 align-top">
    <input
      type="password"
      inputMode={comLetras ? undefined : "numeric"}
      autoComplete="off"
      autoFocus={autoFocus}
      maxLength={comLetras ? 64 : 4}
      pattern={comLetras ? undefined : "[0-9]{4}"}
      required={required}
      aria-label={administrativa ? label : usarSenha ? "Senha de operação" : label}
      placeholder={administrativa ? "Senha do gerente" : usarSenha ? "Senha" : "PIN"}
      value={value}
      onChange={event => onChange(comLetras ? event.target.value : event.target.value.replace(/\D/g, "").slice(0, 4))}
      onKeyDown={event => {
        if (event.key === "Enter" && onEnter) {
          event.preventDefault();
          onEnter();
        }
      }}
      className={className}
    />
    {!administrativa && <button type="button" className="text-[10px] font-bold text-slate-600 underline" onClick={() => {
      onChange("");
      setUsarSenha(!usarSenha);
    }}>{usarSenha ? "Senha só com números" : "Senha com letras"}</button>}
  </span>;
}
