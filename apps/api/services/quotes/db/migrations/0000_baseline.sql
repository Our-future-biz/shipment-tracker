-- Baseline of the quotes database (December 2026). One file instead of the 20 migrations that
-- built it (0000-0019; they are in the git history): its tables, indexes, constraints,
-- functions, triggers and seed data, dumped with pg_dump from a database those migrations created.
-- Databases that had run them were moved onto this file with scripts/rebaseline-migrations.ts.
-- Later changes are new migrations made by drizzle-kit, as before.

-- Dumped from database version 18.3 (Debian 18.3-1.pgdg13+1)
-- Dumped by pg_dump version 18.3 (Debian 18.3-1.pgdg13+1)

SET check_function_bodies = false;

CREATE FUNCTION public.quote_adopt_lifecycle(p_company uuid DEFAULT NULL::uuid, p_include_drifted boolean DEFAULT false, p_id uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE n integer := 0; m integer := 0;
BEGIN
  UPDATE quote q SET
    status = d.status, substatus = d.substatus, lost_reason = d.lost_reason, lost_comment = d.lost_comment,
    sent_at = d.sent_at, first_sent_at = d.first_sent_at, decided_at = d.decided_at,
    valid_until = d.valid_until, last_contact_at = d.last_contact_at, owner_label = d.owner_label
  FROM quote s CROSS JOIN LATERAL quote_lifecycle_of(s.data) d
  WHERE q.id = s.id AND q.data = s.data
    AND s.status IS NULL AND jsonb_typeof(s.data->'quoteStatus') = 'string' AND btrim(s.data->>'quoteStatus') <> ''
    AND (p_company IS NULL OR s.company_id = p_company) AND (p_id IS NULL OR s.id = p_id)
    AND d.status IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF p_include_drifted THEN
    UPDATE quote q SET
      status = d.status, substatus = d.substatus, lost_reason = d.lost_reason, lost_comment = d.lost_comment,
      sent_at = d.sent_at, decided_at = d.decided_at, valid_until = d.valid_until,
      first_sent_at = LEAST(q.first_sent_at, d.first_sent_at),
      last_contact_at = GREATEST(q.last_contact_at, d.last_contact_at),
      owner_label = d.owner_label,
      owner_user_id = CASE WHEN q.owner_label IS DISTINCT FROM d.owner_label THEN NULL ELSE q.owner_user_id END,
      owner_match_checked_at = CASE WHEN q.owner_label IS DISTINCT FROM d.owner_label THEN NULL ELSE q.owner_match_checked_at END
    FROM quote s CROSS JOIN LATERAL quote_lifecycle_of(s.data) d
    WHERE q.id = s.id AND q.data = s.data
      AND s.status IS NOT NULL AND d.status IS NOT NULL
      AND (p_company IS NULL OR s.company_id = p_company) AND (p_id IS NULL OR s.id = p_id)
      AND (s.status IS DISTINCT FROM d.status OR s.substatus IS DISTINCT FROM d.substatus OR s.lost_reason IS DISTINCT FROM d.lost_reason
        OR s.lost_comment IS DISTINCT FROM d.lost_comment OR s.sent_at IS DISTINCT FROM d.sent_at OR s.decided_at IS DISTINCT FROM d.decided_at
        OR s.valid_until IS DISTINCT FROM d.valid_until OR s.owner_label IS DISTINCT FROM d.owner_label);
    GET DIAGNOSTICS m = ROW_COUNT;
  END IF;
  RETURN n + m;
END $$;

CREATE FUNCTION public.quote_lifecycle_drift(p_company uuid DEFAULT NULL::uuid) RETURNS TABLE(id uuid, quote_number text, fields text)
    LANGUAGE sql STABLE
    SET "TimeZone" TO 'UTC'
    AS $$
  SELECT x.id, x.quote_number, x.fields
  FROM (
    SELECT q.id, q.quote_number, concat_ws(', ',
      CASE WHEN q.status IS DISTINCT FROM d.status THEN 'status' END,
      CASE WHEN q.substatus IS DISTINCT FROM d.substatus THEN 'substatus' END,
      CASE WHEN q.lost_reason IS DISTINCT FROM d.lost_reason THEN 'lost_reason' END,
      CASE WHEN q.lost_comment IS DISTINCT FROM d.lost_comment THEN 'lost_comment' END,
      CASE WHEN q.sent_at IS DISTINCT FROM d.sent_at THEN 'sent_at' END,
      CASE WHEN q.decided_at IS DISTINCT FROM d.decided_at THEN 'decided_at' END,
      CASE WHEN q.valid_until IS DISTINCT FROM d.valid_until THEN 'valid_until' END,
      CASE WHEN q.owner_label IS DISTINCT FROM d.owner_label THEN 'owner_label' END,
      CASE WHEN jsonb_typeof(q.data->'timeline') <> 'array' THEN 'timeline' END) AS fields
    FROM quote q CROSS JOIN LATERAL quote_lifecycle_of(q.data) d
    WHERE q.status IS NOT NULL AND (p_company IS NULL OR q.company_id = p_company)
  ) x
  WHERE x.fields <> ''
  ORDER BY x.quote_number
$$;

CREATE FUNCTION public.quote_lifecycle_of(p jsonb, OUT status text, OUT substatus text, OUT lost_reason text, OUT lost_comment text, OUT sent_at timestamp with time zone, OUT first_sent_at timestamp with time zone, OUT decided_at timestamp with time zone, OUT valid_until date, OUT last_contact_at timestamp with time zone, OUT owner_label text) RETURNS record
    LANGUAGE sql STABLE
    SET "TimeZone" TO 'UTC'
    AS $$
  WITH b AS (
    SELECT d,
      CASE WHEN jsonb_typeof(d->'quoteStatus') = 'string' AND btrim(d->>'quoteStatus') <> '' THEN left(lower(btrim(d->>'quoteStatus')), 40) END AS st,
      quote_try_timestamptz(CASE WHEN jsonb_typeof(d->'sentAt') = 'string' THEN d->>'sentAt' END) AS sent,
      CASE WHEN jsonb_typeof(d->'timeline') = 'array' THEN d->'timeline' ELSE '[]'::jsonb END AS tl
    FROM (SELECT CASE WHEN jsonb_typeof(p) = 'object' THEN p ELSE '{}'::jsonb END AS d) x
  ), t AS (
    SELECT
      (SELECT min(quote_try_timestamptz(e->>'at')) FROM jsonb_array_elements(b.tl) e WHERE jsonb_typeof(e) = 'object' AND e->>'status' = 'quoted') AS first_quoted,
      (SELECT max(quote_try_timestamptz(e->>'at')) FROM jsonb_array_elements(b.tl) e WHERE jsonb_typeof(e) = 'object' AND (e->>'status' = 'feedback' OR e->>'kind' = 'follow_up')) AS last_contact,
      (SELECT max(quote_try_timestamptz(e->>'at')) FROM jsonb_array_elements(b.tl) e WHERE jsonb_typeof(e) = 'object' AND e->>'status' = b.st) AS last_same
    FROM b
  )
  SELECT b.st,
    CASE WHEN b.st IS NOT NULL AND jsonb_typeof(b.d->'substatus') = 'string' THEN nullif(left(btrim(b.d->>'substatus'), 200), '') END,
    CASE WHEN b.st IS NOT NULL AND jsonb_typeof(b.d->'lostReason') = 'string' THEN nullif(left(btrim(b.d->>'lostReason'), 500), '') END,
    CASE WHEN b.st IS NOT NULL AND jsonb_typeof(b.d->'lostComment') = 'string' THEN nullif(left(btrim(b.d->>'lostComment'), 4000), '') END,
    CASE WHEN b.st IS NOT NULL THEN b.sent END,
    -- The first time the quote went out: its oldest 'quoted' entry, or the sent date when the
    -- timeline does not go back that far.
    CASE WHEN b.st IS NOT NULL THEN LEAST(t.first_quoted, b.sent) END,
    -- Quotes decided before the date was recorded take it from their last entry of that status.
    CASE WHEN b.st IN ('won', 'lost') THEN coalesce(quote_try_timestamptz(CASE WHEN jsonb_typeof(b.d->'decidedAt') = 'string' THEN b.d->>'decidedAt' END), t.last_same) END,
    -- Quotes sent as "valid N days" carry no date: it is the sent day (in Prague) + N.
    CASE WHEN b.st IS NOT NULL THEN coalesce(
      quote_try_date(CASE WHEN jsonb_typeof(b.d->'validUntil') = 'string' THEN b.d->>'validUntil' END),
      (b.sent AT TIME ZONE 'Europe/Prague')::date + quote_try_int(b.d->>'validityDays', 1, 3650)) END,
    CASE WHEN b.st IN ('quoted', 'feedback') THEN GREATEST(b.sent, t.last_contact) END,
    CASE WHEN b.st IS NOT NULL AND jsonb_typeof(b.d->'salesOwner') = 'string' THEN left(btrim(b.d->>'salesOwner'), 200) ELSE '' END
  FROM b, t
$$;

CREATE FUNCTION public.quote_try_date(v text) RETURNS date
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

CREATE FUNCTION public.quote_try_int(v text, lo integer, hi integer) RETURNS integer
    LANGUAGE sql IMMUTABLE
    AS $_$
  SELECT CASE WHEN v ~ '^[0-9]{1,9}([.]0+)?$' THEN
    CASE WHEN split_part(v, '.', 1)::integer BETWEEN lo AND hi THEN split_part(v, '.', 1)::integer END
  END
$_$;

CREATE FUNCTION public.quote_try_timestamptz(v text) RETURNS timestamp with time zone
    LANGUAGE plpgsql STABLE
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE r timestamptz;
BEGIN
  IF v IS NULL OR v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN RETURN NULL; END IF;
  BEGIN
    r := v::timestamptz;
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;
  IF r < timestamptz '2000-01-01 00:00:00+00' OR r >= timestamptz '2100-01-01 00:00:00+00' THEN RETURN NULL; END IF;
  RETURN r;
END $$;

CREATE TABLE public.quote (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    quote_number text NOT NULL,
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    terms text DEFAULT ''::text NOT NULL,
    company_id uuid NOT NULL,
    status text,
    substatus text,
    lost_reason text,
    lost_comment text,
    sent_at timestamp with time zone,
    first_sent_at timestamp with time zone,
    decided_at timestamp with time zone,
    valid_until date,
    last_contact_at timestamp with time zone,
    owner_user_id uuid,
    owner_label text DEFAULT ''::text NOT NULL,
    owner_match_checked_at timestamp with time zone,
    shipment_id uuid,
    shipment_job_number text,
    deleted_by uuid,
    data_version integer DEFAULT 1 NOT NULL,
    customer_id uuid GENERATED ALWAYS AS (
CASE
    WHEN ((data ->> 'customerId'::text) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'::text) THEN ((data ->> 'customerId'::text))::uuid
    ELSE NULL::uuid
END) STORED,
    CONSTRAINT quote_data_version_check CHECK ((data_version >= 1))
);

CREATE TABLE public.quote_attachment (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    quote_number text NOT NULL,
    file_name text NOT NULL,
    file_size bigint DEFAULT 0 NOT NULL,
    file_type text DEFAULT ''::text NOT NULL,
    storage_key text DEFAULT ''::text NOT NULL,
    company_id uuid NOT NULL,
    comment_id uuid
);

CREATE TABLE public.quote_comment (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    thread_ref text NOT NULL,
    quote_number text NOT NULL,
    author_id uuid NOT NULL,
    message text NOT NULL,
    mentioned_user_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    struck_at timestamp with time zone,
    author_name text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.quote_comment_read (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    thread_ref text NOT NULL,
    user_id uuid NOT NULL,
    read_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.quote_event_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    quote_id uuid NOT NULL,
    event jsonb NOT NULL,
    acting_user_id text NOT NULL,
    acting_role text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_until timestamp with time zone,
    last_error text DEFAULT ''::text NOT NULL,
    sent_at timestamp with time zone,
    CONSTRAINT quote_event_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text, 'cancelled'::text])))
);

