-- Permissões por usuário (pedido de Dan, 30/11/2026):
--  produtos: quais formulários a pessoa vê e responde (std = Triagem/Manutenção de STD e RST_MINI;
--            streamax = Triagem e Manutenção de Streamax e Movimentação)
--  canais:   onde pode responder (app = aplicativo no celular; site = navegador)
--  ver_dashboard: se vê o painel de produção
alter table public.perfis
  add column if not exists produtos text[] not null default '{std,streamax}',
  add column if not exists canais text[] not null default '{app,site}',
  add column if not exists ver_dashboard boolean not null default true;
alter table public.formularios add column if not exists produto text;
update public.formularios set produto = 'std' where slug in ('placas_danificadas','manutencao_placas','rst_mini');
update public.formularios set produto = 'streamax' where slug in ('streamax_geral','insumos');
alter table public.respostas add column if not exists canal text not null default 'app' check (canal in ('app','site'));

create or replace function public.pode_produto(p_produto text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis where id = auth.uid() and ativo
                 and (papel = 'admin' or p_produto = any(produtos))) $$;
create or replace function public.pode_responder(p_formulario text, p_canal text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis p join public.formularios f on f.slug = p_formulario
                 where p.id = auth.uid() and p.ativo
                   and (p.papel = 'admin' or (f.produto = any(p.produtos) and coalesce(p_canal, 'app') = any(p.canais)))) $$;
create or replace function public.ve_dashboard() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis where id = auth.uid() and ativo and (papel = 'admin' or ver_dashboard)) $$;
revoke all on function public.pode_produto(text), public.pode_responder(text, text), public.ve_dashboard() from public, anon;
grant execute on function public.pode_produto(text), public.pode_responder(text, text), public.ve_dashboard() to authenticated;

drop policy if exists formularios_ler on public.formularios;
create policy formularios_ler on public.formularios for select to authenticated using (public.pode_produto(produto));
drop policy if exists respostas_inserir on public.respostas;
create policy respostas_inserir on public.respostas for insert to authenticated
  with check (usuario_id = auth.uid() and public.pode_responder(formulario, canal));

-- Dashboard: só quem tem ver_dashboard (admin sempre)
do $$
declare d text; antes text := 'if not public.eh_ativo() then raise exception ''acesso negado''; end if;';
begin
  d := pg_get_functiondef('public.painel_resumo(date,date)'::regprocedure);
  if position('ve_dashboard' in d) = 0 then
    if position(antes in d) = 0 then raise exception 'trecho não encontrado em painel_resumo'; end if;
    d := replace(d, antes, antes || ' if not public.ve_dashboard() then raise exception ''dashboard não liberado''; end if;');
    execute d;
  end if;
end $$;
