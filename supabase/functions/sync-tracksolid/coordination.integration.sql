-- Run in a privileged test session. The nested exception rolls back all fixtures.
DO $$
DECLARE token uuid := gen_random_uuid(); other uuid := gen_random_uuid(); unit uuid;
        reading jsonb; result jsonb; accepted integer;
BEGIN
 BEGIN
  SELECT id INTO unit FROM public.units WHERE is_active = true LIMIT 1;
  IF unit IS NULL THEN RAISE EXCEPTION 'Test requires an active unit'; END IF;
  PERFORM 1 FROM public.tracksolid_sync_control WHERE id = 'fleet' FOR UPDATE;
  UPDATE public.tracksolid_sync_control SET lease_token = NULL, lease_until = NULL, last_finished_at = NULL WHERE id = 'fleet';
  result := public.acquire_tracksolid_sync(token);
  IF NOT (result->>'acquired')::boolean THEN RAISE EXCEPTION 'First lease not acquired'; END IF;
  result := public.acquire_tracksolid_sync(other);
  IF result->>'reason' <> 'in_progress' THEN RAISE EXCEPTION 'Overlapping lease was accepted'; END IF;
  IF public.finish_tracksolid_sync(other, 0) THEN RAISE EXCEPTION 'Wrong owner released lease'; END IF;
  UPDATE public.tracksolid_sync_control SET lease_until = clock_timestamp() - interval '1 second' WHERE id = 'fleet';
  result := public.acquire_tracksolid_sync(other);
  IF NOT (result->>'acquired')::boolean THEN RAISE EXCEPTION 'Expired lease did not recover'; END IF;
  BEGIN
   PERFORM public.persist_tracksolid_positions(token, '[]');
   RAISE EXCEPTION 'Stale worker was accepted' USING ERRCODE = 'ZX002';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL;
  END;
  reading := jsonb_build_array(jsonb_build_object('unit_id', unit, 'latitude', 32.51, 'longitude', -117.03,
    'speed', 0, 'heading', 0, 'provider_time', clock_timestamp() + interval '1 minute'));
  accepted := public.persist_tracksolid_positions(other, reading);
  IF accepted <> 1 THEN RAISE EXCEPTION 'Fresh reading not inserted'; END IF;
  accepted := public.persist_tracksolid_positions(other, reading);
  IF accepted <> 0 THEN RAISE EXCEPTION 'Duplicate inserted'; END IF;
  reading := jsonb_set(reading, '{0,provider_time}', to_jsonb(clock_timestamp() - interval '1 minute'));
  IF public.persist_tracksolid_positions(other, reading) <> 0 THEN RAISE EXCEPTION 'Older reading inserted'; END IF;
  IF NOT public.finish_tracksolid_sync(other, 1) THEN RAISE EXCEPTION 'Lease not released'; END IF;
  result := public.acquire_tracksolid_sync(token);
  IF result->>'reason' <> 'recent_sync' THEN RAISE EXCEPTION 'Cooldown not enforced'; END IF;
  RAISE EXCEPTION 'All coordination assertions passed; roll back fixtures' USING ERRCODE = 'ZX001';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN RAISE NOTICE 'All coordination tests passed; fixtures rolled back';
 END;
END $$;