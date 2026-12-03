-- Sleva u fáze cenové nabídky: v procentech, nebo pevnou částkou v Kč. Kancelář chce
-- klientovi u jednotlivé fáze ukázat původní cenu, slevu a cenu po slevě (PDF), a součet
-- nabídky i faktura z nabídky mají počítat s cenou po slevě.
--
-- Cena po slevě je generovaný sloupec — PDF, součet, faktura i MCP čtou jedno číslo a nikde
-- se výpočet neopakuje. Zaokrouhluje se na celé koruny, nabídky jsou v celých částkách („49 500,-“).

-- ---------------------------------------------------------------------------
-- 1. Sloupce slevy
-- ---------------------------------------------------------------------------
-- sleva_typ null = bez slevy (hodnota se pak ignoruje). Sleva v Kč vyšší než cena by dala
-- zápornou cenu — greatest(…, 0) ji srazí na nulu; formulář ani MCP ji ale nedovolí uložit.

alter table public.quote_phases
  add column if not exists sleva_typ text check (sleva_typ in ('procento', 'castka')),
  add column if not exists sleva_hodnota numeric(12,2) not null default 0 check (sleva_hodnota >= 0),
  add constraint quote_phases_sleva_procento_max check (sleva_typ is distinct from 'procento' or sleva_hodnota <= 100),
  -- Sleva v Kč jen v celých korunách — i při zápisu mimo formulář (MCP create_record/update_record),
  -- jinak by na faktuře stálo „sleva 0 Kč“ a odečetlo se 0,40.
  add constraint quote_phases_sleva_castka_cela check (sleva_typ is distinct from 'castka' or sleva_hodnota = round(sleva_hodnota));

alter table public.quote_phases
  add column if not exists cena_po_sleve numeric(12,2) generated always as (
    case sleva_typ
      when 'procento' then round(cena * (100 - sleva_hodnota) / 100, 0)
      when 'castka' then greatest(cena - sleva_hodnota, 0)
      else cena
    end
  ) stored;

-- ---------------------------------------------------------------------------
-- 2. Součet nabídky = položky + fáze po slevě
-- ---------------------------------------------------------------------------
-- Celé tělo z 20261118120000_quote_phases_and_supplier_profiles.sql, jen sum(cena) →
-- sum(cena_po_sleve). Stávající nabídky slevu nemají, jejich součty se nemění.

create or replace function public.trg_recalc_quote_totals_with_phases()
returns trigger language plpgsql security invoker set search_path = public as $$
declare
  v_quote_id uuid := coalesce(new.quote_id, old.quote_id);
  v_subtotal numeric;
  v_vat_rate numeric;
begin
  select coalesce((select sum(line_total) from public.quote_items where quote_id = v_quote_id), 0)
       + coalesce((select sum(cena_po_sleve) from public.quote_phases where quote_id = v_quote_id), 0)
    into v_subtotal;
  select vat_rate into v_vat_rate from public.quotes where id = v_quote_id;

  update public.quotes
    set subtotal = v_subtotal,
        vat_amount = round(v_subtotal * coalesce(v_vat_rate, 0) / 100, 2),
        total = v_subtotal + round(v_subtotal * coalesce(v_vat_rate, 0) / 100, 2)
    where id = v_quote_id;
  return null;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Faktura z nabídky — fáze za cenu po slevě
-- ---------------------------------------------------------------------------
-- Celé tělo z 20261118120000_quote_phases_and_supplier_profiles.sql. Změna jen v kopírování
-- fází: cena po slevě a do názvu položky „(sleva 10 %)“ / „(sleva 5 000 Kč)“, ať je na faktuře
-- vidět, proč se částka liší od ceníku.

create or replace function public.generate_invoice_from_quote(p_quote_id uuid, p_item_ids uuid[] default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_quote public.quotes%rowtype;
  v_org_payer boolean;
  v_org_rate numeric;
  v_vat_rate numeric;
  v_invoice_id uuid;
  v_found int;
  v_phase_count int;
begin
  select * into v_quote from public.quotes where id = p_quote_id;
  if not found then
    raise exception 'Nabídka nenalezena.' using errcode = 'P0002';
  end if;

  select count(*) into v_phase_count from public.quote_phases where quote_id = p_quote_id;

  -- Prázdný výběr by vytvořil prázdnou fakturu se spotřebovaným číslem z řady.
  if p_item_ids is not null and cardinality(p_item_ids) = 0 and v_phase_count = 0 then
    raise exception 'Vyberte alespoň jednu položku k fakturaci.' using errcode = 'P0002';
  end if;
  if v_phase_count = 0 and not exists (select 1 from public.quote_items where quote_id = p_quote_id) then
    raise exception 'Nabídka nemá žádné fáze ani položky — není co fakturovat.' using errcode = 'P0002';
  end if;

  -- Položka smazaná mezitím v jiném okně by jinak tiše vypadla a faktura by vznikla bez ní.
  if p_item_ids is not null and cardinality(p_item_ids) > 0 then
    select count(*) into v_found from public.quote_items
      where quote_id = p_quote_id and id = any(p_item_ids);
    if v_found <> cardinality(array(select distinct unnest(p_item_ids))) then
      raise exception 'Některé vybrané položky už v nabídce nejsou. Obnovte stránku a vyberte je znovu.'
        using errcode = 'P0002';
    end if;
  end if;

  select o.je_platce_dph, o.default_vat_rate into v_org_payer, v_org_rate
    from public.organizations o where o.id = v_quote.organization_id;
  v_vat_rate := case when v_quote.je_platce_dph = coalesce(v_org_payer, false)
                     then v_quote.vat_rate else v_org_rate end;

  insert into public.invoices (name, quote_id, project_id, contact_id, odberatel_je_firma, vat_rate, note)
    values (v_quote.name, p_quote_id, v_quote.project_id, v_quote.contact_id,
            v_quote.odberatel_je_firma, v_vat_rate, v_quote.note)
    returning id into v_invoice_id;

  -- Formát čísla v názvu bez závislosti na locale serveru: „12,5 %“, „5 000 Kč“ (sleva v Kč
  -- je vždy celá koruna, formulář i MCP ji zaokrouhlí).
  insert into public.invoice_items (invoice_id, name, quantity, unit, unit_price, sort_order)
    select v_invoice_id,
           qp.nazev || case
             when qp.sleva_typ = 'procento' and qp.sleva_hodnota > 0
               then ' (sleva ' || replace(trim_scale(qp.sleva_hodnota)::text, '.', ',') || ' %)'
             when qp.sleva_typ = 'castka' and qp.sleva_hodnota > 0
               then ' (sleva ' || regexp_replace(round(qp.sleva_hodnota)::text, '(\d)(?=(\d{3})+$)', '\1 ', 'g') || ' Kč)'
             else ''
           end,
           1, 'ks', qp.cena_po_sleve, qp.sort_order
      from public.quote_phases qp
      where qp.quote_id = p_quote_id
      order by qp.sort_order;

  insert into public.invoice_items (invoice_id, name, quantity, unit, unit_price, sort_order)
    select v_invoice_id, qi.name, qi.quantity, qi.unit, qi.unit_price, 1000 + qi.sort_order
      from public.quote_items qi
      where qi.quote_id = p_quote_id and (p_item_ids is null or qi.id = any(p_item_ids))
      order by qi.sort_order;

  return v_invoice_id;
end $$;
