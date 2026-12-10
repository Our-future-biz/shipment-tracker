-- Baseline of the sales database (December 2026). One file instead of the 7 migrations that
-- built it (0000-0006; they are in the git history): its tables, indexes, constraints,
-- functions, triggers and seed data, dumped with pg_dump from a database those migrations created.
-- Databases that had run them were moved onto this file with scripts/rebaseline-migrations.ts.
-- Later changes are new migrations made by drizzle-kit, as before.

-- Dumped from database version 18.3 (Debian 18.3-1.pgdg13+1)
-- Dumped by pg_dump version 18.3 (Debian 18.3-1.pgdg13+1)

SET check_function_bodies = false;

CREATE FUNCTION public.sales_import_followup_tasks(p_company uuid) RETURNS integer
    LANGUAGE plpgsql
    AS $$
DECLARE n integer;
BEGIN
  IF EXISTS (SELECT 1 FROM followup_task WHERE company_id = p_company AND legacy_index IS NOT NULL) THEN
    RETURN 0;
  END IF;

  INSERT INTO followup_task (company_id, legacy_index, type, customer_label, contact, note, due_date, done_at, created_at, updated_at)
  SELECT p.company_id,
    (t.ord - 1)::integer,
    CASE WHEN t.elem->>'type' IN ('Call', 'Email', 'Visit') THEN t.elem->>'type' ELSE 'Call' END,
    left(coalesce(t.elem->>'company', ''), 300),
    left(coalesce(t.elem->>'contact', ''), 300),
    concat_ws(chr(10),
      nullif(left(coalesce(t.elem->>'note', ''), 4000), ''),
      CASE WHEN btrim(coalesce(t.elem->>'due', '')) <> ''
            AND (d.due IS NULL OR btrim(t.elem->>'due') <> to_char(d.due, 'YYYY-MM-DD'))
        THEN 'Due (as entered): ' || left(t.elem->>'due', 100) END),
    d.due,
    CASE WHEN t.elem->>'status' = 'done' THEN p.updated_at END,
    p.updated_at,
    p.updated_at
  FROM sales_preference p
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.value) = 'array' THEN p.value ELSE '[]'::jsonb END)
      WITH ORDINALITY t(elem, ord)
    CROSS JOIN LATERAL (SELECT sales_try_date(btrim(t.elem->>'due')) AS due) d
  WHERE p.company_id = p_company
    AND p.pref_key = 'followup_tasks'
    AND p.deleted_at IS NULL
    AND jsonb_typeof(t.elem) = 'object'
  ON CONFLICT (company_id, legacy_index) WHERE legacy_index IS NOT NULL DO NOTHING;

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE FUNCTION public.sales_try_date(v text) RETURNS date
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE r date;
BEGIN
  IF v IS NULL OR v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN RETURN NULL; END IF;
  BEGIN
    r := left(v, 10)::date;
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;
  IF r < date '2000-01-01' OR r >= date '2100-01-01' THEN RETURN NULL; END IF;
  RETURN r;
END $$;

CREATE TABLE public.followup_task (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    type text DEFAULT 'Call'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    due_date date,
    assignee_user_id uuid,
    customer_id uuid,
    customer_label text DEFAULT ''::text NOT NULL,
    contact text DEFAULT ''::text NOT NULL,
    quote_number text,
    done_at timestamp with time zone,
    done_by uuid,
    created_by uuid,
    legacy_index integer,
    CONSTRAINT followup_task_type_check CHECK ((type = ANY (ARRAY['Call'::text, 'Email'::text, 'Visit'::text])))
);

CREATE TABLE public.sales_preference (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    pref_key text NOT NULL,
    value jsonb DEFAULT '{}'::jsonb NOT NULL,
    company_id uuid NOT NULL
);

CREATE TABLE public.terms_condition (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    name text NOT NULL,
    includes text DEFAULT ''::text NOT NULL,
    excludes text DEFAULT ''::text NOT NULL,
    company_id uuid NOT NULL,
    subject_to text DEFAULT ''::text NOT NULL
);

ALTER TABLE ONLY public.followup_task
    ADD CONSTRAINT followup_task_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sales_preference
    ADD CONSTRAINT sales_preference_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.terms_condition
    ADD CONSTRAINT terms_condition_pkey PRIMARY KEY (id);

CREATE INDEX followup_task_assignee_user_id_idx ON public.followup_task USING btree (assignee_user_id);

CREATE INDEX followup_task_company_id_idx ON public.followup_task USING btree (company_id, created_at);

CREATE UNIQUE INDEX followup_task_company_legacy_unique ON public.followup_task USING btree (company_id, legacy_index) WHERE (legacy_index IS NOT NULL);

CREATE INDEX followup_task_due_date_idx ON public.followup_task USING btree (due_date);

CREATE INDEX sales_preference_company_id_idx ON public.sales_preference USING btree (company_id, created_at);

CREATE UNIQUE INDEX sales_preference_company_key_unique ON public.sales_preference USING btree (company_id, pref_key) WHERE (deleted_at IS NULL);

CREATE INDEX terms_condition_company_id_idx ON public.terms_condition USING btree (company_id, created_at);

CREATE UNIQUE INDEX terms_condition_company_name_unique ON public.terms_condition USING btree (company_id, lower(name)) WHERE (deleted_at IS NULL);
