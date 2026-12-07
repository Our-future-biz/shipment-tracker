-- Baseline of the warehouseConcept database (December 2026). One file instead of the 35 migrations that
-- built it (0000-0034; they are in the git history): its tables, indexes, constraints,
-- functions, triggers and seed data, dumped with pg_dump from a database those migrations created.
-- Databases that had run them were moved onto this file with scripts/rebaseline-migrations.ts.
-- Later changes are new migrations made by drizzle-kit, as before.

-- Dumped from database version 18.3 (Debian 18.3-1.pgdg13+1)
-- Dumped by pg_dump version 18.3 (Debian 18.3-1.pgdg13+1)

SET check_function_bodies = false;

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

CREATE TABLE public.warehouse_bonded_entry (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    mrn text NOT NULL,
    job text DEFAULT ''::text NOT NULL,
    consignee text DEFAULT ''::text NOT NULL,
    procedure text DEFAULT '71 00 — customs warehousing'::text NOT NULL,
    entry_date text DEFAULT ''::text NOT NULL,
    pieces integer DEFAULT 0 NOT NULL,
    weight_kg numeric(12,3) DEFAULT 0 NOT NULL,
    customs_value text DEFAULT ''::text NOT NULL,
    discharge text DEFAULT ''::text NOT NULL,
    balance integer DEFAULT 0 NOT NULL,
    movement_id uuid,
    task_id uuid,
    source text DEFAULT 'manual'::text NOT NULL,
    regime text DEFAULT ''::text NOT NULL,
    entered_at timestamp with time zone,
    discharged_at timestamp with time zone,
    discharge_ref text DEFAULT ''::text NOT NULL,
    deadline text DEFAULT ''::text NOT NULL,
    voided_reason text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.warehouse_claim (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    ref text NOT NULL,
    job text DEFAULT ''::text NOT NULL,
    against text DEFAULT ''::text NOT NULL,
    type text DEFAULT ''::text NOT NULL,
    value text DEFAULT ''::text NOT NULL,
    raised text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'Under review'::text NOT NULL
);

CREATE TABLE public.warehouse_container (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    movement_id uuid,
    number text NOT NULL,
    equipment text DEFAULT ''::text NOT NULL,
    seal text DEFAULT ''::text NOT NULL,
    pieces integer,
    packages text DEFAULT ''::text NOT NULL,
    weight_kg numeric(12,3),
    cbm numeric(12,3),
    direction text DEFAULT 'Unloading'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    carrier text DEFAULT ''::text NOT NULL,
    master_job text DEFAULT ''::text NOT NULL,
    discharge_port text DEFAULT ''::text NOT NULL,
    arrived_at text DEFAULT ''::text NOT NULL,
    houses integer,
    dock_slot text DEFAULT ''::text NOT NULL,
    schedule_status text DEFAULT 'Scheduled'::text NOT NULL,
    yard_state text DEFAULT ''::text NOT NULL,
    gated_in text DEFAULT ''::text NOT NULL,
    gated_out text DEFAULT ''::text NOT NULL,
    detention_expiry text DEFAULT ''::text NOT NULL,
    yard_status text DEFAULT ''::text NOT NULL,
    tare_kg numeric(12,3),
    cargo_kg numeric(12,3),
    vgm_method text DEFAULT ''::text NOT NULL,
    vgm_declared_by text DEFAULT ''::text NOT NULL,
    vgm_declared_at text DEFAULT ''::text NOT NULL,
    vgm_status text DEFAULT ''::text NOT NULL,
    booking_number text DEFAULT ''::text NOT NULL,
    mbl_number text DEFAULT ''::text NOT NULL,
    vessel text DEFAULT ''::text NOT NULL,
    voyage text DEFAULT ''::text NOT NULL,
    gate_in_at timestamp with time zone,
    stripping_started_at timestamp with time zone,
    closed_at timestamp with time zone,
    closed_by text DEFAULT ''::text NOT NULL,
    gate_out_at timestamp with time zone,
    plate text DEFAULT ''::text NOT NULL,
    events jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_by text DEFAULT ''::text NOT NULL,
    master_job_id uuid,
    master_seal_sent text DEFAULT ''::text NOT NULL,
    dunnage_kg numeric(12,3),
    vgm_sent_at timestamp with time zone,
    vgm_sent_by text DEFAULT ''::text NOT NULL,
    vgm_sent_kg numeric(12,3),
    t1_mrn text DEFAULT ''::text NOT NULL,
    seal_arrived text DEFAULT ''::text NOT NULL,
    customs_unload_at timestamp with time zone,
    customs_unload_by text DEFAULT ''::text NOT NULL,
    customs_unload_how text DEFAULT ''::text NOT NULL,
    customs_unload_note text DEFAULT ''::text NOT NULL,
    seal_papers_at_unload text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.warehouse_container_position (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    container_id uuid NOT NULL,
    movement_id uuid NOT NULL,
    task_id uuid,
    sequence integer DEFAULT 0 NOT NULL,
    added_by text DEFAULT ''::text NOT NULL,
    stuffed_at timestamp with time zone,
    stuffed_by text DEFAULT ''::text NOT NULL,
    tally_outcome text DEFAULT ''::text NOT NULL,
    tally_pieces integer,
    tally_condition text DEFAULT ''::text NOT NULL,
    tally_location text DEFAULT ''::text NOT NULL,
    tally_note text DEFAULT ''::text NOT NULL,
    tally_reason text DEFAULT ''::text NOT NULL,
    ticked_at timestamp with time zone,
    ticked_by text DEFAULT ''::text NOT NULL,
    client_request_id text,
    CONSTRAINT wh_container_position_tally_check CHECK ((tally_outcome = ANY (ARRAY[''::text, 'received'::text, 'short'::text, 'not_arrived'::text])))
);

CREATE TABLE public.warehouse_dock_slot (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    date text NOT NULL,
    "time" text NOT NULL,
    dock text NOT NULL,
    direction text DEFAULT 'IN'::text NOT NULL,
    reference text DEFAULT ''::text NOT NULL,
    party text DEFAULT ''::text NOT NULL,
    vehicle text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'Booked'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    movement_id uuid,
    duration_min integer DEFAULT 60 NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    trip_ref text DEFAULT ''::text NOT NULL,
    CONSTRAINT wh_dock_slot_direction_check CHECK ((direction = ANY (ARRAY['IN'::text, 'OUT'::text]))),
    CONSTRAINT wh_dock_slot_status_check CHECK ((status = ANY (ARRAY['Booked'::text, 'In progress'::text, 'Completed'::text, 'Overdue'::text, 'Cancelled'::text])))
);

CREATE TABLE public.warehouse_equipment (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    code text NOT NULL,
    kind text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'Available'::text NOT NULL,
    operator text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.warehouse_exception (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    movement_id uuid NOT NULL,
    task_id uuid,
    type text NOT NULL,
    pieces integer DEFAULT 0 NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    container text DEFAULT ''::text NOT NULL,
    survey_phase text DEFAULT ''::text NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    file_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    created_by text DEFAULT ''::text NOT NULL,
    resolved_at timestamp with time zone,
    resolved_by text DEFAULT ''::text NOT NULL,
    resolution_note text DEFAULT ''::text NOT NULL,
    client_request_id text,
    CONSTRAINT wh_exception_source_check CHECK ((source = ANY (ARRAY['survey'::text, 'tally'::text, 'manual'::text]))),
    CONSTRAINT wh_exception_status_check CHECK ((status = ANY (ARRAY['open'::text, 'resolved'::text]))),
    CONSTRAINT wh_exception_type_check CHECK ((type = ANY (ARRAY['Damaged'::text, 'Short'::text, 'Over'::text])))
);

CREATE TABLE public.warehouse_gate_event_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    movement_id uuid NOT NULL,
    event jsonb NOT NULL,
    acting_user_id text NOT NULL,
    acting_role text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_until timestamp with time zone,
    last_error text DEFAULT ''::text NOT NULL,
    sent_at timestamp with time zone,
    CONSTRAINT wh_gate_event_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text, 'cancelled'::text])))
);

