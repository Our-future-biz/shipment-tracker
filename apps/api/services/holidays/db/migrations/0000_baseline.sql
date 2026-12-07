-- Baseline of the holidays database (December 2026). One file instead of the 3 migrations that
-- built it (0000-0002; they are in the git history): its tables, indexes, constraints,
-- functions, triggers and seed data, dumped with pg_dump from a database those migrations created.
-- Databases that had run them were moved onto this file with scripts/rebaseline-migrations.ts.
-- Later changes are new migrations made by drizzle-kit, as before.

-- Dumped from database version 18.3 (Debian 18.3-1.pgdg13+1)
-- Dumped by pg_dump version 18.3 (Debian 18.3-1.pgdg13+1)

SET check_function_bodies = false;

CREATE TABLE public.holiday_country_pref (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    user_id uuid NOT NULL,
    countries jsonb DEFAULT '[]'::jsonb NOT NULL
);

CREATE TABLE public.public_holiday (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    country text DEFAULT ''::text NOT NULL,
    country_code text DEFAULT ''::text NOT NULL,
    national_holiday text DEFAULT ''::text NOT NULL,
    national_start date,
    national_end date,
    regional_holiday text DEFAULT ''::text NOT NULL,
    regional_start date,
    regional_end date,
    regions text DEFAULT ''::text NOT NULL,
    source text DEFAULT ''::text NOT NULL
);

ALTER TABLE ONLY public.holiday_country_pref
    ADD CONSTRAINT holiday_country_pref_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.public_holiday
    ADD CONSTRAINT public_holiday_pkey PRIMARY KEY (id);

CREATE INDEX holiday_country_pref_company_id_idx ON public.holiday_country_pref USING btree (company_id, created_at);

CREATE UNIQUE INDEX holiday_country_pref_user_unique ON public.holiday_country_pref USING btree (company_id, user_id) WHERE (deleted_at IS NULL);

CREATE INDEX public_holiday_company_id_idx ON public.public_holiday USING btree (company_id, created_at);

CREATE INDEX public_holiday_national_start_idx ON public.public_holiday USING btree (national_start);

CREATE INDEX public_holiday_regional_start_idx ON public.public_holiday USING btree (regional_start);
