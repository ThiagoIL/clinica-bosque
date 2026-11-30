import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import type { Prisma, Sex } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { ownProfessionalId } from "@/lib/scope";
import { addDays, endOfMonth, formatDate, formatTime, isDateString, localParts, startOfMonth, todayString, zoned } from "@/lib/dates";
import { formatCpf, formatPhone } from "@/lib/cpf";

/**
 * Relatórios do paciente, gerados na hora em que alguém pede (nada fica salvo):
 *  - declaração de comparecimento: sessões com o paciente presente, escolhidas na tela;
 *  - tabela de atendimentos: as sessões de um período, por especialidade, com espaço para as assinaturas.
 * Saem para impressão (página própria) ou em Word, a partir dos modelos da clínica em templates/relatorios.
 * Quem está restrito aos próprios atendimentos (ver scope.ts) só vê as sessões dele.
 */

export const REPORT_KINDS = ["declaracao", "tabela"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const isReportKind = (v: string | undefined | null): v is ReportKind => REPORT_KINDS.includes(v as ReportKind);

type SearchParams = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const many = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);

/** Período padrão: o mês atual. */
export function reportPeriod(sp: SearchParams, prefix = "") {
  const today = todayString();
  const rawFrom = one(sp[`${prefix}from`]);
  const rawTo = one(sp[`${prefix}to`]);
  const from = isDateString(rawFrom) ? rawFrom : startOfMonth(today);
  const to = isDateString(rawTo) && rawTo >= from ? rawTo : endOfMonth(from);
  return { from, to };
}

export type ReportPatient = {
  name: string;
  sex: Sex | null;
  cpf: string;
  birthDate: string;
  address: string;
  guardianPhone: string;
};

async function loadPatient(patientId: string): Promise<ReportPatient | null> {
  const p = await db.patient.findUnique({ where: { id: patientId } });
  if (!p) return null;
  const address = [p.street, p.number ? `Nº ${p.number}` : null, p.complement, p.neighborhood].filter(Boolean).join(", ");
  return {
    name: p.name.trim().toLocaleUpperCase("pt-BR"),
    sex: p.sex,
    cpf: p.cpf ? formatCpf(p.cpf) : "",
    birthDate: p.birthDate ? formatDate(p.birthDate) : "",
    address: address.toLocaleUpperCase("pt-BR"),
    guardianPhone: formatPhone(p.guardianPhone || p.phone) || "",
  };
}

const sessionInclude = {
  professional: { select: { name: true, specialty: { select: { name: true } } } },
  service: { select: { name: true } },
  engagement: { select: { aba: true } },
} satisfies Prisma.AppointmentInclude;
type Session = Prisma.AppointmentGetPayload<{ include: typeof sessionInclude }>;

/** Nome do tipo de atendimento: a especialidade do profissional, senão o serviço. */
export const sessionKind = (a: Session) => a.professional.specialty?.name ?? a.service?.name ?? "Atendimento";

async function scopeWhere(userId: string): Promise<Prisma.AppointmentWhereInput> {
  const own = await ownProfessionalId(userId);
  return own ? { professionalId: own } : {};
}

/** Filtros dos relatórios: por profissional e por sessão (o tipo: especialidade ou serviço). Vazio = todos. */
export type SessionFilter = { professionalId: string; kind: string };

/** Lê o filtro da URL; `prefix` separa os da declaração ("d_") dos da tabela. */
export function sessionFilter(sp: SearchParams, prefix = ""): SessionFilter {
  return { professionalId: one(sp[`${prefix}profissionalId`]) ?? "", kind: one(sp[`${prefix}sessao`])?.trim() ?? "" };
}

const matchesKind = (kind: string) => (a: Session) => !kind || sessionKind(a).toLocaleLowerCase("pt-BR") === kind.toLocaleLowerCase("pt-BR");

/** Sessões com o paciente presente no período, para escolher na declaração. */
export async function presentSessions(patientId: string, userId: string, from: string, to: string, filter: SessionFilter) {
  const sessions = await db.appointment.findMany({
    where: {
      patientId,
      status: "COMPLETED",
      startsAt: { gte: zoned(from, "00:00"), lt: zoned(addDays(to, 1), "00:00") },
      ...(filter.professionalId ? { professionalId: filter.professionalId } : {}),
      ...(await scopeWhere(userId)),
    },
    orderBy: { startsAt: "asc" },
    include: sessionInclude,
  });
  return sessions.filter(matchesKind(filter.kind));
}