CREATE TABLE public.warehouse_gate_file (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    movement_id uuid NOT NULL,
    container text DEFAULT ''::text NOT NULL,
    tag text DEFAULT ''::text NOT NULL,
    file_name text NOT NULL,
    file_size bigint DEFAULT 0 NOT NULL,
    file_type text DEFAULT ''::text NOT NULL,
    storage_key text NOT NULL,
    uploaded_by text DEFAULT ''::text NOT NULL,
    client_request_id text
);

CREATE TABLE public.warehouse_gate_movement (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    gate_ref text NOT NULL,
    warehouse_task_id uuid,
    visit text DEFAULT 'příjem'::text NOT NULL,
    handling text DEFAULT 'Import'::text NOT NULL,
    operation_type text DEFAULT 'LCL consolidation'::text NOT NULL,
    customs_mode text DEFAULT 'SCP'::text NOT NULL,
    customer text DEFAULT ''::text NOT NULL,
    customer_ref text DEFAULT ''::text NOT NULL,
    customer_contact text DEFAULT ''::text NOT NULL,
    shipment_owner text DEFAULT ''::text NOT NULL,
    colli integer DEFAULT 0 NOT NULL,
    packing text DEFAULT ''::text NOT NULL,
    weight_kg numeric(12,3) DEFAULT 0 NOT NULL,
    measure_cbm numeric(12,3) DEFAULT 0 NOT NULL,
    customs_docs text DEFAULT ''::text NOT NULL,
    mrn text DEFAULT ''::text NOT NULL,
    customs_status text DEFAULT 'Waiting For Commercial Paperwork'::text NOT NULL,
    pin_hash text,
    pin_tries integer DEFAULT 0 NOT NULL,
    slot text DEFAULT ''::text NOT NULL,
    carrier text DEFAULT ''::text NOT NULL,
    driver text DEFAULT ''::text NOT NULL,
    plate text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'Expected'::text NOT NULL,
    gate_in timestamp with time zone,
    gate_out timestamp with time zone,
    imp_release timestamp with time zone,
    exp_draft timestamp with time zone,
    exp_receipt timestamp with time zone,
    checklist jsonb NOT NULL,
    release_gates jsonb NOT NULL,
    overridden boolean DEFAULT false NOT NULL,
    refusal_log text DEFAULT ''::text NOT NULL,
    override_log text DEFAULT ''::text NOT NULL,
    load_in_date text DEFAULT ''::text NOT NULL,
    free_days integer,
    note text DEFAULT ''::text NOT NULL,
    events jsonb NOT NULL,
    freight_mode text DEFAULT ''::text NOT NULL,
    load_type text DEFAULT ''::text NOT NULL,
    commodity text DEFAULT ''::text NOT NULL,
    stackable boolean,
    dangerous_goods boolean,
    customer_contact_phone text DEFAULT ''::text NOT NULL,
    transport_legs jsonb DEFAULT '[]'::jsonb NOT NULL,
    surveys jsonb DEFAULT '[]'::jsonb NOT NULL,
    sub_positions jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_by text DEFAULT ''::text NOT NULL,
    un_number text DEFAULT ''::text NOT NULL,
    job_number text DEFAULT ''::text NOT NULL,
    pol text DEFAULT ''::text NOT NULL,
    pod text DEFAULT ''::text NOT NULL,
    etd text DEFAULT ''::text NOT NULL,
    eta text DEFAULT ''::text NOT NULL,
    vessel text DEFAULT ''::text NOT NULL,
    voyage text DEFAULT ''::text NOT NULL,
    container_number text DEFAULT ''::text NOT NULL,
    seal_number text DEFAULT ''::text NOT NULL,
    booking_number text DEFAULT ''::text NOT NULL,
    hbl_number text DEFAULT ''::text NOT NULL,
    mbl_number text DEFAULT ''::text NOT NULL,
    release_status text DEFAULT ''::text NOT NULL,
    cfs_customs_number text DEFAULT ''::text NOT NULL,
    cfs_customs_procedure text DEFAULT ''::text NOT NULL,
    archived_by text DEFAULT ''::text NOT NULL,
    archive_reason text DEFAULT ''::text NOT NULL,
    shipment_checked_at timestamp with time zone,
    received_at timestamp with time zone,
    left_at timestamp with time zone,
    left_container_id uuid,
    pickup_shipment_id uuid,
    closing_date text DEFAULT ''::text NOT NULL,
    eta_warehouse text DEFAULT ''::text NOT NULL,
    departure_mrn text DEFAULT ''::text NOT NULL,
    departure_mrn_by text DEFAULT ''::text NOT NULL,
    override_request jsonb,
    handover jsonb,
    CONSTRAINT wh_gate_movement_customs_mode_check CHECK ((customs_mode = ANY (ARRAY['SCP'::text, 'JSD'::text, 'T1'::text, 'T2L'::text, 'ATA Carnet'::text, 'RDT'::text, 'C-Goods'::text]))),
    CONSTRAINT wh_gate_movement_customs_status_check CHECK ((customs_status = ANY (ARRAY['Waiting For Commercial Paperwork'::text, 'Paperwork Verification Pending'::text, 'Paperwork Verified'::text, 'Under Customs Clearance'::text, 'Customs Cleared/Released'::text]))),
    CONSTRAINT wh_gate_movement_figures_check CHECK (((colli >= 0) AND (weight_kg >= (0)::numeric) AND (measure_cbm >= (0)::numeric))),
    CONSTRAINT wh_gate_movement_handling_check CHECK ((handling = ANY (ARRAY['Import'::text, 'Export'::text, 'Domestic'::text]))),
    CONSTRAINT wh_gate_movement_operation_type_check CHECK ((operation_type = ANY (ARRAY['LCL consolidation'::text, 'FCL stuffing'::text, 'FCL stripping'::text, 'FCL transload (cross-stuff)'::text, 'Cargo storage'::text, 'Cargo storage (bonded)'::text, 'Container yard storage'::text]))),
    CONSTRAINT wh_gate_movement_status_check CHECK ((status = ANY (ARRAY['Expected'::text, 'In Warehouse'::text, 'Released'::text, 'Refused'::text]))),
    CONSTRAINT wh_gate_movement_visit_check CHECK ((visit = ANY (ARRAY['příjem'::text, 'výdej'::text])))
);

