CREATE OR REPLACE FUNCTION public.record_driver_gps(
  p_assignment_id uuid,
  p_latitude numeric,
  p_longitude numeric,
  p_speed numeric DEFAULT NULL,
  p_heading numeric DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver_id uuid;
  v_unit_id uuid;
BEGIN
  -- Verify caller is an active driver
  SELECT id INTO v_driver_id
  FROM public.drivers
  WHERE user_id = auth.uid()
    AND is_active = true
  LIMIT 1;

  IF v_driver_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: active driver account required';
  END IF;

  -- Verify assignment is in progress and accessible by this driver
  SELECT unit_id INTO v_unit_id
  FROM public.assignments
  WHERE id = p_assignment_id
    AND status = 'in_progress'
    AND (
      driver_id = v_driver_id
      OR started_by_driver_id = v_driver_id
      OR public.driver_can_access_assignment(unit_id)
    )
  LIMIT 1;

  IF v_unit_id IS NULL THEN
    RAISE EXCEPTION 'Assignment not found, not in progress, or not authorized for this driver';
  END IF;

  -- Insert GPS position into the shared gps_positions table
  INSERT INTO public.gps_positions (
    unit_id,
    assignment_id,
    latitude,
    longitude,
    speed,
    heading,
    recorded_at
  ) VALUES (
    v_unit_id,
    p_assignment_id,
    p_latitude,
    p_longitude,
    p_speed,
    p_heading,
    now()
  );

  RETURN true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_driver_gps(uuid, numeric, numeric, numeric, numeric) TO authenticated;