CREATE TABLE public.quote_guardrail (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    service_type text NOT NULL,
    percent double precision NOT NULL,
    min_amount_czk double precision NOT NULL,
    updated_by uuid
);

CREATE TABLE public.quote_inquiry (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    quote_id uuid NOT NULL,
    quote_number text NOT NULL,
    kind text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requested_by_id uuid NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    needs_by timestamp with time zone,
    competitor_price text DEFAULT ''::text NOT NULL,
    volume text DEFAULT ''::text NOT NULL,
    snapshot jsonb,
    notify_user_id uuid,
    decision text,
    decided_by_id uuid,
    decided_at timestamp with time zone,
    approved_margin_czk double precision,
    approved_margin_percent double precision,
    comment text DEFAULT ''::text NOT NULL,
    self_decision boolean DEFAULT false NOT NULL,
    answer_seen_at timestamp with time zone,
    details jsonb,
    requested_by_name text DEFAULT ''::text NOT NULL,
    decided_by_name text DEFAULT ''::text NOT NULL,
    CONSTRAINT quote_inquiry_decision_check CHECK (((decision IS NULL) OR (decision = ANY (ARRAY['approve'::text, 'counter'::text, 'reject'::text])))),
    CONSTRAINT quote_inquiry_kind_check CHECK ((kind = ANY (ARRAY['margin'::text, 'warehouse_heavy'::text]))),
    CONSTRAINT quote_inquiry_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text])))
);

