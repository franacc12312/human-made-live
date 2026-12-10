-- Only Postgres can publish ink. Clients cannot impersonate another artist by
-- sending a forged public-channel payload with somebody else's viewer_id.
create policy room_read on realtime.messages for select to authenticated using(realtime.topic()='room');
create policy room_presence on realtime.messages for insert to authenticated with check(realtime.topic()='room' and extension='presence');
create or replace function public.draw_batch(p_turn uuid,p_strokes jsonb,p_clear boolean default false) returns void language plpgsql security definer set search_path=public as $$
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
 perform realtime.send(jsonb_build_object('turn_id',p_turn,'viewer_id',auth.uid(),'strokes',p_strokes,'clear',p_clear),'strokes','room',true);
end $$;
