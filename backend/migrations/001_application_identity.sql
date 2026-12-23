CREATE TABLE public.datapilot_profiles (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email text NOT NULL,
    display_name text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.datapilot_preferences (
    user_id uuid PRIMARY KEY REFERENCES public.datapilot_profiles(user_id) ON DELETE CASCADE,
    theme text NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark', 'light')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.datapilot_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datapilot_preferences ENABLE ROW LEVEL SECURITY;

CREATE POLICY datapilot_profiles_owner_select ON public.datapilot_profiles
    FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE POLICY datapilot_profiles_owner_insert ON public.datapilot_profiles
    FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY datapilot_profiles_owner_update ON public.datapilot_profiles
    FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY datapilot_preferences_owner_select ON public.datapilot_preferences
    FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE POLICY datapilot_preferences_owner_insert ON public.datapilot_preferences
    FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY datapilot_preferences_owner_update ON public.datapilot_preferences
    FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

REVOKE ALL ON public.datapilot_profiles FROM anon;
REVOKE ALL ON public.datapilot_preferences FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.datapilot_profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.datapilot_preferences TO authenticated;
