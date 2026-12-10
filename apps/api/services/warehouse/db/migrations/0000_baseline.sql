-- Baseline of the warehouse database (December 2026). One file instead of the 5 migrations that
-- built it (0000-0004; they are in the git history): its tables, indexes, constraints,
-- functions, triggers and seed data, dumped with pg_dump from a database those migrations created.
-- Databases that had run them were moved onto this file with scripts/rebaseline-migrations.ts.
-- Later changes are new migrations made by drizzle-kit, as before.

-- Dumped from database version 18.3 (Debian 18.3-1.pgdg13+1)
-- Dumped by pg_dump version 18.3 (Debian 18.3-1.pgdg13+1)

SET check_function_bodies = false;

CREATE TABLE public.warehouse_section (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    shipment_id uuid NOT NULL,
    section text NOT NULL,
    data jsonb,
    company_id uuid NOT NULL
);

CREATE TABLE public.warehouse_task (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    task_id text NOT NULL,
    shipment_id uuid,
    type text DEFAULT 'Import'::text NOT NULL,
    priority text DEFAULT 'Medium'::text NOT NULL,
    status text DEFAULT 'Pending'::text NOT NULL,
    assignee text DEFAULT ''::text NOT NULL,
    due_date date,
    cargo text DEFAULT ''::text NOT NULL,
    weight text DEFAULT ''::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    data jsonb,
    company_id uuid NOT NULL
);

ALTER TABLE ONLY public.warehouse_section
    ADD CONSTRAINT warehouse_section_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_task
    ADD CONSTRAINT warehouse_task_pkey PRIMARY KEY (id);

CREATE INDEX warehouse_section_company_id_idx ON public.warehouse_section USING btree (company_id, created_at);

CREATE INDEX warehouse_section_shipment_id_idx ON public.warehouse_section USING btree (shipment_id);

CREATE UNIQUE INDEX warehouse_section_shipment_section_idx ON public.warehouse_section USING btree (company_id, shipment_id, section) WHERE (deleted_at IS NULL);

CREATE INDEX warehouse_task_company_id_idx ON public.warehouse_task USING btree (company_id, created_at);

CREATE UNIQUE INDEX warehouse_task_company_task_id_unique ON public.warehouse_task USING btree (company_id, task_id) WHERE (deleted_at IS NULL);

CREATE INDEX warehouse_task_shipment_id_idx ON public.warehouse_task USING btree (shipment_id);
