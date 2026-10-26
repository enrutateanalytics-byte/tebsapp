ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS default_shift text;
COMMENT ON COLUMN public.routes.default_shift IS 'Default shift id (morning|afternoon|night|full) matching assignment shifts';