/** Profissionais e sessões (tipos) que já atenderam o paciente, para as listas dos filtros. */
export async function filterChoices(patientId: string, userId: string) {
  const sessions = await db.appointment.findMany({
    where: { patientId, ...(await scopeWhere(userId)) },
    select: { professionalId: true, professional: { select: { name: true, specialty: { select: { name: true } } } }, service: { select: { name: true } } },
  });
  const professionals = new Map<string, string>();
  const kinds = new Set<string>();
  for (const s of sessions) {
    professionals.set(s.professionalId, s.professional.name);
    kinds.add(s.professional.specialty?.name ?? s.service?.name ?? "Atendimento");
  }
  const byName = (a: string, b: string) => a.localeCompare(b, "pt-BR");
  return {
    professionals: [...professionals].map(([value, label]) => ({ value, label })).sort((a, b) => byName(a.label, b.label)),
    kinds: [...kinds].sort(byName),
  };
}

/** Junta nomes distintos com vírgulas e "e": "Psicologia, Fonoaudiologia e ABA". */
export function joinNames(names: string[]) {
  const list = [...new Set(names)];
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} e ${list[list.length - 1]}`;
}

/**
 * Como a sessão aparece no texto da declaração. Terapia ABA fica como sempre ("sessão de ABA");
 * as demais mostram o serviço e o nome do profissional que atendeu ("Consulta médica com Dra. Helena Duarte").
 */
export function attendancePart(a: Session) {
  return a.engagement?.aba ? `sessão de ${sessionKind(a)}` : `${a.service?.name ?? sessionKind(a)} com ${a.professional.name}`;
}
export const defaultAttendanceText = (sessions: Session[]) => joinNames(sessions.map(attendancePart));

// ───────────────────────── dados de cada relatório ─────────────────────────

/** `attendance`: o trecho "…esteve em atendimento para {attendance} nas seguintes datas". */
export type DeclarationData = { kind: "declaracao"; patient: ReportPatient; dates: string[]; attendance: string };
export type TableData = {
  kind: "tabela";
  patient: ReportPatient;
  groups: { label: string; rows: { date: string; time: string }[] }[];
  from: string;
  to: string;
  year: string;
};
export type ReportData = DeclarationData | TableData;

export type ReportResult = { ok: true; data: ReportData } | { ok: false; status: number; message: string };

/** Lê os parâmetros (os mesmos para a impressão e para o Word) e carrega o relatório. */
export async function loadReport(patientId: string, userId: string, sp: SearchParams): Promise<ReportResult> {
  const kind = one(sp.tipo);
  if (!isReportKind(kind)) return { ok: false, status: 400, message: "Relatório desconhecido." };
  const patient = await loadPatient(patientId);
  if (!patient) return { ok: false, status: 404, message: "Paciente não encontrado." };
  const scope = await scopeWhere(userId);

  if (kind === "declaracao") {
    const ids = many(sp.a).slice(0, 200);
    const sessions = ids.length
      ? await db.appointment.findMany({
          where: { id: { in: ids }, patientId, status: "COMPLETED", ...scope },
          orderBy: { startsAt: "asc" },
          include: sessionInclude,
        })
      : [];
    if (sessions.length === 0) {
      return { ok: false, status: 400, message: "Escolha pelo menos uma sessão com o paciente presente." };
    }
    const dates = [...new Set(sessions.map((s) => formatDate(localParts(s.startsAt).date)))];
    const text = one(sp.atendimento)?.trim().slice(0, 240) || defaultAttendanceText(sessions);
    return { ok: true, data: { kind, patient, dates, attendance: text } };
  }

  const { from, to } = reportPeriod(sp);
  const onlyPresent = one(sp.sessoes) === "presentes";
  const filter = sessionFilter(sp);
  const found = await db.appointment.findMany({
    where: {
      patientId,
      startsAt: { gte: zoned(from, "00:00"), lt: zoned(addDays(to, 1), "00:00") },
      status: onlyPresent ? "COMPLETED" : { in: ["SCHEDULED", "CONFIRMED", "COMPLETED"] },
      ...(filter.professionalId ? { professionalId: filter.professionalId } : {}),
      ...scope,
    },
    orderBy: { startsAt: "asc" },
    include: sessionInclude,
  });
  const sessions = found.filter(matchesKind(filter.kind));
  const groups = new Map<string, { date: string; time: string }[]>();
  for (const s of sessions) {
    const label = sessionKind(s).toLocaleUpperCase("pt-BR");
    const row = { date: formatDate(localParts(s.startsAt).date), time: `${formatTime(s.startsAt)} às ${formatTime(s.endsAt)}` };
    groups.set(label, [...(groups.get(label) ?? []), row]);
  }
  return {
    ok: true,
    data: {
      kind,
      patient,
      groups: [...groups].map(([label, rows]) => ({ label, rows })),
      from,
      to,
      year: to.slice(0, 4),
    },
  };
}

export const CLINIC_LEGAL_NAME = "BOSQUE DO CUIDAR ESPAÇO DE SAÚDE MENTAL";
export const CLINIC_CNPJ = "43.858.793/0001-97";
export const CLINIC_CITY = "APODI";
/** Rodapé dos modelos (no Word ele vem do próprio arquivo; aqui é para a impressão). */
export const CLINIC_FOOTER = {
  contact: "(84) 99684-9919 / bosquedocuidar450@hotmail.com",
  name: "CLÍNICA DE SAÚDE MENTAL - BOSQUE DO CUIDAR",
  address: ["R. Joaquim Teixeira de Moura, 450, Boa Viagem – Apodi/RN", "Ao lado do Posto Gonzaga Melo BR 405"],
};

/** "portadora" / "portador" conforme o sexo do cadastro. */
export const bearer = (sex: Sex | null) => (sex === "FEMALE" ? "portadora" : sex === "MALE" ? "portador" : "portador(a)");

export function reportFileName(data: ReportData) {
  const slug = data.patient.name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
  return `${data.kind === "declaracao" ? "declaracao-comparecimento" : "tabela-atendimentos"}-${slug}.docx`;
}

// ───────────────────────── Word ─────────────────────────

const TEMPLATES: Record<ReportKind, string> = {
  declaracao: "declaracao-comparecimento.docx",
  tabela: "tabela-atendimentos.docx",
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

type RunStyle = { font: "Arial" | "Times New Roman"; size?: number; bold?: boolean };

function rPr({ font, size, bold }: RunStyle) {
  const sz = size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : "";
  return `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>${bold ? "<w:b/><w:bCs/>" : ""}${sz}</w:rPr>`;
}
const run = (text: string, style: RunStyle) => `<w:r>${rPr(style)}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;

