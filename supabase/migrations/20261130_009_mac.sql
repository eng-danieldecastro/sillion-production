-- MAC sem digitação (pedido de Dan, 30/11/2026)
-- mac_transferencia: o operador cola o MAC no site (notebook) e o app do celular preenche o campo sozinho.
create table if not exists public.mac_transferencia (
  id bigserial primary key,
  usuario_id uuid not null default auth.uid() references public.perfis(id) on delete cascade,
  mac text not null check (mac ~ '^[0-9A-F]{2}(:[0-9A-F]{2}){5}$'),
  criado_em timestamptz not null default now(),
  usado_em timestamptz
);
create index if not exists mac_transferencia_usuario on public.mac_transferencia (usuario_id, criado_em desc);
alter table public.mac_transferencia enable row level security;
create policy mac_transf_inserir on public.mac_transferencia for insert to authenticated with check (usuario_id = auth.uid() and public.eh_ativo());
create policy mac_transf_ler on public.mac_transferencia for select to authenticated using (usuario_id = auth.uid());
create policy mac_transf_usar on public.mac_transferencia for update to authenticated using (usuario_id = auth.uid()) with check (usuario_id = auth.uid());

-- MAC já registrado para um ID de placa (histórico da planilha e respostas do app). Mais recente primeiro.
create or replace function public.mac_por_id(p_id text) returns text
language sql stable security definer set search_path = public as $$
  with alvo as (select regexp_replace(coalesce(p_id, ''), '\D', '', 'g') id),
  hist as (
    select upper(regexp_replace(b.linha->>4, '[^0-9A-Fa-f]', '', 'g')) mac, public.dia_carimbo(b.linha->>0) d
    from backup_linhas b, alvo
    where public.eh_ativo() and length(alvo.id) >= 4 and b.aba = 'Registro_Placas_Danificadas' and b.removida_em is null
      and regexp_replace(b.linha->>3, '\D', '', 'g') = alvo.id
    union all
    select upper(regexp_replace(r.dados->>'mac', '[^0-9A-Fa-f]', '', 'g')), r.preenchido_em::date
    from respostas r, alvo
    where public.eh_ativo() and length(alvo.id) >= 4 and r.formulario = 'placas_danificadas'
      and regexp_replace(coalesce(r.dados->>'id_rastr', ''), '\D', '', 'g') = alvo.id
  )
  select regexp_replace(mac, '(..)(?!$)', '\1:', 'g') from hist where length(mac) = 12 order by d desc nulls last limit 1 $$;
revoke all on function public.mac_por_id(text) from public, anon;
grant execute on function public.mac_por_id(text) to authenticated;
