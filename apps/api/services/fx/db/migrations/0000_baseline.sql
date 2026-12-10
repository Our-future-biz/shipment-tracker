-- Baseline of the fx database (December 2026). One file instead of the 5 migrations that
-- built it (0000-0004; they are in the git history): its tables, indexes, constraints,
-- functions, triggers and seed data, dumped with pg_dump from a database those migrations created.
-- Databases that had run them were moved onto this file with scripts/rebaseline-migrations.ts.
-- Later changes are new migrations made by drizzle-kit, as before.

-- Dumped from database version 18.3 (Debian 18.3-1.pgdg13+1)
-- Dumped by pg_dump version 18.3 (Debian 18.3-1.pgdg13+1)

SET check_function_bodies = false;

CREATE TABLE public.cnb_import_run (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    trigger text NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    from_date date,
    to_date date,
    rows_added integer DEFAULT 0 NOT NULL,
    latest_valid_date date,
    error text DEFAULT ''::text NOT NULL,
    triggered_by uuid,
    CONSTRAINT cnb_import_run_status_check CHECK ((status = ANY (ARRAY['running'::text, 'ok'::text, 'no_new_data'::text, 'failed'::text]))),
    CONSTRAINT cnb_import_run_trigger_check CHECK ((trigger = ANY (ARRAY['startup'::text, 'schedule'::text, 'cron'::text, 'manual'::text, 'backfill'::text])))
);

CREATE TABLE public.cnb_rate (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    valid_date date NOT NULL,
    currency text NOT NULL,
    amount integer NOT NULL,
    rate numeric(12,4) NOT NULL,
    fixing_no integer,
    source text DEFAULT 'CNB_API'::text NOT NULL,
    import_run_id uuid,
    CONSTRAINT cnb_rate_amount_positive CHECK ((amount > 0)),
    CONSTRAINT cnb_rate_rate_positive CHECK ((rate > (0)::numeric))
);

CREATE TABLE public.fx_alert (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    fixing_date date NOT NULL,
    reason text NOT NULL,
    raised_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    emailed_at timestamp with time zone,
    email_error text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.job_rate (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    basis text NOT NULL,
    rate_date date NOT NULL,
    rates jsonb NOT NULL,
    locked_at timestamp with time zone DEFAULT now() NOT NULL,
    previous_rate_date date,
    relock_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT job_rate_basis_check CHECK ((basis = ANY (ARRAY['ata'::text, 'atd'::text])))
);

CREATE TABLE public.roe_setting (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    pct numeric(6,3) NOT NULL,
    effective_from date NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    changed_by uuid NOT NULL,
    CONSTRAINT roe_setting_pct_check CHECK (((pct >= (80)::numeric) AND (pct <= (120)::numeric)))
);

ALTER TABLE ONLY public.cnb_import_run
    ADD CONSTRAINT cnb_import_run_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cnb_rate
    ADD CONSTRAINT cnb_rate_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.fx_alert
    ADD CONSTRAINT fx_alert_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.job_rate
    ADD CONSTRAINT job_rate_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.roe_setting
    ADD CONSTRAINT roe_setting_pkey PRIMARY KEY (id);

CREATE INDEX cnb_import_run_created_at_idx ON public.cnb_import_run USING btree (created_at);

CREATE INDEX cnb_rate_created_at_idx ON public.cnb_rate USING btree (created_at);

CREATE INDEX cnb_rate_currency_date_idx ON public.cnb_rate USING btree (currency, valid_date);

CREATE UNIQUE INDEX cnb_rate_date_currency_unique ON public.cnb_rate USING btree (valid_date, currency);

CREATE INDEX fx_alert_created_at_idx ON public.fx_alert USING btree (created_at);

CREATE UNIQUE INDEX fx_alert_fixing_date_unique ON public.fx_alert USING btree (fixing_date);

CREATE INDEX job_rate_company_id_idx ON public.job_rate USING btree (company_id, created_at);

CREATE UNIQUE INDEX job_rate_company_shipment_unique ON public.job_rate USING btree (company_id, shipment_id);

CREATE INDEX roe_setting_company_effective_idx ON public.roe_setting USING btree (company_id, effective_from);

CREATE INDEX roe_setting_company_id_idx ON public.roe_setting USING btree (company_id, created_at);