CREATE TABLE public.warehouse_ref_counter (
    company_id uuid NOT NULL,
    year integer NOT NULL,
    last integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.warehouse_reweigh (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    movement_id uuid NOT NULL,
    task_id uuid,
    weighed_kg numeric(12,3) NOT NULL,
    declared_kg numeric(12,3),
    declared_source text DEFAULT ''::text NOT NULL,
    variance_pct numeric(9,4),
    flagged boolean DEFAULT false NOT NULL,
    weighed_by text DEFAULT ''::text NOT NULL,
    weighed_at timestamp with time zone NOT NULL,
    file_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    client_request_id text,
    CONSTRAINT wh_reweigh_weight_check CHECK ((weighed_kg >= (0)::numeric))
);

CREATE TABLE public.warehouse_saved_report (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    name text NOT NULL,
    owner text DEFAULT ''::text NOT NULL,
    frequency text DEFAULT ''::text NOT NULL,
    format text DEFAULT 'XLSX'::text NOT NULL,
    distribution text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.warehouse_section (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    shipment_id uuid,
    section text NOT NULL,
    data jsonb,
    company_id uuid NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    task_id uuid
);

CREATE TABLE public.warehouse_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    supplier_email jsonb NOT NULL,
    docks jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    updated_by text DEFAULT ''::text NOT NULL,
    events jsonb DEFAULT '[]'::jsonb NOT NULL,
    tolerance_pct numeric(5,2) DEFAULT 5 NOT NULL
);

CREATE TABLE public.warehouse_shipment_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    movement_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    kind text NOT NULL,
    stamp text DEFAULT ''::text NOT NULL,
    payload jsonb NOT NULL,
    acting_user_id text NOT NULL,
    acting_role text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_until timestamp with time zone,
    last_error text DEFAULT ''::text NOT NULL,
    sent_at timestamp with time zone,
    CONSTRAINT wh_outbox_kind_check CHECK ((kind = ANY (ARRAY['received'::text, 'released'::text, 'plate'::text, 'override'::text, 'passBack'::text, 'exception'::text]))),
    CONSTRAINT wh_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text, 'cancelled'::text])))
);

