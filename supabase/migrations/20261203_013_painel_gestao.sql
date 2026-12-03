-- Gestão dos dados com dados reais (pedido de Dan, 03/12/2026): substitui a aba "Simulação" do painel,
-- com as mesmas entradas (respostas no período, operadores ativos, média por dia, formulário mais usado,
-- respostas por dia, por formulário, por operador e opções mais registradas).
-- Lê as mesmas abas dos dashboards (prefixo_dash: durante o teste, as planilhas antigas). Só administrador.
create or replace function public.painel_gestao(p_inicio date, p_fim date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.eh_admin() then raise exception 'sem permissão'; end if;
  with mapa(slug, aba, col_chave, col_email) as (values
    ('placas_danificadas', 'Registro_Placas_Danificadas', 5, 1),
    ('manutencao_placas',  'Registro_Placas_Manutencao',  3, 1),
    ('streamax_geral',     'Registro_Geral_Streamax',     4, 1),
    ('rst_mini',           'RST_Mini',                    6, 1),
    ('insumos',            'Insumos',                     4, null)
  ),
  base as (
    select m.slug, public.dia_carimbo(b.linha->>0) d,
      case when m.col_email is null then '' else lower(trim(coalesce(b.linha->>m.col_email, ''))) end email,
      coalesce(b.linha->>m.col_chave, '') chave
    from mapa m
    join backup_linhas b on b.aba = public.prefixo_dash() || m.aba and b.removida_em is null
  ),
  per as (select * from base where d between p_inicio and p_fim),
  ops as (
    select email, count(*) n from per where email like '%@%' group by email
  ),
  opcoes as (
    select slug, trim(o) nome, count(*) n
    from per cross join lateral unnest(string_to_array(chave, ',')) o
    where trim(o) <> ''
    group by slug, trim(o)
  )
  select jsonb_build_object(
    'total', (select count(*) from per),
    'dias_com_registro', (select count(distinct d) from per),
    'por_dia', (select coalesce(jsonb_agg(jsonb_build_object('dia', d, 'n', n) order by d), '[]'::jsonb)
                from (select d, count(*) n from per group by d) x),
    'por_form', (select coalesce(jsonb_agg(jsonb_build_object('slug', m.slug, 'titulo', coalesce(f.titulo, m.slug),
                   'n', (select count(*) from per p where p.slug = m.slug)) order by m.slug), '[]'::jsonb)
                 from mapa m left join formularios f on f.slug = m.slug),
    'por_operador', (select coalesce(jsonb_agg(jsonb_build_object('email', o.email,
                       'nome', coalesce(pf.nome, initcap(replace(replace(split_part(o.email, '@', 1), '.', ' '), '_', ' '))),
                       'n', o.n) order by o.n desc), '[]'::jsonb)
                     from ops o left join perfis pf on lower(pf.email_sillion) = o.email),
    'top', (select coalesce(jsonb_object_agg(slug, lista), '{}'::jsonb) from (
              select slug, jsonb_agg(jsonb_build_object('nome', nome, 'n', n) order by n desc, nome) lista
              from (select *, row_number() over (partition by slug order by n desc, nome) rk from opcoes) z
              where rk <= 8 group by slug) t),
    'atualizado_em', (select max(executado_em) from backup_execucoes)
  ) into r;
  return r;
end $$;
revoke all on function public.painel_gestao(date, date) from public, anon;
grant execute on function public.painel_gestao(date, date) to authenticated;
