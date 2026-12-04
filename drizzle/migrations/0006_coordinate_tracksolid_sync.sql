CREATE TABLE public.tracksolid_sync_control (
 id text PRIMARY KEY CHECK (id = 'fleet'),
 lease_token uuid,
 lease_until timestamptz,
 last_finished_at timestamptz,
 last_synced integer NOT NULL DEFAULT 0
);
GRANT ALL ON public.tracksolid_sync_control TO service_role;
ALTER TABLE public.tracksolid_sync_control ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Backend manages Tracksolid sync" ON public.tracksolid_sync_control FOR ALL TO service_role USING (true) WITH CHECK (true);
INSERT INTO public.tracksolid_sync_control(id) VALUES ('fleet');

CREATE TABLE public.tracksolid_unit_checkpoints (
 unit_id uuid PRIMARY KEY REFERENCES public.units(id) ON DELETE CASCADE,
 provider_time timestamptz NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.tracksolid_unit_checkpoints TO service_role;
ALTER TABLE public.tracksolid_unit_checkpoints ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Backend manages Tracksolid checkpoints" ON public.tracksolid_unit_checkpoints FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE FUNCTION public.acquire_tracksolid_sync(p_token uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v public.tracksolid_sync_control%ROWTYPE; v_now timestamptz := clock_timestamp();
BEGIN
 IF p_token IS NULL THEN RAISE EXCEPTION 'Lease token required'; END IF;
 SELECT * INTO v FROM public.tracksolid_sync_control WHERE id = 'fleet' FOR UPDATE;
 IF v.lease_token IS NOT NULL AND v.lease_until > v_now THEN
  RETURN jsonb_build_object('acquired', false, 'reason', 'in_progress', 'retry_after_ms', 15000);
 END IF;
 IF v.last_finished_at > v_now - interval '15 seconds' THEN
  RETURN jsonb_build_object('acquired', false, 'reason', 'recent_sync', 'retry_after_ms', ceil(extract(epoch FROM (v.last_finished_at + interval '15 seconds' - v_now)) * 1000));
 END IF;
 UPDATE public.tracksolid_sync_control SET lease_token = p_token, lease_until = v_now + interval '3 minutes' WHERE id = 'fleet';
 RETURN jsonb_build_object('acquired', true);
END; $$;

CREATE FUNCTION public.renew_tracksolid_sync(p_token uuid) RETURNS boolean LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
 UPDATE public.tracksolid_sync_control SET lease_until = clock_timestamp() + interval '3 minutes'
 WHERE id = 'fleet' AND lease_token = p_token AND lease_until > clock_timestamp();
 RETURN FOUND;
END; $$;

CREATE FUNCTION public.finish_tracksolid_sync(p_token uuid, p_synced integer DEFAULT 0) RETURNS boolean LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
 UPDATE public.tracksolid_sync_control SET lease_token = NULL, lease_until = NULL, last_finished_at = clock_timestamp(), last_synced = greatest(p_synced, 0)
 WHERE id = 'fleet' AND lease_token = p_token;
 RETURN FOUND;
END; $$;

CREATE FUNCTION public.persist_tracksolid_positions(p_token uuid, p_positions jsonb) RETURNS integer LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_count integer;
BEGIN
 PERFORM 1 FROM public.tracksolid_sync_control WHERE id = 'fleet' AND lease_token = p_token AND lease_until > clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Tracksolid sync lease expired'; END IF;
 IF jsonb_typeof(p_positions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_positions) > 10000 THEN RAISE EXCEPTION 'Invalid GPS batch'; END IF;
 WITH readings AS (
  SELECT DISTINCT ON (r.unit_id) r.*
  FROM jsonb_to_recordset(p_positions) AS r(unit_id uuid, latitude numeric, longitude numeric, speed numeric, heading numeric, provider_time timestamptz)
  JOIN public.units u ON u.id = r.unit_id AND u.is_active = true
  WHERE r.provider_time IS NOT NULL AND r.provider_time <= clock_timestamp() + interval '5 minutes'
    AND r.latitude BETWEEN -90 AND 90 AND r.longitude BETWEEN -180 AND 180
    AND NOT (r.latitude = 0 AND r.longitude = 0)
  ORDER BY r.unit_id, r.provider_time DESC
 ), accepted AS (
  INSERT INTO public.tracksolid_unit_checkpoints(unit_id, provider_time, updated_at)
  SELECT unit_id, provider_time, clock_timestamp() FROM readings
  ON CONFLICT (unit_id) DO UPDATE SET provider_time = EXCLUDED.provider_time, updated_at = EXCLUDED.updated_at
  WHERE EXCLUDED.provider_time > tracksolid_unit_checkpoints.provider_time
  RETURNING unit_id, provider_time
 )
 INSERT INTO public.gps_positions(unit_id, latitude, longitude, speed, heading, recorded_at)
 SELECT r.unit_id, r.latitude, r.longitude, r.speed, r.heading, clock_timestamp()
 FROM readings r JOIN accepted a ON a.unit_id = r.unit_id AND a.provider_time = r.provider_time;
 GET DIAGNOSTICS v_count = ROW_COUNT;
 RETURN v_count;
END; $$;
REVOKE ALL ON FUNCTION public.acquire_tracksolid_sync(uuid), public.renew_tracksolid_sync(uuid), public.finish_tracksolid_sync(uuid, integer), public.persist_tracksolid_positions(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_tracksolid_sync(uuid), public.renew_tracksolid_sync(uuid), public.finish_tracksolid_sync(uuid, integer), public.persist_tracksolid_positions(uuid, jsonb) TO service_role;