CREATE OR REPLACE FUNCTION public.get_driver_unit_ids()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(array_agg(DISTINCT u_id), ARRAY[]::uuid[])
  FROM (
    SELECT d.unit_id AS u_id
    FROM public.drivers d
    WHERE d.user_id = auth.uid() AND d.is_active = true AND d.unit_id IS NOT NULL
    UNION
    SELECT a.unit_id AS u_id
    FROM public.assignments a
    WHERE a.driver_id = public.get_driver_id()
  ) sub;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'units'
      AND policyname = 'Drivers can view units in their assignments'
  ) THEN
    CREATE POLICY "Drivers can view units in their assignments"
      ON public.units
      FOR SELECT
      TO authenticated
      USING (public.is_driver() AND id = ANY(public.get_driver_unit_ids()));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.get_driver_catalog()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_routes jsonb;
  v_units jsonb;
BEGIN
  IF NOT public.is_driver() THEN
    RAISE EXCEPTION 'Acceso denegado: solo conductores activos';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'name', r.name,
        'client_name', c.name,
        'default_shift', r.default_shift
      )
      ORDER BY r.name
    ),
    '[]'::jsonb
  )
  INTO v_routes
  FROM public.routes r
  LEFT JOIN public.clients c ON c.id = r.client_id
  WHERE r.is_active = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', u.id,
        'plate_number', u.plate_number,
        'brand', u.brand,
        'model', u.model
      )
      ORDER BY u.plate_number
    ),
    '[]'::jsonb
  )
  INTO v_units
  FROM public.units u
  WHERE u.is_active = true;

  RETURN jsonb_build_object(
    'routes', v_routes,
    'units', v_units
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_driver_catalog() TO authenticated;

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
      started_by_driver_id = COALESCE(started_by_driver_id, v_driver_id),
      status = 'in_progress',
      actual_start_time = COALESCE(actual_start_time, now()),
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

GRANT EXECUTE ON FUNCTION public.start_driver_self_assignment(uuid, uuid) TO authenticated;