-- ABF SMART PRO — real billing schema for Abu Fatima Car Accessories, Barka.
-- Run once in Supabase Dashboard > SQL Editor. Safe to re-run (idempotent-ish).
-- Access: ONLY these two authenticated emails can read/write billing data.
--   abufathimaoman@gmail.com, abf.barka@gmail.com
-- Public sign-up must ALSO be disabled in Auth settings (see SETUP-BILLING.md).

create extension if not exists pgcrypto;

-- ---------- staff gate ----------
create or replace function public.is_allowed_staff()
returns boolean
language sql stable
as $$
  select coalesce(lower(auth.jwt() ->> 'email'), '') in
         ('abufathimaoman@gmail.com', 'abf.barka@gmail.com');
$$;

-- ---------- tables ----------
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  phone text,
  vehicle text,
  notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  name text not null check (length(trim(name)) > 0),
  category text,
  quantity integer not null default 0 check (quantity >= 0),
  price_omr numeric(12,3) not null default 0 check (price_omr >= 0),
  is_service boolean not null default false,
  low_stock_threshold integer not null default 3 check (low_stock_threshold >= 0),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.invoice_counters (
  year integer primary key,
  last_number integer not null default 0
);

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_number text unique,               -- ABF-YYYY-000001, set on issue
  customer_id uuid references public.customers(id) on delete restrict,
  status text not null default 'draft'
    check (status in ('draft','unpaid','partially_paid','paid','voided')),
  issue_date date,
  total_omr numeric(12,3) not null default 0 check (total_omr >= 0),
  paid_omr numeric(12,3) not null default 0 check (paid_omr >= 0),
  notes text,
  issued_at timestamptz,
  voided_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  product_id uuid references public.products(id) on delete restrict,
  description text not null,
  quantity numeric(12,3) not null check (quantity > 0),
  unit_price_omr numeric(12,3) not null check (unit_price_omr >= 0),
  line_total_omr numeric(12,3) generated always as (round(quantity * unit_price_omr, 3)) stored,
  created_at timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  amount_omr numeric(12,3) not null check (amount_omr > 0),
  method text not null check (method in ('cash','bank_transfer','card','other')),
  paid_on date not null default current_date,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  category text,
  description text not null check (length(trim(description)) > 0),
  amount_omr numeric(12,3) not null check (amount_omr >= 0),
  expense_date date not null default current_date,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete restrict,
  invoice_id uuid references public.invoices(id) on delete set null,
  quantity_change integer not null check (quantity_change <> 0),
  reason text not null,                     -- 'invoice_issue' | 'invoice_void' | 'manual_adjustment' | 'opening_stock'
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create index if not exists idx_invoices_status_date on public.invoices(status, issue_date desc);
create index if not exists idx_invoices_customer on public.invoices(customer_id);
create index if not exists idx_invoice_items_invoice on public.invoice_items(invoice_id);
create index if not exists idx_payments_invoice on public.payments(invoice_id);
create index if not exists idx_expenses_date on public.expenses(expense_date desc);
create index if not exists idx_stock_movements_product on public.stock_movements(product_id, created_at desc);
create index if not exists idx_customers_name on public.customers(lower(name));
create index if not exists idx_products_name on public.products(lower(name));

-- ---------- updated_at ----------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

