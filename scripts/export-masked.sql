-- One statement gives every table the same snapshot. Only projected fields leave Supabase.
with
people as materialized (
  select id as original, gen_random_uuid() as id, row_number() over (order by random()) as n
  from auth.users
),
catalog as materialized (
  select id as original, gen_random_uuid() as id, row_number() over (order by random()) as n
  from public.reading_plans
),
entries as materialized (
  select id as original, gen_random_uuid() as id from public.user_reading_plans
),
users as (
  select p.id, 'reader-'||p.n||'@example.test' as email, 'Reader '||p.n as name,
    u.email_confirmed_at is not null as verified,
    (u.deleted_at is not null or u.is_anonymous or u.email is null or coalesce(u.banned_until > now(),false)) as blocked,
    case when u.raw_user_meta_data->>'locale' in ('en','pt','es') then u.raw_user_meta_data->>'locale' else 'pt' end as locale,
    u.created_at, u.updated_at
  from auth.users u join people p on p.original=u.id
),
identities as (
  select gen_random_uuid() as id,p.id as user_id,case when i.provider in ('google','apple','email') then i.provider end as provider,gen_random_uuid()::text as subject,i.created_at,i.updated_at
  from auth.identities i left join people p on p.original=i.user_id
),
profiles as (
  select p.id,t.tier,t.pro_since,t.created_at,t.updated_at
  from public.profiles t left join people p on p.original=t.id
),
reading_plans as (
  select c.id,case when t.owner_id is null then null else coalesce(p.id,gen_random_uuid()) end as owner_id,
    case when t.slug is not null then 'plan-'||c.n end as slug,
    'Plan '||c.n as title,null::text as description,case when t.lang in ('pt','es','en') then t.lang end as lang,t.total_days,
    case when t.cadence='daily' then 'daily' end as cadence,t.is_ai_generated,t.created_at,t.updated_at
  from public.reading_plans t join catalog c on c.original=t.id left join people p on p.original=t.owner_id
),
reading_plan_days as (
  select gen_random_uuid() as id,c.id as plan_id,t.day,t.sort_order,'Day '||t.day as ref_label,
    t.book_id,t.chapter_start,t.chapter_end,t.created_at
  from public.reading_plan_days t left join catalog c on c.original=t.plan_id
),
user_reading_plans as (
  select e.id,p.id as user_id,c.id as plan_id,t.status,t.current_day,t.started_at,t.completed_at,t.created_at,t.updated_at
  from public.user_reading_plans t join entries e on e.original=t.id
  left join people p on p.original=t.user_id left join catalog c on c.original=t.plan_id
),
user_reading_plan_completions as (
  select gen_random_uuid() as id,p.id as user_id,e.id as user_plan_id,t.day,t.completed_at
  from public.user_reading_plan_completions t left join people p on p.original=t.user_id left join entries e on e.original=t.user_plan_id
),
user_reading_progress as (
  select p.id as user_id,case when t.kind in ('chapter','day') then t.kind end as kind,case when t.value ~ '^([0-9]+:[0-9]+|[0-9]{4}-[0-9]{2}-[0-9]{2})$' then t.value end as value,t.created_at
  from public.user_reading_progress t left join people p on p.original=t.user_id
),
highlights as (
  select gen_random_uuid() as id,p.id as user_id,t.book_id,t.chapter,t.verse,case when t.translation in ('BibliaLivre','RV1909','NTBT','WEB','Almeida','ONBV','ONBVes','KJV','SSE','ASV') then t.translation end as translation,case when t.color in ('yellow','green','pink','purple','orange','blue') then t.color end as color,t.created_at,t.updated_at,t.deleted_at
  from public.highlights t left join people p on p.original=t.user_id
),
bookmarks as (
  select gen_random_uuid() as id,p.id as user_id,t.book_id,t.chapter,t.verse,case when t.translation in ('BibliaLivre','RV1909','NTBT','WEB','Almeida','ONBV','ONBVes','KJV','SSE','ASV') then t.translation end as translation,t.created_at,t.updated_at,t.deleted_at
  from public.bookmarks t left join people p on p.original=t.user_id
),
notes as (
  select gen_random_uuid() as id,p.id as user_id,t.book_id,t.chapter,t.verse,t.verse_end,case when t.translation in ('BibliaLivre','RV1909','NTBT','WEB','Almeida','ONBV','ONBVes','KJV','SSE','ASV') then t.translation end as translation,
    'Masked note' as body,t.created_at,t.updated_at,t.deleted_at
  from public.notes t left join people p on p.original=t.user_id
),
ai_usage as (
  select p.id as user_id,t.month,t.call_count,t.cost_usd::text as cost_usd,t.updated_at
  from public.ai_usage t left join people p on p.original=t.user_id
),
ai_plan_usage as (
  select p.id as user_id,t.cycle_start,t.plan_count,t.updated_at
  from public.ai_plan_usage t left join people p on p.original=t.user_id
),
research_email_sends as (
  select p.id as user_id,t.kind,t.sent_at from public.research_email_sends t left join people p on p.original=t.user_id
),
research_email_optouts as (
  select p.id as user_id,t.created_at from public.research_email_optouts t left join people p on p.original=t.user_id
)
select jsonb_build_object(
  'version',1,
  'users',(select jsonb_agg(u) from users u),
  'identities',(select jsonb_agg(i) from identities i),
  'profiles',(select jsonb_agg(p) from profiles p),
  'reading_plans',coalesce((select jsonb_agg(t) from reading_plans t),'[]'),
  'reading_plan_days',coalesce((select jsonb_agg(t) from reading_plan_days t),'[]'),
  'user_reading_plans',coalesce((select jsonb_agg(t) from user_reading_plans t),'[]'),
  'user_reading_plan_completions',coalesce((select jsonb_agg(t) from user_reading_plan_completions t),'[]'),
  'user_reading_progress',coalesce((select jsonb_agg(t) from user_reading_progress t),'[]'),
  'highlights',coalesce((select jsonb_agg(t) from highlights t),'[]'),
  'notes',coalesce((select jsonb_agg(t) from notes t),'[]'),
  'bookmarks',coalesce((select jsonb_agg(t) from bookmarks t),'[]'),
  'ai_usage',coalesce((select jsonb_agg(t) from ai_usage t),'[]'),
  'ai_plan_usage',coalesce((select jsonb_agg(t) from ai_plan_usage t),'[]'),
  'research_email_sends',coalesce((select jsonb_agg(t) from research_email_sends t),'[]'),
  'research_email_optouts',coalesce((select jsonb_agg(t) from research_email_optouts t),'[]')
) as snapshot;
