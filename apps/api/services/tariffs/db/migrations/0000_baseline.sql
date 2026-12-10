-- Baseline of the tariffs database (December 2026). One file instead of the 6 migrations that
-- built it (0000-0005; they are in the git history): its tables, indexes, constraints,
-- functions, triggers and seed data, dumped with pg_dump from a database those migrations created.
-- Databases that had run them were moved onto this file with scripts/rebaseline-migrations.ts.
-- Later changes are new migrations made by drizzle-kit, as before.

-- Dumped from database version 18.3 (Debian 18.3-1.pgdg13+1)
-- Dumped by pg_dump version 18.3 (Debian 18.3-1.pgdg13+1)

SET check_function_bodies = false;

CREATE TABLE public.collection_area (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    version_id uuid NOT NULL,
    row_no integer NOT NULL,
    postcode_from text NOT NULL,
    postcode_to text NOT NULL,
    zone text NOT NULL,
    country text NOT NULL
);

CREATE TABLE public.collection_distance (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    version_id uuid NOT NULL,
    from_region text NOT NULL,
    to_region text NOT NULL,
    km integer NOT NULL
);

CREATE TABLE public.collection_hub (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    freight_mode text NOT NULL,
    postcode text NOT NULL,
    country text NOT NULL,
    label text DEFAULT ''::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text,
    CONSTRAINT collection_hub_mode_check CHECK ((freight_mode = ANY (ARRAY['sea_lcl'::text, 'air'::text])))
);

CREATE TABLE public.collection_rate (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    version_id uuid NOT NULL,
    matrix integer NOT NULL,
    row_no integer NOT NULL,
    weight_to_kg double precision NOT NULL,
    volume_to_cbm double precision,
    prices jsonb NOT NULL
);

CREATE TABLE public.collection_region (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    version_id uuid NOT NULL,
    row_no integer NOT NULL,
    postcode text NOT NULL,
    region text NOT NULL,
    country text NOT NULL,
    place text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.ocean_port (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    version_id uuid NOT NULL,
    side text NOT NULL,
    name text NOT NULL,
    country_hint text,
    code text,
    status text NOT NULL,
    candidates jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT ocean_port_side_check CHECK ((side = ANY (ARRAY['pol'::text, 'pod'::text]))),
    CONSTRAINT ocean_port_status_check CHECK ((status = ANY (ARRAY['matched'::text, 'manual'::text, 'skipped'::text, 'pending'::text])))
);

CREATE TABLE public.ocean_rate (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    version_id uuid NOT NULL,
    table_no integer NOT NULL,
    row_no integer NOT NULL,
    pol_name text NOT NULL,
    pod_name text NOT NULL,
    via text DEFAULT ''::text NOT NULL,
    currency text NOT NULL,
    prices jsonb NOT NULL,
    note text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.rail_rate (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    version_id uuid NOT NULL,
    row_no integer NOT NULL,
    country text NOT NULL,
    postcode text DEFAULT ''::text NOT NULL,
    postcode_from text,
    postcode_to text,
    place text NOT NULL,
    region text DEFAULT ''::text NOT NULL,
    via text DEFAULT ''::text NOT NULL,
    empty_depot text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    valid_from date,
    valid_to date,
    prices jsonb NOT NULL
);

CREATE TABLE public.tariff (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    supplier_customer_id uuid NOT NULL,
    mode text NOT NULL,
    name text NOT NULL,
    layout jsonb,
    ports text[] NOT NULL,
    directions text[] NOT NULL,
    freight_modes text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT tariff_directions_check CHECK (((directions <@ ARRAY['import'::text, 'export'::text]) AND ((mode <> ALL (ARRAY['rail'::text, 'ocean'::text])) OR (cardinality(directions) > 0)))),
    CONSTRAINT tariff_freight_modes_check CHECK (((freight_modes <@ ARRAY['sea_lcl'::text, 'air'::text]) AND ((mode <> 'collection'::text) OR (cardinality(freight_modes) > 0)))),
    CONSTRAINT tariff_mode_check CHECK ((mode = ANY (ARRAY['rail'::text, 'collection'::text, 'ocean'::text]))),
    CONSTRAINT tariff_ports_check CHECK (((mode <> 'rail'::text) OR (cardinality(ports) > 0)))
);

CREATE TABLE public.tariff_version (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    tariff_id uuid NOT NULL,
    version_no integer NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    valid_from date,
    valid_to date,
    currency text NOT NULL,
    layout jsonb NOT NULL,
    layout_source text NOT NULL,
    findings jsonb DEFAULT '[]'::jsonb NOT NULL,
    preview jsonb DEFAULT '[]'::jsonb NOT NULL,
    row_count integer DEFAULT 0 NOT NULL,
    warning_count integer DEFAULT 0 NOT NULL,
    error_count integer DEFAULT 0 NOT NULL,
    source_file_name text,
    source_sha256 text,
    source_key text,
    created_by_user_id uuid,
    created_by text,
    activated_at timestamp with time zone,
    activated_by text,
    superseded_at timestamp with time zone,
    dates_changed_at timestamp with time zone,
    dates_changed_by text,
    CONSTRAINT tariff_version_layout_source_check CHECK ((layout_source = ANY (ARRAY['ai'::text, 'remembered'::text, 'edited'::text]))),
    CONSTRAINT tariff_version_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'superseded'::text]))),
    CONSTRAINT tariff_version_validity_check CHECK (((valid_to IS NULL) OR (valid_from IS NULL) OR (valid_to >= valid_from)))
);

