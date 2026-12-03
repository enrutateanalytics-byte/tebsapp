ALTER TABLE public.units
ADD COLUMN IF NOT EXISTS show_in_driver_app boolean NOT NULL DEFAULT false;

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
  WHERE u.is_active = true
    AND u.show_in_driver_app = true;

  RETURN jsonb_build_object(
    'routes', v_routes,
    'units', v_units
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_driver_catalog() TO authenticated;