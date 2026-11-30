CREATE OR REPLACE FUNCTION public.start_driver_self_assignment(
  p_route_id uuid,
  p_unit_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver_id uuid;
  v_default_shift text;
  v_start_time time;
  v_end_time time;
  v_assignment_id uuid;
  v_today date := (now() AT TIME ZONE 'America/Tijuana')::date;
BEGIN
  v_driver_id := public.get_driver_id();
  IF v_driver_id IS NULL THEN
    RAISE EXCEPTION 'Acceso denegado: solo conductores activos';
  END IF;

  SELECT r.default_shift
  INTO v_default_shift
  FROM public.routes r
  WHERE r.id = p_route_id AND r.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La ruta seleccionada no existe o no está activa';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.units u WHERE u.id = p_unit_id AND u.is_active = true) THEN
    RAISE EXCEPTION 'La unidad seleccionada no existe o no está activa';
  END IF;

  IF v_default_shift = 'morning' THEN
    v_start_time := '03:00'::time;
    v_end_time := '12:00'::time;
  ELSIF v_default_shift = 'afternoon' THEN
    v_start_time := '12:00'::time;
    v_end_time := '20:00'::time;
  ELSIF v_default_shift = 'night' THEN
    v_start_time := '20:00'::time;
    v_end_time := '03:00'::time;
  ELSE
    v_start_time := NULL;
    v_end_time := NULL;
  END IF;

  SELECT a.id
  INTO v_assignment_id
  FROM public.assignments a
  WHERE a.assignment_date = v_today
    AND a.route_id = p_route_id
    AND a.unit_id = p_unit_id
  LIMIT 1;

  IF v_assignment_id IS NOT NULL THEN
    UPDATE public.assignments
    SET
      driver_id = v_driver_id,
      started_by_driver_id = v_driver_id,
      status = 'in_progress',
      actual_start_time = CASE WHEN actual_end_time IS NOT NULL THEN now() ELSE COALESCE(actual_start_time, now()) END,
      actual_end_time = NULL,
      updated_at = now()
    WHERE id = v_assignment_id;
  ELSE
    INSERT INTO public.assignments (
      route_id,
      unit_id,
      driver_id,
      started_by_driver_id,
      assignment_date,
      start_time,
      end_time,
      status,
      actual_start_time
    )
    VALUES (
      p_route_id,
      p_unit_id,
      v_driver_id,
      v_driver_id,
      v_today,
      v_start_time,
      v_end_time,
      'in_progress',
      now()
    )
    RETURNING id INTO v_assignment_id;
  END IF;

  RETURN v_assignment_id;
END;
$$;