CREATE TABLE public.quote_ref_sequence (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    quote_number text NOT NULL,
    next_sub_line integer DEFAULT 1 NOT NULL,
    company_id uuid NOT NULL
);

ALTER TABLE ONLY public.quote_attachment
    ADD CONSTRAINT quote_attachment_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.quote_comment
    ADD CONSTRAINT quote_comment_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.quote_comment_read
    ADD CONSTRAINT quote_comment_read_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.quote_comment_read
    ADD CONSTRAINT quote_comment_read_user_thread_uq UNIQUE (company_id, user_id, thread_ref);

ALTER TABLE ONLY public.quote_event_outbox
    ADD CONSTRAINT quote_event_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.quote_guardrail
    ADD CONSTRAINT quote_guardrail_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.quote_inquiry
    ADD CONSTRAINT quote_inquiry_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.quote
    ADD CONSTRAINT quote_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.quote_ref_sequence
    ADD CONSTRAINT quote_ref_sequence_pkey PRIMARY KEY (id);

CREATE INDEX quote_attachment_comment_id_idx ON public.quote_attachment USING btree (comment_id);

CREATE INDEX quote_attachment_company_id_idx ON public.quote_attachment USING btree (company_id, created_at);

CREATE INDEX quote_attachment_company_quote_number_idx ON public.quote_attachment USING btree (company_id, quote_number);

