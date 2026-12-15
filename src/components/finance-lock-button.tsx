"use client";

import { LockKeyhole } from "lucide-react";
import { ActionForm } from "@/components/ui/form-kit";
import { lockFinance } from "@/app/(app)/financeiro/acesso/actions";

/** "Trancar": volta a pedir a senha do financeiro neste navegador. */
export function FinanceLockButton() {
  return (
    <ActionForm action={lockFinance} hideMessages>
      <button type="submit" className="btn btn-outline" title="Pedir a senha de novo para abrir o financeiro">
        <LockKeyhole className="size-4" /> Trancar
      </button>
    </ActionForm>
  );
}
