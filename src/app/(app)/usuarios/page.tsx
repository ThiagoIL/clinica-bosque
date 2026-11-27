import Link from "next/link";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { optionsOf, userRoleLabels } from "@/lib/labels";
import {
  ActionForm,
  CheckboxField,
  DeleteButton,
  FormActions,
  FormGrid,
  SearchSelectField,
  SelectField,
  SubmitButton,
  TextField,
} from "@/components/ui/form-kit";
import { Badge, Card, LinkButton, PageHeader, SearchBar, param } from "@/components/ui/primitives";
import { deleteUser, saveUser } from "./actions";

export const metadata = { title: "Usuários" };

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireAdmin();
  const sp = await searchParams;
  const editId = param(sp.edit);
  const q = param(sp.q)?.trim() ?? "";

  const [users, profiles, editing] = await Promise.all([
    db.user.findMany({
      where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] } : undefined,
      orderBy: [{ active: "desc" }, { name: "asc" }],
      include: { accessProfile: { select: { name: true } }, professional: { select: { name: true } } },
    }),
    db.accessProfile.findMany({ orderBy: { name: "asc" } }),
    editId && editId !== "new" ? db.user.findUnique({ where: { id: editId } }) : null,
  ]);
  // profissionais ainda sem usuário (mais o atual deste usuário)
  const professionals =
    editId !== undefined
      ? await db.professional.findMany({
          where: { OR: [{ active: true, attends: true, user: null }, ...(editing?.professionalId ? [{ id: editing.professionalId }] : [])] },
          orderBy: { name: "asc" },
          select: { id: true, name: true },
        })
      : [];

  return (
    <>
      <PageHeader
        title="Usuários"
        description="Quem acessa o sistema. O administrador da empresa tem acesso total; os usuários seguem o perfil de acesso."
        actions={
          editId === undefined && (
            <>
              <LinkButton href="/perfis" variant="outline">Perfis de acesso</LinkButton>
              <LinkButton href="/usuarios?edit=new">Novo usuário</LinkButton>
            </>
          )
        }
      />

      <SearchBar action="/usuarios" q={q} placeholder="Buscar por nome ou e-mail…" hidden={editId !== undefined} />

      {editId !== undefined && (
        <Card title={editing ? `Editar ${editing.name}` : "Novo usuário"} className="mb-6">
          <ActionForm key={editing?.id ?? "new"} action={saveUser}>
            {editing && <input type="hidden" name="id" value={editing.id} />}
            <FormGrid>
              <TextField name="name" label="Nome" required defaultValue={editing?.name} />
              <TextField name="email" label="E-mail (login)" type="email" required autoComplete="off" defaultValue={editing?.email} />
              <SelectField
                name="role" label="Nível" required allowEmpty={false}
                options={optionsOf(userRoleLabels)} defaultValue={editing?.role ?? "STAFF"}
              />
              <SelectField
                name="accessProfileId" label="Perfil de acesso (para usuários)" placeholder="Sem perfil"
                options={profiles.map((p) => ({ value: p.id, label: p.name }))}
                defaultValue={editing?.accessProfileId}
                hint={
                  profiles.length === 0
                    ? "Crie um perfil em “Perfis de acesso”. Usuário sem perfil não acessa os módulos."
                    : "Vale só para o nível Usuário. Sem perfil, o usuário não acessa os módulos. O financeiro (módulo e cobranças do paciente) só aparece se o perfil liberar o módulo Financeiro."
                }
              />
              <SearchSelectField
                name="professionalId" label="Este usuário é um profissional?" placeholder="Não, não atende pacientes"
                options={professionals.map((p) => ({ value: p.id, label: p.name }))}
                defaultValue={editing?.professionalId}
                hint={
                  professionals.length === 0
                    ? "Nenhum profissional livre. Cadastre em Profissionais."
                    : "Se sim, escolha o cadastro dele: a tela Atendimento mostrará só os atendimentos dele."
                }
              />
              <TextField
                name="password" label={editing ? "Nova senha" : "Senha"} type="password" autoComplete="new-password"
                required={!editing}
                hint={editing ? "Deixe em branco para manter a senha atual (mín. 8 caracteres)" : "Mínimo de 8 caracteres"}
              />
              <CheckboxField name="active" label="Usuário ativo" defaultChecked={editing?.active ?? true} />
            </FormGrid>
            <FormActions>
              <SubmitButton>Salvar</SubmitButton>
              <LinkButton href="/usuarios" variant="outline">Cancelar</LinkButton>
              {editing && editing.id !== me.id && (
                <span className="ml-auto">
                  <DeleteButton
                    action={deleteUser} id={editing.id}
                    message={`Excluir o usuário “${editing.name}”? Ele perde o acesso ao sistema. Quem já registrou evolução ou situação de atendimento não pode ser excluído (desative-o).`}
                  >
                    Excluir usuário
                  </DeleteButton>
                </span>
              )}
              {editing && editing.id === me.id && (
                <span className="ml-auto text-xs text-muted">Você não pode excluir o próprio usuário.</span>
              )}
            </FormActions>
          </ActionForm>
        </Card>
      )}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Nome</th><th>E-mail</th><th>Nível</th><th>Perfil de acesso</th><th>Profissional</th><th>Situação</th><th>Último acesso</th><th /></tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td className="font-medium">
                  <Link href={`/usuarios?edit=${u.id}`} className="text-brand-800 hover:underline">{u.name}</Link>{" "}
                  {u.id === me.id && <span className="text-xs text-muted">(você)</span>}
                </td>
                <td>{u.email}</td>
                <td>{userRoleLabels[u.role]}</td>
                <td>
                  {u.role === "ADMIN" ? (
                    <span className="text-muted">Acesso total</span>
                  ) : u.accessProfile ? (
                    u.accessProfile.name
                  ) : (
                    <span className="text-muted">Sem perfil</span>
                  )}
                </td>
                <td>{u.professional?.name ?? <span className="text-muted">—</span>}</td>
                <td>{u.active ? <Badge tone="green">Ativo</Badge> : <Badge>Inativo</Badge>}</td>
                <td className="whitespace-nowrap text-muted">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "—"}</td>
                <td className="whitespace-nowrap text-right">
                  <Link href={`/usuarios?edit=${u.id}`} className="text-sm text-brand-700 hover:underline">Editar</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
