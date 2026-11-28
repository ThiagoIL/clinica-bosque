import { FilterField } from "@/components/ui/primitives";
import { AsyncSearchSelect } from "@/components/async-search-select";
import { SearchSelect, type SearchOption } from "@/components/search-select";
import { attendanceKindLabels, optionsOf } from "@/lib/labels";

/**
 * Campos de filtro padronizados. Todas as telas usam os mesmos campos, com os mesmos nomes e rótulos,
 * e na mesma ordem: Paciente, Profissional, Especialidade, período, Tipo, Paciente ABA, Situação.
 */

/** Paciente: começa-se a digitar o nome (ou CPF/telefone) e a busca vem do servidor. */
export function PatientFilter({
  initial, name = "patientId", label = "Paciente",
}: { initial: { value: string; label: string } | null; name?: string; label?: string }) {
  return (
    <FilterField label={label} className="min-w-56">
      <AsyncSearchSelect
        name={name} endpoint="/api/busca/pacientes" extraParams={{ inactive: "1" }}
        emptyLabel="Todos (digite o nome)" initial={initial}
      />
    </FilterField>
  );
}

/** Profissional (ou favorecido): lista com pesquisa por digitação, a partir de 2 letras. */
export function ProfessionalFilter({
  options, defaultValue, name = "professionalId", label = "Profissional",
}: { options: SearchOption[]; defaultValue: string; name?: string; label?: string }) {
  return (
    <FilterField label={label} className="min-w-56">
      <SearchSelect name={name} defaultValue={defaultValue} emptyLabel="Todos (digite o nome)" options={options} minChars={2} />
    </FilterField>
  );
}

export function SpecialtyFilter({ options, defaultValue }: { options: SearchOption[]; defaultValue: string }) {
  return (
    <FilterField label="Especialidade" className="min-w-44">
      <SearchSelect name="specialtyId" defaultValue={defaultValue} emptyLabel="Todas" options={options} />
    </FilterField>
  );
}

/** Período: "De" e "Até". `fromName`/`toName` mudam só quando a tela já usa outros nomes na URL. */
export function PeriodFilter({ from, to, fromName = "from", toName = "to" }: { from: string; to: string; fromName?: string; toName?: string }) {
  return (
    <>
      <FilterField label="De">
        <input type="date" name={fromName} defaultValue={from} className="input" />
      </FilterField>
      <FilterField label="Até">
        <input type="date" name={toName} defaultValue={to} className="input" />
      </FilterField>
    </>
  );
}

export function KindFilter({ value }: { value: string }) {
  return (
    <FilterField label="Tipo">
      <select name="kind" defaultValue={value} className="input">
        <option value="">Todos</option>
        {optionsOf(attendanceKindLabels).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </FilterField>
  );
}

export function AbaFilter({ value }: { value: string }) {
  return (
    <FilterField label="Paciente ABA">
      <select name="aba" defaultValue={value} className="input">
        <option value="">Todos</option>
        <option value="1">Somente ABA</option>
        <option value="0">Não ABA</option>
      </select>
    </FilterField>
  );
}

/** Situação: a primeira opção deve ter valor vazio (o "todas" de cada tela). */
export function StatusFilter({
  value, options, name = "status",
}: { value: string; options: { value: string; label: string }[]; name?: string }) {
  return (
    <FilterField label="Situação">
      <select name={name} defaultValue={value} className="input">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </FilterField>
  );
}