CREATE TABLE public.warehouse_staff (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    name text NOT NULL,
    role text DEFAULT ''::text NOT NULL,
    shift text DEFAULT ''::text NOT NULL,
    area text DEFAULT ''::text NOT NULL,
    status text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.warehouse_stock_count (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    zone text DEFAULT ''::text NOT NULL,
    started_by text DEFAULT ''::text NOT NULL,
    started_by_user_id uuid,
    expected jsonb DEFAULT '[]'::jsonb NOT NULL,
    lines jsonb DEFAULT '[]'::jsonb NOT NULL,
    finished_at timestamp with time zone,
    finished_by text DEFAULT ''::text NOT NULL,
    places_corrected integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.warehouse_stock_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    job text NOT NULL,
    customer text DEFAULT ''::text NOT NULL,
    shipper text DEFAULT ''::text NOT NULL,
    pod text DEFAULT ''::text NOT NULL,
    pieces integer DEFAULT 0 NOT NULL,
    package_type text DEFAULT ''::text NOT NULL,
    weight_kg numeric(12,3) DEFAULT 0 NOT NULL,
    cbm numeric(12,3) DEFAULT 0 NOT NULL,
    location text DEFAULT ''::text NOT NULL,
    received_at text NOT NULL,
    free_days integer DEFAULT 7 NOT NULL,
    customs text DEFAULT 'Free circulation'::text NOT NULL,
    status text DEFAULT 'Available'::text NOT NULL,
    consol text DEFAULT ''::text NOT NULL,
    marks text DEFAULT ''::text NOT NULL,
    movement_id uuid,
    task_id uuid,
    source text DEFAULT 'manual'::text NOT NULL,
    closed_at timestamp with time zone,
    closed_reason text DEFAULT ''::text NOT NULL,
    received_instant timestamp with time zone,
    customs_regime text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.warehouse_stock_movement (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    at text NOT NULL,
    type text NOT NULL,
    job text DEFAULT ''::text NOT NULL,
    pieces integer DEFAULT 0 NOT NULL,
    from_location text DEFAULT ''::text NOT NULL,
    to_location text DEFAULT ''::text NOT NULL,
    user_name text DEFAULT ''::text NOT NULL,
    reference text DEFAULT ''::text NOT NULL,
    movement_id uuid,
    task_id uuid,
    source text DEFAULT 'manual'::text NOT NULL
);

CREATE TABLE public.warehouse_supplier_email (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    task_id uuid NOT NULL,
    movement_id uuid,
    kind text NOT NULL,
    to_addresses jsonb DEFAULT '[]'::jsonb NOT NULL,
    cc_addresses jsonb DEFAULT '[]'::jsonb NOT NULL,
    subject text DEFAULT ''::text NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'sending'::text NOT NULL,
    error text DEFAULT ''::text NOT NULL,
    provider_id text DEFAULT ''::text NOT NULL,
    requested_by text DEFAULT ''::text NOT NULL,
    requested_by_name text DEFAULT ''::text NOT NULL,
    client_request_id text NOT NULL,
    sent_at timestamp with time zone
);

CREATE TABLE public.warehouse_switch (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    mode text DEFAULT 'live'::text NOT NULL,
    cutover_day text DEFAULT ''::text NOT NULL,
    updated_by text DEFAULT ''::text NOT NULL,
    events jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT warehouse_switch_mode_check CHECK ((mode = ANY (ARRAY['live'::text, 'concept'::text])))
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

CREATE TABLE public.warehouse_zone (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    code text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    bays integer DEFAULT 0 NOT NULL,
    capacity integer DEFAULT 0 NOT NULL,
    blocked_bays text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL
);

ALTER TABLE ONLY public.warehouse_bonded_entry
    ADD CONSTRAINT warehouse_bonded_entry_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_claim
    ADD CONSTRAINT warehouse_claim_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_container
    ADD CONSTRAINT warehouse_container_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_container_position
    ADD CONSTRAINT warehouse_container_position_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_dock_slot
    ADD CONSTRAINT warehouse_dock_slot_no_overlap EXCLUDE USING gist (company_id WITH =, dock WITH =, tstzrange(starts_at, ends_at, '[)'::text) WITH &&) WHERE (((deleted_at IS NULL) AND (starts_at IS NOT NULL) AND (status <> ALL (ARRAY['Cancelled'::text, 'Completed'::text]))));

ALTER TABLE ONLY public.warehouse_dock_slot
    ADD CONSTRAINT warehouse_dock_slot_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_equipment
    ADD CONSTRAINT warehouse_equipment_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_exception
    ADD CONSTRAINT warehouse_exception_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_gate_event_outbox
    ADD CONSTRAINT warehouse_gate_event_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_gate_file
    ADD CONSTRAINT warehouse_gate_file_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_gate_movement
    ADD CONSTRAINT warehouse_gate_movement_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_ref_counter
    ADD CONSTRAINT warehouse_ref_counter_company_id_year_pk PRIMARY KEY (company_id, year);

ALTER TABLE ONLY public.warehouse_reweigh
    ADD CONSTRAINT warehouse_reweigh_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_saved_report
    ADD CONSTRAINT warehouse_saved_report_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_section
    ADD CONSTRAINT warehouse_section_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_settings
    ADD CONSTRAINT warehouse_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_shipment_outbox
    ADD CONSTRAINT warehouse_shipment_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_staff
    ADD CONSTRAINT warehouse_staff_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_stock_count
    ADD CONSTRAINT warehouse_stock_count_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_stock_line
    ADD CONSTRAINT warehouse_stock_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_stock_movement
    ADD CONSTRAINT warehouse_stock_movement_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_supplier_email
    ADD CONSTRAINT warehouse_supplier_email_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_switch
    ADD CONSTRAINT warehouse_switch_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_task
    ADD CONSTRAINT warehouse_task_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.warehouse_zone
    ADD CONSTRAINT warehouse_zone_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX warehouse_bonded_entry_auto_movement_unique ON public.warehouse_bonded_entry USING btree (company_id, movement_id) WHERE ((source = 'auto'::text) AND (deleted_at IS NULL));

CREATE INDEX warehouse_bonded_entry_company_id_idx ON public.warehouse_bonded_entry USING btree (company_id, created_at);

CREATE INDEX warehouse_bonded_entry_movement_idx ON public.warehouse_bonded_entry USING btree (movement_id);

CREATE INDEX warehouse_claim_company_id_idx ON public.warehouse_claim USING btree (company_id, created_at);

CREATE INDEX warehouse_container_company_id_idx ON public.warehouse_container USING btree (company_id, created_at);

CREATE INDEX warehouse_container_movement_idx ON public.warehouse_container USING btree (movement_id);

CREATE INDEX warehouse_container_position_company_id_idx ON public.warehouse_container_position USING btree (company_id, created_at);

CREATE INDEX warehouse_container_position_container_idx ON public.warehouse_container_position USING btree (container_id);

CREATE UNIQUE INDEX warehouse_container_position_live_unique ON public.warehouse_container_position USING btree (company_id, movement_id) WHERE (deleted_at IS NULL);

CREATE UNIQUE INDEX warehouse_container_position_request_unique ON public.warehouse_container_position USING btree (company_id, container_id, client_request_id) WHERE (client_request_id IS NOT NULL);

CREATE INDEX warehouse_dock_slot_company_id_idx ON public.warehouse_dock_slot USING btree (company_id, created_at);

CREATE INDEX warehouse_dock_slot_movement_idx ON public.warehouse_dock_slot USING btree (movement_id);

CREATE INDEX warehouse_dock_slot_trip_idx ON public.warehouse_dock_slot USING btree (movement_id, trip_ref) WHERE (trip_ref <> ''::text);

CREATE INDEX warehouse_equipment_company_id_idx ON public.warehouse_equipment USING btree (company_id, created_at);

CREATE INDEX warehouse_exception_company_id_idx ON public.warehouse_exception USING btree (company_id, created_at);

CREATE INDEX warehouse_exception_movement_idx ON public.warehouse_exception USING btree (movement_id);

CREATE INDEX warehouse_exception_open_idx ON public.warehouse_exception USING btree (company_id, movement_id) WHERE ((status = 'open'::text) AND (deleted_at IS NULL));

CREATE UNIQUE INDEX warehouse_exception_request_unique ON public.warehouse_exception USING btree (company_id, movement_id, client_request_id) WHERE (client_request_id IS NOT NULL);

CREATE INDEX warehouse_gate_event_outbox_company_id_idx ON public.warehouse_gate_event_outbox USING btree (company_id, created_at);

CREATE INDEX warehouse_gate_file_company_id_idx ON public.warehouse_gate_file USING btree (company_id, created_at);

CREATE INDEX warehouse_gate_file_movement_idx ON public.warehouse_gate_file USING btree (movement_id);

CREATE UNIQUE INDEX warehouse_gate_file_request_unique ON public.warehouse_gate_file USING btree (company_id, movement_id, client_request_id) WHERE (client_request_id IS NOT NULL);

CREATE INDEX warehouse_gate_movement_company_id_idx ON public.warehouse_gate_movement USING btree (company_id, created_at);

CREATE INDEX warehouse_gate_movement_task_idx ON public.warehouse_gate_movement USING btree (warehouse_task_id);

CREATE INDEX warehouse_reweigh_company_id_idx ON public.warehouse_reweigh USING btree (company_id, created_at);

CREATE INDEX warehouse_reweigh_movement_idx ON public.warehouse_reweigh USING btree (movement_id, weighed_at DESC NULLS LAST);

CREATE UNIQUE INDEX warehouse_reweigh_request_unique ON public.warehouse_reweigh USING btree (company_id, movement_id, client_request_id) WHERE (client_request_id IS NOT NULL);

CREATE INDEX warehouse_saved_report_company_id_idx ON public.warehouse_saved_report USING btree (company_id, created_at);

CREATE INDEX warehouse_section_company_id_idx ON public.warehouse_section USING btree (company_id, created_at);

CREATE UNIQUE INDEX warehouse_section_company_shipment_section_unique ON public.warehouse_section USING btree (company_id, shipment_id, section) WHERE ((deleted_at IS NULL) AND (task_id IS NULL));

CREATE UNIQUE INDEX warehouse_section_company_task_section_unique ON public.warehouse_section USING btree (company_id, task_id, section) WHERE ((deleted_at IS NULL) AND (task_id IS NOT NULL));

CREATE INDEX warehouse_section_shipment_id_idx ON public.warehouse_section USING btree (shipment_id);

CREATE INDEX warehouse_section_task_id_idx ON public.warehouse_section USING btree (task_id);

CREATE INDEX warehouse_settings_company_id_idx ON public.warehouse_settings USING btree (company_id, created_at);

CREATE UNIQUE INDEX warehouse_settings_company_unique ON public.warehouse_settings USING btree (company_id) WHERE (deleted_at IS NULL);

CREATE INDEX warehouse_shipment_outbox_company_id_idx ON public.warehouse_shipment_outbox USING btree (company_id, created_at);

CREATE INDEX warehouse_shipment_outbox_due_idx ON public.warehouse_shipment_outbox USING btree (next_attempt_at) WHERE (status = 'pending'::text);

CREATE INDEX warehouse_shipment_outbox_movement_idx ON public.warehouse_shipment_outbox USING btree (movement_id);

CREATE INDEX warehouse_shipment_outbox_shipment_all_idx ON public.warehouse_shipment_outbox USING btree (company_id, shipment_id);

CREATE INDEX warehouse_shipment_outbox_shipment_idx ON public.warehouse_shipment_outbox USING btree (shipment_id, created_at) WHERE (status = 'pending'::text);

CREATE INDEX warehouse_staff_company_id_idx ON public.warehouse_staff USING btree (company_id, created_at);

CREATE INDEX warehouse_stock_count_company_id_idx ON public.warehouse_stock_count USING btree (company_id, created_at);

CREATE UNIQUE INDEX warehouse_stock_count_open_zone_unique ON public.warehouse_stock_count USING btree (company_id, zone) WHERE ((finished_at IS NULL) AND (deleted_at IS NULL));

CREATE UNIQUE INDEX warehouse_stock_line_auto_movement_unique ON public.warehouse_stock_line USING btree (company_id, movement_id) WHERE ((source = 'auto'::text) AND (deleted_at IS NULL));

CREATE INDEX warehouse_stock_line_company_id_idx ON public.warehouse_stock_line USING btree (company_id, created_at);

CREATE INDEX warehouse_stock_line_movement_idx ON public.warehouse_stock_line USING btree (movement_id);

CREATE INDEX warehouse_stock_movement_company_id_idx ON public.warehouse_stock_movement USING btree (company_id, created_at);

CREATE INDEX warehouse_stock_movement_movement_idx ON public.warehouse_stock_movement USING btree (movement_id);

CREATE INDEX warehouse_supplier_email_company_id_idx ON public.warehouse_supplier_email USING btree (company_id, created_at);

CREATE UNIQUE INDEX warehouse_supplier_email_request_unique ON public.warehouse_supplier_email USING btree (company_id, client_request_id);

CREATE INDEX warehouse_supplier_email_task_idx ON public.warehouse_supplier_email USING btree (company_id, task_id, created_at DESC NULLS LAST);

CREATE INDEX warehouse_switch_company_id_idx ON public.warehouse_switch USING btree (company_id, created_at);

CREATE UNIQUE INDEX warehouse_switch_company_unique ON public.warehouse_switch USING btree (company_id) WHERE (deleted_at IS NULL);

CREATE INDEX warehouse_task_company_id_idx ON public.warehouse_task USING btree (company_id, created_at);

CREATE UNIQUE INDEX warehouse_task_company_shipment_unique ON public.warehouse_task USING btree (company_id, shipment_id) WHERE ((deleted_at IS NULL) AND (shipment_id IS NOT NULL));

CREATE UNIQUE INDEX warehouse_task_company_task_id_unique ON public.warehouse_task USING btree (company_id, task_id) WHERE (deleted_at IS NULL);

CREATE INDEX warehouse_task_shipment_id_idx ON public.warehouse_task USING btree (shipment_id);

CREATE INDEX warehouse_zone_company_id_idx ON public.warehouse_zone USING btree (company_id, created_at);

CREATE INDEX wh_bonded_entry_task_idx ON public.warehouse_bonded_entry USING btree (task_id);

CREATE INDEX wh_container_position_movement_idx ON public.warehouse_container_position USING btree (movement_id);

CREATE INDEX wh_container_position_task_idx ON public.warehouse_container_position USING btree (task_id);

CREATE INDEX wh_exception_task_idx ON public.warehouse_exception USING btree (task_id);

CREATE INDEX wh_gate_event_outbox_due_idx ON public.warehouse_gate_event_outbox USING btree (next_attempt_at) WHERE (status = 'pending'::text);

CREATE INDEX wh_gate_event_outbox_movement_idx ON public.warehouse_gate_event_outbox USING btree (movement_id, created_at);

CREATE INDEX wh_gate_movement_pickup_shipment_idx ON public.warehouse_gate_movement USING btree (pickup_shipment_id);

CREATE INDEX wh_reweigh_task_idx ON public.warehouse_reweigh USING btree (task_id);

CREATE INDEX wh_stock_line_task_idx ON public.warehouse_stock_line USING btree (task_id);

CREATE INDEX wh_stock_movement_task_idx ON public.warehouse_stock_movement USING btree (task_id);

ALTER TABLE ONLY public.warehouse_bonded_entry
    ADD CONSTRAINT wh_bonded_entry_movement_fk FOREIGN KEY (movement_id) REFERENCES public.warehouse_gate_movement(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_bonded_entry
    ADD CONSTRAINT wh_bonded_entry_task_fk FOREIGN KEY (task_id) REFERENCES public.warehouse_task(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_container
    ADD CONSTRAINT wh_container_movement_fk FOREIGN KEY (movement_id) REFERENCES public.warehouse_gate_movement(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_container_position
    ADD CONSTRAINT wh_container_position_container_fk FOREIGN KEY (container_id) REFERENCES public.warehouse_container(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_container_position
    ADD CONSTRAINT wh_container_position_movement_fk FOREIGN KEY (movement_id) REFERENCES public.warehouse_gate_movement(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_container_position
    ADD CONSTRAINT wh_container_position_task_fk FOREIGN KEY (task_id) REFERENCES public.warehouse_task(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_dock_slot
    ADD CONSTRAINT wh_dock_slot_movement_fk FOREIGN KEY (movement_id) REFERENCES public.warehouse_gate_movement(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_exception
    ADD CONSTRAINT wh_exception_movement_fk FOREIGN KEY (movement_id) REFERENCES public.warehouse_gate_movement(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_exception
    ADD CONSTRAINT wh_exception_task_fk FOREIGN KEY (task_id) REFERENCES public.warehouse_task(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_gate_event_outbox
    ADD CONSTRAINT wh_gate_event_outbox_movement_fk FOREIGN KEY (movement_id) REFERENCES public.warehouse_gate_movement(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_gate_file
    ADD CONSTRAINT wh_gate_file_movement_fk FOREIGN KEY (movement_id) REFERENCES public.warehouse_gate_movement(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_gate_movement
    ADD CONSTRAINT wh_gate_movement_left_container_fk FOREIGN KEY (left_container_id) REFERENCES public.warehouse_container(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_gate_movement
    ADD CONSTRAINT wh_gate_movement_task_fk FOREIGN KEY (warehouse_task_id) REFERENCES public.warehouse_task(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_shipment_outbox
    ADD CONSTRAINT wh_outbox_movement_fk FOREIGN KEY (movement_id) REFERENCES public.warehouse_gate_movement(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_reweigh
    ADD CONSTRAINT wh_reweigh_movement_fk FOREIGN KEY (movement_id) REFERENCES public.warehouse_gate_movement(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_reweigh
    ADD CONSTRAINT wh_reweigh_task_fk FOREIGN KEY (task_id) REFERENCES public.warehouse_task(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_section
    ADD CONSTRAINT wh_section_task_fk FOREIGN KEY (task_id) REFERENCES public.warehouse_task(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_stock_line
    ADD CONSTRAINT wh_stock_line_movement_fk FOREIGN KEY (movement_id) REFERENCES public.warehouse_gate_movement(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_stock_line
    ADD CONSTRAINT wh_stock_line_task_fk FOREIGN KEY (task_id) REFERENCES public.warehouse_task(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_stock_movement
    ADD CONSTRAINT wh_stock_movement_movement_fk FOREIGN KEY (movement_id) REFERENCES public.warehouse_gate_movement(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_stock_movement
    ADD CONSTRAINT wh_stock_movement_task_fk FOREIGN KEY (task_id) REFERENCES public.warehouse_task(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_supplier_email
    ADD CONSTRAINT wh_supplier_email_movement_fk FOREIGN KEY (movement_id) REFERENCES public.warehouse_gate_movement(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.warehouse_supplier_email
    ADD CONSTRAINT wh_supplier_email_task_fk FOREIGN KEY (task_id) REFERENCES public.warehouse_task(id) ON DELETE RESTRICT;
