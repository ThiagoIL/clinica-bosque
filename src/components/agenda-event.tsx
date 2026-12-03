"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CalendarPlus, Lock, TriangleAlert, X } from "lucide-react";
import { ActionForm, CheckboxField, ConfirmSubmit, SearchSelectField, SubmitButton, TextField, TextareaField } from "@/components/ui/form-kit";
import { deleteEvent, saveEvent } from "@/app/(app)/agenda/event-actions";

export type EventInfo = {
  id: string;
  professionalId: string;
  professionalName: string;
  title: string;
  description: string | null;
  date: string;
  start: string;
  end: string;
  /** "10/12/2026 14:00–16:00" */
  when: string;
  blocks: boolean;
  /** Atendimentos e outros eventos do profissional por cima deste. */
  conflicts: string[];
};

type Option = { value: string; label: string };
type Choice = {
  /** Profissionais para escolher. */
  professionals: Option[];
  /** Usuário restrito ao próprio profissional: o evento é sempre dele. */
  locked?: { id: string; name: string } | null;
};

function Modal({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} aria-hidden />
      <div role="dialog" aria-modal="true" aria-label={label} className="relative max-h-full w-full max-w-md overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-5 text-left shadow-xl">
        <div className="mb-3 flex items-start justify-between gap-2">
          <p className="text-sm font-semibold">{label}</p>
          <button type="button" onClick={onClose} aria-label="Fechar" className="-mr-1 -mt-1 rounded p-1.5 text-muted hover:bg-black/5 hover:text-ink">
            <X className="size-4" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function EventForm({
  info, professionals, locked, defaultDate, defaultProfessionalId, onDone,
}: Choice & { info?: EventInfo; defaultDate: string; defaultProfessionalId?: string; onDone: () => void }) {
  return (
    <ActionForm action={saveEvent} onSuccess={onDone} className="space-y-3">
      {info && <input type="hidden" name="id" value={info.id} />}
      {locked ? (
        <>
          <input type="hidden" name="professionalId" value={locked.id} />
          <p className="text-sm text-muted">Profissional: <span className="font-medium text-ink">{locked.name}</span></p>
        </>
      ) : (
        <SearchSelectField
          name="professionalId" label="Profissional" required options={professionals}
          defaultValue={info?.professionalId ?? defaultProfessionalId}
        />
      )}
      <TextField name="title" label="Qual é o evento" required maxLength={120} placeholder="Ex.: Palestra, reunião, curso" defaultValue={info?.title} />
      <TextareaField name="description" label="Descrição" rows={3} defaultValue={info?.description} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1">
          <TextField name="date" label="Data" type="date" required defaultValue={info?.date ?? defaultDate} />
        </div>
        <TextField name="start" label="Início" type="time" required defaultValue={info?.start ?? "08:00"} />
        <TextField name="end" label="Término" type="time" required defaultValue={info?.end ?? "09:00"} />
      </div>
      <CheckboxField
        name="blocks" label="Bloquear a agenda nesse período" defaultChecked={info?.blocks}
        hint="Ninguém consegue marcar atendimento deste profissional em cima do evento"
      />
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <button type="button" className="btn btn-ghost" onClick={onDone}>Cancelar</button>
        <SubmitButton>Salvar evento</SubmitButton>
      </div>
    </ActionForm>
  );
}

/** Botão "Adicionar evento" da agenda. */
export function NewEventButton({ professionals, locked, defaultDate, defaultProfessionalId }: Choice & { defaultDate: string; defaultProfessionalId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-outline" onClick={() => setOpen(true)}>
        <CalendarPlus className="size-4" /> Adicionar evento
      </button>
      {open && (
        <Modal label="Novo evento do profissional" onClose={() => setOpen(false)}>
          <EventForm
            professionals={professionals} locked={locked} defaultDate={defaultDate} defaultProfessionalId={defaultProfessionalId}
            onDone={() => setOpen(false)}
          />
        </Modal>
      )}
    </>
  );
}

/** Evento na grade da agenda: ao clicar, abre os detalhes (com edição e exclusão para quem pode alterar a agenda). */
export function AgendaEvent({
  info, professionals, locked, canEdit, className, style, title, children,
}: Choice & { info: EventInfo; canEdit: boolean; className?: string; style?: CSSProperties; title?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button type="button" className={className} style={style} title={title} aria-label={`Evento: ${info.title} — ${info.professionalName}`} onClick={() => setOpen(true)}>
        {children}
      </button>
      {open && (
        <Modal label={info.title} onClose={close}>
          <p className="text-xs text-muted">{info.when} · {info.professionalName}</p>
          {info.description && !canEdit && <p className="mt-2 whitespace-pre-wrap text-sm">{info.description}</p>}
          {info.conflicts.length > 0 && (
            <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <p className="flex items-center gap-1.5 font-semibold"><TriangleAlert className="size-3.5 shrink-0" /> Conflito de horário</p>
              <ul className="mt-1 max-h-24 space-y-0.5 overflow-y-auto">
                {info.conflicts.map((line, i) => <li key={i}>{line}</li>)}
              </ul>
            </div>
          )}
          {info.blocks && (
            <p className="mt-2 flex items-center gap-1.5 text-xs font-medium"><Lock className="size-3.5 shrink-0" /> Agenda bloqueada nesse período.</p>
          )}
          {canEdit && (
            <>
              <div className="mt-3 border-t border-line pt-3">
                <EventForm info={info} professionals={professionals} locked={locked} defaultDate={info.date} onDone={close} />
              </div>
              <ActionForm action={deleteEvent} onSuccess={close} className="mt-3 border-t border-line pt-3">
                <input type="hidden" name="id" value={info.id} />
                <ConfirmSubmit message={`Excluir o evento “${info.title}”?`}>Excluir evento</ConfirmSubmit>
              </ActionForm>
            </>
          )}
        </Modal>
      )}
    </>
  );
}
