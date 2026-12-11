-- Explicit acknowledgement for the ready button. Status transitions still belong
-- exclusively to advance_turn(), including the server's five-second deadline.
create function public.confirm_ready(p_turn uuid) returns jsonb
language plpgsql security invoker set search_path=public as $$
declare q public.queue;
begin
 if auth.uid() is null then raise exception 'Identity required'; end if;
 select * into q from public.queue where id=p_turn and viewer_id=auth.uid();
 if q.id is null then
  return jsonb_build_object('outcome','not_found','turn',null);
 end if;
 perform public.advance_turn(p_ready => p_turn);
 select * into q from public.queue where id=p_turn and viewer_id=auth.uid();
 return jsonb_build_object(
  'outcome',case
   when q.status in ('ready','drawing','done') then 'accepted'
   when q.status='skipped' then 'expired'
   else 'not_ready' end,
  'turn',to_jsonb(q)
 );
end $$;
revoke all on function public.confirm_ready(uuid) from public,anon;
grant execute on function public.confirm_ready(uuid) to authenticated;
