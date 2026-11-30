-- Conferência App x Forms (piloto a partir de 30/11/2026)
-- forms_linhas: linhas das planilhas antigas (Google Forms) desde o início da conferência,
--   enviadas pelo Apps Script a cada 30 min. aba = aba de destino (formularios.aba_planilha).
-- palavras_causa: palavras-chave de cada submotivo, procuradas nos comentários do Forms.
create table if not exists public.forms_linhas (
  id bigserial primary key,
  aba text not null,
  hash text not null,
  carimbo text not null,
  linha jsonb not null,
  visto_primeiro_em timestamptz not null default now(),
  visto_ultimo_em timestamptz not null default now(),
  removida_em timestamptz,
  unique (aba, hash)
);
create table if not exists public.forms_cabecalhos (
  aba text primary key,
  colunas jsonb not null,
  atualizado_em timestamptz not null default now()
);
create table if not exists public.palavras_causa (
  formulario text not null,
  falha text not null,
  submotivo text not null,
  palavras text[] not null default '{}',
  atualizado_em timestamptz not null default now(),
  primary key (formulario, falha, submotivo)
);
alter table public.forms_linhas enable row level security;
alter table public.forms_cabecalhos enable row level security;
alter table public.palavras_causa enable row level security;
create policy forms_linhas_admin_le on public.forms_linhas for select to authenticated using (public.eh_admin());
create policy forms_cab_admin_le on public.forms_cabecalhos for select to authenticated using (public.eh_admin());
create policy palavras_admin_tudo on public.palavras_causa for all to authenticated using (public.eh_admin()) with check (public.eh_admin());