function para(runs: string, style: RunStyle, opts: { jc?: "center" | "both" | "right"; pStyle?: string; spacing?: string } = {}) {
  const pPr = `<w:pPr>${opts.pStyle ? `<w:pStyle w:val="${opts.pStyle}"/>` : ""}${opts.spacing ?? ""}${opts.jc ? `<w:jc w:val="${opts.jc}"/>` : ""}${rPr(style)}</w:pPr>`;
  return `<w:p>${pPr}${runs}</w:p>`;
}

function declarationBody(d: DeclarationData) {
  const base: RunStyle = { font: "Arial", size: 24 };
  const bold: RunStyle = { ...base, bold: true };
  const who = d.patient.cpf ? `${d.patient.name} ${bearer(d.patient.sex)} do CPF nº ${d.patient.cpf}` : d.patient.name;
  const plural = d.dates.length > 1;
  const empty = para("", base);
  return [
    empty,
    empty,
    para(run("DECLARAÇÃO DE COMPARECIMENTO", bold), bold, { jc: "center" }),
    empty,
    para(
      run("     Declaramos, para os devidos fins, que ", base) +
        run(who, bold) +
        run(` esteve em atendimento para ${d.attendance} ${plural ? "nas seguintes datas:" : "na seguinte data."}`, base),
      base,
      { jc: "both" },
    ),
    para(run(d.dates.join(", "), base), base, { jc: "both" }),
    para(run("Por ser verdade, firmamos a presente declaração para os fins que se fizerem necessários.", base), base, { jc: "both" }),
    ...Array.from({ length: 10 }, () => empty),
    `<w:p><w:pPr><w:jc w:val="center"/>${rPr({ font: "Arial", size: 24, bold: true })}</w:pPr>${run(CLINIC_LEGAL_NAME, bold)}<w:r>${rPr(bold)}<w:br/><w:t>${CLINIC_CNPJ}</w:t></w:r></w:p>`,
  ].join("");
}

