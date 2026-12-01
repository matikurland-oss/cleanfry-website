-- מכשירים של מנהלים שנרשמו להתראות פוש על מכירות (Web Push).
-- כל שורה היא מנוי של דפדפן/אפליקציה מותקנת אחת. endpoint ייחודי: רישום חוזר מאותו מכשיר מעדכן את השורה.
create table public.admin_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.admin_users(user_id) on delete cascade,
  endpoint text not null unique check (length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) <= 200),
  auth text not null check (length(auth) <= 100),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index admin_push_subscriptions_user_idx on public.admin_push_subscriptions (user_id);

-- RLS בלי policies: רק service_role (פונקציות ה-API) ניגש לטבלה
alter table public.admin_push_subscriptions enable row level security;
revoke all on public.admin_push_subscriptions from anon, authenticated;
