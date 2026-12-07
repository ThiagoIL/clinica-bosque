"use client";

import { useState } from "react";
import { TextField, useReadOnly } from "@/components/ui/form-kit";

/**
 * Valores por serviço do profissional: só aparecem os serviços que têm valor próprio.
 * Escolhe-se o serviço na lista e informa-se o valor; os demais usam o valor padrão.
 */
export function ServiceRates({
  services,
  initial,
}: {
  services: { id: string; name: string }[];
  initial: { serviceId: string; value: string }[];
}) {
  const readOnly = useReadOnly();
  const [rows, setRows] = useState(initial);
  const nameOf = new Map(services.map((s) => [s.id, s.name]));
  const available = services.filter((s) => !rows.some((r) => r.serviceId === s.id));

  return (
    <div className="mt-5">
      <h3 className="text-sm font-medium">Outros valores por serviço</h3>
      <p className="mb-3 text-xs text-muted">
        Opcional: use só quando algum serviço tiver valor diferente do padrão. Não se aplica ao valor fixo mensal.
      </p>

      {rows.length > 0 && (
        <ul className="mb-3 space-y-3">
          {rows.map((r) => (
            <li key={r.serviceId} className="flex items-end gap-3">
              <div className="w-full max-w-xs">
                <TextField
                  name={`rate_${r.serviceId}`} label={nameOf.get(r.serviceId) ?? "Serviço"} inputMode="decimal"
                  placeholder="Valor (R$)" defaultValue={r.value}
                />
              </div>
              {!readOnly && (
                <button
                  type="button"
                  className="mb-2 text-sm text-red-600 hover:underline"
                  onClick={() => setRows((cur) => cur.filter((x) => x.serviceId !== r.serviceId))}
                >
                  Remover
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {!readOnly && available.length > 0 && (
        <select
          value=""
          aria-label="Adicionar serviço com outro valor"
          className="input max-w-xs"
          onChange={(e) => {
            const serviceId = e.target.value;
            if (serviceId) setRows((cur) => [...cur, { serviceId, value: "" }]);
          }}
        >
          <option value="">+ Adicionar serviço…</option>
          {available.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      )}
    </div>
  );
}
