-- Storefront announcements and free-shipping promotions.
create table if not exists storefront_banners (
  id uuid primary key default gen_random_uuid(),
  message text not null check (length(trim(message)) between 1 and 240),
  active boolean not null default false,
  created_at timestamptz not null default now()
);

alter table storefront_banners enable row level security;

create table if not exists free_shipping_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{1,40}$'),
  active boolean not null default true,
  expires_at timestamptz,
  max_redemptions integer check (max_redemptions > 0),
  created_at timestamptz not null default now()
);

create table if not exists free_shipping_reservations (
  id uuid primary key,
  code_id uuid not null references free_shipping_codes(id),
  order_id uuid not null,
  status text not null default 'reserved' check (status in ('reserved', 'redeemed', 'released')),
  created_at timestamptz not null default now()
);

create index if not exists free_shipping_reservations_code_idx on free_shipping_reservations(code_id, status);
alter table free_shipping_codes enable row level security;
alter table free_shipping_reservations enable row level security;

-- Lock the code row to enforce the limit even when checkouts start concurrently.
create or replace function reserve_free_shipping(p_code text, p_order_id uuid, p_reservation_id uuid)
returns boolean language plpgsql security invoker as $$
declare
  selected_code free_shipping_codes%rowtype;
  used_count bigint;
begin
  select * into selected_code from free_shipping_codes
    where code = upper(trim(p_code)) for update;
  if not found or not selected_code.active or
     (selected_code.expires_at is not null and selected_code.expires_at <= now()) then
    return false;
  end if;
  select count(*) into used_count from free_shipping_reservations
    where code_id = selected_code.id and status in ('reserved', 'redeemed');
  if selected_code.max_redemptions is not null and used_count >= selected_code.max_redemptions then
    return false;
  end if;
  insert into free_shipping_reservations(id, code_id, order_id)
    values (p_reservation_id, selected_code.id, p_order_id);
  return true;
end;
$$;

revoke all on function reserve_free_shipping(text, uuid, uuid) from public, anon, authenticated;
grant execute on function reserve_free_shipping(text, uuid, uuid) to service_role;