do $$
declare t text;
begin
  foreach t in array array['customers','products','invoices','expenses'] loop
    execute format('drop trigger if exists trg_touch_%I on public.%I', t, t);
    execute format('create trigger trg_touch_%I before update on public.%I
                    for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;

-- ---------- row level security: allowed staff only ----------
do $$
declare t text;
begin
  foreach t in array array['customers','products','invoices','invoice_items',
                           'payments','expenses','stock_movements','invoice_counters'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists staff_all on public.%I', t);
    execute format('create policy staff_all on public.%I
                    for all to authenticated
                    using (public.is_allowed_staff())
                    with check (public.is_allowed_staff())', t);
  end loop;
end $$;

-- ---------- helpers (security definer, but staff-checked) ----------
create or replace function public.next_invoice_number()
returns text
language plpgsql security definer set search_path = public
as $$
declare y integer := extract(year from current_date)::integer; n integer;
begin
  if not public.is_allowed_staff() then raise exception 'not allowed'; end if;
  insert into public.invoice_counters(year, last_number) values (y, 1)
    on conflict (year) do update set last_number = public.invoice_counters.last_number + 1
    returning last_number into n;
  return 'ABF-' || y || '-' || lpad(n::text, 6, '0');
end $$;

create or replace function public.deduct_stock_for_invoice(p_invoice_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  for r in
    select ii.product_id, sum(ii.quantity) as qty
    from public.invoice_items ii
    join public.products p on p.id = ii.product_id
    where ii.invoice_id = p_invoice_id and ii.product_id is not null and not p.is_service
    group by ii.product_id
  loop
    if r.qty <> floor(r.qty) then
      raise exception 'stock quantity must be a whole number for product %', r.product_id;
    end if;
    update public.products
       set quantity = quantity - r.qty::integer
     where id = r.product_id and quantity >= r.qty;
    if not found then
      raise exception 'not enough stock for product %', r.product_id;
    end if;
    insert into public.stock_movements(product_id, invoice_id, quantity_change, reason)
    values (r.product_id, p_invoice_id, -r.qty::integer, 'invoice_issue');
  end loop;
end $$;

-- ---------- RPC: create invoice (draft or issued) ----------
-- p_items: [{"product_id": uuid|null, "description": text, "quantity": n, "unit_price_omr": n}, ...]
create or replace function public.create_invoice(
  p_customer_id uuid, p_items jsonb, p_issue boolean default false, p_notes text default null)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare v_id uuid; v_total numeric(12,3); item jsonb;
begin
  if not public.is_allowed_staff() then raise exception 'not allowed'; end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'invoice needs at least one item';
  end if;

  insert into public.invoices(customer_id, status, notes)
  values (p_customer_id, 'draft', p_notes) returning id into v_id;

  for item in select * from jsonb_array_elements(p_items) loop
    insert into public.invoice_items(invoice_id, product_id, description, quantity, unit_price_omr)
    values (v_id,
            nullif(item ->> 'product_id','')::uuid,
            coalesce(nullif(trim(item ->> 'description'),''), 'Item'),
            (item ->> 'quantity')::numeric,
            (item ->> 'unit_price_omr')::numeric);
  end loop;

  select coalesce(sum(line_total_omr),0) into v_total
    from public.invoice_items where invoice_id = v_id;
  update public.invoices set total_omr = v_total where id = v_id;

  if p_issue then perform public.issue_invoice(v_id); end if;
  return v_id;
end $$;

-- ---------- RPC: issue a draft (assigns number, deducts stock) ----------
create or replace function public.issue_invoice(p_invoice_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_status text;
begin
  if not public.is_allowed_staff() then raise exception 'not allowed'; end if;
  select status into v_status from public.invoices where id = p_invoice_id for update;
  if v_status is null then raise exception 'invoice not found'; end if;
  if v_status <> 'draft' then raise exception 'only a draft invoice can be issued'; end if;

  perform public.deduct_stock_for_invoice(p_invoice_id);
  update public.invoices
     set status = 'unpaid',
         invoice_number = public.next_invoice_number(),
         issue_date = current_date,
         issued_at = now()
   where id = p_invoice_id;
end $$;

-- ---------- RPC: void (restores stock if it was issued) ----------
create or replace function public.void_invoice(p_invoice_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_status text; r record;
begin
  if not public.is_allowed_staff() then raise exception 'not allowed'; end if;
  select status into v_status from public.invoices where id = p_invoice_id for update;
  if v_status is null then raise exception 'invoice not found'; end if;
  if v_status = 'voided' then raise exception 'invoice already voided'; end if;

  if v_status <> 'draft' then
    for r in select product_id, quantity_change from public.stock_movements
              where invoice_id = p_invoice_id and reason = 'invoice_issue'
    loop
      update public.products set quantity = quantity - r.quantity_change
       where id = r.product_id;
      insert into public.stock_movements(product_id, invoice_id, quantity_change, reason)
      values (r.product_id, p_invoice_id, -r.quantity_change, 'invoice_void');
    end loop;
  end if;

  update public.invoices set status = 'voided', voided_at = now() where id = p_invoice_id;
end $$;

-- ---------- RPC: record payment ----------
create or replace function public.record_payment(
  p_invoice_id uuid, p_amount numeric, p_method text,
  p_paid_on date default current_date, p_note text default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare v record; v_paid numeric(12,3);
begin
  if not public.is_allowed_staff() then raise exception 'not allowed'; end if;
  select * into v from public.invoices where id = p_invoice_id for update;
  if v is null then raise exception 'invoice not found'; end if;
  if v.status in ('draft','voided') then
    raise exception 'cannot take payment on a % invoice', v.status;
  end if;
  if p_amount <= 0 then raise exception 'payment amount must be positive'; end if;
  if v.paid_omr + p_amount > v.total_omr then
    raise exception 'payment exceeds balance (balance OMR %)', (v.total_omr - v.paid_omr);
  end if;

  insert into public.payments(invoice_id, amount_omr, method, paid_on, note)
  values (p_invoice_id, p_amount, p_method, coalesce(p_paid_on, current_date), p_note);

  v_paid := v.paid_omr + p_amount;
  update public.invoices
     set paid_omr = v_paid,
         status = case when v_paid >= total_omr then 'paid' else 'partially_paid' end
   where id = p_invoice_id;
end $$;

-- ---------- RPC: manual stock adjustment ----------
create or replace function public.adjust_stock(
  p_product_id uuid, p_change integer, p_reason text default 'manual_adjustment')
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_allowed_staff() then raise exception 'not allowed'; end if;
  if p_change = 0 then raise exception 'change cannot be zero'; end if;
  update public.products set quantity = quantity + p_change
   where id = p_product_id and quantity + p_change >= 0;
  if not found then raise exception 'adjustment would make stock negative or product missing'; end if;
  insert into public.stock_movements(product_id, quantity_change, reason)
  values (p_product_id, p_change, coalesce(nullif(trim(p_reason),''),'manual_adjustment'));
end $$;

-- ---------- grants: authenticated only, never anon ----------
revoke all on function public.next_invoice_number() from public, anon;
revoke all on function public.deduct_stock_for_invoice(uuid) from public, anon, authenticated;
revoke all on function public.create_invoice(uuid, jsonb, boolean, text) from public, anon;
revoke all on function public.issue_invoice(uuid) from public, anon;
revoke all on function public.void_invoice(uuid) from public, anon;
revoke all on function public.record_payment(uuid, numeric, text, date, text) from public, anon;
revoke all on function public.adjust_stock(uuid, integer, text) from public, anon;
grant execute on function public.create_invoice(uuid, jsonb, boolean, text) to authenticated;
grant execute on function public.issue_invoice(uuid) to authenticated;
grant execute on function public.void_invoice(uuid) to authenticated;
grant execute on function public.record_payment(uuid, numeric, text, date, text) to authenticated;
grant execute on function public.adjust_stock(uuid, integer, text) to authenticated;
