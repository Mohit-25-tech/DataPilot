-- Phase 11: User-owned dynamic analytics database connections.
-- Stores metadata and AES-256-GCM encrypted credentials separately from analytics DBs.

CREATE TABLE public.datapilot_connections (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    db_type text NOT NULL CHECK (db_type IN ('postgresql')),
    host text NOT NULL CHECK (char_length(host) BETWEEN 1 AND 253),
    port integer NOT NULL CHECK (port BETWEEN 1 AND 65535),
    database_name text NOT NULL CHECK (char_length(database_name) BETWEEN 1 AND 128),
    username text NOT NULL CHECK (char_length(username) BETWEEN 1 AND 128),
    tls_mode text NOT NULL DEFAULT 'require' CHECK (tls_mode IN ('require', 'verify-ca', 'verify-full')),
    allowed_schemas text[] NOT NULL DEFAULT ARRAY['public']::text[],
    allowed_tables text[] NOT NULL DEFAULT ARRAY[]::text[],
    encrypted_password bytea NOT NULL,
    encryption_key_id text NOT NULL,
    credential_version integer NOT NULL DEFAULT 1 CHECK (credential_version >= 1),
    last_status text NOT NULL DEFAULT 'untested' CHECK (last_status IN ('untested', 'connected', 'failed')),
    last_tested_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_datapilot_connections_owner_id ON public.datapilot_connections (owner_id);

ALTER TABLE public.datapilot_connections ENABLE ROW LEVEL SECURITY;

CREATE POLICY datapilot_connections_owner_select ON public.datapilot_connections
    FOR SELECT TO authenticated USING ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_connections_owner_insert ON public.datapilot_connections
    FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_connections_owner_update ON public.datapilot_connections
    FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = owner_id)
    WITH CHECK ((SELECT auth.uid()) = owner_id);
CREATE POLICY datapilot_connections_owner_delete ON public.datapilot_connections
    FOR DELETE TO authenticated USING ((SELECT auth.uid()) = owner_id);

REVOKE ALL ON public.datapilot_connections FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.datapilot_connections TO authenticated;
