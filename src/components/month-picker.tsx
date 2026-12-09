"use client";

import { useRouter } from "next/navigation";

/** Campo de mês que abre a tela do mês assim que é escolhido (sem botão). */
export function MonthPicker({ month, basePath, label, extra }: { month: string; basePath: string; label: string; /** parâmetros fixos da URL, ex.: "folha=5" */ extra?: string }) {
  const router = useRouter();
  return (
    <input
      key={month} // as setas de mês trocam o valor do campo
      type="month"
      defaultValue={month}
      aria-label={label}
      className="input w-44"
      // enquanto se digita o ano o campo passa por valores como 0002: só navega com o ano completo
      onChange={(e) => {
        const value = e.target.value;
        if (/^20\d{2}-\d{2}$/.test(value) && value !== month) router.push(`${basePath}?${extra ? `${extra}&` : ""}month=${value}`);
      }}
    />
  );
}
