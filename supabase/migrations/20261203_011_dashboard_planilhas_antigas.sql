-- Dashboards nas planilhas antigas durante o teste (decisão de Dan, 03/12/2026)
-- A Central Geral fica só com o que vem do app. O painel do app (painel_resumo), o dashboard do site
-- (dash_std) e a busca de MAC por ID (mac_por_id) passam a ler as abas "Antigas:<aba>", que o
-- Sincronizador envia lendo (só leitura) as planilhas dos Google Forms.
-- Para voltar a ler a Central Geral: create or replace function public.prefixo_dash() ... select ''::text

create or replace function public.prefixo_dash() returns text
language sql immutable as $$ select 'Antigas:'::text $$;
grant execute on function public.prefixo_dash() to authenticated;

do $mig$
declare
  d text; antes text;
begin
  -- dash_std
  d := pg_get_functiondef('public.dash_std()'::regprocedure); antes := d;
  d := replace(d, 'aba = ''Registro_Placas_Danificadas''', 'aba = public.prefixo_dash() || ''Registro_Placas_Danificadas''');
  d := replace(d, 'aba = ''Registro_Placas_Manutencao''', 'aba = public.prefixo_dash() || ''Registro_Placas_Manutencao''');
  d := replace(d, 'aba = ''RST_Mini''', 'aba = public.prefixo_dash() || ''RST_Mini''');
  d := replace(d, 'aba in (''Registro_Placas_Danificadas'', ''Registro_Placas_Manutencao'')',
                  'aba in (public.prefixo_dash() || ''Registro_Placas_Danificadas'', public.prefixo_dash() || ''Registro_Placas_Manutencao'')');
  if (length(d) - length(antes)) <> 5 * length('public.prefixo_dash() || ') then raise exception 'dash_std: trocas incompletas'; end if;
  execute d;

  -- mac_por_id (o histórico das planilhas + respostas do app)
  d := pg_get_functiondef('public.mac_por_id(text)'::regprocedure); antes := d;
  d := replace(d, 'b.aba = ''Registro_Placas_Danificadas''', 'b.aba = public.prefixo_dash() || ''Registro_Placas_Danificadas''');
  if d = antes then raise exception 'mac_por_id: troca não feita'; end if;
  execute d;

  -- painel_resumo: tira o prefixo no CTE base, o resto da função segue igual
  d := pg_get_functiondef('public.painel_resumo(date, date)'::regprocedure); antes := d;
  d := replace(d, 'select aba, linha, public.dia_carimbo(linha->>0) d',
                  'select substr(aba, length(public.prefixo_dash()) + 1) aba, linha, public.dia_carimbo(linha->>0) d');
  d := replace(d, 'and aba in (''Registro_Placas_Danificadas'',''Registro_Placas_Manutencao'',''Registro_Geral_Streamax'',''Menutencoes_Streamax'',''Insumos'')',
                  'and aba in (select public.prefixo_dash() || x from unnest(array[''Registro_Placas_Danificadas'',''Registro_Placas_Manutencao'',''Registro_Geral_Streamax'',''Menutencoes_Streamax'',''Insumos'']) x)');
  if position('substr(aba, length(public.prefixo_dash())' in d) = 0 or position('unnest(array[''Registro_Placas_Danificadas''' in d) = 0 then
    raise exception 'painel_resumo: trocas incompletas';
  end if;
  execute d;
end $mig$;