CREATE INDEX quote_comment_company_id_idx ON public.quote_comment USING btree (company_id, created_at);

CREATE INDEX quote_comment_company_thread_idx ON public.quote_comment USING btree (company_id, thread_ref, created_at);

CREATE INDEX quote_comment_mentioned_user_ids_idx ON public.quote_comment USING gin (mentioned_user_ids);

CREATE INDEX quote_comment_read_company_id_idx ON public.quote_comment_read USING btree (company_id, created_at);

CREATE INDEX quote_comment_read_user_idx ON public.quote_comment_read USING btree (company_id, user_id);

CREATE INDEX quote_company_customer_id_idx ON public.quote USING btree (company_id, customer_id);

CREATE INDEX quote_company_id_idx ON public.quote USING btree (company_id, created_at);

CREATE INDEX quote_company_linked_idx ON public.quote USING btree (company_id) WHERE (shipment_id IS NOT NULL);

CREATE INDEX quote_company_number_pattern_idx ON public.quote USING btree (company_id, quote_number text_pattern_ops);

CREATE UNIQUE INDEX quote_company_number_unique ON public.quote USING btree (company_id, quote_number);

CREATE INDEX quote_company_owner_user_id_idx ON public.quote USING btree (company_id, owner_user_id);

CREATE INDEX quote_company_plain_number_idx ON public.quote USING btree (company_id, regexp_replace(quote_number, '^QCZ(RAIL|ROAD|AIR|FCL|LCL|BB)([0-9]{8})'::text, 'QCZ\2'::text) text_pattern_ops);