// colunas da tabela do modelo (em twips)
const COLS = [2430, 1138, 2410, 4820, 4819];
const HEADERS = ["Profissional", "Data", "Hora Entrada/Saída", "Assinatura Responsável", "Assinatura Profissional"];

function cell(width: number, text: string, style: RunStyle, jc?: "center") {
  const spacing = '<w:spacing w:line="360" w:lineRule="auto"/>';
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>${para(text ? run(text, style) : "", style, { spacing, jc })}</w:tc>`;
}

function tableXml(group: TableData["groups"][number]) {
  const head: RunStyle = { font: "Times New Roman", size: 24, bold: true };
  const label: RunStyle = { font: "Times New Roman", size: 18, bold: true };
  const value: RunStyle = { font: "Times New Roman", size: 20 };
  const grid = `<w:tblGrid>${COLS.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`;
  const tblPr =
    '<w:tblPr><w:tblStyle w:val="Tabelacomgrade"/><w:tblW w:w="15617" w:type="dxa"/><w:tblInd w:w="-738" w:type="dxa"/>' +
    '<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>';
  // o cabeçalho se repete em cada página quando a tabela continua na seguinte
  const headerRow = `<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${HEADERS.map((h, i) => cell(COLS[i], h, head, "center")).join("")}</w:tr>`;
  const rows = group.rows
    .map(
      (r) =>
        `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(COLS[0], group.label, label)}${cell(COLS[1], r.date, value, "center")}${cell(COLS[2], r.time, value, "center")}${cell(COLS[3], "", value)}${cell(COLS[4], "", value)}</w:tr>`,
    )
    .join("");
  return `<w:tbl>${tblPr}${grid}${headerRow}${rows}</w:tbl>`;
}

function tableBody(d: TableData) {
  const bold: RunStyle = { font: "Times New Roman", bold: true };
  const title: RunStyle = { ...bold, size: 24 };
  const line = (labelText: string, value: string) =>
    para(run(`${labelText}: `, bold) + run(value, bold), bold, { pStyle: "SemEspaamento" });
  const gap = para("", bold, { pStyle: "SemEspaamento" });
  const tables = d.groups.length
    ? d.groups.map((g) => tableXml(g) + gap).join("")
    : para(run("Nenhuma sessão no período escolhido.", { font: "Times New Roman", size: 24 }), bold);
  return [
    para(run("Relação de atendimento", title), title, { jc: "center" }),
    line("PACIENTE", d.patient.name),
    line("DATA DE NASCIMENTO", d.patient.birthDate),
    line("CPF", d.patient.cpf),
    line("ENDEREÇO", d.patient.address),
    line("TELEFONE DO RESPONSÁVEL", d.patient.guardianPhone),
    gap,
    tables,
    para(run(`${CLINIC_CITY} ____________________ ${d.year}`, { font: "Times New Roman", size: 24 }), bold, { jc: "right" }),
  ].join("");
}

/** Gera o .docx a partir do modelo da clínica (cabeçalho, rodapé e logo do arquivo original). */
export async function buildReportDocx(data: ReportData): Promise<Uint8Array> {
  const file = await readFile(path.join(process.cwd(), "templates", "relatorios", TEMPLATES[data.kind]));
  const zip = await JSZip.loadAsync(file);
  const doc = zip.file("word/document.xml");
  if (!doc) throw new Error("Modelo do relatório inválido.");
  const xml = await doc.async("string");
  const body = data.kind === "declaracao" ? declarationBody(data) : tableBody(data);
  zip.file("word/document.xml", xml.replace("{{BODY}}", () => body));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