ALTER TABLE ONLY public.collection_area
    ADD CONSTRAINT collection_area_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.collection_distance
    ADD CONSTRAINT collection_distance_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.collection_hub
    ADD CONSTRAINT collection_hub_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.collection_rate
    ADD CONSTRAINT collection_rate_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.collection_region
    ADD CONSTRAINT collection_region_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ocean_port
    ADD CONSTRAINT ocean_port_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ocean_rate
    ADD CONSTRAINT ocean_rate_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rail_rate
    ADD CONSTRAINT rail_rate_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.tariff
    ADD CONSTRAINT tariff_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.tariff_version
    ADD CONSTRAINT tariff_version_pkey PRIMARY KEY (id);

CREATE INDEX collection_area_company_id_idx ON public.collection_area USING btree (company_id);

CREATE INDEX collection_area_version_postcode_idx ON public.collection_area USING btree (version_id, postcode_from);

CREATE INDEX collection_distance_company_id_idx ON public.collection_distance USING btree (company_id);

CREATE INDEX collection_distance_version_regions_idx ON public.collection_distance USING btree (version_id, from_region, to_region);

CREATE UNIQUE INDEX collection_hub_mode_unique ON public.collection_hub USING btree (company_id, freight_mode);

CREATE INDEX collection_rate_company_id_idx ON public.collection_rate USING btree (company_id);

CREATE INDEX collection_rate_version_idx ON public.collection_rate USING btree (version_id, matrix, weight_to_kg);

CREATE INDEX collection_region_company_id_idx ON public.collection_region USING btree (company_id);

CREATE INDEX collection_region_version_postcode_idx ON public.collection_region USING btree (version_id, postcode, row_no);

CREATE INDEX ocean_port_company_id_idx ON public.ocean_port USING btree (company_id);

CREATE INDEX ocean_port_version_code_idx ON public.ocean_port USING btree (version_id, side, code);

CREATE UNIQUE INDEX ocean_port_version_name_unique ON public.ocean_port USING btree (version_id, side, name);

CREATE INDEX ocean_rate_company_id_idx ON public.ocean_rate USING btree (company_id);

CREATE INDEX ocean_rate_version_pod_idx ON public.ocean_rate USING btree (version_id, pod_name);

CREATE INDEX ocean_rate_version_row_idx ON public.ocean_rate USING btree (version_id, table_no, row_no);

CREATE INDEX rail_rate_company_id_idx ON public.rail_rate USING btree (company_id);

CREATE INDEX rail_rate_version_postcode_idx ON public.rail_rate USING btree (version_id, postcode_from);

CREATE INDEX rail_rate_version_row_idx ON public.rail_rate USING btree (version_id, row_no);

CREATE INDEX tariff_company_id_idx ON public.tariff USING btree (company_id, created_at);

CREATE INDEX tariff_supplier_idx ON public.tariff USING btree (company_id, supplier_customer_id);

CREATE INDEX tariff_version_company_id_idx ON public.tariff_version USING btree (company_id, created_at);

CREATE UNIQUE INDEX tariff_version_no_unique ON public.tariff_version USING btree (tariff_id, version_no);

CREATE INDEX tariff_version_tariff_idx ON public.tariff_version USING btree (tariff_id);

ALTER TABLE ONLY public.collection_area
    ADD CONSTRAINT collection_area_version_fk FOREIGN KEY (version_id) REFERENCES public.tariff_version(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.collection_distance
    ADD CONSTRAINT collection_distance_version_fk FOREIGN KEY (version_id) REFERENCES public.tariff_version(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.collection_rate
    ADD CONSTRAINT collection_rate_version_fk FOREIGN KEY (version_id) REFERENCES public.tariff_version(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.collection_region
    ADD CONSTRAINT collection_region_version_fk FOREIGN KEY (version_id) REFERENCES public.tariff_version(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ocean_port
    ADD CONSTRAINT ocean_port_version_fk FOREIGN KEY (version_id) REFERENCES public.tariff_version(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ocean_rate
    ADD CONSTRAINT ocean_rate_version_fk FOREIGN KEY (version_id) REFERENCES public.tariff_version(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rail_rate
    ADD CONSTRAINT rail_rate_version_fk FOREIGN KEY (version_id) REFERENCES public.tariff_version(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.tariff_version
    ADD CONSTRAINT tariff_version_tariff_fk FOREIGN KEY (tariff_id) REFERENCES public.tariff(id) ON DELETE RESTRICT;

-- Tariffs: the service reads and writes its tables in the cloud as a role of its own, which shares only
-- encore_services with the role that runs the migrations (formerly migration 0004_grant_encore_services).
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO encore_services;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO encore_services;
