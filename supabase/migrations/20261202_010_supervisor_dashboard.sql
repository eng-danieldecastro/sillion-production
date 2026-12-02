-- Perfil intermediário "supervisor": vê o dashboard completo do site, não mexe em usuários.
alter table public.perfis drop constraint if exists perfis_papel_check;
alter table public.perfis add constraint perfis_papel_check check (papel in ('admin', 'supervisor', 'operador'));

create or replace function public.ve_dashboard_completo() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis where id = auth.uid() and ativo and papel in ('admin', 'supervisor'))
$$;

-- Dados do dashboard de STD (triagem, manutenção e RST_Mini), só as colunas usadas.
create or replace function public.dash_std() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.ve_dashboard_completo() then raise exception 'sem permissão'; end if;
  select jsonb_build_object(
    'triagem', coalesce((select jsonb_agg(jsonb_build_array(linha->>0, linha->>1, linha->>2, linha->>3, linha->>4, linha->>5, linha->>6, linha->>7, linha->>8, linha->>9) order by id)
      from backup_linhas where aba = 'Registro_Placas_Danificadas' and removida_em is null and linha->>0 ~ '^\d'), '[]'::jsonb),
    'manutencao', coalesce((select jsonb_agg(jsonb_build_array(linha->>0, linha->>1, linha->>2, linha->>3, linha->>4, linha->>5) order by id)
      from backup_linhas where aba = 'Registro_Placas_Manutencao' and removida_em is null and linha->>0 ~ '^\d'), '[]'::jsonb),
    'rst', coalesce((select jsonb_agg(jsonb_build_array(linha->>0, linha->>1, linha->>2, linha->>3, linha->>4, linha->>5, linha->>6, linha->>7) order by id)
      from backup_linhas where aba = 'RST_Mini' and removida_em is null and linha->>0 ~ '^\d'), '[]'::jsonb),
    'nomes', coalesce((select jsonb_object_agg(lower(email_sillion), nome) from perfis where email_sillion is not null), '{}'::jsonb),
    'atualizado_em', (select max(visto_ultimo_em) from backup_linhas where aba in ('Registro_Placas_Danificadas', 'Registro_Placas_Manutencao'))
  ) into r;
  return r;
end $$;
revoke all on function public.dash_std() from public, anon;
grant execute on function public.dash_std() to authenticated;
grant execute on function public.ve_dashboard_completo() to authenticated;
