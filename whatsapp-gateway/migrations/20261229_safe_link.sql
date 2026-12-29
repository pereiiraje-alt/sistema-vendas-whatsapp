CREATE OR REPLACE FUNCTION public.whatsapp_worker_pull(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_company_id uuid;
  v_worker_version text;
  v_job public.company_whatsapp_queue%rowtype;
  v_lot public.lots%rowtype;
  v_product_message_template text;
  v_company_name text;
begin
  select company_id,worker_version into v_company_id,v_worker_version
  from public.company_whatsapp_devices
  where token_hash=encode(extensions.digest(trim(coalesce(p_token,'')),'sha256'),'hex')
  limit 1;
  if v_company_id is null then raise exception 'Dispositivo não autorizado'; end if;

  update public.company_whatsapp_devices
  set last_seen=now(),updated_at=now()
  where company_id=v_company_id;

  select q.* into v_job
  from public.company_whatsapp_queue q
  left join public.lots l on l.id=q.lot_id
  left join public.auctions a on a.id=q.auction_id
  where q.company_id=v_company_id
    and q.attempts<99 -- manually suspended jobs are not reclaimed
    and (
      q.direct_message is null
      or coalesce(v_worker_version,'') like 'local-%'
      or coalesce(v_worker_version,'') like 'central-%'
    )
    and (
      q.direct_message is not null
      or (l.id is not null
          and a.status not in ('ended','cancelled')
          and l.status not in ('sold','unsold','cancelled')
          and (coalesce(l.starts_at,a.starts_at) is null or coalesce(l.starts_at,a.starts_at)<=now())
          and (coalesce(l.ends_at,a.ends_at) is null or coalesce(l.ends_at,a.ends_at)>now()))
    )
    and (
      q.status='pending'
      or (q.status='processing' and q.claimed_at < now()-interval '5 minutes')
      or (q.status='error' and (
        (q.direct_message is null and v_worker_version in ('central-13-group-progress','central-14-media-safe','central-15-safe-link') and q.attempts<8
          and q.updated_at < now()-make_interval(secs=>least(90, 8*power(2,least(q.attempts,4))::integer)))
        or ((q.direct_message is not null or coalesce(v_worker_version,'') not in ('central-13-group-progress','central-14-media-safe','central-15-safe-link')) and q.attempts<3)
      ))
    )
  order by q.created_at
  for update of q skip locked
  limit 1;

  if not found then return null; end if;

  update public.company_whatsapp_queue
  set status='processing',
      attempts=attempts+1,
      claimed_at=now(),
      updated_at=now(),
      last_error=null
  where id=v_job.id
  returning * into v_job;

  if v_job.lot_id is not null then
    select * into v_lot from public.lots where id=v_job.lot_id;
  end if;

  select s.product_message_template,c.name
    into v_product_message_template,v_company_name
  from public.company_whatsapp_settings s
  left join public.companies c on c.id=s.company_id
  where s.company_id=v_company_id;

  return jsonb_build_object(
    'id',v_job.id,
    'company_id',v_job.company_id,
    'company_name',coalesce(v_company_name,'JP Leilões'),
    'auction_id',v_job.auction_id,
    'lot_id',v_job.lot_id,
    'group_ids',v_job.group_ids,
    'group_delivery',v_job.group_delivery,
    'direct_phone',v_job.direct_phone,
    'direct_message',v_job.direct_message,
    'product_message_template',v_product_message_template,
    'product_number',v_lot.lot_number,
    'title',v_lot.title,
    'image_url',v_lot.image_url,
    'valuation',v_lot.valuation,
    'starting_bid',v_lot.starting_bid,
    'current_bid',v_lot.current_bid,
    'min_increment',v_lot.min_increment,
    'starts_at',v_lot.starts_at,
    'ends_at',coalesce(v_lot.ends_at,(select ends_at from public.auctions where id=v_job.auction_id)),
    'share_url',case when v_lot.id is null then null else 'https://www.jpleiloes.com.br/o/'||replace(v_lot.id::text,'-','') end
  );
end;
$function$
;
NOTIFY pgrst, 'reload schema';