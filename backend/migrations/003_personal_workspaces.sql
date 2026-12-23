-- Phase 12: Personal workspaces, query history, saved queries, visualizations, dashboards, and preferences.
-- Incremental migration; never modifies 001 or 002.

ALTER TABLE public.datapilot_preferences
    ADD COLUMN IF NOT EXISTS preferred_connection_id text NOT NULL DEFAULT 'demo',
    ADD COLUMN IF NOT EXISTS default_chart_type text NOT NULL DEFAULT 'auto'
        CHECK (default_chart_type IN ('auto', 'kpi', 'bar', 'line', 'pie', 'scatter', 'table'));

CREATE TABLE public.datapilot_query_history (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 2000),
    sql_text text CHECK (sql_text IS NULL OR char_length(sql_text) <= 10000),
    connection_id text NOT NULL DEFAULT 'demo' CHECK (char_length(connection_id) BETWEEN 1 AND 64),
    connection_name text CHECK (connection_name IS NULL OR char_length(connection_name) <= 80),
    status text NOT NULL CHECK (status IN (
        'completed',
        'clarification_required',
        'unsupported',
        'cannot_answer',
        'rejected',
        'failed',
        'timeout',
        'budget_exceeded'
    )),
    duration_ms double precision NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
    row_count integer CHECK (row_count IS NULL OR row_count >= 0),
    error_category text CHECK (error_category IS NULL OR char_length(error_category) <= 64),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_datapilot_history_owner_created
    ON public.datapilot_query_history (owner_id, created_at DESC);
CREATE INDEX idx_datapilot_history_owner_connection
    ON public.datapilot_query_history (owner_id, connection_id);
CREATE INDEX idx_datapilot_history_owner_status
    ON public.datapilot_query_history (owner_id, status);

CREATE TABLE public.datapilot_saved_queries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    description text CHECK (description IS NULL OR char_length(description) <= 1000),
    question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 2000),
    sql_text text CHECK (sql_text IS NULL OR char_length(sql_text) <= 10000),
    connection_id text NOT NULL DEFAULT 'demo' CHECK (char_length(connection_id) BETWEEN 1 AND 64),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_datapilot_saved_queries_owner_updated
    ON public.datapilot_saved_queries (owner_id, updated_at DESC);

CREATE TABLE public.datapilot_visualizations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    saved_query_id uuid NOT NULL REFERENCES public.datapilot_saved_queries(id) ON DELETE CASCADE,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    chart_type text NOT NULL CHECK (chart_type IN ('kpi', 'bar', 'line', 'pie', 'scatter', 'table')),
    config jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_datapilot_visualizations_owner_updated
    ON public.datapilot_visualizations (owner_id, updated_at DESC);

CREATE TABLE public.datapilot_dashboards (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    description text CHECK (description IS NULL OR char_length(description) <= 1000),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_datapilot_dashboards_owner_updated
    ON public.datapilot_dashboards (owner_id, updated_at DESC);

CREATE TABLE public.datapilot_dashboard_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    dashboard_id uuid NOT NULL REFERENCES public.datapilot_dashboards(id) ON DELETE CASCADE,
    visualization_id uuid NOT NULL REFERENCES public.datapilot_visualizations(id) ON DELETE CASCADE,
    position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
    width text NOT NULL DEFAULT 'half' CHECK (width IN ('half', 'full')),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (dashboard_id, visualization_id)
);

CREATE INDEX idx_datapilot_dashboard_items_dashboard_pos
    ON public.datapilot_dashboard_items (dashboard_id, position ASC);

ALTER TABLE public.datapilot_query_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datapilot_saved_queries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datapilot_visualizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datapilot_dashboards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datapilot_dashboard_items ENABLE ROW LEVEL SECURITY;

-- Owner-only RLS policies for authenticated users.
CREATE POLICY datapilot_query_history_owner_select ON public.datapilot_query_history
    FOR SELECT TO authenticated USING ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_query_history_owner_insert ON public.datapilot_query_history
    FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_query_history_owner_delete ON public.datapilot_query_history
    FOR DELETE TO authenticated USING ((SELECT auth.uid()) = owner_id);

CREATE POLICY datapilot_saved_queries_owner_select ON public.datapilot_saved_queries
    FOR SELECT TO authenticated USING ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_saved_queries_owner_insert ON public.datapilot_saved_queries
    FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_saved_queries_owner_update ON public.datapilot_saved_queries
    FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = owner_id)
    WITH CHECK ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_saved_queries_owner_delete ON public.datapilot_saved_queries
    FOR DELETE TO authenticated USING ((SELECT auth.uid()) = owner_id);

CREATE POLICY datapilot_visualizations_owner_select ON public.datapilot_visualizations
    FOR SELECT TO authenticated USING ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_visualizations_owner_insert ON public.datapilot_visualizations
    FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_visualizations_owner_update ON public.datapilot_visualizations
    FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = owner_id)
    WITH CHECK ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_visualizations_owner_delete ON public.datapilot_visualizations
    FOR DELETE TO authenticated USING ((SELECT auth.uid()) = owner_id);

CREATE POLICY datapilot_dashboards_owner_select ON public.datapilot_dashboards
    FOR SELECT TO authenticated USING ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_dashboards_owner_insert ON public.datapilot_dashboards
    FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_dashboards_owner_update ON public.datapilot_dashboards
    FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = owner_id)
    WITH CHECK ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_dashboards_owner_delete ON public.datapilot_dashboards
    FOR DELETE TO authenticated USING ((SELECT auth.uid()) = owner_id);

CREATE POLICY datapilot_dashboard_items_owner_select ON public.datapilot_dashboard_items
    FOR SELECT TO authenticated USING ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_dashboard_items_owner_insert ON public.datapilot_dashboard_items
    FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_dashboard_items_owner_update ON public.datapilot_dashboard_items
    FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = owner_id)
    WITH CHECK ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_dashboard_items_owner_delete ON public.datapilot_dashboard_items
    FOR DELETE TO authenticated USING ((SELECT auth.uid()) = owner_id);

REVOKE ALL ON public.datapilot_query_history FROM anon;
REVOKE ALL ON public.datapilot_saved_queries FROM anon;
REVOKE ALL ON public.datapilot_visualizations FROM anon;
REVOKE ALL ON public.datapilot_dashboards FROM anon;
REVOKE ALL ON public.datapilot_dashboard_items FROM anon;

GRANT SELECT, INSERT, DELETE ON public.datapilot_query_history TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.datapilot_saved_queries TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.datapilot_visualizations TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.datapilot_dashboards TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.datapilot_dashboard_items TO authenticated;