CREATE INDEX quote_company_status_idx ON public.quote USING btree (company_id, status);

CREATE INDEX quote_company_thread_idx ON public.quote USING btree (company_id, regexp_replace(regexp_replace(quote_number, '^QCZ(RAIL|ROAD|AIR|FCL|LCL|BB)([0-9]{8})'::text, 'QCZ\2'::text), '-R[0-9]+$'::text, ''::text)) WHERE (deleted_at IS NULL);

CREATE INDEX quote_event_outbox_company_id_idx ON public.quote_event_outbox USING btree (company_id, created_at);

CREATE INDEX quote_event_outbox_due_idx ON public.quote_event_outbox USING btree (next_attempt_at) WHERE (status = 'pending'::text);

CREATE INDEX quote_event_outbox_quote_idx ON public.quote_event_outbox USING btree (quote_id, created_at);

CREATE INDEX quote_guardrail_company_id_idx ON public.quote_guardrail USING btree (company_id, created_at);

CREATE UNIQUE INDEX quote_guardrail_company_mode_unique ON public.quote_guardrail USING btree (company_id, service_type) WHERE (deleted_at IS NULL);

CREATE INDEX quote_inquiry_company_id_idx ON public.quote_inquiry USING btree (company_id, created_at);

CREATE INDEX quote_inquiry_company_kind_requested_idx ON public.quote_inquiry USING btree (company_id, kind, requested_at);

CREATE INDEX quote_inquiry_company_quote_idx ON public.quote_inquiry USING btree (company_id, quote_id);

CREATE INDEX quote_inquiry_company_requested_by_idx ON public.quote_inquiry USING btree (company_id, requested_by_id);

CREATE INDEX quote_inquiry_company_status_idx ON public.quote_inquiry USING btree (company_id, status);

CREATE UNIQUE INDEX quote_inquiry_pending_unique ON public.quote_inquiry USING btree (quote_id, kind) WHERE ((status = 'pending'::text) AND (deleted_at IS NULL));

CREATE INDEX quote_ref_sequence_company_id_idx ON public.quote_ref_sequence USING btree (company_id, created_at);

CREATE UNIQUE INDEX quote_ref_sequence_company_number_unique ON public.quote_ref_sequence USING btree (company_id, quote_number) WHERE (deleted_at IS NULL);

CREATE INDEX quote_unadopted_idx ON public.quote USING btree (company_id) WHERE ((status IS NULL) AND (jsonb_typeof((data -> 'quoteStatus'::text)) = 'string'::text) AND (btrim((data ->> 'quoteStatus'::text)) <> ''::text));

ALTER TABLE ONLY public.quote_attachment
    ADD CONSTRAINT quote_attachment_comment_id_quote_comment_id_fk FOREIGN KEY (comment_id) REFERENCES public.quote_comment(id) ON DELETE SET NULL;
