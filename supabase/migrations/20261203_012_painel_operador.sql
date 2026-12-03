-- Painel do operador mais informativo (pedido de Dan, 03/12/2026; escolheu "Os 5 itens da proposta")
-- Todos passam a receber: variação vs período anterior, série de 30 dias, falhas e componentes mais comuns.
-- Novos: "meu" (o que o próprio usuário registrou, pelo e-mail da planilha) e "fila" (placas STD com falha
-- ainda sem manutenção do mesmo MAC depois da triagem, mesma regra do dashboard do site, tolerância de 2 h).
-- Fornecedores por empresa e câmeras a reparar continuam só para o administrador.
create or replace function public.painel_resumo(p_inicio date, p_fim date)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_admin boolean := public.eh_admin();
  v_email text := (select lower(trim(email_sillion)) from perfis where id = auth.uid());
  v_dias int := greatest(p_fim - p_inicio + 1, 1);
  v_ant_ini date := p_inicio - v_dias;
  v_ant_fim date := p_inicio - 1;
  v_serie_ini date := p_fim - 29;
  r jsonb;
begin
  if not public.eh_ativo() then raise exception 'acesso negado'; end if;
  if not public.ve_dashboard() then raise exception 'dashboard não liberado'; end if;

  with base as (
    select substr(aba, length(public.prefixo_dash()) + 1) aba, linha, public.dia_carimbo(linha->>0) d,
           lower(trim(coalesce(linha->>1, ''))) email
    from backup_linhas
    where removida_em is null
      and aba in (select public.prefixo_dash() || x from unnest(array['Registro_Placas_Danificadas','Registro_Placas_Manutencao','Registro_Geral_Streamax','Menutencoes_Streamax','Insumos']) x)
  ),
  std as (
    select d, email, array(select trim(x) from unnest(string_to_array(coalesce(linha->>5,''), ',')) x where trim(x) <> '') falhas
    from base where aba = 'Registro_Placas_Danificadas'
  ),
  stdm as (
    select d, email, array(select trim(x) from unnest(string_to_array(coalesce(linha->>3,''), ',')) x where trim(x) <> '') comps
    from base where aba = 'Registro_Placas_Manutencao'
  ),
  stx as (
    select d, email,
      array(select trim(x) from unnest(string_to_array(coalesce(linha->>4,''), ',')) x where trim(x) <> '') falhas,
      array(select trim(x) from unnest(string_to_array(coalesce(linha->>7,''), ',')) x where trim(x) <> '' and upper(trim(x)) <> 'NENHUM') comps
    from base where aba = 'Registro_Geral_Streamax'
  ),
  stxm as (select d, email from base where aba = 'Menutencoes_Streamax'),
  ins as (select d from base where aba = 'Insumos'),
  std2 as (select d, email, falhas, exists (select 1 from unnest(falhas) f where upper(f) <> 'SEM FALHA') prob from std),
  stx2 as (select d, email, falhas, comps, exists (select 1 from unnest(falhas) f where upper(f) <> 'SEM FALHA') prob from stx),
  cards as (
    select
      jsonb_build_object(
        'triagens',     (select count(*) from std2 where d between p_inicio and p_fim),
        'com_problema', (select count(*) from std2 where prob and d between p_inicio and p_fim),
        'manutencoes',  (select count(*) from stdm where d between p_inicio and p_fim)
      ) std_atual,
      jsonb_build_object(
        'triagens',     (select count(*) from std2 where d between v_ant_ini and v_ant_fim),
        'com_problema', (select count(*) from std2 where prob and d between v_ant_ini and v_ant_fim),
        'manutencoes',  (select count(*) from stdm where d between v_ant_ini and v_ant_fim)
      ) std_ant,
      jsonb_build_object(
        'entradas',     (select count(*) from ins where d between p_inicio and p_fim),
        'triagens',     (select count(*) from stx2 where d between p_inicio and p_fim),
        'com_problema', (select count(*) from stx2 where prob and d between p_inicio and p_fim),
        'manutencoes',  (select count(*) from stx2 where cardinality(comps) > 0 and d between p_inicio and p_fim)
                      + (select count(*) from stxm where d between p_inicio and p_fim)
      ) stx_atual,
      jsonb_build_object(
        'entradas',     (select count(*) from ins where d between v_ant_ini and v_ant_fim),
        'triagens',     (select count(*) from stx2 where d between v_ant_ini and v_ant_fim),
        'com_problema', (select count(*) from stx2 where prob and d between v_ant_ini and v_ant_fim),
        'manutencoes',  (select count(*) from stx2 where cardinality(comps) > 0 and d between v_ant_ini and v_ant_fim)
                      + (select count(*) from stxm where d between v_ant_ini and v_ant_fim)
      ) stx_ant,
      jsonb_build_object(
        'triagens',        (select count(*) from std2 where email = v_email and d between p_inicio and p_fim),
        'com_problema',    (select count(*) from std2 where email = v_email and prob and d between p_inicio and p_fim),
        'manutencoes',     (select count(*) from stdm where email = v_email and d between p_inicio and p_fim),
        'stx_triagens',    (select count(*) from stx2 where email = v_email and d between p_inicio and p_fim),
        'stx_manutencoes', (select count(*) from stx2 where email = v_email and cardinality(comps) > 0 and d between p_inicio and p_fim)
                         + (select count(*) from stxm where email = v_email and d between p_inicio and p_fim)
      ) meu_atual,
      jsonb_build_object(
        'triagens',        (select count(*) from std2 where email = v_email and d between v_ant_ini and v_ant_fim),
        'manutencoes',     (select count(*) from stdm where email = v_email and d between v_ant_ini and v_ant_fim),
        'stx_triagens',    (select count(*) from stx2 where email = v_email and d between v_ant_ini and v_ant_fim),
        'stx_manutencoes', (select count(*) from stx2 where email = v_email and cardinality(comps) > 0 and d between v_ant_ini and v_ant_fim)
                         + (select count(*) from stxm where email = v_email and d between v_ant_ini and v_ant_fim)
      ) meu_ant
  ),
  -- Fila da manutenção: toda a história, não só o período
  tri as (
    select public.dia_carimbo(linha->>0) d,
      to_timestamp(substring(linha->>0 from '^\d{1,2}/\d{1,2}/\d{4} \d{1,2}:\d{2}:\d{2}'), 'DD/MM/YYYY HH24:MI:SS') ts,
      upper(regexp_replace(coalesce(linha->>4, ''), '[^0-9A-Fa-f]', '', 'g')) mac,
      exists (select 1 from unnest(string_to_array(coalesce(linha->>5, ''), ',')) f where trim(f) <> '' and upper(trim(f)) <> 'SEM FALHA') falha
    from base where aba = 'Registro_Placas_Danificadas' and linha->>0 ~ '^\d{1,2}/\d{1,2}/\d{4} \d{1,2}:\d{2}:\d{2}'
  ),
  man as (
    select to_timestamp(substring(linha->>0 from '^\d{1,2}/\d{1,2}/\d{4} \d{1,2}:\d{2}:\d{2}'), 'DD/MM/YYYY HH24:MI:SS') ts,
      upper(regexp_replace(coalesce(linha->>5, ''), '[^0-9A-Fa-f]', '', 'g')) mac
    from base where aba = 'Registro_Placas_Manutencao' and linha->>0 ~ '^\d{1,2}/\d{1,2}/\d{4} \d{1,2}:\d{2}:\d{2}'
  ),
  esp as (
    select t.d from tri t
    where t.falha and not (length(t.mac) = 12 and t.mac !~ '^(.)\1+$'
      and exists (select 1 from man m where m.mac = t.mac and m.ts >= t.ts - interval '2 hours'))
  ),
  fila as (
    select jsonb_build_object(
      'aguardando', count(*),
      'mais_antiga_dias', coalesce(max(current_date - d), 0),
      'media_dias', coalesce(round(avg(current_date - d)), 0),
      'ate_7_dias', count(*) filter (where current_date - d <= 7),
      'mais_de_30_dias', count(*) filter (where current_date - d > 30)
    ) j from esp
  ),
  gstd as (select * from public.grupos_opcoes('placas_danificadas', 'falha')),
  gcomp as (select * from public.grupos_opcoes('manutencao_placas', 'componente')),
  fstd as (
    select f, coalesce(g.grupo, 'Outros') grupo
    from std2 cross join lateral unnest(falhas) f left join gstd g on g.opcao = f
    where d between p_inicio and p_fim and upper(f) <> 'SEM FALHA'
  ),
  fstx as (
    select f from stx2 cross join lateral unnest(falhas) f
    where d between p_inicio and p_fim and upper(f) <> 'SEM FALHA'
  ),
  cstd as (
    select c, coalesce(g.grupo, 'Outros') grupo
    from stdm cross join lateral unnest(comps) c left join gcomp g on g.opcao = c
    where d between p_inicio and p_fim
  ),
  dias as (select generate_series(v_serie_ini, p_fim, interval '1 day')::date dia),
  serie as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'dia', dia,
      'std', (select count(*) from std2 where d = dia),
      'stx', (select count(*) from ins where d = dia),
      'prob', (select count(*) from std2 where d = dia and prob) + (select count(*) from stx2 where d = dia and prob)
    ) order by dia), '[]'::jsonb) j from dias
  )
  select jsonb_build_object(
    'admin', v_admin,
    'periodo', jsonb_build_object('inicio', p_inicio, 'fim', p_fim, 'anterior_inicio', v_ant_ini, 'anterior_fim', v_ant_fim),
    'dados_ate', (select max(executado_em) from backup_execucoes),
    'std', c.std_atual,
    'streamax', c.stx_atual,
    'meu', c.meu_atual,
    'fila', (select j from fila),
    'anterior', jsonb_build_object('std', c.std_ant, 'streamax', c.stx_ant, 'meu', c.meu_ant),
    'serie', (select j from serie),
    'std_grupos', (select coalesce(jsonb_object_agg(grupo, n), '{}'::jsonb) from (select grupo, count(*) n from fstd group by grupo) x),
    'std_top', (select coalesce(jsonb_agg(jsonb_build_object('nome', f, 'grupo', grupo, 'n', n) order by n desc, f), '[]'::jsonb)
                from (select f, grupo, count(*) n from fstd group by f, grupo order by n desc, f limit 6) x),
    'stx_top', (select coalesce(jsonb_agg(jsonb_build_object('nome', f, 'n', n) order by n desc, f), '[]'::jsonb)
                from (select f, count(*) n from fstx group by f order by n desc, f limit 6) x),
    'comp_grupos', (select coalesce(jsonb_object_agg(grupo, n), '{}'::jsonb) from (select grupo, count(*) n from cstd group by grupo) x),
    'comp_top', (select coalesce(jsonb_agg(jsonb_build_object('nome', c, 'grupo', grupo, 'n', n) order by n desc, c), '[]'::jsonb)
                 from (select c, grupo, count(*) n from cstd group by c, grupo order by n desc, c limit 6) x),
    'cameras', (select (case when v_admin then dados else dados - 'a_reparar' - 'aguardando_pecas' end) - 'reparos_por_dia'
                  || jsonb_build_object(
                  'reparos_periodo', (select coalesce(sum(value::int), 0) from jsonb_each_text(dados->'reparos_por_dia') where key::date between p_inicio and p_fim),
                  'atualizado_em', atualizado_em)
                from painel_externo where chave = 'cameras'),
    'fornecedor', (select (case when v_admin then dados else dados - 'por_fornecedor' end) || jsonb_build_object('atualizado_em', atualizado_em)
                   from painel_externo where chave = 'fornecedores')
  )
  into r
  from cards c;
  return r;
end $$;
