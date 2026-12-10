-- Baseline of the automation database (December 2026). One file instead of the 3 migrations that
-- built it (0000-0002; they are in the git history): its tables, indexes, constraints,
-- functions, triggers and seed data, dumped with pg_dump from a database those migrations created.
-- Databases that had run them were moved onto this file with scripts/rebaseline-migrations.ts.
-- Later changes are new migrations made by drizzle-kit, as before.

-- Dumped from database version 18.3 (Debian 18.3-1.pgdg13+1)
-- Dumped by pg_dump version 18.3 (Debian 18.3-1.pgdg13+1)

SET check_function_bodies = false;

CREATE TABLE public.automation_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    shipment_id uuid NOT NULL,
    rule_name text NOT NULL,
    action text NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    triggered_by_id uuid,
    company_id uuid NOT NULL
);

ALTER TABLE ONLY public.automation_log
    ADD CONSTRAINT automation_log_pkey PRIMARY KEY (id);

CREATE INDEX automation_log_company_id_idx ON public.automation_log USING btree (company_id, created_at);

CREATE INDEX automation_log_shipment_id_idx ON public.automation_log USING btree (shipment_id);
