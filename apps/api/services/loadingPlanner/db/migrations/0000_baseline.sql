-- Baseline of the loadingPlanner database (December 2026). One file instead of the 6 migrations that
-- built it (0000-0005; they are in the git history): its tables, indexes, constraints,
-- functions, triggers and seed data, dumped with pg_dump from a database those migrations created.
-- Databases that had run them were moved onto this file with scripts/rebaseline-migrations.ts.
-- Later changes are new migrations made by drizzle-kit, as before.

-- Dumped from database version 18.3 (Debian 18.3-1.pgdg13+1)
-- Dumped by pg_dump version 18.3 (Debian 18.3-1.pgdg13+1)

SET check_function_bodies = false;

CREATE TABLE public.loading_plan (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    name text NOT NULL,
    link_kind text,
    link_id uuid,
    link_ref text DEFAULT ''::text NOT NULL,
    lines jsonb DEFAULT '[]'::jsonb NOT NULL,
    nominated jsonb,
    created_by text NOT NULL,
    updated_by text NOT NULL,
    result jsonb,
    note text DEFAULT ''::text NOT NULL,
    CONSTRAINT loading_plan_link_kind_check CHECK ((link_kind = ANY (ARRAY['shipment'::text, 'quote'::text, 'sailing'::text]))),
    CONSTRAINT loading_plan_link_whole_check CHECK (((link_kind IS NULL) = (link_id IS NULL)))
);

CREATE TABLE public.planner_setting (
    company_id uuid NOT NULL,
    door_width_mm integer NOT NULL,
    door_height_mm integer NOT NULL,
    length_mm integer NOT NULL,
    updated_by_user_id uuid NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    oog_width_mm integer DEFAULT 3500 NOT NULL,
    oog_over_end_mm integer DEFAULT 1000 NOT NULL,
    oog_height_mm integer DEFAULT 3200 NOT NULL,
    heavy_warn_kg integer DEFAULT 5000 NOT NULL,
    heavy_move_kg integer DEFAULT 10000 NOT NULL,
    road_gross_20_kg integer,
    road_gross_40_kg integer,
    CONSTRAINT planner_setting_clearance_check CHECK ((((door_width_mm >= 0) AND (door_width_mm <= 500)) AND ((door_height_mm >= 0) AND (door_height_mm <= 500)) AND ((length_mm >= 0) AND (length_mm <= 500)))),
    CONSTRAINT planner_setting_heavy_check CHECK (((heavy_warn_kg > 0) AND (heavy_move_kg >= heavy_warn_kg))),
    CONSTRAINT planner_setting_oog_check CHECK (((oog_width_mm > 0) AND (oog_over_end_mm >= 0) AND (oog_height_mm > 0))),
    CONSTRAINT planner_setting_road_check CHECK ((((road_gross_20_kg IS NULL) OR ((road_gross_20_kg >= 5000) AND (road_gross_20_kg <= 60000))) AND ((road_gross_40_kg IS NULL) OR ((road_gross_40_kg >= 5000) AND (road_gross_40_kg <= 60000)))))
);

ALTER TABLE ONLY public.loading_plan
    ADD CONSTRAINT loading_plan_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.planner_setting
    ADD CONSTRAINT planner_setting_pkey PRIMARY KEY (company_id);

CREATE INDEX loading_plan_company_id_idx ON public.loading_plan USING btree (company_id, created_at);

CREATE INDEX loading_plan_link_idx ON public.loading_plan USING btree (company_id, link_kind, link_id);
