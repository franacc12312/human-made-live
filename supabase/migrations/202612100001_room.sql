create table public.settings (id boolean primary key default true check(id), wall_threshold integer not null default 10 check(wall_threshold>0));
insert into public.settings default values;
create table public.queue (
 id uuid primary key default gen_random_uuid(), viewer_id uuid not null references auth.users(id), nickname text not null check(length(trim(nickname)) between 1 and 24),
 status text not null default 'waiting' check(status in ('waiting','ready_check','ready','drawing','done','skipped')),
 joined_at timestamptz not null default now(), ready_started_at timestamptz, turn_started_at timestamptz, ended_at timestamptz, final_likes int, threshold int
);
create unique index one_place on public.queue(viewer_id) where status in ('waiting','ready_check','ready','drawing');
create unique index one_drawer on public.queue((true)) where status='drawing';
create table public.likes (turn_id uuid references public.queue(id) on delete cascade, viewer_id uuid references auth.users(id), primary key(turn_id,viewer_id));
create table public.strokes (turn_id uuid references public.queue(id) on delete cascade, id uuid, path text not null, color text not null, seq bigint generated always as identity, primary key(turn_id,id));
create table public.wall (id uuid primary key references public.queue(id), nickname text not null, image_url text not null, likes int not null, created_at timestamptz not null default now());
alter table public.settings enable row level security;
alter table public.queue enable row level security;
alter table public.likes enable row level security;
alter table public.strokes enable row level security;
alter table public.wall enable row level security;
create policy read_settings on public.settings for select to authenticated using(true);
create policy read_queue on public.queue for select to authenticated using(true);
create policy join_queue on public.queue for insert to authenticated with check(viewer_id=auth.uid() and status='waiting');
create policy read_likes on public.likes for select to authenticated using(true);
create policy own_like on public.likes for insert to authenticated with check(viewer_id=auth.uid());
create policy read_strokes on public.strokes for select to authenticated using(true);
create policy read_wall on public.wall for select to authenticated using(true);
revoke all on public.queue,public.likes,public.strokes,public.wall,public.settings from anon,authenticated;
grant select on public.queue,public.likes,public.strokes,public.wall,public.settings to authenticated;
grant insert(viewer_id,nickname) on public.queue to authenticated;
grant insert(turn_id,viewer_id) on public.likes to authenticated;
create function public.check_like() returns trigger language plpgsql security definer set search_path=public as $$
declare q public.queue;
begin
 select * into q from public.queue where id=new.turn_id for update;
 if q.status is distinct from 'drawing' or q.viewer_id=new.viewer_id or now()>=q.turn_started_at+interval '15 seconds' then raise exception 'This turn cannot be liked'; end if;
 return new;
end $$;
create trigger validate_like before insert on public.likes for each row execute function public.check_like();
create function public.server_time() returns timestamptz language sql stable as $$ select now() $$;
create function public.advance_turn(p_ready uuid default null) returns void language plpgsql security definer set search_path=public as $$
declare active public.queue; candidate public.queue; n int; threshold_value int;
begin
 if auth.uid() is null then raise exception 'Identity required'; end if;
 perform pg_advisory_xact_lock(742831);
 select wall_threshold into threshold_value from public.settings;
 select * into active from public.queue where status='drawing' for update;
 if active.id is not null and now()>=active.turn_started_at+interval '15 seconds' then
  select count(*) into n from public.likes where turn_id=active.id;
  update public.queue set status='done',ended_at=turn_started_at+interval '15 seconds',final_likes=n where id=active.id and status='drawing';
  if n<active.threshold then delete from public.strokes where turn_id=active.id; end if;
  active:=null;
 end if;
 select * into candidate from public.queue where status in ('ready_check','ready') order by joined_at,id limit 1 for update;
 if candidate.status='ready_check' and now()>=candidate.ready_started_at+interval '5 seconds' then
  update public.queue set status='skipped',ended_at=now() where id=candidate.id and status='ready_check'; candidate:=null;
 end if;
 if p_ready is not null and candidate.id=p_ready and candidate.viewer_id=auth.uid() and candidate.status='ready_check' then
  update public.queue set status='ready' where id=candidate.id and status='ready_check'; candidate.status:='ready';
 end if;
 if active.id is null and candidate.status='ready' and now()>=candidate.ready_started_at+interval '5 seconds' then
  update public.queue set status='drawing',turn_started_at=now(),threshold=threshold_value where id=candidate.id and status='ready'; active:=candidate; active.turn_started_at:=now(); candidate:=null;
 end if;
 if candidate.id is null and (active.id is null or now()>=active.turn_started_at+interval '10 seconds') then
  update public.queue set status='ready_check',ready_started_at=now() where id=(select id from public.queue where status='waiting' order by joined_at,id limit 1) and status='waiting';
 end if;
end $$;
create function public.draw_batch(p_turn uuid,p_strokes jsonb,p_clear boolean default false) returns void language plpgsql security definer set search_path=public as $$
declare q public.queue; s jsonb;
begin
 select * into q from public.queue where id=p_turn for share;
 if q.viewer_id is distinct from auth.uid() or q.status is distinct from 'drawing' or now()>=q.turn_started_at+interval '15 seconds' then raise exception 'Not your turn'; end if;
 if jsonb_typeof(p_strokes)<>'array' or jsonb_array_length(p_strokes)>32 or octet_length(p_strokes::text)>150000 then raise exception 'Invalid stroke batch'; end if;
 if p_clear then delete from public.strokes where turn_id=p_turn; end if;
 for s in select value from jsonb_array_elements(p_strokes) loop
  if (s->>'color') !~ '^#[A-Fa-f0-9]{6}$' or length(s->>'path')>120000 or (s->>'path') !~ '^[MLQZmlqz0-9., -]+$' then raise exception 'Invalid stroke'; end if;
  insert into public.strokes(turn_id,id,path,color) values(p_turn,(s->>'id')::uuid,s->>'path',s->>'color') on conflict(turn_id,id) do update set path=excluded.path,color=excluded.color;
 end loop;
 perform realtime.send(jsonb_build_object('turn_id',p_turn,'viewer_id',auth.uid(),'strokes',p_strokes,'clear',p_clear),'strokes','room',false);
end $$;
revoke all on function public.advance_turn(uuid),public.draw_batch(uuid,jsonb,boolean) from public,anon;
grant execute on function public.advance_turn(uuid),public.draw_batch(uuid,jsonb,boolean) to authenticated;
alter publication supabase_realtime add table public.queue,public.likes,public.wall;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('wall','wall',true,5242880,array['image/png']);
